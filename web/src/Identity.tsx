import { useEffect, useState, type ReactNode } from "react";

/** Who this device is (ADR-0018, device pairing). */
export type Me = { readonly id: string; readonly name: string } | { readonly anonymous: true };

export function useMe(): Me | undefined {
  const [me, setMe] = useState<Me>();
  useEffect(() => {
    void fetch("/api/me")
      .then((r) => r.json() as Promise<Me>)
      .then(setMe, () => setMe({ anonymous: true }));
  }, []);
  return me;
}

const input = "w-full rounded border border-line bg-canvas px-3 py-2";
const button =
  "rounded border border-line px-4 py-2 font-medium hover:bg-hover disabled:opacity-40";

/**
 * A device the server doesn't know yet: name yourself (a new player), or join
 * the player you already are on another device with its pairing code.
 */
export function Welcome() {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const post = async (path: string, body: object, failed: string) => {
    setError(undefined);
    const r = await fetch(path, { method: "POST", body: JSON.stringify(body) }).catch(
      () => undefined,
    );
    if (r?.ok) location.reload();
    else setError(failed);
  };
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-4">
      <h1 className="text-2xl font-semibold">Homunculus</h1>
      <form
        aria-label="第一次来"
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void post("/api/me", { name }, "没能进入，再试一次。");
        }}
      >
        <label className="text-muted" htmlFor="me-name">
          第一次来？你叫什么
        </label>
        <input
          id="me-name"
          className={input}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className={button} disabled={!name.trim()}>
          进入
        </button>
      </form>
      <form
        aria-label="用配对码登录"
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void post("/api/me/claim", { code }, "配对码不对，或者已经过期了。");
        }}
      >
        <label className="text-muted" htmlFor="me-code">
          已经在别的设备上用过？在那台设备上点「在新设备登录」，把配对码填在这里
        </label>
        <input
          id="me-code"
          className={input}
          inputMode="numeric"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <button className={button} disabled={!/^\d{6}$/.test(code.trim())}>
          用配对码登录
        </button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Who I am, and a pairing code for another device. */
export function MeBar({ me }: { me: { id: string; name: string } }): ReactNode {
  const [code, setCode] = useState<string>();
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
      <span>我是 {me.name}</span>
      {code ? (
        <span aria-label="配对码">
          在新设备上输入 <strong className="font-mono text-fg">{code}</strong>（5 分钟内有效）
        </span>
      ) : (
        <button
          className="rounded border border-line px-2 py-1 hover:bg-hover"
          onClick={() =>
            void fetch("/api/me/pair", { method: "POST" })
              .then((r) => r.json() as Promise<{ code: string }>)
              .then((r) => setCode(r.code))
          }
        >
          在新设备登录
        </button>
      )}
    </p>
  );
}
