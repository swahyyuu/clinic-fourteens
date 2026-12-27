import argon2 from 'argon2';

// Minimum Argon2id parameters per Architecture.md / OWASP
const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
};

export async function hashPassword(plain: string): Promise<string> {
  if (!plain || plain.length < 8) {
    throw new Error('Password must be at least 8 characters');
  }
  return argon2.hash(plain, ARGON2_OPTIONS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export async function hashPin(pin: string): Promise<string> {
  if (!/^[0-9]{6}$/.test(pin)) {
    throw new Error('PIN must be exactly 6 numeric digits');
  }
  return argon2.hash(pin, ARGON2_OPTIONS);
}

export async function verifyPin(hash: string, pin: string): Promise<boolean> {
  if (!/^[0-9]{6}$/.test(pin)) return false;
  try {
    return await argon2.verify(hash, pin);
  } catch {
    return false;
  }
}
