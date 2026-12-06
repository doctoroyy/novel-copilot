import type { AgentRunRecord, AgentSpanRecord } from './observabilityApi';

export type PipelineStage = 'blueprint' | 'drafting' | 'qc' | 'review' | 'committed';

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
  kind: 'plot_fork' | 'style_pivot' | 'vault_conflict' | 'qc_escalation';
  title: string;
  summary: string;
  options: DecisionOption[];
  status: 'pending' | 'resolved' | 'dismissed';
  blocking: boolean;
  chosenOptionId: string | null;
  chosenOptionLabel: string | null;
  resolutionNote: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface ParagraphDiffBlock {
  type: 'replace' | 'delete' | 'insert';
  paragraphIndex: number;
  before?: string;
  after?: string;
}

export interface ChapterRevisionRecord {
  id: string;
  projectId: string;
  chapterIndex: number;
  revisionType: 'draft' | 'self_repair' | 'manual_reject' | 'manual_edit';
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

export interface PipelineChapterCard {
  chapterIndex: number;
  title: string;
  goal: string;
  stage: PipelineStage;
  wordCount: number;
  qcScore?: number;
  beforeQcScore?: number;
  passedQc?: boolean;
  selfRepaired?: boolean;
  diffBlocksCount?: number;
  revisionId?: string;
  sceneBeatsCount: number;
  estimatedCost: number;
  cacheHitRate: number;
  turns: number;
  statusLabel: string;
  progressPct?: number;
  latestRunId?: string;
  updatedAt: number;
}

export interface ChiefEditorDecision {
  id: string;
  kind: 'plot_fork' | 'chapter_approval' | 'qc_repair' | 'vault_extract';
  chapterIndex?: number;
  title: string;
  summary: string;
  badge: string;
  severity: 'red' | 'jade' | 'amber';
  meta: string;
  proposalId?: string;
  decisionId?: string;
  blocking?: boolean;
  options?: DecisionOption[];
  hasDiff?: boolean;
  beforeQcScore?: number;
  afterQcScore?: number;
  diffBlocksCount?: number;
}

export interface PipelineBoardData {
  projectId: string;
  projectName: string;
  writtenCount: number;
  totalChapters: number;
  nextChapterIndex: number;
  minChapterWords: number;
  activeTask: {
    id: number;
    task_type: string;
    target_count: number;
    start_chapter: number;
    current_progress: number;
    current_message: string | null;
    status: string;
  } | null;
  blockingDecision: AgentDecisionRecord | null;
  lanes: Record<PipelineStage, PipelineChapterCard[]>;
  decisions: ChiefEditorDecision[];
  telemetry: {
    totalRuns: number;
    successRate: number;
    avgCacheHitRate: number;
    avgCost: number;
    totalCost: number;
    evalAvgScore: number | null;
    evalPassText: string | null;
  };
  latestRun: AgentRunRecord | null;
}

export interface ChapterInspectionData {
  projectId: string;
  chapterIndex: number;
  title: string;
  content: string;
  wordCount: number;
  blueprint: {
    title: string;
    goal: { primary?: string; secondary?: string };
    conflict: string;
    hook: string;
    sceneBeats: Array<{ id?: string; summary: string; action?: string; emotion?: string }>;
    authorNotes: string;
    status: string;
  } | null;
  qc: {
    score: number;
    passed: boolean;
    details: any;
  } | null;
  revisions: ChapterRevisionRecord[];
  run: AgentRunRecord | null;
  spans: AgentSpanRecord[];
  contextPackage: any | null;
}

export interface DispatchMissionResult {
  action: 'outline' | 'propose_fork' | 'generate_chapters' | 'blocked';
  count?: number;
  targetChapter?: number;
  regenerate?: boolean;
  customPrompt?: string;
  directiveApplied?: boolean;
  decision?: AgentDecisionRecord;
  blockedBy?: AgentDecisionRecord;
  message: string;
}

export async function fetchPipelineBoard(projectId: string): Promise<PipelineBoardData> {
  const res = await fetch(`/api/pipeline/${encodeURIComponent(projectId)}/board`);
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '加载生产流水线失败');
  }
  return data.board;
}

export async function fetchChapterInspection(
  projectId: string,
  chapterIndex: number,
): Promise<ChapterInspectionData> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/chapters/${chapterIndex}/inspect`,
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '加载章节终审详情失败');
  }
  return data.inspection;
}

export async function approvePipelineChapter(
  projectId: string,
  chapterIndex: number,
): Promise<void> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/chapters/${chapterIndex}/approve`,
    { method: 'POST' },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '批准定稿失败');
  }
}

export async function rejectPipelineChapter(
  projectId: string,
  chapterIndex: number,
  note: string,
): Promise<void> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/chapters/${chapterIndex}/reject`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note }),
    },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '打回重修失败');
  }
}

export async function dispatchChiefEditorMission(
  projectId: string,
  instruction: string,
): Promise<DispatchMissionResult> {
  const res = await fetch(`/api/pipeline/${encodeURIComponent(projectId)}/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instruction }),
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '解析总编指令失败');
  }
  return data as DispatchMissionResult;
}

export async function proposePlotForkDecision(
  projectId: string,
  params?: { chapterIndex?: number; prompt?: string; useAi?: boolean },
): Promise<AgentDecisionRecord> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/decisions/propose`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params || {}),
    },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '推演剧情分叉失败');
  }
  return data.decision;
}

export async function resolvePlotForkDecision(
  projectId: string,
  decisionId: string,
  optionId: string,
  note?: string,
): Promise<{ decision: AgentDecisionRecord; targetChapterIndex: number | null; appliedDirective: string }> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/decisions/${encodeURIComponent(decisionId)}/resolve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ optionId, note }),
    },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '拍板剧情分叉失败');
  }
  return data;
}

export async function dismissPlotForkDecision(
  projectId: string,
  decisionId: string,
): Promise<void> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/decisions/${encodeURIComponent(decisionId)}/dismiss`,
    { method: 'POST' },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '解除阻塞失败');
  }
}

export async function triggerChapterSelfRepair(
  projectId: string,
  chapterIndex: number,
): Promise<{ revision: ChapterRevisionRecord; beforeScore: number; afterScore: number }> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/chapters/${chapterIndex}/self-repair`,
    { method: 'POST' },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '触发 AI 自愈修补失败');
  }
  return data;
}
