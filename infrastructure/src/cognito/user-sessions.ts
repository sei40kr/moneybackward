import {
  AdminListUserSessionsCommand,
  AdminRevokeUserSessionCommand,
  AdminUserGlobalSignOutCommand,
  type CognitoIdentityProviderClient,
  ResourceNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import type { Session, SessionId, UserId } from "@moneybackward/domain";
import type { UserSessions } from "@moneybackward/usecase";

/** Cognito's session tracking (docs/adr/0009). A Cognito user ID is the pool's username. */
export class CognitoUserSessions implements UserSessions {
  constructor(
    private readonly client: CognitoIdentityProviderClient,
    private readonly userPoolId: string,
  ) {}

  async list(user: UserId): Promise<Session[]> {
    const sessions: Session[] = [];
    let nextToken: string | undefined;
    do {
      const page = await this.client.send(
        new AdminListUserSessionsCommand({
          UserPoolId: this.userPoolId,
          Username: user,
          NextToken: nextToken,
        }),
      );
      for (const s of page.Sessions ?? []) {
        // One not used since it started has no LastActiveDate.
        const lastUsedAt = s.LastActiveDate ?? s.CreateDate;
        if (!s.SessionId || !lastUsedAt) continue;
        sessions.push({
          id: s.SessionId as SessionId,
          device: s.DeviceType || undefined,
          country: s.LastLocation?.Country,
          lastUsedAt,
        });
      }
      nextToken = page.NextToken;
    } while (nextToken);
    return sessions;
  }

  async revoke(user: UserId, id: SessionId): Promise<boolean> {
    try {
      await this.client.send(
        new AdminRevokeUserSessionCommand({
          UserPoolId: this.userPoolId,
          Username: user,
          SessionId: id,
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ResourceNotFoundException) return false;
      throw e;
    }
  }

  async signOutEverywhere(user: UserId): Promise<void> {
    await this.client.send(
      new AdminUserGlobalSignOutCommand({
        UserPoolId: this.userPoolId,
        Username: user,
      }),
    );
  }
}
