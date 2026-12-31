import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { authRoutes } from './auth.js';
import { authMiddleware } from '../middleware/authMiddleware.js';
const app = new Hono<any>();
app.use('/api/*', emailBindingMiddleware);
app.route('/api/auth', authRoutes);
app.use('/api/projects/*', authMiddleware());
app.all('/api/*', (c) => c.json({ success: false, error: 'Not found' }, 404));
import { hashPassword, signToken } from '../middleware/authMiddleware.js';
import { needsEmailBinding, emailBindingMiddleware } from '../middleware/emailBinding.js';

const secret = 'test-binding-secret';

async function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(
    'CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT DEFAULT \'user\', google_id TEXT, email TEXT UNIQUE, avatar_url TEXT, credit_balance INTEGER DEFAULT 150, vip_type TEXT, level INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP, last_login_at TEXT);'
  );
  sqlite.exec(readFileSync(new URL('../../migrations/0040_email_verification_codes.sql', import.meta.url), 'utf8'));

  const DB = {
    prepare(sql: string) {
      let params: any[] = [];
      const stmt = {
        bind(...values: any[]) { params = values; return stmt; },
        async first() { return sqlite.prepare(sql).get(...params) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() {
          const result = sqlite.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      };
      return stmt;
    },
  };
  const sent: { to: string; code: string; subject: string }[] = [];
  const env: any = {
    DB,
    JWT_SECRET: secret,
    GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: 'secret',
    EMAIL: {
      async send(message: any) {
        sent.push({ to: message.to, code: String(message.subject).match(/\d{6}/)![0], subject: message.subject });
      },
    },
  };
  const passwordHash = await hashPassword('password123');
  const insert = sqlite.prepare('INSERT INTO users (id, username, password_hash, role, email, email_verified_at, google_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insert.run('legacy', 'legacy', passwordHash, 'user', null, null, null);
  insert.run('legacy2', 'legacy2', passwordHash, 'user', 'prefill@example.com', null, null);
  insert.run('admin', 'admin', passwordHash, 'admin', null, null, null);
  insert.run('verified', 'verified', passwordHash, 'user', 'used@example.com', '2026-12-31 00:00:00', null);
  insert.run('google', 'google', 'oauth:google:test', 'user', 'google@example.com', '2026-12-31 00:00:00', 'google-id');

  const tokens: Record<string, string> = {};
  for (const id of ['legacy', 'legacy2', 'admin', 'verified', 'google']) {
    tokens[id] = await signToken({ userId: id, username: id }, secret);
  }

  async function request(method: string, path: string, user?: string, body?: unknown) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (user) headers.Authorization = 'Bearer ' + tokens[user];
    const response = await app.fetch(new Request('https://novel-copilot.example' + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {}, passOnException() {} } as any);
    const text = await response.text();
    let data: any = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  }
  const user = (id: string) => sqlite.prepare('SELECT email, email_verified_at FROM users WHERE id = ?').get(id) as any;
  const resetCooldown = () => sqlite.exec('UPDATE email_verification_codes SET created_at = created_at - 61000');
  return { sqlite, env, sent, tokens, request, user, resetCooldown };
}

test('needsEmailBinding requires both an email and a verification timestamp', () => {
  assert.equal(needsEmailBinding({ email: null, email_verified_at: null }), true);
  assert.equal(needsEmailBinding({ email: 'a@example.com', email_verified_at: null }), true);
  assert.equal(needsEmailBinding({ email: '', email_verified_at: '2026-12-31' }), true);
  assert.equal(needsEmailBinding({ email: 'a@example.com', email_verified_at: '2026-12-31' }), false);
});

test('legacy users can log in but remain blocked until they verify an email', async () => {
  const f = await fixture();
  try {
    const login = await f.request('POST', '/api/auth/login', undefined, { username: 'legacy', password: 'password123' });
    assert.equal(login.status, 200);
    assert.equal(login.data.needsEmailBinding, true);
    assert.equal(login.data.user.needsEmailBinding, true);

    const me = await f.request('GET', '/api/auth/me', 'legacy');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.needsEmailBinding, true);
    assert.equal((await f.request('GET', '/api/auth/status', 'legacy')).status, 200);
    assert.equal((await f.request('POST', '/api/auth/logout', 'legacy')).status, 200);

    for (const path of ['/api/projects', '/api/credit', '/api/admin/users', '/api/config']) {
      const blocked = await f.request('GET', path, 'legacy');
      assert.equal(blocked.status, 403, path);
      assert.equal(blocked.data.code, 'EMAIL_BINDING_REQUIRED');
    }
    assert.equal((await f.request('GET', '/api/projects', 'admin')).status, 403);
    const sse = await f.request('GET', '/api/events?token=' + encodeURIComponent(f.tokens.legacy));
    assert.equal(sse.status, 403);
    assert.equal(sse.data.code, 'EMAIL_BINDING_REQUIRED');
    assert.equal((await f.request('POST', '/api/auth/bind-email/send-code', undefined, { email: 'new@example.com' })).status, 401);
    assert.equal((await f.request('GET', '/api/projects')).status, 401);

    const sent = await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email: ' New@Example.com ' });
    assert.equal(sent.status, 200);
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].to, 'new@example.com');
    assert.match(f.sent[0].subject, /绑定邮箱/);
    const stored = f.sqlite.prepare('SELECT * FROM email_verification_codes').get() as any;
    assert.equal(stored.purpose, 'bind-email:legacy');
    assert.notEqual(stored.code_hash, f.sent[0].code);
    assert.equal(stored.expires_at - stored.created_at, 600000);

    const again = await f.request('POST', '/api/auth/send-code', undefined, { email: 'new@example.com' });
    assert.equal(again.status, 429);

    const code = f.sent[0].code;
    const wrong = code === '000000' ? '000001' : '000000';
    assert.equal((await f.request('POST', '/api/auth/bind-email/verify', 'legacy', { email: 'new@example.com', code: wrong })).status, 400);
    assert.equal((await f.request('POST', '/api/auth/bind-email/verify', 'legacy2', { email: 'new@example.com', code })).status, 400);
    assert.equal((await f.request('POST', '/api/auth/register', undefined, {
      username: 'another', email: 'new@example.com', code, password: 'password123',
    })).status, 400);

    const ok = await f.request('POST', '/api/auth/bind-email/verify', 'legacy', { email: 'new@example.com', code });
    assert.equal(ok.status, 200);
    assert.equal(f.user('legacy').email, 'new@example.com');
    assert.ok(f.user('legacy').email_verified_at);
    assert.equal((await f.request('GET', '/api/auth/me', 'legacy')).data.user.needsEmailBinding, false);
    assert.notEqual((await f.request('GET', '/api/bind-test-nonexistent', 'legacy')).status, 403);
    assert.equal((await f.request('POST', '/api/auth/bind-email/verify', 'legacy', { email: 'new@example.com', code })).status, 400);
    assert.equal((await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email: 'other@example.com' })).data.code, 'EMAIL_ALREADY_VERIFIED');
  } finally {
    f.sqlite.close();
  }
});

test('binding rejects emails used by another account, including conflicts after sending', async () => {
  const f = await fixture();
  try {
    const duplicate = await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email: 'USED@example.com' });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.code, 'EMAIL_ALREADY_USED');
    assert.match(duplicate.data.error, /其他账号/);
    assert.equal(f.sent.length, 0);

    await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email: 'race@example.com' });
    f.sqlite.prepare("UPDATE users SET email = ?, email_verified_at = CURRENT_TIMESTAMP WHERE id = 'legacy2'").run('race@example.com');
    const conflict = await f.request('POST', '/api/auth/bind-email/verify', 'legacy', { email: 'race@example.com', code: f.sent[0].code });
    assert.equal(conflict.status, 409);
    assert.equal(f.user('legacy').email, null);
  } finally {
    f.sqlite.close();
  }
});

test('existing unverified email is exposed for prefill and can be verified', async () => {
  const f = await fixture();
  try {
    const me = await f.request('GET', '/api/auth/me', 'legacy2');
    assert.equal(me.data.user.email, 'prefill@example.com');
    assert.equal(me.data.user.needsEmailBinding, true);
    assert.equal((await f.request('POST', '/api/auth/bind-email/send-code', 'legacy2', { email: 'prefill@example.com' })).status, 200);
    assert.equal((await f.request('POST', '/api/auth/bind-email/verify', 'legacy2', {
      email: 'prefill@example.com', code: f.sent[0].code,
    })).status, 200);
  } finally {
    f.sqlite.close();
  }
});

test('binding codes expire, lock after five attempts, and respect daily limits', async () => {
  const f = await fixture();
  try {
    const email = 'limits@example.com';
    await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email });
    const code = f.sent[0].code;
    const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await f.request('POST', '/api/auth/bind-email/verify', 'legacy', { email, code: wrong });
      assert.equal(r.status, i === 4 ? 429 : 400);
    }
    assert.equal((await f.request('POST', '/api/auth/bind-email/verify', 'legacy', { email, code })).status, 429);

    f.resetCooldown();
    await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email });
    f.sqlite.exec('UPDATE email_verification_codes SET expires_at = 1');
    assert.equal((await f.request('POST', '/api/auth/bind-email/verify', 'legacy', { email, code: f.sent[1].code })).status, 400);

    for (let i = 2; i < 10; i++) {
      f.resetCooldown();
      assert.equal((await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email })).status, 200);
    }
    f.resetCooldown();
    assert.equal((await f.request('POST', '/api/auth/bind-email/send-code', 'legacy', { email })).status, 429);
  } finally {
    f.sqlite.close();
  }
});

test('email-verified and Google users are not blocked', async () => {
  const f = await fixture();
  try {
    for (const id of ['verified', 'google']) {
      const me = await f.request('GET', '/api/auth/me', id);
      assert.equal(me.data.user.needsEmailBinding, false);
      assert.equal((await f.request('GET', '/api/bind-test-nonexistent', id)).status, 404);
    }
    const login = await f.request('POST', '/api/auth/login', undefined, { username: 'verified', password: 'password123' });
    assert.equal(login.status, 200);
    assert.equal(login.data.needsEmailBinding, false);
  } finally {
    f.sqlite.close();
  }
});
