import type pg from 'pg';
import { getEnv } from '../config/env.js';
import { maskIndonesianPhone } from '@clinic-fourteens/shared';
import { dispatchEmailOutboxRow, enqueueEmailOutbox } from './email-otp.adapter.js';

export interface PhoneOtpMessage {
  toPhone: string;
  deliveryEmail: string;
  code: string;
  purpose: 'PHONE_CHANGE';
}

export interface PhoneOtpAdapter {
  enqueueAndSend(
    client: Pick<pg.PoolClient, 'query'>,
    message: PhoneOtpMessage,
  ): Promise<string | null>;
  dispatch(outboxId: string | null): Promise<boolean>;
}

/**
 * Local/non-production sink adapter that routes phone-verification OTPs into the
 * email outbox -> Mailpit relay so QA and integration tests read them out-of-band.
 * Never logs or returns the raw OTP code in HTTP responses or audit logs.
 */
export class MailpitSinkPhoneOtpAdapter implements PhoneOtpAdapter {
  async enqueueAndSend(
    client: Pick<pg.PoolClient, 'query'>,
    message: PhoneOtpMessage,
  ): Promise<string | null> {
    const maskedPhone = maskIndonesianPhone(message.toPhone);
    return enqueueEmailOutbox(client, {
      toEmail: message.deliveryEmail,
      template: 'PHONE_CHANGE_OTP_SINK',
      payload: { code: message.code, maskedPhone, purpose: message.purpose },
    });
  }

  async dispatch(outboxId: string | null): Promise<boolean> {
    if (!outboxId) return false;
    return dispatchEmailOutboxRow(outboxId);
  }
}

export function createPhoneOtpAdapter(): PhoneOtpAdapter {
  const env = getEnv();
  if (env.PHONE_OTP_DRIVER === 'sms' && env.NODE_ENV === 'production') {
    throw new Error('PHONE_OTP_CONFIG: Production SMS/WhatsApp provider adapter is not yet configured.');
  }
  // Safe default: route to local Mailpit sink in non-production / when SMS credentials are absent
  return new MailpitSinkPhoneOtpAdapter();
}
