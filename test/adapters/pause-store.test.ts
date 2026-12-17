/**
 * #41 轻量 pause/resume — SqlitePauseStore adapter tests: a RefereeSnapshot
 * survives a restart (a fresh connection to the same library file).
 */
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actorId, sceneId, campaignId } from "../../src/domain/ids.js";
import type { RefereeSnapshot } from "../../src/engine/referee.js";
import { openDb } from "../../src/adapters/store/sqlite/db.js";
import { SqlitePauseStore } from "../../src/adapters/store/sqlite/campaign-stores.js";

let dataDir: string;
/** A fresh connection to the test's library file — what a restart sees. */
const reopen = () => openDb(join(dataDir, "homunculus.db"));

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "homunculus-pause-store-"));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

const camp = campaignId("camp:alpha");
const tavern = sceneId("scene:tavern");
const aidm = actorId("aidm");
const alice = actorId("human-alice");

const minimalSnapshot: RefereeSnapshot = {
  aidmId: aidm,
  sceneMembership: {},
  sceneLog: [],
  pendingChecks: [],
  pauseState: null,
};

const richSnapshot: RefereeSnapshot = {
  aidmId: aidm,
  sceneMembership: { [tavern]: [alice] },
  sceneLog: [{ sceneId: tavern, actorId: aidm, prose: "夜风灌进酒馆。" }],
  pendingChecks: [{ actor: alice, skill: "侦查", difficulty: "困难" }],
  pauseState: {
    sceneId: tavern,
    aidmId: aidm,
    awaiting: [alice],
    acted: [],
    waitingOn: [alice],
  },
};

describe("#41 SqlitePauseStore", () => {
  test("load returns undefined when no snapshot has been saved", () => {
    expect(new SqlitePauseStore(reopen()).load(camp)).toBeUndefined();
  });

  test("save→load round-trips a minimal snapshot across reload (fresh instance)", () => {
    new SqlitePauseStore(reopen()).save(camp, minimalSnapshot);
    const loaded = new SqlitePauseStore(reopen()).load(camp);
    expect(loaded).toEqual(minimalSnapshot);
  });

  test("save→load round-trips a rich snapshot (membership, log, checks, pause)", () => {
    new SqlitePauseStore(reopen()).save(camp, richSnapshot);
    const loaded = new SqlitePauseStore(reopen()).load(camp);
    expect(loaded).toEqual(richSnapshot);
  });

  test("the snapshot is isolated per campaign", () => {
    const campBeta = campaignId("camp:beta");
    new SqlitePauseStore(reopen()).save(camp, richSnapshot);
    expect(new SqlitePauseStore(reopen()).load(campBeta)).toBeUndefined();
  });

  test("a later save overwrites the prior snapshot (idempotent, last-write-wins)", () => {
    const store = new SqlitePauseStore(reopen());
    store.save(camp, minimalSnapshot);
    store.save(camp, richSnapshot);
    expect(new SqlitePauseStore(reopen()).load(camp)).toEqual(richSnapshot);
  });

  test("clear removes the snapshot (load returns undefined after clear)", () => {
    const store = new SqlitePauseStore(reopen());
    store.save(camp, richSnapshot);
    store.clear(camp);
    expect(new SqlitePauseStore(reopen()).load(camp)).toBeUndefined();
  });
});
