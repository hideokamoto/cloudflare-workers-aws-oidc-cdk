import { describe, expect, it } from 'vitest';
import {
  buildCloudflareOidcAccountTemplate,
  CLOUDFLARE_OIDC_PROVIDER_LOGICAL_ID,
} from '../src/index';

const cloudflareAccountId = '412348857e40b0e168576333a9a62d56';
const workerId = '51f42d9279b649558777fcda97b91f3c';
const issuerHost = `oidc.cloudflare.com/accounts/${cloudflareAccountId}/federated`;

function createTemplate() {
  return buildCloudflareOidcAccountTemplate({
    cloudflareAccountId,
    description: 'Cloudflare Workers access for example',
    roles: [
      {
        logicalId: 'SnsWorkerRole',
        workerId,
        roleName: 'sns-publish-worker',
        description: 'Worker allowed to publish to SNS',
        inlinePolicies: {
          'sns-publish': {
            Version: '2012-10-17',
            Statement: [
              {
                Effect: 'Allow',
                Action: ['sns:Publish'],
                Resource: 'arn:aws:sns:us-west-2:123456789012:post-to-x',
              },
            ],
          },
        },
      },
    ],
  });
}

describe('buildCloudflareOidcAccountTemplate', () => {
  it('creates a standalone CloudFormation template for StackSet templateBody use', () => {
    const template = createTemplate();

    expect(template.AWSTemplateFormatVersion).toBe('2010-09-09');
    expect(template.Description).toBe('Cloudflare Workers access for example');
    expect(template.Resources[CLOUDFLARE_OIDC_PROVIDER_LOGICAL_ID]).toEqual({
      Type: 'AWS::IAM::OIDCProvider',
      Properties: {
        Url: `https://${issuerHost}`,
        ClientIdList: ['sts.amazonaws.com'],
      },
    });
    expect(JSON.stringify(template)).not.toContain('undefined');
  });

  it('pins the role trust policy to the exact Worker subject and provider resource', () => {
    const template = createTemplate();

    expect(template.Resources.SnsWorkerRole).toEqual({
      Type: 'AWS::IAM::Role',
      Properties: {
        RoleName: 'sns-publish-worker',
        Description: 'Worker allowed to publish to SNS',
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
                  [`${issuerHost}:aud`]: 'sts.amazonaws.com',
                  [`${issuerHost}:sub`]: `worker:${workerId}`,
                },
                Bool: {
                  'sts:RoleAuthorizedByIdp': 'true',
                },
              },
            },
          ],
        },
        Policies: [
          {
            PolicyName: 'sns-publish',
            PolicyDocument: {
              Version: '2012-10-17',
              Statement: [
                {
                  Effect: 'Allow',
                  Action: ['sns:Publish'],
                  Resource: 'arn:aws:sns:us-west-2:123456789012:post-to-x',
                },
              ],
            },
          },
        ],
      },
    });
  });

  it('omits role Policies when no inline policy is supplied', () => {
    const template = buildCloudflareOidcAccountTemplate({
      cloudflareAccountId,
      roles: [
        {
          logicalId: 'WorkerRole',
          workerId,
          roleName: 'worker-role',
        },
      ],
    });

    expect(template.Resources.WorkerRole).toMatchObject({
      Type: 'AWS::IAM::Role',
    });
    expect(template.Resources.WorkerRole).not.toHaveProperty('Properties.Policies');
  });

  it('rejects duplicate logical IDs', () => {
    expect(() =>
      buildCloudflareOidcAccountTemplate({
        cloudflareAccountId,
        roles: [
          { logicalId: 'WorkerRole', workerId, roleName: 'first-role' },
          { logicalId: 'WorkerRole', workerId, roleName: 'second-role' },
        ],
      }),
    ).toThrow(/logicalId must be unique/);
  });

  it.each([['1WorkerRole'], ['worker-role'], ['Worker_Role'], ['']])(
    'rejects invalid logical ID %s',
    (logicalId) => {
      expect(() =>
        buildCloudflareOidcAccountTemplate({
          cloudflareAccountId,
          roles: [{ logicalId, workerId, roleName: 'worker-role' }],
        }),
      ).toThrow(/logicalId/);
    },
  );

  it('rejects an invalid IAM role name', () => {
    expect(() =>
      buildCloudflareOidcAccountTemplate({
        cloudflareAccountId,
        roles: [{ logicalId: 'WorkerRole', workerId, roleName: 'invalid role name' }],
      }),
    ).toThrow(/roleName/);
  });

  it('rejects an inline policy without statements', () => {
    expect(() =>
      buildCloudflareOidcAccountTemplate({
        cloudflareAccountId,
        roles: [
          {
            logicalId: 'WorkerRole',
            workerId,
            roleName: 'worker-role',
            inlinePolicies: {
              invalid: {
                Version: '2012-10-17',
                Statement: [],
              },
            },
          },
        ],
      }),
    ).toThrow(/Statement/);
  });
});
