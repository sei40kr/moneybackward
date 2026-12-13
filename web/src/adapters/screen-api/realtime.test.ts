import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screenApiSubscribe } from "./realtime";

const API = "https://abc.appsync-api.us-east-1.amazonaws.com/graphql";

/** Stands in for AppSync's end of the WebSocket: tests call `receive` for what it sends. */
class FakeSocket {
  static opened: FakeSocket[] = [];
  sent: { type: string; payload?: { extensions: unknown } }[] = [];
  closed = false;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.opened.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  send(message: string) {
    this.sent.push(JSON.parse(message));
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  /** AppSync accepting the connection and then the subscription. */
  accept(connectionTimeoutMs = 300_000) {
    this.receive({ type: "connection_ack", payload: { connectionTimeoutMs } });
    this.receive({ type: "start_ack" });
  }
}

const HOST = "abc.appsync-api.us-east-1.amazonaws.com";

/** The Authorization header a socket sent, from its header- subprotocol. */
const authorizationOf = (socket: FakeSocket) => {
  const header = socket.protocols.find((p) => p.startsWith("header-")) ?? "";
  const encoded = header.slice("header-".length);
  expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
  return JSON.parse(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")));
};

const jwt = (exp: number) =>
  `h.${btoa(JSON.stringify({ exp })).replaceAll("=", "")}.s`;

const latest = () => {
  const socket = FakeSocket.opened.at(-1);
  if (!socket) throw new Error("No socket opened");
  return socket;
};

describe("screenApiSubscribe", () => {
  let tokens: number;
  const idToken = async () => `token-${++tokens}`;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    FakeSocket.opened = [];
    tokens = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("subscribes on the real-time endpoint with the ID token, and passes each event on", async () => {
    const data = vi.fn();
    const state = vi.fn();
    screenApiSubscribe(API, idToken)("subscription { x }", { data, state });
    await vi.advanceTimersByTimeAsync(0);

    const socket = latest();
    // The token never reaches the URL.
    expect(socket.url).toBe(
      "wss://abc.appsync-realtime-api.us-east-1.amazonaws.com/graphql",
    );
    expect(socket.protocols[0]).toBe("graphql-ws");
    const authorization = { host: HOST, Authorization: "token-1" };
    expect(authorizationOf(socket)).toEqual(authorization);
    expect(socket.sent).toEqual([{ type: "connection_init" }]);

    socket.accept();
    expect(socket.sent[1]).toMatchObject({
      type: "start",
      payload: { extensions: { authorization } },
    });
    expect(state).toHaveBeenLastCalledWith("live");

    socket.receive({ type: "data", payload: { data: { x: 1 } } });
    expect(data).toHaveBeenCalledWith({ x: 1 });
  });

  it("reconnects with a fresh token after a drop, waiting longer after each failure", async () => {
    const state = vi.fn();
    screenApiSubscribe(API, idToken)("subscription { x }", {
      data: () => {},
      state,
    });
    await vi.advanceTimersByTimeAsync(0);
    latest().accept();

    // AppSync closes the connection once the token expires.
    latest().close();
    expect(state).toHaveBeenLastCalledWith("down");
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.opened).toHaveLength(2);
    expect(authorizationOf(latest())).toEqual({
      host: HOST,
      Authorization: "token-2",
    });

    // It fails before going live: the next try waits twice as long.
    latest().close();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(FakeSocket.opened).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.opened).toHaveLength(3);

    latest().accept();
    expect(state).toHaveBeenLastCalledWith("live");
  });

  it("drops a connection that stops sending keep-alives", async () => {
    const state = vi.fn();
    screenApiSubscribe(API, idToken)("subscription { x }", {
      data: () => {},
      state,
    });
    await vi.advanceTimersByTimeAsync(0);
    latest().accept(10_000);

    await vi.advanceTimersByTimeAsync(9_000);
    latest().receive({ type: "ka" });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(state).toHaveBeenLastCalledWith("live");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(state).toHaveBeenLastCalledWith("down");
  });

  it("stops for good once unsubscribed", async () => {
    const state = vi.fn();
    const stop = screenApiSubscribe(API, idToken)("subscription { x }", {
      data: () => {},
      state,
    });
    await vi.advanceTimersByTimeAsync(0);
    latest().accept();
    stop();

    expect(latest().closed).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.opened).toHaveLength(1);
    expect(state).not.toHaveBeenCalledWith("down");
  });

  it("makes the connection again with a fresh token a minute before the token expires", async () => {
    vi.setSystemTime(new Date("2026-12-10T07:00:00Z"));
    const issued: string[] = [];
    const state = vi.fn();
    screenApiSubscribe(API, async () => {
      const token = jwt(Math.floor(Date.now() / 1000) + 10 * 60);
      issued.push(token);
      return token;
    })("subscription { x }", { data: () => {}, state });
    await vi.advanceTimersByTimeAsync(0);
    // Keep-alives arrive less often than the token lasts.
    latest().accept(60 * 60_000);

    await vi.advanceTimersByTimeAsync(9 * 60_000 - 1);
    expect(FakeSocket.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(state).toHaveBeenLastCalledWith("down");
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.opened).toHaveLength(2);
    expect(issued).toHaveLength(2);
    latest().accept();
    expect(state).toHaveBeenLastCalledWith("live");
  });

  it("backs off when a refresh gives back the same token, and waits at least 30 seconds to refresh", async () => {
    vi.setSystemTime(new Date("2026-12-10T07:00:00Z"));
    // A token this device's clock already counts within a minute of expiry.
    const token = jwt(Math.floor(Date.now() / 1000) + 30);
    const state = vi.fn();
    screenApiSubscribe(API, async () => token)("subscription { x }", {
      data: () => {},
      state,
    });
    await vi.advanceTimersByTimeAsync(0);
    latest().accept(60 * 60_000);

    await vi.advanceTimersByTimeAsync(30_000 - 1);
    expect(FakeSocket.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(state).toHaveBeenLastCalledWith("down");
    // A second after the fresh token turned out to be the same one, not at once.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.opened).toHaveLength(2);
  });

  it("gives up a connection AppSync does not acknowledge, and ignores a message it cannot read", async () => {
    const state = vi.fn();
    screenApiSubscribe(API, idToken)("subscription { x }", {
      data: () => {},
      state,
    });
    await vi.advanceTimersByTimeAsync(0);
    latest().onmessage?.({ data: "not json" });
    expect(latest().closed).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(latest().closed).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.opened).toHaveLength(2);
  });
});
