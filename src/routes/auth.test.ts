import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authRoutes,
  normalizeEmail,
  generateSixDigitCode,
  hashVerificationCode,
  constantTimeEqual,
  signOAuthState,
  verifyOAuthState,
} from './auth.js';
import { signToken, verifyToken, verifyPassword } from '../middleware/authMiddleware.js';

test('normalizeEmail validates and lowercases emails', () => {
  assert.equal(normalizeEmail('  User@Example.COM '), 'user@example.com');
  assert.equal(normalizeEmail('bad-email'), null);
  assert.equal(normalizeEmail(''), null);
  assert.equal(normalizeEmail(null), null);
});

test('generateSixDigitCode returns 6 numeric digits', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateSixDigitCode();
    assert.match(code, /^\d{6}$/);
  }
});

test('hashVerificationCode and constantTimeEqual verify codes safely', async () => {
  const hash1 = await hashVerificationCode('123456', 'salt-a');
  const hash2 = await hashVerificationCode('123456', 'salt-a');
  const hash3 = await hashVerificationCode('654321', 'salt-a');
  assert.equal(constantTimeEqual(hash1, hash2), true);
  assert.equal(constantTimeEqual(hash1, hash3), false);
});

test('signToken and verifyToken support UTF-8 usernames (e.g. Chinese Google display names)', async () => {
  const secret = 'test-jwt-secret';
  const token = await signToken({ userId: 'u-1', username: '欧阳测试' }, secret);
  const payload = await verifyToken(token, secret);
  assert.ok(payload);
  assert.equal(payload.userId, 'u-1');
  assert.equal(payload.username, '欧阳测试');
});

test('verifyPassword rejects oauth sentinel hashes', async () => {
  assert.equal(await verifyPassword('anything', 'oauth:google:12345'), false);
});

test('signOAuthState and verifyOAuthState validate signature and expiry', async () => {
  const secret = 'test-oauth-secret';
  const state = await signOAuthState(
    { nonce: 'n-123', origin: 'https://novel-copilot.doctoroyy.net', exp: Date.now() + 60_000 },
    secret
  );
  const verified = await verifyOAuthState(state, secret);
  assert.ok(verified);
  assert.equal(verified.nonce, 'n-123');
  assert.equal(verified.origin, 'https://novel-copilot.doctoroyy.net');
  assert.equal(await verifyOAuthState(state + 'x', secret), null);
});

test('GET /status reports googleEnabled based on env secrets', async () => {
  const mockDb = {
    prepare: () => ({
      first: async () => ({ count: 40 }),
    }),
  } as any;

  const resDisabled = await authRoutes.request('/status', {}, { DB: mockDb } as any);
  const jsonDisabled = await resDisabled.json() as any;
  assert.equal(jsonDisabled.success, true);
  assert.equal(jsonDisabled.hasUsers, true);
  assert.equal(jsonDisabled.googleEnabled, false);
  assert.equal(jsonDisabled.emailVerificationRequired, true);

  const resEnabled = await authRoutes.request('/status', {}, {
    DB: mockDb,
    GOOGLE_CLIENT_ID: 'cid',
    GOOGLE_CLIENT_SECRET: 'csec',
  } as any);
  const jsonEnabled = await resEnabled.json() as any;
  assert.equal(jsonEnabled.googleEnabled, true);
});
