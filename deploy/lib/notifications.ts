import { resolve } from "node:path";
import { CustomResource, Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { IUserPool } from "aws-cdk-lib/aws-cognito";
import type { IFunction } from "aws-cdk-lib/aws-lambda";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { EmailIdentity, Identity } from "aws-cdk-lib/aws-ses";
import { Provider } from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

const root = resolve(import.meta.dirname, "../..");

/**
 * What the functions that notify the User send with (docs/adr/0016): the VAPID key pair for Web
 * Push, made once, and the address SES sends email from.
 */
export class Notifications extends Construct {
  readonly vapidSecret: Secret;
  /** The VAPID public key browsers subscribe with, base64url. */
  readonly publicKey: string;

  constructor(
    scope: Construct,
    id: string,
    private readonly props: {
      prod: boolean;
      /** The address email is sent from; CDK context `notificationSender`. */
      senderAddress: string;
      userPool: IUserPool;
      appUrl: string;
    },
  ) {
    super(scope, id);

    // Replacing the key pair would silence every device subscribed with the old one.
    this.vapidSecret = new Secret(this, "VapidKeys", {
      description: "The VAPID key pair Web Push notifications are signed with",
      removalPolicy: props.prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    const maker = new NodejsFunction(this, "VapidKeysMaker", {
      entry: `${root}/deploy/lib/vapid-keys-handler.ts`,
      handler: "onEvent",
      projectRoot: root,
      depsLockFilePath: `${root}/bun.lock`,
      runtime: Runtime.NODEJS_24_X,
      timeout: Duration.seconds(30),
    });
    this.vapidSecret.grantRead(maker);
    this.vapidSecret.grantWrite(maker);
    const keys = new CustomResource(this, "VapidKeyPair", {
      serviceToken: new Provider(this, "VapidKeysProvider", {
        onEventHandler: maker,
      }).serviceToken,
      properties: { SecretId: this.vapidSecret.secretArn },
    });
    this.publicKey = keys.getAttString("publicKey");

    new EmailIdentity(this, "Sender", {
      identity: Identity.email(props.senderAddress),
    });
  }

  /** Lets `fn` notify the User: read the key pair, look up their address and send email. */
  grantNotify(
    fn: IFunction & { addEnvironment(key: string, value: string): unknown },
  ) {
    this.vapidSecret.grantRead(fn);
    // In the SES sandbox, IAM checks the recipient's identity too, not only the sender's.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ["ses:SendEmail"],
        resources: [
          Stack.of(this).formatArn({
            service: "ses",
            resource: "identity",
            resourceName: "*",
          }),
        ],
        // From the sender alone, and through the SES v2 API the EmailNotifier calls.
        conditions: {
          StringEquals: {
            "ses:FromAddress": this.props.senderAddress,
            "ses:ApiVersion": "2",
          },
        },
      }),
    );
    this.props.userPool.grant(fn, "cognito-idp:AdminGetUser");
    fn.addEnvironment("VAPID_SECRET_ARN", this.vapidSecret.secretArn);
    fn.addEnvironment("USER_POOL_ID", this.props.userPool.userPoolId);
    fn.addEnvironment("NOTIFICATION_SENDER", this.props.senderAddress);
    fn.addEnvironment("APP_URL", this.props.appUrl);
  }
}
