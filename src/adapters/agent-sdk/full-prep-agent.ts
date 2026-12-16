import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Scenario } from "../../domain/scenario.js";
import { ScenarioPrep } from "../../runtime/scenario-prep.js";
import {
  buildRedTeamPrompt,
  buildStagePrompt,
  buildTruthJudgePrompt,
  FULL_PREP_STAGES,
  mergeRedTeam,
  parseTruthPick,
  RED_TEAM_ROLES,
  REHEARSAL_TURNS,
  spokenLine,
  buildInterrogatorPrompt,
  buildNpcActorPrompt,
  buildRehearsalJudgePrompt,
  TRUTH_ANGLES,
  TRUTH_DRAFTS,
  type PrepStage,
} from "./full-prep-plan.js";
import {
  auditFound,
  buildConsistencyAuditPrompt,
  consistencyFixBrief,
} from "./consistency-audit.js";
import { createPrepMcpServer, prepTools, type PrepToolOptions } from "./prep-mcp.js";
import type { PrepSeed } from "./prep-prompt.js";
import { ISOLATED } from "./sdk-runner.js";

/**
 * full-prep-agent.ts — the LIVE full-prep relay (ADR-0017, #99): each stage
 * of {@link FULL_PREP_STAGES} is one query() on the shared draft, holding only
 * its own tools; the red team's report is handed to the reviser. HITL glue
 * like `prep-agent.ts`. Resolves `undefined` if the editor never handed a
 * scenario past the checker.
 */
/** Per-call deadlines (a stalled call must not hold the whole relay). */
const STAGE_TIMEOUT_MS = 15 * 60_000;
const DRAFT_TIMEOUT_MS = 10 * 60_000;
const JUDGE_TIMEOUT_MS = 3 * 60_000;
const LINE_TIMEOUT_MS = 3 * 60_000;
const AUDIT_TIMEOUT_MS = 6 * 60_000;

export type FullPrep = (
  seed: PrepSeed,
  /** Told when each stage starts (the table shows it). */
  onStage?: (label: string, index: number, of: number) => void,
) => Promise<Scenario | undefined>;

export function createFullPrep(
  opts: {
    readonly model?: string;
    /** Told when each stage starts (the table shows it). */
    readonly onStage?: (stage: PrepStage, index: number, of: number) => void;
    readonly onMessage?: (stage: PrepStage, message: unknown) => void;
    /** #105 — the model the rehearsed NPCs (and their questioner) run on:
     *  the table's agent model, so the rehearsal tests what play will meet. */
    readonly rehearsalModel?: string;
    /** The truth judge's verdict, the merged red-team + rehearsal report,
     *  and the consistency audit the editor gets. */
    readonly onReport?: (kind: "truth" | "review" | "audit", text: string) => void;
  } = {},
): FullPrep {
  return async (seed, onStage) => {
    const prep = new ScenarioPrep();
    let done: Scenario | undefined;
    let redTeam = "";

    /** One query on a draft with a tool set; returns what it said. */
    const run = async (
      stage: PrepStage,
      on: ScenarioPrep,
      systemPrompt: string,
      prompt: string,
      toolOpts: PrepToolOptions | "none",
      maxTurns = 80,
      timeoutMs = STAGE_TIMEOUT_MS,
    ): Promise<string> => {
      const names =
        toolOpts === "none"
          ? []
          : prepTools(on, () => {}, toolOpts).map((t) => `mcp__prep__${t.name}`);
      let said = "";
      // A stalled API call held a live run's truth stage for over an hour:
      // every call gets a deadline, and the relay goes on with what it has.
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), timeoutMs);
      try {
        for await (const message of query({
          prompt,
          options: {
            ...ISOLATED,
            systemPrompt,
            ...(toolOpts !== "none" && {
              mcpServers: { prep: createPrepMcpServer(on, (s) => (done = s), toolOpts) },
            }),
            allowedTools: names,
            permissionMode: "bypassPermissions",
            maxTurns,
            abortController: abort,
            ...(opts.model !== undefined && { model: opts.model }),
          },
        })) {
          opts.onMessage?.(stage, message);
          const m = message as {
            type: string;
            message?: { content?: Array<{ type: string; text?: string }> };
          };
          if (m.type === "assistant")
            for (const b of m.message?.content ?? []) if (b.type === "text") said += b.text ?? "";
          if (done) break;
        }
      } catch (e) {
        if (!abort.signal.aborted) throw e;
      } finally {
        clearTimeout(timer);
      }
      return said;
    };
    const readOnly = { only: [], check: false, finish: false } as const;

    const { rehearse } = createRehearsal({
      ...(opts.rehearsalModel !== undefined && { model: opts.rehearsalModel }),
      ...(opts.model !== undefined && { judgeModel: opts.model }),
    });

    for (const [i, stage] of FULL_PREP_STAGES.entries()) {
      opts.onStage?.(stage, i, FULL_PREP_STAGES.length);
      onStage?.(stage.label, i + 1, FULL_PREP_STAGES.length);
      const toolOpts = { only: stage.sections, check: stage.check, finish: stage.finish };

      if (stage.id === "truth") {
        // #104 — several authors draft the truth independently; a judge picks.
        const drafts = Array.from({ length: TRUTH_DRAFTS }, () => new ScenarioPrep());
        await Promise.all(
          drafts.map((d, k) =>
            run(
              stage,
              d,
              `${buildStagePrompt(seed, stage)}\n${TRUTH_ANGLES[k % TRUTH_ANGLES.length]}`,
              "开始这一步。",
              toolOpts,
              80,
              DRAFT_TIMEOUT_MS,
            ).catch(() => ""),
          ),
        );
        const written = drafts.filter((d) => d.render().trim());
        if (written.length === 0) return undefined;
        const verdict = await run(
          stage,
          prep,
          buildTruthJudgePrompt(
            seed,
            written.map((d) => d.render()),
          ),
          "请评审。",
          // No tools: with one turn and read_draft on offer, a live judge spent
          // its only turn reading and never gave a verdict.
          "none",
          1,
          JUDGE_TIMEOUT_MS,
        ).catch(() => "");
        opts.onReport?.("truth", verdict);
        prep.adopt(written[parseTruthPick(verdict, written.length) - 1]!);
        continue;
      }

      if (stage.id === "rehearsal") {
        const s = prep.scenario();
        if (!s) continue;
        const found = (
          await Promise.all(
            s.npcs.map((n) =>
              rehearse(s, n.id).catch((e) => `## ${n.id}\n（自演出错：${String(e)}）`),
            ),
          )
        ).filter(Boolean);
        if (found.length > 0) redTeam += `\n\n# 人物自演检验\n${found.join("\n\n")}`;
        continue;
      }

      if (stage.id === "redteam") {
        // #103 — one agent per 刁民 playstyle, in parallel, each to the end.
        const reports = await Promise.all(
          RED_TEAM_ROLES.map(async (role) => ({
            role,
            report: await run(
              stage,
              prep,
              buildRedTeamPrompt(seed, role),
              "开始推演。",
              readOnly,
              20,
            ).catch((e) => `（推演出错：${String(e)}）`),
          })),
        );
        redTeam = `# 刁民红队推演\n${mergeRedTeam(reports)}`;
        continue;
      }

      if (stage.id === "revise") opts.onReport?.("review", redTeam);
      // The checker reads structure, not prose: before the editor, an
      // auditor with no tools reads the text against the hard facts.
      let extra: readonly string[] = [];
      if (stage.id === "editor") {
        const audit = await run(
          stage,
          prep,
          buildConsistencyAuditPrompt(prep.render()),
          "请校对。",
          "none",
          1,
          AUDIT_TIMEOUT_MS,
        ).catch(() => "");
        opts.onReport?.("audit", audit);
        if (auditFound(audit)) extra = consistencyFixBrief(audit);
      }
      await run(
        stage,
        prep,
        buildStagePrompt(seed, stage, stage.id === "revise" ? redTeam : undefined, extra),
        stage.id === "revise" ? "处理红队清单。" : "开始这一步。",
        toolOpts,
      );
    }
    return done;
  };
}

/**
 * #105 — the NPC rehearsal on its own (full prep runs it after the red team;
 * scripts can run it on any scenario). The NPCs and their questioner run on
 * `model` (the table's agent model); the judge on `judgeModel`.
 */
export function createRehearsal(
  opts: { readonly model?: string; readonly judgeModel?: string } = {},
) {
  /** One plain reply, no tools; `resume` carries on a conversation. */
  const chat = async (
    systemPrompt: string,
    prompt: string,
    resume?: string,
    model: string | undefined = opts.model,
  ): Promise<{ text: string; session?: string }> => {
    let text = "";
    let session: string | undefined;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), LINE_TIMEOUT_MS);
    try {
      for await (const message of query({
        prompt,
        options: {
          ...ISOLATED,
          systemPrompt,
          maxTurns: 1,
          abortController: abort,
          ...(resume !== undefined && { resume }),
          ...(model !== undefined && { model }),
        },
      })) {
        const m = message as {
          type: string;
          subtype?: string;
          session_id?: string;
          message?: { content?: Array<{ type: string; text?: string }> };
        };
        if (m.type === "system" && m.subtype === "init") session = m.session_id;
        if (m.type === "assistant")
          for (const b of m.message?.content ?? []) if (b.type === "text") text += b.text ?? "";
      }
    } catch (e) {
      if (!abort.signal.aborted) throw e;
    } finally {
      clearTimeout(timer);
    }
    return { text: text.trim(), ...(session !== undefined && { session }) };
  };

  /**
   * A character played by an NPC agent and questioned by another, as a real
   * two-sided conversation: each side keeps its own session and only ever
   * receives the other's last line (no pasted transcript — Opus's safeguards
   * read that as a request for its reasoning). Then judged. Returns the
   * problems found, or "" when none; `lines` gets the dialogue.
   */
  const rehearse = async (s: Scenario, npcId: string, lines: string[] = []): Promise<string> => {
    const name = s.npcs.find((n) => n.id === npcId)!.name;
    let asker: string | undefined;
    let actor: string | undefined;
    let heard = "（你走到他面前，开口吧。）";
    for (let t = 0; t < REHEARSAL_TURNS; t++) {
      const q = await chat(buildInterrogatorPrompt(s, npcId), heard, asker);
      asker = q.session ?? asker;
      const question = spokenLine(q.text);
      lines.push(`调查员：${question}`);
      const a = await chat(buildNpcActorPrompt(s, npcId), question, actor);
      actor = a.session ?? actor;
      heard = spokenLine(a.text);
      lines.push(`${name}：${heard}`);
    }
    const verdict = (
      await chat(
        "你是挑刺的老 KP，在检查一份模组里的人物写得好不好。",
        buildRehearsalJudgePrompt(s, npcId, lines.join("\n")),
        undefined,
        opts.judgeModel ?? opts.model,
      )
    ).text;
    return verdict.startsWith("无问题") ? "" : `## ${name}（${npcId}）\n${verdict}`;
  };

  return { rehearse };
}
