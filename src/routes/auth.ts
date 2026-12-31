import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env } from '../worker.js';
import { signToken, hashPassword, verifyPassword, authMiddleware, getJwtSecret } from '../middleware/authMiddleware.js';
import { sendVerificationCodeEmail } from '../services/emailService.js';
import { needsEmailBinding } from '../middleware/emailBinding.js';

export const authRoutes = new Hono<{ Bindings: Env }>();

const DEFAULT_APP_ORIGIN = 'https://novel-copilot.doctoroyy.net';
const CODE_COOLDOWN_MS = 60 * 1000;
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_DAILY_EMAIL_SENDS = 10;
const MAX_DAILY_IP_SENDS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_STATE_COOKIE = 'nc_oauth_state';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || !EMAIL_REGEX.test(normalized)) {
    return null;
  }
  return normalized;
}

export function generateSixDigitCode(): string {
  const buf = new Uint32Array(1);
  // Rejection sampling to avoid modulo bias
  const limit = 4294000000;
  let value = limit;
  while (value >= limit) {
    crypto.getRandomValues(buf);
    value = buf[0];
  }
  return String(value % 1000000).padStart(6, '0');
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashVerificationCode(code: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${code}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getClientIp(c: any): string {
  const cfIp = c.req.header('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  const xff = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'unknown';
}

function getRequestOrigin(c: any): string {
  try {
    return new URL(c.req.url).origin;
  } catch {
    return DEFAULT_APP_ORIGIN;
  }
}

function normalizeAppOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function parseCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  let padded = str.replace(/-/g, '+').replace(/_/g, '/');
  while (padded.length % 4) padded += '=';
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

interface OAuthStatePayload {
  nonce: string;
  origin: string;
  exp: number;
}

export async function signOAuthState(payload: OAuthStatePayload, secret: string): Promise<string> {
  const encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  return `${encoded}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyOAuthState(state: string, secret: string): Promise<OAuthStatePayload | null> {
  try {
    const [encoded, sig] = state.split('.');
    if (!encoded || !sig) return null;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlToBytes(sig),
      new TextEncoder().encode(encoded)
    );
    if (!valid) return null;
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlToBytes(encoded))) as OAuthStatePayload;
    if (!parsed?.nonce || !parsed?.origin || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function issueVerificationCode(c: Context<{ Bindings: Env }>, email: string, purpose: string): Promise<Response | null> {
    const now = Date.now();
    const clientIp = getClientIp(c);

    // Rate limit 1: 60s cooldown per email
    const latest = await c.env.DB.prepare(
      `SELECT created_at FROM email_verification_codes
       WHERE email = ?
       ORDER BY created_at DESC LIMIT 1`
    ).bind(email).first<{ created_at: number }>();

    if (latest && now - latest.created_at < CODE_COOLDOWN_MS) {
      const retryAfter = Math.ceil((CODE_COOLDOWN_MS - (now - latest.created_at)) / 1000);
      return c.json({
        success: false,
        error: `发送过于频繁，请 ${retryAfter} 秒后再试`,
        retryAfter,
      }, 429);
    }

    // Rate limit 2: daily cap per email
    const emailDaily = await c.env.DB.prepare(
      `SELECT COUNT(*) as count FROM email_verification_codes
       WHERE email = ? AND created_at > ?`
    ).bind(email, now - DAY_MS).first<{ count: number }>();

    if ((emailDaily?.count ?? 0) >= MAX_DAILY_EMAIL_SENDS) {
      return c.json({
        success: false,
        error: '今日该邮箱验证码发送次数已达上限，请明天再试',
      }, 429);
    }

    // Rate limit 3: daily cap per IP
    if (clientIp !== 'unknown') {
      const ipDaily = await c.env.DB.prepare(
        `SELECT COUNT(*) as count FROM email_verification_codes
         WHERE request_ip = ? AND created_at > ?`
      ).bind(clientIp, now - DAY_MS).first<{ count: number }>();

      if ((ipDaily?.count ?? 0) >= MAX_DAILY_IP_SENDS) {
        return c.json({
          success: false,
          error: '当前网络发送验证码过于频繁，请稍后再试',
        }, 429);
      }
    }

    const codeId = crypto.randomUUID();
    const code = generateSixDigitCode();
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const codeHash = await hashVerificationCode(code, salt);
    const expiresAt = now + CODE_TTL_MS;

    await c.env.DB.prepare(
      `INSERT INTO email_verification_codes
        (id, email, purpose, code_hash, salt, request_ip, attempts, max_attempts, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    ).bind(codeId, email, purpose, codeHash, salt, clientIp, MAX_CODE_ATTEMPTS, expiresAt, now).run();

    const sendResult = await sendVerificationCodeEmail(c.env, email, code, Math.round(CODE_TTL_MS / 60000), purpose === 'register' ? 'register' : 'bind');
    if (!sendResult.ok) {
      // Roll back the code record so user is not penalized with cooldown after a delivery failure
      await c.env.DB.prepare('DELETE FROM email_verification_codes WHERE id = ?').bind(codeId).run();
      console.error('Send verification email failed:', sendResult.code, sendResult.error);
      return c.json({
        success: false,
        error: sendResult.error || '验证码发送失败，请稍后重试',
      }, 502);
    }

  return null;
}


async function consumeVerificationCode(c: any, email: string, code: string, purpose: string): Promise<Response | null> {
  const now = Date.now();
  const record = await c.env.DB.prepare(
    `SELECT id, code_hash, salt, attempts, max_attempts, expires_at
     FROM email_verification_codes
     WHERE email = ? AND purpose = ? AND consumed_at IS NULL
     ORDER BY created_at DESC, rowid DESC LIMIT 1`
  ).bind(email, purpose).first() as {
    id: string; code_hash: string; salt: string; attempts: number; max_attempts: number; expires_at: number;
  } | null;

  if (!record || record.expires_at <= now) {
    return c.json({ success: false, error: '验证码无效或已过期，请重新获取' }, 400);
  }
  if (record.attempts >= record.max_attempts) {
    return c.json({ success: false, error: '验证码错误次数过多，请重新获取' }, 429);
  }

  // Reserve an attempt atomically so concurrent requests cannot exceed the limit.
  const reserved = await c.env.DB.prepare(
    'UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL AND attempts < max_attempts AND expires_at > ? RETURNING attempts'
  ).bind(record.id, now).first() as { attempts: number } | null;
  if (!reserved) {
    return c.json({ success: false, error: '验证码无效或错误次数过多，请重新获取' }, 400);
  }

  const expectedHash = await hashVerificationCode(code, record.salt);
  if (!constantTimeEqual(expectedHash, record.code_hash)) {
    const remaining = record.max_attempts - reserved.attempts;
    if (remaining <= 0) {
      return c.json({ success: false, error: '验证码错误次数过多，请重新获取' }, 429);
    }
    return c.json({ success: false, error: `验证码错误，还可重试 ${remaining} 次` }, 400);
  }

  const consumed = await c.env.DB.prepare(
    'UPDATE email_verification_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL'
  ).bind(now, record.id).run();
  if (!consumed.meta?.changes) {
    return c.json({ success: false, error: '验证码已使用，请重新获取' }, 400);
  }
  return null;
}

// Send email verification code for registration
authRoutes.post('/send-code', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({})) as { email?: string; purpose?: string };
    const email = normalizeEmail(body.email);

    if (!email) {
      return c.json({ success: false, error: '请输入有效的邮箱地址' }, 400);
    }

    // Check if email is already registered
    const existingEmail = await c.env.DB.prepare(
      'SELECT id FROM users WHERE LOWER(email) = ?'
    ).bind(email).first();

    if (existingEmail) {
      return c.json({ success: false, error: '该邮箱已注册，请直接登录' }, 400);
    }

    const sendError = await issueVerificationCode(c, email, 'register');
    if (sendError) return sendError;

    return c.json({
      success: true,
      expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
      cooldownSeconds: Math.round(CODE_COOLDOWN_MS / 1000),
    });
  } catch (error) {
    console.error('Send code error:', error);
    return c.json({ success: false, error: '验证码发送失败，请稍后重试' }, 500);
  }
});

// Register (requires verified email code)
authRoutes.post('/register', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({})) as {
      username?: string;
      email?: string;
      code?: string;
      password?: string;
    };

    const normalizedUsername = typeof body.username === 'string' ? body.username.trim() : '';
    const email = normalizeEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!normalizedUsername || !email || !code || !password) {
      return c.json({ success: false, error: '请填写完整的用户名、邮箱、验证码和密码' }, 400);
    }

    if (normalizedUsername.length < 2 || normalizedUsername.length > 20) {
      return c.json({ success: false, error: '用户名长度需要 2-20 个字符' }, 400);
    }

    if (!/^\d{6}$/.test(code)) {
      return c.json({ success: false, error: '请输入 6 位数字验证码' }, 400);
    }

    if (password.length < 6) {
      return c.json({ success: false, error: '密码至少需要 6 个字符' }, 400);
    }

    // Check if username or email exists
    const existingUser = await c.env.DB.prepare(
      'SELECT id FROM users WHERE username = ?'
    ).bind(normalizedUsername).first();

    if (existingUser) {
      return c.json({ success: false, error: '用户名已存在' }, 400);
    }

    const existingEmail = await c.env.DB.prepare(
      'SELECT id FROM users WHERE LOWER(email) = ?'
    ).bind(email).first();

    if (existingEmail) {
      return c.json({ success: false, error: '该邮箱已注册，请直接登录' }, 400);
    }

    const codeError = await consumeVerificationCode(c, email, code, 'register');
    if (codeError) return codeError;

    // Create user
    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(password);

    await c.env.DB.prepare(
      `INSERT INTO users (id, username, email, email_verified_at, password_hash)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)`
    ).bind(userId, normalizedUsername, email, passwordHash).run();

    // Generate token
    const token = await signToken({ userId, username: normalizedUsername }, getJwtSecret(c.env));

    return c.json({
      success: true,
      user: {
        id: userId,
        username: normalizedUsername,
        email,
        emailVerified: true,
        needsEmailBinding: false,
        role: 'user',
        allowCustomProvider: true,
      },
      token,
    });
  } catch (error) {
    console.error('Register error:', error);
    return c.json({ success: false, error: (error as Error).message }, 500);
  }
});

// Login (supports existing username OR email)
authRoutes.post('/login', async (c) => {
  try {
    const { username, password } = await c.req.json();
    const identifier = typeof username === 'string' ? username.trim() : '';

    if (!identifier || !password) {
      return c.json({ success: false, error: '请填写用户名/邮箱和密码' }, 400);
    }

    // Find user by username or email
    const user = await c.env.DB.prepare(`
      SELECT id, username, email, email_verified_at, password_hash, role
      FROM users
      WHERE username = ? OR LOWER(email) = LOWER(?)
      LIMIT 1
    `).bind(identifier, identifier).first() as any;

    if (!user) {
      return c.json({ success: false, error: '用户名或密码错误' }, 401);
    }

    if (typeof user.password_hash === 'string' && user.password_hash.startsWith('oauth:')) {
      return c.json({
        success: false,
        error: '该账号使用 Google 登录，请点击上方「使用 Google 账号登录」',
      }, 401);
    }

    // Verify password
    const isValid = await verifyPassword(password, user.password_hash);

    if (!isValid) {
      return c.json({ success: false, error: '用户名或密码错误' }, 401);
    }

    // Update last login
    await c.env.DB.prepare(`
      UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?
    `).bind(user.id).run();

    // Generate token
    const token = await signToken({
      userId: user.id,
      username: user.username,
    }, getJwtSecret(c.env));

    return c.json({
      success: true,
      needsEmailBinding: needsEmailBinding(user),
      user: {
        id: user.id,
        username: user.username,
        email: user.email || undefined,
        emailVerified: !needsEmailBinding(user),
        needsEmailBinding: needsEmailBinding(user),
        role: user.role || 'user',
        allowCustomProvider: true,
      },
      token,
    });
  } catch (error) {
    console.error('Login error:', error);
    return c.json({ success: false, error: (error as Error).message }, 500);
  }
});

// Get current user (requires auth)
authRoutes.get('/me', authMiddleware(), async (c) => {
  const user = c.get('user');

  if (!user) {
    return c.json({ success: false, error: '未登录' }, 401);
  }

  // Get full user info from DB
  const dbUser = await c.env.DB.prepare(`
    SELECT id, username, email, avatar_url, email_verified_at, role, credit_balance, vip_type, level, created_at, last_login_at
    FROM users WHERE id = ?
  `).bind(user.userId).first();

  if (!dbUser) {
    return c.json({ success: false, error: '用户不存在' }, 404);
  }

  return c.json({
    success: true,
    needsEmailBinding: needsEmailBinding(dbUser as any),
    user: {
      id: (dbUser as any).id,
      username: (dbUser as any).username,
      email: (dbUser as any).email || undefined,
      avatarUrl: (dbUser as any).avatar_url || undefined,
      emailVerified: !needsEmailBinding(dbUser as any),
      needsEmailBinding: needsEmailBinding(dbUser as any),
      role: (dbUser as any).role || 'user',
      creditBalance: (dbUser as any).credit_balance ?? 150,
      allowCustomProvider: true,
      vipType: (dbUser as any).vip_type || 'free',
      level: (dbUser as any).level ?? 1,
      createdAt: (dbUser as any).created_at,
      lastLoginAt: (dbUser as any).last_login_at,
    },
  });
});

// Bind and verify an email for an existing account.
authRoutes.post('/bind-email/send-code', authMiddleware(), async (c) => {
  try {
    const userId = c.get('user')?.userId;
    if (!userId) return c.json({ success: false, error: '未登录' }, 401);
    const body = await c.req.json().catch(() => null) as { email?: string } | null;
    const email = normalizeEmail(body?.email);
    if (!email) return c.json({ success: false, error: '请输入有效的邮箱地址' }, 400);

    const user = await c.env.DB.prepare(
      'SELECT email, email_verified_at FROM users WHERE id = ?'
    ).bind(userId).first<{ email: string | null; email_verified_at: string | null }>();
    if (!user) return c.json({ success: false, error: '用户不存在' }, 404);
    if (!needsEmailBinding(user)) {
      return c.json({ success: false, code: 'EMAIL_ALREADY_VERIFIED', error: '当前账号已绑定邮箱，无需重复绑定' }, 400);
    }

    const other = await c.env.DB.prepare(
      'SELECT id FROM users WHERE LOWER(email) = ? AND id != ?'
    ).bind(email, userId).first();
    if (other) {
      return c.json({ success: false, code: 'EMAIL_ALREADY_USED', error: '该邮箱已被其他账号使用，请更换邮箱' }, 409);
    }

    const sendError = await issueVerificationCode(c, email, 'bind-email:' + userId);
    if (sendError) return sendError;
    return c.json({
      success: true,
      expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
      cooldownSeconds: Math.round(CODE_COOLDOWN_MS / 1000),
    });
  } catch (error) {
    console.error('Bind email send code error:', error);
    return c.json({ success: false, error: '验证码发送失败，请稍后重试' }, 500);
  }
});

authRoutes.post('/bind-email/verify', authMiddleware(), async (c) => {
  try {
    const userId = c.get('user')?.userId;
    if (!userId) return c.json({ success: false, error: '未登录' }, 401);
    const body = await c.req.json().catch(() => null) as { email?: string; code?: string } | null;
    const email = normalizeEmail(body?.email);
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!email) return c.json({ success: false, error: '请输入有效的邮箱地址' }, 400);
    if (!/^\d{6}$/.test(code)) {
      return c.json({ success: false, error: '请输入 6 位数字验证码' }, 400);
    }

    const user = await c.env.DB.prepare(
      'SELECT id, username, email, email_verified_at, role FROM users WHERE id = ?'
    ).bind(userId).first<{ id: string; username: string; email: string | null; email_verified_at: string | null; role: string | null }>();
    if (!user) return c.json({ success: false, error: '用户不存在' }, 404);

    const conflict = () => c.json({
      success: false, code: 'EMAIL_ALREADY_USED', error: '该邮箱已被其他账号使用，请更换邮箱',
    }, 409);
    if (!needsEmailBinding(user)) {
      return c.json({ success: false, code: 'EMAIL_ALREADY_VERIFIED', error: '当前账号已绑定邮箱，无需重复绑定' }, 400);
    }
    const other = await c.env.DB.prepare(
      'SELECT id FROM users WHERE LOWER(email) = ? AND id != ?'
    ).bind(email, userId).first();
    if (other) return conflict();

    const codeError = await consumeVerificationCode(c, email, code, 'bind-email:' + userId);
    if (codeError) return codeError;

    try {
      const result = await c.env.DB.prepare(
        `UPDATE users SET email = ?, email_verified_at = CURRENT_TIMESTAMP
         WHERE id = ? AND (email IS NULL OR TRIM(email) = '' OR email_verified_at IS NULL OR email_verified_at = '')
           AND NOT EXISTS (SELECT 1 FROM users other WHERE LOWER(other.email) = ? AND other.id != ?)`
      ).bind(email, userId, email, userId).run();
      if (!result.meta?.changes) {
        const used = await c.env.DB.prepare(
          'SELECT id FROM users WHERE LOWER(email) = ? AND id != ?'
        ).bind(email, userId).first();
        if (used) return conflict();
        return c.json({ success: false, error: '账号状态已变更，请刷新页面后重试' }, 409);
      }
    } catch (error) {
      if (String((error as Error).message).includes('UNIQUE')) return conflict();
      throw error;
    }

    return c.json({
      success: true,
      needsEmailBinding: false,
      user: {
        id: user.id,
        username: user.username,
        email,
        emailVerified: true,
        needsEmailBinding: false,
        role: user.role || 'user',
      },
    });
  } catch (error) {
    console.error('Bind email verify error:', error);
    return c.json({ success: false, error: '绑定邮箱失败，请稍后重试' }, 500);
  }
});

// Logout (client-side, just return success)
authRoutes.post('/logout', async (c) => {
  return c.json({ success: true });
});

// Auth status & feature flags
authRoutes.get('/status', async (c) => {
  const result = await c.env.DB.prepare(`SELECT COUNT(*) as count FROM users`).first();
  const hasUsers = ((result as any)?.count ?? 0) > 0;
  const googleEnabled = Boolean(c.env.GOOGLE_CLIENT_ID?.trim() && c.env.GOOGLE_CLIENT_SECRET?.trim());

  return c.json({
    success: true,
    hasUsers,
    googleEnabled,
    emailVerificationRequired: true,
  });
});

// Google OAuth - Redirect to Google
authRoutes.get('/google', async (c) => {
  const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return c.json({ success: false, error: 'Google 登录尚未配置' }, 503);
  }

  const origin = getRequestOrigin(c);
  const redirectUri = `${origin}/api/auth/google/callback`;
  const nonce = crypto.randomUUID();
  const state = await signOAuthState(
    { nonce, origin, exp: Date.now() + OAUTH_STATE_TTL_MS },
    getJwtSecret(c.env)
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account',
    state,
  });

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  const secureFlag = origin.startsWith('https://') ? '; Secure' : '';
  c.header(
    'Set-Cookie',
    `${OAUTH_STATE_COOKIE}=${encodeURIComponent(nonce)}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secureFlag}`
  );

  return c.redirect(authUrl);
});

// Google OAuth - Callback
authRoutes.get('/google/callback', async (c) => {
  const code = c.req.query('code');
  const state = c.req.query('state');
  const error = c.req.query('error');
  const requestOrigin = getRequestOrigin(c);
  const secureFlag = requestOrigin.startsWith('https://') ? '; Secure' : '';
  const clearCookie = `${OAUTH_STATE_COOKIE}=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;

  const redirectWithError = (origin: string, codeStr: string) => {
    c.header('Set-Cookie', clearCookie);
    return c.redirect(`${origin}/login?error=${encodeURIComponent(codeStr)}`);
  };

  if (error) {
    return redirectWithError(requestOrigin, error);
  }

  if (!code || !state) {
    return redirectWithError(requestOrigin, 'missing_code');
  }

  const verifiedState = await verifyOAuthState(state, getJwtSecret(c.env));
  const cookieNonce = parseCookie(c.req.header('Cookie'), OAUTH_STATE_COOKIE);
  if (!verifiedState || !cookieNonce || !constantTimeEqual(cookieNonce, verifiedState.nonce)) {
    return redirectWithError(requestOrigin, 'invalid_state');
  }

  const appOrigin = normalizeAppOrigin(verifiedState.origin) || requestOrigin;

  try {
    const clientId = c.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = c.env.GOOGLE_CLIENT_SECRET?.trim();

    if (!clientId || !clientSecret) {
      return redirectWithError(appOrigin, 'oauth_not_configured');
    }

    const redirectUri = `${requestOrigin}/api/auth/google/callback`;

    // Exchange code for tokens
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const tokenData = await tokenResponse.json() as { access_token?: string; error?: string };

    if (!tokenResponse.ok || tokenData.error || !tokenData.access_token) {
      console.error('Token exchange error:', tokenData.error || tokenResponse.status);
      return redirectWithError(appOrigin, 'token_exchange_failed');
    }

    // Get OIDC user info from Google (includes email_verified)
    const userInfoResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!userInfoResponse.ok) {
      return redirectWithError(appOrigin, 'oauth_failed');
    }

    const googleUser = await userInfoResponse.json() as {
      sub?: string;
      id?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    const googleId = googleUser.sub || googleUser.id;
    const googleEmail = normalizeEmail(googleUser.email);

    if (!googleId || !googleEmail) {
      return redirectWithError(appOrigin, 'oauth_failed');
    }

    if (googleUser.email_verified !== true) {
      return redirectWithError(appOrigin, 'email_not_verified');
    }

    // Check if user exists by google_id
    let user = await c.env.DB.prepare(`
      SELECT id, username, role FROM users WHERE google_id = ?
    `).bind(googleId).first() as { id: string; username: string; role?: string } | null;

    if (!user) {
      // Check if verified email already exists (link accounts)
      user = await c.env.DB.prepare(`
        SELECT id, username, role FROM users WHERE LOWER(email) = ?
      `).bind(googleEmail).first() as { id: string; username: string; role?: string } | null;

      if (user) {
        await c.env.DB.prepare(`
          UPDATE users
          SET google_id = ?,
              avatar_url = COALESCE(?, avatar_url),
              email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP)
          WHERE id = ?
        `).bind(googleId, googleUser.picture || null, user.id).run();
      } else {
        // Create new user with non-null unusable password_hash placeholder
        const userId = crypto.randomUUID();
        const rawBaseName = (googleUser.name || googleEmail.split('@')[0] || 'user').trim();
        const baseName = rawBaseName.slice(0, 16) || 'user';

        let finalUsername = baseName;
        let counter = 1;
        while (true) {
          const existing = await c.env.DB.prepare(`
            SELECT id FROM users WHERE username = ?
          `).bind(finalUsername).first();
          if (!existing) break;
          finalUsername = `${baseName.slice(0, 15)}${counter++}`;
        }

        const oauthPasswordSentinel = `oauth:google:${crypto.randomUUID()}`;
        await c.env.DB.prepare(`
          INSERT INTO users (id, username, password_hash, google_id, email, email_verified_at, avatar_url, role)
          VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, 'user')
        `).bind(
          userId,
          finalUsername,
          oauthPasswordSentinel,
          googleId,
          googleEmail,
          googleUser.picture || null
        ).run();

        user = { id: userId, username: finalUsername, role: 'user' };
      }
    }

    // Repair legacy Google identities only when Google confirms the same stored email.
    await c.env.DB.prepare(
      'UPDATE users SET email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP) WHERE id = ? AND google_id = ? AND LOWER(email) = ?'
    ).bind(user.id, googleId, googleEmail).run();

    // Update last login
    await c.env.DB.prepare(`
      UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?
    `).bind(user.id).run();

    // Generate JWT token
    const token = await signToken({
      userId: user.id,
      username: user.username,
    }, getJwtSecret(c.env));

    c.header('Set-Cookie', clearCookie);
    return c.redirect(`${appOrigin}/login?token=${encodeURIComponent(token)}&username=${encodeURIComponent(user.username)}&role=${encodeURIComponent(user.role || 'user')}`);
  } catch (error) {
    console.error('Google OAuth callback error:', error);
    return redirectWithError(appOrigin, 'oauth_failed');
  }
});
