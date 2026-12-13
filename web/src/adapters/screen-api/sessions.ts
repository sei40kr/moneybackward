import type { Session } from "../../generated/graphql";
import { err, type OpenSession, type SessionsPort } from "../../ports";
import type { Call } from "./call";

const FIELDS = "id device country lastUsedAt current";

const fromApi = (sessions: Session[]): OpenSession[] =>
  sessions.map(({ id, device, country, lastUsedAt, current }) => ({
    id,
    device: device ?? null,
    country: country ?? null,
    lastUsedAt: new Date(lastUsedAt),
    current,
  }));

export function createScreenApiSessions(call: Call): SessionsPort {
  const run = async (query: string, variables?: object) => {
    const result = await call(
      query,
      variables,
      (data: Record<string, Session[]>) =>
        fromApi(Object.values(data)[0] ?? []),
    );
    return result.ok ? result : err("failed" as const);
  };
  return {
    list: () => run(`query { sessions { ${FIELDS} } }`),
    logOut: (id) =>
      run(`mutation ($id: ID!) { logOutSession(id: $id) { ${FIELDS} } }`, {
        id,
      }),
    logOutOthers: () => run(`mutation { logOutOtherSessions { ${FIELDS} } }`),
  };
}
