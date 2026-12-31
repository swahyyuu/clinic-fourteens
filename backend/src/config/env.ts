import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  APP_BASE_URL: z.string().url().optional(),
  SHOP_ORIGIN: z.string().url().default('http://shop.localhost'),
  DOCTOR_ORIGIN: z.string().url().default('http://doctor.localhost'),
  OPS_ORIGIN: z.string().url().default('http://ops.localhost'),
  TRUSTED_PROXY_CIDRS: z
    .string()
    .default('127.0.0.1/32,::1/128,172.16.0.0/12,10.0.0.0/8,192.168.0.0/16'),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().optional(),
  CLINIC_APP_DB_PASSWORD: z.string().min(1).optional(),
  SESSION_SECRET: z.string().min(32),
  AEAD_MASTER_KEY_V1: z.string().min(32),
  HMAC_PEPPER_KEY: z.string().min(32),
  RX_SIGNING_PRIVATE_KEY_V1: z.string().min(1),
  RX_SIGNING_PUBLIC_KEY_V1: z.string().min(1),
  MEDIA_STORAGE_DRIVER: z.enum(['local', 's3', 'supabase']).default('local'),
  MEDIA_LOCAL_DIR: z.string().default('./media-storage'),
  // S3-compatible runtime contract (least-privilege app creds only; never MINIO_ROOT_*)
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_PUBLIC_BUCKET: z.string().min(1).default('cf-public-media'),
  S3_PRIVATE_BUCKET: z.string().min(1).default('cf-private-media'),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_PUBLIC_BASE_URL: z.string().min(1).optional(),
  EMAIL_ADAPTER: z.enum(['mailpit', 'brevo', 'resend']).default('mailpit'),
  EMAIL_API_KEY: z.string().optional(),
  EMAIL_FROM_ADDRESS: z.string().email().default('no-reply@clinicfourteens.local'),
  PHONE_OTP_DRIVER: z.enum(['mailpit_sink', 'sms']).default('mailpit_sink'),
  SMTP_HOST: z.string().default('mailpit'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  POSTHOG_API_KEY: z.string().optional(),
  POSTHOG_HOST: z.string().optional(),
  INTERNAL_SWEEP_SECRET: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = envSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetEnvCacheForTests(): void {
  cachedEnv = null;
}
