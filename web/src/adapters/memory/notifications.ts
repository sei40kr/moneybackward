import {
  err,
  type NotificationsPort,
  ok,
  type Result,
  type ThisDevice,
} from "../../ports";
import type { Seed } from "./seed";
import { type MemoryState, update } from "./state";

const deviceOf = ({ push }: MemoryState): ThisDevice => {
  if (push.permission === "unsupported") return "unsupported";
  if (push.permission === "denied") return "blocked";
  return push.permission === "granted" && push.subscribed ? "on" : "off";
};

/** Fakes the browser's permission prompt as a User who allows it. */
function setDevice(
  state: MemoryState,
  on: boolean,
): Result<ThisDevice, "blocked" | "failed"> {
  const { push } = state;
  push.subscribed = false;
  if (!on) return ok(deviceOf(state));
  if (push.permission === "unsupported") return err("failed");
  if (push.permission === "default") {
    push.asked++;
    push.permission = "granted";
  }
  if (push.permission === "denied") return err("blocked");
  push.subscribed = true;
  return ok(deviceOf(state));
}

export function createMemoryNotifications(seed: Seed): NotificationsPort {
  const signedIn = <T, E>(
    step: (state: MemoryState, user: string) => Result<T, E>,
  ): Promise<Result<T, E | "failed">> =>
    Promise.resolve(
      update(seed, (state) =>
        state.session ? step(state, state.session) : err("failed" as const),
      ),
    );
  return {
    email: () => signedIn((state, user) => ok(!state.emailOff.includes(user))),
    setEmail: (on) =>
      signedIn((state, user) => {
        state.emailOff = state.emailOff.filter((u) => u !== user);
        if (!on) state.emailOff.push(user);
        return ok(on);
      }),
    thisDevice: async () => {
      const found = await signedIn((state) => ok(deviceOf(state)));
      return found.ok ? found.value : "off";
    },
    setThisDevice: (on) => signedIn((state) => setDevice(state, on)),
    dropThisDevice: async () =>
      update(seed, (state) => {
        state.push.subscribed = false;
      }),
  };
}
