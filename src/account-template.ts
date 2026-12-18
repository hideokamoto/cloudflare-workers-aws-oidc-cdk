import {
  AWS_STS_AUDIENCE,
  cloudflareOidcConditionPrefix,
  cloudflareOidcIssuer,
} from './cloudflare-oidc-provider';
import { parseCloudflareAccountId, parseCloudflareWorkerId } from './validation';

export const CLOUDFLARE_OIDC_PROVIDER_LOGICAL_ID = 'CloudflareOidcProvider';

export type CloudFormationTemplateValue =
  | string
  | number
  | boolean
  | null
  | readonly CloudFormationTemplateValue[]
  | { readonly [key: string]: CloudFormationTemplateValue };

export interface CloudFormationTemplate {
  readonly AWSTemplateFormatVersion: '2010-09-09';
  readonly Description: string;
  readonly Resources: {
    readonly [logicalId: string]: CloudFormationTemplateValue;
  };
}

export type CloudFormationConditionValue =
  string | number | boolean | readonly (string | number | boolean)[];

export interface CloudFormationPolicyStatement {
  readonly Effect: 'Allow' | 'Deny';
  readonly Action: string | readonly string[];
  readonly Resource: string | readonly string[];
  readonly Sid?: string;
  readonly Condition?: Record<string, Record<string, CloudFormationConditionValue>>;
}

export interface CloudFormationPolicyDocument {
  readonly Version: '2012-10-17';
  readonly Statement: readonly CloudFormationPolicyStatement[];
}

export interface CloudflareWorkerRoleTemplateConfig {
  /** CloudFormation logical ID for the IAM role. */
  readonly logicalId: string;
  /** Immutable 32-character Worker script ID, not the Worker name. */
  readonly workerId: string;
  /** Explicit IAM role name. The Worker binding needs a stable role ARN. */
  readonly roleName: string;
  readonly description?: string;
  /** Inline policies granted to this role. No permissions are added when omitted. */
  readonly inlinePolicies?: Record<string, CloudFormationPolicyDocument>;
}

export interface BuildCloudflareOidcAccountTemplateInput {
  readonly cloudflareAccountId: string;
  readonly description?: string;
  readonly roles: readonly [
    CloudflareWorkerRoleTemplateConfig,
    ...CloudflareWorkerRoleTemplateConfig[],
  ];
}

const LOGICAL_ID_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,254}$/;
const IAM_ROLE_NAME_PATTERN = /^[\w+=,.@-]{1,64}$/;

function isReadonlyArray<T>(value: T | readonly T[]): value is readonly T[] {
  return Array.isArray(value);
}

function copyStringOrStrings(value: string | readonly string[]): string | string[] {
  if (isReadonlyArray(value)) {
    return [...value];
  }
  return value;
}

function copyConditionValue(
  value: CloudFormationConditionValue,
): string | number | boolean | (string | number | boolean)[] {
  if (isReadonlyArray(value)) {
    return [...value];
  }
  return value;
}

function validatePolicyDocument(
  policyName: string,
  policy: CloudFormationPolicyDocument,
  logicalId: string,
): void {
  if (policy.Version !== '2012-10-17') {
    throw new Error(`${logicalId}.${policyName}: policy Version must be 2012-10-17.`);
  }
  if (!Array.isArray(policy.Statement) || policy.Statement.length === 0) {
    throw new Error(`${logicalId}.${policyName}: policy Statement must not be empty.`);
  }
  for (const [index, statement] of policy.Statement.entries()) {
    if (statement.Effect !== 'Allow' && statement.Effect !== 'Deny') {
      throw new Error(
        `${logicalId}.${policyName}.Statement[${index}]: Effect must be Allow or Deny.`,
      );
    }
    if (statement.Action === undefined) {
      throw new Error(`${logicalId}.${policyName}.Statement[${index}]: Action is required.`);
    }
    if (statement.Resource === undefined) {
      throw new Error(`${logicalId}.${policyName}.Statement[${index}]: Resource is required.`);
    }
  }
}

function policyDocumentToTemplateValue(
  policy: CloudFormationPolicyDocument,
): Record<string, CloudFormationTemplateValue> {
  return {
    Version: policy.Version,
    Statement: policy.Statement.map((statement) => ({
      Effect: statement.Effect,
      Action: copyStringOrStrings(statement.Action),
      Resource: copyStringOrStrings(statement.Resource),
      ...(statement.Sid === undefined ? {} : { Sid: statement.Sid }),
      ...(statement.Condition === undefined
        ? {}
        : {
            Condition: Object.fromEntries(
              Object.entries(statement.Condition).map(([operator, entries]) => [
                operator,
                Object.fromEntries(
                  Object.entries(entries).map(([key, value]) => [key, copyConditionValue(value)]),
                ),
              ]),
            ),
          }),
    })),
  };
}

/**
 * Builds a standalone CloudFormation template for StackSet `templateBody` use.
 *
 * The template contains one Cloudflare OIDC provider and one IAM role per Worker.
 * Use the CDK constructs when deploying directly to the target AWS account instead.
 */
export function buildCloudflareOidcAccountTemplate(
  input: BuildCloudflareOidcAccountTemplateInput,
): CloudFormationTemplate {
  const cloudflareAccountId = parseCloudflareAccountId(input.cloudflareAccountId);
  const issuer = cloudflareOidcIssuer(cloudflareAccountId);
  const conditionPrefix = cloudflareOidcConditionPrefix(issuer);

  if (!Array.isArray(input.roles) || input.roles.length === 0) {
    throw new Error('roles must not be empty.');
  }

  const logicalIds = new Set<string>();
  const resources: Record<string, CloudFormationTemplateValue> = {
    [CLOUDFLARE_OIDC_PROVIDER_LOGICAL_ID]: {
      Type: 'AWS::IAM::OIDCProvider',
      Properties: {
        Url: issuer,
        ClientIdList: [AWS_STS_AUDIENCE],
      },
    },
  };

  for (const role of input.roles) {
    if (!LOGICAL_ID_PATTERN.test(role.logicalId)) {
      throw new Error(
        'logicalId must start with a letter and contain only alphanumeric characters.',
      );
    }
    if (logicalIds.has(role.logicalId)) {
      throw new Error(`logicalId must be unique: ${role.logicalId}`);
    }
    logicalIds.add(role.logicalId);

    if (!IAM_ROLE_NAME_PATTERN.test(role.roleName)) {
      throw new Error('roleName must be a valid IAM role name.');
    }
    const workerId = parseCloudflareWorkerId(role.workerId);

    const properties: Record<string, CloudFormationTemplateValue> = {
      RoleName: role.roleName,
      AssumeRolePolicyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: {
              Federated: {
                Ref: CLOUDFLARE_OIDC_PROVIDER_LOGICAL_ID,
              },
            },
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: {
                [`${conditionPrefix}:aud`]: AWS_STS_AUDIENCE,
                [`${conditionPrefix}:sub`]: `worker:${workerId}`,
              },
              Bool: {
                'sts:RoleAuthorizedByIdp': 'true',
              },
            },
          },
        ],
      },
    };

    if (role.description !== undefined) {
      properties.Description = role.description;
    }

    if (role.inlinePolicies !== undefined) {
      properties.Policies = Object.entries<CloudFormationPolicyDocument>(role.inlinePolicies).map(
        ([policyName, policy]) => {
          validatePolicyDocument(policyName, policy, role.logicalId);
          return {
            PolicyName: policyName,
            PolicyDocument: policyDocumentToTemplateValue(policy),
          };
        },
      );
    }

    resources[role.logicalId] = {
      Type: 'AWS::IAM::Role',
      Properties: properties,
    };
  }

  return {
    AWSTemplateFormatVersion: '2010-09-09',
    Description:
      input.description ??
      `Cloudflare Workers OIDC access for Cloudflare account ${cloudflareAccountId}`,
    Resources: resources,
  };
}
