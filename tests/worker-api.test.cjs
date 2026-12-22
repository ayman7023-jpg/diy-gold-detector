const test = require('node:test');
const assert = require('node:assert/strict');

const OWNER = 'ayman7023@gmail.com';
let workerPromise;

function getWorker() {
  if (!workerPromise) {
    workerPromise = import('../src/index.js').then((module) => module.default);
  }
  return workerPromise;
}

function makeEnv(seed = {}) {
  const values = new Map(Object.entries(seed));
  const kv = {
    async get(key) { return values.has(key) ? values.get(key) : null; },
    async put(key, value) { values.set(key, String(value)); },
    async delete(key) { values.delete(key); }
  };
  const env = {
    ANNOUNCEMENTS_KV: kv,
    ASSETS: {
      async fetch(request) {
        return new Response('admin asset: ' + new URL(request.url).pathname);
      }
    }
  };
  return { env, kv };
}

function makeRequest(path, options = {}) {
  const headers = {};
  if (options.email) headers['X-Admin-Email'] = options.email;
  if (options.password) headers['X-Admin-Key'] = options.password;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request('https://detector.example' + path, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
}

test('admin password migration, enable/disable toggle, and password retention work', async () => {
  const worker = await getWorker();
  const { env, kv } = makeEnv({ admin_passcode: 'legacy-pass-123' });

  const firstLogin = await worker.fetch(makeRequest('/api/admin-auth', { email: OWNER }), env);
  const firstData = await firstLogin.json();
  assert.equal(firstData.authenticated, true);
  assert.equal(firstData.hasPassword, true);
  assert.equal(await kv.get('admin_passcode'), null, 'legacy plaintext password should be deleted');
  const storedHash = await kv.get('admin_passcode_hash_v1');
  assert.ok(storedHash);
  assert.notEqual(storedHash, 'legacy-pass-123');

  const enabled = await worker.fetch(makeRequest('/api/admin-auth', {
    method: 'POST',
    email: OWNER,
    password: 'legacy-pass-123',
    body: { action: 'set_protection', enabled: true }
  }), env);
  assert.equal(enabled.status, 200);

  const blocked = await worker.fetch(makeRequest('/api/admin-auth', { email: OWNER }), env);
  assert.equal((await blocked.json()).authenticated, false);

  const allowed = await worker.fetch(makeRequest('/api/admin-auth', {
    email: OWNER,
    password: 'legacy-pass-123'
  }), env);
  assert.equal((await allowed.json()).authenticated, true);

  const disabled = await worker.fetch(makeRequest('/api/admin-auth', {
    method: 'POST',
    email: OWNER,
    password: 'legacy-pass-123',
    body: { action: 'set_protection', enabled: false }
  }), env);
  assert.equal(disabled.status, 200);
  assert.equal(await kv.get('admin_passcode_hash_v1'), storedHash,
    'disabling protection must retain the saved password hash');
});

test('announcement API accepts safe links and rejects executable URL schemes', async () => {
  const worker = await getWorker();
  const { env } = makeEnv();

  const unsafe = await worker.fetch(makeRequest('/api/announcement', {
    method: 'POST',
    email: OWNER,
    body: {
      enabled: true,
      text: 'test',
      url: 'javascript:alert(1)',
      imageUrl: 'https://example.com/image.png'
    }
  }), env);
  assert.equal(unsafe.status, 400);

  const safe = await worker.fetch(makeRequest('/api/announcement', {
    method: 'POST',
    email: OWNER,
    body: {
      enabled: true,
      id: 'test-message',
      text: 'رسالة اختبار',
      url: 'https://example.com',
      imageUrl: 'https://example.com/image.png'
    }
  }), env);
  assert.equal(safe.status, 200);
  const publicMessage = await worker.fetch(makeRequest('/api/announcement'), env);
  const messageData = await publicMessage.json();
  assert.equal(messageData.id, 'test-message');
  assert.equal(messageData.imageUrl, 'https://example.com/image.png');
});

test('public telemetry accepts only allowlisted events and deduplicates IDs', async () => {
  const worker = await getWorker();
  const { env } = makeEnv();

  const posted = await worker.fetch(makeRequest('/api/stats', {
    method: 'POST',
    body: {
      events: [
        { id: 'open-1', type: 'app_open' },
        { id: 'open-1', type: 'app_open' },
        { id: 'measure-1', type: 'measure_start', meta: { cameraMode: '3d' } },
        { id: 'fake-1', type: 'made_up_counter' },
        { id: 'old-1', type: 'youtube_click' }
      ]
    }
  }), env);
  assert.equal(posted.status, 200);

  const statsResponse = await worker.fetch(makeRequest('/api/stats', { email: OWNER }), env);
  const stats = await statsResponse.json();
  assert.equal(stats.app_open, 1);
  assert.equal(stats.measure_start, 1);
  assert.equal(stats.by_mode['3d'], 1);
  assert.equal(Object.hasOwn(stats, 'youtube_click'), false);
});

test('management route is available through its alias and direct HTML path is hidden', async () => {
  const worker = await getWorker();
  const { env } = makeEnv();

  const slashAlias = await worker.fetch(makeRequest('/admin/'), env);
  assert.equal(slashAlias.status, 308);
  assert.equal(new URL(slashAlias.headers.get('Location')).pathname, '/admin');

  const adminPage = await worker.fetch(makeRequest('/admin'), env);
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /admin asset: \/admin\.html/);

  const directFile = await worker.fetch(makeRequest('/admin.html'), env);
  assert.equal(directFile.status, 404);
});
