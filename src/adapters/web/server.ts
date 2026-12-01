import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { AddressInfo } from "node:net";
import { campaignId, sceneId, type CampaignId, type SceneId } from "../../domain/ids.js";
import { roomOf, type Envelope, type SceneHub } from "./scene-hub.js";
import type { Inbound, Speaker } from "./protocol.js";

export type { Inbound } from "./protocol.js";

/**
 * server.ts — the local Web substrate's HTTP face (ADR-0014): SSE out, POST in.
 *
 *   GET  /api/c/:campaign/s/:scene/events   SSE; replays after Last-Event-ID
 *   POST /api/c/:campaign/s/:scene/inbound  { kind: "prose"|"ooc", text } | { kind: "pass" }
 *   GET  anything else                       the built SPA (index.html fallback)
 *
 * Single-user local v1: binds loopback only, no auth. Multi-user MUST add both.
 * Everything behind the routes is injected, so the whole surface is testable
 * with a real socket and fake collaborators.
 */

export interface Route {
  readonly campaign: CampaignId;
  readonly scene: SceneId;
}

export interface WebServerDeps {
  readonly hub: SceneHub;
  /** The local human's persona in a campaign — their own posts are echoed as it. */
  readonly humanFor: (campaign: CampaignId) => Speaker;
  /** Hand an in-character turn / pass to the table (the dispatcher in production). */
  readonly onInbound: (route: Route, inbound: Inbound) => void;
  /** Built SPA directory (web/dist). Absent → API only (dev uses Vite's proxy). */
  readonly staticDir?: string;
}

export interface RunningServer {
  readonly url: string;
  close(): Promise<void>;
}

const MAX_TEXT = 4000;
const MAX_BODY = 16 * 1024;
const ROUTE = /^\/api\/c\/([^/]+)\/s\/([^/]+)\/(events|inbound)$/;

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
    const path = decodeURIComponentSafe(new URL(req.url ?? "/", "http://x").pathname);
    if (path === undefined) return void res.writeHead(400).end();
    const m = ROUTE.exec(path);
    if (m) {
      const route = { campaign: campaignId(m[1]!), scene: sceneId(m[2]!) };
      if (m[3] === "events" && req.method === "GET") return events(req, res, route);
      if (m[3] === "inbound" && req.method === "POST") return inbound(req, res, route);
      return void res.writeHead(405).end();
    }
    if (path.startsWith("/api/")) return void res.writeHead(404).end();
    if (req.method !== "GET" || deps.staticDir === undefined) return void res.writeHead(404).end();
    return serveStatic(deps.staticDir, path, res);
  }

  function events(req: IncomingMessage, res: ServerResponse, route: Route): void {
    const room = roomOf(route.campaign, route.scene);
    const lastId = Number(req.headers["last-event-id"] ?? 0) || 0;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const send = (e: Envelope) => res.write(`id: ${e.id}\ndata: ${JSON.stringify(e.event)}\n\n`);
    // Subscribe before replaying so nothing published in between is lost;
    // the replay's last id dedupes the overlap.
    let replayedUpTo = lastId;
    const unsubscribe = deps.hub.subscribe(room, (e) => {
      if (e.id > replayedUpTo) send(e);
    });
    for (const e of deps.hub.since(room, lastId)) {
      send(e);
      replayedUpTo = e.id;
    }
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

    // Discord showed the human's own message natively; here we echo it.
    deps.hub.publish(roomOf(route.campaign, route.scene), {
      kind: "post",
      speaker: deps.humanFor(route.campaign),
      prose: turn.kind === "pass" ? "（过）" : turn.text,
      ...(turn.kind === "ooc" && { ooc: true }),
      ...(turn.kind === "pass" && { pass: true }),
    });
    if (turn.kind !== "ooc") deps.onInbound(route, turn);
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

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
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
