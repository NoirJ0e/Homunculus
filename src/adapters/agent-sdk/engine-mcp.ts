import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import { actorId, sceneId } from "../../domain/ids.js";
import type { Referee } from "../../engine/referee.js";
import type { RuleSystem } from "../../domain/campaign.js";
import type { CheckMode } from "../../domain/agent.js";
import { standardNames } from "../../domain/skills.js";
import { ruleSystem } from "../../rules/index.js";
import type { SkillResolverPort } from "../../ports/skill-resolver.js";
import { refusalText } from "../skills/skill-resolvers.js";

/** #81 — the campaign's system + resolver: `call_check` names a STANDARD entry
 *  (or is refused with candidates) instead of a free string that misses the
 *  sheet and silently rolls against 0. Absent → the legacy pass-through. */
export interface DmSkillOptions {
  readonly system: RuleSystem;
  readonly resolver: SkillResolverPort;
}

const ALL_MODES: readonly [CheckMode, ...CheckMode[]] = ["check", "attack", "save"];

/** #133 — `call_check`'s description in the table's dice language: its modes,
 *  how its difficulty is written, its standard skill names. */
function callCheckDescription(skills?: DmSkillOptions): string {
  const head =
    "AIDM 喊检定：对某个角色就某项技能/难度发起检定（只喊不掷）。引擎登记为待掷，待该角色自己 roll 时由骰子裁决。仅 DM 可用。";
  if (!skills)
    return `${head}mode 区分 check（检定，默认）、attack（攻击，difficulty=目标 AC）、save（豁免）。`;
  const checks = ruleSystem(skills.system).checks;
  const modes = checks.modes.map((m) => `${m.id}（${m.label}）`).join("、");
  return (
    `${head}mode：${modes}，省略即 ${checks.modes[0]!.id}。${checks.difficulty.brief}。` +
    `skill 用本系统的标准检定名（卡上没写的技能按规则书基础值判定）：${standardNames(checks.skills)}。说法不标准时引擎会自动归一；归不了会拒绝并给出候选，换标准名重喊即可。`
  );
}

/**
 * Engine-as-MCP-referee adapter (ADR-0009). Wraps the pure {@link Referee}'s
 * methods into in-process Agent-SDK MCP tools (`createSdkMcpServer` + `tool()`,
 * Zod schemas). The tool handlers are same-process closures that call the
 * referee directly — zero IPC, shared state.
 *
 * This is an ADAPTER (not part of the engine) precisely because it imports the
 * Agent SDK; the engine purity guard forbids that import under the engine ring.
 *
 * The DM/NPC tool partition is the physical form of pure-narrative co-governance
 * (ADR-0002): the DM server carries `narrate` (and, in later slices, the state
 * writes); the NPC server never will. This slice (#15) ships the DM `narrate`.
 */
export function dmTools(
  referee: Referee,
  skills?: DmSkillOptions,
  /** #96 — told of every narration; may return an engine nudge to append
   *  (the scenario's beat counter, ADR-0017). */
  onNarrate?: () => string | undefined,
): SdkMcpToolDefinition<any>[] {
  return [
    tool(
      "narrate",
      "AIDM 发叙事：把一段散文落到指定场景的记录并广播给在场者。仅 DM 可用。",
      { sceneId: z.string(), prose: z.string() },
      async (args) => {
        await referee.narrate(sceneId(args.sceneId), args.prose);
        const hint = onNarrate?.();
        return {
          content: [{ type: "text", text: `narrated → ${args.sceneId}${hint ? `\n${hint}` : ""}` }],
        };
      },
    ),
    tool(
      "nominate",
      "AIDM 串行点名（取代批量 await_actors，ADR-0003 改写）：点名一个在场角色 actor、附一句 in-fiction 的 cue 散文 desc，引擎阻塞这一槽直到该角色出手/掷骰/pass（真人沉默则无限期挂起=暂停/存档），然后把【该角色这一拍做了什么】+【本轮还剩谁没点 remaining】返回给你——你据此决定要不要喊检定、接下来点谁。引擎兜底：只能点 remaining 内的角色，点重复/点不在场会被拒；本轮全员点完才进下一轮（自动重置为全员）。仅 DM 可用。",
      { sceneId: z.string(), actor: z.string(), desc: z.string().optional() },
      async (args) => {
        // arch-C3: the beat receipt (result + remaining + the #54 intents floor)
        // is rendered by the ENGINE — this adapter is a pass-through, so every DM
        // front-end gets the same receipt and the floor can't be forgotten here.
        const res = await referee.nominate(sceneId(args.sceneId), actorId(args.actor), args.desc);
        return { content: [{ type: "text", text: res.dmText }] };
      },
    ),
    tool(
      "call_check",
      callCheckDescription(skills),
      {
        actor: z.string(),
        skill: z.string(),
        difficulty: z.string().optional(),
        // Only the modes the table's system has (a CoC table: check).
        mode: z
          .enum(
            skills
              ? (ruleSystem(skills.system).checks.modes.map((m) => m.id) as [
                  CheckMode,
                  ...CheckMode[],
                ])
              : ALL_MODES,
          )
          .optional(),
      },
      async (args) => {
        let skill = args.skill;
        let note = "";
        // #133 — the difficulty in the system's own terms (a CoC DM's 「DC 15」
        // is refused with the bands it has).
        let difficulty = args.difficulty;
        if (skills) {
          const d = ruleSystem(skills.system).checks.difficulty.parse(args.difficulty);
          if ("refusal" in d)
            return { content: [{ type: "text", text: d.refusal }], isError: true };
          if (difficulty !== undefined) {
            difficulty = d.value;
            note += `（${d.label}）`;
          }
        }
        // Attacks name a weapon/attack, not a check entry: left as-is.
        if (skills && args.mode !== "attack") {
          const res = await skills.resolver.resolve(skills.system, args.skill);
          if (!res.ok) {
            return {
              content: [{ type: "text", text: refusalText(skills.system, args.skill, res) }],
              isError: true,
            };
          }
          skill = res.entry.zh;
          if (skill !== args.skill) note += `（「${args.skill}」按「${skill}」登记）`;
        }
        await referee.callCheck(actorId(args.actor), skill, difficulty, args.mode);
        return {
          content: [{ type: "text", text: `check called on ${args.actor}: ${skill}${note}` }],
        };
      },
    ),
    tool(
      "read_card",
      "AIDM 只读查看某角色的机械数值卡（ADR-0001/0002）。只读——没有 write_card：骰子权威（v1 = NativeDice）是角色卡的唯一写者。仅 DM 可用。",
      { actor: z.string() },
      async (args) => {
        const sheet = referee.readCard(actorId(args.actor));
        return { content: [{ type: "text", text: JSON.stringify(sheet ?? null) }] };
      },
    ),
    tool(
      "add_member",
      "AIDM 把一个角色加入场景（ADR-0005）：其可见地平线随即包含该场景的记录。仅 DM 可用。",
      { sceneId: z.string(), actor: z.string() },
      async (args) => {
        referee.addMember(sceneId(args.sceneId), actorId(args.actor));
        return { content: [{ type: "text", text: `${args.actor} → ${args.sceneId}` }] };
      },
    ),
    tool(
      "remove_member",
      "AIDM 把一个角色移出场景（ADR-0005）：该场景的记录随即离开其地平线。仅 DM 可用。",
      { sceneId: z.string(), actor: z.string() },
      async (args) => {
        referee.removeMember(sceneId(args.sceneId), actorId(args.actor));
        return { content: [{ type: "text", text: `${args.actor} ✕ ${args.sceneId}` }] };
      },
    ),
  ];
}

/** Build the DM's in-process MCP tool server (the engine's referee surface). */
export function createDmMcpServer(
  referee: Referee,
  skills?: DmSkillOptions,
  onNarrate?: () => string | undefined,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "engine",
    version: "0.1.0",
    tools: dmTools(referee, skills, onNarrate),
  });
}
