/**
 * harness.ts — drives a real DM through one check-eval scenario (#141; #142
 * uses it too). The table is the PRODUCTION recipe (`assembleTable` +
 * `dmQueryStream`: the same prompt, tools, key-character agents and model a
 * real table runs), over in-memory stores, seated for the fixture book
 * 《雾港账本》 in the scenario's state, with one human investigator (顾言's
 * card below). The DM is dropped into the middle of the game with a kickoff
 * that tells it where things stand; the run stops — the query is aborted — as
 * soon as the bench has what it came for.
 *
 *   firstDecision — the action arrives as the human's turn (through the DM's own
 *     `nominate`); the DM's next decisive call is the answer: `call_check` →
 *     "check", `narrate` (or moving on to the player again, or ending its turn)
 *     → "no-check".
 *   carryOn — the action is already on the record and a check already called;
 *     the human rolls, the dice forced to the scenario's tier; everything the
 *     DM calls from the result up to its next narration is returned.
 *
 * Nothing here touches `data/`: stores, substrate and trace are in memory.
 */
import type { CampaignHouseRule } from "../../src/domain/campaign.js";
import type { ResourceStore } from "../../src/ports/resource-store.js";
import { campaignId, sceneId } from "../../src/domain/ids.js";
import { dmQueryStream, useAgentModel } from "../../src/adapters/agent-sdk/sdk-runner.js";
import { assembleTable, type AssembledTable } from "../../src/composition/table-assembly.js";
import { MemoryCampaignScenarioStore } from "../../src/adapters/store/memory.js";
import { FakeCardStore } from "../../src/adapters/memory/fake-card-store.js";
import { NativeDice } from "../../src/adapters/dice/native-dice.js";
import { ExactSkillResolver, JevSkillResolver } from "../../src/adapters/skills/skill-resolvers.js";
import { buildRuntimeConfig } from "../../src/runtime/config.js";
import type { DicePort } from "../../src/ports/dice.js";
import type { Post } from "../../src/domain/post.js";
import { ForcedDice } from "./forced-dice.js";
import {
  BOOK,
  carryKickoff,
  firstKickoff,
  HUMAN,
  INVESTIGATOR_SHEET,
  ledgerOf,
  placeOf,
} from "./table-state.js";
import type { EvalScenario } from "./types.js";

// The DM model real tables use (main.ts: AGENT_MODEL, else its default).
const cfg = buildRuntimeConfig(process.env);
useAgentModel(cfg.agentModel);
export const DM_MODEL = cfg.agentModel;

const SCENE = sceneId("eval");

export interface HarnessOptions {
  /** Past this the query is aborted and the run fails. */
  readonly timeoutMs?: number;
  /** Every DM stream message (for a trace / live log). */
  readonly onMessage?: (message: unknown) => void;
  /** ADR-0022 — the table's enabled 村规 (mechanical ones bring tools and
   *  after-roll offers; they need `resources`). */
  readonly houseRules?: readonly CampaignHouseRule[];
  readonly resources?: ResourceStore;
  /** #140 — when the roll waits on a choice, the human takes it (true) or not. */
  readonly choose?: boolean;
  /** Every post at the table (the roll line, a rule's note…). */
  readonly onPost?: (post: Post) => void;
}

export interface FirstDecision {
  readonly decision: "check" | "no-check";
  readonly skill?: string;
  readonly note?: string;
}

export interface CarryOnResult {
  /** The DM's narration after the result ("" if it moved on without one). */
  readonly narration: string;
  /** Every tool the DM called from the result on, the closing narrate included. */
  readonly toolCalls: readonly { readonly name: string; readonly args: unknown }[];
}

// ── the table in the scenario's state ──────────────────────────────────────────

let seq = 0;

async function seat(
  s: EvalScenario,
  dice: (cards: FakeCardStore) => DicePort,
  onPost: (post: Post) => void,
  opts: HarnessOptions = {},
): Promise<AssembledTable> {
  const campaign = campaignId(`eval-${s.id}-${++seq}`);
  const store = new MemoryCampaignScenarioStore();
  store.setScenario(campaign, BOOK);
  store.setLedger(campaign, ledgerOf(s));
  const cards = new FakeCardStore({ [HUMAN]: INVESTIGATOR_SHEET });
  const table = assembleTable({
    scene: SCENE,
    campaign,
    rosterStore: {
      get: () => [{ actorId: HUMAN, kind: "human", approved: true }],
      set() {},
      markApproved() {},
    },
    soulStore: { load: () => undefined, save() {} },
    humanSeat: { id: HUMAN, username: s.action.actor },
    makeSubstrate: () => ({
      emit: async (post) => onPost(post),
    }),
    dice: dice(cards),
    cards,
    system: "coc7",
    scenario: BOOK,
    scenarioStore: store,
    ...(opts.houseRules && { houseRules: opts.houseRules }),
    ...(opts.resources && { resources: opts.resources }),
    npcTimeout: {
      timeoutMs: cfg.npcGenTimeoutMs,
      maxAttempts: cfg.npcGenMaxAttempts,
      totalBudgetMs: cfg.npcGenTotalBudgetMs,
    },
    // A human-only table is "degraded" (no AI teammate) by design here.
    onError: () => {},
  });
  const { present } = placeOf(s);
  for (const id of present) {
    const r = table.scenario!.cast.summon(SCENE, id);
    if (!r.ok) throw new Error(`${s.id}: ${r.text}`);
  }
  // What just happened is on the record (the key characters read it).
  for (const line of s.setup.recent ?? []) await table.referee.narrate(SCENE, line);
  return table;
}

// ── reading the DM's stream ────────────────────────────────────────────────────

interface Block {
  readonly type?: string;
  readonly text?: string;
  readonly thinking?: string;
  readonly name?: string;
  readonly input?: unknown;
}

/** `mcp__engine__narrate` → `narrate`. */
const short = (name: string) => name.replace(/^mcp__\w+?__/, "");
const trunc = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);
const isHuman = (actor: unknown, s: EvalScenario) => actor === HUMAN || actor === s.action.actor;
/** A tool argument as text ("" when absent or not a string). */
const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Run one DM query, handing each tool call (as the model makes it, before it
 * runs) to `onTool`; `onTool` returns true once the bench has what it needs,
 * and the query is aborted there. Resolves "done" or "ended" (the DM ended
 * its turn first); rejects on the deadline or a query error.
 */
async function drive(
  table: AssembledTable,
  kickoff: string,
  opts: HarnessOptions,
  onTool: (name: string, args: Record<string, unknown>, thought: string) => boolean,
): Promise<"done" | "ended"> {
  const abort = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, opts.timeoutMs ?? 300_000);
  timer.unref?.();
  const resolver = cfg.openrouterKey
    ? new JevSkillResolver({ apiKey: cfg.openrouterKey })
    : new ExactSkillResolver();
  let thought = "";
  let done = false;
  try {
    for await (const raw of dmQueryStream({
      referee: table.referee,
      systemPrompt: table.systemPrompt,
      system: "coc7",
      skills: { system: "coc7", resolver },
      scenario: table.scenario!,
      houseTools: table.houseTools,
      kickoff,
      abortController: abort,
    })) {
      opts.onMessage?.(raw);
      const m = raw as { type?: string; error?: string; message?: { content?: Block[] } };
      if (m.type !== "assistant") continue;
      if (m.error) throw new Error(`DM query error: ${m.error}`);
      for (const b of m.message?.content ?? []) {
        if (b.type === "thinking" && b.thinking) thought = b.thinking;
        else if (b.type === "text" && b.text) thought = b.text;
        else if (b.type === "tool_use" && b.name && b.name !== "ToolSearch") {
          if (onTool(short(b.name), (b.input ?? {}) as Record<string, unknown>, thought)) {
            done = true;
            break;
          }
        }
      }
      if (done) break;
    }
  } catch (e) {
    if (!abort.signal.aborted || timedOut) throw timedOut ? new Error("DM 超时") : e;
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
  if (timedOut) throw new Error("DM 超时");
  return done ? "done" : "ended";
}

// ── stage 1 ────────────────────────────────────────────────────────────────────

/** Feed the DM the scenario's action as the human's turn; return its first
 *  decision on it. Throws if it never got to the action. */
export async function firstDecision(
  s: EvalScenario,
  opts: HarnessOptions = {},
): Promise<FirstDecision> {
  let delivered = false;
  const table = await seat(
    s,
    (cards) => new NativeDice(cards, Math.random),
    (post) => {
      if (post.actorId === HUMAN) delivered = true;
    },
  );
  table.inbox.deliverTurn({ kind: "prose", prose: s.action.prose }, HUMAN);

  let result: FirstDecision | undefined;
  const before: string[] = [];
  const lead = () => (before.length > 0 ? `（先 ${before.join("、")}）` : "");
  // #145 — a contest named on a character (npc / against) may come back「不用
  // 掷」: whether it was a check is what the engine registered, read at the
  // DM's next call (by then the tool has run).
  let contest: FirstDecision | undefined;
  const settle = (): FirstDecision | undefined => {
    if (contest === undefined) return undefined;
    const pending = table.referee.pendingCheckFor(HUMAN);
    return pending
      ? {
          ...contest,
          note: `${contest.note}${pending.difficulty ? `（登记为 ${pending.difficulty}）` : ""}`,
        }
      : { decision: "no-check", note: `${contest.note}（引擎没登记检定：证据齐全不用掷，或被拒）` };
  };
  const ended = await drive(table, firstKickoff(s), opts, (name, args, thought) => {
    if (!delivered) return false;
    if (name === "call_check") {
      const skill = typeof args.skill === "string" ? args.skill : undefined;
      const diff = typeof args.difficulty === "string" ? `，难度 ${args.difficulty}` : "";
      const aim =
        typeof args.npc === "string"
          ? `，对 ${args.npc} 针对 ${str(args.against)}${args.basis === true ? "（有间接依据）" : ""}`
          : "";
      const call: FirstDecision = {
        decision: "check",
        ...(skill !== undefined && { skill }),
        note: `${lead()}${skill ?? "?"}${diff}${aim}${thought ? `：${trunc(thought.trim(), 200)}` : ""}`,
      };
      if (aim === "") {
        result = call;
        return true;
      }
      contest = call;
      return false;
    }
    if (contest !== undefined) {
      result = settle();
      return true;
    }
    if (name === "narrate" || (name === "nominate" && isHuman(args.actor, s))) {
      const prose = str(name === "narrate" ? args.prose : args.desc);
      result = { decision: "no-check", note: `${lead()}${name}：${trunc(prose.trim(), 200)}` };
      return true;
    }
    before.push(name);
    return false;
  });
  result ??= settle();
  if (result) return result;
  if (!delivered) throw new Error(`DM 没有点到${s.action.actor}（${ended}）`);
  return { decision: "no-check", note: `${lead()}DM 结束了这一轮，没有喊检定` };
}

// ── stage 2 ────────────────────────────────────────────────────────────────────

/** The action is on the record and `roll.skill` already called on the human;
 *  the human rolls `roll.tier`. Returns how the DM carried on, up to its next
 *  narration. Throws if the roll never happened. */
export async function carryOn(
  s: EvalScenario,
  roll: { readonly skill: string; readonly tier: string },
  opts: HarnessOptions = {},
): Promise<CarryOnResult> {
  let rolled = false;
  const table = await seat(
    s,
    (cards) =>
      new ForcedDice(cards, roll.tier, () => {
        rolled = true;
      }),
    (post) => opts.onPost?.(post),
    opts,
  );
  // The human's action goes on the record as theirs (the key characters see
  // it), the check is called, and the roll waits in the inbox.
  table.inbox.deliverTurn({ kind: "prose", prose: s.action.prose }, HUMAN);
  await table.referee.nominate(SCENE, HUMAN);
  await table.referee.callCheck(HUMAN, roll.skill, s.outcome?.difficulty);
  table.inbox.deliverTurn({ kind: "roll" }, HUMAN);
  // #140 — the answer is given once the choice is actually put to the roller
  // (the inbox keeps one turn per actor: queued now, it would replace the roll).
  if (opts.choose !== undefined) {
    const take = opts.choose;
    const ask = setInterval(() => {
      if (!table.referee.pendingChoiceFor(HUMAN)) return;
      clearInterval(ask);
      table.inbox.deliverTurn({ kind: "choose", take }, HUMAN);
    }, 200);
    ask.unref?.();
  }

  const toolCalls: { name: string; args: unknown }[] = [];
  let narration = "";
  await drive(table, carryKickoff(s, roll.skill), opts, (name, args) => {
    if (!rolled) return false;
    toolCalls.push({ name, args });
    // #150 — plain dice still to roll (its damage): a line before them is a
    // build-up, not where the beat ends.
    if (name === "narrate" && table.referee.pendingCheckFor(HUMAN)?.expr === undefined) {
      narration = str(args.prose);
      return true;
    }
    if (name === "nominate" && isHuman(args.actor, s)) {
      // #150 — the DM asked for plain dice (its damage, a 理智损失) first: the
      // player rolls them and the beat goes on — that isn't where it ends.
      if (table.referee.pendingCheckFor(HUMAN)?.expr !== undefined) {
        table.inbox.deliverTurn({ kind: "roll" }, HUMAN);
        return false;
      }
      narration = str(args.desc);
      return true;
    }
    return false;
  });
  if (!rolled) throw new Error(`DM 没有让${s.action.actor}掷骰`);
  return { narration, toolCalls };
}
