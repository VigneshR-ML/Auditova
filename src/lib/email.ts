// Transactional email. With RESEND_API_KEY set, mail is sent through Resend;
// otherwise every message is recorded in the email_outbox table (visible in
// development and useful for tests) and reported as not sent.

import { execute, queryOne } from '@/lib/db';
import { appUrl } from '@/lib/env';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  kind: 'verify_email' | 'reset_password' | 'welcome' | 'audit_complete' | 'account_deleted';
  userId?: string | null;
}

export interface SendResult {
  id: string | null;
  sent: boolean;
  provider: 'resend' | 'outbox';
  error?: string;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

export function fromAddress(): string {
  return process.env.EMAIL_FROM || 'Auditova <onboarding@resend.dev>';
}

export async function sendEmail(msg: EmailMessage): Promise<SendResult> {
  const inserted = await queryOne<{ id: string }>(
    `insert into email_outbox (user_id, to_email, subject, html, text, kind, provider)
     values ($1, $2, $3, $4, $5, $6, 'outbox') returning id`,
    [msg.userId ?? null, msg.to, msg.subject.slice(0, 300), msg.html, msg.text, msg.kind],
  );
  const id = inserted?.id ?? null;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { id, sent: false, provider: 'outbox' };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: fromAddress(), to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => null)) as { id?: string; message?: string } | null;
    if (!res.ok) {
      const err = (json?.message || `Resend returned HTTP ${res.status}`).slice(0, 300);
      if (id) await execute(`update email_outbox set error = $2 where id = $1`, [id, err]);
      console.warn('[email] Resend error:', err);
      return { id, sent: false, provider: 'outbox', error: err };
    }
    if (id) {
      await execute(`update email_outbox set provider = 'resend', provider_id = $2, sent_at = now(), error = null where id = $1`, [id, json?.id ?? null]);
    }
    return { id, sent: true, provider: 'resend' };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 300) : 'Email request failed';
    if (id) await execute(`update email_outbox set error = $2 where id = $1`, [id, message]);
    console.warn('[email] send failed:', message);
    return { id, sent: false, provider: 'outbox', error: message };
  }
}

// ── Templates ────────────────────────────────────────────────────────────────

function layout(opts: { preheader: string; heading: string; bodyHtml: string; cta?: { label: string; url: string }; footnote?: string }): string {
  const cta = opts.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0"><tr><td style="background:#8A1C1C;border-radius:4px"><a href="${escapeHtml(opts.cta.url)}" style="display:inline-block;padding:13px 24px;color:#F3EEE4;font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:600;text-decoration:none">${escapeHtml(opts.cta.label)}</a></td></tr></table>
       <p style="font-size:12px;color:#7a6f63;word-break:break-all;margin:0 0 18px">Or paste this link into your browser:<br>${escapeHtml(opts.cta.url)}</p>`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(opts.heading)}</title></head>
<body style="margin:0;padding:0;background:#F3EEE4;color:#191512">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(opts.preheader)}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3EEE4;padding:32px 16px"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FBF8F1;border:1px solid #D9CFBF;border-radius:6px">
      <tr><td style="padding:26px 32px 0">
        <div style="font-family:'IBM Plex Mono',Menlo,monospace;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8A1C1C">Auditova · Evidence Courtroom</div>
        <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.2;margin:14px 0 6px;color:#191512">${escapeHtml(opts.heading)}</h1>
        <div style="height:2px;width:44px;background:#A87B2F;margin:10px 0 20px"></div>
      </td></tr>
      <tr><td style="padding:0 32px 8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#2b2520">
        ${opts.bodyHtml}
        ${cta}
      </td></tr>
      <tr><td style="padding:16px 32px 24px;border-top:1px solid #E4DBCB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#7a6f63">
        ${opts.footnote ?? 'Every verdict cited. Every citation verified.'}<br>
        Auditova sends transactional email only for your account and audits.
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

function greeting(name: string): string {
  const first = (name || '').trim().split(/\s+/)[0];
  return first ? `Hi ${escapeHtml(first)},` : 'Hi there,';
}

export function verifyEmailTemplate(name: string, url: string): { subject: string; html: string; text: string } {
  const subject = 'Verify your email to open your Auditova docket';
  const heading = 'Confirm your email';
  const intro = `${greeting(name)} confirm this address so we can open your courtroom and send verdict notices. The link expires in 24 hours.`;
  const html = layout({
    preheader: 'One click to verify your Auditova email address.',
    heading,
    bodyHtml: `<p style="margin:0 0 12px">${intro}</p><p style="margin:0 0 12px">If you did not create an Auditova account, ignore this email — nothing was activated.</p>`,
    cta: { label: 'Verify email', url },
  });
  const text = `${greeting(name)}\n\nConfirm your Auditova email address by opening this link (expires in 24 hours):\n${url}\n\nIf you did not create an account, ignore this email.\n\n— Auditova`;
  return { subject, html, text };
}

export function resetPasswordTemplate(name: string, url: string): { subject: string; html: string; text: string } {
  const subject = 'Reset your Auditova password';
  const heading = 'Reset your password';
  const html = layout({
    preheader: 'Password reset link — expires in 60 minutes.',
    heading,
    bodyHtml: `<p style="margin:0 0 12px">${greeting(name)} we received a request to reset your Auditova password. This link expires in 60 minutes and can be used once.</p><p style="margin:0 0 12px">If you did not ask for a reset, you can ignore this email — your password stays unchanged.</p>`,
    cta: { label: 'Choose a new password', url },
  });
  const text = `${greeting(name)}\n\nReset your Auditova password (link expires in 60 minutes, single use):\n${url}\n\nIf you did not request this, ignore this email.\n\n— Auditova`;
  return { subject, html, text };
}

export function welcomeTemplate(name: string): { subject: string; html: string; text: string } {
  const subject = 'Your Auditova docket is open';
  const url = `${appUrl()}/app`;
  const html = layout({
    preheader: 'Put your first idea on the stand.',
    heading: 'The court is in session',
    bodyHtml: `<p style="margin:0 0 12px">${greeting(name)} your account is ready. File an idea, and Auditova gathers public evidence, scores 14 weighted dimensions, runs an adversarial hearing and returns a cited verdict: BUILD, PIVOT or KILL.</p><p style="margin:0 0 12px">Every claim in the ruling is checked against the retrieved sources — uncited dimensions are capped at 30/100, and the report ends with a 14-day test plan.</p>`,
    cta: { label: 'Open your docket', url },
  });
  const text = `${greeting(name)}\n\nYour Auditova account is ready. File an idea and get a cited verdict:\n${url}\n\n— Auditova`;
  return { subject, html, text };
}

export function auditCompleteTemplate(input: {
  name: string;
  caseTitle: string;
  verdict: string;
  score: number;
  runId: string;
}): { subject: string; html: string; text: string } {
  const url = `${appUrl()}/app/runs/${input.runId}`;
  const subject = `Verdict ready: ${input.verdict} — ${input.caseTitle}`;
  const verdictColor = input.verdict === 'BUILD' ? '#1E3A2F' : input.verdict === 'KILL' ? '#8A1C1C' : '#A87B2F';
  const html = layout({
    preheader: `“${input.caseTitle}” scored ${input.score}/100.`,
    heading: 'The court has ruled',
    bodyHtml: `<p style="margin:0 0 12px">${greeting(input.name)} the hearing for <strong>${escapeHtml(input.caseTitle)}</strong> is closed.</p>
      <p style="margin:0 0 6px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:${verdictColor}"><strong>${escapeHtml(input.verdict)}</strong> · ${input.score}/100</p>
      <p style="margin:0 0 12px">The full report includes the 14-dimension scorecard, exhibits, the debate transcript, the citation-faithfulness audit and a 14-day test plan.</p>`,
    cta: { label: 'Read the ruling', url },
  });
  const text = `${greeting(input.name)}\n\nThe hearing for “${input.caseTitle}” is closed: ${input.verdict} (${input.score}/100).\n\nRead the ruling:\n${url}\n\n— Auditova`;
  return { subject, html, text };
}

export function accountDeletedTemplate(name: string): { subject: string; html: string; text: string } {
  const subject = 'Your Auditova account has been deleted';
  const html = layout({
    preheader: 'Your account and case files have been removed.',
    heading: 'Account deleted',
    bodyHtml: `<p style="margin:0 0 12px">${greeting(name)} your Auditova account and its case files, reports and evidence were deleted at your request. This is the final email we will send to this address.</p>`,
  });
  const text = `${greeting(name)}\n\nYour Auditova account and its case files were deleted at your request.\n\n— Auditova`;
  return { subject, html, text };
}
