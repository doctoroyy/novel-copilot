import { Context, Next } from 'hono';
import type { Env } from '../worker.js';

// Simple JWT-like token structure (using base64 encoded JSON + signature)
// For production, consider using a proper JWT library compatible with Workers

const FALLBACK_JWT_SECRET = 'novel-copilot-secret-key-change-in-production';
const TOKEN_EXPIRY_HOURS = 24 * 7; // 7 days

let warnedMissingSecret = false;

export function getJwtSecret(env: Pick<Env, 'JWT_SECRET'> | undefined | null): string {
  const secret = env?.JWT_SECRET?.trim();
  if (secret) return secret;
  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn('[auth] JWT_SECRET binding missing — falling back to built-in dev secret. Set JWT_SECRET in production.');
  }
  return FALLBACK_JWT_SECRET;
}

interface TokenPayload {
  userId: string;
  username: string;
  exp: number;
}

// Extend Hono context with user info
declare module 'hono' {
  interface ContextVariableMap {
    user: TokenPayload | null;
    userId: string | null;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  let padded = str.replace(/-/g, '+').replace(/_/g, '/');
  while (padded.length % 4) padded += '=';
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64UrlEncodeUtf8(str: string): string {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function base64UrlDecodeUtf8(str: string): string {
  const bytes = base64UrlToBytes(str);
  return new TextDecoder().decode(bytes);
}

export async function signToken(payload: Omit<TokenPayload, 'exp'>, secret: string): Promise<string> {
  const exp = Date.now() + TOKEN_EXPIRY_HOURS * 60 * 60 * 1000;
  const fullPayload: TokenPayload = { ...payload, exp };

  const payloadStr = base64UrlEncodeUtf8(JSON.stringify(fullPayload));

  // Create HMAC signature using Web Crypto API
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadStr));
  const signature = bytesToBase64Url(new Uint8Array(signatureBuffer));

  return `${payloadStr}.${signature}`;
}

export async function verifyToken(token: string, secret: string): Promise<TokenPayload | null> {
  try {
    const [payloadStr, signature] = token.split('.');
    if (!payloadStr || !signature) return null;

    // Verify signature
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const signatureBytes = base64UrlToBytes(signature);
    const isValid = await crypto.subtle.verify('HMAC', key, signatureBytes, encoder.encode(payloadStr));

    if (!isValid) return null;

    // Parse payload
    const payload: TokenPayload = JSON.parse(base64UrlDecodeUtf8(payloadStr));

    // Check expiration
    if (payload.exp < Date.now()) return null;

    return payload;
  } catch {
    return null;
  }
}

function allowsQueryTokenForSse(path: string): boolean {
  if (path === '/api/active-tasks') return true;
  return /^\/api\/projects\/[^/]+\/active-task$/.test(path);
}

// Middleware that requires authentication
export function authMiddleware() {
  return async (c: Context<{ Bindings: Env }>, next: Next) => {
    const authHeader = c.req.header('Authorization');

    const acceptHeader = c.req.header('Accept') || '';
    const isSseRequest = c.req.method === 'GET'
      && allowsQueryTokenForSse(c.req.path)
      && (c.req.query('stream') === '1' || acceptHeader.includes('text/event-stream'));

    let token: string | null = null;
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.substring(7);
    } else if (isSseRequest) {
      token = c.req.query('token') || null;
    }

    if (!token) {
      return c.json({ success: false, error: '未登录，请先登录' }, 401);
    }

    const payload = await verifyToken(token, getJwtSecret(c.env));

    if (!payload) {
      return c.json({ success: false, error: '登录已过期，请重新登录' }, 401);
    }

    c.set('user', payload);
    c.set('userId', payload.userId);

    await next();
  };
}

// Optional auth middleware - sets user if valid token, but doesn't require it
export function optionalAuthMiddleware() {
  return async (c: Context<{ Bindings: Env }>, next: Next) => {
    const authHeader = c.req.header('Authorization');

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      const payload = await verifyToken(token, getJwtSecret(c.env));

      if (payload) {
        c.set('user', payload);
        c.set('userId', payload.userId);
      } else {
        c.set('user', null);
        c.set('userId', null);
      }
    } else {
      c.set('user', null);
      c.set('userId', null);
    }

    await next();
  };
}

// Password hashing using Web Crypto API (PBKDF2)
const SALT_LENGTH = 16;
const ITERATIONS = 100000;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: ITERATIONS,
      hash: 'SHA-256',
    },
    key,
    256
  );

  const hashArray = new Uint8Array(derivedBits);
  const saltHex = Array.from(salt).map(b => b.toString(16).padStart(2, '0')).join('');
  const hashHex = Array.from(hashArray).map(b => b.toString(16).padStart(2, '0')).join('');

  return `${saltHex}:${hashHex}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  try {
    if (!storedHash || storedHash.startsWith('oauth:')) return false;
    const [saltHex, hashHex] = storedHash.split(':');
    if (!saltHex || !hashHex) return false;

    const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map(byte => parseInt(byte, 16)));
    const encoder = new TextEncoder();

    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );

    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt,
        iterations: ITERATIONS,
        hash: 'SHA-256',
      },
      key,
      256
    );

    const hashArray = new Uint8Array(derivedBits);
    const newHashHex = Array.from(hashArray).map(b => b.toString(16).padStart(2, '0')).join('');

    return newHashHex === hashHex;
  } catch {
    return false;
  }
}
