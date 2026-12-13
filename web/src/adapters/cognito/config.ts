export type CognitoConfig = {
  readonly region: string;
  readonly userPoolId: string;
  readonly clientId: string;
  /** The Screen API's GraphQL endpoint. */
  readonly screenApiUrl: string;
};

/** deploy/ writes this file into the bucket next to the static export. */
export async function loadConfig(): Promise<CognitoConfig> {
  const response = await fetch("/config.json");
  if (!response.ok) throw new Error(`/config.json: ${response.status}`);
  return (await response.json()) as CognitoConfig;
}
