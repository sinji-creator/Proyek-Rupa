/**
 * Manajemen pool & rotasi API Key (Round-Robin + Cooldown saat limit/token habis).
 * Dipakai di server oleh klien Groq & Gemini teks agar layanan saran pengolahan material
 * tetap berjalan meski salah satu key terkena rate limit (429) atau kuota habis.
 */

export interface KeyCooldownEntry {
  until: number;
  reason: string;
}

export interface KeyAttemptOutcome {
  ok: boolean;
  /** Apakah kesalahan bersifat fatal terhadap key ini (429/402/401/403/5xx/timeout) sehingga perlu rotasi ke key berikutnya. */
  rotate?: boolean;
  /** Lama cooldown dalam ms bila key harus diistirahatkan sementara. */
  cooldownMs?: number;
  reason?: string;
}

/**
 * Ekstrak daftar API key unik dari variabel lingkungan:
 *  - `<PREFIX>_API_KEYS` (dipisah koma, titik koma, spasi, atau baris baru)
 *  - `<PREFIX>_API_KEY` (satu key atau dipisah koma/baris baru)
 *  - `<PREFIX>_API_KEY_1` s.d. `<PREFIX>_API_KEY_20`
 */
export function collectKeysFromEnv(
  env: Record<string, string | undefined>,
  prefix: 'GROQ' | 'GEMINI',
): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];

  const pushRaw = (raw: string | undefined) => {
    if (!raw) return;
    for (const part of raw.split(/[\s,;]+/)) {
      const k = part.trim();
      if (k && !seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  };

  pushRaw(env[`${prefix}_API_KEYS`]);
  pushRaw(env[`${prefix}_API_KEY`]);
  for (let i = 1; i <= 20; i++) {
    pushRaw(env[`${prefix}_API_KEY_${i}`]);
  }
  return keys;
}

export class RotatingKeyPool {
  private cursor = 0;
  private cooldowns = new Map<string, KeyCooldownEntry>();

  constructor(private readonly defaultCooldownMs = 60_000) {}

  /** Pilih key yang aktif dalam urutan round-robin: key sehat didahulukan, lalu key cooldown paling cepat pulih. */
  orderKeys(keys: readonly string[], now = Date.now()): string[] {
    if (keys.length <= 1) return [...keys];

    const start = this.cursor % keys.length;
    this.cursor = (this.cursor + 1) % keys.length;

    const rotated: string[] = [];
    for (let i = 0; i < keys.length; i++) {
      rotated.push(keys[(start + i) % keys.length]);
    }

    const healthy: string[] = [];
    const cooling: { key: string; until: number }[] = [];

    for (const key of rotated) {
      const cd = this.cooldowns.get(key);
      if (cd && cd.until > now) {
        cooling.push({ key, until: cd.until });
      } else {
        if (cd && cd.until <= now) this.cooldowns.delete(key);
        healthy.push(key);
      }
    }

    cooling.sort((a, b) => a.until - b.until);
    return [...healthy, ...cooling.map((c) => c.key)];
  }

  markCooldown(key: string, durationMs?: number, reason = 'rate_limit', now = Date.now()): void {
    const ms = Math.max(1_000, durationMs ?? this.defaultCooldownMs);
    this.cooldowns.set(key, { until: now + ms, reason });
  }

  clearCooldown(key: string): void {
    this.cooldowns.delete(key);
  }

  isCoolingDown(key: string, now = Date.now()): boolean {
    const cd = this.cooldowns.get(key);
    if (!cd) return false;
    if (cd.until <= now) {
      this.cooldowns.delete(key);
      return false;
    }
    return true;
  }

  activeCooldownCount(keys: readonly string[], now = Date.now()): number {
    return keys.filter((k) => this.isCoolingDown(k, now)).length;
  }

  reset(): void {
    this.cursor = 0;
    this.cooldowns.clear();
  }
}

export interface KeyErrorClassification {
  rotate: boolean;
  cooldownMs: number;
  reason: string;
}

export function classifyHttpStatusForRotation(status?: number, retryAfterMs?: number): KeyErrorClassification {
  if (status === 401 || status === 403) {
    return { rotate: true, cooldownMs: 300_000, reason: `auth_${status}` };
  }
  if (status === 402 || status === 429) {
    const wait = retryAfterMs && retryAfterMs > 0 ? Math.min(180_000, Math.max(15_000, retryAfterMs)) : 60_000;
    return { rotate: true, cooldownMs: wait, reason: `quota_${status}` };
  }
  if (status && status >= 500) {
    return { rotate: true, cooldownMs: 15_000, reason: `server_${status}` };
  }
  if (status === 400 || status === 404) {
    return { rotate: false, cooldownMs: 0, reason: `client_${status}` };
  }
  return { rotate: true, cooldownMs: 20_000, reason: 'transient' };
}

/**
 * Jalankan pemanggilan dengan rotasi otomatis ke semua key di `keys`.
 * Jika satu key terkena limit/token/auth/5xx, key diistirahatkan di `pool` lalu langsung mencoba key berikutnya.
 */
export async function executeWithKeyRotation<T>(
  keys: readonly string[],
  pool: RotatingKeyPool,
  fn: (key: string, attemptIndex: number) => Promise<T>,
  classifyError: (err: unknown) => KeyErrorClassification,
  nowFn: () => number = () => Date.now(),
): Promise<T> {
  if (!keys.length) {
    throw new Error('no_keys_configured');
  }
  const ordered = pool.orderKeys(keys, nowFn());
  let lastError: unknown;

  for (let i = 0; i < ordered.length; i++) {
    const key = ordered[i];
    try {
      const result = await fn(key, i);
      pool.clearCooldown(key);
      return result;
    } catch (err) {
      lastError = err;
      const cls = classifyError(err);
      if (cls.cooldownMs > 0) {
        pool.markCooldown(key, cls.cooldownMs, cls.reason, nowFn());
      }
      if (!cls.rotate || i === ordered.length - 1) {
        throw err;
      }
    }
  }

  throw lastError;
}
