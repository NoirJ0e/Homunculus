import type { Visibility } from "../../../ports/scenario-store.js";
import {
  visibleTo,
  type HouseRule,
  type HouseRuleEntry,
  type HouseRuleRevision,
  type HouseRuleStore,
  type HouseRuleText,
  type HouseRuleVersion,
} from "../../../ports/house-rule-store.js";
import { parsed, type Db } from "./db.js";

/**
 * 文字村规 (ADR-0022), stored like the shelf: one row per rule (its name,
 * systems, owner, visibility) and one per version (its text). A new version is
 * a new row; nothing is overwritten.
 */
export class SqliteHouseRuleStore implements HouseRuleStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private rule(id: string): HouseRule | undefined {
    return parsed<HouseRule>(
      this.db.prepare("SELECT body FROM house_rules WHERE id = ?").get(id) as
        | { body: string }
        | undefined,
    );
  }
  private version(id: string, n?: number): HouseRuleVersion | undefined {
    return parsed<HouseRuleVersion>(
      (n === undefined
        ? this.db
            .prepare(
              "SELECT body FROM house_rule_versions WHERE rule_id = ? ORDER BY version DESC LIMIT 1",
            )
            .get(id)
        : this.db
            .prepare("SELECT body FROM house_rule_versions WHERE rule_id = ? AND version = ?")
            .get(id, n)) as { body: string } | undefined,
    );
  }
  private save(rule: HouseRule): void {
    this.db
      .prepare("UPDATE house_rules SET body = ? WHERE id = ?")
      .run(JSON.stringify(rule), rule.id);
  }
  private insertVersion(id: string, v: HouseRuleVersion): void {
    this.db
      .prepare("INSERT INTO house_rule_versions (rule_id, version, body) VALUES (?, ?, ?)")
      .run(id, v.version, JSON.stringify(v));
  }

  list(viewer?: string): HouseRuleEntry[] {
    return (this.db.prepare("SELECT id FROM house_rules").all() as { id: string }[])
      .map((r) => this.get(r.id))
      .filter((e): e is HouseRuleEntry => e !== undefined && visibleTo(e, viewer))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  get(id: string, version?: number): HouseRuleEntry | undefined {
    const rule = this.rule(id);
    const v = rule && this.version(id, version);
    return rule && v ? { ...rule, ...v } : undefined;
  }
  versions(id: string): readonly Omit<HouseRuleVersion, "text">[] {
    return (
      this.db
        .prepare(
          `SELECT json_remove(body, '$.text') AS body
           FROM house_rule_versions WHERE rule_id = ? ORDER BY version`,
        )
        .all(id) as { body: string }[]
    ).map((r) => JSON.parse(r.body) as Omit<HouseRuleVersion, "text">);
  }
  add(rule: HouseRule, first: { text: HouseRuleText }): HouseRuleEntry {
    const v: HouseRuleVersion = { version: 1, updatedAt: rule.createdAt, text: first.text };
    this.db.transaction(() => {
      this.db
        .prepare("INSERT INTO house_rules (id, body) VALUES (?, ?)")
        .run(rule.id, JSON.stringify(rule));
      this.insertVersion(rule.id, v);
    })();
    return { ...rule, ...v };
  }
  revise(id: string, next: HouseRuleRevision): HouseRuleEntry {
    return this.db.transaction(() => {
      const rule = this.rule(id);
      if (!rule) throw new Error(`no house rule ${id}`);
      const v: HouseRuleVersion = {
        version: (this.version(id)?.version ?? 0) + 1,
        updatedAt: this.now().toISOString(),
        text: next.text,
        ...(next.note !== undefined && { note: next.note }),
      };
      this.insertVersion(id, v);
      const latest: HouseRule = { ...rule, label: next.label, systems: next.systems };
      this.save(latest);
      return { ...latest, ...v };
    })();
  }
  setVisibility(id: string, visibility: Visibility): HouseRuleEntry {
    return this.db.transaction(() => {
      const rule = this.rule(id);
      if (!rule) throw new Error(`no house rule ${id}`);
      this.save({ ...rule, visibility });
      return this.get(id)!;
    })();
  }
}
