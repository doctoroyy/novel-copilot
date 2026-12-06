import { useCallback, useEffect, useState } from 'react';
import {
  Kanban,
  Inbox,
  BookOpen,
  BarChart3,
  BookMarked,
  Settings,
  Moon,
  Sun,
  Play,
  Sparkles,
  Plus,
  RefreshCw,
  ChevronDown,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { ProjectProvider, useProject } from '@/contexts/ProjectContext';
import { useTheme } from '@/contexts/ThemeContext';
import { SettingsDialog } from '@/components/SettingsDialog';
import { StoryVaultView } from '@/components/views/StoryVaultView';
import { ObservabilityView } from '@/components/views/ObservabilityView';
import { PipelineBoardView } from './PipelineBoardView';
import { ChapterInspectSheet, type InspectSheetTab } from './ChapterInspectSheet';
import { OutlineDrawer } from './OutlineDrawer';
import {
  approvePipelineChapter,
  dismissPlotForkDecision,
  dispatchChiefEditorMission,
  fetchPipelineBoard,
  proposePlotForkDecision,
  resolvePlotForkDecision,
  type PipelineBoardData,
} from '@/lib/pipelineApi';
import { fetchGenreTemplates, type GenreTemplate } from '@/lib/api';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';

type StudioTab = 'pipeline' | 'inbox' | 'vault' | 'telemetry';

function StudioShellInner() {
  const {
    projects,
    selectedProject,
    loading,
    error,
    setError,
    isConfigured,
    generationState,
    handleSelectProject,
    handleCreateProject,
    handleGenerateChapters,
    handleGenerateOutline,
    handleRefresh,
    showSettingsDialog,
    setShowSettingsDialog,
    showNewProjectDialog,
    setShowNewProjectDialog,
  } = useProject();

  const { theme, setTheme } = useTheme();
  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark');
  const [activeView, setActiveView] = useState<StudioTab>('pipeline');
  const [board, setBoard] = useState<PipelineBoardData | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [inspectChapter, setInspectChapter] = useState<number | null>(null);
  const [inspectTab, setInspectTab] = useState<InspectSheetTab>('prose');
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [missionInput, setMissionInput] = useState('');
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [proposingFork, setProposingFork] = useState(false);
  const [resolvingDecisionId, setResolvingDecisionId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New project dialog state
  const [newName, setNewName] = useState('');
  const [newBible, setNewBible] = useState('');
  const [newChapters, setNewChapters] = useState('200');
  const [newMinWords, setNewMinWords] = useState('2500');
  const [genreTemplates, setGenreTemplates] = useState<GenreTemplate[]>([]);

  const openInspectSheet = useCallback((chapterIndex: number, tab: InspectSheetTab = 'prose') => {
    setInspectTab(tab);
    setInspectChapter(chapterIndex);
  }, []);

  // Auto-select first project when none selected
  useEffect(() => {
    if (!selectedProject && projects.length > 0) {
      handleSelectProject(projects[0].id);
    }
  }, [projects, selectedProject, handleSelectProject]);

  // Load genre templates when dialog opens
  useEffect(() => {
    if (!showNewProjectDialog || genreTemplates.length > 0) return;
    fetchGenreTemplates().then(setGenreTemplates).catch(() => {});
  }, [showNewProjectDialog, genreTemplates.length]);

  const loadBoard = useCallback(async () => {
    if (!selectedProject?.id) {
      setBoard(null);
      return;
    }
    setBoardLoading(true);
    try {
      const data = await fetchPipelineBoard(selectedProject.id);
      setBoard(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBoardLoading(false);
    }
  }, [selectedProject?.id, setError]);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard, selectedProject?.chapters.length, generationState.isGenerating, generationState.current]);

  // Periodic light refresh while generating
  useEffect(() => {
    if (!generationState.isGenerating || !selectedProject?.id) return;
    const timer = setInterval(() => {
      void loadBoard();
    }, 4000);
    return () => clearInterval(timer);
  }, [generationState.isGenerating, selectedProject?.id, loadBoard]);

  // Auto-dismiss error & notice toast
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 5000);
    return () => clearTimeout(t);
  }, [error, setError]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3800);
    return () => clearTimeout(t);
  }, [notice]);

  const handleDispatchMission = async () => {
    if (!selectedProject) {
      setShowNewProjectDialog(true);
      return;
    }

    const text = missionInput.trim();

    try {
      const dispatched = await dispatchChiefEditorMission(selectedProject.id, text);
      setMissionInput('');

      if (dispatched.action === 'propose_fork') {
        setNotice(dispatched.message);
        await loadBoard();
        return;
      }

      if (dispatched.action === 'blocked') {
        setError(dispatched.message);
        await loadBoard();
        return;
      }

      if (dispatched.action === 'outline') {
        if (!isConfigured) {
          setShowSettingsDialog(true);
          setError('请先在模型设置中配置 AI 服务商后再生成全书大纲');
          return;
        }
        await handleGenerateOutline(
          String(selectedProject.state.totalChapters || 100),
          String(Math.max(10, Math.round((selectedProject.state.totalChapters || 100) * 0.25))),
          String(selectedProject.state.minChapterWords || 2500),
          dispatched.customPrompt || text,
        );
        await loadBoard();
        return;
      }

      if (dispatched.directiveApplied) {
        setNotice(dispatched.message);
        await loadBoard();
      }

      if (!isConfigured) {
        setShowSettingsDialog(true);
        setError(
          dispatched.directiveApplied
            ? '已将总编导演指令落库至章节蓝图。配置模型后即可立即启动自主创作。'
            : '请先在模型设置中配置 AI 服务商（支持 Claude / OpenAI / DeepSeek / 本地 Ollama）',
        );
        return;
      }

      await handleGenerateChapters(
        String(dispatched.count || 1),
        dispatched.targetChapter,
        dispatched.regenerate,
      );
      await loadBoard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleApproveFromBoard = async (chapterIndex: number) => {
    if (!selectedProject?.id) return;
    try {
      await approvePipelineChapter(selectedProject.id, chapterIndex);
      setNotice(`第 ${chapterIndex} 章已批准定稿并同步长期记忆`);
      await loadBoard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleProposeFork = async () => {
    if (!selectedProject?.id) return;
    setProposingFork(true);
    try {
      const dec = await proposePlotForkDecision(selectedProject.id, {
        chapterIndex: board?.nextChapterIndex || 1,
      });
      setNotice(`已推演「${dec.title}」，请在待拍板区选择方案`);
      await loadBoard();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProposingFork(false);
    }
  };

  const handleResolveDecision = async (
    decisionId: string,
    optionId: string,
    continueGeneration = true,
  ) => {
    if (!selectedProject?.id) return;
    setResolvingDecisionId(decisionId);
    try {
      const res = await resolvePlotForkDecision(selectedProject.id, decisionId, optionId);
      setNotice(
        `已拍板「${res.decision.chosenOptionLabel || ''}」，导演指令已自动注入第 ${res.targetChapterIndex ?? board?.nextChapterIndex ?? 1} 章蓝图`,
      );
      await loadBoard();
      if (continueGeneration && isConfigured && !generationState.isGenerating) {
        await handleGenerateChapters('1', res.targetChapterIndex ?? undefined, false);
        await loadBoard();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResolvingDecisionId(null);
    }
  };

  const handleDismissDecision = async (decisionId: string) => {
    if (!selectedProject?.id) return;
    setResolvingDecisionId(decisionId);
    try {
      await dismissPlotForkDecision(selectedProject.id, decisionId);
      setNotice('已解除该分叉阻塞，流水线恢复就绪');
      await loadBoard();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResolvingDecisionId(null);
    }
  };

  const handleRejectAndRegenerate = async (chapterIndex: number) => {
    if (!selectedProject) return;
    await loadBoard();
    if (!isConfigured) {
      setError('已保存总编批注。配置模型后即可立即触发 Agent 重修。');
      return;
    }
    await handleGenerateChapters('1', chapterIndex, true);
    await loadBoard();
  };

  const submitNewProject = async () => {
    if (!newName.trim() || !newBible.trim()) return;
    try {
      await handleCreateProject(newName.trim(), newBible.trim(), newChapters, newMinWords);
      setNewName('');
      setNewBible('');
    } catch {
      // handled by context
    }
  };

  const pendingDecisionCount = board?.decisions.length ?? 0;
  const liveTickerText = generationState.isGenerating
    ? `[CH.${String(generationState.currentChapter || board?.nextChapterIndex || 1).padStart(3, '0')}] ${generationState.message || 'Agent 正在执行创作任务…'}`
    : board?.blockingDecision
    ? `[BLOCKED CH.${String(board.blockingDecision.chapterIndex || board.nextChapterIndex).padStart(3, '0')}] ${board.blockingDecision.title} · 等待总编拍板`
    : board?.latestRun
    ? `[最近运行] ${board.latestRun.taskType}${board.latestRun.chapterIndex ? ` CH.${String(board.latestRun.chapterIndex).padStart(3, '0')}` : ''} · ${board.latestRun.turns} 轮 · 缓存命中 ${Math.round(board.latestRun.cacheHitRate * 100)}% · $${board.latestRun.estimatedCost.toFixed(4)}`
    : '本地 SQLite 引擎就绪 · 在顶部输入总编指令即可启动自主连载生产';

  return (
    <div className="atelier-shell">
      {/* ===== LEFT 68px ARCHITECTURAL RAIL ===== */}
      <aside className="atelier-rail">
        <div
          className="atelier-seal"
          title="Novel Copilot · 总编指挥台"
          onClick={() => setActiveView('pipeline')}
        >
          墨
        </div>

        <button
          type="button"
          className={`atelier-rail-btn ${activeView === 'pipeline' ? 'active' : ''}`}
          onClick={() => setActiveView('pipeline')}
          title="连载流水线"
        >
          <Kanban className="h-[18px] w-[18px]" strokeWidth={1.7} />
          <span className="lbl">流水线</span>
        </button>

        <button
          type="button"
          className={`atelier-rail-btn ${activeView === 'inbox' ? 'active' : ''}`}
          onClick={() => setActiveView('inbox')}
          title="总编审批收件箱"
        >
          <Inbox className="h-[18px] w-[18px]" strokeWidth={1.7} />
          <span className="lbl">审批</span>
          {pendingDecisionCount > 0 && (
            <span className="atelier-rail-badge">{pendingDecisionCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`atelier-rail-btn ${outlineOpen ? 'active' : ''}`}
          onClick={() => {
            if (!selectedProject) {
              setShowNewProjectDialog(true);
              return;
            }
            setOutlineOpen(true);
          }}
          title="总纲与卷纲抽屉"
        >
          <BookMarked className="h-[18px] w-[18px]" strokeWidth={1.7} />
          <span className="lbl">卷纲</span>
        </button>

        <button
          type="button"
          className={`atelier-rail-btn ${activeView === 'vault' ? 'active' : ''}`}
          onClick={() => setActiveView('vault')}
          title="故事资产库 Story Vault"
        >
          <BookOpen className="h-[18px] w-[18px]" strokeWidth={1.7} />
          <span className="lbl">资料库</span>
        </button>

        <button
          type="button"
          className={`atelier-rail-btn ${activeView === 'telemetry' ? 'active' : ''}`}
          onClick={() => setActiveView('telemetry')}
          title="Agent 观测与黄金评测"
        >
          <BarChart3 className="h-[18px] w-[18px]" strokeWidth={1.7} />
          <span className="lbl">评测</span>
        </button>

        <div className="flex-1" />

        <button
          type="button"
          className="atelier-rail-btn"
          onClick={() => setShowSettingsDialog(true)}
          title="模型与本地设置"
        >
          <Settings className="h-[17px] w-[17px]" strokeWidth={1.7} />
          <span className="lbl">模型</span>
        </button>

        <button
          type="button"
          className="atelier-rail-btn"
          onClick={toggleTheme}
          title="切换宣纸 / 墨夜主题"
        >
          {theme === 'dark' ? (
            <Sun className="h-[17px] w-[17px]" strokeWidth={1.7} />
          ) : (
            <Moon className="h-[17px] w-[17px]" strokeWidth={1.7} />
          )}
          <span className="lbl">{theme === 'dark' ? '宣纸' : '墨夜'}</span>
        </button>
      </aside>

      {/* ===== MAIN STAGE ===== */}
      <div className="flex flex-col min-w-0 min-h-0">
        {/* TOP MASTHEAD & MISSION COMMAND BAR */}
        <header className="atelier-masthead">
          {/* Left: Book Identity + Switcher */}
          <div className="relative flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="flex items-center gap-2 rounded-lg px-2 py-1 transition-colors hover:opacity-80"
            >
              <span className="atelier-serif text-[19px] font-bold tracking-wide" style={{ color: 'var(--at-ink-1)' }}>
                {selectedProject?.name || '选择或创建作品'}
              </span>
              <ChevronDown className="h-4 w-4" style={{ color: 'var(--at-ink-3)' }} />
            </button>

            <div className="hidden xl:flex items-center gap-2 text-[11.5px]" style={{ color: 'var(--at-ink-3)' }}>
              {board && (
                <span>
                  {board.writtenCount}/{board.totalChapters} 章
                </span>
              )}
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                style={{ background: 'var(--at-jade-soft)', color: 'var(--at-jade)' }}
              >
                <span className="atelier-live-dot" />
                本地引擎
              </span>
            </div>

            {projectMenuOpen && (
              <div
                className="absolute left-0 top-11 z-50 w-64 rounded-xl p-1.5 shadow-xl"
                style={{
                  background: 'var(--at-card)',
                  border: '1px solid var(--at-border-strong)',
                }}
              >
                <div className="max-h-60 overflow-y-auto space-y-0.5">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        handleSelectProject(p.id);
                        setProjectMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors hover:opacity-90"
                      style={{
                        background: p.id === selectedProject?.id ? 'var(--at-card-subtle)' : 'transparent',
                        color: 'var(--at-ink-1)',
                        fontWeight: p.id === selectedProject?.id ? 700 : 500,
                      }}
                    >
                      <span className="truncate">{p.name}</span>
                      <span className="atelier-mono text-[10px]" style={{ color: 'var(--at-ink-3)' }}>
                        {Math.max(0, (p.state?.nextChapterIndex || 1) - 1)}章
                      </span>
                    </button>
                  ))}
                </div>
                <div className="pt-1.5 mt-1.5" style={{ borderTop: '1px solid var(--at-border)' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      setShowNewProjectDialog(true);
                    }}
                    className="w-full flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-white"
                    style={{ background: 'var(--at-ink-1)' }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建作品
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Center: Mission Dispatcher */}
          <div className="atelier-command-pill">
            <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--at-vermilion)' }} />
            <input
              type="text"
              value={missionInput}
              onChange={(e) => setMissionInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleDispatchMission();
              }}
              placeholder={
                board
                  ? `下发总编指令（如：推进 2 章并拉高反派压迫感 / 推演第 ${board.nextChapterIndex} 章分叉 / 生成大纲）…`
                  : '创建或选择作品后，在此直接下发总编任务…'
              }
            />
            <button
              type="button"
              onClick={() => void handleDispatchMission()}
              disabled={generationState.isGenerating}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-all hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--at-ink-1)' }}
            >
              {generationState.isGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3 w-3 fill-current" />
              )}
              {generationState.isGenerating ? '执行中' : '下发任务'}
            </button>
          </div>

          {/* Right: Telemetry Strip */}
          <div className="hidden lg:flex items-center gap-3.5 shrink-0">
            <div className="flex flex-col items-end leading-tight">
              <span className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--at-ink-3)' }}>
                评测均分
              </span>
              <span className="atelier-mono text-[13px] font-bold" style={{ color: 'var(--at-jade)' }}>
                {board?.telemetry.evalAvgScore ?? '—'}
              </span>
            </div>
            <div className="w-px h-5" style={{ background: 'var(--at-border)' }} />
            <div className="flex flex-col items-end leading-tight">
              <span className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--at-ink-3)' }}>
                缓存命中
              </span>
              <span className="atelier-mono text-[13px] font-bold" style={{ color: 'var(--at-jade)' }}>
                {board ? `${Math.round(board.telemetry.avgCacheHitRate * 100)}%` : '0%'}
              </span>
            </div>
            <div className="w-px h-5" style={{ background: 'var(--at-border)' }} />
            <div className="flex flex-col items-end leading-tight">
              <span className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--at-ink-3)' }}>
                均次成本
              </span>
              <span className="atelier-mono text-[13px] font-bold" style={{ color: 'var(--at-ink-1)' }}>
                ${(board?.telemetry.avgCost ?? 0).toFixed(3)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                void handleRefresh();
                void loadBoard();
              }}
              className="rounded-lg p-1.5 transition-opacity hover:opacity-75"
              style={{ color: 'var(--at-ink-2)' }}
              title="刷新流水线"
            >
              <RefreshCw className={`h-4 w-4 ${boardLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* MAIN SCROLLABLE CANVAS */}
        <main className="flex-1 overflow-y-auto px-6 py-5 min-h-0 flex flex-col">
          {!selectedProject ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center max-w-md mx-auto gap-4">
              <div className="atelier-seal" style={{ width: 52, height: 52, fontSize: 24, marginBottom: 0 }}>
                墨
              </div>
              <h1 className="atelier-serif text-2xl font-bold" style={{ color: 'var(--at-ink-1)' }}>
                欢迎来到 Novel Copilot 总编指挥台
              </h1>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--at-ink-2)' }}>
                创建一部新作品，由 Agent 自主规划蓝图、起草章节、执行自动质检与自愈，你只需作为总编拍板方向与终审放行。
              </p>
              <div className="flex gap-3 mt-1">
                <button
                  type="button"
                  onClick={() => setShowNewProjectDialog(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-semibold text-white"
                  style={{ background: 'var(--at-ink-1)' }}
                >
                  <Plus className="h-4 w-4" />
                  创建第一部作品
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettingsDialog(true)}
                  className="rounded-lg px-4 py-2.5 text-xs font-semibold"
                  style={{
                    background: 'var(--at-card)',
                    border: '1px solid var(--at-border-strong)',
                    color: 'var(--at-ink-1)',
                  }}
                >
                  配置本地 / 云端模型
                </button>
              </div>
            </div>
          ) : activeView === 'pipeline' ? (
            board ? (
              <PipelineBoardView
                board={board}
                onInspectChapter={(idx, tab) => openInspectSheet(idx, tab)}
                onApproveChapter={(idx) => void handleApproveFromBoard(idx)}
                onResolveDecision={(did, oid, cont) => void handleResolveDecision(did, oid, cont)}
                onDismissDecision={(did) => void handleDismissDecision(did)}
                onProposeFork={() => void handleProposeFork()}
                proposingFork={proposingFork}
                resolvingDecisionId={resolvingDecisionId}
                onOpenVault={() => setActiveView('vault')}
                onStartNextChapter={() => void handleDispatchMission()}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs gap-2" style={{ color: 'var(--at-ink-3)' }}>
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载连载流水线…
              </div>
            )
          ) : activeView === 'inbox' ? (
            <div className="max-w-4xl space-y-4">
              <div className="flex items-baseline justify-between">
                <h2 className="atelier-serif text-lg font-bold">总编审批收件箱</h2>
                <span className="text-xs" style={{ color: 'var(--at-ink-3)' }}>
                  集中处理剧情分叉、自愈 Diff 放行与 Story Vault 提取提案
                </span>
              </div>
              {!board || board.decisions.length === 0 ? (
                <div
                  className="rounded-xl p-10 text-center text-xs"
                  style={{
                    background: 'var(--at-card)',
                    border: '1px solid var(--at-border)',
                    color: 'var(--at-ink-3)',
                  }}
                >
                  当前审批收件箱已清零，所有章节与设定均已同步。
                </div>
              ) : (
                board.decisions.map((dec, i) => {
                  const decisionId = dec.decisionId || dec.id;
                  const isResolving = resolvingDecisionId === decisionId;
                  return (
                    <div key={dec.id} className={`atelier-decision-card ${dec.severity}`}>
                      <div className="flex items-center justify-between">
                        <span className="atelier-serif text-base font-bold">
                          0{i + 1} · {dec.title}
                        </span>
                        <span
                          className="atelier-mono text-[11px] font-semibold"
                          style={{ color: dec.severity === 'red' ? 'var(--at-vermilion)' : 'var(--at-jade)' }}
                        >
                          {dec.badge}
                        </span>
                      </div>
                      <p className="text-xs" style={{ color: 'var(--at-ink-2)' }}>{dec.summary}</p>
                      {dec.kind === 'plot_fork' && dec.options?.length ? (
                        <div className="space-y-2">
                          <div className="atelier-fork-grid">
                            {dec.options.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={isResolving}
                                onClick={() => void handleResolveDecision(decisionId, opt.id, true)}
                                className="atelier-fork-opt"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold">{opt.label}</span>
                                  <span className="atelier-mono text-[10px]" style={{ color: 'var(--at-jade)' }}>
                                    {opt.impactTag}
                                  </span>
                                </div>
                                <p className="text-[11px]" style={{ color: 'var(--at-ink-2)' }}>
                                  {opt.description}
                                </p>
                              </button>
                            ))}
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={isResolving}
                              onClick={() => void handleDismissDecision(decisionId)}
                              className="text-[11px] hover:underline"
                              style={{ color: 'var(--at-ink-3)' }}
                            >
                              忽略阻塞
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-end gap-2">
                          {dec.chapterIndex && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  openInspectSheet(
                                    dec.chapterIndex!,
                                    dec.hasDiff || dec.kind === 'qc_repair' ? 'diff' : 'prose',
                                  )
                                }
                                className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                                style={{
                                  background: 'var(--at-card-subtle)',
                                  border: '1px solid var(--at-border-strong)',
                                }}
                              >
                                {dec.hasDiff ? '审阅自愈 Diff' : '打开终审抽屉'}
                              </button>
                              {dec.kind === 'chapter_approval' && (
                                <button
                                  type="button"
                                  onClick={() => void handleApproveFromBoard(dec.chapterIndex!)}
                                  className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                                  style={{ background: 'var(--at-jade)' }}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  批准定稿
                                </button>
                              )}
                            </>
                          )}
                          {dec.kind === 'vault_extract' && (
                            <button
                              type="button"
                              onClick={() => setActiveView('vault')}
                              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                              style={{ background: 'var(--at-ink-1)' }}
                            >
                              前往资料库确认
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : activeView === 'vault' ? (
            <StoryVaultView projectId={selectedProject.id} projectName={selectedProject.name} />
          ) : (
            <ObservabilityView projectId={selectedProject.id} />
          )}
        </main>

        {/* BOTTOM LIVE EXECUTION CONSOLE */}
        <footer className="atelier-console">
          <div className="flex items-center gap-2.5 min-w-0 truncate">
            <span className="font-bold tracking-wider" style={{ color: '#4ADE80' }}>
              LIVE
            </span>
            <span className="truncate">{liveTickerText}</span>
          </div>
          <span className="hidden md:inline shrink-0" style={{ color: '#8C857B' }}>
            SQLite Local-First · Direct API Agent
          </span>
        </footer>
      </div>

      {/* SLIDE-OVER CHIEF EDITOR INSPECTION SHEET */}
      {selectedProject && (
        <ChapterInspectSheet
          projectId={selectedProject.id}
          chapterIndex={inspectChapter}
          initialTab={inspectTab}
          onClose={() => setInspectChapter(null)}
          onApproved={() => void loadBoard()}
          onRepaired={() => void loadBoard()}
          onRejectAndRegenerate={(idx) => void handleRejectAndRegenerate(idx)}
        />
      )}

      {/* SLIDE-OVER OUTLINE & VOLUMES DRAWER */}
      {selectedProject && (
        <OutlineDrawer
          open={outlineOpen}
          projectName={selectedProject.name}
          outline={selectedProject.outline}
          writtenCount={board?.writtenCount ?? selectedProject.chapters.length}
          isGenerating={generationState.isGenerating}
          onClose={() => setOutlineOpen(false)}
          onInspectChapter={(idx) => openInspectSheet(idx, 'prose')}
          onGenerateOutline={() => {
            setOutlineOpen(false);
            if (!isConfigured) {
              setShowSettingsDialog(true);
              setError('请先在模型设置中配置 AI 服务商后再生成大纲');
              return;
            }
            void handleGenerateOutline(
              String(selectedProject.state.totalChapters || 100),
              String(Math.max(10, Math.round((selectedProject.state.totalChapters || 100) * 0.25))),
              String(selectedProject.state.minChapterWords || 2500),
              '',
            );
          }}
        />
      )}

      {/* SETTINGS DIALOG (Cherry-style BYOK & Local Models) */}
      <SettingsDialog open={showSettingsDialog} onOpenChange={setShowSettingsDialog} />

      {/* NEW PROJECT DIALOG */}
      <Dialog open={showNewProjectDialog} onOpenChange={setShowNewProjectDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>创建新作品</DialogTitle>
            <DialogDescription>填写题材设定或一键套用模板，立即启动本地优先连载流水线。</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {genreTemplates.length > 0 && (
              <div className="space-y-1.5">
                <Label>题材模板（一键填充）</Label>
                <div className="flex flex-wrap gap-2">
                  {genreTemplates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setNewName((prev) => prev || tpl.name);
                        setNewBible(tpl.bible);
                        setNewChapters(String(tpl.suggestedTotalChapters));
                        setNewMinWords(String(tpl.suggestedMinWords));
                      }}
                      className="rounded-lg border border-border px-3 py-1.5 text-xs hover:border-primary"
                    >
                      {tpl.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>作品名称</Label>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="如：青云残符" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>目标章节数</Label>
                <Input type="number" value={newChapters} onChange={(e) => setNewChapters(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>每章最少字数</Label>
                <Input type="number" value={newMinWords} onChange={(e) => setNewMinWords(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>核心设定（Story Bible）</Label>
              <Textarea
                rows={5}
                value={newBible}
                onChange={(e) => setNewBible(e.target.value)}
                placeholder="世界观、主角人设、核心冲突与文风要求…"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNewProjectDialog(false)}>
              取消
            </Button>
            <Button disabled={loading || !newName.trim() || !newBible.trim()} onClick={() => void submitNewProject()}>
              创建作品
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* NOTICE & ERROR TOAST */}
      {notice && !error && (
        <div
          className="fixed bottom-12 right-5 z-50 max-w-md rounded-xl px-4 py-3 text-xs font-medium text-white shadow-xl"
          style={{ background: 'var(--at-jade)' }}
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          className="fixed bottom-12 right-5 z-50 max-w-md rounded-xl px-4 py-3 text-xs font-medium text-white shadow-xl"
          style={{ background: 'var(--at-vermilion)' }}
        >
          {error}
        </div>
      )}
    </div>
  );
}

export default function StudioShell() {
  return (
    <ProjectProvider>
      <StudioShellInner />
    </ProjectProvider>
  );
}
