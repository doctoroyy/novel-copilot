import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {
  startAgentRun,
  listAgentRuns,
  getAgentRunDetail,
  getObservabilitySummary,
  computeCacheHitRate,
} from './agentObservability.js';
import { runAgentLoop } from '../agent/agentLoop.js';
import type { AgentRuntimeAdapter } from '../agent/adapters/types.js';

function createMemoryObservabilityDb(): Database.Database {
  const db = new Database(':memory:');
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0038_create_agent_observability.sql'),
    'utf-8',
  );
  db.exec(migrationSql);
  return db;
}

test('computeCacheHitRate calculates prompt cache efficiency accurately', () => {
  assert.equal(computeCacheHitRate(1000, 9000), 0.9);
  assert.equal(computeCacheHitRate(0, 0), 0);
  assert.equal(computeCacheHitRate(500, 0), 0);
});

test('Agent observability records runs, spans, cache hit rate and aggregates summary', async () => {
  const db = createMemoryObservabilityDb();

  let turn = 0;
  const mockAdapter: AgentRuntimeAdapter = {
    provider: 'anthropic_direct',
    model: 'claude-sonnet-4-20250514',
    async chat() {
      turn += 1;
      if (turn === 1) {
        return {
          message: { role: 'assistant', content: 'Checking story vault' },
          toolCalls: [{ id: 'tc_1', name: 'read_story_vault', arguments: { aspect: 'active_plots' } }],
          usage: { inputTokens: 800, outputTokens: 120, cacheHitTokens: 0, cacheCreationTokens: 3200 },
        };
      }
      return {
        message: { role: 'assistant', content: 'Submitting chapter proposal' },
        toolCalls: [
          {
            id: 'tc_2',
            name: 'submit_proposal',
            arguments: {
              scene_plan: [{ purpose: '开篇立冲突', conflict: '宗门退婚', new_info: '祖符苏醒' }],
              chapter_text: '林远站在试炼台前，掌心祖符微热。'.repeat(20),
              review_notes: '节奏紧凑，钩子清晰',
            },
          },
        ],
        usage: { inputTokens: 200, outputTokens: 900, cacheHitTokens: 3800, cacheCreationTokens: 0 },
      };
    },
  };

  const observer = startAgentRun({
    projectId: 'proj-obs-1',
    chapterIndex: 1,
    taskType: 'chapter_draft',
    runtime: 'anthropic_direct',
    provider: 'anthropic_direct',
    model: 'claude-sonnet-4-20250514',
    promptHash: 'abc123',
    db,
  });

  const loopRes = await runAgentLoop({
    adapter: mockAdapter,
    systemPrompt: 'test system prompt',
    executor: async (name) => ({ tool: name, ok: true }),
    observer,
  });

  const finished = observer.finish({
    status: loopRes.status === 'completed' ? 'completed' : 'failed',
    turns: loopRes.turns,
    toolCallsCount: loopRes.toolCallsCount,
    inputTokens: loopRes.usage.inputTokens,
    outputTokens: loopRes.usage.outputTokens,
    cacheReadTokens: loopRes.usage.cacheHitTokens || 0,
    cacheCreationTokens: loopRes.usage.cacheCreationTokens || 0,
  });

  assert.equal(finished.status, 'completed');
  assert.equal(finished.turns, 2);
  assert.equal(finished.toolCallsCount, 2);
  assert.equal(finished.cacheReadTokens, 3800);
  assert.ok(finished.cacheHitRate > 0.75);

  const runs = listAgentRuns({ projectId: 'proj-obs-1', db });
  assert.equal(runs.length, 1);

  const detail = getAgentRunDetail(finished.id, db);
  assert.ok(detail);
  assert.equal(detail.spans.length, 4); // 2 llm_turn + 2 tool_call
  assert.equal(detail.spans[0].spanType, 'llm_turn');
  assert.equal(detail.spans[1].spanType, 'tool_call');
  assert.equal(detail.spans[1].name, 'read_story_vault');
  assert.equal(detail.spans[3].name, 'submit_proposal');

  const summary = getObservabilitySummary({ projectId: 'proj-obs-1', db });
  assert.equal(summary.totalRuns, 1);
  assert.equal(summary.successRate, 1);
  assert.equal(summary.avgTurns, 2);
  assert.ok(summary.avgCacheHitRate > 0.75);
  assert.ok(summary.byTaskType.chapter_draft);

  db.close();
});
