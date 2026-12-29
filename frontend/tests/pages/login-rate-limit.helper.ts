import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_LOGINS_PER_WINDOW = 12;
const WINDOW_MS = 62_000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TIMESTAMPS_FILE = path.resolve(__dirname, '../../test-results/.e2e-login-timestamps.json');

function readRecentTimestamps(now: number): number[] {
  if (!existsSync(TIMESTAMPS_FILE)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(TIMESTAMPS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((ts): ts is number => typeof ts === 'number' && Number.isFinite(ts) && now - ts < WINDOW_MS)
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function writeTimestamps(timestamps: number[]): void {
  mkdirSync(path.dirname(TIMESTAMPS_FILE), { recursive: true });
  writeFileSync(TIMESTAMPS_FILE, JSON.stringify(timestamps), 'utf8');
}

// Keeps E2E logins below the production 15/min per-IP guard without modifying backend limits.
export async function waitForE2eLoginSlot(): Promise<void> {
  const now = Date.now();
  const recent = readRecentTimestamps(now);
  if (recent.length >= MAX_LOGINS_PER_WINDOW) {
    const oldest = recent[recent.length - MAX_LOGINS_PER_WINDOW];
    if (oldest !== undefined) {
      const waitMs = oldest + WINDOW_MS - now;
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  }
  const recordedAt = Date.now();
  const updated = readRecentTimestamps(recordedAt);
  updated.push(recordedAt);
  writeTimestamps(updated);
}
