import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Scenario } from "../../domain/scenario.js";
import { ScenarioPrep } from "../../runtime/scenario-prep.js";
import {
  buildRedTeamPrompt,
  buildStagePrompt,
  FULL_PREP_STAGES,
  mergeRedTeam,
  RED_TEAM_ROLES,
  type PrepStage,
} from "./full-prep-plan.js";
import { createPrepMcpServer, prepTools } from "./prep-mcp.js";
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
  } = {},
): FullPrep {
  return async (seed, onStage) => {
    const prep = new ScenarioPrep();
    let done: Scenario | undefined;
    let redTeam = "";
    /** One read-only query; returns what it said (a red-team report). */
    const readOnly = async (stage: PrepStage, systemPrompt: string): Promise<string> => {
      let said = "";
      const toolOpts = { only: [], check: false, finish: false } as const;
      for await (const message of query({
        prompt: "开始推演。",
        options: {
          ...ISOLATED,
          systemPrompt,
          mcpServers: { prep: createPrepMcpServer(prep, () => {}, toolOpts) },
          allowedTools: ["mcp__prep__read_draft"],
          permissionMode: "bypassPermissions",
          maxTurns: 20,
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
      return said;
    };

    for (const [i, stage] of FULL_PREP_STAGES.entries()) {
      opts.onStage?.(stage, i, FULL_PREP_STAGES.length);
      onStage?.(stage.label, i + 1, FULL_PREP_STAGES.length);
      if (stage.id === "redteam") {
        // #103 — one agent per 刁民 playstyle, in parallel, each to the end.
        const reports = await Promise.all(
          RED_TEAM_ROLES.map(async (role) => ({
            role,
            report: await readOnly(stage, buildRedTeamPrompt(seed, role)).catch(
              (e) => `（推演出错：${String(e)}）`,
            ),
          })),
        );
        redTeam = mergeRedTeam(reports);
        continue;
      }
      const toolOpts = { only: stage.sections, check: stage.check, finish: stage.finish };
      const names = prepTools(prep, () => {}, toolOpts).map((t) => `mcp__prep__${t.name}`);
      let said = "";
      const stream = query({
        prompt: stage.id === "revise" ? "处理红队清单。" : "开始这一步。",
        options: {
          ...ISOLATED,
          systemPrompt: buildStagePrompt(seed, stage, stage.id === "revise" ? redTeam : undefined),
          mcpServers: { prep: createPrepMcpServer(prep, (s) => (done = s), toolOpts) },
          allowedTools: names,
          permissionMode: "bypassPermissions",
          maxTurns: 80,
          ...(opts.model !== undefined && { model: opts.model }),
        },
      });
      for await (const message of stream) {
        opts.onMessage?.(stage, message);
        const m = message as {
          type: string;
          message?: { content?: Array<{ type: string; text?: string }> };
        };
        if (m.type === "assistant")
          for (const b of m.message?.content ?? []) if (b.type === "text") said += b.text ?? "";
        if (done) break;
      }
      if (stage.id === "redteam") redTeam = said.trim() || "（红队没有提出问题）";
    }
    return done;
  };
}
