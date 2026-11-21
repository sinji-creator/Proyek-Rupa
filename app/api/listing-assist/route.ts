import { NextResponse, type NextRequest } from 'next/server';
import { groq } from '@/lib/clients/groq';
import { ListingAssistRequestSchema, runListingAssistWithLlm } from '@/lib/ai/listing-llm';
import { extractJsonObject } from '@/lib/ai/sortir-schema';
import { createRateLimiter } from '@/lib/rate-limit';

const RATE_LIMIT = 25;
const RATE_WINDOW_MS = 60_000;
const MAX_BODY_CHARS = 24_000;

const takeToken = createRateLimiter(RATE_LIMIT, RATE_WINDOW_MS);

function clientIp(request: NextRequest): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
}

async function readBody(request: NextRequest): Promise<unknown> {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY_CHARS) return undefined;
  const text = await request.text();
  return text.length > MAX_BODY_CHARS ? undefined : extractJsonObject(text);
}

export async function POST(request: NextRequest) {
  const started = Date.now();
  const limit = takeToken(clientIp(request), started);
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    );
  }

  const parsed = ListingAssistRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Data listing tidak valid.' }, { status: 400 });
  }

  const chat = process.env.GROQ_API_KEY
    ? groq.chat
    : async () => {
        throw new Error('no_key');
      };

  const result = await runListingAssistWithLlm(parsed.data, { chat });
  console.info(JSON.stringify({ scope: 'listing-assist', task: result.task, path: result.path, ms: Date.now() - started }));
  return NextResponse.json(result);
}
