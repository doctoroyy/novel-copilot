import { useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { sendBindEmailCode, verifyBindEmail } from '@/lib/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { BrandMark } from '@/components/BrandMark';

export function BindEmailPage() {
  const { user, refreshUser, logout } = useAuth();
  const [email, setEmail] = useState(user?.email || '');
  const [code, setCode] = useState('');
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (deadline <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= deadline) window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const cooldown = Math.max(0, Math.ceil((deadline - now) / 1000));

  const startCooldown = (seconds: number) => {
    const current = Date.now();
    setNow(current);
    setDeadline(current + seconds * 1000);
  };

  const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

  const handleSend = async () => {
    setError(null);
    setNotice(null);
    const value = email.trim().toLowerCase();
    if (!validEmail(value)) {
      setError('请先输入有效的邮箱地址');
      return;
    }
    setSending(true);
    try {
      const result = await sendBindEmailCode(value);
      if (result.success) {
        startCooldown(result.cooldownSeconds || 60);
        setSentEmail(value);
        setCode('');
        setNotice('验证码已发送到你的邮箱，10 分钟内有效（如未收到请检查垃圾邮件箱）');
      } else {
        if (result.retryAfter && result.retryAfter > 0) startCooldown(result.retryAfter);
        setError(result.error || '发送验证码失败，请稍后重试');
      }
    } catch {
      setError('发送验证码失败，请检查网络后重试');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const value = email.trim().toLowerCase();
    if (!validEmail(value)) {
      setError('请输入有效的邮箱地址');
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError('请输入 6 位邮箱验证码');
      return;
    }
    setVerifying(true);
    try {
      const result = await verifyBindEmail(value, code);
      if (result.success) {
        const synced = await refreshUser();
        if (!synced) setError('邮箱已绑定，但登录状态同步失败，请刷新页面');
      } else {
        setError(result.error || '绑定邮箱失败，请稍后重试');
      }
    } catch {
      setError('绑定邮箱失败，请检查网络后重试');
    } finally {
      setVerifying(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    window.location.assign('/login');
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4 grid-pattern">
      <div className="w-full max-w-md">
        <div className="glass-card p-8 rounded-2xl">
          <div className="text-center mb-6">
            <div className="mb-4 flex justify-center">
              <BrandMark className="h-16 w-16" />
            </div>
            <h1 className="text-2xl font-bold gradient-text">补充邮箱以继续使用</h1>
            <p className="text-muted-foreground text-sm mt-3 leading-relaxed">
              {user?.username ? user.username + '，你好。' : ''}
              为了保障账号安全，并在需要时帮助你找回账号，请绑定并验证一个常用邮箱。完成验证后即可继续使用，原有作品和数据不会受到影响。
            </p>
          </div>

          {error && (
            <div role="alert" className="bg-destructive/10 text-destructive text-sm px-4 py-3 rounded-lg mb-4">
              {error}
            </div>
          )}
          {notice && !error && (
            <div role="status" className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-sm px-4 py-3 rounded-lg mb-4">
              {notice}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="bind-email">邮箱</Label>
              <div className="flex gap-2">
                <Input
                  id="bind-email"
                  type="email"
                  placeholder="请输入常用邮箱"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setCode('');
                    setNotice(null);
                  }}
                  className="bg-muted/50 flex-1"
                  required
                  autoComplete="email"
                  disabled={sending || verifying}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSend}
                  disabled={sending || verifying || cooldown > 0}
                  className="shrink-0 min-w-[112px]"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> :
                    cooldown > 0 ? cooldown + 's 后重试' :
                    sentEmail ? '重新发送' : '发送验证码'}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="bind-email-code">邮箱验证码</Label>
              <Input
                id="bind-email-code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="请输入 6 位数字验证码"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                className="bg-muted/50 tracking-widest"
                required
                autoComplete="one-time-code"
                disabled={verifying}
              />
            </div>

            <Button type="submit" className="w-full gradient-bg hover:opacity-90 mt-6" disabled={sending || verifying}>
              {verifying ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  验证中...
                </span>
              ) : '验证并继续使用'}
            </Button>
          </form>

          <div className="mt-6 text-center text-sm">
            <button type="button" onClick={handleLogout} className="text-primary hover:underline" disabled={verifying}>
              退出登录
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
