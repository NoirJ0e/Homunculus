import { z } from "zod";
import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
  type SdkMcpToolDefinition,
} from "@anthropic-ai/claude-agent-sdk";
import { actorId, sceneId } from "../../domain/ids.js";
import { diceSumText, parseDiceSum } from "../../domain/dice-sum.js";
import type { Referee } from "../../engine/referee.js";
import type { RuleSystem } from "../../domain/campaign.js";
import type { CheckMode } from "../../domain/agent.js";
import { standardNames } from "../../domain/skills.js";
import type { ContestJudge } from "../../domain/scenario-ledger.js";
import { ruleSystem } from "../../rules/index.js";
import type { SkillResolverPort } from "../../ports/skill-resolver.js";
import { refusalText } from "../skills/skill-resolvers.js";
import type { BoundHouseTool } from "../../runtime/house-mechanics.js";

/** #81 — the campaign's system + resolver: `call_check` names a STANDARD entry
 *  (or is refused with candidates) instead of a free string that misses the
 *  sheet and silently rolls against 0. Absent → the legacy pass-through. */
export interface DmSkillOptions {
  readonly system: RuleSystem;
  readonly resolver: SkillResolverPort;
}

const ALL_MODES: readonly [CheckMode, ...CheckMode[]] = ["check", "attack", "save"];

/** #145 — what `call_check` says about naming a contest's target, when the
 *  table can rate one by evidence (a scenario, a system that has it). */
const CONTEST_HINT =
  "对重要人物的社交对抗（说服/恐吓/话术等，冲着他隐瞒的东西去）：填 npc（人物 id）和 against（他的一条谎言的 about id，或一个核心结论 id），不用写 difficulty——引擎按玩家已发现的相关线索算难度并告诉你为什么；一条相关线索都没拿到、但有间接线索或合理推理时加 basis=true。相关证据玩家全拿到了时，引擎会告诉你不用掷（不登记检定）。借东西、帮个忙这类不针对谎言的请求不填 npc/against，你按筹码自己定难度。";

/** #133 — `call_check`'s description in the table's dice language: its modes,
 *  how its difficulty is written, its standard skill names. */
function callCheckDescription(skills?: DmSkillOptions, contest?: ContestJudge): string {
  const head =
    "AIDM 喊检定：对某个角色就某项技能/难度发起检定（只喊不掷）。引擎登记为待掷，待该角色自己 roll 时由骰子裁决。仅 DM 可用。";
  if (!skills)
    return `${head}mode 区分 check（检定，默认）、attack（攻击，difficulty=目标 AC）、save（豁免）。`;
  const checks = ruleSystem(skills.system).checks;
  const modes = checks.modes.map((m) => `${m.id}（${m.label}）`).join("、");
  return (
    `${head}mode：${modes}，省略即 ${checks.modes[0]!.id}。${checks.difficulty.brief}。` +
    (contest && checks.difficulty.contest ? CONTEST_HINT : "") +
    `skill 用本系统的标准检定名（卡上没写的技能按规则书基础值判定）：${standardNames(checks.skills)}。说法不标准时引擎会自动归一；归不了会拒绝并给出候选，换标准名重喊即可。`
  );
}

/** What `call_check` makes of a contest's target (#145): nothing named, an
 *  error to correct, no roll (the evidence is all in), the params ignored
 *  (the table can't rate contests), or the engine's difficulty and why. */
type Rated =
  | { readonly kind: "error" | "no-roll" | "ignored"; readonly text: string }
  | {
      readonly kind: "rated";
      readonly difficulty: { readonly value: string; readonly label: string };
      readonly why: string;
    };

function rateContest(
  args: {
    readonly npc?: string | undefined;
    readonly against?: string | undefined;
    readonly basis?: boolean | undefined;
    readonly difficulty?: string | undefined;
  },
  skills?: DmSkillOptions,
  contest?: ContestJudge,
): Rated | undefined {
  if (args.npc === undefined && args.against === undefined) return undefined;
  const difficulties = skills && ruleSystem(skills.system).checks.difficulty;
  if (!difficulties?.contest || !contest)
    return {
      kind: "ignored",
      text: "（本团不按证据定社交对抗的难度：npc/against/basis 已忽略，难度照你写的）",
    };
  if (args.npc === undefined || args.against === undefined)
    return {
      kind: "error",
      text: "社交对抗要同时写 npc（人物 id）和 against（他的谎言的 about id，或核心结论 id）。不针对谎言的请求两个都不填，你自己定难度。",
    };
  const r = contest({
    npc: args.npc,
    against: args.against,
    ...(args.basis !== undefined && { basis: args.basis }),
  });
  if (r.kind === "refused") return { kind: "error", text: r.text };
  if (r.kind === "gives-in") return { kind: "no-roll", text: `没有登记检定。${r.text}` };
  const difficulty = difficulties.contest(r.need);
  const overridden =
    args.difficulty !== undefined
      ? `你写的难度「${args.difficulty}」不算数——社交对抗的难度由证据定。`
      : "";
  return {
    kind: "rated",
    difficulty,
    why: `难度由证据定：${r.text} → ${difficulty.label}。${overridden}成功也只交出他身上带着的线索（npc_card 里列的那几条），不把他知道的整个真相说破；点他时在 direction 里告诉他检定结果（desc 公开，只写戏内的话）。`,
  };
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
  /** #145 — rates a social contest by the evidence found (the scenario's
   *  ledger). Absent → `npc` / `against` are ignored, said so. */
  contest?: ContestJudge,
  /** ADR-0022 #140 — the tools the table's 机制村规 add (a refusal is an
   *  error result, its reason the text). */
  houseTools: readonly BoundHouseTool[] = [],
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
      "AIDM 串行点名（取代批量 await_actors，ADR-0003 改写）：点名一个在场角色 actor、附一句 in-fiction 的 cue 散文 desc，引擎阻塞这一槽直到该角色出手/掷骰/pass（真人沉默则无限期挂起=暂停/存档），然后把【该角色这一拍做了什么】+【本轮还剩谁没点 remaining】返回给你。`desc` 会公开发到场上（玩家看得见），只写戏内的话；`direction`（可选）只转给被点名的 AI 扮演角色（队友、重要人物），不上场——检定结果、他能交出哪些线索、守住什么，写在这里。点真人时 direction 不转达——你据此决定要不要喊检定、接下来点谁。引擎兜底：只能点 remaining 内的角色，点重复/点不在场会被拒；本轮全员点完才进下一轮（自动重置为全员）。仅 DM 可用。",
      {
        sceneId: z.string(),
        actor: z.string(),
        desc: z.string().optional(),
        // #160 — the private channel to an AI-played character.
        direction: z.string().optional(),
      },
      async (args) => {
        // arch-C3: the beat receipt (result + remaining + the #54 intents floor)
        // is rendered by the ENGINE — this adapter is a pass-through, so every DM
        // front-end gets the same receipt and the floor can't be forgotten here.
        const res = await referee.nominate(
          sceneId(args.sceneId),
          actorId(args.actor),
          args.desc,
          args.direction,
        );
        return { content: [{ type: "text", text: res.dmText }] };
      },
    ),
    tool(
      "call_check",
      callCheckDescription(skills, contest),
      {
        actor: z.string(),
        skill: z.string(),
        difficulty: z.string().optional(),
        // #145 — a social contest's target: the difficulty is the evidence's.
        npc: z.string().optional(),
        against: z.string().optional(),
        basis: z.boolean().optional(),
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
        // #145 — a social contest against a character: the engine rates it by
        // the evidence found (or says no roll is needed), not the DM's feel.
        const rated = rateContest(args, skills, contest);
        if (rated?.kind === "error")
          return { content: [{ type: "text", text: rated.text }], isError: true };
        if (rated?.kind === "no-roll") return { content: [{ type: "text", text: rated.text }] };
        if (rated?.kind === "ignored") note += rated.text;
        // #133 — the difficulty in the system's own terms (a CoC DM's 「DC 15」
        // is refused with the bands it has).
        let difficulty = args.difficulty;
        if (rated?.kind === "rated") {
          difficulty = rated.difficulty.value;
          note += `（${rated.difficulty.label}）`;
        } else if (skills) {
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
          content: [
            {
              type: "text",
              text:
                `check called on ${args.actor}: ${skill}${note}` +
                (rated?.kind === "rated" ? `\n${rated.why}` : ""),
            },
          ],
        };
      },
    ),
    // ADR-0023 #157 — 体力 and death are the engine's call.
    tool(
      "deal_damage",
      "世界的伤害（怪物的爪子、摔下楼、火、爆炸）落到一个角色身上：`dice` 写伤害骰（如 1D6、2D6+2），引擎来掷，扣到他的体力上，按规则判定重伤、昏迷、濒死、死亡，并告诉你接下来要做什么。调查员打人用 call_roll 的 target，不用这个。仅 DM 可用。",
      { actor: z.string(), dice: z.string(), why: z.string() },
      async (args) => {
        const need = parseDiceSum(args.dice);
        if (!need)
          return {
            content: [{ type: "text", text: `「${args.dice}」不是能掷的骰子。` }],
            isError: true,
          };
        const text = await referee.dealDamage(actorId(args.actor), diceSumText(need), args.why);
        return { content: [{ type: "text", text }] };
      },
    ),
    tool(
      "stabilize",
      "濒死的角色被急救或医学检定成功救下之后调用：引擎把他稳住（体力回到 1，仍是重伤）。是不是救下了由检定定，你只在检定成功后调。仅 DM 可用。",
      { actor: z.string() },
      async (args) => ({
        content: [{ type: "text", text: referee.stabilize(actorId(args.actor)) }],
      }),
    ),
    tool(
      "call_roll",
      "AIDM 叫一个角色掷骰（#150）——不是检定，是该由他亲手掷的骰子：理智损失、伤害之类。`for` 写掷来做什么（「理智损失」「伤害」），`dice` 写骰子：若干 NdM 与常数相加，如 1D4、1D6+1D4、2D6+3。伤害骰填 `target`（挨打的人）：掷出的点数由引擎扣到他的体力上，并告诉你他伤得怎样。只登记不掷：喊完 nominate 他，他掷完你拿到总点数。会替换他还没掷的检定。仅 DM 可用。",
      { actor: z.string(), for: z.string(), dice: z.string(), target: z.string().optional() },
      async (args) => {
        const need = parseDiceSum(args.dice);
        if (!need)
          return {
            content: [
              {
                type: "text",
                text: `「${args.dice}」不是能掷的骰子：只写若干 NdM 与常数相加减（如 1D4、1D6+1D4、2D6+3），骰子不能减，最多 20 颗、每颗最多 100 面。`,
              },
            ],
            isError: true,
          };
        const expr = diceSumText(need);
        referee.callRoll(
          actorId(args.actor),
          args.for,
          expr,
          args.target !== undefined ? actorId(args.target) : undefined,
        );
        return {
          content: [{ type: "text", text: `roll called on ${args.actor}: ${args.for} ${expr}` }],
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
      "AIDM 把一个角色加入场景（ADR-0005）：他从此刻起看得到这个场景里说的话，加入之前的看不到——要他知道之前的事，就在戏里让在场的人告诉他（ADR-0023）。仅 DM 可用。",
      { sceneId: z.string(), actor: z.string() },
      async (args) => {
        referee.addMember(sceneId(args.sceneId), actorId(args.actor));
        return { content: [{ type: "text", text: `${args.actor} → ${args.sceneId}` }] };
      },
    ),
    tool(
      "remove_member",
      "AIDM 把一个角色移出场景（ADR-0005）：他从此刻起看不到这个场景里说的话，在场时看到的他仍然记得（ADR-0023）。仅 DM 可用。",
      { sceneId: z.string(), actor: z.string() },
      async (args) => {
        referee.removeMember(sceneId(args.sceneId), actorId(args.actor));
        return { content: [{ type: "text", text: `${args.actor} ✕ ${args.sceneId}` }] };
      },
    ),
    ...houseTools.map((t) =>
      tool(t.name, t.description, t.params, async (args) => {
        const r = t.run(args);
        return {
          content: [{ type: "text" as const, text: r.text }],
          ...(!r.ok && { isError: true }),
        };
      }),
    ),
  ];
}

/** Build the DM's in-process MCP tool server (the engine's referee surface). */
export function createDmMcpServer(
  referee: Referee,
  skills?: DmSkillOptions,
  onNarrate?: () => string | undefined,
  contest?: ContestJudge,
  houseTools?: readonly BoundHouseTool[],
): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: "engine",
    version: "0.1.0",
    tools: dmTools(referee, skills, onNarrate, contest, houseTools),
  });
}
