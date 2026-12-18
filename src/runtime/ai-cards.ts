import type { ActorId, CampaignId } from "../domain/ids.js";
import type { RosterEntry } from "../domain/card-lifecycle.js";
import type { RecollectionStore } from "../ports/dreamer.js";
import type { RuleSystem } from "../domain/campaign.js";
import type { PastCampaign, Recollection } from "../domain/recollection.js";
import type { Soul } from "../domain/soul.js";
import type { CharacterSheet } from "../ports/card-store.js";
import type { CardVault } from "../ports/card-vault.js";
import { ruleSystem } from "../rules/index.js";

/**
 * ai-cards.ts — an AI teammate's own card (ADR-0023 #159): the same thing as a
 * player's vault card, kept in its adder's vault but never shown there. It is
 * what makes a teammate the same person campaign after campaign: each ending
 * writes the campaign back onto it, a death seals it, and the next table picks
 * it from a list of one's own teammates.
 */

export interface WriteBack {
  readonly vault: CardVault;
  readonly campaign: string;
  /** The book's title. */
  readonly title: string;
  /** The ending reached, in words. */
  readonly ending?: string;
  readonly endedAt: string;
  readonly actor: ActorId;
  /** Who they became at this table (their persona core may have grown). */
  readonly soul?: Soul;
  readonly sheet?: CharacterSheet;
  /** What they kept of it (the ending dream's). */
  readonly recollection?: Recollection;
}

/** Write a campaign back onto an AI teammate's card; false = no such card. */
export function writeBack(w: WriteBack): boolean {
  const card = w.vault.get(w.actor);
  if (card === undefined || card.kind !== "ai") return false;
  const r = w.recollection;
  const entry: PastCampaign = {
    campaign: w.campaign,
    title: w.title,
    ...(w.ending !== undefined && { ending: w.ending }),
    endedAt: w.endedAt,
    // The cites pointed into this campaign's record: they don't travel.
    entries: (r?.entries ?? []).map((e) => ({
      kind: e.kind,
      text: e.text,
      ...(e.source !== undefined && { source: e.source }),
      ...(e.confidence !== undefined && { confidence: e.confidence }),
    })),
    ...(r?.changelog && r.changelog.length > 0 && { changelog: r.changelog }),
  };
  w.vault.save({
    ...card,
    ...(w.soul && { soul: { ...w.soul, id: card.soul.id } }),
    ...(w.sheet && { sheet: w.sheet }),
    past: [...(card.past ?? []).filter((p) => p.campaign !== w.campaign), entry],
    ...(r?.sealed && !card.sealed && { sealed: { campaign: w.campaign, at: w.endedAt } }),
  });
  return true;
}

/** A campaign ended: every AI teammate at it with a card gets it written
 *  back. Returns how many were. */
export function writeBackCampaign(o: {
  readonly vault: CardVault;
  readonly campaign: CampaignId;
  readonly title: string;
  readonly ending?: string;
  readonly endedAt: string;
  readonly roster: readonly RosterEntry[];
  readonly soulOf: (actor: ActorId) => Soul | undefined;
  readonly sheetOf: (actor: ActorId) => CharacterSheet | undefined;
  readonly recollections: RecollectionStore;
}): number {
  let n = 0;
  for (const e of o.roster) {
    if (e.kind !== "ai") continue;
    const soul = o.soulOf(e.actorId);
    const sheet = o.sheetOf(e.actorId);
    const recollection = o.recollections.load(o.campaign, e.actorId);
    const done = writeBack({
      vault: o.vault,
      campaign: o.campaign,
      title: o.title,
      ...(o.ending !== undefined && { ending: o.ending }),
      endedAt: o.endedAt,
      actor: e.actorId,
      ...(soul && { soul }),
      ...(sheet && { sheet }),
      ...(recollection && { recollection }),
    });
    if (done) n += 1;
  }
  return n;
}

/**
 * 补建: AI teammates made before #159 live only inside their campaign. Each
 * one with a soul and a sheet gets a card of its own (its campaign's owner's,
 * dated to the campaign), with no past — what it is is enough to bring it
 * back. Idempotent. Returns how many were made.
 */
export function backfillAiCards(o: {
  readonly vaultOf: (owner: string) => CardVault;
  readonly campaigns: readonly {
    readonly campaign: CampaignId;
    readonly owner: string;
    readonly createdAt: string;
    readonly roster: readonly RosterEntry[];
    readonly soulOf: (actor: ActorId) => Soul | undefined;
    readonly sheetOf: (actor: ActorId) => CharacterSheet | undefined;
  }[];
}): number {
  let n = 0;
  for (const c of o.campaigns) {
    const vault = o.vaultOf(c.owner);
    for (const e of c.roster) {
      if (e.kind !== "ai" || vault.get(e.actorId) !== undefined) continue;
      const soul = c.soulOf(e.actorId);
      const sheet = c.sheetOf(e.actorId);
      if (!soul || !sheet) continue;
      vault.save({
        id: e.actorId,
        kind: "ai",
        system: sheet.system,
        createdAt: c.createdAt,
        origin: c.campaign,
        soul,
        sheet,
      });
      n += 1;
    }
  }
  return n;
}

/** They died (#158): their card is sealed at once — kept, never listed again. */
export function sealCard(vault: CardVault, actor: ActorId, campaign: string, at: string): void {
  const card = vault.get(actor);
  if (card?.kind === "ai" && !card.sealed) vault.save({ ...card, sealed: { campaign, at } });
}

/** One row of the list: who, what they do, and the last table you shared. */
export interface AiTeammateView {
  readonly id: string;
  readonly name: string;
  readonly occupation?: string;
  /** The last campaign with them: the book and when (ended, or began). */
  readonly last?: { readonly title: string; readonly at: string };
}

const PINYIN = new Intl.Collator("zh-Hans-u-co-pinyin");
/** The first character of each pinyin initial, in order (Intl's pinyin collation). */
const BOUNDS: readonly (readonly [string, string])[] = [
  ["A", "阿"],
  ["B", "八"],
  ["C", "嚓"],
  ["D", "哒"],
  ["E", "妸"],
  ["F", "发"],
  ["G", "旮"],
  ["H", "哈"],
  ["J", "讥"],
  ["K", "咔"],
  ["L", "垃"],
  ["M", "妈"],
  ["N", "拏"],
  ["O", "噢"],
  ["P", "妑"],
  ["Q", "七"],
  ["R", "呥"],
  ["S", "仨"],
  ["T", "他"],
  ["W", "屲"],
  ["X", "夕"],
  ["Y", "丫"],
  ["Z", "帀"],
];

/** A name's first letter: the letter itself, or a Chinese name's pinyin
 *  initial — so 「Alice」 and 「阿彩」 sort together under A. */
export function nameInitial(name: string): string {
  const ch = name.trim()[0] ?? "";
  if (/[A-Za-z]/.test(ch)) return ch.toUpperCase();
  let found = "#";
  for (const [letter, first] of BOUNDS) {
    if (PINYIN.compare(ch, first) >= 0) found = letter;
    else break;
  }
  return found;
}

const byName = (a: string, b: string) =>
  nameInitial(a).localeCompare(nameInitial(b)) || PINYIN.compare(a, b);

/**
 * The teammates one may bring to a table: their own, alive, of its system,
 * not already at it. Those who came through a whole campaign first; each
 * group by name (pinyin / letter).
 */
export function aiTeammates(o: {
  readonly vault: CardVault;
  readonly system: RuleSystem;
  readonly seated: ReadonlySet<string>;
  /** A campaign's book title (for one that hasn't ended yet). */
  readonly titleOf: (campaign: string) => string | undefined;
}): AiTeammateView[] {
  const rows = o.vault
    .listAi()
    .filter((c) => !c.sealed && c.system === o.system && !o.seated.has(c.id))
    .map((c) => {
      const p = c.past?.at(-1);
      const originTitle = c.origin !== undefined ? o.titleOf(c.origin) : undefined;
      const last = p
        ? { title: p.title, at: p.endedAt }
        : originTitle !== undefined
          ? { title: originTitle, at: c.createdAt }
          : undefined;
      const occupation = ruleSystem(c.system).sheet.headline(c.sheet as never);
      return {
        ran: (c.past?.length ?? 0) > 0,
        view: {
          id: c.id,
          name: c.soul.personaCore.name,
          ...(occupation && { occupation }),
          ...(last && { last }),
        } satisfies AiTeammateView,
      };
    });
  return rows
    .sort((a, b) => Number(b.ran) - Number(a.ran) || byName(a.view.name, b.view.name))
    .map((r) => r.view);
}
