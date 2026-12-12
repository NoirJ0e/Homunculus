import { CampaignList } from "./room/CampaignList.tsx";
import { CheckCard } from "./room/CheckCard.tsx";
import { Composer } from "./room/Composer.tsx";
import { DraftPanel } from "./room/DraftPanel.tsx";
import { Header } from "./room/Header.tsx";
import { MessageLog } from "./room/MessageLog.tsx";
import { TablePanel } from "./room/TablePanel.tsx";
import { useRoom } from "./room/useRoom.ts";

/**
 * A room's page. `lobby` = the concierge chat (+ campaign list); a `card-…` scene
 * is the player's card room (assistant chat + live draft + 审卡); else the table.
 * Data flow lives in `useRoom`; this only assembles the regions.
 */
export function Scene({
  campaign,
  scene,
  lobby = false,
}: {
  campaign: string;
  scene: string;
  lobby?: boolean;
}) {
  const card = scene.startsWith("card-");
  const chat = lobby || card; // a conversation, not the table: no table controls
  const room = useRoom(campaign, scene, chat);
  const command = (name: string, options?: Record<string, string>) => void room.run(name, options);

  const waitingOnMe = room.waiting.actors.length > 0;
  const check = waitingOnMe ? room.waiting.check : undefined;

  return (
    <div className="mx-auto flex h-screen max-w-3xl flex-col px-4">
      <Header
        lobby={lobby}
        table={!chat}
        campaign={campaign}
        scene={scene}
        online={room.online}
        onCommand={command}
      />

      {lobby && <CampaignList />}
      {!chat && (
        <TablePanel
          state={room.table}
          campaign={campaign}
          scene={scene}
          refresh={room.refreshTable}
          run={room.run}
        />
      )}
      {card && (
        <DraftPanel
          drafts={room.drafts}
          onVerify={() => command("verify-card")}
          onClose={() => command("close-card")}
        />
      )}

      <MessageLog posts={room.posts} />

      <p role="status" className="h-6 text-sm text-accent-text">
        {waitingOnMe ? "轮到你了" : ""}
      </p>
      {check && (
        <CheckCard
          check={check}
          onRoll={(advantage) => command("check", advantage ? { advantage } : {})}
        />
      )}
      {room.error && (
        <p role="alert" className="text-sm text-danger">
          {room.error}
        </p>
      )}

      <Composer
        mode={lobby ? "lobby" : card ? "card" : "table"}
        mentionNames={(room.table?.roster ?? []).filter((e) => e.kind === "ai").map((e) => e.name)}
        onSend={room.sendInbound}
      />
    </div>
  );
}
