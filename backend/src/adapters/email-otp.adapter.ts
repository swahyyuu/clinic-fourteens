import net from 'node:net';
import type pg from 'pg';
import { getEnv } from '../config/env.js';
import { pool } from '../db/client.js';
import { safeOutboundFetch } from '../security/ssrf-guard.js';

export const EMAIL_RETRY_BACKOFF_SECONDS = [10, 60, 300] as const;

export interface OutboundEmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailOtpAdapter {
  sendEmail(message: OutboundEmailMessage): Promise<void>;
}

export function nextOutboxRetryAt(attemptsAfterFailure: number, now = new Date()): Date | null {
  if (attemptsAfterFailure < 1 || attemptsAfterFailure > EMAIL_RETRY_BACKOFF_SECONDS.length) {
    return null;
  }
  const delaySec = EMAIL_RETRY_BACKOFF_SECONDS[attemptsAfterFailure - 1]!;
  return new Date(now.getTime() + delaySec * 1000);
}

export function assertAllowedSmtpHost(host: string, configuredHost: string): void {
  const target = host.trim().toLowerCase();
  const allowed = configuredHost.trim().toLowerCase();
  if (!target || target !== allowed) {
    throw new Error('SSRF_BLOCKED: SMTP host does not match configured mail relay');
  }
  if (target === '169.254.169.254' || target === 'metadata.google.internal') {
    throw new Error('SSRF_BLOCKED: Metadata host rejected');
  }
}

export function buildSmtpMessage(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
}): string {
  const sanitizeHeader = (value: string) => value.replace(/[\r\n]/g, ' ').trim();
  const normalizedBody = input.text.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
  return [
    `From: <${sanitizeHeader(input.from)}>`,
    `To: <${sanitizeHeader(input.to)}>`,
    `Subject: ${sanitizeHeader(input.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    normalizedBody,
    '',
  ].join('\r\n');
}

function sendRawSmtp(params: {
  host: string;
  port: number;
  from: string;
  to: string;
  message: string;
  timeoutMs?: number;
}): Promise<void> {
  // shortcut: unauthenticated plaintext SMTP for local Mailpit relay; use Brevo/Resend HTTPS adapters in production
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: params.host, port: params.port });
    const timeoutMs = params.timeoutMs ?? 5000;
    let settled = false;
    let buffer = '';
    let step = 0;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(timeoutMs, () => finish(new Error('SMTP connection timed out')));
    socket.on('error', (err) => finish(err));

    const commands = [
      'EHLO clinicfourteens.local',
      `MAIL FROM:<${params.from.replace(/[\r\n<>]/g, '')}>`,
      `RCPT TO:<${params.to.replace(/[\r\n<>]/g, '')}>`,
      'DATA',
      `${params.message}\r\n.`,
      'QUIT',
    ];

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line) continue;
        // Wait for final line of multi-line SMTP responses (status code followed by space)
        if (!/^[0-9]{3} /.test(line)) continue;
        const code = Number(line.slice(0, 3));
        if (code >= 400) {
          finish(new Error(`SMTP relay rejected command with status ${code}`));
          return;
        }
        if (step >= commands.length) {
          finish();
          return;
        }
        const cmd = commands[step++]!;
        socket.write(`${cmd}\r\n`);
      }
    });
  });
}

export class MailpitSmtpAdapter implements EmailOtpAdapter {
  constructor(
    private readonly config: { host: string; port: number; from: string },
  ) {}

  async sendEmail(message: OutboundEmailMessage): Promise<void> {
    assertAllowedSmtpHost(this.config.host, this.config.host);
    const raw = buildSmtpMessage({
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
    });
    await sendRawSmtp({
      host: this.config.host,
      port: this.config.port,
      from: this.config.from,
      to: message.to,
      message: raw,
    });
  }
}

export class BrevoEmailAdapter implements EmailOtpAdapter {
  constructor(private readonly config: { apiKey?: string; from: string }) {}

  async sendEmail(message: OutboundEmailMessage): Promise<void> {
    if (!this.config.apiKey) {
      throw new Error('EMAIL_ADAPTER_CONFIG: Brevo API key is not configured');
    }
    const res = await safeOutboundFetch(
      'https://api.brevo.com/v3/smtp/email',
      ['api.brevo.com'],
      {
        method: 'POST',
        headers: {
          'api-key': this.config.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { email: this.config.from, name: 'Clinic Fourteens' },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Brevo API returned HTTP ${res.status}`);
    }
  }
}

export class ResendEmailAdapter implements EmailOtpAdapter {
  constructor(private readonly config: { apiKey?: string; from: string }) {}

  async sendEmail(message: OutboundEmailMessage): Promise<void> {
    if (!this.config.apiKey) {
      throw new Error('EMAIL_ADAPTER_CONFIG: Resend API key is not configured');
    }
    const res = await safeOutboundFetch(
      'https://api.resend.com/emails',
      ['api.resend.com'],
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.config.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`Resend API returned HTTP ${res.status}`);
    }
  }
}

export function createEmailOtpAdapter(): EmailOtpAdapter {
  const env = getEnv();
  if (env.EMAIL_ADAPTER === 'brevo') {
    return new BrevoEmailAdapter({ apiKey: env.EMAIL_API_KEY, from: env.EMAIL_FROM_ADDRESS });
  }
  if (env.EMAIL_ADAPTER === 'resend') {
    return new ResendEmailAdapter({ apiKey: env.EMAIL_API_KEY, from: env.EMAIL_FROM_ADDRESS });
  }
  return new MailpitSmtpAdapter({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    from: env.EMAIL_FROM_ADDRESS,
  });
}

export type EmailTemplate =
  | 'REGISTER_VERIFY_OTP'
  | 'PASSWORD_RESET_OTP'
  | 'PIN_RESET_OTP'
  | 'EMAIL_CHANGE_OTP'
  | 'EMAIL_CHANGE_REQUEST_ALERT'
  | 'EMAIL_CHANGE_CONFIRMED_ALERT'
  | 'PHONE_CHANGE_OTP_SINK'
  | 'PASSWORD_CHANGED_ALERT'
  | 'WALLET_LINK_OTP'
  | 'STAFF_INVITE_OTP'
  | 'DEVELOPER_STEP_UP_OTP';

export function renderEmailTemplate(
  template: string,
  payload: Record<string, unknown>,
  origins?: { shopOrigin: string; doctorOrigin: string; opsOrigin: string },
): { subject: string; text: string } {
  const code = String(payload.code ?? '');
  const shopOrigin = (origins?.shopOrigin ?? process.env.SHOP_ORIGIN ?? 'http://shop.localhost').replace(/\/+$/, '');
  const doctorOrigin = (origins?.doctorOrigin ?? process.env.DOCTOR_ORIGIN ?? 'http://doctor.localhost').replace(/\/+$/, '');
  const opsOrigin = (origins?.opsOrigin ?? process.env.OPS_ORIGIN ?? 'http://ops.localhost').replace(/\/+$/, '');

  if (template === 'PASSWORD_RESET_OTP') {
    return {
      subject: 'Clinic Fourteens — Password reset verification code',
      text: `Your Clinic Fourteens password reset code is ${code}. It expires in 10 minutes. Sign in at ${shopOrigin}/login once reset. If you did not request this, you can safely ignore this message.`,
    };
  }
  if (template === 'PIN_RESET_OTP') {
    return {
      subject: 'Clinic Fourteens — Login PIN reset verification code',
      text: `Your Clinic Fourteens 6-digit login PIN reset code is ${code}. It expires in 10 minutes. Return to ${shopOrigin}/login to sign in. If you did not request this, you can safely ignore this message.`,
    };
  }
  if (template === 'EMAIL_CHANGE_OTP') {
    return {
      subject: 'Clinic Fourteens — Confirm your new email address',
      text: `Your 6-digit verification code to change your Clinic Fourteens email address is ${code}. It expires in 10 minutes. Enter this code on ${shopOrigin}/account/profile. If you did not request this, ignore this message.`,
    };
  }
  if (template === 'EMAIL_CHANGE_REQUEST_ALERT') {
    const maskedTarget = String(payload.maskedNewEmail ?? 'a new email address');
    return {
      subject: 'Clinic Fourteens — Security alert: Email change requested',
      text: `A request was made to change your Clinic Fourteens account email to ${maskedTarget}. Your current email remains active until the 6-digit code sent to the new address is confirmed. If this was not you, change your password immediately at ${shopOrigin}/account/profile and contact support.`,
    };
  }
  if (template === 'EMAIL_CHANGE_CONFIRMED_ALERT') {
    const maskedTarget = String(payload.maskedNewEmail ?? 'a new email address');
    return {
      subject: 'Clinic Fourteens — Security alert: Account email changed',
      text: `Your Clinic Fourteens account email address has been changed to ${maskedTarget}. Other active devices have been signed out. If you did not authorize this change, contact Clinic Fourteens support immediately.`,
    };
  }
  if (template === 'PHONE_CHANGE_OTP_SINK') {
    const maskedPhone = String(payload.maskedPhone ?? 'your new phone number');
    return {
      subject: 'Clinic Fourteens — Phone number verification code',
      text: `SMS/WhatsApp OTP delivery for ${maskedPhone}: Your 6-digit verification code is ${code}. It expires in 10 minutes. Enter this code on ${shopOrigin}/account/profile to finish updating your phone number.`,
    };
  }
  if (template === 'PASSWORD_CHANGED_ALERT') {
    return {
      subject: 'Clinic Fourteens — Security alert: Password changed',
      text: `Your Clinic Fourteens account password was updated successfully. All other active devices have been signed out. If you did not make this change, reset your password immediately at ${shopOrigin}/forgot-password.`,
    };
  }
  if (template === 'WALLET_LINK_OTP') {
    const provider = String(payload.provider ?? 'E-Wallet');
    return {
      subject: `Clinic Fourteens — Verify your ${provider} wallet link`,
      text: `Your 6-digit verification code to link ${provider} is ${code}. It expires in 10 minutes. Manage linked wallets at ${shopOrigin}/account/wallets.`,
    };
  }
  if (template === 'STAFF_INVITE_OTP') {
    const roleLabel = String(payload.roleLabel ?? 'Staff');
    const portalOrigin = /doctor/i.test(roleLabel) ? doctorOrigin : opsOrigin;
    return {
      subject: 'Clinic Fourteens — Staff account invitation & verification code',
      text: `Your Clinic Fourteens ${roleLabel} account has been provisioned. Open ${portalOrigin}/login (or Forgot Password) with your work email and enter code ${code} (expires in 10 minutes) to set your password.`,
    };
  }
  if (template === 'DEVELOPER_STEP_UP_OTP') {
    return {
      subject: 'Clinic Fourteens — Developer step-up verification code',
      text: `Your 6-digit step-up verification code for ${opsOrigin} is ${code}. It expires in 10 minutes. Every inspection performed after step-up is permanently logged.`,
    };
  }
  return {
    subject: 'Clinic Fourteens — Verify your email address',
    text: `Welcome to Clinic Fourteens. Your 6-digit email verification code is ${code}. It expires in 10 minutes. Complete verification at ${shopOrigin}/verify-email.`,
  };
}

export async function enqueueEmailOutbox(
  client: Pick<pg.PoolClient, 'query'>,
  input: {
    toEmail: string;
    template: EmailTemplate;
    payload: Record<string, unknown>;
  },
): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO email_outbox (to_email, template, payload, attempts, next_retry_at, status)
     VALUES ($1, $2, $3::jsonb, 0, now(), 'PENDING')
     RETURNING id`,
    [input.toEmail, input.template, JSON.stringify(input.payload)],
  );
  return res.rows[0]!.id;
}

export async function dispatchEmailOutboxRow(
  outboxId: string,
  adapter: EmailOtpAdapter = createEmailOtpAdapter(),
): Promise<boolean> {
  const res = await pool.query<{
    id: string;
    to_email: string;
    template: string;
    payload: Record<string, unknown>;
    attempts: number;
    status: string;
  }>(
    `SELECT id, to_email, template, payload, attempts, status
     FROM email_outbox WHERE id = $1 LIMIT 1`,
    [outboxId],
  );
  const row = res.rows[0];
  if (!row || row.status === 'SENT' || row.status === 'FAILED') return false;

  const rendered = renderEmailTemplate(row.template, row.payload);
  try {
    await adapter.sendEmail({
      to: row.to_email,
      subject: rendered.subject,
      text: rendered.text,
    });
    await pool.query(
      `UPDATE email_outbox
       SET status = 'SENT', attempts = attempts + 1, last_error = NULL
       WHERE id = $1`,
      [outboxId],
    );
    return true;
  } catch (err) {
    const nextAttempts = row.attempts + 1;
    const retryAt = nextOutboxRetryAt(nextAttempts);
    const safeError = err instanceof Error ? err.message.replace(/[0-9]{6}/g, '[CODE]') : 'Delivery failed';
    await pool.query(
      `UPDATE email_outbox
       SET attempts = $2,
           status = $3,
           next_retry_at = COALESCE($4::timestamptz, next_retry_at),
           last_error = $5
       WHERE id = $1`,
      [
        outboxId,
        nextAttempts,
        retryAt ? 'PENDING' : 'FAILED',
        retryAt ? retryAt.toISOString() : null,
        safeError.slice(0, 240),
      ],
    );
    return false;
  }
}
