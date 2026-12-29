import { Injectable } from '@nestjs/common';

export type EmailDeliveryStatus = 'sent' | 'not_configured' | 'failed';
export interface EmailDelivery { status: EmailDeliveryStatus; providerId?: string; error?: string }
export interface EmailMessage { to: string; subject: string; heading: string; paragraphs: string[]; actionLabel?: string; actionUrl?: string }

export function emailStatus(env: NodeJS.ProcessEnv = process.env): { configured: boolean; from: string | null; appUrl: string } {
  return {
    configured: Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim()),
    from: env.EMAIL_FROM?.trim() || null,
    appUrl: (env.APP_URL?.trim() || 'https://projecterp-web.vercel.app').replace(/\/$/, ''),
  };
}

export function renderEmail(message: EmailMessage): { html: string; text: string } {
  const paragraphs = message.paragraphs.map((p) => `<p style="margin:0 0 16px;line-height:1.6;color:#44403c">${escapeHtml(p)}</p>`).join('');
  const action = message.actionUrl && message.actionLabel
    ? `<p style="margin:24px 0"><a href="${escapeHtml(message.actionUrl)}" style="display:inline-block;background:#166534;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700">${escapeHtml(message.actionLabel)}</a></p><p style="font-size:13px;color:#78716c;word-break:break-all">${escapeHtml(message.actionUrl)}</p>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#fafaf9;font-family:Arial,sans-serif"><main style="max-width:600px;margin:32px auto;background:#fff;border:1px solid #e7e5e4;border-radius:14px;padding:32px"><p style="margin:0 0 8px;color:#166534;font-weight:800;letter-spacing:.08em">SOFTVISORY</p><h1 style="margin:0 0 20px;color:#1c1917;font-size:26px">${escapeHtml(message.heading)}</h1>${paragraphs}${action}<hr style="border:0;border-top:1px solid #e7e5e4;margin:28px 0"><p style="font-size:13px;color:#78716c">Smart Business Nepal · Innovate · Build · Grow</p></main></body></html>`;
  const text = [message.heading, '', ...message.paragraphs, ...(message.actionUrl ? ['', `${message.actionLabel ?? 'Open link'}: ${message.actionUrl}`] : []), '', 'Softvisory — Smart Business Nepal'].join('\n');
  return { html, text };
}

@Injectable()
export class EmailService {
  status() { return emailStatus(); }
  appUrl(): string { return emailStatus().appUrl; }

  async send(message: EmailMessage): Promise<EmailDelivery> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.EMAIL_FROM?.trim();
    if (!apiKey || !from) return { status: 'not_configured' };
    const rendered = renderEmail(message);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [message.to], subject: message.subject, html: rendered.html, text: rendered.text }),
      });
      const body = await response.json().catch(() => ({})) as { id?: string; message?: string; name?: string };
      if (!response.ok) {
        const error = body.message || body.name || `Resend returned ${response.status}`;
        console.error(`[email] delivery failed: ${error}`);
        return { status: 'failed', error };
      }
      return { status: 'sent', providerId: body.id };
    } catch (error) {
      const messageText = error instanceof Error ? error.message : 'Email delivery failed';
      console.error(`[email] delivery failed: ${messageText}`);
      return { status: 'failed', error: messageText };
    }
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
}
