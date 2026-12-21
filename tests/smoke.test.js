// Smoke test tanpa database: rute publik, 404 JSON, dan validasi awal.
// Jalankan: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');

let server;
let base;
before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function request(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

test('health check aktif', async () => {
  const { status, json } = await request('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(json.success, true);
});

test('endpoint tak dikenal membalas 404 JSON', async () => {
  const { status, json } = await request('GET', '/api/tidak-ada');
  assert.equal(status, 404);
  assert.equal(json.success, false);
});

test('register tanpa nama ditolak 400', async () => {
  const { status } = await request('POST', '/api/auth/register', {
    nama: '', email: 'salah', password: '123', role: 'owner', namaKos: 'Kos',
  });
  assert.equal(status, 400);
});

test('register penghuni mandiri ditolak', async () => {
  const { status, json } = await request('POST', '/api/auth/register', {
    nama: 'A', email: 'a@b.id', password: 'password123', role: 'tenant',
  });
  assert.equal(status, 400);
  assert.match(json.message, /dibuat oleh pemilik/);
});

test('job cron tanpa secret ditolak', async () => {
  const { status } = await request('POST', '/api/jobs/generate-monthly', {});
  assert.equal(status, 403);
});

test('rute terproteksi tanpa token membalas 401', async () => {
  const { status } = await request('GET', '/api/rooms');
  assert.equal(status, 401);
});
