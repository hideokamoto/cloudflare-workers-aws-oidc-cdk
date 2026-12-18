import type { Duration } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import type { CloudflareOidcProviderReference } from './cloudflare-oidc-provider';
import {
  AWS_STS_AUDIENCE,
  CloudflareOidcProvider,
  cloudflareOidcConditionPrefix,
  cloudflareOidcIssuer,
} from './cloudflare-oidc-provider';
import type { CloudflareAccountId, CloudflareWorkerId } from './validation';
import { parseCloudflareAccountId, parseCloudflareWorkerId } from './validation';

export interface CloudflareWorkerTrustConditions {
  readonly [operator: string]: Record<string, string>;
  readonly StringEquals: Record<string, string>;
  readonly Bool: Record<string, string>;
}

export interface CloudflareWorkerRoleProps {
  /** Cloudflare account ID that owns the Worker. */
  readonly cloudflareAccountId: string;
  /** Immutable 32-character Worker script ID, not the Worker name. */
  readonly workerId: string;
  /**
   * Shared or imported Cloudflare OIDC provider.
   *
   * When omitted, one provider is created per Cloudflare account in this stack.
   */
  readonly provider?: CloudflareOidcProviderReference;
  readonly roleName?: string;
  readonly description?: string;
  readonly path?: string;
  readonly maxSessionDuration?: Duration;
  readonly permissionsBoundary?: iam.IManagedPolicy;
  readonly managedPolicies?: iam.IManagedPolicy[];
  readonly inlinePolicies?: Record<string, iam.PolicyDocument>;
}

export function cloudflareWorkerSubject(workerId: string): string {
  return `worker:${parseCloudflareWorkerId(workerId)}`;
}

export function buildCloudflareWorkerTrustConditions(input: {
  readonly cloudflareAccountId: string;
  readonly workerId: string;
}): CloudflareWorkerTrustConditions {
  const accountId: CloudflareAccountId = parseCloudflareAccountId(input.cloudflareAccountId);
  const workerId: CloudflareWorkerId = parseCloudflareWorkerId(input.workerId);
  const conditionPrefix = cloudflareOidcConditionPrefix(cloudflareOidcIssuer(accountId));

  return {
    StringEquals: {
      [`${conditionPrefix}:aud`]: AWS_STS_AUDIENCE,
      [`${conditionPrefix}:sub`]: `worker:${workerId}`,
    },
    Bool: {
      'sts:RoleAuthorizedByIdp': 'true',
    },
  };
}

/**
 * IAM role trusted by exactly one deployed Cloudflare Worker through OIDC federation.
 *
 * The construct creates no permissions by default. Grant the least privileges needed
 * with CDK grant methods or explicit policies, for example `topic.grantPublish(workerRole)`.
 */
export class CloudflareWorkerRole extends Construct implements iam.IGrantable {
  readonly role: iam.Role;
  readonly cloudflareAccountId: CloudflareAccountId;
  readonly workerId: CloudflareWorkerId;

  constructor(scope: Construct, id: string, props: CloudflareWorkerRoleProps) {
    super(scope, id);

    this.cloudflareAccountId = parseCloudflareAccountId(props.cloudflareAccountId);
    this.workerId = parseCloudflareWorkerId(props.workerId);

    const provider =
      props.provider ?? CloudflareOidcProvider.forAccount(this, this.cloudflareAccountId);
    if (provider.cloudflareAccountId !== this.cloudflareAccountId) {
      throw new Error('provider belongs to a different Cloudflare account.');
    }

    const assumedBy = new iam.FederatedPrincipal(
      provider.provider.oidcProviderArn,
      buildCloudflareWorkerTrustConditions({
        cloudflareAccountId: this.cloudflareAccountId,
        workerId: this.workerId,
      }),
      'sts:AssumeRoleWithWebIdentity',
    );

    this.role = new iam.Role(this, 'Role', {
      assumedBy,
      ...(props.roleName === undefined ? {} : { roleName: props.roleName }),
      ...(props.description === undefined ? {} : { description: props.description }),
      ...(props.path === undefined ? {} : { path: props.path }),
      ...(props.maxSessionDuration === undefined
        ? {}
        : { maxSessionDuration: props.maxSessionDuration }),
      ...(props.permissionsBoundary === undefined
        ? {}
        : { permissionsBoundary: props.permissionsBoundary }),
      ...(props.managedPolicies === undefined ? {} : { managedPolicies: props.managedPolicies }),
      ...(props.inlinePolicies === undefined ? {} : { inlinePolicies: props.inlinePolicies }),
    });
  }

  get grantPrincipal(): iam.IPrincipal {
    return this.role;
  }
}
