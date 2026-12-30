import {
  resolveEffectiveConsultationDiscount,
  type ConsultationDiscountSource,
  type ConsultationDiscountType,
  type ResolvedConsultationDiscount,
} from '@clinic-fourteens/shared';
import type { Pool, PoolClient } from 'pg';

export interface SerializedConsultationFee {
  originalFeeIdr: string;
  discountPercent: number;
  finalFeeIdr: string;
  discountSource: ConsultationDiscountSource;
}

export interface DoctorPricingDto {
  appointment: SerializedConsultationFee;
  obatKerasConsultation: SerializedConsultationFee;
  liveConsultation: SerializedConsultationFee;
}

export interface DiscountMaps {
  specialty: Map<string, number>;
  doctor: Map<string, number>;
}

export function serializeResolvedFee(r: ResolvedConsultationDiscount): SerializedConsultationFee {
  return {
    originalFeeIdr: r.originalFeeIdr.toString(),
    discountPercent: r.discountPercent,
    finalFeeIdr: r.finalFeeIdr.toString(),
    discountSource: r.discountSource,
  };
}

export async function loadDiscountMaps(
  client: Pool | PoolClient,
  params: { doctorIds: string[]; specialtyIds: string[] },
): Promise<DiscountMaps> {
  const specialty = new Map<string, number>();
  const doctor = new Map<string, number>();

  const uniqueSpecIds = Array.from(new Set(params.specialtyIds.filter(Boolean)));
  const uniqueDocIds = Array.from(new Set(params.doctorIds.filter(Boolean)));

  const [specRes, docRes] = await Promise.all([
    uniqueSpecIds.length > 0
      ? client.query<{
          specialty_id: string;
          consultation_type: ConsultationDiscountType;
          discount_percent: number;
        }>(
          `SELECT specialty_id, consultation_type, discount_percent
           FROM specialty_consultation_discounts
           WHERE specialty_id = ANY($1::uuid[])
             AND is_active = true
             AND discount_percent > 0`,
          [uniqueSpecIds],
        )
      : Promise.resolve({ rows: [] }),
    uniqueDocIds.length > 0
      ? client.query<{
          doctor_id: string;
          consultation_type: ConsultationDiscountType;
          discount_percent: number;
        }>(
          `SELECT doctor_id, consultation_type, discount_percent
           FROM doctor_consultation_discounts
           WHERE doctor_id = ANY($1::uuid[])
             AND is_active = true
             AND discount_percent > 0`,
          [uniqueDocIds],
        )
      : Promise.resolve({ rows: [] }),
  ]);

  for (const row of specRes.rows) {
    specialty.set(`${row.specialty_id}:${row.consultation_type}`, Number(row.discount_percent));
  }
  for (const row of docRes.rows) {
    doctor.set(`${row.doctor_id}:${row.consultation_type}`, Number(row.discount_percent));
  }

  return { specialty, doctor };
}

export function buildDoctorPricing(
  params: {
    doctorId: string;
    specialtyId: string;
    appointmentFeeIdr: string | bigint;
    obatKerasChatFeeIdr: string | bigint;
    generalChatFeeIdr: string | bigint;
  },
  maps: DiscountMaps,
): { pricing: DoctorPricingDto; hasDiscount: boolean } {
  const appointment = resolveEffectiveConsultationDiscount(
    BigInt(params.appointmentFeeIdr),
    maps.specialty.get(`${params.specialtyId}:APPOINTMENT`),
    maps.doctor.get(`${params.doctorId}:APPOINTMENT`),
  );
  const obatKeras = resolveEffectiveConsultationDiscount(
    BigInt(params.obatKerasChatFeeIdr),
    maps.specialty.get(`${params.specialtyId}:OBAT_KERAS_CONSULTATION`),
    maps.doctor.get(`${params.doctorId}:OBAT_KERAS_CONSULTATION`),
  );
  const live = resolveEffectiveConsultationDiscount(
    BigInt(params.generalChatFeeIdr),
    maps.specialty.get(`${params.specialtyId}:LIVE_CONSULTATION`),
    maps.doctor.get(`${params.doctorId}:LIVE_CONSULTATION`),
  );

  return {
    pricing: {
      appointment: serializeResolvedFee(appointment),
      obatKerasConsultation: serializeResolvedFee(obatKeras),
      liveConsultation: serializeResolvedFee(live),
    },
    hasDiscount:
      appointment.discountPercent > 0 ||
      obatKeras.discountPercent > 0 ||
      live.discountPercent > 0,
  };
}

export async function resolveSingleConsultationFee(
  client: Pool | PoolClient,
  params: {
    doctorId: string;
    specialtyId: string;
    consultationType: ConsultationDiscountType;
    baseFeeIdr: bigint;
  },
): Promise<ResolvedConsultationDiscount> {
  const [specRes, docRes] = await Promise.all([
    client.query<{ discount_percent: number }>(
      `SELECT discount_percent
       FROM specialty_consultation_discounts
       WHERE specialty_id = $1 AND consultation_type = $2::consultation_discount_type_enum
         AND is_active = true AND discount_percent > 0
       LIMIT 1`,
      [params.specialtyId, params.consultationType],
    ),
    client.query<{ discount_percent: number }>(
      `SELECT discount_percent
       FROM doctor_consultation_discounts
       WHERE doctor_id = $1 AND consultation_type = $2::consultation_discount_type_enum
         AND is_active = true AND discount_percent > 0
       LIMIT 1`,
      [params.doctorId, params.consultationType],
    ),
  ]);

  return resolveEffectiveConsultationDiscount(
    params.baseFeeIdr,
    specRes.rows[0]?.discount_percent ?? null,
    docRes.rows[0]?.discount_percent ?? null,
  );
}
