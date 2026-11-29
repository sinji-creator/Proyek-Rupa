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

export interface KeyPoolEntryStatus {
  maskedKey: string;
  coolingDown: boolean;
  reason: string | null;
  remainingMs: number;
}

export interface KeyPoolStatus {
  total: number;
  healthy: number;
  cooling: number;
  entries: KeyPoolEntryStatus[];
}

/** Samarkan API key agar aman jika ditampilkan dalam diagnostik atau status pool. */
export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '***';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***`;
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

/** Hapus potongan rahasia (API key / Bearer token) dari pesan galat sebelum disimpan atau dicatat. */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(Bearer)\s+[A-Za-z0-9._-]{8,}\b/gi, '$1 [redacted]')
    .replace(/\b(gsk_|AIza|sk-)[A-Za-z0-9_-]{6,}\b/g, '[redacted]');
}

/**
 * Ekstrak daftar API key unik dari variabel lingkungan:
 *  - `<PREFIX>_API_KEYS` (dipisah koma, titik koma, spasi, atau baris baru)
 *  - `<PREFIX>_API_KEY` (satu key atau dipisah koma/baris baru)
 *  - `<PREFIX>_API_KEY_1`, `<PREFIX>_API_KEY_2`, ... (diurutkan numerik, tanpa batas jumlah)
 */
export function collectKeysFromEnv(
  env: Record<string, string | undefined>,
  prefix: 'GROQ' | 'GEMINI' | (string & {}),
): string[] {
  const normalizedPrefix = prefix.trim().toUpperCase();
  if (!normalizedPrefix) return [];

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

  pushRaw(env[`${normalizedPrefix}_API_KEYS`]);
  pushRaw(env[`${normalizedPrefix}_API_KEY`]);

  const escaped = normalizedPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const numberedPattern = new RegExp(`^${escaped}_API_KEY_(\\d+)$`);
  const numberedKeys = Object.keys(env)
    .map((name) => {
      const match = numberedPattern.exec(name);
      return match ? { name, index: Number(match[1]) } : null;
    })
    .filter((entry): entry is { name: string; index: number } => entry !== null)
    .sort((a, b) => a.index - b.index);

  for (const entry of numberedKeys) {
    pushRaw(env[entry.name]);
  }
  return keys;
}

export class RotatingKeyPool {
  private cursor = 0;
  private cooldowns = new Map<string, KeyCooldownEntry>();

  constructor(private readonly defaultCooldownMs = 60_000) {}

  /** Pilih key yang aktif dalam urutan round-robin: key sehat didahulukan, lalu key limit sementara, lalu key auth. */
  orderKeys(keys: readonly string[], now = Date.now()): string[] {
    if (keys.length <= 1) return [...keys];

    const start = this.cursor % keys.length;
    this.cursor = (this.cursor + 1) % keys.length;

    const rotated: string[] = [];
    for (let i = 0; i < keys.length; i++) {
      rotated.push(keys[(start + i) % keys.length]);
    }

    const healthy: string[] = [];
    const cooling: { key: string; until: number; isAuth: boolean }[] = [];

    for (const key of rotated) {
      const cd = this.cooldowns.get(key);
      if (cd && cd.until > now) {
        cooling.push({ key, until: cd.until, isAuth: cd.reason.startsWith('auth_') });
      } else {
        if (cd && cd.until <= now) this.cooldowns.delete(key);
        healthy.push(key);
      }
    }

    cooling.sort((a, b) => {
      if (a.isAuth !== b.isAuth) return a.isAuth ? 1 : -1;
      return a.until - b.until;
    });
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

  hasHealthyKey(keys: readonly string[], now = Date.now()): boolean {
    return keys.some((k) => !this.isCoolingDown(k, now));
  }

  getCooldownInfo(key: string, now = Date.now()): KeyCooldownEntry | null {
    if (!this.isCoolingDown(key, now)) return null;
    return this.cooldowns.get(key) ?? null;
  }

  activeCooldownCount(keys: readonly string[], now = Date.now()): number {
    return keys.filter((k) => this.isCoolingDown(k, now)).length;
  }

  getStatus(keys: readonly string[], now = Date.now()): KeyPoolStatus {
    const entries: KeyPoolEntryStatus[] = keys.map((key) => {
      const cd = this.getCooldownInfo(key, now);
      return {
        maskedKey: maskApiKey(key),
        coolingDown: Boolean(cd),
        reason: cd?.reason ?? null,
        remainingMs: cd ? Math.max(0, cd.until - now) : 0,
      };
    });
    const cooling = entries.filter((e) => e.coolingDown).length;
    return {
      total: entries.length,
      healthy: entries.length - cooling,
      cooling,
      entries,
    };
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

const TOKEN_QUOTA_REGEX =
  /\b(429|402|413|tpd|tpm|rpd|rpm)\b|rate[_ -]?limit|insufficient[_ -]?quota|quota|resource[_ -]?exhausted|tokens?\s+per\s+(day|minute|hour)|too\s+many\s+requests|limit\s+reached|credit\s+balance|exceeded/i;

const DAILY_QUOTA_REGEX =
  /tokens?\s+per\s+day|requests?\s+per\s+day|\btpd\b|\brpd\b|daily\s+limit|insufficient[_ -]?quota|credit\s+balance/i;

const AUTH_ERROR_REGEX =
  /\b(401|403)\b|invalid[_ -]?api[_ -]?key|api[_ -]?key[_ -]?(?:not[_ -]?valid|invalid|expired|revoked)|permission[_ -]?denied|unauthenticated|unauthorized|invalid[_ -]?authentication/i;

export function isTokenOrQuotaMessage(message?: string): boolean {
  return Boolean(message && TOKEN_QUOTA_REGEX.test(message));
}

export function isDailyQuotaMessage(message?: string): boolean {
  return Boolean(message && DAILY_QUOTA_REGEX.test(message));
}

export function isAuthErrorMessage(message?: string): boolean {
  return Boolean(message && AUTH_ERROR_REGEX.test(message));
}

/**
 * Ekstrak estimasi tunggu (ms) dari teks error seperti:
 * "Please try again in 42.5s", "try again in 2m10s", atau "retryDelay: 30s".
 */
export function parseRetryAfterFromText(message?: string): number | undefined {
  if (!message) return undefined;
  const minSec = /(?:try again in|retry(?: after| in|Delay)?[:\s"]*)\s*(\d+)\s*m(?:in(?:utes?)?)?\s*(\d+(?:\.\d+)?)?\s*s/i.exec(
    message,
  );
  if (minSec) {
    const mins = Number(minSec[1] || 0);
    const secs = Number(minSec[2] || 0);
    const total = (mins * 60 + secs) * 1_000;
    if (Number.isFinite(total) && total > 0) return Math.round(total);
  }
  const secOnly = /(?:try again in|retry(?: after| in|Delay)?[:\s"]*)\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds?)\b/i.exec(
    message,
  );
  if (secOnly) {
    const val = Number(secOnly[1]);
    if (!Number.isFinite(val) || val <= 0) return undefined;
    return secOnly[2].toLowerCase() === 'ms' ? Math.round(val) : Math.round(val * 1_000);
  }
  return undefined;
}

export function classifyHttpStatusForRotation(
  status?: number,
  retryAfterMs?: number,
  errorMessage?: string,
): KeyErrorClassification {
  const quotaHit =
    status === 402 || status === 429 || status === 413 || isTokenOrQuotaMessage(errorMessage);
  const authHit = status === 401 || status === 403 || isAuthErrorMessage(errorMessage);

  if (authHit && !quotaHit) {
    return { rotate: true, cooldownMs: 300_000, reason: `auth_${status ?? 'error'}` };
  }

  if (quotaHit) {
    const parsedWait = retryAfterMs ?? parseRetryAfterFromText(errorMessage);
    const defaultWait = isDailyQuotaMessage(errorMessage) ? 300_000 : 60_000;
    const wait =
      parsedWait && parsedWait > 0
        ? Math.min(600_000, Math.max(15_000, parsedWait))
        : defaultWait;
    return { rotate: true, cooldownMs: wait, reason: `quota_${status ?? 'limit'}` };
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

export interface EnvApiKeyRotatorOptions {
  prefix: string;
  defaultCooldownMs?: number;
  env?: Record<string, string | undefined> | (() => Record<string, string | undefined>);
}

/** Utilitas lengkap untuk menarik API key dari env (`<PREFIX>_API_KEY_1`, `_2`, dll.) dan merotasinya otomatis saat 429/auth error. */
export class EnvApiKeyRotator {
  private readonly prefix: string;
  private readonly pool: RotatingKeyPool;
  private readonly readEnv: () => Record<string, string | undefined>;

  constructor(options: EnvApiKeyRotatorOptions) {
    this.prefix = options.prefix;
    this.pool = new RotatingKeyPool(options.defaultCooldownMs ?? 60_000);
    const envSource = options.env;
    this.readEnv = typeof envSource === 'function' ? envSource : () => envSource ?? process.env;
  }

  getKeys(): string[] {
    return collectKeysFromEnv(this.readEnv(), this.prefix);
  }

  hasKeys(): boolean {
    return this.getKeys().length > 0;
  }

  hasHealthyKey(now = Date.now()): boolean {
    const keys = this.getKeys();
    return keys.length > 0 && this.pool.hasHealthyKey(keys, now);
  }

  getStatus(now = Date.now()): KeyPoolStatus {
    return this.pool.getStatus(this.getKeys(), now);
  }

  async execute<T>(
    fn: (key: string, attemptIndex: number) => Promise<T>,
    classifyError: (err: unknown) => KeyErrorClassification = (err) => {
      const e = err as { status?: number; statusCode?: number; retryAfterMs?: number; message?: string; detail?: string } | null;
      return classifyHttpStatusForRotation(e?.status ?? e?.statusCode, e?.retryAfterMs, e?.detail ?? e?.message);
    },
    nowFn: () => number = () => Date.now(),
  ): Promise<T> {
    return executeWithKeyRotation(this.getKeys(), this.pool, fn, classifyError, nowFn);
  }

  reset(): void {
    this.pool.reset();
  }
}
