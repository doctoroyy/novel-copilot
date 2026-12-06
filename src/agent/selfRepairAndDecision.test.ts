import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

import { computeParagraphDiff, listChapterRevisions } from '../services/chapterRevisionService.js';
import {
  getBlockingDecision,
  proposePlotForkDecision,
  resolveDecision,
} from '../services/agentDecisionService.js';
import { writeChapterWithAgent } from './agentChapterEngine.js';
import type { AgentRuntimeAdapter, AdapterResponse, AgentMessage, ToolDefinition } from './adapters/types.js';

function createMemoryTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');

  const root = process.cwd();
  const sqlFiles = [
    path.join(root, 'src/db/schema.sql'),
    path.join(root, 'migrations/0037_create_context_pipeline.sql'),
    path.join(root, 'migrations/0038_create_agent_observability.sql'),
    path.join(root, 'migrations/0039_pipeline_revisions_and_decisions.sql'),
  ];

  for (const file of sqlFiles) {
    db.exec(fs.readFileSync(file, 'utf-8'));
  }

  db.prepare(`
    INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)
  `).run('local-user', 'local', 'hash', 'admin');

  db.prepare(`
    INSERT INTO projects (id, user_id, name, bible) VALUES (?, ?, ?, ?)
  `).run(
    'proj-test-1',
    'local-user',
    '青云残符测试',
    '主角林远，掌心藏有残缺祖符。第一卷核心冲突为林家内鬼与青云宗退婚压迫。',
  );

  db.prepare(`
    INSERT INTO states (project_id, total_chapters, min_chapter_words, next_chapter_index, rolling_summary, open_loops)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    'proj-test-1',
    100,
    450,
    1,
    '【近期记忆】演武台风雪夜前夕。',
    JSON.stringify(['退婚书夹层里的私印', '林家大长老暗通外宗']),
  );

  return db;
}

test('computeParagraphDiff handles replace, delete, insert and identical texts', () => {
  const before = [
    '第一段保持不变。',
    '第二段含有空泛的 AI 腔修饰，令人叹为观止。',
    '第三段将被整段删去。',
    '第四段结尾。',
  ].join('\n\n');

  const after = [
    '第一段保持不变。',
    '第二段改成冷冽克制的动作描写，林远一拳砸碎案几！',
    '第四段结尾。',
    '第五段新增章末危机钩子：门外黑影逼近！',
  ].join('\n\n');

  const blocks = computeParagraphDiff(before, after);
  assert.ok(blocks.length >= 3);
  assert.equal(blocks[0].type, 'replace');
  assert.match(blocks[0].before || '', /AI 腔/);
  assert.match(blocks[0].after || '', /冷冽克制/);
  assert.ok(blocks.some((b) => b.type === 'delete' && b.before?.includes('删去')));
  assert.ok(blocks.some((b) => b.type === 'insert' && b.after?.includes('门外黑影')));

  assert.deepEqual(computeParagraphDiff(after, after), []);
});

test('writeChapterWithAgent triggers 1-turn cached self-repair on low-QC draft and saves diff', async () => {
  const db = createMemoryTestDb();

  // 构造明显不达标的初稿（篇幅偏短、含多个 AI 腔禁用词、无对白且无章末钩子）
  const lowQualityDraft = [
    '林远站在演武台上，微微抬头看着远方的山影，心里不禁涌上心头一阵感慨。',
    '赵使者缓缓走上前，宛如一尊石像般淡淡地开口说话，令人叹为观止，周围弟子犹如木偶一般站着不动。',
    '太阳落山了，大家都各自散去休息，一切显得平静极了，本章完。',
  ].join('\n\n');

  // 构造高质量自愈修补稿（含明确冲突、对白、主角动作、无 AI 腔、强章末钩子且满足 >= 450 字）
  const repairedHighQualityText = [
    '演武台上的风卷着碎雪，刮得人脸上生疼。',
    '“签了这份退婚书，再把城东三亩灵田契约交出来，青云宗还能留你一条生路。”赵使者站在高台边缘，指尖一抖，一纸婚书直直甩向林远面门。',
    '台下哄笑声四起。林远没有躲，抬手两指夹住纸角，目光冷得像冰：“婚可以退，灵田是林家先祖用命换来的，凭什么给你？”',
    '林远往前踏出一步，脚下青砖发出一声闷响。赵使者脸色一沉，炼气六层的灵压轰然砸落，逼得前排弟子连连后退。他冷笑道：“一个经脉尽毁的废物，也敢跟我讲规矩？”',
    '压力临身的瞬间，林远掌心那道沉寂三年的残缺祖符突然滚烫，像一张饥饿的嘴，竟将涌来的灵压硬生生撕开一道口子，倒灌进他枯竭的丹田！',
    '林远借势暴起，反手一掌拍碎案几，将退婚书撕成两半，碎纸迎着风雪扑在赵使者脸上：“滚回去告诉青云宗，今日的债，三个月后我亲自上山讨。”',
    '赵使者惊怒交加，刚想再度出手，却发现自己丹田灵力竟被硬生生抽走三成，脸色骤白，仓皇收势后退。',
    '演武台死寂一片。林远低头扫过地上的残纸，忽然瞳孔一缩——撕裂的婚书夹层里，赫然印着一枚沾着朱砂的林家大长老私印，而台下最前排，大长老正死死盯着他的右手，冷笑一声缓缓抽出了腰间短刃！',
  ].join('\n\n');

  const capturedCalls: Array<{ systemPrompt: string; messages: AgentMessage[] }> = [];

  const mockAdapter: AgentRuntimeAdapter = {
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-test',
    async chat(systemPrompt: string, messages: AgentMessage[], _tools: ToolDefinition[]): Promise<AdapterResponse> {
      capturedCalls.push({ systemPrompt, messages: [...messages] });

      if (capturedCalls.length === 1) {
        const args = {
          scene_plan: [{ purpose: '初稿', conflict: '退婚', new_info: '无' }],
          chapter_text: lowQualityDraft,
          review_notes: 'initial low score draft',
        };
        return {
          message: {
            role: 'assistant',
            content: [{ type: 'tool_use', tool_use_id: 'call_draft', name: 'submit_proposal', input: args }],
          },
          toolCalls: [{ id: 'call_draft', name: 'submit_proposal', arguments: args }],
          usage: { inputTokens: 1200, outputTokens: 320, cacheCreationTokens: 1200, cacheHitTokens: 0 },
        };
      }

      const repairArgs = {
        scene_plan: [{ purpose: '修补冲突与钩子', conflict: '灵压反噬', new_info: '私印暴露内鬼' }],
        chapter_text: repairedHighQualityText,
        review_notes: 'self repaired high quality draft',
      };
      return {
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', tool_use_id: 'call_repair', name: 'submit_proposal', input: repairArgs }],
        },
        toolCalls: [{ id: 'call_repair', name: 'submit_proposal', arguments: repairArgs }],
        usage: { inputTokens: 200, outputTokens: 540, cacheHitTokens: 1500, cacheCreationTokens: 0 },
      };
    },
  };

  const result = await writeChapterWithAgent({
    aiConfig: { provider: 'anthropic', model: 'claude-3-5-sonnet-test', apiKey: 'test-key' },
    projectId: 'proj-test-1',
    bible: '主角林远，青云城林家。',
    rollingSummary: '开篇第一章。',
    openLoops: ['祖符秘密'],
    lastChapters: [],
    chapterIndex: 1,
    totalChapters: 100,
    minChapterWords: 450,
    chapterGoalHint: '演武台退婚反杀并发现内鬼',
    skipSummaryUpdate: true,
    skipStateUpdate: true,
    qcAutoRepairThreshold: 82,
    customAgentAdapter: mockAdapter,
    db,
  });

  // 1. 验证确实跑了 2 轮且复用完全一致的 systemPrompt 保持缓存前缀命中
  assert.equal(capturedCalls.length, 2);
  assert.equal(capturedCalls[0].systemPrompt, capturedCalls[1].systemPrompt);
  assert.ok(capturedCalls[1].messages.length > capturedCalls[0].messages.length);

  // 2. 验证采纳修补稿与评分提升
  assert.equal(result.wasRewritten, true);
  assert.equal(result.rewriteCount, 1);
  assert.equal(result.chapterText, repairedHighQualityText);
  assert.ok(result.qcResult);
  assert.equal(result.qcResult!.selfRepaired, true);
  assert.ok((result.qcResult!.afterScore ?? 0) > (result.qcResult!.beforeScore ?? 100));
  assert.ok(result.qcResult!.score >= 82);

  // 3. 验证 chapter_revisions 已持久化且包含 Diff
  const revisions = listChapterRevisions('proj-test-1', 1, db);
  assert.equal(revisions.length, 1);
  assert.equal(revisions[0].revisionType, 'self_repair');
  assert.ok(revisions[0].diff.length > 0);
  assert.ok((revisions[0].afterScore ?? 0) > (revisions[0].beforeScore ?? 100));

  // 4. 验证 agent_spans 包含 eval_gate / self_repair_turn / save_chapter_revision
  const spans = db.prepare('SELECT span_type, name FROM agent_spans ORDER BY seq ASC').all() as Array<{
    span_type: string;
    name: string;
  }>;
  const spanNames = spans.map((s) => s.name);
  assert.ok(spanNames.includes('heuristic_qc_gate'));
  assert.ok(spanNames.includes('self_repair_turn_1'));
  assert.ok(spanNames.includes('self_repair_qc_verify'));
  assert.ok(spanNames.includes('save_chapter_revision'));
});

test('agent_decisions blocks pipeline until resolved and injects directive into chapter blueprint', async () => {
  const db = createMemoryTestDb();

  const decision = await proposePlotForkDecision({
    projectId: 'proj-test-1',
    chapterIndex: 2,
    prompt: '大长老败露后的去向抉择',
    aiConfig: null,
    db,
  });

  assert.equal(decision.status, 'pending');
  assert.equal(decision.blocking, true);
  assert.equal(decision.options.length, 2);

  // 第 2 章及后续章节应被阻塞
  const blockingAt2 = getBlockingDecision('proj-test-1', 2, db);
  assert.ok(blockingAt2);
  assert.equal(blockingAt2!.id, decision.id);

  // 第 1 章尚未到分叉章，不应被第 2 章分叉阻塞
  const blockingAt1 = getBlockingDecision('proj-test-1', 1, db);
  assert.equal(blockingAt1, null);

  // 总编拍板方案 A
  const chosenOption = decision.options[0];
  const resolved = resolveDecision(
    'proj-test-1',
    decision.id,
    { optionId: chosenOption.id, note: '加码台下弟子的震撼反应' },
    'local-user',
    db,
  );

  assert.equal(resolved.decision.status, 'resolved');
  assert.equal(resolved.decision.chosenOptionId, chosenOption.id);
  assert.equal(resolved.targetChapterIndex, 2);

  // 阻塞已解除
  assert.equal(getBlockingDecision('proj-test-1', 2, db), null);

  // 导演指令已写入第 2 章蓝图 author_notes
  const bpRow = db
    .prepare('SELECT author_notes, status FROM chapter_blueprints WHERE project_id = ? AND chapter_index = ?')
    .get('proj-test-1', 2) as { author_notes: string; status: string } | undefined;
  assert.ok(bpRow);
  assert.equal(bpRow!.status, 'ready');
  assert.ok(bpRow!.author_notes.includes(chosenOption.directive));
  assert.ok(bpRow!.author_notes.includes('加码台下弟子的震撼反应'));
});
