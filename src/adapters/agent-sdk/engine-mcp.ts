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
import { standardNames } from "../../domain/skills.js";
import type { SkillResolverPort } from "../../ports/skill-resolver.js";
import { refusalText } from "../skills/skill-resolvers.js";

/** #81 — the campaign's system + resolver: `call_check` names a STANDARD entry
 *  (or is refused with candidates) instead of a free string that misses the
 *  sheet and silently rolls against 0. Absent → the legacy pass-through. */
export interface DmSkillOptions {
  readonly system: RuleSystem;
  readonly resolver: SkillResolverPort;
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
  /** #96 — told of every narration; may return an engine nudge to append.
   *  Present = the campaign runs a scenario (ADR-0017): the template spine
   *  tools are left out entirely — allowedTools doesn't restrict under
   *  bypassPermissions, and a live DM did call the bare advance_clock. */
  onNarrate?: () => string | undefined,
  /** The template plot spine's tools (ADR-0007, deprecated): only a D&D table
   *  without a scenario still steers by it. Default: no scenario → on. */
  spine: boolean = onNarrate === undefined,
): SdkMcpToolDefinition<any>[] {
  const all = [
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
      "AIDM 喊检定：对某个角色就某项技能/难度发起检定（只喊不掷）。引擎登记为待掷，待该角色自己 roll 时由骰子裁决。mode 区分 check（属性检定，默认）与 attack（攻击骰，difficulty=目标 AC）。仅 DM 可用。" +
        (skills
          ? `skill 用本系统的标准检定名（卡上没写的技能按规则书基础值判定）：${standardNames(skills.system)}。说法不标准时引擎会自动归一；归不了会拒绝并给出候选，换标准名重喊即可。`
          : ""),
      {
        actor: z.string(),
        skill: z.string(),
        difficulty: z.string().optional(),
        mode: z.enum(["check", "attack"]).optional(),
      },
      async (args) => {
        let skill = args.skill;
        let note = "";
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
          if (skill !== args.skill) note = `（「${args.skill}」按「${skill}」登记）`;
        }
        await referee.callCheck(actorId(args.actor), skill, args.difficulty, args.mode);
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
      "advance_milestone",
      "AIDM 判定当前里程碑达成：推进剧情脊柱游标到下一节点（ADR-0007）。仅 DM 可用。",
      {},
      async () => {
        referee.advanceMilestone();
        const cur = referee.cursorState()?.currentMilestone ?? "<spine-done>";
        return { content: [{ type: "text", text: `milestone → ${cur}` }] };
      },
    ),
    tool(
      "discover_lead",
      "AIDM 记录一条线索面包屑（软引力的燃料，ADR-0007）。仅 DM 可用。",
      { lead: z.string() },
      async (args) => {
        referee.discoverLead(args.lead);
        return { content: [{ type: "text", text: `lead recorded: ${args.lead}` }] };
      },
    ),
    tool(
      "advance_clock",
      "AIDM 推进一个隐藏世界时钟（反派计划/沦陷度，ADR-0007）。玩家永远只感知定性程度，看不到数字。仅 DM 可用。",
      { clockId: z.string() },
      async (args) => {
        referee.advanceClock(args.clockId);
        return { content: [{ type: "text", text: `clock ticked: ${args.clockId}` }] };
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
  const spineTools = new Set(["advance_milestone", "discover_lead", "advance_clock"]);
  return spine ? all : all.filter((t) => !spineTools.has(t.name));
}

/**
 * The NPC's in-process MCP tool surface (ADR-0009). The DM/NPC partition is
 * physical: NPCs get `roll` and NOTHING else — never `narrate`, `call_check`,
 * or `read_card`. `roll` resolves only the calling character's OWN pending
 * check (enforced in the referee); there is no way to roll another's.
 */
export function npcTools(referee: Referee): SdkMcpToolDefinition<any>[] {
  return [
    tool(
      "roll",
      "角色掷骰：解析 AIDM 对自己喊的待掷检定（.ra）。只能掷自己的待掷检定。掷骰的实际裁决发生在引擎拉起该角色的出手槽时。",
      { actor: z.string() },
      async (args) => {
        // The roll is resolved by the engine during `await_actors` (the round
        // pulls the actor up and consumes its own pending check). This tool is
        // the NPC-side signal of intent; it carries no resolution itself.
        void referee;
        return { content: [{ type: "text", text: `roll intent: ${args.actor}` }] };
      },
    ),
  ];
}

/** Build the DM's in-process MCP tool server (the engine's referee surface). */
export function createDmMcpServer(
  referee: Referee,
  skills?: DmSkillOptions,
  onNarrate?: () => string | undefined,
  spine?: boolean,
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "engine",
    version: "0.1.0",
    tools: dmTools(referee, skills, onNarrate, spine),
  });
}

/** Build the NPC's in-process MCP tool server — the `roll`-only partition. */
export function createNpcMcpServer(referee: Referee): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({ name: "engine-npc", version: "0.1.0", tools: npcTools(referee) });
}
