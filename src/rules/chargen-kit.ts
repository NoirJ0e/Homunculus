import { z } from "zod";
import type { ChargenAction, PersonaDraft, StageReply } from "./types.js";

/**
 * chargen-kit.ts — what every system's card builder shares (#132): the
 * persona (who a character is doesn't depend on the rules), and declaring an
 * assistant tool with a zod shape whose `run` gets typed, validated arguments.
 */

export type RefusedReply = Extract<StageReply, { readonly ok: false }>;

export const refuse = (text: string): RefusedReply => ({ ok: false, text });

/** A tool, declared once: the adapter shows `params` to the model, `run` gets
 *  them parsed (a call that doesn't fit is refused, never thrown). */
export function action<S extends z.ZodRawShape>(def: {
  readonly name: string;
  readonly description: string;
  readonly params: S;
  readonly agentOnly?: boolean;
  readonly run: (args: z.infer<z.ZodObject<S>>) => StageReply;
}): ChargenAction {
  const schema = z.object(def.params);
  return {
    name: def.name,
    description: def.description,
    params: def.params,
    ...(def.agentOnly && { agentOnly: true }),
    run: (args) => {
      const parsed = schema.safeParse(args);
      if (!parsed.success)
        return refuse(
          `参数不对：${parsed.error.issues.map((i) => i.path.join(".") || i.message).join("、")}。`,
        );
      return def.run(parsed.data);
    },
  };
}

/** The persona's fields, as a tool takes them (all required). */
export const PERSONA_PARAMS = {
  name: z.string(),
  background: z.string(),
  temperament: z.string(),
  goals: z.array(z.string()),
  voice: z.string(),
};

/** The persona's fields, each optional (a revision passes only what changes). */
export const PERSONA_CHANGES = {
  name: z.string().optional(),
  background: z.string().optional(),
  temperament: z.string().optional(),
  goals: z.array(z.string()).optional(),
  voice: z.string().optional(),
};

/** A complete persona, trimmed — or what it lacks. */
export function checkPersona(p: PersonaDraft): { ok: true; persona: PersonaDraft } | RefusedReply {
  const blank = (["name", "background", "temperament", "voice"] as const).filter(
    (k) => !p[k]?.trim(),
  );
  const goals = p.goals.map((g) => g.trim()).filter(Boolean);
  if (blank.length > 0 || goals.length === 0)
    return refuse(`人设缺少：${[...blank, ...(goals.length ? [] : ["goals"])].join("、")}。`);
  return {
    ok: true,
    persona: {
      name: p.name.trim(),
      background: p.background.trim(),
      temperament: p.temperament.trim(),
      goals,
      voice: p.voice.trim(),
    },
  };
}

/** The persona as the card panel shows it. */
export function personaSection(persona: PersonaDraft | undefined): {
  readonly label: string;
  readonly lines: readonly string[];
} {
  return {
    label: "人设",
    lines: persona
      ? [
          persona.background,
          `性格：${persona.temperament}`,
          `目标：${persona.goals.join("；")}`,
          `说话：${persona.voice}`,
        ]
      : ["人设还没定——和向导聊聊这个人是谁。"],
  };
}
