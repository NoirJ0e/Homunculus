import { describe, expect, test } from "vite-plus/test";
import { actorId, sceneId } from "../src/domain/ids.js";
import { Referee } from "../src/engine/referee.js";
import { FakeSubstrate } from "../src/adapters/memory/fake-substrate.js";
import { dmTools } from "../src/adapters/agent-sdk/engine-mcp.js";

/**
 * #19 — the scene kernel exposed as DM-only MCP tools (ADR-0005/0002/0009).
 * The tools are thin wrappers over the pure kernel the Referee holds.
 */
const aidm = actorId("aidm");
const cellar = sceneId("scene:cellar");

/** Find a DM tool by name and invoke its handler with raw args. */
async function callTool(referee: Referee, name: string, args: unknown): Promise<void> {
  const t = dmTools(referee).find((x) => x.name === name);
  if (!t) throw new Error(`no such DM tool: ${name}`);
  await t.handler(args as never, undefined as never);
}

describe("#19 scene DM tools", () => {
  test("add_member / remove_member move membership AND visibility follows", async () => {
    const pc = actorId("pc-alice");
    // Tavern starts with the AIDM only-ish; cellar is where the secret post lands.
    const referee = new Referee({
      aidmId: aidm,
      substrate: new FakeSubstrate(),
      scenes: { "scene:cellar": [] },
    });

    // A secret post in the cellar; nobody is a member yet → not in pc's horizon.
    await referee.narrate(cellar, "墙上刻着邪教的符号。");
    expect(referee.horizonOf(pc).map((p) => p.prose)).not.toContain("墙上刻着邪教的符号。");

    await callTool(referee, "add_member", { sceneId: cellar, actor: pc });
    expect(referee.membersOf(cellar)).toContainEqual(pc);
    expect(referee.horizonOf(pc).map((p) => p.prose)).toContain("墙上刻着邪教的符号。");

    await callTool(referee, "remove_member", { sceneId: cellar, actor: pc });
    expect(referee.membersOf(cellar)).not.toContainEqual(pc);
    expect(referee.horizonOf(pc).map((p) => p.prose)).not.toContain("墙上刻着邪教的符号。");
  });

  test("the scene tools are DM-only — they live in dmTools", () => {
    const referee = new Referee({ aidmId: aidm, substrate: new FakeSubstrate() });
    const names = dmTools(referee).map((t) => t.name);
    for (const n of ["add_member", "remove_member"]) expect(names).toContain(n);
  });
});
