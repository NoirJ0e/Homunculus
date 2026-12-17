import { npcTier, type Scenario } from "../../domain/scenario.js";
import { ScenarioPrep } from "../../runtime/scenario-prep.js";
import {
  buildRedTeamPrompt,
  buildStagePrompt,
  buildTruthJudgePrompt,
  fullPrepStages,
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
import { runOnce } from "./run-query.js";
import { ruleSystem } from "../../rules/index.js";
import type { PrepReport } from "../../ports/scenario-store.js";

/**
 * full-prep-agent.ts — the LIVE full-prep relay (ADR-0017, #99): each stage
 * of {@link fullPrepStages} is one query() on the shared draft, holding only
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
) => Promise<FullPrepResult>;

/** #121 — the scenario, if one was handed in, and what happened on the way. */
export interface FullPrepResult {
  readonly scenario?: Scenario;
  readonly report: PrepReport;
}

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
    const prep = new ScenarioPrep(seed.system);
    // #134 — the book's system's relay: its words, its own sections.
    const relay = fullPrepStages(seed.system);
    let done: Scenario | undefined;
    let redTeam = "";
    // #121 — the report, kept with the 母本 (it used to go nowhere).
    const stages: { label: string; seconds: number }[] = [];
    const notes: string[] = [];
    let truthVerdict: string | undefined;
    let audit: string | undefined;
    const report = (): PrepReport => ({
      stages,
      notes,
      ...(truthVerdict && { truthVerdict }),
      ...(redTeam && { review: redTeam }),
      ...(audit && { audit }),
    });

    /** One query on a draft with a tool set; returns what it said. A stalled
     *  API call once held the truth stage for over an hour: every call has a
     *  deadline, and the relay goes on with what it has (and says so). */
    const run = async (
      stage: PrepStage,
      on: ScenarioPrep,
      systemPrompt: string,
      prompt: string,
      toolOpts: PrepToolOptions | "none",
      maxTurns = 80,
      timeoutMs = STAGE_TIMEOUT_MS,
    ): Promise<string> => {
      const r = await runOnce({
        systemPrompt,
        prompt,
        maxTurns,
        timeoutMs,
        ...(toolOpts !== "none" && {
          mcpServers: { prep: createPrepMcpServer(on, (s) => (done = s), toolOpts) },
          allowedTools: prepTools(on, () => {}, toolOpts).map((t) => `mcp__prep__${t.name}`),
        }),
        ...(opts.model !== undefined && { model: opts.model }),
        onMessage: (m) => opts.onMessage?.(stage, m),
        until: () => done !== undefined,
      });
      if (r.aborted)
        notes.push(
          `「${stage.label}」有一次调用超时（${timeoutMs / 60_000} 分钟），用已有的继续。`,
        );
      return r.text;
    };
    const readOnly = { only: [], check: false, finish: false } as const;

    const { rehearse } = createRehearsal({
      ...(opts.rehearsalModel !== undefined && { model: opts.rehearsalModel }),
      ...(opts.model !== undefined && { judgeModel: opts.model }),
    });

    let started = Date.now();
    const finishStage = (label: string) => {
      stages.push({ label, seconds: Math.round((Date.now() - started) / 1000) });
      started = Date.now();
    };
    for (const [i, stage] of relay.entries()) {
      if (i > 0) finishStage(relay[i - 1]!.label);
      opts.onStage?.(stage, i, relay.length);
      onStage?.(stage.label, i + 1, relay.length);
      const toolOpts = { only: stage.sections, check: stage.check, finish: stage.finish };

      if (stage.id === "truth") {
        // #104 — several authors draft the truth independently; a judge picks.
        const drafts = Array.from({ length: TRUTH_DRAFTS }, () => new ScenarioPrep(seed.system));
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
            ).catch((e) => (notes.push(`一份真相初稿出错：${String(e)}`), "")),
          ),
        );
        const written = drafts.filter((d) => d.render().trim());
        if (written.length < TRUTH_DRAFTS)
          notes.push(`真相初稿只写出 ${written.length}/${TRUTH_DRAFTS} 份。`);
        if (written.length === 0) {
          finishStage(stage.label);
          return { report: report() };
        }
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
        ).catch((e) => (notes.push(`真相评审出错：${String(e)}`), ""));
        if (!/选第\s*\d+\s*稿/.test(verdict)) notes.push("真相评审没有给出选择，默认用了第 1 稿。");
        truthVerdict = verdict;
        opts.onReport?.("truth", verdict);
        prep.adopt(written[parseTruthPick(verdict, written.length) - 1]!);
        continue;
      }

      if (stage.id === "rehearsal") {
        const s = prep.scenario();
        if (!s) continue;
        const found = (
          await Promise.all(
            // ADR-0018: only key characters get an actor; the DM voices the rest.
            s.npcs
              .filter((n) => npcTier(s, n) === "key")
              // #126 — a character with variants is rehearsed once per way they may turn out.
              .flatMap((n) =>
                (n.variants?.length ? n.variants.map((v) => v.id) : [undefined]).map((v) =>
                  rehearse(s, n.id, [], v).catch((e) => `## ${n.id}\n（自演出错：${String(e)}）`),
                ),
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
        audit = await run(
          stage,
          prep,
          buildConsistencyAuditPrompt(seed.system, prep.render()),
          "请校对。",
          "none",
          1,
          AUDIT_TIMEOUT_MS,
        ).catch((e) => (notes.push(`一致性校对出错：${String(e)}`), ""));
        if (!audit.trim()) notes.push("一致性校对没有返回结果，主编没拿到校对清单。");
        opts.onReport?.("audit", audit);
        if (auditFound(audit)) extra = consistencyFixBrief(seed.system, audit);
      }
      await run(
        stage,
        prep,
        buildStagePrompt(seed, stage, stage.id === "revise" ? redTeam : undefined, extra),
        stage.id === "revise" ? "处理红队清单。" : "开始这一步。",
        toolOpts,
      );
    }
    finishStage(relay.at(-1)!.label);
    // The editor ran out of time but the draft already passes: take it.
    if (!done && prep.check().ok) {
      done = prep.scenario();
      notes.push("主编没有交稿，但草稿已经通过校验，直接收下。");
    }
    return { ...(done && { scenario: done }), report: report() };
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
    const r = await runOnce({
      systemPrompt,
      prompt,
      maxTurns: 1,
      timeoutMs: LINE_TIMEOUT_MS,
      ...(resume !== undefined && { resume }),
      ...(model !== undefined && { model }),
    });
    return { text: r.text.trim(), ...(r.session !== undefined && { session: r.session }) };
  };

  /**
   * A character played by an NPC agent and questioned by another, as a real
   * two-sided conversation: each side keeps its own session and only ever
   * receives the other's last line (no pasted transcript — Opus's safeguards
   * read that as a request for its reasoning). Then judged. Returns the
   * problems found, or "" when none; `lines` gets the dialogue.
   */
  const rehearse = async (
    s: Scenario,
    npcId: string,
    lines: string[] = [],
    /** #126 — which way they turned out, for a character with variants. */
    variant?: string,
  ): Promise<string> => {
    const name = s.npcs.find((n) => n.id === npcId)!.name + (variant ? `·${variant}` : "");
    let asker: string | undefined;
    let actor: string | undefined;
    let heard = "（你走到他面前，开口吧。）";
    for (let t = 0; t < REHEARSAL_TURNS; t++) {
      const q = await chat(buildInterrogatorPrompt(s, npcId), heard, asker);
      asker = q.session ?? asker;
      const question = spokenLine(q.text);
      lines.push(`${ruleSystem(s.system).vocabulary.character}：${question}`);
      const a = await chat(buildNpcActorPrompt(s, npcId, variant), question, actor);
      actor = a.session ?? actor;
      heard = spokenLine(a.text);
      lines.push(`${name}：${heard}`);
    }
    const verdict = (
      await chat(
        `你是挑刺的老 ${ruleSystem(s.system).vocabulary.host}，在检查一份模组里的人物写得好不好。`,
        buildRehearsalJudgePrompt(s, npcId, lines.join("\n")),
        undefined,
        opts.judgeModel ?? opts.model,
      )
    ).text;
    return verdict.startsWith("无问题") ? "" : `## ${name}（${npcId}）\n${verdict}`;
  };

  return { rehearse };
}
