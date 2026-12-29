import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pin.normalize('NFKC'), salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const saltHex = parts[1] ?? '';
  const hashHex = parts[2] ?? '';
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = crypto.scryptSync(pin.normalize('NFKC'), salt, expected.length);
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Sliding-window limiter for wrong-PIN attempts. The app is only reachable through
 * Tailscale (typically proxied from localhost), so a single household-wide bucket is used.
 */
export class PinAttemptLimiter {
  private failures: number[] = [];

  constructor(
    private readonly maxAttempts = 8,
    private readonly windowMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  private prune(): void {
    const cutoff = this.now() - this.windowMs;
    this.failures = this.failures.filter((timestamp) => timestamp > cutoff);
  }

  isBlocked(): boolean {
    this.prune();
    return this.failures.length >= this.maxAttempts;
  }

  recordFailure(): void {
    this.prune();
    this.failures.push(this.now());
  }

  reset(): void {
    this.failures = [];
  }
}
