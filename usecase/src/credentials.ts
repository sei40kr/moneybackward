import type { ConnectionId, Credentials, UserId } from "@moneybackward/domain";

/** The Connection the Credentials sign in for; sealing binds them to it. */
export type CredentialsOwner = { userId: UserId; connectionId: ConnectionId };

/** Credentials encrypted under a data key, which is itself encrypted so only the sync can open it. */
export type SealedCredentials = {
  ciphertext: Uint8Array;
  iv: Uint8Array;
  tag: Uint8Array;
  encryptedDataKey: Uint8Array;
};

export interface CredentialsSealer {
  seal(
    credentials: Credentials,
    owner: CredentialsOwner,
  ): Promise<SealedCredentials>;
}
