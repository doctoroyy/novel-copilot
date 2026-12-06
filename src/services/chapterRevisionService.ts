/**
 * 章节修订与段落级 Diff 服务
 *
 * 负责计算修补前后的段落差异（LCS 算法），并持久化至本地 SQLite `chapter_revisions` 表，
 * 为总编终审抽屉提供红删绿增 Diff 对比及流水线自愈评分变化追踪。
 */

import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { getDb } from '../db/db.js';

export type RevisionType = 'draft' | 'self_repair' | 'manual_reject' | 'manual_edit';

export interface ParagraphDiffBlock {
  type: 'replace' | 'delete' | 'insert';
  /** 对应修订后（或删除位置）的段落序号，从 1 开始 */
  paragraphIndex: number;
  before?: string;
  after?: string;
}

export interface ChapterRevisionRecord {
  id: string;
  projectId: string;
  chapterIndex: number;
  revisionType: RevisionType;
  beforeText: string;
  afterText: string;
  beforeScore: number | null;
  afterScore: number | null;
  issues: string[];
  diff: ParagraphDiffBlock[];
  runId: string | null;
  cacheHitRate: number;
  estimatedCost: number;
  durationMs: number;
  createdAt: number;
}

export interface SaveChapterRevisionInput {
  projectId: string;
  chapterIndex: number;
  revisionType?: RevisionType;
  beforeText: string;
  afterText: string;
  beforeScore?: number | null;
  afterScore?: number | null;
  issues?: string[];
  diff?: ParagraphDiffBlock[];
  runId?: string | null;
  cacheHitRate?: number;
  estimatedCost?: number;
  durationMs?: number;
}

export interface LatestSelfRepairSummary {
  revisionId: string;
  chapterIndex: number;
  beforeScore: number | null;
  afterScore: number | null;
  diffBlocksCount: number;
  durationMs: number;
  createdAt: number;
}

function safeGetDb(db?: Database): Database | undefined {
  if (db) return db;
  try {
    return getDb();
  } catch {
    return undefined;
  }
}

function splitParagraphs(text: string): string[] {
  return (text || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function safeJsonParseArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapRow(row: any): ChapterRevisionRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    chapterIndex: Number(row.chapter_index),
    revisionType: (row.revision_type || 'self_repair') as RevisionType,
    beforeText: String(row.before_text || ''),
    afterText: String(row.after_text || ''),
    beforeScore: row.before_score !== null && row.before_score !== undefined ? Number(row.before_score) : null,
    afterScore: row.after_score !== null && row.after_score !== undefined ? Number(row.after_score) : null,
    issues: safeJsonParseArray<string>(row.issues_json).map(String),
    diff: safeJsonParseArray<ParagraphDiffBlock>(row.diff_json),
    runId: row.run_id ? String(row.run_id) : null,
    cacheHitRate: Number(row.cache_hit_rate) || 0,
    estimatedCost: Number(row.estimated_cost) || 0,
    durationMs: Number(row.duration_ms) || 0,
    createdAt: Number(row.created_at) || 0,
  };
}

/**
 * 基于 LCS 计算段落级差异，并将相邻删除与新增成对合并为 replace 块。
 * 若文本完全一致则返回空数组。
 */
export function computeParagraphDiff(beforeText: string, afterText: string): ParagraphDiffBlock[] {
  const before = splitParagraphs(beforeText);
  const after = splitParagraphs(afterText);

  if (before.length === 0 && after.length === 0) {
    return [];
  }

  const m = before.length;
  const n = after.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (before[i] === after[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  type RawOp =
    | { kind: 'equal'; beforeIdx: number; afterIdx: number }
    | { kind: 'delete'; text: string; afterIdx: number }
    | { kind: 'insert'; text: string; afterIdx: number };

  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (before[i] === after[j]) {
      ops.push({ kind: 'equal', beforeIdx: i, afterIdx: j });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'delete', text: before[i], afterIdx: j });
      i++;
    } else {
      ops.push({ kind: 'insert', text: after[j], afterIdx: j });
      j++;
    }
  }
  while (i < m) {
    ops.push({ kind: 'delete', text: before[i], afterIdx: j });
    i++;
  }
  while (j < n) {
    ops.push({ kind: 'insert', text: after[j], afterIdx: j });
    j++;
  }

  // 将连续的 delete / insert 段归并配对为 replace / delete / insert
  const blocks: ParagraphDiffBlock[] = [];
  let idx = 0;
  while (idx < ops.length) {
    const cur = ops[idx];
    if (cur.kind === 'equal') {
      idx++;
      continue;
    }

    const deletes: Array<{ text: string; afterIdx: number }> = [];
    const inserts: Array<{ text: string; afterIdx: number }> = [];

    while (idx < ops.length && ops[idx].kind !== 'equal') {
      const op = ops[idx];
      if (op.kind === 'delete') {
        deletes.push({ text: op.text, afterIdx: op.afterIdx });
      } else if (op.kind === 'insert') {
        inserts.push({ text: op.text, afterIdx: op.afterIdx });
      }
      idx++;
    }

    const paired = Math.min(deletes.length, inserts.length);
    for (let k = 0; k < paired; k++) {
      blocks.push({
        type: 'replace',
        paragraphIndex: inserts[k].afterIdx + 1,
        before: deletes[k].text,
        after: inserts[k].text,
      });
    }
    for (let k = paired; k < deletes.length; k++) {
      blocks.push({
        type: 'delete',
        paragraphIndex: deletes[k].afterIdx + 1,
        before: deletes[k].text,
      });
    }
    for (let k = paired; k < inserts.length; k++) {
      blocks.push({
        type: 'insert',
        paragraphIndex: inserts[k].afterIdx + 1,
        after: inserts[k].text,
      });
    }
  }

  return blocks;
}

/**
 * 持久化一条章节修订记录
 */
export function saveChapterRevision(
  input: SaveChapterRevisionInput,
  db?: Database,
): ChapterRevisionRecord {
  const database = safeGetDb(db);
  const id = randomUUID();
  const createdAt = Date.now();
  const revisionType: RevisionType = input.revisionType || 'self_repair';
  const diff = input.diff ?? computeParagraphDiff(input.beforeText, input.afterText);
  const issues = (input.issues || []).map(String);

  const record: ChapterRevisionRecord = {
    id,
    projectId: input.projectId,
    chapterIndex: input.chapterIndex,
    revisionType,
    beforeText: input.beforeText,
    afterText: input.afterText,
    beforeScore: input.beforeScore ?? null,
    afterScore: input.afterScore ?? null,
    issues,
    diff,
    runId: input.runId ?? null,
    cacheHitRate: Number(input.cacheHitRate) || 0,
    estimatedCost: Number(input.estimatedCost) || 0,
    durationMs: Math.max(0, Math.round(Number(input.durationMs) || 0)),
    createdAt,
  };

  if (database) {
    database.prepare(`
      INSERT INTO chapter_revisions (
        id, project_id, chapter_index, revision_type,
        before_text, after_text, before_score, after_score,
        issues_json, diff_json, run_id, cache_hit_rate,
        estimated_cost, duration_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.projectId,
      record.chapterIndex,
      record.revisionType,
      record.beforeText,
      record.afterText,
      record.beforeScore,
      record.afterScore,
      JSON.stringify(record.issues),
      JSON.stringify(record.diff),
      record.runId,
      record.cacheHitRate,
      record.estimatedCost,
      record.durationMs,
      record.createdAt,
    );
  }

  return record;
}

/**
 * 读取指定章节的所有修订历史（按时间倒序）
 */
export function listChapterRevisions(
  projectId: string,
  chapterIndex: number,
  db?: Database,
): ChapterRevisionRecord[] {
  const database = safeGetDb(db);
  if (!database) return [];

  try {
    const rows = database.prepare(`
      SELECT * FROM chapter_revisions
      WHERE project_id = ? AND chapter_index = ?
      ORDER BY created_at DESC
    `).all(projectId, chapterIndex) as any[];
    return rows.map(mapRow);
  } catch {
    // 兼容尚未迁移的旧库
    return [];
  }
}

/**
 * 批量获取项目下各章节最新一次 self_repair 摘要，供流水线看板使用
 */
export function getLatestSelfRepairMap(
  projectId: string,
  db?: Database,
): Map<number, LatestSelfRepairSummary> {
  const map = new Map<number, LatestSelfRepairSummary>();
  const database = safeGetDb(db);
  if (!database) return map;

  try {
    const rows = database.prepare(`
      SELECT id, chapter_index, before_score, after_score, diff_json, duration_ms, created_at
      FROM chapter_revisions
      WHERE project_id = ? AND revision_type = 'self_repair'
      ORDER BY created_at DESC
    `).all(projectId) as any[];

    for (const row of rows) {
      const chapterIndex = Number(row.chapter_index);
      if (map.has(chapterIndex)) continue;
      const diffArr = safeJsonParseArray<ParagraphDiffBlock>(row.diff_json);
      map.set(chapterIndex, {
        revisionId: String(row.id),
        chapterIndex,
        beforeScore: row.before_score !== null && row.before_score !== undefined ? Number(row.before_score) : null,
        afterScore: row.after_score !== null && row.after_score !== undefined ? Number(row.after_score) : null,
        diffBlocksCount: diffArr.length,
        durationMs: Number(row.duration_ms) || 0,
        createdAt: Number(row.created_at) || 0,
      });
    }
  } catch {
    // 兼容尚未迁移的旧库
  }

  return map;
}
