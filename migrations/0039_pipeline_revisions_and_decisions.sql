-- 迁移 0039：章节自愈修订记录 (chapter_revisions) 与总编剧情分叉决策 (agent_decisions)

CREATE TABLE IF NOT EXISTS chapter_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  revision_type TEXT NOT NULL DEFAULT 'self_repair' CHECK(revision_type IN ('draft', 'self_repair', 'manual_reject', 'manual_edit')),
  before_text TEXT NOT NULL,
  after_text TEXT NOT NULL,
  before_score INTEGER,
  after_score INTEGER,
  issues_json TEXT NOT NULL DEFAULT '[]',
  diff_json TEXT NOT NULL DEFAULT '[]',
  run_id TEXT,
  cache_hit_rate REAL DEFAULT 0,
  estimated_cost REAL DEFAULT 0,
  duration_ms INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chapter_revisions_proj_ch
  ON chapter_revisions(project_id, chapter_index, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chapter_index INTEGER,
  kind TEXT NOT NULL DEFAULT 'plot_fork' CHECK(kind IN ('plot_fork', 'style_pivot', 'vault_conflict', 'qc_escalation')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'resolved', 'dismissed')),
  blocking INTEGER NOT NULL DEFAULT 1,
  chosen_option_id TEXT,
  chosen_option_label TEXT,
  resolution_note TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_agent_decisions_proj_status
  ON agent_decisions(project_id, status, created_at DESC);
