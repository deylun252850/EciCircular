import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { writeRequests } from '../server.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(projectRoot, 'server.mjs');
const syntheticRequest = {
  id: 'SOL-integration-001',
  date: '2026-11-20 18:00',
  material: 'Plástico PET — botella sintética',
  quantityKg: '2.5',
  agency: 'Agencia de prueba (Ciudad sintética)',
  status: 'Pendiente',
  photoUrl: 'data:image/jpeg;base64,c3ludGhldGlj',
  notes: 'Dato sintético para prueba automatizada.',
};

async function reservePort() {
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startBackend({ dataSetup, env = {} } = {}) {
  const workingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-requests-test-'));
  if (dataSetup) await dataSetup(workingDirectory);
  const port = await reservePort();
  const child = spawn(process.execPath, [serverPath], {
    cwd: workingDirectory,
    env: {
      ...process.env,
      PORT: String(port),
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      CORS_ORIGIN: '',
      ...env,
    },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  if (!ready) {
    child.kill();
    await fs.rm(workingDirectory, { recursive: true, force: true });
    throw new Error('Isolated backend did not become ready.');
  }

  return {
    baseUrl,
    workingDirectory,
    async close() {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
      await fs.rm(workingDirectory, { recursive: true, force: true });
    },
  };
}

async function postRequest(baseUrl, request) {
  return fetch(`${baseUrl}/api/requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

async function deleteRequest(baseUrl, id) {
  return fetch(`${baseUrl}/api/requests/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

test('creates, persists, reloads, and renders the same request in the receipt', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());

  const createdResponse = await postRequest(backend.baseUrl, syntheticRequest);
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.deepEqual(created, {
    id: syntheticRequest.id,
    status: syntheticRequest.status,
    date: syntheticRequest.date,
  });

  const firstRead = await fetch(`${backend.baseUrl}/api/requests`);
  assert.equal(firstRead.status, 200);
  assert.deepEqual(await firstRead.json(), [syntheticRequest]);

  const secondRead = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await secondRead.json(), [syntheticRequest]);

  const vite = await createServer({
    root: projectRoot,
    configFile: false,
    appType: 'custom',
    cacheDir: path.join(backend.workingDirectory, 'vite-cache'),
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  try {
    const { ReceiptPage } = await vite.ssrLoadModule('/src/pages/ReceiptPage.tsx');
    const persistedRequest = (await (await fetch(`${backend.baseUrl}/api/requests`)).json())[0];
    const receiptMarkup = renderToStaticMarkup(React.createElement(ReceiptPage, {
      request: persistedRequest,
      onViewHistory: () => {},
    }));
    for (const value of [
      persistedRequest.id,
      persistedRequest.date,
      persistedRequest.material,
      `${persistedRequest.quantityKg} kg`,
      persistedRequest.agency,
      persistedRequest.status,
      persistedRequest.notes,
    ]) {
      assert.ok(receiptMarkup.includes(value), `Receipt must display ${value}.`);
    }
    assert.ok(receiptMarkup.includes(persistedRequest.photoUrl));
  } finally {
    await vite.close();
  }
});

test('rejects invalid requests and does not persist them', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const invalidRequests = [
    null,
    [],
    { ...syntheticRequest, material: '   ' },
    { ...syntheticRequest, quantityKg: 'not-a-number' },
    { ...syntheticRequest, quantityKg: '0.25' },
    { ...syntheticRequest, status: 'Unknown' },
  ];

  for (const request of invalidRequests) {
    const response = await postRequest(backend.baseUrl, request);
    assert.equal(response.status, 400);
  }
  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), []);
});

test('prevents duplicate IDs and supports safe retry of the same creation', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());

  const responses = await Promise.all([
    postRequest(backend.baseUrl, syntheticRequest),
    postRequest(backend.baseUrl, syntheticRequest),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);

  const changedRequest = { ...syntheticRequest, material: 'Otro material sintético' };
  const conflict = await postRequest(backend.baseUrl, changedRequest);
  assert.equal(conflict.status, 409);

  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), [syntheticRequest]);
});

test('preserves invalid existing storage and reports a storage error', async (t) => {
  const originalBytes = Buffer.from('{synthetic-invalid-storage');
  const backend = await startBackend({
    dataSetup: async (directory) => {
      const dataDirectory = path.join(directory, 'data');
      await fs.mkdir(dataDirectory, { recursive: true });
      await fs.writeFile(path.join(dataDirectory, 'requests.json'), originalBytes);
    },
  });
  t.after(() => backend.close());

  const readResponse = await fetch(`${backend.baseUrl}/api/requests`);
  assert.equal(readResponse.status, 500);
  const createResponse = await postRequest(backend.baseUrl, syntheticRequest);
  assert.equal(createResponse.status, 500);

  const after = await fs.readFile(path.join(backend.workingDirectory, 'data', 'requests.json'));
  assert.deepEqual(after, originalBytes);
});

test('rejects duplicate IDs in bulk replacement', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());

  const response = await fetch(`${backend.baseUrl}/api/requests`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([syntheticRequest, syntheticRequest]),
  });
  assert.equal(response.status, 400);
  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), []);
});

test('writes requests atomically and replaces an existing file on this platform', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-atomic-write-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'requests.json');
  const updatedRequest = { ...syntheticRequest, material: 'Cartón sintético' };

  await writeRequests([syntheticRequest], filePath);
  assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), [syntheticRequest]);

  await writeRequests([updatedRequest], filePath);
  assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), [updatedRequest]);
  assert.deepEqual(await fs.readdir(directory), ['requests.json']);
});

test('preserves the original file and removes the temporary file when writing fails', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-atomic-write-fail-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'requests.json');
  const originalBytes = Buffer.from('[{"existing":"synthetic"}]');
  await fs.writeFile(filePath, originalBytes);
  const fileSystem = {
    mkdir: fs.mkdir,
    open: async (...args) => {
      const handle = await fs.open(...args);
      return {
        writeFile: async () => {
          throw new Error('simulated disk write failure');
        },
        sync: () => handle.sync(),
        close: () => handle.close(),
      };
    },
    rename: fs.rename,
    unlink: fs.unlink,
  };

  await assert.rejects(writeRequests([syntheticRequest], filePath, fileSystem), /simulated disk write failure/);
  assert.deepEqual(await fs.readFile(filePath), originalBytes);
  assert.deepEqual(await fs.readdir(directory), ['requests.json']);
});

test('preserves the original file and removes the temporary file when replacement fails', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-atomic-rename-fail-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'requests.json');
  const originalBytes = Buffer.from('[{"existing":"synthetic"}]');
  await fs.writeFile(filePath, originalBytes);
  const fileSystem = {
    mkdir: fs.mkdir,
    open: fs.open,
    rename: async () => {
      throw new Error('simulated atomic replace failure');
    },
    unlink: fs.unlink,
  };

  await assert.rejects(writeRequests([syntheticRequest], filePath, fileSystem), /simulated atomic replace failure/);
  assert.deepEqual(await fs.readFile(filePath), originalBytes);
  assert.deepEqual(await fs.readdir(directory), ['requests.json']);
});

test('serializes concurrent distinct request writes without losing any request', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const requests = Array.from({ length: 8 }, (_, index) => ({
    ...syntheticRequest,
    id: `SOL-concurrent-${index}`,
    material: `Material sintético ${index}`,
  }));

  const responses = await Promise.all(requests.map((request) => postRequest(backend.baseUrl, request)));
  assert.ok(responses.every((response) => response.status === 201));
  const historyResponse = await fetch(`${backend.baseUrl}/api/requests`);
  const history = await historyResponse.json();
  assert.equal(historyResponse.status, 200);
  assert.equal(history.length, requests.length);
  assert.deepEqual(new Set(history.map((request) => request.id)), new Set(requests.map((request) => request.id)));
});

test('atomically replaces existing storage through the Windows-compatible endpoint path', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());

  const created = await postRequest(backend.baseUrl, syntheticRequest);
  assert.equal(created.status, 201);
  const updatedRequest = { ...syntheticRequest, material: 'Vidrio sintético' };
  const replacement = await fetch(`${backend.baseUrl}/api/requests`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([updatedRequest]),
  });
  assert.equal(replacement.status, 200);
  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), [updatedRequest]);
});

test('deletes an existing request by ID and preserves the other requests after rereading storage', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const secondRequest = { ...syntheticRequest, id: 'SOL-keep-002', material: 'Vidrio sintético' };
  assert.equal((await postRequest(backend.baseUrl, syntheticRequest)).status, 201);
  assert.equal((await postRequest(backend.baseUrl, secondRequest)).status, 201);

  const deletion = await deleteRequest(backend.baseUrl, syntheticRequest.id);
  assert.equal(deletion.status, 200);
  assert.deepEqual(await deletion.json(), { ok: true, deletedId: syntheticRequest.id });

  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), [secondRequest]);
});

test('returns not found for a missing ID and rejects invalid IDs without changing storage', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  assert.equal((await postRequest(backend.baseUrl, syntheticRequest)).status, 201);

  const missing = await deleteRequest(backend.baseUrl, 'SOL-not-present');
  assert.equal(missing.status, 404);
  const invalid = await deleteRequest(backend.baseUrl, ' bad id ');
  assert.equal(invalid.status, 400);
  const invalidTooLong = await deleteRequest(backend.baseUrl, 'x'.repeat(121));
  assert.equal(invalidTooLong.status, 400);

  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), [syntheticRequest]);
});

test('clears multiple requests and persists the empty history after rereading storage', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const requests = Array.from({ length: 3 }, (_, index) => ({
    ...syntheticRequest,
    id: `SOL-clear-${index}`,
  }));
  for (const request of requests) assert.equal((await postRequest(backend.baseUrl, request)).status, 201);

  const response = await fetch(`${backend.baseUrl}/api/requests`, { method: 'DELETE' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, deletedCount: 3 });
  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), []);
});

test('clearing an already-empty history succeeds and reports zero deletions', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());

  const response = await fetch(`${backend.baseUrl}/api/requests`, { method: 'DELETE' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, deletedCount: 0 });
});

test('serializes concurrent deletion and creation without losing the new request', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const addedRequest = { ...syntheticRequest, id: 'SOL-added-during-delete' };
  assert.equal((await postRequest(backend.baseUrl, syntheticRequest)).status, 201);

  const [deletion, creation] = await Promise.all([
    deleteRequest(backend.baseUrl, syntheticRequest.id),
    postRequest(backend.baseUrl, addedRequest),
  ]);
  assert.equal(deletion.status, 200);
  assert.equal(creation.status, 201);

  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.deepEqual(await history.json(), [addedRequest]);
});

test('does not report a delete as successful when the stored JSON is invalid', async (t) => {
  const originalBytes = Buffer.from('{synthetic-invalid-storage');
  const backend = await startBackend({
    dataSetup: async (directory) => {
      const dataDirectory = path.join(directory, 'data');
      await fs.mkdir(dataDirectory, { recursive: true });
      await fs.writeFile(path.join(dataDirectory, 'requests.json'), originalBytes);
    },
  });
  t.after(() => backend.close());

  const deletion = await deleteRequest(backend.baseUrl, syntheticRequest.id);
  assert.equal(deletion.status, 500);
  const after = await fs.readFile(path.join(backend.workingDirectory, 'data', 'requests.json'));
  assert.deepEqual(after, originalBytes);
});

test('protects destructive mutations in Render mode and preserves POST registration', async (t) => {
  const backend = await startBackend({
    env: {
      RENDER: 'true',
      ADMIN_TOKEN: 'synthetic-admin-token',
    },
  });
  t.after(() => backend.close());

  assert.equal((await postRequest(backend.baseUrl, syntheticRequest)).status, 201);

  const unauthorizedDelete = await fetch(`${backend.baseUrl}/api/requests/${syntheticRequest.id}`, {
    method: 'DELETE',
  });
  assert.equal(unauthorizedDelete.status, 401);

  const wrongTokenDelete = await fetch(`${backend.baseUrl}/api/requests/${syntheticRequest.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer wrong-token' },
  });
  assert.equal(wrongTokenDelete.status, 401);

  const authorizedDelete = await fetch(`${backend.baseUrl}/api/requests/${syntheticRequest.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer synthetic-admin-token' },
  });
  assert.equal(authorizedDelete.status, 200);

  const unauthorizedReplacement = await fetch(`${backend.baseUrl}/api/requests`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([syntheticRequest]),
  });
  assert.equal(unauthorizedReplacement.status, 401);
});

test('fails closed for destructive mutations when production admin configuration is missing', async (t) => {
  const backend = await startBackend({
    env: {
      RENDER: 'true',
      ADMIN_TOKEN: '',
    },
  });
  t.after(() => backend.close());

  const deletion = await fetch(`${backend.baseUrl}/api/requests`, { method: 'DELETE' });
  assert.equal(deletion.status, 503);

  const replacement = await fetch(`${backend.baseUrl}/api/requests`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([]),
  });
  assert.equal(replacement.status, 503);
});

test('rejects disallowed CORS origins', async (t) => {
  const backend = await startBackend({
    env: {
      CORS_ORIGIN: 'https://allowed.example',
    },
  });
  t.after(() => backend.close());

  const response = await fetch(`${backend.baseUrl}/api/requests`, {
    headers: { Origin: 'https://blocked.example' },
  });
  assert.equal(response.status, 403);
});

test('rejects cross-origin requests when CORS_ORIGIN is missing', async (t) => {
  const backend = await startBackend({
    env: {
      CORS_ORIGIN: '',
    },
  });
  t.after(() => backend.close());

  const response = await fetch(`${backend.baseUrl}/api/requests`, {
    headers: { Origin: 'https://unconfigured.example' },
  });
  assert.equal(response.status, 403);
});

test('matches multiple CORS origins exactly instead of by partial prefix', async (t) => {
  const backend = await startBackend({
    env: {
      CORS_ORIGIN: 'https://allowed-one.example, https://allowed-two.example',
    },
  });
  t.after(() => backend.close());

  const allowed = await fetch(`${backend.baseUrl}/api/requests`, {
    headers: { Origin: 'https://allowed-one.example' },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://allowed-one.example');

  const partial = await fetch(`${backend.baseUrl}/api/requests`, {
    headers: { Origin: 'https://allowed-one.example.evil.test' },
  });
  assert.equal(partial.status, 403);
});

test('blocks public development binding when ADMIN_TOKEN is missing', async (t) => {
  const backend = await startBackend({
    env: {
      BIND_HOST: '0.0.0.0',
      ADMIN_TOKEN: '',
      RENDER: '',
    },
  });
  t.after(() => backend.close());

  const deletion = await fetch(`${backend.baseUrl}/api/requests`, { method: 'DELETE' });
  assert.equal(deletion.status, 503);

  const health = await fetch(`${backend.baseUrl}/api/health`);
  assert.equal(health.status, 200);
});

test('frontend storage rejects 401 and 503 deletions with operation-specific errors', async (t) => {
  const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-vite-cache-'));
  const vite = await createServer({
    root: projectRoot,
    configFile: false,
    appType: 'custom',
    cacheDir: path.join(cacheRoot, 'vite-cache'),
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  t.after(async () => {
    await vite.close();
    await fs.rm(cacheRoot, { recursive: true, force: true });
  });
  const { loadRequests, deleteRequest, clearRequests } = await vite.ssrLoadModule('/src/services/storageService.ts');

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'unauthorized' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    deleteRequest('SOL-synthetic'),
    /No tienes autorización para eliminar esta solicitud/,
  );

  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'not configured' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    clearRequests(),
    /El vaciado no está disponible hasta configurar la autorización administrativa/,
  );

  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'not configured' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    loadRequests(),
    /La consulta del historial no está disponible/,
  );
});

test('blocks request-history reads in production when ADMIN_TOKEN is missing', async (t) => {
  const backend = await startBackend({
    env: {
      RENDER: 'true',
      ADMIN_TOKEN: '',
      CORS_ORIGIN: 'https://allowed.example',
    },
  });
  t.after(() => backend.close());

  const unauthorizedRead = await fetch(`${backend.baseUrl}/api/requests`);
  assert.equal(unauthorizedRead.status, 503);
  assert.doesNotMatch(JSON.stringify(await unauthorizedRead.json()), /ADMIN_TOKEN|ADMIN_TOKEN=/);

  const publicRegistration = await postRequest(backend.baseUrl, syntheticRequest);
  assert.equal(publicRegistration.status, 201);

  const health = await fetch(`${backend.baseUrl}/api/health`);
  assert.equal(health.status, 200);
});

test('rejects wrong request-history bearer tokens and admits only the configured token', async (t) => {
  const backend = await startBackend({
    env: {
      RENDER: 'true',
      ADMIN_TOKEN: 'synthetic-read-admin-token',
      CORS_ORIGIN: 'https://allowed.example',
    },
  });
  t.after(() => backend.close());

  assert.equal((await postRequest(backend.baseUrl, syntheticRequest)).status, 201);

  const missing = await fetch(`${backend.baseUrl}/api/requests`);
  assert.equal(missing.status, 401);

  const wrong = await fetch(`${backend.baseUrl}/api/requests`, {
    headers: { Authorization: 'Bearer wrong-synthetic-token' },
  });
  assert.equal(wrong.status, 401);

  const authorized = await fetch(`${backend.baseUrl}/api/requests`, {
    headers: { Authorization: 'Bearer synthetic-read-admin-token' },
  });
  assert.equal(authorized.status, 200);
  const payload = await authorized.json();
  assert.deepEqual(payload, [syntheticRequest]);
  assert.ok(payload.every((request) => typeof request.id === 'string'));
});

test('validates smart requests centrally and recalculates the submitted price', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const smartRequest = {
    ...syntheticRequest,
    id: 'SOL-smart-001',
    operationId: 'OP-smart-price-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Botella PET',
    quantityKg: '5',
    materialId: 'plastic',
    agencyId: 'ag-1',
    classificationOrigin: 'scanner',
    pricePerKg: 999,
    estimatedTotal: 999,
  };

  const response = await postRequest(backend.baseUrl, smartRequest);
  assert.equal(response.status, 201);
  const saved = await response.json();
  assert.equal(saved.id, 'SOL-smart-001');
  assert.equal(saved.status, 'Pendiente');
  assert.equal(saved.date, smartRequest.date);
  assert.equal(typeof saved.receiptAccess.token, 'string');
  assert.equal(typeof saved.receiptAccess.expiresAt, 'string');
  assert.doesNotMatch(JSON.stringify(saved), /Ana Pérez|\+591|fullName|phone|pricePerKg|estimatedTotal|agency/);
});

test('rejects invalid smart personal data, agencies, materials and minimum weights', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const valid = {
    ...syntheticRequest,
    id: 'SOL-smart-invalid',
    operationId: 'OP-smart-invalid-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Botella PET',
    quantityKg: '5',
    materialId: 'plastic',
    agencyId: 'ag-1',
    classificationOrigin: 'scanner',
  };

  const invalidCases = [
    { ...valid, fullName: '   ' },
    { ...valid, phone: 'abc' },
    { ...valid, agencyId: 'ag-missing' },
    { ...valid, materialId: 'unknown' },
    { ...valid, quantityKg: '4.99' },
    { ...valid, quantityKg: '0.25' },
  ];
  for (const invalid of invalidCases) {
    assert.equal((await postRequest(backend.baseUrl, invalid)).status, 400);
  }
});

test('allows two independent smart requests for different material and agency combinations', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const first = {
    ...syntheticRequest,
    id: 'SOL-smart-plastic',
    operationId: 'OP-smart-plastic-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    quantityKg: '5',
    material: 'PET',
    materialId: 'plastic',
    agencyId: 'ag-1',
    classificationOrigin: 'scanner',
  };
  const second = {
    ...syntheticRequest,
    id: 'SOL-smart-metal',
    operationId: 'OP-smart-metal-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    quantityKg: '10',
    material: 'Metal',
    materialId: 'metal',
    agencyId: 'ag-3',
    classificationOrigin: 'manual',
  };
  assert.equal((await postRequest(backend.baseUrl, first)).status, 201);
  assert.equal((await postRequest(backend.baseUrl, second)).status, 201);

  const duplicate = await postRequest(backend.baseUrl, first);
  assert.equal(duplicate.status, 200);
  assert.equal((await postRequest(backend.baseUrl, { ...second, quantityKg: '11' })).status, 409);
});

test('drafts stay local and update the existing weight instead of creating a confirmed request', async (t) => {
  const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-draft-cache-'));
  const vite = await createServer({
    root: projectRoot,
    configFile: false,
    appType: 'custom',
    cacheDir: path.join(cacheRoot, 'vite-cache'),
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  t.after(async () => {
    await vite.close();
    await fs.rm(cacheRoot, { recursive: true, force: true });
  });

  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, value),
  };
  t.after(() => {
    delete globalThis.localStorage;
  });

  const { saveDraft, listDrafts, deleteDraft } = await vite.ssrLoadModule('/src/services/draftService.ts');
  const baseValues = {
    material: 'Botella PET',
    materialId: 'plastic',
    quantityKg: '2',
    agencyId: '',
    notes: '',
  };
  const first = saveDraft(baseValues);
  const updated = saveDraft({ ...baseValues, quantityKg: '5' }, first.id);
  assert.equal(updated.id, first.id);
  assert.equal(listDrafts().length, 1);
  assert.equal(listDrafts()[0].values.quantityKg, '5');
  assert.equal(Object.hasOwn(updated.values, 'fullName'), false);
  assert.equal(Object.hasOwn(updated.values, 'phone'), false);
  assert.equal(Object.hasOwn(updated.values, 'photoUrl'), false);
  assert.equal(JSON.stringify(updated).includes('data:image'), false);
  deleteDraft(first.id);
  assert.equal(listDrafts().length, 0);
});

test('expires drafts after seven days and reports disabled local storage', async (t) => {
  const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-draft-expiry-'));
  const vite = await createServer({
    root: projectRoot,
    configFile: false,
    appType: 'custom',
    cacheDir: path.join(cacheRoot, 'vite-cache'),
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  t.after(async () => {
    await vite.close();
    await fs.rm(cacheRoot, { recursive: true, force: true });
  });

  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => storage.set(key, value),
  };
  t.after(() => delete globalThis.localStorage);

  const service = await vite.ssrLoadModule('/src/services/draftService.ts');
  const oldDraft = service.saveDraft({
    material: 'PET',
    materialId: 'plastic',
    quantityKg: '2',
    agencyId: 'ag-1',
    notes: '',
  });
  const key = 'ecocircular-request-drafts-v1';
  const stored = JSON.parse(storage.get(key));
  stored[0].updatedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  storage.set(key, JSON.stringify(stored));
  assert.equal(service.listDrafts().length, 0);

  globalThis.localStorage = {
    getItem: () => { throw new Error('disabled'); },
    setItem: () => { throw new Error('disabled'); },
  };
  assert.throws(() => service.listDrafts(), /No se pudo acceder a los borradores locales/);
  assert.equal(oldDraft.id.startsWith('draft-'), true);
});

test('idempotent smart POST returns only confirmation fields', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const smart = {
    ...syntheticRequest,
    id: 'SOL-smart-idempotent',
    operationId: 'OP-smart-idempotent-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Botella PET',
    quantityKg: '5',
    materialId: 'plastic',
    agencyId: 'ag-1',
    classificationOrigin: 'scanner',
  };
  const first = await postRequest(backend.baseUrl, smart);
  assert.equal(first.status, 201);
  const firstBody = await first.json();
  assert.equal(firstBody.id, smart.id);
  assert.equal(firstBody.status, 'Pendiente');
  assert.equal(firstBody.date, smart.date);
  assert.equal(typeof firstBody.receiptAccess.token, 'string');
  assert.equal(typeof firstBody.receiptAccess.expiresAt, 'string');
  assert.doesNotMatch(JSON.stringify(firstBody), /Ana Pérez|\+591|fullName|phone/);

  const repeated = await postRequest(backend.baseUrl, smart);
  assert.equal(repeated.status, 200);
  const repeatedBody = await repeated.json();
  assert.deepEqual(repeatedBody.receiptAccess, firstBody.receiptAccess);
  assert.doesNotMatch(JSON.stringify(repeatedBody), /Ana Pérez|\+591|fullName|phone/);
});

test('rejects contradictory material and materialId combinations', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const contradictory = {
    ...syntheticRequest,
    id: 'SOL-smart-contradictory',
    operationId: 'OP-smart-contradictory-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Caja de cartón',
    quantityKg: '5',
    materialId: 'plastic',
    agencyId: 'ag-1',
    classificationOrigin: 'scanner',
  };
  const response = await postRequest(backend.baseUrl, contradictory);
  assert.equal(response.status, 400);
});

test('same operation key rejects changed data and concurrent retries create no duplicate', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const smart = {
    ...syntheticRequest,
    id: 'SOL-operation-key',
    operationId: 'OP-concurrent-operation-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Cartón',
    quantityKg: '5',
    materialId: 'paper-cardboard',
    agencyId: 'ag-2',
    classificationOrigin: 'manual',
  };
  const [first, repeated] = await Promise.all([
    postRequest(backend.baseUrl, smart),
    postRequest(backend.baseUrl, smart),
  ]);
  assert.deepEqual([first.status, repeated.status].sort(), [200, 201]);

  const changed = await postRequest(backend.baseUrl, {
    ...smart,
    quantityKg: '6',
  });
  assert.equal(changed.status, 409);

  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.equal((await history.json()).length, 1);
});

test('different operation keys create independent requests', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const base = {
    ...syntheticRequest,
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Cartón',
    quantityKg: '5',
    materialId: 'paper-cardboard',
    agencyId: 'ag-2',
    classificationOrigin: 'manual',
  };
  const first = await postRequest(backend.baseUrl, {
    ...base,
    id: 'SOL-operation-one',
    operationId: 'OP-operation-independent-0001',
  });
  const second = await postRequest(backend.baseUrl, {
    ...base,
    id: 'SOL-operation-two',
    operationId: 'OP-operation-independent-0002',
  });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);

  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.equal((await history.json()).length, 2);
});

test('corrected carton material registers with a carton agency and rejects the plastic agency conflict', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const corrected = {
    ...syntheticRequest,
    id: 'SOL-corrected-carton',
    operationId: 'OP-corrected-carton-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Papel y Cartón',
    quantityKg: '5',
    materialId: 'paper-cardboard',
    agencyId: 'ag-2',
    classificationOrigin: 'scanner',
  };
  assert.equal((await postRequest(backend.baseUrl, corrected)).status, 201);

  const contradiction = await postRequest(backend.baseUrl, {
    ...corrected,
    id: 'SOL-corrected-plastic-conflict',
    operationId: 'OP-corrected-conflict-0001',
    agencyId: 'ag-3',
    quantityKg: '10',
  });
  assert.equal(contradiction.status, 400);

  const trulyContradictory = await postRequest(backend.baseUrl, {
    ...corrected,
    id: 'SOL-corrected-conflict',
    operationId: 'OP-corrected-conflict-0002',
    material: 'Botella PET',
  });
  assert.equal(trulyContradictory.status, 400);
});

test('lost response after persistence is recovered by the same operation key', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const operation = {
    ...syntheticRequest,
    id: 'SOL-lost-response',
    operationId: 'OP-lost-response-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Papel y Cartón',
    quantityKg: '5',
    materialId: 'paper-cardboard',
    agencyId: 'ag-2',
    classificationOrigin: 'scanner',
  };
  const persisted = await postRequest(backend.baseUrl, operation);
  assert.equal(persisted.status, 201);
  persisted.body?.cancel();

  const retry = await postRequest(backend.baseUrl, operation);
  assert.equal(retry.status, 200);

  const history = await fetch(`${backend.baseUrl}/api/requests`);
  assert.equal((await history.json()).filter((item) => item.operationId === operation.operationId).length, 1);
});

test('preserves non-pending status in smart PUT compatibility updates', async (t) => {
  const backend = await startBackend();
  t.after(() => backend.close());
  const existing = {
    ...syntheticRequest,
    id: 'SOL-smart-status',
    status: 'Recibida',
  };
  assert.equal((await postRequest(backend.baseUrl, existing)).status, 201);

  const smart = {
    ...syntheticRequest,
    id: existing.id,
    status: 'Atendida',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Botella PET',
    quantityKg: '5',
    materialId: 'plastic',
    agencyId: 'ag-1',
    classificationOrigin: 'scanner',
  };

  const replacement = await fetch(`${backend.baseUrl}/api/requests`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ ...smart, status: 'Atendida', quantityKg: '6' }]),
  });
  assert.equal(replacement.status, 200);

  const historyResponse = await fetch(`${backend.baseUrl}/api/requests`);
  const history = await historyResponse.json();
  assert.equal(history[0].status, 'Recibida');
});

test('renders a complete receipt, corrected material, status and print controls', async (t) => {
  const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-receipt-cache-'));
  const vite = await createServer({
    root: projectRoot,
    configFile: false,
    appType: 'custom',
    cacheDir: path.join(cacheRoot, 'vite-cache'),
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  t.after(async () => {
    await vite.close();
    await fs.rm(cacheRoot, { recursive: true, force: true });
  });
  const { ReceiptPage } = await vite.ssrLoadModule('/src/pages/ReceiptPage.tsx');
  const request = {
    ...syntheticRequest,
    material: 'Papel y Cartón',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    agencyId: 'ag-1',
    pricePerKg: 2.8,
    estimatedTotal: 7,
    status: 'Recibida',
    classificationOrigin: 'scanner',
    originalMaterial: 'Plástico',
  };
  const markup = renderToStaticMarkup(React.createElement(ReceiptPage, {
    request,
    onViewHistory: () => {},
    onGoHome: () => {},
  }));
  for (const value of [
    request.id,
    'Ana Pérez',
    '+591 71234567',
    'Plástico',
    'Papel y Cartón',
    '2.80 BOB/kg',
    '7.00 BOB',
    'Recibida',
  ]) {
    assert.ok(markup.includes(value), `Receipt must contain ${value}`);
  }
  assert.ok(markup.includes('receipt-actions'));
  assert.ok(markup.includes('Imprimir / Guardar PDF'));
});

test('renders missing price, old-record fields and optional data without invented values', async (t) => {
  const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ecocircular-receipt-old-cache-'));
  const vite = await createServer({
    root: projectRoot,
    configFile: false,
    appType: 'custom',
    cacheDir: path.join(cacheRoot, 'vite-cache'),
    logLevel: 'error',
    server: { middlewareMode: true },
  });
  t.after(async () => {
    await vite.close();
    await fs.rm(cacheRoot, { recursive: true, force: true });
  });
  const { ReceiptPage } = await vite.ssrLoadModule('/src/pages/ReceiptPage.tsx');
  const markup = renderToStaticMarkup(React.createElement(ReceiptPage, {
    request: {
      ...syntheticRequest,
      pricePerKg: null,
      estimatedTotal: null,
      fullName: undefined,
      phone: undefined,
      agencyId: undefined,
    },
    onViewHistory: () => {},
  }));
  assert.ok(markup.includes('No disponible en solicitudes antiguas'));
  assert.ok(markup.includes('Precio por kilogramo'));
  assert.ok(markup.includes('No informado'));
  assert.ok(markup.includes('Importe estimado'));
});

test('new smart POST issues a receipt grant and current receipt returns persisted data', async (t) => {
  const backend = await startBackend({ env: { NODE_ENV: 'development', RECEIPT_TOKEN_SECRET: 'synthetic-receipt-secret-1234567890' } });
  t.after(() => backend.close());
  const smart = {
    ...syntheticRequest,
    id: 'SOL-receipt-grant',
    operationId: 'OP-receipt-grant-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Papel y Cartón',
    quantityKg: '5',
    materialId: 'paper-cardboard',
    agencyId: 'ag-2',
    classificationOrigin: 'scanner',
  };
  const response = await postRequest(backend.baseUrl, smart);
  assert.equal(response.status, 201);
  const confirmed = await response.json();
  assert.equal(typeof confirmed.receiptAccess.token, 'string');
  assert.equal(typeof confirmed.receiptAccess.expiresAt, 'string');

  const missing = await fetch(`${backend.baseUrl}/api/receipts/current`);
  assert.equal(missing.status, 401);
  const wrong = await fetch(`${backend.baseUrl}/api/receipts/current`, {
    headers: { Authorization: 'Bearer wrong-token' },
  });
  assert.equal(wrong.status, 401);
  const valid = await fetch(`${backend.baseUrl}/api/receipts/current`, {
    headers: { Authorization: `Bearer ${confirmed.receiptAccess.token}` },
  });
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get('cache-control'), 'no-store');
  const receipt = await valid.json();
  assert.equal(receipt.id, smart.id);
  assert.equal(receipt.fullName, smart.fullName);
  assert.equal(receipt.phone, smart.phone);
  assert.equal(receipt.material, smart.material);
  assert.equal(receipt.agency.id, smart.agencyId);
});

test('idempotent retry returns exactly the same receipt token', async (t) => {
  const backend = await startBackend({ env: { RECEIPT_TOKEN_SECRET: 'synthetic-receipt-secret-1234567890' } });
  t.after(() => backend.close());
  const smart = {
    ...syntheticRequest,
    id: 'SOL-receipt-idempotent',
    operationId: 'OP-receipt-idempotent-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Papel y Cartón',
    quantityKg: '5',
    materialId: 'paper-cardboard',
    agencyId: 'ag-2',
    classificationOrigin: 'manual',
  };
  const first = await postRequest(backend.baseUrl, smart);
  assert.equal(first.status, 201);
  const firstBody = await first.json();
  const retry = await postRequest(backend.baseUrl, smart);
  assert.equal(retry.status, 200);
  const retryBody = await retry.json();
  assert.equal(retryBody.receiptAccess.token, firstBody.receiptAccess.token);
  assert.equal(retryBody.receiptAccess.expiresAt, firstBody.receiptAccess.expiresAt);
});

test('expired receipt token returns 410 and production cannot issue without secret', async (t) => {
  const development = await startBackend({ env: { NODE_ENV: 'development', RECEIPT_TOKEN_SECRET: 'synthetic-receipt-secret-1234567890' } });
  t.after(() => development.close());
  const smart = {
    ...syntheticRequest,
    id: 'SOL-receipt-expired',
    operationId: 'OP-receipt-expired-0001',
    fullName: 'Ana Pérez',
    phone: '+591 71234567',
    material: 'Papel y Cartón',
    quantityKg: '5',
    materialId: 'paper-cardboard',
    agencyId: 'ag-2',
    classificationOrigin: 'manual',
  };
  const created = await postRequest(development.baseUrl, smart);
  assert.equal(created.status, 201);
  const body = await created.json();
  const workingDirectory = development.workingDirectory;
  const filePath = path.join(workingDirectory, 'data', 'requests.json');
  const persisted = JSON.parse(await fs.readFile(filePath, 'utf8'));
  persisted[0].receiptGrant.expiresAt = new Date(Date.now() - 1000).toISOString();
  await fs.writeFile(filePath, JSON.stringify(persisted, null, 2));
  const expired = await fetch(`${development.baseUrl}/api/receipts/current`, {
    headers: { Authorization: `Bearer ${body.receiptAccess.token}` },
  });
  assert.equal(expired.status, 410);

  const production = await startBackend({ env: { RENDER: 'true', RECEIPT_TOKEN_SECRET: '' } });
  t.after(() => production.close());
  assert.equal((await postRequest(production.baseUrl, smart)).status, 503);
});
