import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import express from 'express';
import http from 'node:http';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createAnalysisImageHandler } from '../server.mjs';

async function getFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

const TEST_IMAGE = 'data:image/jpeg;base64,AAAA';
const TEST_API_KEY = 'simulated-test-key';

function providerSuccessResponse() {
  return Response.json({
    candidates: [{
      content: {
        parts: [{
          text: JSON.stringify({
            status: 'identified',
            object: 'Botella',
            material: 'Plástico',
            recyclable: true,
          }),
        }],
      },
    }],
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for the expected analysis event.');
}

async function startAnalysisTestServer({
  fetchImpl,
  attemptTimeoutMs = 100,
  totalTimeoutMs,
  retryDelayMs,
  maxConcurrent = 4,
  rateLimitMaxRequests = 60,
  rateLimitWindowMs = 60_000,
  trustProxy = false,
  globalShortWindowMs,
  globalShortMaxRequests,
  globalDailyWindowMs,
  globalDailyMaxRequests,
  globalNow,
  logger = { info() {}, warn() {}, error() {} },
}) {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(express.json({ limit: '20mb' }));
  app.post('/api/analyze-image', createAnalysisImageHandler({
    apiKey: TEST_API_KEY,
    model: 'test-model',
    fetchImpl,
    attemptTimeoutMs,
    totalTimeoutMs,
    retryDelayMs,
    logger,
    maxConcurrent,
    rateLimitMaxRequests,
    rateLimitWindowMs,
    globalShortWindowMs,
    globalShortMaxRequests,
    globalDailyWindowMs,
    globalDailyMaxRequests,
    globalNow,
  }));
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return { server, port, url: `http://127.0.0.1:${port}/api/analyze-image` };
}

async function startSanitizingProxy(targetPort) {
  const server = http.createServer((incoming, outgoing) => {
    const upstream = http.request({
      hostname: '127.0.0.1',
      port: targetPort,
      path: incoming.url,
      method: incoming.method,
      headers: {
        ...incoming.headers,
        host: `127.0.0.1:${targetPort}`,
        'x-forwarded-for': incoming.socket.remoteAddress ?? '',
      },
    }, (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    incoming.on('aborted', () => upstream.destroy());
    incoming.pipe(upstream);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}/api/analyze-image` };
}

async function closeServer(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

async function postValidImage(url, { headers = {}, signal } = {}) {
  return postImage(url, TEST_IMAGE, { headers, signal });
}

async function postImage(url, imageDataUrl, { headers = {}, signal } = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ imageDataUrl }),
    signal,
  });
}

function createMockRequest({ aborted = false, imageDataUrl = TEST_IMAGE } = {}) {
  const req = new EventEmitter();
  Object.assign(req, {
    body: { imageDataUrl },
    ip: '127.0.0.1',
    ips: [],
    aborted,
  });
  return req;
}

function createMockResponse({ destroyed = false } = {}) {
  const res = new EventEmitter();
  Object.assign(res, {
    destroyed,
    writableEnded: false,
    headers: {},
    statusCode: 200,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      this.writableEnded = true;
      return this;
    },
  });
  return res;
}

async function startServerWithRenderValue(t, renderValue) {
  const port = await getFreePort();
  const mockedProviderResponse = {
    candidates: [{
      content: {
        parts: [{
          text: JSON.stringify({
            status: 'identified',
            object: 'Botella',
            material: 'Plástico',
            recyclable: true,
          }),
        }],
      },
    }],
  };
  const fetchBootstrap = `globalThis.fetch = async () => Response.json(${JSON.stringify(mockedProviderResponse)});`;
  const child = spawn(process.execPath, [
    '--import',
    `data:text/javascript,${encodeURIComponent(fetchBootstrap)}`,
    'server.mjs',
  ], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      BIND_HOST: '127.0.0.1',
      GEMINI_API_KEY: TEST_API_KEY,
      GEMINI_MODEL: 'test-model',
      CORS_ORIGIN: '',
      RENDER: renderValue,
    },
    stdio: 'ignore',
  });
  t.after(() => child.kill());

  const baseUrl = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const health = await fetch(`${baseUrl}/api/health`);
      if (health.ok) return `${baseUrl}/api/analyze-image`;
    } catch {
      if (child.exitCode !== null) throw new Error(`Backend exited with code ${child.exitCode}`);
      await delay(100);
    }
  }
  assert.fail('Backend should start within five seconds.');
}

test('allows an analysis request and returns the simulated provider result', async (t) => {
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const response = await postValidImage(url);
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.status, 'identified');
  assert.equal(result.object, 'Botella');
  assert.equal(providerCalls, 1);
});

test('allows 12 calls in five minutes and expires the short quota exactly', async (t) => {
  let now = 0;
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    globalNow: () => now,
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  for (let call = 0; call < 12; call += 1) {
    const response = await postValidImage(url);
    assert.equal(response.status, 200);
    await response.body.cancel();
  }
  const limitedResponse = await postValidImage(url);
  assert.equal(limitedResponse.status, 429);
  assert.equal((await limitedResponse.json()).code, 'AI_QUOTA_EXCEEDED');
  assert.equal(limitedResponse.headers.get('retry-after'), '300');

  now = 5 * 60 * 1000;
  const expiredResponse = await postValidImage(url);
  assert.equal(expiredResponse.status, 200);
  assert.equal(providerCalls, 13);
});

test('allows 120 calls in 24 hours, reports the correct reset, and expires the daily quota', async (t) => {
  let now = 0;
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    rateLimitMaxRequests: 1000,
    globalNow: () => now,
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  for (let batch = 0; batch < 10; batch += 1) {
    for (let call = 0; call < 12; call += 1) {
      const response = await postValidImage(url);
      assert.equal(response.status, 200);
      await response.body.cancel();
    }
    if (batch < 9) now += 5 * 60 * 1000;
  }

  const limitedResponse = await postValidImage(url);
  assert.equal(limitedResponse.status, 429);
  assert.equal((await limitedResponse.json()).code, 'AI_QUOTA_EXCEEDED');
  assert.equal(limitedResponse.headers.get('retry-after'), '83700');

  now = 24 * 60 * 60 * 1000;
  const expiredResponse = await postValidImage(url);
  assert.equal(expiredResponse.status, 200);
  assert.equal(providerCalls, 121);
});

test('shares the global quota across different IP addresses', async (t) => {
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    trustProxy: 1,
    globalShortMaxRequests: 2,
    globalDailyMaxRequests: 2,
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const firstResponse = await postValidImage(url, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });
  const secondResponse = await postValidImage(url, {
    headers: { 'X-Forwarded-For': '203.0.113.20' },
  });
  const limitedResponse = await postValidImage(url, {
    headers: { 'X-Forwarded-For': '192.0.2.30' },
  });

  assert.equal(firstResponse.status, 200);
  assert.equal(secondResponse.status, 200);
  assert.equal(limitedResponse.status, 429);
  assert.equal((await limitedResponse.json()).code, 'AI_QUOTA_EXCEEDED');
  assert.equal(providerCalls, 2);
});

test('invalid images and per-IP rejections do not consume global quota', async (t) => {
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    trustProxy: 1,
    rateLimitMaxRequests: 1,
    globalShortMaxRequests: 2,
    globalDailyMaxRequests: 2,
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const invalidResponse = await postImage(url, 'data:image/gif;base64,AAAA');
  assert.equal(invalidResponse.status, 400);

  const firstResponse = await postValidImage(url, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });
  const perIpRejected = await postValidImage(url, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });
  const secondIpResponse = await postValidImage(url, {
    headers: { 'X-Forwarded-For': '203.0.113.20' },
  });
  const globallyRejected = await postValidImage(url, {
    headers: { 'X-Forwarded-For': '192.0.2.30' },
  });

  assert.equal(firstResponse.status, 200);
  assert.equal(perIpRejected.status, 429);
  assert.equal((await perIpRejected.json()).code, 'AI_RATE_LIMIT');
  assert.equal(secondIpResponse.status, 200);
  assert.equal(globallyRejected.status, 429);
  assert.equal((await globallyRejected.json()).code, 'AI_QUOTA_EXCEEDED');
  assert.equal(providerCalls, 2);
});

test('concurrency saturation does not consume a global quota unit', async (t) => {
  const providerStarted = deferred();
  const pendingProviderResponse = deferred();
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    maxConcurrent: 1,
    globalShortMaxRequests: 2,
    globalDailyMaxRequests: 2,
    fetchImpl: async () => {
      providerCalls += 1;
      if (providerCalls === 1) {
        providerStarted.resolve();
        return pendingProviderResponse.promise;
      }
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const firstRequest = postValidImage(url);
  await providerStarted.promise;
  const saturatedResponse = await postValidImage(url);
  pendingProviderResponse.resolve(providerSuccessResponse());
  const firstResponse = await firstRequest;
  const laterResponse = await postValidImage(url);
  const quotaRejected = await postValidImage(url);

  assert.equal(saturatedResponse.status, 503);
  assert.equal(firstResponse.status, 200);
  assert.equal(laterResponse.status, 200);
  assert.equal(quotaRejected.status, 429);
  assert.equal((await quotaRejected.json()).code, 'AI_QUOTA_EXCEEDED');
  assert.equal(providerCalls, 2);
});

test('disconnecting before the provider call does not consume quota or retain concurrency', async () => {
  let providerCalls = 0;
  const handler = createAnalysisImageHandler({
    apiKey: TEST_API_KEY,
    logger: { info() {}, warn() {}, error() {} },
    globalShortMaxRequests: 1,
    globalDailyMaxRequests: 1,
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });

  await handler(createMockRequest({ aborted: true }), createMockResponse());
  const response = createMockResponse();
  await handler(createMockRequest(), response);

  assert.equal(response.statusCode, 200);
  assert.equal(providerCalls, 1);
});

test('missing provider configuration does not inspect or consume global quota', async () => {
  let quotaClockReads = 0;
  let providerCalls = 0;
  const handler = createAnalysisImageHandler({
    apiKey: '',
    logger: { info() {}, warn() {}, error() {} },
    globalNow: () => {
      quotaClockReads += 1;
      return 0;
    },
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  const response = createMockResponse();

  await handler(createMockRequest(), response);

  assert.equal(response.statusCode, 503);
  assert.equal(response.body.code, 'AI_NOT_CONFIGURED');
  assert.equal(quotaClockReads, 0);
  assert.equal(providerCalls, 0);
});

test('rejects invalid global quota and concurrency configuration', () => {
  const invalidConfigurations = [
    { maxConcurrent: 0, expected: 'maxConcurrent' },
    { globalShortMaxRequests: 1.5, expected: 'globalShortMaxRequests' },
    { globalDailyMaxRequests: -1, expected: 'globalDailyMaxRequests' },
    { globalShortWindowMs: 0, expected: 'globalShortWindowMs' },
    { globalDailyWindowMs: Infinity, expected: 'globalDailyWindowMs' },
  ];

  for (const { expected, ...configuration } of invalidConfigurations) {
    assert.throws(
      () => createAnalysisImageHandler(configuration),
      (error) => error instanceof RangeError && error.message.includes(expected),
    );
  }
});

test('a synchronous provider exception is retried and consumes quota', async (t) => {
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    maxConcurrent: 1,
    globalShortMaxRequests: 2,
    globalDailyMaxRequests: 2,
    fetchImpl: () => {
      providerCalls += 1;
      if (providerCalls === 1) throw new TypeError('simulated synchronous provider failure');
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const recoveredResponse = await postValidImage(url);
  const laterResponse = await postValidImage(url);
  const quotaResponse = await postValidImage(url);

  assert.equal(recoveredResponse.status, 200);
  assert.equal(laterResponse.status, 429);
  assert.equal((await laterResponse.json()).code, 'AI_QUOTA_EXCEEDED');
  assert.equal(quotaResponse.status, 429);
  assert.equal((await quotaResponse.json()).code, 'AI_QUOTA_EXCEEDED');
  assert.equal(providerCalls, 2);
});

test('a throwing logger cannot release concurrency while the provider request is pending', async (t) => {
  const providerStarted = deferred();
  const pendingProviderResponse = deferred();
  let providerCalls = 0;
  const logger = {
    info(message) {
      if (JSON.parse(message).event === 'analysis_fetch_started') {
        throw new Error('simulated logger failure');
      }
    },
    warn() {},
    error() {},
  };
  const { server, url } = await startAnalysisTestServer({
    logger,
    maxConcurrent: 1,
    globalShortMaxRequests: 2,
    globalDailyMaxRequests: 2,
    fetchImpl: async () => {
      providerCalls += 1;
      if (providerCalls === 1) {
        providerStarted.resolve();
        return pendingProviderResponse.promise;
      }
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const firstRequest = postValidImage(url);
  await providerStarted.promise;
  const saturatedResponse = await postValidImage(url);
  pendingProviderResponse.resolve(providerSuccessResponse());
  const firstResponse = await firstRequest;
  const laterResponse = await postValidImage(url);

  assert.equal(saturatedResponse.status, 503);
  assert.equal((await saturatedResponse.json()).code, 'AI_BUSY');
  assert.equal(firstResponse.status, 200);
  assert.equal(laterResponse.status, 200);
  assert.equal(providerCalls, 2);
});

for (const providerFailure of [
  {
    name: 'provider HTTP error',
    fetchImpl: async () => new Response('', { status: 500 }),
  },
  {
    name: 'connection error',
    fetchImpl: async () => { throw new TypeError('simulated connection failure'); },
  },
  {
    name: 'timeout',
    attemptTimeoutMs: 20,
    fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  },
]) {
  test(`${providerFailure.name} consumes global quota`, async (t) => {
    let providerCalls = 0;
    const { server, url } = await startAnalysisTestServer({
      attemptTimeoutMs: providerFailure.attemptTimeoutMs ?? 100,
      maxConcurrent: 1,
      globalShortMaxRequests: 2,
      globalDailyMaxRequests: 2,
      fetchImpl: async (...args) => {
        providerCalls += 1;
        if (providerCalls === 1) return providerFailure.fetchImpl(...args);
        return providerSuccessResponse();
      },
    });
    t.after(() => closeServer(server));

    const recoveredResponse = await postValidImage(url);
    const laterResponse = await postValidImage(url);
    const quotaResponse = await postValidImage(url);

    assert.equal(recoveredResponse.status, 200);
    assert.equal(laterResponse.status, 429);
    assert.equal((await laterResponse.json()).code, 'AI_QUOTA_EXCEEDED');
    assert.equal(quotaResponse.status, 429);
    assert.equal((await quotaResponse.json()).code, 'AI_QUOTA_EXCEEDED');
    assert.equal(providerCalls, 2);
  });
}

test('simultaneous requests cannot exceed the global quota', async (t) => {
  const providerStarted = deferred();
  const releaseProviderResponses = deferred();
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    maxConcurrent: 4,
    globalShortMaxRequests: 3,
    globalDailyMaxRequests: 3,
    fetchImpl: async () => {
      providerCalls += 1;
      if (providerCalls === 3) providerStarted.resolve();
      await releaseProviderResponses.promise;
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const requests = Array.from({ length: 8 }, () => postValidImage(url));
  await providerStarted.promise;
  releaseProviderResponses.resolve();
  const responses = await Promise.all(requests);
  const statuses = responses.map((response) => response.status).sort();

  assert.deepEqual(statuses, [200, 200, 200, 429, 429, 429, 429, 429]);
  assert.equal(providerCalls, 3);
});

test('uses proxy trust only for the exact Render environment value', async (t) => {
  const localUrl = await startServerWithRenderValue(t, '');
  const falseStringUrl = await startServerWithRenderValue(t, 'false');
  const renderUrl = await startServerWithRenderValue(t, 'true');

  const localResponse = await postValidImage(localUrl);
  const falseStringResponse = await postValidImage(falseStringUrl);
  const renderResponse = await postValidImage(renderUrl, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });

  assert.equal(localResponse.status, 200);
  assert.equal(falseStringResponse.status, 200);
  assert.equal(renderResponse.status, 200);
});

test('rate limits requests from the same IP and provides Retry-After', async (t) => {
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    rateLimitMaxRequests: 1,
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const firstResponse = await postValidImage(url);
  const limitedResponse = await postValidImage(url);
  const limitedResult = await limitedResponse.json();

  assert.equal(firstResponse.status, 200);
  assert.equal(limitedResponse.status, 429);
  assert.equal(limitedResult.code, 'AI_RATE_LIMIT');
  assert.ok(Number(limitedResponse.headers.get('retry-after')) > 0);
  assert.equal(providerCalls, 1);
});

test('rejects requests over the concurrency limit before calling the provider', async (t) => {
  const providerStarted = deferred();
  const pendingProviderResponse = deferred();
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    maxConcurrent: 1,
    fetchImpl: async () => {
      providerCalls += 1;
      providerStarted.resolve();
      return pendingProviderResponse.promise;
    },
  });
  t.after(() => closeServer(server));

  const firstRequest = postValidImage(url);
  await providerStarted.promise;
  const saturatedResponse = await postValidImage(url);
  const saturatedResult = await saturatedResponse.json();
  pendingProviderResponse.resolve(providerSuccessResponse());
  const firstResponse = await firstRequest;

  assert.equal(saturatedResponse.status, 503);
  assert.equal(saturatedResult.code, 'AI_BUSY');
  assert.ok(Number(saturatedResponse.headers.get('retry-after')) > 0);
  assert.equal(firstResponse.status, 200);
  assert.equal(providerCalls, 1);
});

test('recovers from a provider connection error and releases concurrency', async (t) => {
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    fetchImpl: async () => {
      providerCalls += 1;
      if (providerCalls === 1) throw new TypeError('simulated provider connection failure');
      return providerSuccessResponse();
    },
  });
  t.after(() => closeServer(server));

  const recoveredResponse = await postValidImage(url);
  const laterResponse = await postValidImage(url);

  assert.equal(recoveredResponse.status, 200);
  assert.equal(laterResponse.status, 200);
  assert.equal(providerCalls, 3);
});

test('exhausts per-attempt timeouts and releases concurrency for a later request', async (t) => {
  let providerCalls = 0;
  const { server, url } = await startAnalysisTestServer({
    attemptTimeoutMs: 20,
    totalTimeoutMs: 1000,
    retryDelayMs: 1,
    fetchImpl: async (_url, { signal }) => {
      providerCalls += 1;
      if (providerCalls > 2) return providerSuccessResponse();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  });
  t.after(() => closeServer(server));

  const timedOutResponse = await postValidImage(url);
  const timedOutResult = await timedOutResponse.json();
  const laterResponse = await postValidImage(url);

  assert.equal(timedOutResponse.status, 504);
  assert.equal(timedOutResult.code, 'AI_TIMEOUT');
  assert.equal(laterResponse.status, 200);
  assert.equal(providerCalls, 3);
});

test('releases concurrency after client cancellation so a later request can proceed', async (t) => {
  const providerStarted = deferred();
  const providerAborted = deferred();
  const entries = [];
  let providerCalls = 0;
  const logger = {
    info: (message) => entries.push(JSON.parse(message)),
    warn: (message) => entries.push(JSON.parse(message)),
    error: (message) => entries.push(JSON.parse(message)),
  };
  const { server, url } = await startAnalysisTestServer({
    logger,
    fetchImpl: async (_url, { signal }) => {
      providerCalls += 1;
      if (providerCalls > 1) return providerSuccessResponse();
      providerStarted.resolve();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          providerAborted.resolve();
          reject(signal.reason);
        }, { once: true });
      });
    },
  });
  t.after(() => closeServer(server));

  const controller = new AbortController();
  const cancelledRequest = postValidImage(url, { signal: controller.signal });
  await providerStarted.promise;
  controller.abort();
  await assert.rejects(cancelledRequest);
  await providerAborted.promise;
  await waitFor(() => entries.some((entry) => entry.event === 'analysis_finished' && entry.outcome === 'CLIENT_CANCELLED'));
  const laterResponse = await postValidImage(url);

  assert.equal(laterResponse.status, 200);
  assert.equal(providerCalls, 2);
});

test('client-supplied forwarding headers cannot bypass the per-IP limit', async (t) => {
  let providerCalls = 0;
  const { server, port } = await startAnalysisTestServer({
    trustProxy: 1,
    rateLimitMaxRequests: 1,
    fetchImpl: async () => {
      providerCalls += 1;
      return providerSuccessResponse();
    },
  });
  const proxy = await startSanitizingProxy(port);
  t.after(async () => {
    await closeServer(proxy.server);
    await closeServer(server);
  });

  const firstResponse = await postValidImage(proxy.url, {
    headers: { 'X-Forwarded-For': '198.51.100.10' },
  });
  const limitedResponse = await postValidImage(proxy.url, {
    headers: { 'X-Forwarded-For': '203.0.113.20' },
  });
  const limitedResult = await limitedResponse.json();

  assert.equal(firstResponse.status, 200);
  assert.equal(limitedResponse.status, 429);
  assert.equal(limitedResult.code, 'AI_RATE_LIMIT');
  assert.equal(providerCalls, 1);
});

test('analysis endpoint validates inputs and reports missing Gemini configuration', async (t) => {
  const port = await getFreePort();
  const allowedOrigin = 'https://ecocircular.vercel.app';
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      CORS_ORIGIN: allowedOrigin,
    },
    stdio: 'ignore',
  });
  t.after(() => child.kill());

  const baseUrl = `http://127.0.0.1:${port}`;
  let health;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      health = await fetch(`${baseUrl}/api/health`, { headers: { Origin: allowedOrigin } });
      break;
    } catch {
      if (child.exitCode !== null) throw new Error(`Backend exited with code ${child.exitCode}`);
      await delay(100);
    }
  }
  assert.ok(health, 'backend should start within five seconds');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('access-control-allow-origin'), allowedOrigin);
  assert.deepEqual(await health.json(), { ok: true, geminiConfigured: false, model: 'gemini-3.5-flash-lite' });

  const preflight = await fetch(`${baseUrl}/api/requests`, {
    method: 'OPTIONS',
    headers: {
      Origin: allowedOrigin,
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'authorization, content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-methods') || '', /PUT/);

  const emptyRequest = await fetch(`${baseUrl}/api/analyze-image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(emptyRequest.status, 400);
  assert.equal((await emptyRequest.json()).code, 'INVALID_IMAGE');

  const unsupportedImage = await fetch(`${baseUrl}/api/analyze-image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageDataUrl: 'data:image/gif;base64,AAAA' }),
  });
  assert.equal(unsupportedImage.status, 400);
  assert.equal((await unsupportedImage.json()).code, 'INVALID_IMAGE');

  const validImageShape = await fetch(`${baseUrl}/api/analyze-image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageDataUrl: 'data:image/jpeg;base64,AAAA' }),
  });
  assert.equal(validImageShape.status, 503);
  assert.equal((await validImageShape.json()).code, 'AI_NOT_CONFIGURED');
});
