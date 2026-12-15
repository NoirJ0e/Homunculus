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
  buildInterrogatorPrompt,
  buildNpcActorPrompt,
  buildRehearsalJudgePrompt,
  TRUTH_ANGLES,
  TRUTH_DRAFTS,
  type PrepStage,
} from "./full-prep-plan.js";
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
    /** The truth judge's verdict and the merged red-team + rehearsal report. */
    readonly onReport?: (kind: "truth" | "review", text: string) => void;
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
      toolOpts: PrepToolOptions,
      maxTurns = 80,
    ): Promise<string> => {
      const names = prepTools(on, () => {}, toolOpts).map((t) => `mcp__prep__${t.name}`);
      let said = "";
      for await (const message of query({
        prompt,
        options: {
          ...ISOLATED,
          systemPrompt,
          ...(names.length > 0 && {
            mcpServers: { prep: createPrepMcpServer(on, (s) => (done = s), toolOpts) },
          }),
          allowedTools: names,
          permissionMode: "bypassPermissions",
          maxTurns,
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
      return said;
    };
    const readOnly = { only: [], check: false, finish: false } as const;

    /** One plain reply, no tools (a line of dialogue, a verdict). */
    const chat = async (stage: PrepStage, systemPrompt: string, prompt: string) => {
      let said = "";
      for await (const message of query({
        prompt,
        options: {
          ...ISOLATED,
          systemPrompt,
          maxTurns: 1,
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
      }
      return said.trim();
    };

    /** #105 — a character played by an NPC agent, questioned, then judged. */
    const rehearse = async (stage: PrepStage, s: Scenario, npcId: string): Promise<string> => {
      const name = s.npcs.find((n) => n.id === npcId)!.name;
      const lines: string[] = [];
      const say = () => `${lines.join("\n") || "（对话刚开始）"}\n\n轮到你说。`;
      for (let t = 0; t < REHEARSAL_TURNS; t++) {
        lines.push(`调查员：${await chat(stage, buildInterrogatorPrompt(s, npcId), say())}`);
        lines.push(`${name}：${await chat(stage, buildNpcActorPrompt(s, npcId), say())}`);
      }
      const verdict = await chat(
        stage,
        "你是挑刺的老 KP。",
        buildRehearsalJudgePrompt(s, npcId, lines.join("\n")),
      );
      return verdict.startsWith("无问题") ? "" : `## ${name}（${npcId}）\n${verdict}`;
    };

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
          { only: [], check: false, finish: false },
          1,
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
              rehearse(stage, s, n.id).catch((e) => `## ${n.id}\n（自演出错：${String(e)}）`),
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
      await run(
        stage,
        prep,
        buildStagePrompt(seed, stage, stage.id === "revise" ? redTeam : undefined),
        stage.id === "revise" ? "处理红队清单。" : "开始这一步。",
        toolOpts,
      );
    }
    return done;
  };
}
