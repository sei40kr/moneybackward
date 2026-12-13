import { randomUUID } from "node:crypto";

/**
 * Subscribes to the Screen API as the web app does, over AppSync's real-time WebSocket protocol
 * with a user pool ID token. Resolves once AppSync acknowledges the subscription.
 */
export async function subscribe(
  apiUrl: string,
  idToken: string,
  query: string,
): Promise<{ received: Record<string, unknown>[]; close: () => void }> {
  const { host } = new URL(apiUrl);
  const authorization = { host, Authorization: idToken };
  // In a subprotocol, as the web app sends it, so the token is never in the URL.
  const header = Buffer.from(JSON.stringify(authorization)).toString(
    "base64url",
  );
  const url = apiUrl
    .replace("https://", "wss://")
    .replace("appsync-api", "appsync-realtime-api");
  const socket = new WebSocket(url, ["graphql-ws", `header-${header}`]);
  const id = randomUUID();
  const received: Record<string, unknown>[] = [];
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: "connection_init" }));
    };
    socket.onerror = () => reject(new Error("The WebSocket failed"));
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data));
      switch (message.type) {
        case "connection_ack":
          socket.send(
            JSON.stringify({
              id,
              type: "start",
              payload: {
                data: JSON.stringify({ query }),
                extensions: { authorization },
              },
            }),
          );
          break;
        case "start_ack":
          resolve();
          break;
        case "data":
          received.push(message.payload.data);
          break;
        case "error":
        case "connection_error":
          reject(new Error(JSON.stringify(message)));
          break;
      }
    };
  });
  return { received, close: () => socket.close() };
}
