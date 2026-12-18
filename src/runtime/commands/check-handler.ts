import type { ActorId } from "../../domain/ids.js";
import type { CheckSessionHandle } from "../../runtime/check-session.js";
import type { CommandEvent, CommandHandler } from "./command-router.js";
import type { SkillResolution } from "../../ports/skill-resolver.js";

/**
 * check-handler.ts — the `/check <modifier?>` handler (ADR-0013, #44), wired in
 * as the player-scoped `check` registration.
 *
 * The AIDM declared WHAT to roll via `call_check` (a pending check on the actor);
 * `/check` is the human's TRIGGER — it declares HOW (the extra dice its rule
 * system offers: CoC 奖励骰/惩罚骰, D&D 优势/劣势, #133) and pushes a
 * `{kind:"roll", modifier?}` turn into the channel's live AIDM session inbox,
 * where the engine resolves it via BCDice and the AIDM narrates the result. There
 * is NO AIDM auto-roll: a silent human simply holds the barrier (ADR-0003).
 *
 * Own-check only: the engine's `resolveRoll` already resolves ONLY the calling
 * actor's own pending; this handler additionally short-circuits with a friendly
 * ephemeral reply when the invoker has nothing pending (or no session is live),
 * so the player isn't left waiting on a roll the engine would no-op.
 *
 * ADR-0022 #140 — when the invoker's roll waits on their choice (a 机制村规's
 * 「用掉它」 / 「不用」), `/check use=yes|no` answers it.
 *
 * Headless: the session lookup, the actor resolver, and the reply are injected.
 */

export interface CheckHandlerDeps {
  /** The channel's live AIDM session (check-capability handle), or undefined. */
  readonly sessionFor: (channelId: string) => CheckSessionHandle | undefined;
  /** Map the invoker id to the actor id the engine keys checks by. */
  readonly resolveActor: (invokerId: string) => ActorId;
  /** Reply to the invoker (live: ephemeral interaction reply; tests: stub). */
  readonly reply: (text: string) => Promise<void>;
  /**
   * #133 — the extra dice the campaign's system offers (`checks.modifiers`):
   * the `modifier` option must name one (by id or label), else the player is
   * told which there are and nothing is rolled. Absent → passed through as given.
   */
  readonly modifiers?: (event: CommandEvent) => readonly { id: string; label: string }[];
  /**
   * #81 — place the requested skill on the campaign's standard vocabulary, so
   * the request and the DM's later `call_check` name the same entry (the #54
   * intent clears) and an unplaceable name is answered, not queued. Returns
   * the standard name, or the refusal to show. Absent → the name is kept as typed.
   */
  readonly resolveSkill?: (
    event: CommandEvent,
    text: string,
  ) => Promise<{ readonly skill: string } | { readonly refusal: string }>;
}

/** Shape a resolver's answer for {@link CheckHandlerDeps.resolveSkill}. */
export function toSkillAnswer(
  res: SkillResolution,
  refusal: () => string,
): { readonly skill: string } | { readonly refusal: string } {
  return res.ok ? { skill: res.entry.zh } : { refusal: refusal() };
}

/**
 * Read the free STRING `modifier` option against the system's extra dice (by
 * id or label, 「奖励骰」 = `bonus`). Empty → a straight roll; `refusal` when
 * it names none of them.
 */
function parseModifier(
  raw: string | undefined,
  offered: readonly { id: string; label: string }[] | undefined,
): { modifier?: string } | { refusal: string } {
  const v = raw?.trim() ?? "";
  if (v === "") return {};
  if (offered === undefined) return { modifier: v };
  const hit = offered.find((m) => m.id === v.toLowerCase() || m.label === v);
  if (hit) return { modifier: hit.id };
  return {
    refusal:
      offered.length > 0
        ? `「${v}」不是本团的加骰方式，可选：${offered.map((m) => m.label).join("、")}。`
        : `本团的检定没有加骰方式，直接掷即可。`,
  };
}

export function createCheckHandler(deps: CheckHandlerDeps): CommandHandler {
  return async (event: CommandEvent): Promise<void> => {
    const session = deps.sessionFor(event.channelId);
    const actor = deps.resolveActor(event.invokerId);

    if (session === undefined) {
      await deps.reply("你当前没有待掷的检定。");
      return;
    }

    // ADR-0022 #140 — their roll waits on their choice: `use` answers it.
    if (session.hasChoice?.(actor)) {
      const use = event.options["use"]?.trim().toLowerCase();
      if (use !== "yes" && use !== "no") {
        await deps.reply("掷骰结果在等你决定：用，还是不用。");
        return;
      }
      session.deliverTurn({ kind: "choose", take: use === "yes" }, actor);
      return;
    }

    // A pending check (the AIDM already 喊'd it) takes precedence: pull the trigger.
    if (session.hasPending(actor)) {
      const how = parseModifier(event.options["modifier"], deps.modifiers?.(event));
      if ("refusal" in how) {
        await deps.reply(how.refusal);
        return;
      }
      session.deliverTurn({ kind: "roll", ...how }, actor);
      return;
    }

    // #54 检定硬请求地板：nothing pending, but the player named a skill → register a
    // hard request the engine forces in front of the DM (DM 定难度). Without a skill
    // there is nothing to request — keep the friendly nothing-to-roll reply.
    const asked = event.options["skill"]?.trim();
    if (asked) {
      const answer = deps.resolveSkill ? await deps.resolveSkill(event, asked) : { skill: asked };
      if ("refusal" in answer) {
        await deps.reply(answer.refusal);
        return;
      }
      const { skill } = answer;
      session.requestCheck(actor, skill);
      await deps.reply(`已记下你要的检定「${skill}」，等 DM 定难度后再掷。`);
      return;
    }
    await deps.reply("你当前没有待掷的检定。");
  };
}
