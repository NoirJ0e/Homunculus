import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import type { Post } from "../src/domain/post.js";
import { SceneBook } from "../src/engine/scenes.js";

const A = sceneId("scene:A");
const B = sceneId("scene:B");
const alice = actorId("alice");
const bob = actorId("bob");

const post = (
  scene: ReturnType<typeof sceneId>,
  actor: ReturnType<typeof actorId>,
  prose: string,
): Post => ({
  sceneId: scene,
  actorId: actor,
  prose,
});

describe("SceneBook — visibility = scene membership (ADR-0005)", () => {
  test("an actor's horizon contains only the scenes it belongs to", () => {
    const book = new SceneBook();
    book.addMember(A, alice);
    book.addMember(B, bob);

    const pA = post(A, alice, "A 组：撬开了地窖。");
    const pB = post(B, bob, "B 组：在屋顶蹲守。");
    book.record(pA);
    book.record(pB);

    // The party is split: neither group sees the other's events.
    expect(book.horizon(alice)).toEqual([pA]);
    expect(book.horizon(bob)).toEqual([pB]);
  });

  test("horizon preserves global ordering across the actor's scenes", () => {
    const book = new SceneBook();
    book.addMember(A, alice);
    book.addMember(B, alice); // alice is in both

    const p1 = post(A, alice, "一");
    const p2 = post(B, alice, "二");
    const p3 = post(A, alice, "三");
    book.record(p1);
    book.record(p2);
    book.record(p3);

    expect(book.horizon(alice)).toEqual([p1, p2, p3]);
  });

  test("AIDM tool calls add/remove scene members; membership is maintained", () => {
    const book = new SceneBook();
    book.addMember(A, alice);
    expect(book.isMember(A, bob)).toBe(false);

    book.addMember(A, bob); // bob joins A (e.g. reunion)
    expect(book.isMember(A, bob)).toBe(true);
    expect([...book.membersOf(A)]).toContain(bob);

    book.removeMember(A, bob);
    expect(book.isMember(A, bob)).toBe(false);
  });
});

describe("#151 目击盖章 — a post is seen by who was there when it was recorded (ADR-0023)", () => {
  test("someone who joins later doesn't see what was said before they arrived", () => {
    const book = new SceneBook();
    book.addMember(A, alice);
    const before = post(A, alice, "地窖里有具尸体。");
    book.record(before);

    book.addMember(A, bob); // summoned mid-scene
    const after = post(A, alice, "你来了，看看这个。");
    book.record(after);

    expect(book.horizon(bob)).toEqual([after]);
    expect(book.horizon(alice)).toEqual([before, after]);
  });

  test("someone who leaves keeps what they witnessed, and misses what follows", () => {
    const book = new SceneBook();
    book.addMember(A, alice);
    book.addMember(A, bob);
    const together = post(A, alice, "我们一起看见了。");
    book.record(together);

    book.removeMember(A, bob);
    const afterLeaving = post(A, alice, "他走了以后……");
    book.record(afterLeaving);

    expect(book.horizon(bob)).toEqual([together]);
  });

  test("the author witnesses their own post even when not a member", () => {
    const book = new SceneBook();
    const p = post(A, bob, "我从门外喊了一声。");
    book.record(p);
    expect(book.horizon(bob)).toEqual([p]);
  });

  test("witnesses are recorded with each post", () => {
    const book = new SceneBook();
    book.addMember(A, alice);
    book.record(post(A, bob, "喂。"));
    expect([...book.witnessesOf(0)].sort()).toEqual([alice, bob].sort());
  });

  test("a post recorded with explicit witnesses keeps them (restore path)", () => {
    const book = new SceneBook();
    book.addMember(A, alice);
    book.addMember(A, bob);
    const p = post(A, alice, "只有我在。");
    book.record(p, [alice]);
    expect(book.horizon(bob)).toEqual([]);
  });
});
