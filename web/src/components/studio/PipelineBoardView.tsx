import { ShieldCheck, Sparkles, CheckCircle2, ArrowRight, GitBranch, Loader2 } from 'lucide-react';
import type {
  ChiefEditorDecision,
  PipelineBoardData,
  PipelineChapterCard,
  PipelineStage,
} from '@/lib/pipelineApi';
import type { InspectSheetTab } from './ChapterInspectSheet';

interface PipelineBoardViewProps {
  board: PipelineBoardData;
  onInspectChapter: (chapterIndex: number, initialTab?: InspectSheetTab) => void;
  onApproveChapter: (chapterIndex: number) => void;
  onResolveDecision: (decisionId: string, optionId: string, continueGeneration?: boolean) => void;
  onDismissDecision: (decisionId: string) => void;
  onProposeFork: () => void;
  proposingFork?: boolean;
  resolvingDecisionId?: string | null;
  onOpenVault: () => void;
  onStartNextChapter: () => void;
}

const STAGES: Array<{ id: PipelineStage; idx: string; label: string; emptyHint: string }> = [
  { id: 'blueprint', idx: '01', label: '规划与蓝图', emptyHint: '暂无待规划章节\n可从顶部下发大纲或新章任务' },
  { id: 'drafting', idx: '02', label: 'Agent 起草', emptyHint: '当前无运行中起草任务\n在顶部输入指令即可启动' },
  { id: 'qc', idx: '03', label: '自动质检自愈', emptyHint: '低于 82 分的草稿\n会自动触发 1 轮高缓存自愈' },
  { id: 'review', idx: '04', label: '待总编验收', emptyHint: '所有已完成章节均已验收' },
  { id: 'committed', idx: '05', label: '已定稿入库', emptyHint: '批准定稿后的章节\n将在此沉淀长期记忆' },
];

function toneStyles(tone: string) {
  if (tone === 'jade') return { bg: 'var(--at-jade-soft)', fg: 'var(--at-jade)' };
  if (tone === 'red') return { bg: 'var(--at-vermilion-soft)', fg: 'var(--at-vermilion)' };
  if (tone === 'cobalt') return { bg: 'var(--at-cobalt-soft)', fg: 'var(--at-cobalt)' };
  return { bg: 'var(--at-amber-soft)', fg: 'var(--at-amber)' };
}

function ScoreRing({ score }: { score: number }) {
  const dash = Math.round((Math.min(100, Math.max(0, score)) / 100) * 50);
  const color = score >= 82 ? 'var(--at-jade)' : 'var(--at-vermilion)';
  return (
    <span className="inline-flex items-center gap-1.5 atelier-mono text-[11px] font-bold" style={{ color }}>
      <svg width="16" height="16" viewBox="0 0 20 20">
        <circle cx="10" cy="10" r="8" fill="none" stroke="var(--at-border-strong)" strokeWidth="2.2" />
        <circle
          cx="10"
          cy="10"
          r="8"
          fill="none"
          stroke={color}
          strokeWidth="2.2"
          strokeDasharray={`${dash} 50`}
          transform="rotate(-90 10 10)"
        />
      </svg>
      {score}
    </span>
  );
}

export function PipelineBoardView({
  board,
  onInspectChapter,
  onApproveChapter,
  onResolveDecision,
  onDismissDecision,
  onProposeFork,
  proposingFork,
  resolvingDecisionId,
  onOpenVault,
  onStartNextChapter,
}: PipelineBoardViewProps) {
  const renderCard = (card: PipelineChapterCard) => {
    const isRunning = card.stage === 'drafting';
    const isReview = card.stage === 'review';

    return (
      <div
        key={`${card.stage}-${card.chapterIndex}`}
        onClick={() => onInspectChapter(card.chapterIndex, card.selfRepaired && card.diffBlocksCount ? 'diff' : 'prose')}
        className={`atelier-ch-card ${isRunning ? 'running' : ''} ${isReview ? 'review-ready' : ''}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="atelier-mono text-[10.5px] font-bold tracking-wider"
            style={{ color: 'var(--at-ink-3)' }}
          >
            CH.{String(card.chapterIndex).padStart(3, '0')}
          </span>
          {card.qcScore !== undefined && card.stage !== 'drafting' ? (
            <div className="flex items-center gap-1.5">
              {card.selfRepaired && card.beforeQcScore != null && (
                <span
                  className="atelier-mono text-[10px] px-1.5 py-0.5 rounded"
                  style={{ background: 'var(--at-jade-soft)', color: 'var(--at-jade)' }}
                >
                  {card.beforeQcScore}→{card.qcScore}
                </span>
              )}
              <ScoreRing score={card.qcScore} />
            </div>
          ) : (
            <span
              className="atelier-mono text-[10px] font-semibold px-2 py-0.5 rounded-full"
              style={{
                background:
                  card.stage === 'drafting'
                    ? 'var(--at-cobalt-soft)'
                    : card.stage === 'qc'
                    ? 'var(--at-vermilion-soft)'
                    : card.stage === 'committed'
                    ? 'var(--at-jade-soft)'
                    : 'var(--at-card-subtle)',
                color:
                  card.stage === 'drafting'
                    ? 'var(--at-cobalt)'
                    : card.stage === 'qc'
                    ? 'var(--at-vermilion)'
                    : card.stage === 'committed'
                    ? 'var(--at-jade)'
                    : 'var(--at-ink-2)',
              }}
            >
              {card.statusLabel}
            </span>
          )}
        </div>

        <div
          className="atelier-serif text-[14.5px] font-bold leading-snug"
          style={{ color: 'var(--at-ink-1)' }}
        >
          {card.title}
        </div>

        <div
          className="text-[11.5px] leading-relaxed line-clamp-2"
          style={{ color: 'var(--at-ink-2)' }}
        >
          {card.goal}
        </div>

        {isRunning && (
          <div className="atelier-shimmer-bar">
            <div
              className="atelier-shimmer-fill"
              style={{ width: `${card.progressPct ?? 62}%` }}
            />
          </div>
        )}

        <div
          className="flex items-center justify-between pt-2 mt-0.5 atelier-mono text-[10.5px]"
          style={{
            borderTop: '1px solid var(--at-border)',
            color: 'var(--at-ink-3)',
          }}
        >
          <span>
            {card.wordCount > 0
              ? `${card.wordCount.toLocaleString()} 字`
              : card.sceneBeatsCount > 0
              ? `${card.sceneBeatsCount} 场景节拍`
              : '待起草'}
          </span>
          <span>
            {card.selfRepaired && card.diffBlocksCount
              ? `Diff ${card.diffBlocksCount}`
              : card.estimatedCost > 0
              ? `$${card.estimatedCost.toFixed(4)}`
              : card.stage === 'committed'
              ? '记忆已同步'
              : '点击终审'}
          </span>
        </div>
      </div>
    );
  };

  const renderDecision = (dec: ChiefEditorDecision, idx: number) => {
    const decisionId = dec.decisionId || dec.id;
    const isResolving = resolvingDecisionId === decisionId;

    return (
      <div key={dec.id} className={`atelier-decision-card ${dec.severity}`}>
        <div
          className="flex items-center justify-between atelier-mono text-[10px] tracking-widest uppercase"
          style={{ color: 'var(--at-ink-3)' }}
        >
          <span>
            DECISION 0{idx + 1} ·{' '}
            {dec.kind === 'plot_fork'
              ? '剧情分叉推演'
              : dec.kind === 'vault_extract'
              ? 'VAULT 变更'
              : dec.kind === 'qc_repair'
              ? '质检门禁拦截'
              : '终审放行'}
          </span>
          <span
            className="px-2 py-0.5 rounded-full font-semibold"
            style={{
              background:
                dec.severity === 'jade'
                  ? 'var(--at-jade-soft)'
                  : dec.severity === 'amber'
                  ? 'var(--at-amber-soft)'
                  : 'var(--at-vermilion-soft)',
              color:
                dec.severity === 'jade'
                  ? 'var(--at-jade)'
                  : dec.severity === 'amber'
                  ? 'var(--at-amber)'
                  : 'var(--at-vermilion)',
            }}
          >
            {dec.badge}
          </span>
        </div>

        <div className="atelier-serif text-[15.5px] font-bold" style={{ color: 'var(--at-ink-1)' }}>
          {dec.title}
        </div>

        <p className="text-xs leading-relaxed" style={{ color: 'var(--at-ink-2)' }}>
          {dec.summary}
        </p>

        {dec.kind === 'plot_fork' && dec.options && dec.options.length > 0 ? (
          <div className="space-y-2.5 mt-auto">
            <div className="atelier-fork-grid">
              {dec.options.map((opt) => {
                const tone = toneStyles(opt.impactTone);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isResolving}
                    onClick={() => onResolveDecision(decisionId, opt.id, true)}
                    className="atelier-fork-opt"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold" style={{ color: 'var(--at-ink-1)' }}>
                        {opt.label}
                      </span>
                      <span
                        className="atelier-mono text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                        style={{ background: tone.bg, color: tone.fg }}
                      >
                        {opt.impactTag}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--at-ink-2)' }}>
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between pt-0.5">
              <span className="atelier-mono text-[10.5px]" style={{ color: 'var(--at-ink-3)' }}>
                {isResolving ? '正在注入蓝图并解阻…' : dec.meta}
              </span>
              <button
                type="button"
                disabled={isResolving}
                onClick={() => onDismissDecision(decisionId)}
                className="text-[11px] hover:underline"
                style={{ color: 'var(--at-ink-3)' }}
              >
                暂不采用并解除阻塞
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 pt-1 mt-auto">
            <span className="atelier-mono text-[10.5px]" style={{ color: 'var(--at-ink-3)' }}>
              {dec.meta}
            </span>
            <div className="flex items-center gap-2">
              {dec.kind === 'vault_extract' ? (
                <button
                  type="button"
                  onClick={onOpenVault}
                  className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  style={{
                    background: 'var(--at-card-subtle)',
                    border: '1px solid var(--at-border-strong)',
                    color: 'var(--at-ink-1)',
                  }}
                >
                  前往资料库确认 <ArrowRight className="h-3 w-3" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      dec.chapterIndex &&
                      onInspectChapter(
                        dec.chapterIndex,
                        dec.hasDiff || dec.kind === 'qc_repair' ? 'diff' : 'prose',
                      )
                    }
                    className="rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                    style={{
                      background: 'var(--at-card-subtle)',
                      border: '1px solid var(--at-border-strong)',
                      color: 'var(--at-ink-1)',
                    }}
                  >
                    {dec.hasDiff ? '审阅 Diff' : dec.kind === 'qc_repair' ? '查看并自愈' : '审阅正文'}
                  </button>
                  {dec.kind === 'chapter_approval' && dec.chapterIndex && (
                    <button
                      type="button"
                      onClick={() => onApproveChapter(dec.chapterIndex!)}
                      className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                      style={{ background: 'var(--at-jade)' }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      批准定稿
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5 flex-1 min-h-0">
      {/* Section 1: Chief Editor Decisions */}
      <section>
        <div className="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[13.5px] font-bold" style={{ color: 'var(--at-ink-1)' }}>
              待总编拍板
            </h2>
            <span
              className="atelier-mono text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full"
              style={{
                background: board.decisions.length > 0 ? 'var(--at-vermilion-soft)' : 'var(--at-jade-soft)',
                color: board.decisions.length > 0 ? 'var(--at-vermilion)' : 'var(--at-jade)',
              }}
            >
              {board.decisions.length > 0 ? `${board.decisions.length} 项待决策` : '全部已清零'}
            </span>
            <span className="text-xs hidden md:inline" style={{ color: 'var(--at-ink-3)' }}>
              你只做方向决策与终审验收，其余环节由 Agent 自主推进
            </span>
          </div>

          <button
            type="button"
            disabled={proposingFork}
            onClick={onProposeFork}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
            style={{
              background: 'var(--at-card)',
              border: '1px solid var(--at-border-strong)',
              color: 'var(--at-ink-1)',
            }}
          >
            {proposingFork ? <Loader2 className="h-3 w-3 animate-spin" /> : <GitBranch className="h-3 w-3" />}
            推演第 {board.nextChapterIndex} 章分叉
          </button>
        </div>

        {board.decisions.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {board.decisions.slice(0, 2).map((d, i) => renderDecision(d, i))}
          </div>
        ) : (
          <div
            className="rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3"
            style={{
              background: 'var(--at-card)',
              border: '1px solid var(--at-border)',
              boxShadow: 'var(--at-shadow-xs)',
            }}
          >
            <div className="flex items-center gap-3">
              <Sparkles className="h-4 w-4" style={{ color: 'var(--at-jade)' }} />
              <div className="text-xs" style={{ color: 'var(--at-ink-2)' }}>
                当前没有阻塞流水线的审批项。可以直接在顶部下发总编指令，或推进下一章（第 {board.nextChapterIndex} 章）。
              </div>
            </div>
            <button
              type="button"
              onClick={onStartNextChapter}
              className="rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white"
              style={{ background: 'var(--at-ink-1)' }}
            >
              启动第 {board.nextChapterIndex} 章自主起草
            </button>
          </div>
        )}
      </section>

      {/* Section 2: 5-Stage Autonomous Production Pipeline */}
      <section className="flex flex-col flex-1 min-h-0">
        <div className="flex items-baseline justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[13.5px] font-bold" style={{ color: 'var(--at-ink-1)' }}>
              连载自动生产流水线
            </h2>
            <span
              className="atelier-mono text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full"
              style={{
                background: board.blockingDecision
                  ? 'var(--at-vermilion-soft)'
                  : board.activeTask
                  ? 'var(--at-cobalt-soft)'
                  : 'var(--at-card-subtle)',
                color: board.blockingDecision
                  ? 'var(--at-vermilion)'
                  : board.activeTask
                  ? 'var(--at-cobalt)'
                  : 'var(--at-ink-2)',
              }}
            >
              {board.blockingDecision
                ? '分叉阻塞等待拍板'
                : board.activeTask
                ? 'Agent 自主运转中'
                : '就绪待命'}
            </span>
          </div>
          <span className="text-xs hidden lg:inline" style={{ color: 'var(--at-ink-3)' }}>
            点击任意章节卡片滑出「总编终审抽屉」查看正文、自愈 Diff、8 维质检与 Span 轨迹
          </span>
        </div>

        <div className="atelier-pipeline-wrap">
          {STAGES.map((stage) => {
            const items = board.lanes[stage.id] || [];
            return (
              <div key={stage.id} className="atelier-stage-col">
                <div className="atelier-stage-head">
                  <span className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--at-ink-1)' }}>
                    <span className="atelier-mono text-[10.5px]" style={{ color: 'var(--at-ink-3)' }}>
                      {stage.idx}
                    </span>
                    {stage.label}
                  </span>
                  <span
                    className="atelier-mono text-[11px] px-2 py-0.5 rounded-full"
                    style={{
                      background: 'var(--at-card-subtle)',
                      border: '1px solid var(--at-border)',
                      color: 'var(--at-ink-2)',
                    }}
                  >
                    {items.length}
                  </span>
                </div>

                <div className="p-3 flex flex-col gap-2.5 flex-1 overflow-y-auto max-h-[540px]">
                  {items.length === 0 ? (
                    <div
                      className="flex-1 rounded-xl border border-dashed flex flex-col items-center justify-center text-center p-5 gap-2"
                      style={{
                        borderColor: 'var(--at-border-strong)',
                        color: 'var(--at-ink-3)',
                      }}
                    >
                      <ShieldCheck className="h-4 w-4 opacity-50" />
                      <span className="text-[11px] whitespace-pre-line leading-relaxed">
                        {stage.emptyHint}
                      </span>
                    </div>
                  ) : (
                    items.slice(0, 12).map(renderCard)
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
