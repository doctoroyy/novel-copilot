import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {
  runEvalSuite,
  listEvalRuns,
  getEvalRunDetail,
  compareEvalRuns,
} from './evalHarness.js';
import { GOLDEN_NOVEL_EVAL_SUITE } from './novelEvalSuite.js';

function createMemoryEvalDb(): Database.Database {
  const db = new Database(':memory:');
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0038_create_agent_observability.sql'),
    'utf-8',
  );
  db.exec(migrationSql);
  return db;
}

test('Offline Golden Eval Suite runs all 5 cases, persists traces & results, and passes gates', async () => {
  const db = createMemoryEvalDb();

  const report = await runEvalSuite({
    label: 'baseline-v1',
    mode: 'offline',
    db,
  });

  assert.equal(report.totalCases, GOLDEN_NOVEL_EVAL_SUITE.length);
  assert.equal(report.passedCases, GOLDEN_NOVEL_EVAL_SUITE.length);
  assert.equal(report.passRate, 1);
  assert.ok(report.avgScore >= 80, `Expected avgScore >= 80, got ${report.avgScore}`);

  const listed = listEvalRuns({ db });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, report.id);

  const detail = getEvalRunDetail(report.id, db);
  assert.ok(detail);
  assert.equal(detail.cases.length, GOLDEN_NOVEL_EVAL_SUITE.length);

  // Every eval case should also have created a traceable agent_run
  const agentRunsCount = (db.prepare('SELECT COUNT(*) as c FROM agent_runs').get() as { c: number }).c;
  assert.equal(agentRunsCount, GOLDEN_NOVEL_EVAL_SUITE.length);

  db.close();
});

test('Regression comparator detects score drops and improvements accurately', () => {
  const regressed = compareEvalRuns(
    {
      id: 'base-1',
      passRate: 1,
      avgScore: 90,
      totalTokens: 5000,
      avgDurationMs: 1000,
      cases: [{ caseId: 'c1', overallScore: 90 }],
    },
    {
      passRate: 0.8,
      avgScore: 82,
      totalTokens: 6000,
      avgDurationMs: 1200,
      cases: [{ caseId: 'c1', overallScore: 82 }],
    },
  );
  assert.equal(regressed.verdict, 'regressed');
  assert.equal(regressed.regressedCases.length, 1);
  assert.equal(regressed.tokenDeltaPct, 20);

  const improved = compareEvalRuns(
    {
      id: 'base-1',
      passRate: 0.8,
      avgScore: 80,
      totalTokens: 5000,
      avgDurationMs: 1000,
      cases: [{ caseId: 'c1', overallScore: 80 }],
    },
    {
      passRate: 1,
      avgScore: 88,
      totalTokens: 4500,
      avgDurationMs: 900,
      cases: [{ caseId: 'c1', overallScore: 88 }],
    },
  );
  assert.equal(improved.verdict, 'improved');
  assert.equal(improved.improvedCases.length, 1);
  assert.equal(improved.tokenDeltaPct, -10);
});
