/**
 * command-router.ts — the control-action dispatch seam (ADR-0012, Web controls
 * per ADR-0014).
 *
 * Control actions are the HUMAN→table control surface: the player clicks e.g.
 * 开卡 / 开场 on the page, which POSTs `…/command`. AI agents never touch this
 * path (their output flows through the substrate as posts).
 *
 * This module is the pure, headless-testable core: a {@link CommandEvent} type,
 * a name→handler {@link createCommandRouter router}, and a permission gate that
 * takes the campaign authority context via INJECTED predicates ({@link
 * CommandAuthority}). Concrete stores are wired in main.ts. Tests hand-drive
 * stub predicates and stub handlers.
 */

/**
 * A command invocation as the server hands it over (main.ts builds it from the
 * route + body); tests construct it directly.
 */
export interface CommandEvent {
  /** ASCII-safe command name, e.g. "create-character-card". */
  readonly name: string;
  /** The invoking player's seat id (the local player in v1). */
  readonly invokerId: string;
  /** The room the command acts on ("<campaign>/<scene>"; the table's main room). */
  readonly channelId: string;
  /** The card room, when invoked from one (verify-card only runs there). */
  readonly threadId?: string;
  /** Named string options supplied with the command. */
  readonly options: Record<string, string>;
}

/**
 * Who a command is for. Declared in the command's registration; enforced by the
 * permission gate before the handler runs.
 *   - "owner"  : only the campaign owner (invokerId === ownerId).
 *   - "player" : only invokers on the campaign roster.
 *   - "any"    : no authority check (e.g. lobby/help commands).
 */
export type CommandScope = "owner" | "player" | "any";

/** A handler for a dispatched command. Async so live handlers can do I/O. */
export type CommandHandler = (event: CommandEvent) => Promise<void>;

/** One registered command: its name, required scope, and handler. */
export interface CommandRegistration {
  readonly name: string;
  readonly scope: CommandScope;
  readonly handler: CommandHandler;
}

/**
 * Injected authority predicates. This is the seam that keeps the gate free of
 * #30's concrete stores: real wiring binds these to the roster/campaign stores,
 * tests pass stubs. `campaignId` is derived per-event by the wiring (channel →
 * campaign); here the predicates take whatever identity they need.
 */
export interface CommandAuthority {
  /** True when `userId` owns the campaign the command targets. */
  isOwner(event: CommandEvent): boolean;
  /** True when `userId` is on the roster of the campaign the command targets. */
  inRoster(event: CommandEvent): boolean;
}

/** The outcome of dispatching a CommandEvent through the router. */
export type DispatchResult =
  | { readonly kind: "dispatched"; readonly name: string }
  | { readonly kind: "unknown-command"; readonly name: string }
  | { readonly kind: "denied"; readonly name: string; readonly scope: CommandScope };

export interface CommandRouter {
  dispatch(event: CommandEvent): Promise<DispatchResult>;
}

function permitted(scope: CommandScope, event: CommandEvent, authority: CommandAuthority): boolean {
  switch (scope) {
    case "any":
      return true;
    case "owner":
      return authority.isOwner(event);
    case "player":
      return authority.inRoster(event);
  }
}

/**
 * Builds a router over the given registrations. On dispatch it looks the command
 * up by name (unknown → no handler run, `unknown-command`), checks the declared
 * scope against the injected authority (fail → no handler run, `denied`), then
 * runs the handler (`dispatched`).
 */
export function createCommandRouter(
  registrations: readonly CommandRegistration[],
  authority: CommandAuthority,
): CommandRouter {
  const byName = new Map<string, CommandRegistration>();
  for (const reg of registrations) byName.set(reg.name, reg);

  return {
    async dispatch(event: CommandEvent): Promise<DispatchResult> {
      const reg = byName.get(event.name);
      if (reg === undefined) {
        return { kind: "unknown-command", name: event.name };
      }
      if (!permitted(reg.scope, event, authority)) {
        return { kind: "denied", name: event.name, scope: reg.scope };
      }
      await reg.handler(event);
      return { kind: "dispatched", name: event.name };
    },
  };
}
