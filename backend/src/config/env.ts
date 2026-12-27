import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  APP_BASE_URL: z.string().url().default('http://localhost:3000'),
  ADMIN_ROUTE_PREFIX: z
    .string()
    .min(12)
    .regex(/^[a-z0-9-]+$/, 'ADMIN_ROUTE_PREFIX must be lowercase alphanumeric + hyphens'),
  DATABASE_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().optional(),
  CLINIC_APP_DB_PASSWORD: z.string().min(1).optional(),
  SESSION_SECRET: z.string().min(32),
  AEAD_MASTER_KEY_V1: z.string().min(32),
  HMAC_PEPPER_KEY: z.string().min(32),
  RX_SIGNING_PRIVATE_KEY_V1: z.string().min(1),
  RX_SIGNING_PUBLIC_KEY_V1: z.string().min(1),
  MEDIA_STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
  MEDIA_LOCAL_DIR: z.string().default('./media-storage'),
  EMAIL_ADAPTER: z.enum(['mailpit', 'brevo', 'resend']).default('mailpit'),
  EMAIL_API_KEY: z.string().optional(),
  EMAIL_FROM_ADDRESS: z.string().email().default('no-reply@clinicfourteens.local'),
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
