import { S3Client } from "@aws-sdk/client-s3";
import type {
  Challenge,
  ChallengeId,
  ConnectionId,
  UserId,
} from "@moneybackward/domain";
import { expect, it } from "vitest";
import { S3ChallengeImages } from "./challenge-images";

const owner = { userId: "u1" as UserId, connectionId: "c1" as ConnectionId };
const challenge = (imageGeneration: number): Challenge => ({
  id: "ch1" as ChallengeId,
  kind: "approval",
  qrCode: true,
  hint: undefined,
  imageGeneration,
  expiresAt: new Date("2026-12-12T00:10:00Z"),
});
const images = new S3ChallengeImages(
  new S3Client({
    region: "ap-northeast-1",
    credentials: { accessKeyId: "AKID", secretAccessKey: "secret" },
  }),
  "challenge-images",
);

it("signs a URL of the Connection's Challenge image that lasts five minutes", async () => {
  const url = new URL(await images.url(owner, challenge(0)));
  // The host the site's Content-Security-Policy allows images from.
  expect(url.origin).toBe(
    "https://challenge-images.s3.ap-northeast-1.amazonaws.com",
  );
  expect(url.pathname).toBe("/u1/c1/ch1/0");
  expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
  expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
});

it("signs each generation of a Challenge's image at its own key, even in the same second", async () => {
  const [before, after] = await Promise.all(
    [0, 1].map(async (n) => new URL(await images.url(owner, challenge(n)))),
  );
  expect(before?.pathname).toBe("/u1/c1/ch1/0");
  expect(after?.pathname).toBe("/u1/c1/ch1/1");
  expect(after?.href).not.toBe(before?.href);
});
