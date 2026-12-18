import { Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as sns from 'aws-cdk-lib/aws-sns';
import { describe, expect, it } from 'vitest';
import {
  CloudflareOidcProvider,
  CloudflareWorkerRole,
  cloudflareWorkerSubject,
  importCloudflareOidcProvider,
} from '../src/index';

const cloudflareAccountId = '412348857e40b0e168576333a9a62d56';
const otherCloudflareAccountId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const workerId = '51f42d9279b649558777fcda97b91f3c';
const otherWorkerId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const issuerHost = `oidc.cloudflare.com/accounts/${cloudflareAccountId}/federated`;
const issuerUrl = `https://${issuerHost}`;

function createStack(): Stack {
  return new Stack();
}

function createWorkerRole(stack: Stack, id = 'WorkerRole'): CloudflareWorkerRole {
  return new CloudflareWorkerRole(stack, id, {
    cloudflareAccountId,
    workerId,
  });
}

describe('CloudflareWorkerRole', () => {
  it('creates a native OIDC provider and a role trusted only by the exact Worker subject', () => {
    const stack = createStack();
    createWorkerRole(stack);

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 1);
    template.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: issuerUrl,
      ClientIdList: ['sts.amazonaws.com'],
    });
    template.hasResourceProperties(
      'AWS::IAM::Role',
      Match.objectLike({
        AssumeRolePolicyDocument: {
          Version: '2012-10-17',
          Statement: [
            Match.objectLike({
              Effect: 'Allow',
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
            }),
          ],
        },
      }),
    );
  });

  it('does not grant any AWS permissions by default', () => {
    const stack = createStack();
    createWorkerRole(stack);

    const template = Template.fromStack(stack);
    const roles = template.findResources('AWS::IAM::Role');
    const role = Object.values(roles)[0];

    expect(role).toBeDefined();
    expect(role?.Properties).not.toHaveProperty('Policies');
    expect(role?.Properties).not.toHaveProperty('ManagedPolicyArns');
  });

  it('can be used as a grant principal by CDK resources', () => {
    const stack = createStack();
    const workerRole = createWorkerRole(stack);
    const topic = new sns.Topic(stack, 'Topic');

    topic.grantPublish(workerRole);

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'sns:Publish',
            Effect: 'Allow',
          }),
        ],
      },
    });
  });

  it('shares one provider between Worker roles for the same Cloudflare account in one stack', () => {
    const stack = createStack();
    createWorkerRole(stack, 'FirstWorker');
    new CloudflareWorkerRole(stack, 'SecondWorker', {
      cloudflareAccountId,
      workerId: otherWorkerId,
    });

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 1);
    template.resourceCountIs('AWS::IAM::Role', 2);
  });

  it('creates separate providers for different Cloudflare accounts', () => {
    const stack = createStack();
    createWorkerRole(stack, 'FirstWorker');
    new CloudflareWorkerRole(stack, 'SecondWorker', {
      cloudflareAccountId: otherCloudflareAccountId,
      workerId: otherWorkerId,
    });

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 2);
    template.resourceCountIs('AWS::IAM::Role', 2);
  });

  it('uses an explicitly supplied provider instead of creating another one', () => {
    const stack = createStack();
    const provider = new CloudflareOidcProvider(stack, 'SharedProvider', {
      cloudflareAccountId,
    });

    new CloudflareWorkerRole(stack, 'WorkerRole', {
      cloudflareAccountId,
      workerId,
      provider,
    });

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 1);
    template.resourceCountIs('AWS::IAM::Role', 1);
  });

  it('rejects a provider for a different Cloudflare account', () => {
    const stack = createStack();
    const provider = new CloudflareOidcProvider(stack, 'SharedProvider', {
      cloudflareAccountId: otherCloudflareAccountId,
    });

    expect(
      () =>
        new CloudflareWorkerRole(stack, 'WorkerRole', {
          cloudflareAccountId,
          workerId,
          provider,
        }),
    ).toThrow(/different Cloudflare account/);
  });

  it('supports roleName and optional standard IAM role settings', () => {
    const stack = createStack();
    new CloudflareWorkerRole(stack, 'WorkerRole', {
      cloudflareAccountId,
      workerId,
      roleName: 'sns-publish-worker',
      description: 'Cloudflare Worker identity for SNS publish',
    });

    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'sns-publish-worker',
      Description: 'Cloudflare Worker identity for SNS publish',
    });
  });

  it.each([
    ['short account id', '412348', /32 lowercase hexadecimal/],
    ['uppercase account id', cloudflareAccountId.toUpperCase(), /32 lowercase hexadecimal/],
  ])('rejects %s', (_name, invalidAccountId, message) => {
    const stack = createStack();

    expect(
      () =>
        new CloudflareWorkerRole(stack, 'WorkerRole', {
          cloudflareAccountId: invalidAccountId,
          workerId,
        }),
    ).toThrow(message);
  });

  it.each([
    ['wildcard', '*'],
    ['prefix wildcard', `${workerId.slice(0, 8)}*`],
    ['preview subject', `${workerId}:preview:abc123`],
    ['empty string', ''],
  ])('rejects Worker ID %s', (_name, invalidWorkerId) => {
    const stack = createStack();

    expect(
      () =>
        new CloudflareWorkerRole(stack, 'WorkerRole', {
          cloudflareAccountId,
          workerId: invalidWorkerId,
        }),
    ).toThrow(/32 lowercase hexadecimal/);
  });

  it('creates the exact Worker subject helper value', () => {
    expect(cloudflareWorkerSubject(workerId)).toBe(`worker:${workerId}`);
  });
});

describe('importCloudflareOidcProvider', () => {
  it('imports a provider ARN and derives the Cloudflare account ID', () => {
    const stack = createStack();
    const provider = importCloudflareOidcProvider(stack, 'ImportedProvider', {
      oidcProviderArn: `arn:aws:iam::371010424388:oidc-provider/${issuerHost}`,
    });

    expect(provider.cloudflareAccountId).toBe(cloudflareAccountId);

    new CloudflareWorkerRole(stack, 'WorkerRole', {
      cloudflareAccountId,
      workerId,
      provider,
    });

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    template.resourceCountIs('AWS::IAM::Role', 1);
  });

  it('rejects an ARN that is not a Cloudflare Workers federated issuer provider', () => {
    const stack = createStack();

    expect(() =>
      importCloudflareOidcProvider(stack, 'ImportedProvider', {
        oidcProviderArn:
          'arn:aws:iam::371010424388:oidc-provider/token.actions.githubusercontent.com',
      }),
    ).toThrow(/Cloudflare Workers federated OIDC provider ARN/);
  });
});
