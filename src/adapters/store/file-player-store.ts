import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Player, PlayerStore } from "../../ports/player-store.js";
import { readJsonFile, writeFileEnsuringDir } from "./layout.js";

/**
 * File-backed {@link PlayerStore}: `<dataDir>/players/<id>/profile.json` and
 * `<dataDir>/devices/<tokenHash>.json` ({ player }). Only hashes of device
 * tokens are ever written.
 */
export class FilePlayerStore implements PlayerStore {
  constructor(private readonly dataDir: string) {}

  player(id: string): Player | undefined {
    const json = readJsonFile(join(this.dataDir, "players", id, "profile.json"));
    return json === undefined ? undefined : (JSON.parse(json) as Player);
  }
  savePlayer(player: Player): void {
    writeFileEnsuringDir(
      join(this.dataDir, "players", player.id, "profile.json"),
      JSON.stringify(player),
    );
  }
  playerOfDevice(tokenHash: string): string | undefined {
    const json = readJsonFile(join(this.dataDir, "devices", `${tokenHash}.json`));
    return json === undefined ? undefined : (JSON.parse(json) as { player: string }).player;
  }
  bindDevice(tokenHash: string, playerId: string): void {
    writeFileEnsuringDir(
      join(this.dataDir, "devices", `${tokenHash}.json`),
      JSON.stringify({ player: playerId }),
    );
  }
  deviceCount(playerId: string): number {
    let files: string[];
    try {
      files = readdirSync(join(this.dataDir, "devices"));
    } catch {
      return 0;
    }
    return files.filter((f) => this.playerOfDevice(f.replace(/\.json$/, "")) === playerId).length;
  }
}

/** In-memory twin (tests, the web fake). */
export class MemoryPlayerStore implements PlayerStore {
  private readonly players = new Map<string, Player>();
  private readonly devices = new Map<string, string>();
  player(id: string) {
    return this.players.get(id);
  }
  savePlayer(p: Player) {
    this.players.set(p.id, p);
  }
  playerOfDevice(h: string) {
    return this.devices.get(h);
  }
  bindDevice(h: string, id: string) {
    this.devices.set(h, id);
  }
  deviceCount(id: string) {
    return [...this.devices.values()].filter((p) => p === id).length;
  }
}
