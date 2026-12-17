import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, dirname, sep } from "node:path";
import { expect, test } from "vite-plus/test";

// #124 — the layering, checked (referee.ts claimed a "CI purity guard" that
// didn't exist). Each source file's relative imports must point only where
// its layer may look; the Agent SDK lives in one adapter.
//
//   domain       → domain
//   ports        → domain, ports
//   rules        → domain, ports (+ zod)        (ADR-0019, pure)
//   engine       → domain, ports, engine
//   genesis      → domain, ports, genesis
//   runtime      → domain, ports, engine, genesis, runtime   (no adapters, no SDK)
//   adapters     → anything inward, never composition / main
//   composition  → wires them all (only main above it)

const SRC = resolve(import.meta.dirname, "../src");

const ALLOWED: Record<string, readonly string[]> = {
  domain: ["domain"],
  ports: ["domain", "ports"],
  // ADR-0019 — what a rule system is: pure (zod for its tools' parameters,
  // no I/O), asked by everyone above.
  rules: ["domain", "ports", "rules"],
  engine: ["domain", "ports", "rules", "engine"],
  genesis: ["domain", "ports", "rules", "genesis"],
  runtime: ["domain", "ports", "rules", "engine", "genesis", "runtime"],
  adapters: ["domain", "ports", "rules", "engine", "genesis", "runtime", "adapters"],
  composition: [
    "domain",
    "ports",
    "rules",
    "engine",
    "genesis",
    "runtime",
    "adapters",
    "composition",
  ],
};

function* files(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (p.endsWith(".ts")) yield p;
  }
}

const layerOf = (file: string) => relative(SRC, file).split(sep)[0]!;
const importsOf = (file: string) =>
  [...readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map((m) => m[1]!);

const sources = [...files(SRC)];

test("each layer imports only what it may", () => {
  const bad: string[] = [];
  for (const file of sources) {
    const layer = layerOf(file);
    const allowed = ALLOWED[layer];
    if (!allowed) continue; // main.ts: the composition root itself
    for (const spec of importsOf(file)) {
      if (!spec.startsWith(".")) continue;
      const target = layerOf(resolve(dirname(file), spec));
      if (!allowed.includes(target))
        bad.push(`${relative(SRC, file)} → ${spec} (${layer} may not import ${target})`);
    }
  }
  expect(bad).toEqual([]);
});

test("the Agent SDK is only imported by its adapter", () => {
  const bad = sources
    .filter((f) => importsOf(f).some((s) => s.startsWith("@anthropic-ai/claude-agent-sdk")))
    .map((f) => relative(SRC, f))
    .filter((f) => !f.startsWith(`adapters${sep}agent-sdk${sep}`));
  expect(bad).toEqual([]);
});

test("every source directory has a layer rule (a new one must be placed)", () => {
  const layers = new Set(sources.map(layerOf).filter((l) => !l.endsWith(".ts")));
  expect([...layers].filter((l) => !ALLOWED[l])).toEqual([]);
});

test("ADR-0019 — the registry: every system has an identity; unknown ids get the default", async () => {
  const { RULE_SYSTEMS, ruleSystem, DEFAULT_SYSTEM, isRuleSystem } =
    await import("../src/rules/index.js");
  expect(RULE_SYSTEMS.map((s) => [s.id, s.bcdiceId])).toEqual([
    ["coc7", "Cthulhu7th"],
    ["dnd5e", "DungeonsAndDragons5"],
  ]);
  expect(ruleSystem(undefined).id).toBe(DEFAULT_SYSTEM);
  expect(ruleSystem("pathfinder").id).toBe(DEFAULT_SYSTEM);
  expect(isRuleSystem("dnd5e")).toBe(true);
  expect(isRuleSystem("pathfinder")).toBe(false);
});
