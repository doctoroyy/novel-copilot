/**
 * Observability & Evaluation API Routes
 *
 * Exposes local-first agent run traces, span timelines, token/cache economics,
 * and evaluation benchmark runs to the Story Workspace UI.
 */

import { Hono } from 'hono';
import type { Env } from '../worker.js';
import {
  getAgentRunDetail,
  getObservabilitySummary,
  listAgentRuns,
  type AgentRunStatus,
} from '../services/agentObservability.js';
import {
  getEvalRunDetail,
  listEvalRuns,
  runEvalSuite,
  type EvalMode,
} from '../evaluation/evalHarness.js';
import { getAIConfigFromHeaders, getAIConfigFromRegistry } from '../services/aiClient.js';

export const observabilityRoutes = new Hono<{ Bindings: Env }>();

// --- Agent Run Traces & Summary ---

observabilityRoutes.get('/summary', (c) => {
  const projectId = c.req.query('projectId') || undefined;
  const windowDaysRaw = Number(c.req.query('windowDays') || 0);
  const windowDays = Number.isFinite(windowDaysRaw) && windowDaysRaw > 0 ? windowDaysRaw : undefined;

  const summary = getObservabilitySummary({
    projectId,
    windowDays,
    db: c.env?.DB,
  });

  return c.json({ success: true, summary });
});

observabilityRoutes.get('/runs', (c) => {
  const projectId = c.req.query('projectId') || undefined;
  const taskType = c.req.query('taskType') || undefined;
  const status = (c.req.query('status') || undefined) as AgentRunStatus | undefined;
  const limitRaw = Number(c.req.query('limit') || 50);
  const limit = Number.isFinite(limitRaw) ? limitRaw : 50;

  const runs = listAgentRuns({
    projectId,
    taskType,
    status,
    limit,
    db: c.env?.DB,
  });

  return c.json({ success: true, runs });
});

observabilityRoutes.get('/runs/:runId', (c) => {
  const runId = c.req.param('runId');
  const detail = getAgentRunDetail(runId, c.env?.DB);
  if (!detail) {
    return c.json({ success: false, error: 'Agent run not found' }, 404);
  }
  return c.json({ success: true, ...detail });
});

// --- Evaluation Runs & Trigger ---

observabilityRoutes.get('/evals', (c) => {
  const suiteName = c.req.query('suiteName') || undefined;
  const limitRaw = Number(c.req.query('limit') || 30);
  const limit = Number.isFinite(limitRaw) ? limitRaw : 30;
  const runs = listEvalRuns({ suiteName, limit, db: c.env?.DB });
  return c.json({ success: true, runs });
});

observabilityRoutes.get('/evals/:evalRunId', (c) => {
  const evalRunId = c.req.param('evalRunId');
  const detail = getEvalRunDetail(evalRunId, c.env?.DB);
  if (!detail) {
    return c.json({ success: false, error: 'Eval run not found' }, 404);
  }
  return c.json({ success: true, report: detail });
});

observabilityRoutes.post('/evals/run', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const mode = (body.mode === 'live' || body.mode === 'hybrid' ? body.mode : 'offline') as EvalMode;
    const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim() : `${mode}-ui`;
    const promptVersion = typeof body.promptVersion === 'string' && body.promptVersion.trim() ? body.promptVersion.trim() : 'v1';

    let aiConfig = undefined;
    if (mode === 'live' || mode === 'hybrid') {
      aiConfig = getAIConfigFromHeaders(c.req.header()) || (await getAIConfigFromRegistry(c.env.DB, 'chapter_generation')) || undefined;
      if (!aiConfig) {
        return c.json({ success: false, error: 'Live eval mode requires a configured AI provider/API key' }, 400);
      }
    }

    const report = await runEvalSuite({
      label,
      mode,
      promptVersion,
      aiConfig,
      baselineRunId: typeof body.baselineRunId === 'string' ? body.baselineRunId : undefined,
      db: c.env?.DB,
    });

    return c.json({ success: true, report });
  } catch (error) {
    return c.json({ success: false, error: (error as Error).message }, 500);
  }
});
