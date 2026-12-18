export type CloudflareAccountId = string & {
  readonly __brand: 'CloudflareAccountId';
};

export type CloudflareWorkerId = string & {
  readonly __brand: 'CloudflareWorkerId';
};

const CLOUDFLARE_ID_PATTERN = /^[0-9a-f]{32}$/;

function parseCloudflareId(input: string, label: string): string {
  if (!CLOUDFLARE_ID_PATTERN.test(input)) {
    throw new Error(`${label} must be a 32 lowercase hexadecimal string.`);
  }
  return input;
}

export function parseCloudflareAccountId(input: string): CloudflareAccountId {
  return parseCloudflareId(input, 'cloudflareAccountId') as CloudflareAccountId;
}

export function parseCloudflareWorkerId(input: string): CloudflareWorkerId {
  return parseCloudflareId(input, 'workerId') as CloudflareWorkerId;
}
