// The service worker, built to public/sw.js before `next dev` and `next build` (package.json).
// It shows each Web Push the sync sends, and opens its page when the User taps it (docs/adr/0016).

// A module, so this `self` shadows the worker's global one with the service worker's own type.
export {};
declare const self: ServiceWorkerGlobalScope;

/** What the sync sends: infrastructure/src/notifications/message.ts. */
type Message = { title: string; body: string; path: string };

/** Shown for a push this worker cannot read: the browser expects each push to show something. */
const UNREADABLE: Message = {
  title: "MoneyBackward",
  body: "お知らせがあります。アプリを開いて確認してください。",
  path: "/connections/",
};

const messageOf = (data: PushMessageData | null): Message => {
  try {
    const message = data?.json() as Partial<Message> | undefined;
    return typeof message?.title === "string" &&
      typeof message.body === "string" &&
      typeof message.path === "string"
      ? (message as Message)
      : UNREADABLE;
  } catch {
    return UNREADABLE;
  }
};

self.addEventListener("push", (event) => {
  const message = messageOf(event.data);
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      data: { path: message.path },
      lang: "ja",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { path } = event.notification.data as Pick<Message, "path">;
  const { origin } = self.location;
  const target = new URL(path, origin);
  // Only pages of this app, whatever a push says.
  const url = target.origin === origin ? target.href : `${origin}/`;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const open = windows.find((client) => client.url === url);
      if (open) await open.focus();
      else await self.clients.openWindow(url);
    })(),
  );
});

// The push service renewed or dropped the subscription. Subscribe again with the same key; with no
// Screen API token here, the server learns of the new one when a page next reads this device.
self.addEventListener("pushsubscriptionchange", (event) => {
  const applicationServerKey =
    event.oldSubscription?.options.applicationServerKey;
  if (event.newSubscription || !applicationServerKey) return;
  event.waitUntil(
    self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    }),
  );
});
