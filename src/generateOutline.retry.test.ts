import assert from 'node:assert/strict';
import test from 'node:test';

import {
  generateVolumeChapterBatch,
  type ChapterOutline,
} from './generateOutline.js';
import type { AIConfig } from './services/aiClient.js';

test('truncated chapter outline batch splits and completes both ranges', async () => {
  const config: AIConfig = {
    provider: 'openrouter',
    model: 'deepseek-v4.1-flash-1017',
    apiKey: 'test-only',
  };
  const requests: Array<{ range: string; retryOnTruncated: boolean | undefined }> = [];
  const fakeGenerateText = async (
    _config: AIConfig,
    args: { prompt: string },
    _maxRetries?: number,
    callOptions?: { retryOnTruncated?: boolean },
  ): Promise<string> => {
    const range = args.prompt.match(/当前仅生成第\s*(\d+)\s*章\s*~\s*第\s*(\d+)\s*章/);
    assert.ok(range, 'prompt should include the exact chapter range');
    const start = Number(range[1]);
    const end = Number(range[2]);
    requests.push({ range: `${start}-${end}`, retryOnTruncated: callOptions?.retryOnTruncated });

    if (start === 1 && end === 4) {
      throw new Error('AI 输出被截断（stopReason=length）');
    }

    return Array.from({ length: end - start + 1 }, (_, offset) => {
      const index = start + offset;
      return `${index}|章节${index}|主角推进事件${index}并承担新的代价|线索${index}指向下一章`;
    }).join('\n');
  };

  const chapters = await generateVolumeChapterBatch(config, {
    bible: '测试设定',
    masterOutline: { mainGoal: '找回失踪的姐姐', milestones: [] },
    volume: {
      title: '第一卷',
      startChapter: 1,
      endChapter: 4,
      goal: '找到线索',
      conflict: '图书馆隐藏秘密',
      climax: '发现梦境入口',
      volumeEndState: '姐姐仍然失踪',
    },
    batchStartChapter: 1,
    batchEndChapter: 4,
    batchIndex: 0,
    totalBatches: 1,
  }, fakeGenerateText as typeof import('./services/aiClient.js').generateTextWithRetry);

  assert.deepEqual(requests, [
    { range: '1-4', retryOnTruncated: false },
    { range: '1-2', retryOnTruncated: false },
    { range: '3-4', retryOnTruncated: false },
  ]);
  assert.deepEqual(chapters.map((chapter: ChapterOutline) => chapter.index), [1, 2, 3, 4]);
});
