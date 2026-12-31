import React, { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { checkAuthStatus, sendVerificationCode, setToken } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { BrandMark } from '@/components/BrandMark';
import { Loader2 } from 'lucide-react';

export function LoginPage() {
  const { login, register, refreshUser, loading, error, clearError } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'login' | 'register'>('login');

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [googleEnabled, setGoogleEnabled] = useState(false);

  // Check enabled auth providers
  useEffect(() => {
    let active = true;
    void checkAuthStatus().then((status) => {
      if (active) {
        setGoogleEnabled(status.googleEnabled);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Countdown timer for verification code resend
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  // Handle OAuth callback - check for token in URL
  useEffect(() => {
    const handleOAuthCallback = async () => {
      const token = searchParams.get('token');
      const oauthError = searchParams.get('error');

      if (oauthError) {
        const errorMessages: Record<string, string> = {
          'missing_code': '授权失败：缺少授权码',
          'invalid_state': '授权校验失败或已过期，请重新点击 Google 登录',
          'email_not_verified': '该 Google 账号的邮箱尚未验证，无法登录',
          'oauth_not_configured': 'Google 登录尚未配置',
          'token_exchange_failed': '令牌交换失败，请稍后重试',
          'oauth_failed': 'Google 登录失败，请稍后重试',
          'access_denied': '你取消了 Google 授权',
        };
        setLocalError(errorMessages[oauthError] || `OAuth 错误: ${oauthError}`);
        setSearchParams({});
        return;
      }

      if (token) {
        setToken(token);
        setSearchParams({});
        const synced = await refreshUser();
        if (synced) {
          navigate('/', { replace: true });
        } else {
          setLocalError('登录状态同步失败，请重试');
        }
      }
    };

    void handleOAuthCallback();
  }, [searchParams, setSearchParams, navigate, refreshUser]);

  const handleSendCode = async () => {
    setLocalError(null);
    setCodeNotice(null);
    clearError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setLocalError('请先输入有效的邮箱地址');
      return;
    }

    setSendingCode(true);
    try {
      const result = await sendVerificationCode(trimmedEmail);
      if (result.success) {
        setCooldown(result.cooldownSeconds || 60);
        setCodeNotice('验证码已发送到你的邮箱，10 分钟内有效（如未收到请检查垃圾邮件箱）');
      } else {
        if (result.retryAfter && result.retryAfter > 0) {
          setCooldown(result.retryAfter);
        }
        setLocalError(result.error || '发送验证码失败，请稍后重试');
      }
    } catch (err) {
      setLocalError((err as Error).message || '发送验证码失败');
    } finally {
      setSendingCode(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearError();

    if (mode === 'register') {
      if (!email.trim()) {
        setLocalError('请输入邮箱地址');
        return;
      }
      if (!/^\d{6}$/.test(code.trim())) {
        setLocalError('请输入 6 位邮箱验证码');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('两次输入的密码不一致');
        return;
      }
      await register(username, email.trim(), code.trim(), password);
    } else {
      await login(username, password);
    }
  };

  const handleGoogleLogin = () => {
    window.location.href = '/api/auth/google';
  };

  const toggleMode = () => {
    setMode(mode === 'login' ? 'register' : 'login');
    setLocalError(null);
    setCodeNotice(null);
    clearError();
  };

  const displayError = localError || error;

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4 grid-pattern">
      <div className="w-full max-w-md">
        <div className="glass-card p-8 rounded-2xl">
          {/* Logo/Title */}
          <div className="text-center mb-8">
            <div className="mb-4 flex justify-center">
              <BrandMark className="h-16 w-16" />
            </div>
            <h1 className="text-2xl font-bold gradient-text">Novel Copilot</h1>
            <p className="text-muted-foreground text-sm mt-2">
              {mode === 'login' ? '登录以继续' : '使用邮箱验证创建新账户'}
            </p>
          </div>

          {/* Error Display */}
          {displayError && (
            <div className="bg-destructive/10 text-destructive text-sm px-4 py-3 rounded-lg mb-6">
              {displayError}
            </div>
          )}

          {/* Code Sent Notice */}
          {codeNotice && !displayError && (
            <div className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-sm px-4 py-3 rounded-lg mb-6">
              {codeNotice}
            </div>
          )}

          {/* Google Login Button (shown when Google OAuth is configured) */}
          {googleEnabled && (
            <>
              <Button
                type="button"
                variant="outline"
                className="w-full mb-6 py-6 text-base font-medium hover:bg-muted/80"
                onClick={handleGoogleLogin}
                disabled={loading}
              >
                <svg className="w-5 h-5 mr-3" viewBox="0 0 24 24">
                  <path
                    fill="currentColor"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="currentColor"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="currentColor"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="currentColor"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                使用 Google 登录
              </Button>

              {/* Divider */}
              <div className="relative mb-6">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-border"></div>
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-background px-4 text-muted-foreground">或使用账号密码</span>
                </div>
              </div>
            </>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="username">{mode === 'login' ? '用户名或邮箱' : '用户名'}</Label>
              <Input
                id="username"
                type="text"
                placeholder={mode === 'login' ? '请输入用户名或邮箱' : '请输入 2-20 位用户名'}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="bg-muted/50"
                required
                autoComplete="username"
                minLength={2}
                maxLength={mode === 'login' ? 254 : 20}
              />
            </div>

            {mode === 'register' && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="email">邮箱</Label>
                  <div className="flex gap-2">
                    <Input
                      id="email"
                      type="email"
                      placeholder="请输入常用邮箱"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="bg-muted/50 flex-1"
                      required
                      autoComplete="email"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleSendCode}
                      disabled={sendingCode || cooldown > 0 || loading}
                      className="shrink-0 min-w-[112px]"
                    >
                      {sendingCode ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : cooldown > 0 ? (
                        `${cooldown}s 后重试`
                      ) : (
                        '发送验证码'
                      )}
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="code">邮箱验证码</Label>
                  <Input
                    id="code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="请输入 6 位数字验证码"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="bg-muted/50 tracking-widest"
                    required
                    autoComplete="one-time-code"
                  />
                </div>
              </>
            )}

            <div className="space-y-2">
              <Label htmlFor="password">密码</Label>
              <Input
                id="password"
                type="password"
                placeholder="请输入密码（至少 6 位）"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="bg-muted/50"
                required
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={6}
              />
            </div>

            {mode === 'register' && (
              <div className="space-y-2">
                <Label htmlFor="confirmPassword">确认密码</Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  placeholder="请再次输入密码"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="bg-muted/50"
                  required
                  autoComplete="new-password"
                  minLength={6}
                />
              </div>
            )}

            <Button
              type="submit"
              className="w-full gradient-bg hover:opacity-90 mt-6"
              disabled={loading}
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  处理中...
                </span>
              ) : (
                mode === 'login' ? '登录' : '注册'
              )}
            </Button>
          </form>

          {/* Toggle Mode */}
          <div className="mt-6 text-center text-sm">
            <span className="text-muted-foreground">
              {mode === 'login' ? '没有账户？' : '已有账户？'}
            </span>
            <button
              type="button"
              onClick={toggleMode}
              className="text-primary hover:underline ml-1"
            >
              {mode === 'login' ? '立即注册' : '返回登录'}
            </button>
          </div>
        </div>

        {/* Footer */}
        <p className="text-center text-xs text-muted-foreground mt-6">
          AI 驱动的小说创作平台
        </p>
      </div>
    </div>
  );
}
