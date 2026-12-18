import { useEffect, useState } from "react";

/** GET a list once the room is online (and again on reconnect); a failed
 *  fetch keeps what we had. */
export function useList<T>(
  url: string,
  online: boolean,
  /** Change it to fetch again. */
  again: unknown = 0,
): readonly T[] | undefined {
  const [list, setList] = useState<readonly T[]>();
  useEffect(() => {
    if (!online) return;
    let live = true;
    void fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<T[]>) : Promise.reject(r)))
      .then(
        (l) => live && setList(l),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [url, online, again]);
  return list;
}
