import { MIN_LENGTH } from "../../passwords";
import { type AuthPort, err, ok } from "../../ports";
import { deviceName } from "./devices";
import type { Seed } from "./seed";
import { load, type MemoryState, update as updateState } from "./state";

const newCode = () => String(Math.floor(100000 + Math.random() * 900000));

/** Signs `email` in on this device, with a Session of its own. */
function signInHere(state: MemoryState, email: string) {
  const id = crypto.randomUUID();
  const installed = window.matchMedia("(display-mode: standalone)").matches;
  state.sessions[email] = [
    ...(state.sessions[email] ?? []),
    {
      id,
      device: deviceName(navigator.userAgent, installed),
      country: "JP",
      lastUsedAt: new Date().toISOString(),
    },
  ];
  state.session = email;
  state.sessionId = id;
  return { email };
}

/** Records the change, and logs out every Session but `keep`, as a global sign-out does. */
function passwordChanged(state: MemoryState, email: string, keep?: string) {
  state.passwordChangedAt[email] = new Date().toISOString();
  state.sessions[email] = (state.sessions[email] ?? []).filter(
    (s) => s.id === keep,
  );
}

/** What the state keeps by a User's email, moved to `to`. */
function moveUser(state: MemoryState, from: string, to: string) {
  for (const byEmail of [
    state.passwords,
    state.connections,
    state.accounts,
    state.sessions,
    state.passwordChangedAt,
  ] as Record<string, unknown>[]) {
    if (from in byEmail) {
      byEmail[to] = byEmail[from];
      delete byEmail[from];
    }
  }
}

export function createMemoryAuth(seed: Seed): AuthPort {
  const update = <T>(step: (state: MemoryState) => T) =>
    updateState(seed, step);

  return {
    async currentSession() {
      const { session } = load(seed);
      return session ? { email: session } : null;
    },
    async signIn(email, password) {
      return update((state) => {
        if (state.passwords[email] !== password) {
          return err("invalid-credentials");
        }
        if (state.temporary.includes(email)) {
          state.awaitingNewPassword = email;
          return ok("new-password-required");
        }
        return ok(signInHere(state, email));
      });
    },
    async setNewPassword(newPassword) {
      return update((state) => {
        const email = state.awaitingNewPassword;
        if (!email) return err("expired");
        if (newPassword.length < MIN_LENGTH) return err("invalid-password");
        state.passwords[email] = newPassword;
        state.temporary = state.temporary.filter((e) => e !== email);
        state.awaitingNewPassword = null;
        passwordChanged(state, email);
        return ok(signInHere(state, email));
      });
    },
    async signOut() {
      update((state) => {
        if (state.session) {
          state.sessions[state.session] = (
            state.sessions[state.session] ?? []
          ).filter((s) => s.id !== state.sessionId);
        }
        state.session = null;
        state.sessionId = null;
      });
    },
    async requestPasswordReset(email) {
      update((state) => {
        if (email in state.passwords) {
          const code = newCode();
          state.resetCodes[email] = code;
          state.outbox.push({ to: email, code });
        }
      });
      return ok(undefined);
    },
    async resetPassword({ email, code, newPassword }) {
      return update((state) => {
        if (!code || state.resetCodes[email] !== code) {
          return err("invalid-code");
        }
        if (newPassword.length < MIN_LENGTH) return err("invalid-password");
        state.passwords[email] = newPassword;
        delete state.resetCodes[email];
        passwordChanged(state, email);
        return ok(signInHere(state, email));
      });
    },
    async changePassword({ currentPassword, newPassword }) {
      return update((state) => {
        const email = state.session;
        if (!email) return err("failed");
        if (state.passwords[email] !== currentPassword) {
          return err("wrong-password");
        }
        if (newPassword.length < MIN_LENGTH) return err("invalid-password");
        state.passwords[email] = newPassword;
        passwordChanged(state, email, state.sessionId ?? undefined);
        return ok({ email });
      });
    },
    async passwordChangedAt() {
      const { session, passwordChangedAt } = load(seed);
      if (!session) return err("failed");
      const at = passwordChangedAt[session];
      return ok(at ? new Date(at) : null);
    },
    async changeEmail(email) {
      return update((state) => {
        if (!state.session) return err("failed");
        if (email in state.passwords) return err("unavailable");
        const code = newCode();
        state.pendingEmail = { to: email, code };
        state.outbox.push({ to: email, code });
        return ok(undefined);
      });
    },
    async confirmEmail(code) {
      return update((state) => {
        const { session, pendingEmail } = state;
        if (!session) return err("failed");
        if (!pendingEmail || pendingEmail.code !== code) {
          return err("invalid-code");
        }
        moveUser(state, session, pendingEmail.to);
        state.session = pendingEmail.to;
        state.pendingEmail = null;
        return ok(undefined);
      });
    },
  };
}
