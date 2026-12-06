import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

// `server-only` is a Next.js bundler marker; stub it to a harmless built-in when running under Node test runner.
const nodeModule = Module as unknown as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options: unknown) => string;
};
const originalResolve = nodeModule._resolveFilename;
nodeModule._resolveFilename = function (request: string, parent: unknown, isMain: boolean, options: unknown) {
  if (request === 'server-only') return originalResolve.call(this, 'zod', parent, isMain, options);
  return originalResolve.call(this, request, parent, isMain, options);
};

function saveEnv(keys: string[]) {
  const prev: Record<string, string | undefined> = {};
  for (const k of keys) prev[k] = process.env[k];
  return () => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  };
}

test('groq.chatWithMeta pulls GROQ_API_KEY_1 and GROQ_API_KEY_2 and switches on 429 and 401/403', async () => {
  const { groq } = await import('./groq');
  const restore = saveEnv([
    'GROQ_API_KEY',
    'GROQ_API_KEYS',
    'GROQ_API_KEY_1',
    'GROQ_API_KEY_2',
    'GROQ_API_KEY_3',
    'GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
  ]);
  const origFetch = globalThis.fetch;

  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GEMINI_API_KEY_1;
    delete process.env.GEMINI_API_KEY_2;
    process.env.GROQ_API_KEY_1 = 'gsk_test_first_11111111';
    process.env.GROQ_API_KEY_2 = 'gsk_test_second_2222222';
    process.env.GROQ_API_KEY_3 = 'gsk_test_third_33333333';
    groq.resetPool();

    const authHeaders: string[] = [];
    globalThis.fetch = (async (_url, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization || '';
      authHeaders.push(auth);
      if (auth.includes('gsk_test_first')) {
        return new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '20' },
        });
      }
      if (auth.includes('gsk_test_second')) {
        return new Response(
          JSON.stringify({ error: { message: 'Invalid API Key gsk_test_second_2222222' } }),
          {
            status: 401,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'berhasil dari key 3' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await groq.chatWithMeta([{ role: 'user', content: 'halo' }]);
    assert.equal(result.text, 'berhasil dari key 3');
    assert.equal(result.provider, 'Groq');
    assert.deepEqual(authHeaders, [
      'Bearer gsk_test_first_11111111',
      'Bearer gsk_test_second_2222222',
      'Bearer gsk_test_third_33333333',
    ]);

    const status = groq.getPoolStatus();
    assert.equal(status.total, 3);
    assert.equal(status.healthy, 1);
    assert.equal(status.cooling, 2);
    assert.equal(JSON.stringify(status).includes('gsk_test_'), false);
  } finally {
    globalThis.fetch = origFetch;
    groq.resetPool();
    restore();
  }
});

test('groq.chat switches on 403 and redacts leaked secret keys from GroqError detail', async () => {
  const { groq, GroqError } = await import('./groq');
  const { isRotatedAuthError, rotatedTextChat } = await import('./text-router');
  const restore = saveEnv([
    'GROQ_API_KEY',
    'GROQ_API_KEYS',
    'GROQ_API_KEY_1',
    'GROQ_API_KEY_2',
    'GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
  ]);
  const origFetch = globalThis.fetch;

  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GEMINI_API_KEY_1;
    delete process.env.GEMINI_API_KEY_2;
    process.env.GROQ_API_KEY_1 = 'gsk_bad_key_aaaaaaaa';
    process.env.GROQ_API_KEY_2 = 'gsk_bad_key_bbbbbbbb';
    groq.resetPool();

    const triedKeys: string[] = [];
    globalThis.fetch = (async (_url, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization || '';
      triedKeys.push(auth);
      return new Response(JSON.stringify({ error: { message: 'Forbidden for gsk_bad_key_bbbbbbbb' } }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await assert.rejects(
      () => rotatedTextChat([{ role: 'user', content: 'halo' }]),
      (err: unknown) => {
        assert.equal(err instanceof GroqError, true);
        assert.equal(isRotatedAuthError(err), true);
        assert.equal((err as InstanceType<typeof GroqError>).detail?.includes('gsk_bad_key'), false);
        return true;
      },
    );
    assert.deepEqual(triedKeys, ['Bearer gsk_bad_key_aaaaaaaa', 'Bearer gsk_bad_key_bbbbbbbb']);
  } finally {
    globalThis.fetch = origFetch;
    groq.resetPool();
    restore();
  }
});

test('groqFirstTextChatWithMeta & rotatedTextChat failover from Groq keys to Gemini keys on 429/auth errors', async () => {
  const { groq } = await import('./groq');
  const { gemini } = await import('./gemini');
  const { groqFirstTextChatWithMeta, rotatedTextChat } = await import('./text-router');
  const restore = saveEnv([
    'GROQ_API_KEY',
    'GROQ_API_KEYS',
    'GROQ_API_KEY_1',
    'GROQ_API_KEY_2',
    'GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
  ]);
  const origFetch = globalThis.fetch;

  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    process.env.GROQ_API_KEY_1 = 'gsk_exhausted_11111111';
    process.env.GROQ_API_KEY_2 = 'gsk_invalid_2222222222';
    process.env.GEMINI_API_KEY_1 = 'AIzaTestKeyOne11111111';
    process.env.GEMINI_API_KEY_2 = 'AIzaTestKeyTwo22222222';
    groq.resetPool();
    gemini.resetPool();

    const calls: string[] = [];
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      if (url.includes('api.groq.com')) {
        const auth = headers.get('Authorization') || '';
        calls.push(`groq:${auth.replace('Bearer ', '')}`);
        if (auth.includes('gsk_exhausted')) {
          return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
            status: 429,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }

      const geminiKey = headers.get('x-goog-api-key') || new URL(url).searchParams.get('key') || '';
      calls.push(`gemini:${geminiKey}`);
      if (geminiKey === 'AIzaTestKeyOne11111111') {
        return new Response(
          JSON.stringify({ error: { code: 429, message: 'RESOURCE_EXHAUSTED', status: 'RESOURCE_EXHAUSTED' } }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'jawaban dari gemini key 2' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const first = await groqFirstTextChatWithMeta([{ role: 'user', content: 'halo' }]);
    assert.equal(first.provider, 'Gemini');
    assert.equal(first.text, 'jawaban dari gemini key 2');
    assert.deepEqual(calls, [
      'groq:gsk_exhausted_11111111',
      'groq:gsk_invalid_2222222222',
      'gemini:AIzaTestKeyOne11111111',
      'gemini:AIzaTestKeyTwo22222222',
    ]);

    // While Groq and Gemini key 1 are cooling down, subsequent call goes straight to healthy Gemini key 2.
    calls.length = 0;
    const second = await rotatedTextChat([{ role: 'user', content: 'tes kedua' }]);
    assert.equal(second, 'jawaban dari gemini key 2');
    assert.deepEqual(calls, ['gemini:AIzaTestKeyTwo22222222']);
  } finally {
    globalThis.fetch = origFetch;
    groq.resetPool();
    gemini.resetPool();
    restore();
  }
});

test('assistantRotatedTextChat rotates round-robin Groq <-> Gemini even when TEXT_PROVIDER_ORDER=groq,gemini,openai', async () => {
  const { groq } = await import('./groq');
  const { gemini } = await import('./gemini');
  const { assistantRotatedTextChat } = await import('./text-router');
  const restore = saveEnv([
    'TEXT_PROVIDER_ORDER',
    'GROQ_API_KEY',
    'GROQ_API_KEYS',
    'GROQ_API_KEY_1',
    'GROQ_API_KEY_2',
    'GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
  ]);
  const origFetch = globalThis.fetch;

  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GROQ_API_KEY_2;
    delete process.env.GEMINI_API_KEY_2;
    process.env.TEXT_PROVIDER_ORDER = 'groq,gemini,openai';
    process.env.GROQ_API_KEY_1 = 'gsk_rr_key_11111111111';
    process.env.GEMINI_API_KEY_1 = 'AIzaRrKey111111111111';
    groq.resetPool();
    gemini.resetPool();
    (globalThis as { __rupaProviderCursor?: number }).__rupaProviderCursor = 0;

    const providersHit: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.groq.com')) {
        providersHit.push('groq');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'balasan groq' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      providersHit.push('gemini');
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'balasan gemini' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const r1 = await assistantRotatedTextChat([{ role: 'user', content: 'satu' }]);
    const r2 = await assistantRotatedTextChat([{ role: 'user', content: 'dua' }]);
    const r3 = await assistantRotatedTextChat([{ role: 'user', content: 'tiga' }]);
    assert.deepEqual([r1, r2, r3], ['balasan groq', 'balasan gemini', 'balasan groq']);
    assert.deepEqual(providersHit, ['groq', 'gemini', 'groq']);
  } finally {
    globalThis.fetch = origFetch;
    groq.resetPool();
    gemini.resetPool();
    restore();
  }
});

test('assistantRotatedTextChat enforces shared deadline across provider timeout & fails over between Gemini and Groq', async () => {
  const { groq } = await import('./groq');
  const { gemini } = await import('./gemini');
  const { assistantRotatedTextChat } = await import('./text-router');
  const restore = saveEnv([
    'TEXT_PROVIDER_ORDER',
    'GROQ_API_KEY',
    'GROQ_API_KEYS',
    'GROQ_API_KEY_1',
    'GROQ_API_KEY_2',
    'GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
  ]);
  const origFetch = globalThis.fetch;

  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GROQ_API_KEY_2;
    delete process.env.GEMINI_API_KEY_2;
    process.env.TEXT_PROVIDER_ORDER = 'auto';
    process.env.GROQ_API_KEY_1 = 'gsk_deadline_11111111';
    process.env.GEMINI_API_KEY_1 = 'AIzaDeadline111111111';
    groq.resetPool();
    gemini.resetPool();
    (globalThis as { __rupaProviderCursor?: number }).__rupaProviderCursor = 1; // starts with gemini

    const calls: string[] = [];
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        calls.push('gemini');
        // Simulate a hung upstream request that respects AbortSignal
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }
      calls.push('groq');
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'cadangan groq berhasil' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const started = Date.now();
    const reply = await assistantRotatedTextChat([{ role: 'user', content: 'cari tas' }], { timeoutMs: 3_600 });
    const elapsed = Date.now() - started;

    assert.equal(reply, 'cadangan groq berhasil');
    assert.deepEqual(calls, ['gemini', 'groq']);
    assert.equal(elapsed < 3_500, true, `expected shared deadline under 3500ms, got ${elapsed}ms`);
  } finally {
    globalThis.fetch = origFetch;
    groq.resetPool();
    gemini.resetPool();
    restore();
  }
});

test('rotatedVision preserves Groq-first order and fails over to Gemini Vision on 429', async () => {
  const { groq } = await import('./groq');
  const { gemini } = await import('./gemini');
  const { rotatedVision } = await import('./text-router');
  const restore = saveEnv([
    'GROQ_API_KEY',
    'GROQ_API_KEYS',
    'GROQ_API_KEY_1',
    'GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
  ]);
  const origFetch = globalThis.fetch;

  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    process.env.GROQ_API_KEY_1 = 'gsk_vision_111111111';
    process.env.GEMINI_API_KEY_1 = 'AIzaVision1111111111';
    groq.resetPool();
    gemini.resetPool();

    const calls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.groq.com')) {
        calls.push('groq');
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }
      calls.push('gemini');
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: '{"cat":"plastik","item":"Botol"}' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const out = await rotatedVision('data:image/jpeg;base64,AAAA', 'identifikasi');
    assert.equal(out.provider, 'Gemini');
    assert.equal(out.text, '{"cat":"plastik","item":"Botol"}');
    assert.equal(calls[0], 'groq');
    assert.equal(calls[calls.length - 1], 'gemini');

    // Immediate failover when Groq returns 401 auth error
    calls.length = 0;
    groq.resetPool();
    gemini.resetPool();
    globalThis.fetch = (async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.groq.com')) {
        calls.push('groq');
        return new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      calls.push('gemini');
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: '{"cat":"kain","item":"Kaus"}' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const out401 = await rotatedVision('data:image/jpeg;base64,AAAA', 'identifikasi');
    assert.equal(out401.provider, 'Gemini');
    assert.deepEqual(calls, ['groq', 'gemini']);
  } finally {
    globalThis.fetch = origFetch;
    groq.resetPool();
    gemini.resetPool();
    restore();
  }
});

