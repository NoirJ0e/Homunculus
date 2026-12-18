import type { SceneEvent } from "../../../src/adapters/web/protocol.ts";

export type PostEvent = Extract<SceneEvent, { kind: "post" }>;
export type Waiting = Omit<Extract<SceneEvent, { kind: "waiting" }>, "kind">;
export type Drafts = Extract<SceneEvent, { kind: "draft" }>["drafts"];
export type Check = NonNullable<Waiting["check"]>;
export type Offer = NonNullable<Waiting["offer"]>;
/** A logged post; `error` marks a backend failure surfaced in the log;
 *  `fresh` one that arrived live, not replayed (#149: its dice tumble). */
export type Entry = PostEvent & {
  readonly id: number;
  readonly error?: boolean;
  readonly fresh?: boolean;
};
/** Run a control command; resolves whether the backend accepted it. */
export type RunCommand = (name: string, options?: Record<string, string>) => Promise<boolean>;

export const scenePath = (campaign: string, scene: string) =>
  `/c/${encodeURIComponent(campaign)}/s/${encodeURIComponent(scene)}`;
