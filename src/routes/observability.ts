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

export const observabilityRoutes = new Hono<{ Bindings: Env }>();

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
