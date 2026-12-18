const { App, CfnOutput, Stack } = require('aws-cdk-lib');
const sns = require('aws-cdk-lib/aws-sns');
const { CloudflareWorkerRole } = require('cloudflare-workers-aws-oidc-cdk');

const cloudflareAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const workerId = process.env.CLOUDFLARE_WORKER_ID;

if (!cloudflareAccountId || !workerId) {
  throw new Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_WORKER_ID before running cdk.');
}

const app = new App();
const stack = new Stack(app, 'CloudflareWorkerSnsOidcExampleStack');

const topic = new sns.Topic(stack, 'WorkerEventsTopic');
const workerRole = new CloudflareWorkerRole(stack, 'SnsPublishWorker', {
  cloudflareAccountId,
  workerId,
  roleName: process.env.WORKER_ROLE_NAME ?? 'cloudflare-worker-sns-publish-example',
  description: 'Cloudflare Worker identity allowed to publish to the example SNS topic',
});

topic.grantPublish(workerRole);

new CfnOutput(stack, 'RoleArn', {
  value: workerRole.role.roleArn,
});
new CfnOutput(stack, 'TopicArn', {
  value: topic.topicArn,
});
