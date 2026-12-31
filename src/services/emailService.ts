import type { Env } from '../worker.js';

const DEFAULT_EMAIL_FROM = 'noreply@doctoroyy.net';
const DEFAULT_EMAIL_FROM_NAME = 'Novel Copilot';

export interface SendVerificationEmailResult {
  ok: boolean;
  provider?: 'resend' | 'cloudflare';
  messageId?: string;
  error?: string;
  code?: string;
}

export async function sendVerificationCodeEmail(
  env: Pick<Env, 'EMAIL' | 'EMAIL_FROM' | 'EMAIL_FROM_NAME' | 'RESEND_API_KEY'>,
  toEmail: string,
  code: string,
  expiresMinutes = 10,
  purpose: 'register' | 'bind' = 'register'
): Promise<SendVerificationEmailResult> {
  const fromEmail = env.EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM;
  const fromName = env.EMAIL_FROM_NAME?.trim() || DEFAULT_EMAIL_FROM_NAME;
  const action = purpose === 'bind' ? '绑定邮箱' : '注册';
  const actionText = purpose === 'bind' ? '为 Novel Copilot 账号绑定邮箱' : '注册 Novel Copilot 账号';
  const subject = `【Novel Copilot】${action}验证码：${code}`;
  const text = [
    '你好，',
    '',
    `你正在${actionText}，本次邮箱验证码为：${code}`,
    '',
    `验证码在 ${expiresMinutes} 分钟内有效，请勿泄露给他人。`,
    '如果这不是你的操作，请忽略此邮件。',
    '',
    '—— Novel Copilot',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;color:#0f172a;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;">
    <h2 style="margin:0 0 12px;font-size:20px;color:#0f172a;">Novel Copilot ${action}验证</h2>
    <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">
      你好，你正在${actionText}，请在页面中输入以下 6 位邮箱验证码：
    </p>
    <div style="margin:0 0 20px;padding:16px;background:#f1f5f9;border-radius:8px;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px;color:#0f172a;">
      ${code}
    </div>
    <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#64748b;">
      验证码在 <strong>${expiresMinutes} 分钟</strong>内有效，请勿泄露给他人。
    </p>
    <p style="margin:0;font-size:12px;color:#94a3b8;">
      如果这不是你的操作，请直接忽略此邮件。
    </p>
  </div>
</body>
</html>`;

  // Priority 1: Resend API if configured
  const resendKey = env.RESEND_API_KEY?.trim();
  if (resendKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${fromName} <${fromEmail}>`,
          to: [toEmail],
          subject,
          html,
          text,
        }),
      });
      const data = await resp.json().catch(() => ({})) as { id?: string; message?: string; name?: string };
      if (!resp.ok) {
        return {
          ok: false,
          provider: 'resend',
          code: data.name || `HTTP_${resp.status}`,
          error: data.message || '邮件发送失败，请稍后重试',
        };
      }
      return { ok: true, provider: 'resend', messageId: data.id };
    } catch (err) {
      return {
        ok: false,
        provider: 'resend',
        error: `邮件发送异常：${(err as Error).message}`,
      };
    }
  }

  // Priority 2: Cloudflare Email Sending binding
  if (env.EMAIL) {
    try {
      const result = await env.EMAIL.send({
        to: toEmail,
        from: { email: fromEmail, name: fromName },
        subject,
        html,
        text,
      });
      return {
        ok: true,
        provider: 'cloudflare',
        messageId: result && typeof result === 'object' ? result.messageId : undefined,
      };
    } catch (err) {
      const e = err as { code?: string; message?: string };
      const rawMsg = e?.message || String(err);
      const rawCode = e?.code || '';
      if (
        rawMsg.includes('recipient_plan_restricted')
        || rawMsg.includes('E_RECIPIENT_NOT_ALLOWED')
        || rawCode === 'E_RECIPIENT_NOT_ALLOWED'
      ) {
        return {
          ok: false,
          provider: 'cloudflare',
          code: 'E_RECIPIENT_NOT_ALLOWED',
          error: '当前邮件服务仅支持已验证收件邮箱（请升级 Cloudflare Workers Paid 或配置 RESEND_API_KEY）',
        };
      }
      return {
        ok: false,
        provider: 'cloudflare',
        code: rawCode || 'CF_EMAIL_ERROR',
        error: `验证码邮件发送失败：${rawMsg}`,
      };
    }
  }

  return {
    ok: false,
    code: 'EMAIL_NOT_CONFIGURED',
    error: '邮件发送服务尚未配置，请联系管理员',
  };
}
