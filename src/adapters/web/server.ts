import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { AddressInfo } from "node:net";
import { campaignId, sceneId, type CampaignId, type SceneId } from "../../domain/ids.js";
import { roomOf, type Envelope, type SceneHub } from "./scene-hub.js";
import type {
  CampaignState,
  CampaignSummary,
  HouseRuleReply,
  HouseRuleView,
  ShelfBookView,
  WritingJobView,
  Inbound,
  AiTeammateView,
  MemoryView,
  ScenarioView,
  Speaker,
  SystemView,
  VaultCardView,
} from "./protocol.js";
import { LOBBY } from "./protocol.js";
import type { Identity } from "../../runtime/identity.js";
import { randomUUID } from "node:crypto";

export type { Inbound } from "./protocol.js";

/**
 * server.ts — the local Web substrate's HTTP face (ADR-0014): SSE out, POST in.
 *
 *   GET  /api/c/:campaign/s/:scene/events   SSE; replays after Last-Event-ID
 *   POST /api/c/:campaign/s/:scene/inbound  { kind: "prose"|"ooc", text } | { kind: "pass" }
 *   POST /api/c/:campaign/s/:scene/command  { name, options? } — a control action
 *   GET  /api/campaigns                      the player's campaigns
 *   GET  /api/shelf                          the books on the player's shelf (ADR-0020)
 *   GET  /api/writing                        books being written for the player (#137)
 *   GET  /api/house-rules                    the 村规 the player can see (ADR-0022)
 *   POST /api/house-rules                    { label, systems, dm, npc?, chargen? } — a new one
 *   POST /api/house-rules/:id                the same (+ note?) — its next version
 *   POST /api/house-rules/:id/visibility     { visibility: "public"|"private" }
 *   GET  /api/campaigns/:id                  one campaign's table state (404 if unknown)
 *   GET  /api/cards                          the player's card vault (ADR-0016)
 *   GET  /api/campaigns/:id/scenario         the whole scenario — spoiler owners only (#100)
 *   GET  anything else                       the built SPA (index.html fallback)
 *
 * Who is asking (ADR-0018): with an {@link Identity}, the `hp` cookie is a
 * device token — a first visit names itself (POST /api/me), another device
 * joins by a pairing code (POST /api/me/pair → POST /api/me/claim), and an
 * unknown device gets 401 everywhere else. Without one (tests, the web fake)
 * the cookie simply is the player id. Serve it on a private network only. The
 * lobby is per player (its scene IS the player id), so each has their own
 * writing assistant.
 * Everything behind the routes is injected, so the whole surface is testable
 * with a real socket and fake collaborators.
 */

/** ADR-0022 #146 — the 村规 page's routes. A change answers with the rule as
 *  it now stands, or a status and why not. */
export interface HouseRulesApi {
  list(player: string): readonly HouseRuleView[];
  create(player: string, body: unknown): HouseRuleReply;
  revise(player: string, id: string, body: unknown): HouseRuleReply;
  setVisibility(player: string, id: string, body: unknown): HouseRuleReply;
}

export interface Route {
  readonly campaign: CampaignId;
  readonly scene: SceneId;
  /** #114 — who is asking. */
  readonly player: string;
}

export interface WebServerDeps {
  readonly hub: SceneHub;
  /** A player's persona in a campaign — their own posts are echoed as it. */
  readonly humanFor: (campaign: CampaignId, player: string) => Speaker;
  /** Hand an in-character turn / pass to the table (the dispatcher in production). */
  readonly onInbound: (route: Route, inbound: Exclude<Inbound, { kind: "ooc" }>) => void;
  /** Run a control action (the command router in production). Absent → 404. */
  readonly onCommand?: (route: Route, command: Command) => Promise<void>;
  /** The campaigns this player is in (owner or seated). Absent → empty. */
  readonly listCampaigns?: (player: string) => readonly CampaignSummary[];
  /** ADR-0020 — the books on this player's shelf (GET /api/shelf). Absent → empty. */
  readonly listShelf?: (player: string) => readonly ShelfBookView[];
  /** ADR-0020 #137 — books being written for this player (GET /api/writing). */
  readonly listWriting?: (player: string) => readonly WritingJobView[];
  /** ADR-0022 #146 — 村规. Absent → an empty list, and changes 404. */
  readonly houseRules?: HouseRulesApi;
  /** One campaign's table state; undefined → 404. */
  readonly campaignState?: (campaign: CampaignId, player: string) => CampaignState | undefined;
  /** #100 — the whole scenario for a spoiler owner; "blind" = not theirs to
   *  see (403); undefined = none (404). */
  readonly scenarioView?: (
    campaign: CampaignId,
    player: string,
  ) => ScenarioView | "blind" | undefined;
  /** #155 — the NPCs' recollections, for the campaign's owner; "blind" = not
   *  theirs (403); undefined = no such campaign (404). */
  readonly memoriesView?: (
    campaign: CampaignId,
    player: string,
  ) => readonly MemoryView[] | "blind" | undefined;
  /** #159 — the player's own AI teammates they may bring to this campaign's
   *  table (GET /api/campaigns/:id/ai-teammates); undefined = no such campaign. */
  readonly aiTeammates?: (
    campaign: CampaignId,
    player: string,
  ) => readonly AiTeammateView[] | undefined;
  /** The player's card vault, newest first. Absent → empty. */
  readonly listCards?: (player: string) => readonly VaultCardView[];
  /** ADR-0019 — the rule systems (GET /api/systems). Absent → empty. */
  readonly listSystems?: () => readonly SystemView[];
  /** #116 — may this player follow this room? Absent → yes. */
  readonly canSee?: (route: Route) => boolean;
  /** A fresh player id for a first visit, without an identity (tests pin it). */
  readonly newPlayer?: () => string;
  /** Device pairing (production): the cookie is a device token. */
  readonly identity?: Identity;
  /** Built SPA directory (web/dist). Absent → API only (dev uses Vite's proxy). */
  readonly staticDir?: string;
}

export interface RunningServer {
  readonly url: string;
  close(): Promise<void>;
}

const MAX_TEXT = 4000;
const MAX_BODY = 16 * 1024;
/** A 村规's texts may run to 8000 characters (3 bytes each in UTF-8). */
const MAX_RULE_BODY = 64 * 1024;
const ROUTE = /^\/api\/c\/([^/]+)\/s\/([^/]+)\/(events|inbound|command)$/;

/** A control action from the page (start game, roll, pause, …). */
export interface Command {
  readonly name: string;
  readonly options: Record<string, string>;
}

/** Validate an untrusted command body; returns undefined when malformed. */
export function parseCommand(body: unknown): Command | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { name, options = {} } = body as { name?: unknown; options?: unknown };
  if (typeof name !== "string" || !/^[a-z][a-z-]{0,39}$/.test(name)) return undefined;
  if (typeof options !== "object" || options === null || Array.isArray(options)) return undefined;
  const entries = Object.entries(options);
  if (entries.length > 10) return undefined;
  if (!entries.every(([, v]) => typeof v === "string" && v.length <= MAX_TEXT)) return undefined;
  return { name, options: Object.fromEntries(entries) as Record<string, string> };
}

/** Validate an untrusted inbound body; returns undefined when malformed. */
export function parseInbound(body: unknown): Inbound | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { kind, text } = body as { kind?: unknown; text?: unknown };
  if (kind === "pass") return { kind };
  if (kind !== "prose" && kind !== "ooc") return undefined;
  if (typeof text !== "string") return undefined;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TEXT) return undefined;
  return { kind, text: trimmed };
}

export function startWebServer(
  deps: WebServerDeps,
  port = 0,
  host = "127.0.0.1",
): Promise<RunningServer> {
  const streams = new Set<ServerResponse>();

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://x");
    const rawPath = url.pathname;
    if (rawPath.startsWith("/api/me")) return me(req, res, rawPath);
    const player = playerOf(req, res);
    // An unknown device may load the page (to name itself), nothing else.
    if (player === undefined) {
      if (rawPath.startsWith("/api/")) return void res.writeHead(401).end();
      if (req.method !== "GET" || deps.staticDir === undefined)
        return void res.writeHead(404).end();
      const path = decodeURIComponentSafe(rawPath);
      return path === undefined
        ? void res.writeHead(400).end()
        : serveStatic(deps.staticDir, path, res);
    }
    const m = ROUTE.exec(rawPath);
    if (m) {
      // Decode per segment: an encoded "/" must never forge a room separator.
      const c = decodeURIComponentSafe(m[1]!);
      const sc = decodeURIComponentSafe(m[2]!);
      if (c === undefined || sc === undefined || c.includes("/") || sc.includes("/")) {
        return void res.writeHead(400).end();
      }
      // The lobby is per player: its scene is who is asking.
      const route = {
        campaign: campaignId(c),
        scene: sceneId(c === LOBBY.campaign ? player : sc),
        player,
      };
      if (m[3] === "events" && req.method === "GET") return events(req, res, route);
      if (m[3] === "inbound" && req.method === "POST") return inbound(req, res, route);
      if (m[3] === "command" && req.method === "POST" && deps.onCommand) {
        return command(req, res, route, deps.onCommand);
      }
      return void res.writeHead(405).end();
    }
    if (rawPath === "/api/campaigns" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(deps.listCampaigns?.(player) ?? []));
    }
    if (rawPath === "/api/shelf" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(deps.listShelf?.(player) ?? []));
    }
    if (rawPath === "/api/writing" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(deps.listWriting?.(player) ?? []));
    }
    if (rawPath.startsWith("/api/house-rules")) return houseRules(req, res, rawPath, player);
    if (rawPath === "/api/systems" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(deps.listSystems?.() ?? []));
    }
    if (rawPath === "/api/cards" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(deps.listCards?.(player) ?? []));
    }
    const scn = /^\/api\/campaigns\/([^/]+)\/scenario$/.exec(rawPath);
    if (scn && req.method === "GET") {
      const id = decodeURIComponentSafe(scn[1]!);
      const view = id === undefined ? undefined : deps.scenarioView?.(campaignId(id), player);
      if (view === undefined) return void res.writeHead(404).end();
      if (view === "blind") return void res.writeHead(403).end();
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(view));
    }
    const ais = /^\/api\/campaigns\/([^/]+)\/ai-teammates$/.exec(rawPath);
    if (ais && req.method === "GET") {
      const id = decodeURIComponentSafe(ais[1]!);
      const list = id === undefined ? undefined : deps.aiTeammates?.(campaignId(id), player);
      if (list === undefined) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(list));
    }
    const mem = /^\/api\/campaigns\/([^/]+)\/memories$/.exec(rawPath);
    if (mem && req.method === "GET") {
      const id = decodeURIComponentSafe(mem[1]!);
      const view = id === undefined ? undefined : deps.memoriesView?.(campaignId(id), player);
      if (view === undefined) return void res.writeHead(404).end();
      if (view === "blind") return void res.writeHead(403).end();
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(view));
    }
    const one = /^\/api\/campaigns\/([^/]+)$/.exec(rawPath);
    if (one && req.method === "GET") {
      const id = decodeURIComponentSafe(one[1]!);
      const state = id === undefined ? undefined : deps.campaignState?.(campaignId(id), player);
      if (state === undefined) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(state));
    }
    const path = decodeURIComponentSafe(rawPath);
    if (path === undefined) return void res.writeHead(400).end();
    if (path.startsWith("/api/")) return void res.writeHead(404).end();
    if (req.method !== "GET" || deps.staticDir === undefined) return void res.writeHead(404).end();
    return serveStatic(deps.staticDir, path, res);
  }

  const cookieOf = (req: IncomingMessage) =>
    /(?:^|;\s*)hp=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  function setCookie(res: ServerResponse, value: string): void {
    res.setHeader("set-cookie", `hp=${value}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`);
  }

  /** The asking player: the device's player (identity), or — without one —
   *  the cookie itself, minted on a first visit. */
  function playerOf(req: IncomingMessage, res: ServerResponse): string | undefined {
    const cookie = cookieOf(req);
    if (deps.identity) return deps.identity.whoIs(cookie)?.id;
    if (cookie !== undefined && /^[A-Za-z0-9_-]{1,40}$/.test(cookie)) return cookie;
    const id = (deps.newPlayer ?? (() => `p-${randomUUID().slice(0, 8)}`))();
    setCookie(res, id);
    return id;
  }

  /** /api/me — who am I; name myself; pair another device; join by a code. */
  async function me(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const id = deps.identity;
    if (!id) {
      const player = playerOf(req, res)!;
      return json(200, { id: player, name: player });
    }
    const known = id.whoIs(cookieOf(req));
    // #149 — with my settings spelled out (the page shows the toggle by them).
    if (path === "/api/me" && req.method === "GET")
      return json(
        200,
        known ? { ...known, autoRoll: known.autoRoll === true } : { anonymous: true },
      );
    let body: Record<string, unknown>;
    try {
      body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    } catch {
      return void res.writeHead(400).end();
    }
    const text = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : "");
    if (path === "/api/me" && req.method === "POST") {
      if (known) return json(200, id.rename(known.id, text("name")) ?? known);
      if (!text("name").trim()) return void res.writeHead(400).end();
      const r = id.register(text("name"));
      setCookie(res, r.token);
      return json(200, r.player);
    }
    // #149 — my own table settings.
    if (path === "/api/me/prefs" && req.method === "POST") {
      if (!known) return void res.writeHead(401).end();
      if (typeof body["autoRoll"] !== "boolean") return void res.writeHead(400).end();
      return json(200, id.setPrefs(known.id, { autoRoll: body["autoRoll"] }) ?? known);
    }
    if (path === "/api/me/pair" && req.method === "POST") {
      if (!known) return void res.writeHead(401).end();
      return json(200, { code: id.pairCode(known.id), minutes: 5 });
    }
    if (path === "/api/me/claim" && req.method === "POST") {
      const r = id.claim(text("code"));
      if (!r) return void res.writeHead(403).end();
      setCookie(res, r.token);
      return json(200, r.player);
    }
    return void res.writeHead(404).end();
  }

  /** /api/house-rules — list, and the owner's changes (ADR-0022 #146). */
  async function houseRules(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    player: string,
  ): Promise<void> {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const api = deps.houseRules;
    if (path === "/api/house-rules" && req.method === "GET")
      return json(200, api?.list(player) ?? []);
    const m = /^\/api\/house-rules(?:\/([^/]+)(\/visibility)?)?$/.exec(path);
    const id = m?.[1] === undefined ? undefined : decodeURIComponentSafe(m[1]);
    if (!m || req.method !== "POST" || (m[1] !== undefined && id === undefined))
      return void res.writeHead(404).end();
    if (!api) return void res.writeHead(404).end();
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, MAX_RULE_BODY));
    } catch {
      return void res.writeHead(400).end();
    }
    const r =
      id === undefined
        ? api.create(player, body)
        : m[2]
          ? api.setVisibility(player, id, body)
          : api.revise(player, id, body);
    return r.ok ? json(200, r.rule) : json(r.status, { error: r.error });
  }

  function events(req: IncomingMessage, res: ServerResponse, route: Route): void {
    // #116 — a room you may not see (someone's card room, a scene you're not in).
    if (deps.canSee && !deps.canSee(route)) return void res.writeHead(403).end();
    const room = roomOf(route.campaign, route.scene);
    const lastId = Number(req.headers["last-event-id"] ?? 0) || 0;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    // Headers otherwise wait for the first write — an empty room would leave
    // the client "connecting" until something happens.
    res.flushHeaders();
    // #117 — a post addressed to one player reaches only them.
    const forMe = (e: Envelope) =>
      !(e.event.kind === "post" && e.event.to !== undefined && e.event.to !== route.player);
    const send = (e: Envelope) => {
      if (forMe(e)) res.write(`id: ${e.id}\ndata: ${JSON.stringify(e.event)}\n\n`);
    };
    // Subscribe before replaying so nothing published in between is lost;
    // the replay's last id dedupes the overlap.
    let replayedUpTo = lastId;
    const unsubscribe = deps.hub.subscribe(room, (e) => {
      if (e.id > replayedUpTo) send(e);
    });
    for (const e of deps.hub.since(room, lastId)) {
      if (e.event.kind !== "goto" && e.event.kind !== "open") send(e); // navigation is live-only

      replayedUpTo = e.id;
    }
    // #149 — what follows is live (a fresh roll tumbles; a replayed one doesn't).
    res.write("event: live\ndata: \n\n");
    streams.add(res);
    req.on("close", () => {
      unsubscribe();
      streams.delete(res);
    });
  }

  async function inbound(req: IncomingMessage, res: ServerResponse, route: Route): Promise<void> {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return void res.writeHead(400).end();
    }
    const turn = parseInbound(body);
    if (turn === undefined) return void res.writeHead(400).end();

    // Show the human's line now (the engine may only consume the turn later);
    // its re-emit of the same line is absorbed by the hub.
    const room = roomOf(route.campaign, route.scene);
    const me = deps.humanFor(route.campaign, route.player);
    if (turn.kind === "prose") deps.hub.noteEcho(room, me.actorId, turn.text);
    deps.hub.publish(room, {
      kind: "post",
      speaker: me,
      prose: turn.kind === "pass" ? "（过）" : turn.text,
      ...(turn.kind === "ooc" && { ooc: true }),
      ...(turn.kind === "pass" && { pass: true }),
    });
    if (turn.kind !== "ooc") deps.onInbound(route, turn);
    res.writeHead(204).end();
  }

  async function command(
    req: IncomingMessage,
    res: ServerResponse,
    route: Route,
    run: (route: Route, command: Command) => Promise<void>,
  ): Promise<void> {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return void res.writeHead(400).end();
    }
    const cmd = parseCommand(body);
    if (cmd === undefined) return void res.writeHead(400).end();
    // The command's outcome (accepted / refused + why) surfaces in the room as a
    // system post; HTTP only says whether it was runnable.
    await run(route, cmd);
    res.writeHead(204).end();
  }

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const { port: bound } = server.address() as AddressInfo;
      resolve({
        url: `http://${host}:${bound}`,
        close: () =>
          new Promise<void>((done) => {
            for (const s of streams) s.end();
            server.close(() => done());
          }),
      });
    });
  });
}

function decodeURIComponentSafe(s: string): string | undefined {
  try {
    return decodeURIComponent(s);
  } catch {
    return undefined;
  }
}

function readBody(req: IncomingMessage, max = MAX_BODY): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

async function serveStatic(dir: string, path: string, res: ServerResponse): Promise<void> {
  const root = normalize(dir);
  const file = normalize(join(root, path));
  // Path traversal guard: never serve outside the SPA directory.
  if (file !== root && !file.startsWith(root.endsWith(sep) ? root : root + sep)) {
    return void res.writeHead(403).end();
  }
  // Client-side routes (no extension) get the SPA shell.
  const hasExt = extname(file) !== "";
  try {
    const data = await readFile(hasExt ? file : join(root, "index.html"));
    res.writeHead(200, { "content-type": TYPES[hasExt ? extname(file) : ".html"] ?? "" });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
}
