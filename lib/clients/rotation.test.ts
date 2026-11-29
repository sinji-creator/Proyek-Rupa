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
