import 'server-only';

export type OtpDeliveryMode = 'email' | 'in_app';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendVerificationOtpEmail(params: {
  to: string;
  code: string;
  purpose: 'register' | 'reset';
  name?: string;
}): Promise<{ delivery: OtpDeliveryMode; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { delivery: 'in_app' };
  }

  const from = process.env.EMAIL_FROM?.trim() || 'Rupa <onboarding@resend.dev>';
  const subject =
    params.purpose === 'register'
      ? `Kode Verifikasi Pendaftaran Rupa: ${params.code}`
      : `Kode Reset Kata Sandi Rupa: ${params.code}`;
  const greeting = params.name ? `Halo ${escapeHtml(params.name)},` : 'Halo,';
  const actionText =
    params.purpose === 'register'
      ? 'untuk menyelesaikan pendaftaran akun Rupa Anda'
      : 'untuk mengatur ulang kata sandi akun Rupa Anda';

  const html = `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1c1917;">
      <h2 style="margin:0 0 12px;font-size:20px;">Verifikasi Email Rupa</h2>
      <p style="margin:0 0 16px;line-height:1.5;">${greeting} gunakan kode 6 digit berikut ${actionText}:</p>
      <div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#f5f5f4;border-radius:10px;text-align:center;margin:0 0 16px;">
        ${escapeHtml(params.code)}
      </div>
      <p style="margin:0;color:#57534e;font-size:13px;">Kode berlaku selama 10 menit. Jangan bagikan kode ini kepada siapa pun.</p>
    </div>
  `.trim();

  const text = `Kode verifikasi Rupa Anda: ${params.code}\nBerlaku selama 10 menit. Jangan bagikan kode ini kepada siapa pun.`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject,
        html,
        text,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return { delivery: 'in_app', error: `email_http_${res.status}` };
    }
    return { delivery: 'email' };
  } catch {
    return { delivery: 'in_app', error: 'email_send_failed' };
  } finally {
    clearTimeout(timer);
  }
}
