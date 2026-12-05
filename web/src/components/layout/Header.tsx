import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ThemeToggle } from './ThemeToggle';
import type { ProjectDetail } from '@/lib/api';
import {
  PanelLeftOpen,
  LayoutDashboard,
  Library,
  FileText,
  BookOpen,
  Activity,
  Settings,
  RefreshCw,
  Download,
  Trash2,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

interface HeaderProps {
  project: ProjectDetail | null;
  activeTab: string;
  onTabChange: (tab: string) => void;
  onRefresh: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onSettings: () => void;
  onToggleSidebar: () => void;
  onToggleActivityPanel: () => void;
  sidebarOpen?: boolean;
  activityPanelOpen?: boolean;
}

interface WorkspaceGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  defaultTab: string;
  children: Array<{ id: string; label: string }>;
}

/**
 * Story Workspace 5-group navigation architecture:
 * Converges 12 scattered flat pages into 5 clear author-centric workspaces.
 */
const WORKSPACE_GROUPS: WorkspaceGroup[] = [
  {
    id: 'workspace',
    label: '工作台',
    icon: LayoutDashboard,
    defaultTab: 'dashboard',
    children: [{ id: 'dashboard', label: '项目概览' }],
  },
  {
    id: 'assets',
    label: '故事资料库',
    icon: Library,
    defaultTab: 'vault',
    children: [
      { id: 'vault', label: 'Story Vault' },
      { id: 'settings', label: '核心设定' },
      { id: 'bible', label: '设定全文' },
      { id: 'characters', label: '人物关系' },
      { id: 'summary', label: '剧情记忆' },
    ],
  },
  {
    id: 'planning',
    label: '规划与蓝图',
    icon: FileText,
    defaultTab: 'outline',
    children: [
      { id: 'outline', label: '总纲与卷纲' },
      { id: 'blueprint', label: '章节蓝图 & 上下文' },
    ],
  },
  {
    id: 'writing',
    label: '写作与连载',
    icon: BookOpen,
    defaultTab: 'chapters',
    children: [
      { id: 'chapters', label: '章节编辑' },
      { id: 'generate', label: '批量生成' },
    ],
  },
  {
    id: 'quality',
    label: '质检与观测',
    icon: Activity,
    defaultTab: 'observability',
    children: [
      { id: 'observability', label: 'Agent 观测与评测' },
      { id: 'quality', label: '章节质检报告' },
    ],
  },
];

function findGroupByTab(tabId: string): WorkspaceGroup {
  return (
    WORKSPACE_GROUPS.find((g) => g.children.some((c) => c.id === tabId)) ||
    WORKSPACE_GROUPS[0]
  );
}

export function Header({
  project,
  activeTab,
  onTabChange,
  onRefresh,
  onDownload,
  onDelete,
  onSettings,
  onToggleSidebar,
  onToggleActivityPanel,
  sidebarOpen = true,
  activityPanelOpen = true,
}: HeaderProps) {
  if (!project) {
    return (
      <header className="border-b border-border flex flex-col">
        <div className="titlebar-drag-region" style={{ height: 'var(--titlebar-height)' }} />
        <div className="h-16 flex items-center justify-between px-4 lg:px-6">
          {!sidebarOpen && (
            <Button variant="ghost" size="sm" onClick={onToggleSidebar} className="lg:hidden">
              <PanelLeftOpen className="h-4 w-4" />
            </Button>
          )}
          <div className="text-muted-foreground text-sm lg:text-base">选择一个项目开始创作</div>
          <div className="flex items-center gap-1 lg:gap-2">
            <Button variant="ghost" size="sm" onClick={onSettings} className="text-xs lg:text-sm">
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline ml-1">模型与设置</span>
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>
    );
  }

  const generated = Math.max(0, project.state.nextChapterIndex - 1);
  const progress =
    project.state.totalChapters > 0
      ? Math.min(100, Math.max(0, (generated / project.state.totalChapters) * 100))
      : 0;
  const activeGroup = findGroupByTab(activeTab);

  return (
    <header className="border-b border-border bg-background/95 backdrop-blur">
      {/* Titlebar drag region (Electron safe area) */}
      <div className="titlebar-drag-region" style={{ height: 'var(--titlebar-height)' }} />

      {/* Top Bar */}
      <div className="h-14 flex items-center justify-between px-4 lg:px-6 gap-2">
        {!sidebarOpen && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleSidebar}
            className="mr-1 text-muted-foreground"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </Button>
        )}

        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className="min-w-0 overflow-hidden">
            <div className="flex items-center gap-2">
              <h2 className="font-bold text-sm sm:text-base truncate">{project.name}</h2>
              <Badge variant="outline" className="text-[10px] hidden sm:inline-flex px-1.5 py-0 font-normal">
                {generated}/{project.state.totalChapters} 章 · {Math.round(progress)}%
              </Badge>
              {project.state.needHuman && (
                <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                  需人工确认
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 lg:gap-1.5 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={onRefresh}
            className="hidden md:flex text-xs items-center gap-1 px-2"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">刷新</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onDownload}
            disabled={project.chapters.length === 0}
            className="hidden sm:flex text-xs items-center gap-1 px-2"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">导出</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onDelete}
            className="text-destructive hover:text-destructive hidden sm:flex text-xs items-center gap-1 px-2"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">删除</span>
          </Button>
          <div className="w-px h-5 bg-border mx-0.5 hidden sm:block" />
          <Button
            variant="ghost"
            size="sm"
            onClick={onSettings}
            className="text-xs items-center gap-1 px-2"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">设置</span>
          </Button>
          <Button
            variant={activityPanelOpen ? 'secondary' : 'ghost'}
            size="sm"
            onClick={onToggleActivityPanel}
            className={`text-xs gap-1 px-2.5 ${activityPanelOpen ? 'text-primary' : 'text-muted-foreground'}`}
            title={activityPanelOpen ? '关闭编辑部 Copilot' : '打开编辑部 Copilot'}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Copilot</span>
          </Button>
          <ThemeToggle />
        </div>
      </div>

      {/* Primary 5-Group Workspace Navigation */}
      <div className="px-3 lg:px-6 flex items-center gap-1 overflow-x-auto scrollbar-thin">
        {WORKSPACE_GROUPS.map((group) => {
          const isGroupActive = group.id === activeGroup.id;
          return (
            <button
              key={group.id}
              type="button"
              onClick={() => onTabChange(group.defaultTab)}
              className={`
                flex items-center gap-1.5 px-3 py-2 text-xs lg:text-sm font-medium rounded-t-lg transition-all whitespace-nowrap
                ${
                  isGroupActive
                    ? 'bg-card text-foreground border-t border-x border-border -mb-px'
                    : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
                }
              `}
            >
              <group.icon className="h-4 w-4" />
              <span>{group.label}</span>
            </button>
          );
        })}
      </div>

      {/* Contextual Sub-Navigation Bar (only for multi-view groups) */}
      {activeGroup.children.length > 1 && (
        <div className="px-4 lg:px-6 py-1.5 bg-card border-t border-border/70 flex items-center gap-1.5 overflow-x-auto scrollbar-thin">
          {activeGroup.children.map((child) => {
            const isActive = activeTab === child.id;
            return (
              <button
                key={child.id}
                type="button"
                onClick={() => onTabChange(child.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                }`}
              >
                {child.label}
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
}
