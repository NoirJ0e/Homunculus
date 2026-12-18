import { useState } from "react";
import type { HouseRuleView } from "../../src/adapters/web/protocol.ts";
import { Header } from "./room/Header.tsx";
import { useSystems } from "./room/Vault.tsx";
import { useList } from "./useList.ts";
import { ThemeToggle } from "./ThemeToggle.tsx";

const input = "w-full min-w-0 rounded border border-line bg-canvas px-3 py-2";
const button = "rounded border border-line px-3 py-1 hover:bg-hover disabled:opacity-40";
const primary =
  "rounded bg-accent px-3 py-1 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50";

/** POST a 村规 change; the server's refusal comes back in words to show. */
async function post(path: string, body: object): Promise<string | undefined> {
  const r = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => undefined);
  if (r?.ok) return undefined;
  const why = (await r?.json().catch(() => undefined)) as { error?: string } | undefined;
  return why?.error ?? "没存上，再试一次。";
}

/**
 * 「村规」(ADR-0022 #146): the 文字村规 you can see — yours and the public ones
 * — and writing your own. A rule is a name, the systems it applies to and a
 * text for the DM (optionally one for the NPC players and one for the card
 * assistant). Editing one saves a new version; a new rule is private until you
 * make it public. A campaign enables them on the shelf or its table panel (#147).
 */
export function HouseRules() {
  const [tick, setTick] = useState(0);
  const rules = useList<HouseRuleView>("/api/house-rules", true, tick);
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState<string>();
  const saved = () => setTick((n) => n + 1);
  const toggle = async (r: HouseRuleView) => {
    setError(undefined);
    const visibility = r.visibility === "public" ? "private" : "public";
    const why = await post(`/api/house-rules/${encodeURIComponent(r.id)}/visibility`, {
      visibility,
    });
    if (why) setError(why);
    else saved();
  };
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4">
      <Header title="村规" campaign="" scene="" actions={<ThemeToggle />} />
      <p className="pt-4 text-sm text-muted">
        你的桌子自己的规则。写好后开团时可以勾选启用；改一次存一个新版本，旧版本留着。
      </p>
      <section aria-label="村规列表" className="space-y-2 py-4 text-sm">
        <h2 className="font-medium text-muted">我能看到的村规</h2>
        {rules === undefined ? null : rules.length === 0 ? (
          <p className="text-subtle">还没有村规。写一条吧。</p>
        ) : (
          <ul className="space-y-2">
            {rules.map((r) => (
              <li key={r.id} className="space-y-1 rounded border border-line px-3 py-2">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <strong className="break-all">{r.label}</strong>
                  <span className="text-subtle">
                    {r.systems.map((s) => s.label).join("、")} · v{r.version} ·{" "}
                    {r.visibility === "public" ? "公共" : "私人"}
                    {r.mechanical ? " · 内置（带机制）" : !r.mine && " · 别人写的"}
                  </span>
                </p>
                {editing === r.id ? (
                  <RuleForm
                    name={`编辑「${r.label}」`}
                    rule={r}
                    submit="存为新版本"
                    save={(body) => post(`/api/house-rules/${encodeURIComponent(r.id)}`, body)}
                    done={() => (setEditing(undefined), saved())}
                    cancel={() => setEditing(undefined)}
                  />
                ) : (
                  <>
                    <RuleText rule={r} />
                    {r.mine && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button onClick={() => setEditing(r.id)} className={button}>
                          编辑
                        </button>
                        <button onClick={() => void toggle(r)} className={button}>
                          {r.visibility === "public" ? "改为私人" : "改为公共"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </section>
      <section className="border-t border-line-subtle py-4 text-sm">
        {writing ? (
          <RuleForm
            name="新村规"
            submit="存下"
            save={(body) => post("/api/house-rules", body)}
            done={() => (setWriting(false), saved())}
            cancel={() => setWriting(false)}
          />
        ) : (
          <button onClick={() => setWriting(true)} className={primary}>
            写一条新村规
          </button>
        )}
      </section>
    </div>
  );
}

/** A rule's texts, folded: the DM's, and the others when it has them. */
function RuleText({ rule }: { rule: HouseRuleView }) {
  const parts = [
    ["给 DM", rule.text.dm],
    ["给 NPC 扮演者", rule.text.npc],
    ["给开卡向导", rule.text.chargen],
  ] as const;
  return (
    <details>
      <summary className="cursor-pointer text-muted">规则文字</summary>
      <dl className="mt-1 space-y-1">
        {parts.map(([who, text]) =>
          text ? (
            <div key={who}>
              <dt className="text-subtle">{who}</dt>
              <dd className="break-words whitespace-pre-wrap">{text}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {rule.note && <p className="mt-1 text-subtle">这一版改了：{rule.note}</p>}
    </details>
  );
}

/** Write a rule, or its next version (`rule` given: starts from it). */
function RuleForm({
  name,
  rule,
  submit,
  save,
  done,
  cancel,
}: {
  name: string;
  rule?: HouseRuleView;
  submit: string;
  /** Resolves to why it wasn't saved, or nothing when it was. */
  save: (body: object) => Promise<string | undefined>;
  done: () => void;
  cancel: () => void;
}) {
  const systems = useSystems();
  const [label, setLabel] = useState(rule?.label ?? "");
  const [picked, setPicked] = useState<readonly string[]>(rule?.systems.map((s) => s.id) ?? []);
  const [dm, setDm] = useState(rule?.text.dm ?? "");
  const [npc, setNpc] = useState(rule?.text.npc ?? "");
  const [chargen, setChargen] = useState(rule?.text.chargen ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pick = (id: string, on: boolean) =>
    setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
  return (
    <form
      aria-label={name}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        void save({ label, systems: picked, dm, npc, chargen, ...(rule && { note }) }).then(
          (why) => {
            setBusy(false);
            if (why) setError(why);
            else done();
          },
        );
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-muted">名字</span>
        <input
          className={input}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={40}
          placeholder="如：暂存的大成功"
        />
      </label>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-1 text-muted">适用的规则系统</legend>
        {systems.map((s) => (
          <label key={s.id} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={picked.includes(s.id)}
              onChange={(e) => pick(s.id, e.target.checked)}
            />
            {s.label}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className="text-muted">给 DM 的规则文字</span>
        <textarea
          className={input}
          rows={4}
          value={dm}
          onChange={(e) => setDm(e.target.value)}
          maxLength={4000}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted">给 NPC 扮演者的（可空）</span>
        <textarea
          className={input}
          rows={2}
          value={npc}
          onChange={(e) => setNpc(e.target.value)}
          maxLength={2000}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted">给开卡向导的（可空）</span>
        <textarea
          className={input}
          rows={2}
          value={chargen}
          onChange={(e) => setChargen(e.target.value)}
          maxLength={2000}
        />
      </label>
      {rule && (
        <label className="flex flex-col gap-1">
          <span className="text-muted">这次改了什么（可空）</span>
          <input
            className={input}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className={primary}>
          {submit}
        </button>
        <button type="button" onClick={cancel} className={button}>
          取消
        </button>
      </div>
    </form>
  );
}
