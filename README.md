# Homunculus

A local AI tabletop runner: a deterministic engine/referee plus generative agents (an AIDM narrator + AI teammates), played in the browser. One process, one local player — a campaign is opened from a book on the shelf (ADR-0020; the writing assistant chats new books onto it), and a **command-driven character-card lifecycle** (ADR-0012) carries play from there to the opening scene. The page is a Web SPA (ADR-0014; Discord was the substrate until 2026-12).

See `CONTEXT.md` for the domain model and `docs/adr/` for the decisions.

## Run it

```sh
cp .env.example .env      # fill in auth (everything else has defaults)
npm install
vp build                  # build the page (web/)
npm start                 # http://127.0.0.1:8787 — the engine + agents + page
```

Open `http://127.0.0.1:8787/c/<campaign>/s/<scene>` for a scene. `npm start` is the composition root (`src/main.ts`) — the irreducible HITL boundary (real `query()`); it is type-checked, not unit-tested. Ctrl-C stops it.

Developing the page: run `npm start` (or `npm run web:fake` — an echo DM, no LLM, no credentials) and `vp dev` side by side; Vite proxies `/api` to the backend.

```sh
vp check                  # format + lint + typecheck (backend and web)
vp test run               # the headless suite
npm run e2e               # Playwright smoke against the fake DM (needs vp build)
```

### Environment (`.env`)

| Var | Required | Purpose |
|---|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | one of these two | Claude subscription token (preferred). |
| `ANTHROPIC_API_KEY` | one of these two | Pay-per-token fallback. |
| `WEB_PORT` | optional | Port (default `8787`). |
| `HOST` | optional | Bind address (default `127.0.0.1`). See *Playing from your phone*. |
| `HUMAN_ID` / `HUMAN_NAME` | optional | Your seat id and name (default `player` / `玩家`). |
| `DATA_DIR` | optional | File-store root (default `./data`, gitignored). |
| `OPENROUTER_KEY` | optional | Check-name judge (ADR-0015, TypeSafe Jev): maps a non-standard check name (目击) to the standard entry (侦查). Unset → exact standard names only; others are refused with the list. |
| `AGENT_MODEL` | optional | Model every agent runs on (DM, NPCs, assistants, verifier). Default `claude-sonnet-5-5`. Use full ids: the SDK default and the `sonnet` alias are still claude-sonnet-4-6, which writes look-alike-character typos into long Chinese text. |
| `PREP_MODEL` | optional | Scenario-prep model (ADR-0017). Default `claude-opus-5-5`: it writes each book and adapts it to each table — the core of the game. |

The server binds loopback by default and has no auth — it is a single-player app.

### Playing from your phone (Tailscale)

Set `HOST` to the machine's Tailscale IP (`tailscale ip -4`, a `100.x` address) and restart; open `http://<that-ip>:8787` on a phone in the same tailnet. `HOST=0.0.0.0` works too but also exposes the table to your LAN. Anyone who can reach the port controls the table (and spends your Claude subscription), so never bind an address reachable from the internet; the server prints a warning whenever it is not on loopback. For `vp dev`, the same `HOST` makes Vite listen there as well.

## The Web substrate (ADR-0014)

- **Out:** each scene is a room with a numbered event log; the page subscribes over SSE (`GET /api/c/:campaign/s/:scene/events`) and is replayed whatever it missed (refresh and reconnect are the same mechanism).
- **In:** free text is `POST …/inbound` (`prose`, `ooc` — shown, never reaches the engine — or an explicit `pass`); control actions are `POST …/command` and go through the same `CommandRouter` + `CampaignAuthority` as before.

## The command-driven lifecycle (ADR-0012)

Control flow lives in **commands** (deterministic, never inferred by a model); free text is fed only to the agent bound to that room (writing-assistant chat, open-card chat, or IC narration). The flow a session walks through:

1. **`open-campaign`** — open a campaign from a book on your shelf (ADR-0020); its version is copied in.
2. **`set-roster`** *(owner)* — declare the party. Records the owner + one unapproved seat per player.
3. **`create-character-card`** *(player)* — opens the player's card room and an open-card assistant; the room's free text routes to that session.
4. **`verify-card`** *(player)* — runs the stateful 审卡反馈环: the **provenance-agnostic verifier** adjudicates the card against the campaign's authoritative legality (the book's system and setting + owner-approved exceptions only — never the scenario's secrets, never prose-approval claims), posts feedback, and on a PASS **binds** the card (soul saved + sheet written + roster marked approved).
5. **`approve <项>`** *(owner)* — writes a sanctioned exception (the *sole* exception authority the verifier reads).
6. **`add-ai-seat`** *(owner)* — adds an AI teammate seat that walks the **same** create → verify → bind path, with a capped automated revise loop.
7. **`start-game`** *(owner)* — the open gate. Spawns the AIDM only when every roster seat is approved (otherwise reports who's missing). A scene never auto-starts on a plain message.
8. **`check`** / **`roll`** *(player)* — roll your pending check (BCDice, ADR-0013) or a free expression; **`pause`** winds the table down.

### LLM seams

The verifier and the AI-seat reviser are real one-shot `query()` calls (`src/adapters/agent-sdk/card-llm-seams.ts`, sdk-runner style — HITL-unverified glue). Their deterministic prompt builders + verdict/draft parsers (`card-verifier-prompt.ts`) are unit-tested. The verdict parse **fails closed**: a malformed reply never silently binds an unverified card.

## Persistence (ADR-0021 SQLite)

Everything persistent is one library file, `data/homunculus.db` (better-sqlite3, synchronous — the store ports didn't change). Document tables + the columns something looks up by; deep per-system shapes (scenario, ledger, sheet, soul, pause snapshot) are JSON columns.

```
players / devices                 identities (ADR-0018)
cards                             each player's card vault (ADR-0016)
books / book_versions             the shelf (ADR-0020)
writing_jobs                      books being written
campaign_docs (campaign, kind)    setup, meta, roster, exceptions, prep, scenario, ledger, pause
souls / sheets (campaign, actor)  narrative persona (SoulStore) / mechanical values (CardStore)
room_events (room, id)            a page's record across restarts
```

Adapters: `src/adapters/store/sqlite/`; in-memory twins for tests and the web fake: `src/adapters/store/memory.ts`. A schema change = append to `MIGRATIONS` in `sqlite/db.ts` (`PRAGMA user_version`). A data dir from the JSON-file days is imported on first start and moved to `data/.pre-sqlite/`. Traces stay as files under `data/traces/`.
