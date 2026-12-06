import 'server-only';
import crypto from 'crypto';
import { prisma } from './prisma';
import { getServerSecret } from './server-auth';
import { sendVerificationOtpEmail, type OtpDeliveryMode } from './server-mailer';

export type OtpPurpose = 'register' | 'reset';

const OTP_TTL_MS = 10 * 60 * 1_000;
const PROOF_TTL_MS = 15 * 60 * 1_000;
export const OTP_MAX_ATTEMPTS = 5;

export function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

export function hashOtpCode(email: string, purpose: OtpPurpose, code: string): string {
  return crypto
    .createHmac('sha256', getServerSecret())
    .update(`otp:${purpose}:${normalizeEmail(email)}:${code}`)
    .digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'utf8');
  const b = Buffer.from(bHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createOtpProofToken(email: string, purpose: OtpPurpose, otpId: string): string {
  const exp = Date.now() + PROOF_TTL_MS;
  const payload = `${purpose}|${normalizeEmail(email)}|${otpId}|${exp}`;
  const sig = crypto.createHmac('sha256', getServerSecret()).update(`proof:${payload}`).digest('hex');
  return Buffer.from(`${payload}|${sig}`, 'utf8').toString('base64url');
}

export function verifyOtpProofToken(email: string, purpose: OtpPurpose, token: string): boolean {
  try {
    const raw = Buffer.from(token, 'base64url').toString('utf8');
    const parts = raw.split('|');
    if (parts.length !== 5) return false;
    const [p, e, otpId, expStr, sig] = parts;
    if (p !== purpose || e !== normalizeEmail(email) || !otpId) return false;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) return false;
    const expectedSig = crypto
      .createHmac('sha256', getServerSecret())
      .update(`proof:${p}|${e}|${otpId}|${expStr}`)
      .digest('hex');
    return timingSafeHexEqual(expectedSig, sig);
  } catch {
    return false;
  }
}

export async function issueEmailOtp(params: {
  email: string;
  purpose: OtpPurpose;
  name?: string;
  skipEmailSend?: boolean;
}): Promise<{ expiresInSec: number; delivery: OtpDeliveryMode; previewCode?: string }> {
  const email = normalizeEmail(params.email);
  const code = generateOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  await prisma.emailOtp.updateMany({
    where: { email, purpose: params.purpose, consumedAt: null },
    data: { consumedAt: now },
  });

  await prisma.emailOtp.create({
    data: {
      email,
      purpose: params.purpose,
      codeHash: hashOtpCode(email, params.purpose, code),
      expiresAt,
    },
  });

  if (params.skipEmailSend) {
    return { expiresInSec: Math.round(OTP_TTL_MS / 1_000), delivery: 'email' };
  }

  const mail = await sendVerificationOtpEmail({
    to: email,
    code,
    purpose: params.purpose,
    name: params.name,
  });

  return {
    expiresInSec: Math.round(OTP_TTL_MS / 1_000),
    delivery: mail.delivery,
    ...(mail.delivery === 'in_app' ? { previewCode: code } : {}),
  };
}

export type VerifyOtpOutcome =
  | { ok: true; otpToken: string }
  | { ok: false; status: number; tries: number; error: string };

export async function verifyAndConsumeEmailOtp(params: {
  email: string;
  purpose: OtpPurpose;
  code: string;
}): Promise<VerifyOtpOutcome> {
  const email = normalizeEmail(params.email);
  const cleanCode = String(params.code || '').replace(/\D/g, '');
  if (cleanCode.length !== 6) {
    return { ok: false, status: 400, tries: 0, error: 'Kode verifikasi terdiri dari 6 angka.' };
  }

  const now = new Date();
  const record = await prisma.emailOtp.findFirst({
    where: { email, purpose: params.purpose, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });

  if (!record || record.expiresAt <= now) {
    return {
      ok: false,
      status: 400,
      tries: 0,
      error: 'Kode verifikasi sudah kedaluwarsa atau belum dikirim. Tekan kirim ulang kode.',
    };
  }

  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    return {
      ok: false,
      status: 429,
      tries: record.attempts,
      error: 'Terlalu banyak percobaan. Kirim ulang kode untuk mencoba lagi.',
    };
  }

  const expectedHash = hashOtpCode(email, params.purpose, cleanCode);
  if (!timingSafeHexEqual(record.codeHash, expectedHash)) {
    const nextAttempts = record.attempts + 1;
    await prisma.emailOtp.update({
      where: { id: record.id },
      data: { attempts: nextAttempts },
    });
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
    return {
      ok: false,
      status: nextAttempts >= OTP_MAX_ATTEMPTS ? 429 : 400,
      tries: nextAttempts,
      error:
        remaining === 0
          ? 'Terlalu banyak percobaan. Kirim ulang kode untuk mencoba lagi.'
          : `Kode verifikasi salah. Sisa percobaan: ${remaining}.`,
    };
  }

  await prisma.emailOtp.update({
    where: { id: record.id },
    data: { consumedAt: now },
  });

  return {
    ok: true,
    otpToken: createOtpProofToken(email, params.purpose, record.id),
  };
}
