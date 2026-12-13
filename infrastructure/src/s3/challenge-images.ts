import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  paginateListObjectsV2,
  type S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Challenge } from "@moneybackward/domain";
import type {
  ChallengeImage,
  ChallengeImages,
  CredentialsOwner,
} from "@moneybackward/usecase";

/** How long the User's browser may load a Challenge's image from its URL. */
const URL_LIFETIME_S = 5 * 60;

/** Challenges' images in the stage's private bucket, which expires each within a day. */
export class S3ChallengeImages implements ChallengeImages {
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
  ) {}

  async put(
    owner: CredentialsOwner,
    challenge: Challenge,
    image: ChallengeImage,
  ) {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: imageKey(owner, challenge),
        Body: image.bytes,
        ContentType: image.contentType,
      }),
    );
  }

  url(owner: CredentialsOwner, challenge: Challenge) {
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: imageKey(owner, challenge),
      }),
      { expiresIn: URL_LIFETIME_S },
    );
  }

  async remove(owner: CredentialsOwner) {
    const pages = paginateListObjectsV2(
      { client: this.s3 },
      { Bucket: this.bucket, Prefix: `${owner.userId}/${owner.connectionId}/` },
    );
    for await (const { Contents = [] } of pages) {
      if (Contents.length === 0) continue;
      const { Errors = [] } = await this.s3.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: {
            Objects: Contents.map(({ Key }) => ({ Key })),
            Quiet: true,
          },
        }),
      );
      if (Errors.length > 0) throw new Error("S3 kept some images");
    }
  }
}

// A new generation is a new key, so no URL signed before a replacement loads the image after it.
const imageKey = (owner: CredentialsOwner, challenge: Challenge) =>
  `${owner.userId}/${owner.connectionId}/${challenge.id}/${challenge.imageGeneration}`;
