export const ONLINE_ALERT_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 hours per doctor

export function isOnlineAlertCooldownElapsed(
  lastOnlineAlertAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lastOnlineAlertAt) return true;
  const lastMs =
    typeof lastOnlineAlertAt === 'string'
      ? new Date(lastOnlineAlertAt).getTime()
      : lastOnlineAlertAt.getTime();
  if (Number.isNaN(lastMs)) return true;
  return now.getTime() - lastMs >= ONLINE_ALERT_COOLDOWN_MS;
}

export function extractSignatureFilename(storageKey: string | null | undefined): string | null {
  if (!storageKey) return null;
  const parts = storageKey.split('/');
  if (parts.length !== 2 || parts[0] !== 'signatures') return null;
  const filename = parts[1];
  if (!filename || !/^[0-9a-f-]{36}\.webp$/i.test(filename)) return null;
  return filename;
}

export function toDoctorSignatureUrl(storageKey: string | null | undefined): string | null {
  const filename = extractSignatureFilename(storageKey);
  if (!filename) return null;
  return `/api/doctor/signature/${filename}`;
}
