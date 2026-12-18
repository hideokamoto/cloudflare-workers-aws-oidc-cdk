import type { RemovalPolicy } from 'aws-cdk-lib';
import { Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import type { CloudflareAccountId } from './validation';
import { parseCloudflareAccountId } from './validation';

export const AWS_STS_AUDIENCE = 'sts.amazonaws.com';

export interface CloudflareOidcProviderReference {
  readonly cloudflareAccountId: CloudflareAccountId;
  readonly provider: iam.IOidcProvider;
}

export interface CloudflareOidcProviderProps {
  /** Cloudflare account ID that owns the Workers federated OIDC issuer. */
  readonly cloudflareAccountId: string;
  /** Removal policy for the AWS::IAM::OIDCProvider resource. */
  readonly removalPolicy?: RemovalPolicy;
}

export function cloudflareOidcIssuer(cloudflareAccountId: string): string {
  const accountId = parseCloudflareAccountId(cloudflareAccountId);
  return `https://oidc.cloudflare.com/accounts/${accountId}/federated`;
}

export function cloudflareOidcConditionPrefix(issuer: string): string {
  return issuer.replace(/^https:\/\//, '').replace(/\/+$/, '');
}

/**
 * Native CloudFormation-backed IAM OIDC provider for Cloudflare Workers federated credentials.
 */
export class CloudflareOidcProvider extends Construct implements CloudflareOidcProviderReference {
  readonly cloudflareAccountId: CloudflareAccountId;
  readonly issuer: string;
  readonly provider: iam.IOidcProvider;

  constructor(scope: Construct, id: string, props: CloudflareOidcProviderProps) {
    super(scope, id);

    this.cloudflareAccountId = parseCloudflareAccountId(props.cloudflareAccountId);
    this.issuer = cloudflareOidcIssuer(this.cloudflareAccountId);
    this.provider = new iam.OidcProviderNative(this, 'Native', {
      url: this.issuer,
      clientIds: [AWS_STS_AUDIENCE],
      ...(props.removalPolicy === undefined ? {} : { removalPolicy: props.removalPolicy }),
    });
  }

  get oidcProviderArn(): string {
    return this.provider.oidcProviderArn;
  }

  /**
   * Gets or creates the shared provider for a Cloudflare account in the current stack.
   */
  static forAccount(scope: Construct, cloudflareAccountId: string): CloudflareOidcProvider {
    const accountId = parseCloudflareAccountId(cloudflareAccountId);
    const stack = Stack.of(scope);
    const id = `CloudflareOidcProvider${accountId}`;
    const existing = stack.node.tryFindChild(id);

    if (existing === undefined) {
      return new CloudflareOidcProvider(stack, id, { cloudflareAccountId: accountId });
    }
    if (existing instanceof CloudflareOidcProvider) {
      return existing;
    }
    throw new Error(
      `Construct ID ${id} already exists in stack and is not a CloudflareOidcProvider.`,
    );
  }
}

export interface ImportCloudflareOidcProviderProps {
  /** ARN of an existing IAM OIDC provider for the Cloudflare Workers federated issuer. */
  readonly oidcProviderArn: string;
}

/**
 * Imports an existing Cloudflare Workers OIDC provider.
 *
 * This is useful when the provider is owned by a shared IAM stack and Worker roles
 * are deployed from separate stacks into the same AWS account.
 */
export function importCloudflareOidcProvider(
  scope: Construct,
  id: string,
  props: ImportCloudflareOidcProviderProps,
): CloudflareOidcProviderReference {
  const match =
    /^arn:[^:]+:iam::\d{12}:oidc-provider\/oidc\.cloudflare\.com\/accounts\/([0-9a-f]{32})\/federated$/.exec(
      props.oidcProviderArn,
    );
  const cloudflareAccountId = match?.[1];
  if (cloudflareAccountId === undefined) {
    throw new Error('oidcProviderArn must be a Cloudflare Workers federated OIDC provider ARN.');
  }

  return {
    cloudflareAccountId: parseCloudflareAccountId(cloudflareAccountId),
    provider: iam.OidcProviderNative.fromOidcProviderArn(scope, id, props.oidcProviderArn),
  };
}
