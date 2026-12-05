import assert from 'node:assert/strict';
import test from 'node:test';

import {
  generateTextWithRetry,
  type AIConfig,
} from './aiClient.js';

test('truncated output is not retried repeatedly at the same token cap', async () => {
  const requests: number[] = [];
  const config: AIConfig = {
    provider: 'openrouter',
    model: 'deepseek-v4.1-flash-1017',
    apiKey: 'test-only',
  };

  await assert.rejects(
    generateTextWithRetry(
      config,
      { system: 'system', prompt: 'prompt', maxTokens: 2048 },
      3,
      undefined,
      async (_config, args) => {
        requests.push(args.maxTokens || 0);
        throw new Error('AI 输出被截断（stopReason=length）');
      },
    ),
    /AI 输出被截断/,
  );

  assert.deepEqual(requests, [2048, 3072, 4608, 6912, 10368, 12000]);
});

test('structured output can fail fast on truncation for a smaller request', async () => {
  const requests: number[] = [];
  const config: AIConfig = {
    provider: 'openrouter',
    model: 'deepseek-v4.1-flash-1017',
    apiKey: 'test-only',
  };

  await assert.rejects(
    generateTextWithRetry(
      config,
      { system: 'system', prompt: 'prompt', maxTokens: 2048 },
      3,
      { retryOnTruncated: false },
      async (_config, args) => {
        requests.push(args.maxTokens || 0);
        throw new Error('AI 输出被截断（stopReason=length）');
      },
    ),
    /AI 输出被截断/,
  );

  assert.deepEqual(requests, [2048]);
});

test('billing failures fail fast instead of retrying the same request', async () => {
  let requestCount = 0;
  const config: AIConfig = {
    provider: 'openrouter',
    model: 'deepseek-v4.1-flash-1017',
    apiKey: 'test-only',
  };

  await assert.rejects(
    generateTextWithRetry(
      config,
      { system: 'system', prompt: 'prompt', maxTokens: 2048 },
      3,
      undefined,
      async () => {
        requestCount += 1;
        throw new Error('402 Insufficient Balance');
      },
    ),
    /402 Insufficient Balance/,
  );

  assert.equal(requestCount, 1);
});
