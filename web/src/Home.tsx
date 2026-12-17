import type { ReactNode } from "react";
import { LOBBY } from "../../src/adapters/web/protocol.ts";
import { Header } from "./room/Header.tsx";
import { useRoom } from "./room/useRoom.ts";
import { MyCards, NewCard } from "./room/Vault.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

/**
 * The home page (ADR-0016, #87): 开一张卡 (a card in no campaign), 找一场团
 * (the campaign list + the concierge, on /find), and the player's vault. It
 * rides the lobby room for its commands and the navigation they send back.
 */
export function Home({ me }: { me?: ReactNode }) {
  const room = useRoom(LOBBY.campaign, LOBBY.scene, true);
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4">
      <Header home campaign="" scene="" online={room.online} actions={<ThemeToggle />} />
      {me}
      <div className="grid grid-cols-2 items-start gap-3 py-4">
        <NewCard run={room.run} />
        <a
          href="/find"
          className="rounded border border-line px-4 py-2 text-center font-medium hover:bg-hover"
        >
          找一场团
        </a>
      </div>
      <MyCards online={room.online} />
      {room.error && (
        <p role="alert" className="text-sm text-danger">
          {room.error}
        </p>
      )}
    </div>
  );
}
