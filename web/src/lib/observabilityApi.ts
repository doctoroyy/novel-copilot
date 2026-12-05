export interface ObservabilitySummary {
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  successRate: number;
  avgTurns: number;
  avgToolCalls: number;
  avgDurationMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  avgCacheHitRate: number;
  totalCost: number;
  byTaskType: Record<string, { runs: number; successRate: number; avgDurationMs: number; cost: number }>;
  byModel: Record<string, { runs: number; tokens: number; cost: number; avgCacheHitRate: number }>;
  topErrors: Array<{ message: string; count: number }>;
}

export interface AgentRunRecord {
  id: string;
  projectId?: string;
  chapterIndex?: number;
  taskType: string;
  runtime: string;
  provider: string;
  model: string;
  contextPackageId?: string;
  promptHash?: string;
  status: 'running' | 'completed' | 'failed' | 'max_iterations' | 'cancelled';
  turns: number;
  toolCallsCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  cacheHitRate: number;
  estimatedCost: number;
  durationMs: number;
  errorMessage?: string;
  createdAt: number;
  finishedAt?: number;
}

export interface AgentSpanRecord {
  id: string;
  runId: string;
  seq: number;
  spanType: 'context_build' | 'llm_turn' | 'tool_call' | 'proposal_import' | 'post_process' | 'eval_gate';
  name: string;
  status: 'ok' | 'error';
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  durationMs: number;
  inputPreview?: string;
  outputPreview?: string;
  errorMessage?: string;
  createdAt: number;
}

export interface EvalCaseOutcome {
  caseId: string;
  caseName: string;
  category: string;
  passed: boolean;
  overallScore: number;
  deterministicScore: number;
  judgeScore?: number;
  dimensions: Record<string, number>;
  gateFailures: string[];
  issues: string[];
  agentRunId: string;
  inputTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  durationMs: number;
  outputPreview: string;
}

export interface RegressionSummary {
  baselineRunId: string;
  verdict: 'improved' | 'neutral' | 'regressed';
  passRateDelta: number;
  avgScoreDelta: number;
  tokenDeltaPct: number;
  latencyDeltaPct: number;
}

export interface EvalRunSummary {
  id: string;
  suiteName: string;
  label: string;
  mode: 'offline' | 'live' | 'hybrid';
  provider: string;
  model: string;
  promptVersion: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgScore: number;
  avgDurationMs: number;
  totalTokens: number;
  totalCost: number;
  baselineRunId?: string;
  regression?: RegressionSummary;
  createdAt: number;
}

export interface EvalRunDetail extends EvalRunSummary {
  cases: EvalCaseOutcome[];
}

export async function fetchObservabilitySummary(projectId?: string): Promise<ObservabilitySummary> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const res = await fetch(`/api/observability/summary${qs}`);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || '加载观测摘要失败');
  return data.summary;
}

export async function fetchAgentRuns(projectId?: string, limit = 40): Promise<AgentRunRecord[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (projectId) params.set('projectId', projectId);
  const res = await fetch(`/api/observability/runs?${params.toString()}`);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || '加载运行轨迹失败');
  return data.runs || [];
}

export async function fetchAgentRunDetail(runId: string): Promise<{
  run: AgentRunRecord;
  spans: AgentSpanRecord[];
  contextPackage?: unknown;
}> {
  const res = await fetch(`/api/observability/runs/${encodeURIComponent(runId)}`);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || '加载轨迹详情失败');
  return { run: data.run, spans: data.spans || [], contextPackage: data.contextPackage };
}

export async function fetchEvalRuns(limit = 20): Promise<EvalRunSummary[]> {
  const res = await fetch(`/api/observability/evals?limit=${limit}`);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || '加载评测记录失败');
  return data.runs || [];
}

export async function fetchEvalRunDetail(evalRunId: string): Promise<EvalRunDetail> {
  const res = await fetch(`/api/observability/evals/${encodeURIComponent(evalRunId)}`);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || '加载评测详情失败');
  return data.report;
}

export async function triggerEvalRun(options?: {
  mode?: 'offline' | 'live';
  label?: string;
}): Promise<EvalRunDetail> {
  const res = await fetch('/api/observability/evals/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: options?.mode || 'offline',
      label: options?.label || `ui-${new Date().toISOString().slice(11, 19)}`,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || '运行评测失败');
  return data.report;
}
