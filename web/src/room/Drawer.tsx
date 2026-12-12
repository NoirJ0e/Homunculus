import { useRef, type ReactNode } from "react";

/**
 * The phone's tools drawer (#77): a native modal <dialog> sliding in from the
 * right. Esc closes it natively; so do the close button and a tap on the scrim.
 */
export function Drawer({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className="rounded border border-line px-3 py-1 text-sm hover:bg-hover"
      >
        菜单
      </button>
      <dialog
        ref={dialog}
        aria-label="菜单"
        // A click whose target is the <dialog> itself landed on the scrim.
        onClick={(e) => e.target === dialog.current && dialog.current.close()}
        className="m-0 ml-auto h-dvh max-h-none w-[min(24rem,88vw)] max-w-none bg-canvas text-fg backdrop:bg-scrim"
      >
        <div className="flex min-h-full flex-col gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">牌桌</h2>
            <button
              type="button"
              aria-label="关闭菜单"
              onClick={() => dialog.current?.close()}
              className="rounded border border-line px-3 py-1 text-sm hover:bg-hover"
            >
              关闭
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
