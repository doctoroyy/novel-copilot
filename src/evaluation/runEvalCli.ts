/**
 * CLI runner for Novel Copilot Agent Evaluation Suite
 *
 * Usage:
 *   pnpm eval:agent                    # Run deterministic offline suite (zero API cost)
 *   pnpm eval:agent --label baseline   # Tag the run label
 *   pnpm eval:agent --live             # Run against live provider from env (AI_PROVIDER / AI_MODEL / AI_API_KEY)
 */

import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { getDb, closeDb } from '../db/db.js';
import { runEvalSuite } from './evalHarness.js';
import type { AIConfig } from '../services/aiClient.js';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main() {
  const isLive = process.argv.includes('--live');
  const label = parseArg('--label') || (isLive ? 'live-cli' : 'offline-cli');
  const promptVersion = parseArg('--prompt-version') || 'v1';

  const dataDir = process.env.APP_DATA_DIR || path.join(os.homedir(), '.novel-copilot');
  fs.mkdirSync(dataDir, { recursive: true });
  process.env.APP_DATA_DIR = dataDir;
  const db = getDb();

  let aiConfig: AIConfig | undefined;
  if (isLive) {
    const apiKey = process.env.AI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || '';
    const provider = (process.env.AI_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'openai')) as AIConfig['provider'];
    const model = process.env.AI_MODEL || (provider === 'anthropic' ? 'claude-sonnet-4-20250514' : 'gpt-4o');
    if (!apiKey) {
      console.error('❌ --live 模式需要设置 AI_API_KEY / ANTHROPIC_API_KEY / OPENAI_API_KEY');
      process.exit(1);
    }
    aiConfig = {
      provider,
      model,
      apiKey,
      baseUrl: process.env.AI_BASE_URL,
    };
  }

  console.log(`\n🧪 Running Novel Copilot Agent Eval Suite (${isLive ? 'LIVE' : 'OFFLINE'})...`);
  const report = await runEvalSuite({
    label,
    mode: isLive ? 'live' : 'offline',
    promptVersion,
    aiConfig,
    db,
  });

  console.log(`\nRun ID: ${report.id}`);
  console.log(`Suite:  ${report.suiteName} (${report.mode} | ${report.provider}:${report.model})`);
  console.log(`Result: ${report.passedCases}/${report.totalCases} passed (${(report.passRate * 100).toFixed(1)}%) | Avg Score: ${report.avgScore}/100 | Tokens: ${report.totalTokens} | Avg Latency: ${report.avgDurationMs}ms`);

  console.log('\nCase Breakdown:');
  for (const c of report.cases) {
    const badge = c.passed ? '✅' : '❌';
    console.log(
      `  ${badge} [${c.category}] ${c.caseName}: score=${c.overallScore} (det=${c.deterministicScore}) turns=${c.turns} cache=${(c.cacheHitRate * 100).toFixed(0)}%`,
    );
    if (c.gateFailures.length > 0) {
      console.log(`     Gate failures: ${c.gateFailures.join(' | ')}`);
    }
  }

  if (report.regression) {
    const r = report.regression;
    console.log(
      `\nRegression vs ${r.baselineRunId.slice(0, 8)}: verdict=${r.verdict.toUpperCase()} | scoreDelta=${r.avgScoreDelta >= 0 ? '+' : ''}${r.avgScoreDelta} | passRateDelta=${(r.passRateDelta * 100).toFixed(1)}% | tokenDelta=${r.tokenDeltaPct >= 0 ? '+' : ''}${r.tokenDeltaPct}%`,
    );
  }

  closeDb();
  if (report.failedCases > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[eval:agent] Failed:', err);
  closeDb();
  process.exit(1);
});
