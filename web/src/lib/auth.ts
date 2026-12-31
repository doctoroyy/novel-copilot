// Authentication API functions and types

const API_BASE = '/api';

export interface User {
  id: string;
  username: string;
  email?: string;
  avatarUrl?: string;
  emailVerified?: boolean;
  needsEmailBinding?: boolean;
  role?: string;
  creditBalance?: number;
  allowCustomProvider?: boolean;
  createdAt?: string;
  lastLoginAt?: string;
}

export interface AuthResponse {
  success: boolean;
  needsEmailBinding?: boolean;
  code?: string;
  user?: User;
  token?: string;
  error?: string;
}

export interface SendCodeResponse {
  success: boolean;
  expiresInSeconds?: number;
  cooldownSeconds?: number;
  retryAfter?: number;
  error?: string;
}

export interface AuthStatusResponse {
  hasUsers: boolean;
  googleEnabled: boolean;
  emailVerificationRequired: boolean;
}

// Token storage key
const TOKEN_KEY = 'novel_copilot_token';

// Get stored token
export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

// Set token
export function setToken(token: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(TOKEN_KEY, token);
}

// Remove token
export function removeToken(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
}

// Check if user is authenticated (has token)
export function isAuthenticated(): boolean {
  return !!getToken();
}

// Get auth headers
export function getAuthHeaders(): Record<string, string> {
  const token = getToken();
  const headers: Record<string, string> = {};

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  return headers;
}

// Send registration email verification code
export async function sendVerificationCode(email: string): Promise<SendCodeResponse> {
  const response = await fetch(`${API_BASE}/auth/send-code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email }),
  });

  return await response.json();
}

export async function sendBindEmailCode(email: string): Promise<SendCodeResponse> {
  const response = await fetch(API_BASE + '/auth/bind-email/send-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify({ email }),
  });
  return await response.json();
}

export async function verifyBindEmail(email: string, code: string): Promise<AuthResponse> {
  const response = await fetch(API_BASE + '/auth/bind-email/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify({ email, code }),
  });
  return await response.json();
}

// Register with verified email code
export async function register(
  username: string,
  email: string,
  code: string,
  password: string
): Promise<AuthResponse> {
  const response = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ username, email, code, password }),
  });

  const data = await response.json();

  if (data.success && data.token) {
    setToken(data.token);
  }

  return data;
}

// Login (supports username or email)
export async function login(
  username: string,
  password: string
): Promise<AuthResponse> {
  const response = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ username, password }),
  });

  const data = await response.json();

  if (data.success && data.token) {
    setToken(data.token);
  }

  return data;
}

// Get current user
export async function getCurrentUser(): Promise<AuthResponse> {
  const token = getToken();
  if (!token) {
    return { success: false, error: '未登录' };
  }

  try {
    const response = await fetch(`${API_BASE}/auth/me`, {
      headers: getAuthHeaders(),
    });

    return await response.json();
  } catch (error) {
    return { success: false, error: (error as Error).message };
  }
}

// Logout
export async function logout(): Promise<void> {
  removeToken();
  try {
    await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
  } catch {
    // Ignore errors, token is already removed
  }
}

// Check auth status and enabled auth providers
export async function checkAuthStatus(): Promise<AuthStatusResponse> {
  try {
    const response = await fetch(`${API_BASE}/auth/status`);
    const data = await response.json();
    return {
      hasUsers: Boolean(data.hasUsers),
      googleEnabled: Boolean(data.googleEnabled),
      emailVerificationRequired: data.emailVerificationRequired !== false,
    };
  } catch {
    return {
      hasUsers: false,
      googleEnabled: false,
      emailVerificationRequired: true,
    };
  }
}
