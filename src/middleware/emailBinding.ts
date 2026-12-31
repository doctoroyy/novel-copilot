import type { Context, Next } from 'hono';
import type { Env } from '../worker.js';
import { verifyToken, getJwtSecret } from './authMiddleware.js';

export function needsEmailBinding(user: { email?: string | null; email_verified_at?: string | number | null }): boolean {
  return !user.email?.trim() || !user.email_verified_at;
}

const ALLOWED = new Set([
  'GET /api/auth/me',
  'HEAD /api/auth/me',
  'GET /api/auth/status',
  'HEAD /api/auth/status',
  'POST /api/auth/logout',
  'POST /api/auth/bind-email/send-code',
  'POST /api/auth/bind-email/verify',
  'POST /api/auth/login',
  'GET /api/health',
]);

// Applies to every authenticated user, including administrators.
export async function emailBindingMiddleware(c: Context<{ Bindings: Env }>, next: Next) {
  const method = c.req.method.toUpperCase();
  if (method === 'OPTIONS') return next();

  const path = c.req.path.replace(/\/+$/, '');
  if (ALLOWED.has(method + ' ' + path)) return next();

  const tokens = new Set<string>();
  const header = c.req.header('Authorization');
  if (header?.startsWith('Bearer ')) tokens.add(header.substring(7));
  for (const token of c.req.queries('token') || []) tokens.add(token);
  if (tokens.size === 0) return next();

  const checked = new Set<string>();
  for (const token of tokens) {
    const payload = await verifyToken(token, getJwtSecret(c.env));
    if (!payload?.userId || checked.has(payload.userId)) continue;
    checked.add(payload.userId);
    const user = await c.env.DB.prepare(
      'SELECT email, email_verified_at FROM users WHERE id = ?'
    ).bind(payload.userId).first<{ email: string | null; email_verified_at: string | null }>();
    if (user && needsEmailBinding(user)) {
      return c.json({
        success: false,
        code: 'EMAIL_BINDING_REQUIRED',
        error: '请先绑定并验证邮箱后再继续使用',
        needsEmailBinding: true,
      }, 403);
    }
  }
  return next();
}
