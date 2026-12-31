import { describe, expect, it } from 'vitest';
import {
  accountAppointmentsQuerySchema,
  accountNotificationsQuerySchema,
  accountOrdersQuerySchema,
  accountTicketsQuerySchema,
  addressStep1Schema,
  addressStep2Schema,
  addressStep3Schema,
  canonicalizeNotificationFilterToken,
  indonesianPostalCodeSchema,
  recipientNameSchema,
  recipientPhoneStrictSchema,
} from '../src/schemas/index.js';

describe('Wave rc2-5 shared schemas', () => {
  it('validates strict recipient name, numeric phone, and 5-digit postal code', () => {
    expect(recipientNameSchema.safeParse('Budi Santoso').success).toBe(true);
    expect(recipientNameSchema.safeParse("Dr. Siti O'Connor-Putri").success).toBe(true);
    expect(recipientNameSchema.safeParse('Budi123').success).toBe(false);
    expect(recipientNameSchema.safeParse('A').success).toBe(false);

    expect(recipientPhoneStrictSchema.parse('081234567890')).toBe('081234567890');
    expect(recipientPhoneStrictSchema.parse('6281234567890')).toBe('081234567890');
    expect(recipientPhoneStrictSchema.safeParse('0812abc7890').success).toBe(false);
    expect(recipientPhoneStrictSchema.safeParse('+6281234567890').success).toBe(false);

    expect(indonesianPostalCodeSchema.safeParse('12110').success).toBe(true);
    expect(indonesianPostalCodeSchema.safeParse('1211').success).toBe(false);
    expect(indonesianPostalCodeSchema.safeParse('12A10').success).toBe(false);

    expect(
      addressStep1Schema.safeParse({
        label: 'Home',
        recipientName: 'Budi Santoso',
        recipientPhone: '081234567890',
      }).success,
    ).toBe(true);
    expect(
      addressStep2Schema.safeParse({
        province: 'DKI Jakarta',
        city: 'Jakarta Selatan',
        district: 'Kebayoran Baru',
        postalCode: '12110',
      }).success,
    ).toBe(true);
    expect(
      addressStep3Schema.safeParse({
        streetAddress: 'Jl. Senopati No. 14 RT 01 RW 02',
        latitude: -6.225,
        longitude: 106.809,
        courierNotes: 'Blue gate',
      }).success,
    ).toBe(true);
    expect(
      addressStep3Schema.safeParse({
        streetAddress: 'Jl. Senopati No. 14',
        latitude: 35.6762,
        longitude: 139.6503,
      }).success,
    ).toBe(false);
  });

  it('parses multi-select query filters and rejects invalid enum values', () => {
    const ordersOk = accountOrdersQuerySchema.safeParse({
      status: 'PAID_PROCESSING,COMPLETED',
      classification: ['OBAT_BEBAS', 'OBAT_KERAS'],
      page: '2',
      pageSize: '12',
    });
    expect(ordersOk.success).toBe(true);
    if (ordersOk.success) {
      expect(ordersOk.data.status).toEqual(['PAID_PROCESSING', 'COMPLETED']);
      expect(ordersOk.data.classification).toEqual(['OBAT_BEBAS', 'OBAT_KERAS']);
      expect(ordersOk.data.page).toBe(2);
    }
    expect(accountOrdersQuerySchema.safeParse({ classification: 'NOT_A_CLASS' }).success).toBe(false);
    expect(accountOrdersQuerySchema.safeParse({ status: 'REFUNDED' }).success).toBe(false);

    const ticketsOk = accountTicketsQuerySchema.safeParse({
      category: 'ORDER_DELIVERY,ACCOUNT_SECURITY',
      status: 'OPEN,IN_REVIEW',
    });
    expect(ticketsOk.success).toBe(true);
    expect(accountTicketsQuerySchema.safeParse({ status: 'INVALID' }).success).toBe(false);

    const apptsOk = accountAppointmentsQuerySchema.safeParse({
      specialty: 'dokter-umum,spesialis-anak',
      status: 'CONFIRMED_PAID,COMPLETED',
    });
    expect(apptsOk.success).toBe(true);
    expect(accountAppointmentsQuerySchema.safeParse({ status: 'BOGUS' }).success).toBe(false);

    expect(canonicalizeNotificationFilterToken('Live Chat')).toBe('Live Chat');
    expect(canonicalizeNotificationFilterToken('Live Consultation')).toBe('Live Chat');
    expect(canonicalizeNotificationFilterToken('live_chat')).toBe('Live Chat');
    expect(canonicalizeNotificationFilterToken('Unknown')).toBeNull();

    const notifsOk = accountNotificationsQuerySchema.safeParse({
      category: 'Orders,Live Chat',
      unreadOnly: 'true',
    });
    expect(notifsOk.success).toBe(true);
    if (notifsOk.success) {
      expect(notifsOk.data.unreadOnly).toBe(true);
    }
  });
});
