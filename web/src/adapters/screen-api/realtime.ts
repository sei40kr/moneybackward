/** Runs a subscription until the returned function is called. */
export type Subscribe = <T>(
  query: string,
  handlers: {
    /** Each event's data. */
    data: (data: T) => void;
    /** "live" once the subscription runs, again after each reconnection; "down" when it drops. */
    state: (state: "live" | "down") => void;
  },
) => () => void;

const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 30_000;
/** How long before the ID token expires the connection is made again with a fresh one. */
const REFRESH_BEFORE_EXPIRY_MS = 60_000;
/** The soonest a connection is made again for a fresh token, whatever the clocks say. */
const REFRESH_FLOOR_MS = 30_000;
/** How long AppSync has to acknowledge a connection before it is given up. */
const ACK_TIMEOUT_MS = 15_000;

const base64url = (text: string) =>
  btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** When a JWT expires, in ms; undefined when it does not say. */
function expiresAt(jwt: string): number | undefined {
  try {
    const payload = jwt.split(".")[1] ?? "";
    const { exp } = JSON.parse(
      atob(payload.replaceAll("-", "+").replaceAll("_", "/")),
    );
    return typeof exp === "number" ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Subscriptions over AppSync's real-time WebSocket protocol, signed in with the User's Cognito ID
 * token. The token goes in a Sec-WebSocket-Protocol header, never in the URL. A dropped connection
 * is made again with a fresh token, after a delay that doubles with each failure; so is one whose
 * token is about to expire, at once if a later token comes, otherwise after that delay.
 */
export function screenApiSubscribe(
  url: string,
  idToken: () => Promise<string>,
): Subscribe {
  const { host } = new URL(url);
  const realtime = url
    .replace("https://", "wss://")
    .replace("appsync-api", "appsync-realtime-api");

  return (query, { data, state }) => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    /** The expiry of the token a refresh replaces, until the next one is fetched. */
    let refreshing: number | undefined;

    const reconnect = (delay: number) => {
      if (stopped) return;
      retry = setTimeout(connect, delay);
    };
    const backOff = () =>
      reconnect(Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** failures++));

    async function connect() {
      let token: string;
      try {
        token = await idToken();
      } catch {
        return backOff();
      }
      if (stopped) return;
      const expiry = expiresAt(token);
      if (refreshing !== undefined) {
        const stale = expiry === undefined || expiry <= refreshing;
        refreshing = undefined;
        // The refresh failed, or the clocks disagree: no faster than a failure.
        if (stale) return backOff();
      }
      const authorization = { host, Authorization: token };
      const s = new WebSocket(realtime, [
        "graphql-ws",
        `header-${base64url(JSON.stringify(authorization))}`,
      ]);
      socket = s;
      let silence: ReturnType<typeof setTimeout> | undefined;
      let refresh: ReturnType<typeof setTimeout> | undefined;
      const unacknowledged = setTimeout(() => s.close(), ACK_TIMEOUT_MS);
      // AppSync sends "ka" within connectionTimeoutMs; past that, the connection is dead.
      let timeoutMs = 300_000;
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(() => s.close(), timeoutMs);
      };
      s.onopen = () => s.send(JSON.stringify({ type: "connection_init" }));
      s.onmessage = ({ data: raw }) => {
        let message: {
          type?: string;
          payload?: { connectionTimeoutMs?: number; data?: unknown };
        };
        try {
          message = JSON.parse(String(raw));
        } catch {
          return;
        }
        switch (message.type) {
          case "connection_ack":
            clearTimeout(unacknowledged);
            timeoutMs = message.payload?.connectionTimeoutMs ?? timeoutMs;
            heard();
            s.send(
              JSON.stringify({
                id: crypto.randomUUID(),
                type: "start",
                payload: {
                  data: JSON.stringify({ query, variables: {} }),
                  extensions: { authorization },
                },
              }),
            );
            break;
          case "ka":
            heard();
            break;
          case "start_ack":
            failures = 0;
            if (expiry !== undefined) {
              refresh = setTimeout(
                () => {
                  refreshing = expiry;
                  s.close();
                },
                Math.max(
                  REFRESH_FLOOR_MS,
                  expiry - REFRESH_BEFORE_EXPIRY_MS - Date.now(),
                ),
              );
            }
            state("live");
            break;
          case "data":
            data(message.payload?.data as never);
            break;
          case "error":
          case "connection_error":
          case "complete":
            s.close();
            break;
        }
      };
      s.onclose = () => {
        clearTimeout(unacknowledged);
        clearTimeout(silence);
        clearTimeout(refresh);
        if (socket !== s) return;
        socket = null;
        state("down");
        if (refreshing !== undefined) reconnect(0);
        else backOff();
      };
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      const s = socket;
      socket = null;
      s?.close();
    };
  };
}
