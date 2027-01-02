import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  doctorCredentialUploadMetaSchema,
  doctorNotificationsQuerySchema,
  doctorProfileUpdateSchema,
  opsOrdersBuyerRoleSchema,
} from '../src/index.js';

describe('Wave rc3-4 shared schemas & constants', () => {
  it('[ITEM-23] exposes DOCTOR_CANNOT_INTERACT_WITH_DOCTOR error code', () => {
    expect(ERROR_CODES.DOCTOR_CANNOT_INTERACT_WITH_DOCTOR).toBe('DOCTOR_CANNOT_INTERACT_WITH_DOCTOR');
  });

  it('[ITEM-24] opsOrdersBuyerRoleSchema accepts CUSTOMER or DOCTOR and rejects others', () => {
    expect(opsOrdersBuyerRoleSchema.safeParse('CUSTOMER').success).toBe(true);
    expect(opsOrdersBuyerRoleSchema.safeParse('DOCTOR').success).toBe(true);
    expect(opsOrdersBuyerRoleSchema.safeParse('ADMIN_MANAGER').success).toBe(false);
    expect(opsOrdersBuyerRoleSchema.safeParse('INVALID').success).toBe(false);
  });

  it('[ITEM-27][ITEM-35] doctorProfileUpdateSchema strictly allows only bio and rejects regulated mutations', () => {
    expect(doctorProfileUpdateSchema.safeParse({ bio: 'Experienced general practitioner in Jakarta.' }).success).toBe(true);
    expect(doctorProfileUpdateSchema.safeParse({ bio: 'short' }).success).toBe(false);
    expect(
      doctorProfileUpdateSchema.safeParse({
        bio: 'Valid biography text with enough length.',
        strNumber: '1234567890123456',
      }).success,
    ).toBe(false);
    expect(
      doctorProfileUpdateSchema.safeParse({
        bio: 'Valid biography text with enough length.',
        role: 'ADMIN_MANAGER',
      }).success,
    ).toBe(false);
    expect(
      doctorProfileUpdateSchema.safeParse({
        bio: 'Valid biography text with enough length.',
        generalChatFeeIdr: 1000,
      }).success,
    ).toBe(false);
  });

  it('[ITEM-27] doctorCredentialUploadMetaSchema validates STR/SIP type and license format', () => {
    expect(
      doctorCredentialUploadMetaSchema.safeParse({
        credentialType: 'STR',
        licenseNumber: '1234567890123456',
      }).success,
    ).toBe(true);
    expect(
      doctorCredentialUploadMetaSchema.safeParse({
        credentialType: 'STR',
        licenseNumber: 'not-16-digits',
      }).success,
    ).toBe(false);
    expect(
      doctorCredentialUploadMetaSchema.safeParse({
        credentialType: 'SIP',
        licenseNumber: 'SIP.CF/2026/0014',
      }).success,
    ).toBe(true);
    expect(
      doctorCredentialUploadMetaSchema.safeParse({
        credentialType: 'KTP',
      }).success,
    ).toBe(false);
  });

  it('[ITEM-34] doctorNotificationsQuerySchema validates multi-select categories and pagination caps', () => {
    const ok = doctorNotificationsQuerySchema.safeParse({
      categories: 'Live Chat,Appointments',
      unreadOnly: 'true',
      page: '2',
      pageSize: '12',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.categories).toEqual(['Live Chat', 'Appointments']);
      expect(ok.data.unreadOnly).toBe(true);
      expect(ok.data.page).toBe(2);
      expect(ok.data.pageSize).toBe(12);
    }

    expect(
      doctorNotificationsQuerySchema.safeParse({ categories: 'Orders' }).success,
    ).toBe(false);
    expect(
      doctorNotificationsQuerySchema.safeParse({ categories: 'BOGUS_CAT' }).success,
    ).toBe(false);
    expect(
      doctorNotificationsQuerySchema.safeParse({ page: '0' }).success,
    ).toBe(false);
    expect(
      doctorNotificationsQuerySchema.safeParse({ pageSize: '100' }).success,
    ).toBe(false);
  });
});
