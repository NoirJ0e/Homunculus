import type { ReactNode } from "react";
import { LOBBY } from "../../src/adapters/web/protocol.ts";
import { Header } from "./room/Header.tsx";
import { useRoom } from "./room/useRoom.ts";
import { CampaignList } from "./room/CampaignList.tsx";
import { MyCards, NewCard } from "./room/Vault.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

/**
 * The home page (ADR-0020 #136): three ways in — the campaigns you are in,
 * 开一场新团 (the shelf, on /new), 开一张卡 (a card in no campaign, ADR-0016)
 * — and your vault. It rides the lobby room for its commands and the
 * navigation they send back.
 */
export function Home({ me }: { me?: ReactNode }) {
  const room = useRoom(LOBBY.campaign, LOBBY.scene, true);
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4">
      <Header home campaign="" scene="" online={room.online} actions={<ThemeToggle />} />
      {me}
      <div className="grid grid-cols-2 items-start gap-3 py-4">
        <a
          href="/new"
          className="rounded bg-accent px-4 py-2 text-center font-medium text-on-accent hover:bg-accent-hover"
        >
          开一场新团
        </a>
        <NewCard run={room.run} />
      </div>
      <section aria-label="我在跑的团" className="text-sm">
        <h2 className="font-medium text-muted">我在跑的团</h2>
        <CampaignList online={room.online} />
      </section>
      <MyCards online={room.online} />
      {room.error && (
        <p role="alert" className="text-sm text-danger">
          {room.error}
        </p>
      )}
    </div>
  );
}
