import { ChargenPanel } from "./room/ChargenPanel.tsx";
import { OfferCard } from "./room/CheckCard.tsx";
import { Composer } from "./room/Composer.tsx";
import { Drawer } from "./room/Drawer.tsx";
import { AutoRollToggle, CheckTray, DiceTray } from "./room/DiceTray.tsx";
import { Header } from "./room/Header.tsx";
import { MessageLog } from "./room/MessageLog.tsx";
import { TablePanel } from "./room/TablePanel.tsx";
import { useRoom } from "./room/useRoom.ts";
import { SeatCard } from "./room/Vault.tsx";
import { VAULT } from "../../src/adapters/web/protocol.ts";
import { ThemeToggle } from "./ThemeToggle.tsx";
import { useIsDesktop } from "./useIsDesktop.ts";

/**
 * A room's page. `lobby` = the writing-assistant chat (+ campaign list); a `card-…` scene
 * is the player's card room (assistant chat + live draft + 审卡); else the table.
 * Data flow lives in `useRoom`; this only assembles the regions. Below `md` the
 * table's tools (party, owner controls, scenes, dice tray, 自动投掷, 开卡, theme) move into
 * the 菜单 drawer so the record and the input keep the phone screen (#76/#77).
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

  // #117 — several people sit at a table: the wait is mine only if it names me
  // (no table state yet, or an older server → the old single-seat reading).
  const me = room.table?.me;
  const waitingOnMe =
    me === undefined ? room.waiting.actors.length > 0 : room.waiting.actors.some((a) => a === me);
  const check = waitingOnMe ? room.waiting.check : undefined;
  // #140 — my roll's result waits on my choice (a 村规's).
  const offer = waitingOnMe ? room.waiting.offer : undefined;
  const desktop = useIsDesktop();

  const tableButtons = !chat && (
    <div className="flex flex-wrap items-start gap-2">
      <button
        onClick={() => command("create-character-card")}
        className="rounded border border-line px-2 py-1 text-sm hover:bg-hover"
      >
        开卡
      </button>
      <SeatCard system={room.table?.system} run={room.run} />
      <DiceTray onRoll={(expr) => command("roll", { expr })} />
      <AutoRollToggle />
    </div>
  );
  const tablePanel = !chat && (
    <TablePanel
      state={room.table}
      campaign={campaign}
      scene={scene}
      refresh={room.refreshTable}
      run={room.run}
    />
  );

  // #116 — not this player's room: say so, instead of 「连接中…」 forever.
  if (room.forbidden)
    return (
      <div className="mx-auto max-w-3xl px-4">
        <Header
          campaignTitle={room.table?.title}
          campaign={campaign}
          scene={scene}
          actions={<ThemeToggle />}
        />
        <p className="py-4 text-muted">
          你不在这个房间里。
          <a href="/" className="ml-2 text-accent-text underline">
            回首页
          </a>
        </p>
      </div>
    );

  return (
    <div className="mx-auto flex h-dvh max-w-3xl flex-col px-4">
      <Header
        lobby={lobby}
        campaignTitle={room.table?.title}
        campaign={campaign}
        scene={scene}
        online={room.online}
        actions={
          desktop ? (
            <>
              {tableButtons}
              <ThemeToggle />
            </>
          ) : (
            <Drawer>
              {tablePanel}
              {tableButtons}
              <ThemeToggle />
            </Drawer>
          )
        }
      />

      {desktop && tablePanel}
      {card && room.drafts && (
        <ChargenPanel
          snap={room.drafts.chargen}
          onButton={(action, arg) =>
            command("chargen", arg === undefined ? { action } : { action, arg })
          }
          // A vault card (ADR-0016) is stored, not reviewed: no campaign yet.
          submitLabel={campaign === VAULT.campaign ? "存入卡库" : "提交审卡"}
          onVerify={() => command(campaign === VAULT.campaign ? "save-card" : "verify-card")}
          onClose={() => command("close-card")}
        />
      )}
      {card && !room.drafts && (
        <section aria-label="角色卡草稿" className="border-b border-line-subtle py-3 text-sm">
          <p className="text-subtle">还没有草稿。</p>
          <button
            onClick={() => command("close-card")}
            className="mt-2 rounded border border-line px-3 py-1 hover:bg-hover"
          >
            关闭
          </button>
        </section>
      )}

      {room.guests.length > 0 && (
        <p aria-label="在场人物" className="text-sm text-subtle">
          在场：{room.guests.map((g) => g.name).join("、")}
        </p>
      )}
      <MessageLog posts={room.posts} />

      <p role="status" className="h-6 text-sm text-accent-text">
        {waitingOnMe ? (
          "轮到你了"
        ) : room.thinking ? (
          <span className="text-subtle">
            {lobby ? "写本助手" : card ? "开卡向导" : "牌桌"}正在回应
            <span className="animate-pulse">…</span>
          </span>
        ) : (
          ""
        )}
      </p>
      {check && (
        <CheckTray
          // A new roll starts a fresh tray (nothing declared, picked anew).
          key={JSON.stringify(check)}
          check={check}
          onRoll={(modifier) => command("check", modifier ? { modifier } : {})}
        />
      )}
      {offer && (
        <OfferCard
          offer={offer}
          onChoose={(take) => command("check", { use: take ? "yes" : "no" })}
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
