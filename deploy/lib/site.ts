import { resolve } from "node:path";
import { Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import {
  Certificate,
  CertificateValidation,
} from "aws-cdk-lib/aws-certificatemanager";
import {
  CachePolicy,
  Distribution,
  Function as EdgeFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import {
  AaaaRecord,
  ARecord,
  HostedZone,
  RecordTarget,
} from "aws-cdk-lib/aws-route53";
import { CloudFrontTarget } from "aws-cdk-lib/aws-route53-targets";
import { BlockPublicAccess, Bucket, type IBucket } from "aws-cdk-lib/aws-s3";
import { BucketDeployment, Source } from "aws-cdk-lib/aws-s3-deployment";
import { Construct } from "constructs";

// Shared with web's e2e tests, which serve their export through it too.
const VIEWER_REQUEST = resolve(
  import.meta.dirname,
  "../../web/viewer-request.js",
);

/** A name of the site's own, in a Route 53 hosted zone of the same account. */
export type SiteDomain = {
  name: string;
  hostedZoneId: string;
  zoneName: string;
};

/** The web app's static export behind CloudFront, reachable only through it. */
export class Site extends Construct {
  readonly bucket: Bucket;
  readonly distribution: Distribution;
  private readonly domain: SiteDomain | undefined;

  constructor(
    scope: Construct,
    id: string,
    props: { prod: boolean; challengeImages: IBucket; domain?: SiteDomain },
  ) {
    super(scope, id);
    this.domain = props.domain;
    const zone =
      props.domain &&
      HostedZone.fromHostedZoneAttributes(this, "Zone", props.domain);
    // CloudFront takes a certificate from us-east-1 only, the stack's region.
    const certificate =
      props.domain &&
      zone &&
      new Certificate(this, "Certificate", {
        domainName: props.domain.name,
        validation: CertificateValidation.fromDns(zone),
      });

    this.bucket = new Bucket(this, "Bucket", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: props.prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      autoDeleteObjects: !props.prod,
    });

    const { region } = Stack.of(this);
    const cognito = `https://cognito-idp.${region}.amazonaws.com`;
    const screenApi = `https://*.appsync-api.${region}.amazonaws.com`;
    // The Screen API's subscriptions, over WebSocket.
    const screenApiRealtime = `wss://*.appsync-realtime-api.${region}.amazonaws.com`;
    // The one bucket CAPTCHA images are signed for, by the host the S3 client signs them with.
    const challengeImages = `https://${props.challengeImages.bucketRegionalDomainName}`;
    const securityHeaders = new ResponseHeadersPolicy(this, "SecurityHeaders", {
      securityHeadersBehavior: {
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
        frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        contentTypeOptions: { override: true },
        referrerPolicy: {
          referrerPolicy: HeadersReferrerPolicy.NO_REFERRER,
          override: true,
        },
        contentSecurityPolicy: {
          // 'unsafe-inline': Next's static export inlines the scripts that boot each page, and
          // Chakra (emotion) injects its styles at runtime. No other origin may run anything.
          contentSecurityPolicy: [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline'",
            "style-src 'self' 'unsafe-inline'",
            `connect-src 'self' ${cognito} ${screenApi} ${screenApiRealtime}`,
            `img-src 'self' ${challengeImages}`,
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join("; "),
          override: true,
        },
      },
    });

    const origin = S3BucketOrigin.withOriginAccessControl(this.bucket);
    this.distribution = new Distribution(this, "Distribution", {
      ...(props.domain && { domainNames: [props.domain.name], certificate }),
      defaultRootObject: "index.html",
      // The service worker uncached, so a browser's update check sees a new one at once. Its
      // scope is the whole site, which the CSP's default 'self' already lets it register for.
      additionalBehaviors: {
        "/sw.js": {
          origin,
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          responseHeadersPolicy: securityHeaders,
          cachePolicy: CachePolicy.CACHING_DISABLED,
        },
      },
      defaultBehavior: {
        origin,
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [
          {
            eventType: FunctionEventType.VIEWER_REQUEST,
            function: new EdgeFunction(this, "RewriteToIndex", {
              runtime: FunctionRuntime.JS_2_0,
              code: FunctionCode.fromFile({ filePath: VIEWER_REQUEST }),
            }),
          },
        ],
      },
      errorResponses: [403, 404].map((httpStatus) => ({
        httpStatus,
        responseHttpStatus: 404,
        responsePagePath: "/404.html",
      })),
    });
    if (props.domain && zone) {
      const target = RecordTarget.fromAlias(
        new CloudFrontTarget(this.distribution),
      );
      const recordName = props.domain.name;
      new ARecord(this, "Alias", { zone, recordName, target });
      new AaaaRecord(this, "AliasV6", { zone, recordName, target });
    }
  }

  get url(): string {
    return `https://${this.domain?.name ?? this.distribution.distributionDomainName}`;
  }

  /** Uploads the export, and the runtime config the app reads at startup. */
  publish(exportDir: string, config: Record<string, string>) {
    new BucketDeployment(this, "Deployment", {
      destinationBucket: this.bucket,
      sources: [
        Source.asset(exportDir),
        Source.jsonData("config.json", config),
      ],
      distribution: this.distribution,
      distributionPaths: ["/*"],
    });
  }
}
