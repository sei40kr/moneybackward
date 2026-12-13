import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { expect, it } from "vitest";
import { Site, type SiteDomain } from "./site";

const synthesized = (domain?: SiteDomain) => {
  const stack = new Stack(new App(), "Test", { env: { region: "us-east-1" } });
  const site = new Site(stack, "Site", {
    prod: false,
    challengeImages: new Bucket(stack, "Images"),
    domain,
  });
  return { template: Template.fromStack(stack), url: site.url };
};

const domain = {
  name: "moneybackward-dev.example.com",
  hostedZoneId: "Z0000000000000000000",
  zoneName: "example.com",
};

it("serves the site at its own name, with a certificate validated in its zone", () => {
  const { template, url } = synthesized(domain);
  expect(url).toBe("https://moneybackward-dev.example.com");
  template.hasResourceProperties("AWS::CertificateManager::Certificate", {
    DomainName: domain.name,
    ValidationMethod: "DNS",
    DomainValidationOptions: [
      { DomainName: domain.name, HostedZoneId: domain.hostedZoneId },
    ],
  });
  template.hasResourceProperties("AWS::CloudFront::Distribution", {
    DistributionConfig: Match.objectLike({
      Aliases: [domain.name],
      ViewerCertificate: Match.objectLike({ SslSupportMethod: "sni-only" }),
    }),
  });
  for (const Type of ["A", "AAAA"]) {
    template.hasResourceProperties("AWS::Route53::RecordSet", {
      Name: `${domain.name}.`,
      Type,
      HostedZoneId: domain.hostedZoneId,
    });
  }
});

it("serves the site at CloudFront's own name when it has none", () => {
  const { template } = synthesized();
  template.resourceCountIs("AWS::CertificateManager::Certificate", 0);
  template.resourceCountIs("AWS::Route53::RecordSet", 0);
});
