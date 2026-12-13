"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isRunning, type Requested, shown, syncRefusal } from "./connections";
import { type Account, type Connection, ok } from "./ports";
import { usePorts } from "./session";
import type { ConnectionsData } from "./useConnections";

export type ConnectionList = ConnectionsData & { accounts: Account[] };

const POLL_MS = 3_000;

const succeededAt = (c: Connection | undefined) =>
  c?.lastSucceededAt?.getTime() ?? null;

/**
 * 接続's data; null while it first loads. It is read again on each change the watch reports, each
 * time the watch goes live again (it may have missed some), and when the page shows again. While the
 * page is visible it is also read every few seconds as long as a deletion goes on, or a sync runs
 * and the watch is down. A sync this page starts counts as running until the list shows it, since
 * it takes its Connection only seconds after syncNow answers, and the watch reports the start only
 * then, so the list is read every few seconds until it shows, live or not. Reads run one at a time.
 * A page that shows no Account reads none, with `accounts: false`.
 */
export function useConnectionList({ accounts: withAccounts = true } = {}) {
  const ports = usePorts();
  const [data, setData] = useState<ConnectionList | "failed" | null>(null);
  const [requested, setRequested] = useState<ReadonlyMap<string, Requested>>(
    new Map(),
  );
  /** Why the last 今すぐ取得 or 再取得 started nothing. */
  const [refusal, setRefusal] = useState<{
    connectionId: string;
    message: string;
  } | null>(null);
  const [visible, setVisible] = useState(true);
  const [live, setLive] = useState(false);
  const latest = useRef<ConnectionList | null>(null);
  const reads = useRef(0);
  const reading = useRef<Promise<void> | null>(null);
  const readAgain = useRef(false);

  const read = useCallback(async () => {
    const number = ++reads.current;
    const before = latest.current;
    // Institutions do not change while the page is open; Accounts only when a sync succeeds.
    const [institutions, connections, firstAccounts] = await Promise.all([
      before ? ok(before.institutions) : ports.connections.institutions(),
      ports.connections.list(),
      before || !withAccounts ? null : ports.accounts.list(),
    ]);
    const previous = new Map(before?.connections.map((c) => [c.id, c]));
    const synced = connections.ok
      ? connections.value.filter(
          (c) => succeededAt(c) !== succeededAt(previous.get(c.id)),
        )
      : [];
    const accounts =
      firstAccounts ??
      (withAccounts && synced.length > 0
        ? await ports.accounts.list()
        : ok(before?.accounts ?? []));
    if (!(institutions.ok && connections.ok && accounts.ok)) {
      // A failed re-read keeps the list it has; the next one may succeed.
      setData((current) => current ?? "failed");
      return;
    }

    const now = Date.now();
    const listed = new Map(connections.value.map((c) => [c.id, c]));
    setRequested((current) => {
      const left = new Map(current);
      for (const [id, request] of current) {
        if (shown(request, listed.get(id), number, now)) left.delete(id);
      }
      return left;
    });
    setRefusal((current) =>
      current && synced.some((c) => c.id === current.connectionId)
        ? null
        : current,
    );
    latest.current = {
      institutions: institutions.value,
      connections: connections.value,
      accounts: accounts.value,
    };
    setData(latest.current);
  }, [ports, withAccounts]);

  /** Reads now, or once more after the read under way. */
  const load = useCallback(() => {
    if (reading.current) {
      readAgain.current = true;
      return reading.current;
    }
    reading.current = (async () => {
      do {
        readAgain.current = false;
        await read();
      } while (readAgain.current);
      reading.current = null;
    })();
    return reading.current;
  }, [read]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onChange = () => {
      const isVisible = document.visibilityState === "visible";
      setVisible(isVisible);
      if (isVisible) load();
    };
    setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [load]);

  useEffect(() => {
    // The first "live" follows the read on mount; each later one may have missed changes.
    let wentLive = false;
    return ports.connections.watch((event) => {
      setLive(event !== "down");
      if (event === "changed" || (event === "live" && wentLive)) load();
      if (event === "live") wentLive = true;
    });
  }, [ports, load]);

  const running = useCallback(
    (c: Connection) => isRunning(c, requested.has(c.id)),
    [requested],
  );

  const listed = data !== null && data !== "failed" ? data.connections : [];
  // A Connection being deleted is read again until it is gone: the watch does not report it.
  const poll =
    visible &&
    (requested.size > 0 ||
      listed.some((c) => c.status.kind === "deleting") ||
      (!live && listed.some((c) => running(c))));
  useEffect(() => {
    if (!poll) return;
    const timer = setInterval(() => {
      if (!reading.current) load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [poll, load]);

  const syncNow = useCallback(
    async (connection: Connection) => {
      const { id } = connection;
      setRefusal(null);
      setRequested((current) =>
        new Map(current).set(id, {
          at: Date.now(),
          before: connection,
          answeredAfterRead: Number.POSITIVE_INFINITY,
        }),
      );
      const result = await ports.connections.syncNow(id);
      // A read that already showed the sync running has let the request go; it stays gone.
      const answered = (before: Connection) =>
        setRequested((current) =>
          current.has(id)
            ? new Map(current).set(id, {
                at: Date.now(),
                before,
                answeredAfterRead: reads.current,
              })
            : current,
        );
      if (result.ok) {
        answered(result.value);
        return;
      }
      setRefusal({
        connectionId: id,
        message: syncRefusal(connection.name, result.error),
      });
      // A sync that is running shows as running from the next read; otherwise nothing started.
      if (result.error === "syncing") {
        answered(connection);
      } else {
        setRequested((current) => {
          const left = new Map(current);
          left.delete(id);
          return left;
        });
      }
      if (result.error !== "failed") await load();
    },
    [ports, load],
  );

  /**
   * A sync another request started, such as saving new Credentials, with the Connection as that
   * request answered: it counts as running until the list shows it.
   */
  const started = useCallback(
    (before: Connection) => {
      setRefusal(null);
      setRequested((current) =>
        new Map(current).set(before.id, {
          at: Date.now(),
          before,
          answeredAfterRead: reads.current,
        }),
      );
      load();
    },
    [load],
  );

  return {
    data,
    running,
    syncNow,
    started,
    /** Reads the list again, as after a change the User made. */
    reload: load,
    refusal: refusal?.message ?? null,
  };
}
