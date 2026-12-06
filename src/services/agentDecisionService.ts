/**
 * 总编剧情分叉与阻塞决策服务 (agent_decisions)
 *
 * 负责：
 * 1. 创建、查询、忽略与拍板解决 `agent_decisions`；
 * 2. 阻塞流水线校验：当存在未决且 blocking=1 的分叉决策时拦截/暂停后续章节生成；
 * 3. 拍板后自动将选定方案的导演指令（directive）落库到目标章节的 `chapter_blueprints.author_notes` 并置为 ready；
 * 4. 支持通过轻量 LLM（附带 Observability）或离线确定性模板推演第 N 章剧情分叉选项。
 */

import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { getDb } from '../db/db.js';
import { generateTextWithRetry, type AIConfig } from './aiClient.js';
import { startAgentRun } from './agentObservability.js';

export type AgentDecisionKind = 'plot_fork' | 'style_pivot' | 'vault_conflict' | 'qc_escalation';
export type AgentDecisionStatus = 'pending' | 'resolved' | 'dismissed';

export interface DecisionOption {
  id: string;
  label: string;
  impactTag: string;
  impactTone: 'jade' | 'amber' | 'red' | 'cobalt';
  description: string;
  directive: string;
}

export interface AgentDecisionRecord {
  id: string;
  projectId: string;
  chapterIndex: number | null;
  kind: AgentDecisionKind;
  title: string;
  summary: string;
  options: DecisionOption[];
  status: AgentDecisionStatus;
  blocking: boolean;
  chosenOptionId: string | null;
  chosenOptionLabel: string | null;
  resolutionNote: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface CreateDecisionInput {
  projectId: string;
  chapterIndex?: number | null;
  kind?: AgentDecisionKind;
  title: string;
  summary?: string;
  options: DecisionOption[];
  blocking?: boolean;
}

export interface ResolveDecisionResult {
  decision: AgentDecisionRecord;
  targetChapterIndex: number | null;
  appliedDirective: string;
}

function safeGetDb(db?: Database): Database | undefined {
  if (db) return db;
  try {
    return getDb();
  } catch {
    return undefined;
  }
}

function parseOptions(raw: string | null | undefined): DecisionOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item, idx) => ({
      id: String(item?.id || `opt-${idx + 1}`),
      label: String(item?.label || `方案 ${idx + 1}`),
      impactTag: String(item?.impactTag || '待评估'),
      impactTone: (['jade', 'amber', 'red', 'cobalt'].includes(item?.impactTone)
        ? item.impactTone
        : idx === 0
        ? 'jade'
        : 'amber') as DecisionOption['impactTone'],
      description: String(item?.description || ''),
      directive: String(item?.directive || item?.description || item?.label || ''),
    }));
  } catch {
    return [];
  }
}

function mapRow(row: any): AgentDecisionRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    chapterIndex: row.chapter_index !== null && row.chapter_index !== undefined ? Number(row.chapter_index) : null,
    kind: (row.kind || 'plot_fork') as AgentDecisionKind,
    title: String(row.title || ''),
    summary: String(row.summary || ''),
    options: parseOptions(row.options_json),
    status: (row.status || 'pending') as AgentDecisionStatus,
    blocking: Boolean(row.blocking),
    chosenOptionId: row.chosen_option_id ? String(row.chosen_option_id) : null,
    chosenOptionLabel: row.chosen_option_label ? String(row.chosen_option_label) : null,
    resolutionNote: row.resolution_note ? String(row.resolution_note) : null,
    createdAt: Number(row.created_at) || 0,
    resolvedAt: row.resolved_at !== null && row.resolved_at !== undefined ? Number(row.resolved_at) : null,
  };
}

/**
 * 创建一条待总编拍板决策记录
 */
export function createDecision(
  input: CreateDecisionInput,
  db?: Database,
): AgentDecisionRecord {
  const database = safeGetDb(db);
  if (!database) {
    throw new Error('Database not initialized');
  }

  const id = randomUUID();
  const createdAt = Date.now();
  const kind: AgentDecisionKind = input.kind || 'plot_fork';
  const blocking = input.blocking !== false;
  const chapterIndex = input.chapterIndex ?? null;
  const options = (input.options || []).map((opt, idx) => ({
    id: opt.id || `opt-${idx + 1}`,
    label: opt.label,
    impactTag: opt.impactTag || '推演方案',
    impactTone: opt.impactTone || (idx === 0 ? 'jade' : 'amber'),
    description: opt.description || '',
    directive: opt.directive || opt.description || opt.label,
  }));

  database.prepare(`
    INSERT INTO agent_decisions (
      id, project_id, chapter_index, kind, title, summary,
      options_json, status, blocking, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(
    id,
    input.projectId,
    chapterIndex,
    kind,
    input.title,
    input.summary || '',
    JSON.stringify(options),
    blocking ? 1 : 0,
    createdAt,
  );

  const inserted = database.prepare('SELECT * FROM agent_decisions WHERE id = ?').get(id);
  return mapRow(inserted);
}

/**
 * 列出项目的决策记录
 */
export function listDecisions(
  projectId: string,
  opts?: { status?: AgentDecisionStatus | 'all'; limit?: number },
  db?: Database,
): AgentDecisionRecord[] {
  const database = safeGetDb(db);
  if (!database) return [];

  const status = opts?.status ?? 'pending';
  const limit = Math.max(1, Math.min(100, opts?.limit ?? 20));

  try {
    const rows = status === 'all'
      ? database.prepare(`
          SELECT * FROM agent_decisions
          WHERE project_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `).all(projectId, limit)
      : database.prepare(`
          SELECT * FROM agent_decisions
          WHERE project_id = ? AND status = ?
          ORDER BY created_at DESC
          LIMIT ?
        `).all(projectId, status, limit);
    return (rows as any[]).map(mapRow);
  } catch {
    return [];
  }
}

export function getDecisionById(
  projectId: string,
  decisionId: string,
  db?: Database,
): AgentDecisionRecord | null {
  const database = safeGetDb(db);
  if (!database) return null;

  try {
    const row = database.prepare(`
      SELECT * FROM agent_decisions WHERE project_id = ? AND id = ?
    `).get(projectId, decisionId);
    return row ? mapRow(row) : null;
  } catch {
    return null;
  }
}

/**
 * 检查当前是否被阻塞决策拦截。
 * 传入 chapterIndex 时，仅拦截 chapter_index IS NULL 或 chapter_index <= chapterIndex 的未决阻塞决策。
 */
export function getBlockingDecision(
  projectId: string,
  chapterIndex?: number,
  db?: Database,
): AgentDecisionRecord | null {
  const database = safeGetDb(db);
  if (!database) return null;

  try {
    const row = typeof chapterIndex === 'number' && Number.isFinite(chapterIndex)
      ? database.prepare(`
          SELECT * FROM agent_decisions
          WHERE project_id = ? AND status = 'pending' AND blocking = 1
            AND (chapter_index IS NULL OR chapter_index <= ?)
          ORDER BY COALESCE(chapter_index, 0) ASC, created_at ASC
          LIMIT 1
        `).get(projectId, chapterIndex)
      : database.prepare(`
          SELECT * FROM agent_decisions
          WHERE project_id = ? AND status = 'pending' AND blocking = 1
          ORDER BY COALESCE(chapter_index, 0) ASC, created_at ASC
          LIMIT 1
        `).get(projectId);
    return row ? mapRow(row) : null;
  } catch {
    return null;
  }
}

/**
 * 直接在指定 db 实例上更新或插入章节蓝图的 authorNotes（兼容单测内存 DB）
 */
function applyDirectiveToChapterBlueprint(
  database: Database,
  projectId: string,
  chapterIndex: number,
  directiveText: string,
  fallbackGoal?: string,
): void {
  const now = Date.now();
  const existing = database.prepare(`
    SELECT id, title, goal_json, author_notes, status
    FROM chapter_blueprints
    WHERE project_id = ? AND chapter_index = ?
  `).get(projectId, chapterIndex) as any;

  if (existing) {
    const oldNotes = String(existing.author_notes || '').trim();
    const mergedNotes = oldNotes.includes(directiveText)
      ? oldNotes
      : [oldNotes, directiveText].filter(Boolean).join('\n');

    let goalObj: Record<string, unknown> = {};
    try {
      goalObj = JSON.parse(existing.goal_json || '{}') || {};
    } catch {
      goalObj = {};
    }
    if (!goalObj.primary && fallbackGoal) {
      goalObj.primary = fallbackGoal;
    }

    const nextStatus = existing.status === 'committed' ? 'committed' : 'ready';
    database.prepare(`
      UPDATE chapter_blueprints
      SET author_notes = ?, goal_json = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(mergedNotes, JSON.stringify(goalObj), nextStatus, now, existing.id);
    return;
  }

  const id = randomUUID();
  const goalJson = JSON.stringify({ primary: fallbackGoal || '' });
  database.prepare(`
    INSERT INTO chapter_blueprints (
      id, project_id, chapter_index, title, goal_json,
      conflict, hook, scene_beats_json, state_delta_plan_json,
      acceptance_criteria_json, author_notes, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, '', '', '[]', '[]', '[]', ?, 'ready', ?, ?)
  `).run(
    id,
    projectId,
    chapterIndex,
    `第 ${chapterIndex} 章`,
    goalJson,
    directiveText,
    now,
    now,
  );
}

/**
 * 拍板解决剧情分叉：更新决策状态，并自动把选定方案的导演指令注入对应章节蓝图
 */
export function resolveDecision(
  projectId: string,
  decisionId: string,
  params: { optionId: string; note?: string },
  _userId: string,
  db?: Database,
): ResolveDecisionResult {
  const database = safeGetDb(db);
  if (!database) {
    throw new Error('Database not initialized');
  }

  const existing = getDecisionById(projectId, decisionId, database);
  if (!existing) {
    throw new Error('Decision not found');
  }
  if (existing.status !== 'pending') {
    throw new Error(`该决策已处理（当前状态: ${existing.status}）`);
  }

  const option = existing.options.find((o) => o.id === params.optionId);
  if (!option) {
    throw new Error(`未找到选项: ${params.optionId}`);
  }

  const resolvedAt = Date.now();
  const note = params.note?.trim() || '';

  database.prepare(`
    UPDATE agent_decisions
    SET status = 'resolved',
        chosen_option_id = ?,
        chosen_option_label = ?,
        resolution_note = ?,
        resolved_at = ?
    WHERE id = ? AND project_id = ?
  `).run(option.id, option.label, note || null, resolvedAt, decisionId, projectId);

  // 确定要写入蓝图的章节序号：优先使用决策指定章号，否则取项目 next_chapter_index
  let targetChapterIndex = existing.chapterIndex;
  if (!targetChapterIndex) {
    try {
      const stateRow = database.prepare('SELECT next_chapter_index FROM states WHERE project_id = ?')
        .get(projectId) as { next_chapter_index?: number } | undefined;
      if (stateRow?.next_chapter_index && Number(stateRow.next_chapter_index) > 0) {
        targetChapterIndex = Number(stateRow.next_chapter_index);
      }
    } catch {
      // ignore
    }
  }

  const appliedDirective = [
    `【总编拍板 · ${option.label}】${option.directive}`,
    note ? `补充批注：${note}` : '',
  ].filter(Boolean).join('\n');

  if (targetChapterIndex && targetChapterIndex > 0) {
    try {
      applyDirectiveToChapterBlueprint(
        database,
        projectId,
        targetChapterIndex,
        appliedDirective,
        option.description || option.label,
      );
    } catch (err) {
      console.warn('[AgentDecision] 写入章节蓝图失败（跳过）:', (err as Error).message);
    }
  }

  const updated = getDecisionById(projectId, decisionId, database)!;
  return {
    decision: updated,
    targetChapterIndex,
    appliedDirective,
  };
}

/**
 * 忽略/解除某条决策的阻塞状态
 */
export function dismissDecision(
  projectId: string,
  decisionId: string,
  db?: Database,
): AgentDecisionRecord {
  const database = safeGetDb(db);
  if (!database) {
    throw new Error('Database not initialized');
  }

  const existing = getDecisionById(projectId, decisionId, database);
  if (!existing) {
    throw new Error('Decision not found');
  }

  database.prepare(`
    UPDATE agent_decisions
    SET status = 'dismissed', resolved_at = ?
    WHERE id = ? AND project_id = ?
  `).run(Date.now(), decisionId, projectId);

  return getDecisionById(projectId, decisionId, database)!;
}

function buildDeterministicForkProposal(params: {
  chapterIndex: number;
  chapterTitle?: string;
  chapterGoal?: string;
  openLoops: string[];
  prompt?: string;
}): { title: string; summary: string; options: DecisionOption[] } {
  const { chapterIndex, chapterTitle, chapterGoal, openLoops, prompt } = params;
  const focusLoop = openLoops[0] || chapterGoal || '核心伏笔与主线冲突';
  const topicHint = prompt?.trim()
    ? `围绕总编指定议题「${prompt.trim()}」`
    : `围绕第 ${chapterIndex} 章${chapterTitle ? `《${chapterTitle}》` : ''}与「${focusLoop.slice(0, 28)}」`;

  return {
    title: `第 ${chapterIndex} 章剧情分叉拍板`,
    summary: `${topicHint}，请总编在以下两条走势中选择其一，拍板后将自动写入本章蓝图并解除流水线阻塞。`,
    options: [
      {
        id: 'opt-a',
        label: '方案 A · 暗线蓄势与底牌留白',
        impactTag: '留钩子 +1 线',
        impactTone: 'jade',
        description: `主角在本章暂不彻底摊牌，利用「${focusLoop.slice(0, 20)}」牵制对手，保留更强的中盘宿敌与反转空间。`,
        directive: `第 ${chapterIndex} 章采用蓄势分支：冲突升级但不彻底摊牌，保留关键对手与「${focusLoop.slice(0, 24)}」的后续悬念钩子。`,
      },
      {
        id: 'opt-b',
        label: '方案 B · 正面破局与高潮直推',
        impactTag: '节奏提速',
        impactTone: 'amber',
        description: '主角果断掀桌正面破局，当场清算当前障碍，爽感拉满并立即引出更高层级的幕后危机。',
        directive: `第 ${chapterIndex} 章采用破局分支：主角果断正面出手解决当前障碍并兑现阶段爽点，章末立刻切入更高层敌对势力反扑。`,
      },
    ],
  };
}

function extractChapterFromOutline(outlineJson: string | null | undefined, chapterIndex: number): {
  title?: string;
  goal?: string;
  volumeTitle?: string;
} {
  if (!outlineJson) return {};
  try {
    const parsed = JSON.parse(outlineJson);
    const volumes = Array.isArray(parsed?.volumes) ? parsed.volumes : [];
    for (const vol of volumes) {
      const chapters = Array.isArray(vol?.chapters) ? vol.chapters : [];
      for (const ch of chapters) {
        const idx = Number(ch?.index ?? ch?.chapterIndex);
        if (idx === chapterIndex) {
          const goal = typeof ch?.goal === 'string'
            ? ch.goal
            : ch?.goal?.primary || ch?.summary || ch?.hook || '';
          return {
            title: ch?.title ? String(ch.title) : undefined,
            goal: goal ? String(goal) : undefined,
            volumeTitle: vol?.title ? String(vol.title) : undefined,
          };
        }
      }
    }
  } catch {
    // ignore
  }
  return {};
}

/**
 * 推演并生成第 N 章剧情分叉决策卡（支持接入 LLM 与 Observability，无模型配置或出错时回退结构化模板）
 */
export async function proposePlotForkDecision(params: {
  projectId: string;
  chapterIndex: number;
  prompt?: string;
  aiConfig?: AIConfig | null;
  db?: Database;
}): Promise<AgentDecisionRecord> {
  const database = safeGetDb(params.db);
  if (!database) {
    throw new Error('Database not initialized');
  }

  const projectRow = database.prepare('SELECT id, name, bible FROM projects WHERE id = ?')
    .get(params.projectId) as { id: string; name: string; bible: string } | undefined;
  if (!projectRow) {
    throw new Error('Project not found');
  }

  const stateRow = database.prepare('SELECT rolling_summary, open_loops FROM states WHERE project_id = ?')
    .get(params.projectId) as { rolling_summary?: string; open_loops?: string } | undefined;
  const outlineRow = database.prepare('SELECT outline_json FROM outlines WHERE project_id = ?')
    .get(params.projectId) as { outline_json?: string } | undefined;

  let openLoops: string[] = [];
  try {
    const parsed = JSON.parse(stateRow?.open_loops || '[]');
    if (Array.isArray(parsed)) openLoops = parsed.map(String);
  } catch {
    openLoops = [];
  }

  const outlineChapter = extractChapterFromOutline(outlineRow?.outline_json, params.chapterIndex);

  let proposal = buildDeterministicForkProposal({
    chapterIndex: params.chapterIndex,
    chapterTitle: outlineChapter.title,
    chapterGoal: outlineChapter.goal,
    openLoops,
    prompt: params.prompt,
  });

  if (params.aiConfig && params.aiConfig.apiKey) {
    const observer = startAgentRun({
      projectId: params.projectId,
      chapterIndex: params.chapterIndex,
      taskType: 'plot_fork',
      runtime: 'direct_text',
      provider: params.aiConfig.provider,
      model: params.aiConfig.model,
      db: database,
    });
    const startedAt = Date.now();

    try {
      const system = `你是资深网文总编助手。请基于小说设定、近期摘要和当前章目标，设计 2 个有显著叙事差异的剧情分叉供总编拍板。
严格只输出 JSON 对象，格式如下：
{
  "title": "分叉议题标题（不超过22字）",
  "summary": "简述分叉核心矛盾（不超过60字）",
  "options": [
    {
      "id": "opt-a",
      "label": "方案 A · 简短名称",
      "impactTag": "如 追读 +14% 或 留作宿敌",
      "impactTone": "jade",
      "description": "该方案对后续3~10章的具体影响（30~55字）",
      "directive": "写入章节蓝图供正文Agent严格执行的导演指令（40~80字）"
    },
    {
      "id": "opt-b",
      "label": "方案 B · 简短名称",
      "impactTag": "如 节奏 +5 章 或 爽点直推",
      "impactTone": "amber",
      "description": "该方案对后续3~10章的具体影响（30~55字）",
      "directive": "写入章节蓝图供正文Agent严格执行的导演指令（40~80字）"
    }
  ]
}`;

      const prompt = [
        `【作品】${projectRow.name}`,
        `【设定摘录】${(projectRow.bible || '').slice(0, 800)}`,
        `【近期摘要】${(stateRow?.rolling_summary || '暂无').slice(0, 800)}`,
        `【未解伏笔】${openLoops.join('；') || '暂无'}`,
        `【目标章节】第 ${params.chapterIndex} 章${outlineChapter.title ? `《${outlineChapter.title}》` : ''}`,
        outlineChapter.goal ? `【大纲目标】${outlineChapter.goal}` : '',
        params.prompt ? `【总编关注点】${params.prompt}` : '',
      ].filter(Boolean).join('\n');

      const raw = await generateTextWithRetry(
        params.aiConfig,
        { system, prompt, temperature: 0.4, maxTokens: 900 },
        1,
        { phase: 'other' },
      );

      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed?.title && Array.isArray(parsed?.options) && parsed.options.length >= 2) {
          proposal = {
            title: String(parsed.title),
            summary: String(parsed.summary || proposal.summary),
            options: parseOptions(JSON.stringify(parsed.options.slice(0, 2))),
          };
        }
      }

      observer.recordSpan({
        spanType: 'llm_turn',
        name: 'propose_plot_fork',
        status: 'ok',
        durationMs: Date.now() - startedAt,
        outputPreview: proposal.title,
      });
      observer.finish({
        status: 'completed',
        turns: 1,
        durationMs: Date.now() - startedAt,
      });
    } catch (err) {
      const msg = (err as Error).message;
      observer.recordSpan({
        spanType: 'llm_turn',
        name: 'propose_plot_fork',
        status: 'error',
        durationMs: Date.now() - startedAt,
        errorMessage: msg,
      });
      observer.finish({
        status: 'completed',
        turns: 1,
        durationMs: Date.now() - startedAt,
        metadata: { fallbackTemplate: true, reason: msg },
      });
    }
  }

  return createDecision(
    {
      projectId: params.projectId,
      chapterIndex: params.chapterIndex,
      kind: 'plot_fork',
      title: proposal.title,
      summary: proposal.summary,
      options: proposal.options,
      blocking: true,
    },
    database,
  );
}
