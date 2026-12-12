import { ThemeToggle } from "../ThemeToggle.tsx";
import { FreeRoll } from "./FreeRoll.tsx";

/** Title (+ way back to the lobby), table shortcuts, theme, connection state. */
export function Header({
  lobby,
  table,
  campaign,
  scene,
  online,
  onCommand,
}: {
  lobby: boolean;
  /** The table room (not lobby / card room): shows 开卡 and the free roll. */
  table: boolean;
  campaign: string;
  scene: string;
  online: boolean;
  onCommand: (name: string, options?: Record<string, string>) => void;
}) {
  return (
    <header className="flex items-baseline justify-between border-b border-line-subtle py-3">
      {lobby ? (
        <h1 className="font-semibold tracking-wide">Homunculus · 大厅</h1>
      ) : (
        <h1 className="font-semibold tracking-wide">
          <a href="/" className="mr-2 text-subtle hover:text-fg">
            大厅
          </a>
          {campaign} <span className="text-subtle">/ {scene}</span>
        </h1>
      )}
      <div className="flex items-baseline gap-3">
        {table && (
          <>
            <button
              onClick={() => onCommand("create-character-card")}
              className="rounded border border-line px-2 py-1 text-sm hover:bg-hover"
            >
              开卡
            </button>
            <FreeRoll onRoll={(expr) => onCommand("roll", { expr })} />
          </>
        )}
        <ThemeToggle />
        <span className={`text-xs ${online ? "text-success" : "text-danger"}`}>
          {online ? "已连接" : "连接中…"}
        </span>
      </div>
    </header>
  );
}
