import {
  err,
  ok,
  type OpenSession,
  type Result,
  type SessionsPort,
} from "../../ports";
import type { Seed } from "./seed";
import { type MemoryState, update } from "./state";

function listed(state: MemoryState): OpenSession[] {
  return (state.session ? (state.sessions[state.session] ?? []) : [])
    .map((s) => ({
      id: s.id,
      device: s.device,
      country: s.country ?? null,
      lastUsedAt: new Date(s.lastUsedAt),
      current: s.id === state.sessionId,
    }))
    .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime());
}

/** Logs out the signed-in User's Sessions that `out` picks. */
function logOut(
  state: MemoryState,
  out: (s: { id: string }) => boolean,
): OpenSession[] {
  if (state.session) {
    state.sessions[state.session] = (
      state.sessions[state.session] ?? []
    ).filter((s) => !out(s));
  }
  return listed(state);
}

export function createMemorySessions(seed: Seed): SessionsPort {
  const run = async (
    step: (state: MemoryState) => OpenSession[],
  ): Promise<Result<OpenSession[], "failed">> =>
    update(seed, (state) => (state.session ? ok(step(state)) : err("failed")));
  return {
    list: () => run(listed),
    logOut: (id) => run((state) => logOut(state, (s) => s.id === id)),
    logOutOthers: () =>
      run((state) => logOut(state, (s) => s.id !== state.sessionId)),
  };
}
