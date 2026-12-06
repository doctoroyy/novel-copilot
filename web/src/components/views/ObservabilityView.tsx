import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  XCircle,
  Clock,
  Coins,
  Cpu,
  Play,
  RefreshCw,
  FlaskConical,
  Layers,
  AlertTriangle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  fetchAgentRunDetail,
  fetchAgentRuns,
  fetchEvalRunDetail,
  fetchEvalRuns,
  fetchObservabilitySummary,
  triggerEvalRun,
  type AgentRunRecord,
  type AgentSpanRecord,
  type EvalRunDetail,
  type EvalRunSummary,
  type ObservabilitySummary,
} from '@/lib/observabilityApi';

interface ObservabilityViewProps {
  projectId?: string;
}

export function ObservabilityView({ projectId }: ObservabilityViewProps) {
  const [section, setSection] = useState<'traces' | 'evals'>('traces');
  const [scopeAll, setScopeAll] = useState(true);
  const [loading, setLoading] = useState(false);
  const [runningEval, setRunningEval] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [summary, setSummary] = useState<ObservabilitySummary | null>(null);
  const [runs, setRuns] = useState<AgentRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedSpans, setSelectedSpans] = useState<AgentSpanRecord[]>([]);

  const [evalRuns, setEvalRuns] = useState<EvalRunSummary[]>([]);
  const [selectedEvalDetail, setSelectedEvalDetail] = useState<EvalRunDetail | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const targetProject = scopeAll ? undefined : projectId;
    try {
      const [sum, runList, evalList] = await Promise.all([
        fetchObservabilitySummary(targetProject),
        fetchAgentRuns(targetProject, 40),
        fetchEvalRuns(20),
      ]);
      setSummary(sum);
      setRuns(runList);
      setEvalRuns(evalList);
      if (runList.length > 0 && !selectedRunId) {
        setSelectedRunId(runList[0].id);
      }
      if (evalList.length > 0 && !selectedEvalDetail) {
        const detail = await fetchEvalRunDetail(evalList[0].id);
        setSelectedEvalDetail(detail);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [projectId, scopeAll, selectedRunId, selectedEvalDetail]);

  useEffect(() => {
    void loadAll();
  }, [scopeAll, projectId]);

  useEffect(() => {
    if (!selectedRunId) {
      setSelectedSpans([]);
      return;
    }
    fetchAgentRunDetail(selectedRunId)
      .then((detail) => setSelectedSpans(detail.spans))
      .catch(() => setSelectedSpans([]));
  }, [selectedRunId]);

  const handleRunOfflineEval = async () => {
    setRunningEval(true);
    setError(null);
    try {
      const report = await triggerEvalRun({ mode: 'offline' });
      setSelectedEvalDetail(report);
      setSection('evals');
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunningEval(false);
    }
  };

  const handleSelectEval = async (id: string) => {
    try {
      const detail = await fetchEvalRunDetail(id);
      setSelectedEvalDetail(detail);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="p-2 lg:p-4 max-w-7xl mx-auto space-y-5 w-full">
      {/* Top Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="atelier-serif text-xl font-bold tracking-tight flex items-center gap-2">
            <Activity className="h-5 w-5" style={{ color: 'var(--at-jade)' }} />
            Agent 观测与评测台
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            追踪每次 Agent 运行的轮次、工具调用、Prompt 缓存命中与成本，并用黄金评测集防回归。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/30">
            <button
              type="button"
              onClick={() => setSection('traces')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                section === 'traces' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              运行轨迹 ({runs.length})
            </button>
            <button
              type="button"
              onClick={() => setSection('evals')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                section === 'evals' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              评测基准 ({evalRuns.length})
            </button>
          </div>

          {projectId && (
            <Button
              variant="outline"
              size="sm"
              className="text-xs"
              onClick={() => setScopeAll((prev) => !prev)}
            >
              {scopeAll ? '范围：全局' : '范围：当前项目'}
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            className="text-xs gap-1.5"
            onClick={() => void loadAll()}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </Button>

          <Button
            size="sm"
            className="text-xs gap-1.5"
            onClick={() => void handleRunOfflineEval()}
            disabled={runningEval}
          >
            <Play className="h-3.5 w-3.5" />
            {runningEval ? '评测中...' : '运行离线基准评测'}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Layers className="h-3.5 w-3.5" /> 总运行 / 成功率
            </div>
            <div className="text-xl font-bold mt-1">
              {summary?.totalRuns ?? 0}
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 ml-2">
                {summary ? `${Math.round(summary.successRate * 100)}%` : '—'}
              </span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Cpu className="h-3.5 w-3.5" /> 平均轮次 / 工具
            </div>
            <div className="text-xl font-bold mt-1">
              {summary?.avgTurns ?? 0}
              <span className="text-xs font-normal text-muted-foreground ml-1.5">
                轮 · {summary?.avgToolCalls ?? 0} 工具
              </span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] text-muted-foreground flex items-center gap-1">
              <FlaskConical className="h-3.5 w-3.5" /> Prompt 缓存命中
            </div>
            <div className="text-xl font-bold mt-1">
              {summary ? `${Math.round(summary.avgCacheHitRate * 100)}%` : '0%'}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" /> 平均耗时
            </div>
            <div className="text-xl font-bold mt-1">
              {summary ? `${(summary.avgDurationMs / 1000).toFixed(2)}s` : '0s'}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Coins className="h-3.5 w-3.5" /> 累计估算成本
            </div>
            <div className="text-xl font-bold mt-1 font-mono">
              ${(summary?.totalCost ?? 0).toFixed(4)}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Main Content Split */}
      {section === 'traces' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Runs List */}
          <Card className="lg:col-span-5">
            <CardHeader className="py-3 px-4 border-b border-border">
              <CardTitle className="text-sm">近期 Agent 运行记录</CardTitle>
            </CardHeader>
            <CardContent className="p-0 max-h-[540px] overflow-y-auto divide-y divide-border">
              {runs.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  暂无运行记录。点击右上角「运行离线基准评测」或生成一章即可产生全链路 Trace。
                </div>
              ) : (
                runs.map((run) => {
                  const active = run.id === selectedRunId;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => setSelectedRunId(run.id)}
                      className={`w-full text-left px-4 py-3 transition-colors hover:bg-muted/40 ${
                        active ? 'bg-primary/5 border-l-2 border-l-primary' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {run.status === 'completed' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 text-destructive shrink-0" />
                          )}
                          <span className="text-xs font-medium truncate">
                            {run.taskType}
                            {run.chapterIndex ? ` · 第${run.chapterIndex}章` : ''}
                          </span>
                        </div>
                        <Badge variant="secondary" className="text-[10px] font-mono shrink-0">
                          {run.turns} 轮
                        </Badge>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="truncate font-mono">{run.model}</span>
                        <span>
                          {run.inputTokens + run.outputTokens} tok · 缓存 {Math.round(run.cacheHitRate * 100)}%
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </CardContent>
          </Card>

          {/* Span Timeline */}
          <Card className="lg:col-span-7">
            <CardHeader className="py-3 px-4 border-b border-border">
              <CardTitle className="text-sm">Span 执行时间线</CardTitle>
            </CardHeader>
            <CardContent className="p-4 max-h-[540px] overflow-y-auto space-y-2.5">
              {selectedSpans.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  选择左侧任意一次运行，查看上下文构建、每轮模型推理与工具调用详情。
                </div>
              ) : (
                selectedSpans.map((span) => (
                  <div
                    key={span.id}
                    className="rounded-lg border border-border bg-muted/20 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={span.status === 'ok' ? 'secondary' : 'destructive'} className="text-[10px]">
                          #{span.seq} {span.spanType}
                        </Badge>
                        <span className="text-xs font-semibold font-mono">{span.name}</span>
                      </div>
                      <span className="text-[11px] text-muted-foreground font-mono">
                        {span.durationMs}ms
                        {span.inputTokens + span.outputTokens > 0
                          ? ` · in:${span.inputTokens} out:${span.outputTokens} cache:${span.cacheReadTokens}`
                          : ''}
                      </span>
                    </div>
                    {span.inputPreview && (
                      <div className="text-[11px] text-muted-foreground bg-background/70 rounded p-2 font-mono break-all">
                        IN: {span.inputPreview}
                      </div>
                    )}
                    {span.outputPreview && (
                      <div className="text-[11px] text-foreground/80 bg-background/70 rounded p-2 font-mono break-all">
                        OUT: {span.outputPreview}
                      </div>
                    )}
                    {span.errorMessage && (
                      <div className="text-[11px] text-destructive bg-destructive/10 rounded p-2 font-mono">
                        ERR: {span.errorMessage}
                      </div>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Eval Runs History */}
          <Card className="lg:col-span-4">
            <CardHeader className="py-3 px-4 border-b border-border">
              <CardTitle className="text-sm">评测历史 & 回归趋势</CardTitle>
            </CardHeader>
            <CardContent className="p-0 max-h-[540px] overflow-y-auto divide-y divide-border">
              {evalRuns.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  尚无评测基线。点击「运行离线基准评测」建立首份黄金基线。
                </div>
              ) : (
                evalRuns.map((ev) => {
                  const active = selectedEvalDetail?.id === ev.id;
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => void handleSelectEval(ev.id)}
                      className={`w-full text-left px-4 py-3 transition-colors hover:bg-muted/40 ${
                        active ? 'bg-primary/5 border-l-2 border-l-primary' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{ev.label}</span>
                        <Badge
                          variant={ev.passRate === 1 ? 'secondary' : 'destructive'}
                          className="text-[10px]"
                        >
                          {ev.passedCases}/{ev.totalCases} · {ev.avgScore}分
                        </Badge>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>{ev.mode} · {ev.model}</span>
                        {ev.regression && (
                          <span
                            className={
                              ev.regression.verdict === 'improved'
                                ? 'text-emerald-600 font-medium'
                                : ev.regression.verdict === 'regressed'
                                ? 'text-destructive font-medium'
                                : ''
                            }
                          >
                            {ev.regression.verdict.toUpperCase()} ({ev.regression.avgScoreDelta >= 0 ? '+' : ''}
                            {ev.regression.avgScoreDelta})
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </CardContent>
          </Card>

          {/* Eval Case Breakdown */}
          <Card className="lg:col-span-8">
            <CardHeader className="py-3 px-4 border-b border-border">
              <CardTitle className="text-sm">
                {selectedEvalDetail
                  ? `${selectedEvalDetail.suiteName} · ${selectedEvalDetail.label}（均分 ${selectedEvalDetail.avgScore}/100）`
                  : '用例评分明细'}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 max-h-[540px] overflow-y-auto space-y-3">
              {!selectedEvalDetail ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  选择左侧评测记录或点击「运行离线基准评测」查看 5 大网文场景的门禁与维度得分。
                </div>
              ) : (
                selectedEvalDetail.cases.map((c) => (
                  <div key={c.caseId} className="rounded-lg border border-border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {c.passed ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                        ) : (
                          <XCircle className="h-4 w-4 text-destructive shrink-0" />
                        )}
                        <span className="text-xs font-semibold">{c.caseName}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {c.category}
                        </Badge>
                      </div>
                      <span className="text-xs font-bold font-mono">{c.overallScore} / 100</span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(c.dimensions).map(([dim, score]) => (
                        <span
                          key={dim}
                          className="rounded bg-muted px-2 py-0.5 text-[10px] font-mono text-muted-foreground"
                        >
                          {dim}: {score}
                        </span>
                      ))}
                    </div>

                    {c.gateFailures.length > 0 && (
                      <div className="rounded bg-destructive/10 p-2 text-[11px] text-destructive">
                        门禁失败：{c.gateFailures.join('；')}
                      </div>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
