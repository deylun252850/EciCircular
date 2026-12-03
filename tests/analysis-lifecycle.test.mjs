import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import test from 'node:test';
import { createAnalysisImageHandler } from '../server.mjs';
import { createAnalysisGate } from '../src/services/analysisGate.mjs';

const API_KEY = 'test-key-not-for-logging';
const IMAGE = 'data:image/jpeg;base64,AAAA';
const SUCCESS = {
  candidates: [{
    content: {
      parts: [{
        text: JSON.stringify({
          status: 'identified',
          object: 'Botella',
          material: 'Plástico',
          recyclable: true,
          explanation: 'Forma y textura visibles.',
          recommendations: [],
          reuseIdeas: [],
          warnings: [],
        }),
      }],
    },
  }],
};

function createLogger() {
  const entries = [];
  const record = (level) => (message) => entries.push({ level, ...JSON.parse(message) });
  return {
    entries,
    logger: {
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
    },
  };
}

async function startTestServer({
  fetchImpl,
  attemptTimeoutMs = 100,
  totalTimeoutMs,
  retryDelayMs,
  logger = createLogger().logger,
}) {
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.post('/api/analyze-image', createAnalysisImageHandler({
    apiKey: API_KEY,
    model: 'test-model',
    fetchImpl,
    attemptTimeoutMs,
    totalTimeoutMs,
    retryDelayMs,
    logger,
  }));
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    server,
    url: `http://127.0.0.1:${port}/api/analyze-image`,
  };
}

async function closeServer(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

async function postImage(url, signal) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageDataUrl: IMAGE }),
    signal,
  });
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('Timed out waiting for the expected test event.');
}

test('returns a fast successful analysis and logs request/attempt durations without secrets', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    fetchImpl: async (_url, options) => {
      calls += 1;
      assert.equal(options.method, 'POST');
      assert.equal(options.signal.aborted, false);
      return Response.json(SUCCESS);
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.object, 'Botella');
  assert.equal(calls, 1);
  const requestId = entries.find((entry) => entry.event === 'analysis_request_started').request_id;
  assert.ok(entries.some((entry) => entry.event === 'analysis_fetch_started' && entry.request_id === requestId));
  assert.equal(entries.find((entry) => entry.event === 'analysis_headers_received').provider_http_status, 200);
  assert.ok(entries.some((entry) => entry.event === 'analysis_body_read_started' && entry.request_id === requestId));
  assert.ok(entries.some((entry) => entry.event === 'analysis_body_read_finished' && entry.request_id === requestId));
  assert.equal(entries.filter((entry) => entry.event === 'analysis_attempt_started').length, 1);
  assert.ok(entries.find((entry) => entry.event === 'analysis_attempt_finished').duration_ms >= 0);
  assert.ok(entries.find((entry) => entry.event === 'analysis_finished').total_duration_ms >= 0);
  const serializedLog = JSON.stringify(entries);
  assert.ok(entries.every((entry) => typeof entry.request_id === 'string'));
  assert.equal(serializedLog.includes(API_KEY), false);
  assert.equal(serializedLog.includes(IMAGE), false);
});

test('sends the current analysis and reuse JSON contract with the original image format', async (t) => {
  let providerBody;
  let providerOptions;
  const { server, url } = await startTestServer({
    fetchImpl: async (providerUrl, options) => {
      assert.equal(new URL(providerUrl).pathname, '/v1beta/models/test-model:generateContent');
      providerBody = JSON.parse(options.body);
      providerOptions = options;
      return Response.json(SUCCESS);
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();
  const parts = providerBody.contents[0].parts;
  const prompt = parts[0].text;
  const image = parts[1].inline_data;
  const requiredKeys = [
    'status', 'items', 'object', 'material', 'specific', 'resinCode',
    'visibleCondition', 'confidence', 'recyclable', 'explanation',
    'recommendations', 'reuseIdeas', 'warnings', 'reuseConditions',
    'visibleConditions', 'observations', 'unverifiableConditions',
    'reuseAssessment', 'limitations', 'reuseRecommendations', 'title',
    'description', 'suitabilityReason', 'materials', 'difficulty', 'steps',
    'safetyNotes',
  ];

  assert.equal(response.status, 200);
  assert.equal(providerOptions.method, 'POST');
  assert.equal(providerOptions.headers['Content-Type'], 'application/json');
  assert.ok(requiredKeys.every((key) => prompt.includes(`"${key}"`)));
  assert.deepEqual(image, { mime_type: 'image/jpeg', data: 'AAAA' });
  assert.equal(providerBody.generationConfig.responseMimeType, 'application/json');
  assert.equal(result.status, 'identified');
  assert.equal(typeof result.recyclable, 'boolean');
  assert.ok(Array.isArray(result.items));
  assert.ok(Array.isArray(result.recommendations));
  assert.ok(Array.isArray(result.reuseIdeas));
  assert.ok(Array.isArray(result.reuseRecommendations));
});

test('retries once after a per-attempt timeout when total budget remains', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    attemptTimeoutMs: 40,
    totalTimeoutMs: 1000,
    retryDelayMs: 1,
    fetchImpl: (_url, { signal }) => {
      calls += 1;
      if (calls === 2) return Promise.resolve(Response.json(SUCCESS));
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.object, 'Botella');
  assert.equal(calls, 2);
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').attempt_count, 2);
  const timeout = entries.find((entry) => entry.event === 'analysis_timeout');
  const attemptFinished = entries.find((entry) => entry.event === 'analysis_attempt_finished');
  const completedHeaders = entries
    .filter((entry) => entry.event === 'analysis_headers_received')
    .map((entry) => entry.attempt);
  assert.equal(timeout.phase, 'waiting_for_headers');
  assert.equal(timeout.timeout_type, 'attempt');
  assert.equal(timeout.provider_http_status, null);
  assert.equal(attemptFinished.timeout_phase, 'waiting_for_headers');
  assert.deepEqual(completedHeaders, [2]);
});

test('retries a transient connection failure once before receiving headers', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    attemptTimeoutMs: 1000,
    retryDelayMs: 1,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new TypeError('simulated transient connection failure');
      return Response.json(SUCCESS);
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.object, 'Botella');
  assert.equal(calls, 2);
  assert.equal(entries.find((entry) => entry.event === 'analysis_retry_scheduled').failure, 'network_error');
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').attempt_count, 2);
});

test('retries one provider 503 and succeeds on the second attempt', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    attemptTimeoutMs: 1000,
    retryDelayMs: 1,
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? new Response('temporary provider failure', { status: 503 })
        : Response.json(SUCCESS);
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.object, 'Botella');
  assert.equal(calls, 2);
  assert.deepEqual(entries.filter((entry) => entry.event === 'analysis_attempt_started').map((entry) => entry.attempt), [1, 2]);
  assert.equal(entries.find((entry) => entry.event === 'analysis_retry_scheduled').provider_http_status, 503);
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').attempt_count, 2);
});

test('does not make a third attempt after two provider 503 responses', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    retryDelayMs: 1,
    fetchImpl: async () => {
      calls += 1;
      return new Response('temporary provider failure', { status: 503 });
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 502);
  assert.equal(result.code, 'AI_SERVICE_ERROR');
  assert.equal(calls, 2);
  assert.equal(entries.filter((entry) => entry.event === 'analysis_attempt_started').length, 2);
});

for (const providerStatus of [429, 500]) {
  test(`retries one provider HTTP ${providerStatus} with the bounded backoff`, async (t) => {
    let calls = 0;
    const { entries, logger } = createLogger();
    const { server, url } = await startTestServer({
      logger,
      retryDelayMs: 25,
      fetchImpl: async () => {
        calls += 1;
        return calls === 1
          ? new Response('temporary provider failure', { status: providerStatus })
          : Response.json(SUCCESS);
      },
    });
    t.after(() => closeServer(server));

    const response = await postImage(url);
    const result = await response.json();
    const retry = entries.find((entry) => entry.event === 'analysis_retry_scheduled');

    assert.equal(response.status, 200);
    assert.equal(result.object, 'Botella');
    assert.equal(calls, 2);
    assert.equal(retry.provider_http_status, providerStatus);
    assert.equal(retry.retry_delay_ms, 25);
    assert.equal(entries.find((entry) => entry.event === 'analysis_finished').attempt_count, 2);
  });
}

test('enforces the total timeout across retry delay and the second provider attempt', async (t) => {
  let calls = 0;
  const secondAttemptStarted = deferred();
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    attemptTimeoutMs: 2000,
    totalTimeoutMs: 1000,
    retryDelayMs: 1,
    fetchImpl: async (_url, { signal }) => {
      calls += 1;
      if (calls === 1) return new Response('', { status: 503 });
      secondAttemptStarted.resolve();
      return new Promise((_resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  });
  t.after(() => closeServer(server));

  const responsePromise = postImage(url);
  await secondAttemptStarted.promise;
  const response = await responsePromise;
  const result = await response.json();

  assert.equal(response.status, 504);
  assert.equal(result.code, 'AI_TIMEOUT');
  assert.equal(calls, 2);
  assert.equal(entries.find((entry) => entry.event === 'analysis_timeout').phase, 'waiting_for_headers');
  assert.equal(entries.find((entry) => entry.event === 'analysis_timeout').timeout_type, 'total');
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').attempt_count, 2);
});

test('does not start a retry after the total deadline expires during the wait', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    attemptTimeoutMs: 2000,
    totalTimeoutMs: 1000,
    retryDelayMs: 10000,
    fetchImpl: async () => {
      calls += 1;
      return new Response('', { status: 503 });
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 504);
  assert.equal(result.code, 'AI_TIMEOUT');
  assert.equal(calls, 1);
  assert.equal(entries.find((entry) => entry.event === 'analysis_timeout').timeout_type, 'total');
  assert.equal(entries.some((entry) => entry.event === 'analysis_attempt_started' && entry.attempt === 2), false);
});

test('cancels the retry wait when the frontend disconnects', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    attemptTimeoutMs: 5000,
    retryDelayMs: 10000,
    fetchImpl: async () => {
      calls += 1;
      return new Response('', { status: 503 });
    },
  });
  t.after(() => closeServer(server));

  const clientController = new AbortController();
  const request = postImage(url, clientController.signal);
  await waitFor(() => entries.some((entry) => entry.event === 'analysis_retry_scheduled'));
  clientController.abort();
  await assert.rejects(request);
  await waitFor(() => entries.some((entry) => entry.event === 'analysis_finished'));

  assert.equal(calls, 1);
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').outcome, 'CLIENT_CANCELLED');
  assert.equal(entries.some((entry) => entry.event === 'analysis_attempt_started' && entry.attempt === 2), false);
});

for (const [providerStatus, expectedStatus, expectedCode] of [
  [400, 502, 'AI_SERVICE_ERROR'],
  [401, 502, 'AI_AUTH_ERROR'],
  [403, 502, 'AI_AUTH_ERROR'],
  [404, 502, 'AI_MODEL_ERROR'],
  [502, 502, 'AI_SERVICE_ERROR'],
  [504, 502, 'AI_SERVICE_ERROR'],
]) {
  test(`does not retry provider HTTP ${providerStatus}`, async (t) => {
    let calls = 0;
    const { entries, logger } = createLogger();
    const { server, url } = await startTestServer({
      logger,
      retryDelayMs: 1,
      fetchImpl: async () => {
        calls += 1;
        return new Response('provider detail with private diagnostic text', { status: providerStatus });
      },
    });
    t.after(() => closeServer(server));

    const response = await postImage(url);
    const result = await response.json();

    assert.equal(response.status, expectedStatus);
    assert.equal(result.code, expectedCode);
    assert.equal(calls, 1);
    assert.equal(entries.find((entry) => entry.event === 'analysis_attempt_finished').provider_http_status, providerStatus);
    assert.equal(entries.find((entry) => entry.event === 'analysis_headers_received').provider_http_status, providerStatus);
    assert.equal(JSON.stringify(entries).includes('private diagnostic text'), false);
  });
}

test('logs only sanitized Gemini error fields while keeping the public response generic', async (t) => {
  const providerBodies = [];
  const providerMessage = `Provider rejected ${API_KEY}; Bearer private-token. ${'x'.repeat(320)}`;
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    retryDelayMs: 1,
    fetchImpl: async () => {
      calls += 1;
      const response = Response.json({
        error: {
          code: 503,
          status: 'UNAVAILABLE',
          message: providerMessage,
          details: [
            { reason: 'SERVICE_UNAVAILABLE', metadata: 'private-provider-metadata' },
            { reason: `api_key=${API_KEY}` },
          ],
          private: 'must-not-be-logged',
        },
      }, { status: 503 });
      let jsonCalls = 0;
      const parseJson = response.json.bind(response);
      response.json = () => {
        jsonCalls += 1;
        assert.equal(jsonCalls, 1);
        return parseJson();
      };
      providerBodies.push(response);
      return response;
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();
  const diagnostics = entries.filter((entry) => entry.event === 'gemini_provider_error');
  const serializedLogs = JSON.stringify(entries);

  assert.equal(response.status, 502);
  assert.deepEqual(result, {
    code: 'AI_SERVICE_ERROR',
    message: 'Gemini no pudo procesar la fotografía. Intenta nuevamente más tarde.',
  });
  assert.equal(calls, 2);
  assert.equal(providerBodies.length, 2);
  assert.equal(diagnostics.length, 2);
  assert.deepEqual({
    httpStatus: diagnostics[0].provider_http_status,
    status: diagnostics[0].provider_error_status,
    code: diagnostics[0].provider_error_code,
    reason: diagnostics[0].provider_error_details_reasons[0],
  }, {
    httpStatus: 503,
    status: 'UNAVAILABLE',
    code: 503,
    reason: 'SERVICE_UNAVAILABLE',
  });
  assert.equal(diagnostics[0].provider_error_message.length, 300);
  assert.equal(serializedLogs.includes(API_KEY), false);
  assert.equal(serializedLogs.includes('private-token'), false);
  assert.equal(serializedLogs.includes('private-provider-metadata'), false);
  assert.equal(serializedLogs.includes('must-not-be-logged'), false);
});

test('exhausts the single retry for connection failures', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    fetchImpl: async () => {
      calls += 1;
      throw new TypeError('simulated connection failure');
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 502);
  assert.equal(result.code, 'AI_CONNECTION_ERROR');
  assert.equal(calls, 2);
  assert.equal(entries.filter((entry) => entry.event === 'analysis_attempt_started').length, 2);
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').attempt_count, 2);
  const attemptFinished = entries.find((entry) => entry.event === 'analysis_attempt_finished');
  assert.equal(attemptFinished.result, 'network_error');
  assert.equal(attemptFinished.phase, 'waiting_for_headers');
  assert.equal(attemptFinished.provider_http_status, null);
});

test('classifies malformed provider JSON separately from connection failures', async (t) => {
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    fetchImpl: async () => new Response('not json', { status: 200 }),
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 502);
  assert.equal(result.code, 'AI_INVALID_RESPONSE');
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').outcome, 'AI_INVALID_RESPONSE');
});

test('aborts provider work when the frontend cancels and never retries', async (t) => {
  const started = deferred();
  const upstreamAborted = deferred();
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    fetchImpl: (_url, { signal }) => {
      calls += 1;
      started.resolve();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          upstreamAborted.resolve();
          reject(signal.reason);
        }, { once: true });
      });
    },
  });
  t.after(() => closeServer(server));

  const clientController = new AbortController();
  const request = postImage(url, clientController.signal);
  await started.promise;
  clientController.abort();
  await assert.rejects(request);
  await upstreamAborted.promise;
  await waitFor(() => entries.some((entry) => entry.event === 'analysis_finished'));

  assert.equal(calls, 1);
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').outcome, 'CLIENT_CANCELLED');
  const disconnected = entries.find((entry) => entry.event === 'analysis_client_disconnected');
  assert.equal(disconnected.phase, 'waiting_for_headers');
  assert.equal(disconnected.provider_http_status, null);
});

test('aborts provider processing when the client disconnects mid-request', async (t) => {
  const started = deferred();
  const upstreamAborted = deferred();
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    fetchImpl: (_url, { signal }) => {
      calls += 1;
      started.resolve();
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          upstreamAborted.resolve();
          reject(signal.reason);
        }, { once: true });
      });
    },
  });
  t.after(() => closeServer(server));

  const request = http.request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  request.on('error', () => {});
  request.end(JSON.stringify({ imageDataUrl: IMAGE }));
  await started.promise;
  request.destroy();
  await upstreamAborted.promise;
  await waitFor(() => entries.some((entry) => entry.event === 'analysis_finished'));

  assert.equal(calls, 1);
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').outcome, 'CLIENT_CANCELLED');
  assert.ok(entries.some((entry) => entry.event === 'analysis_client_disconnected'));
});

test('keeps the timeout active while reading the provider response body', async (t) => {
  let calls = 0;
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    attemptTimeoutMs: 40,
    totalTimeoutMs: 1000,
    retryDelayMs: 1,
    fetchImpl: async (_url, { signal }) => {
      calls += 1;
      const body = new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      });
      return new Response(body, { status: 200 });
    },
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 504);
  assert.equal(result.code, 'AI_TIMEOUT');
  assert.equal(calls, 2);
  assert.equal(entries.find((entry) => entry.event === 'analysis_finished').outcome, 'AI_TIMEOUT');
  const timeout = entries.find((entry) => entry.event === 'analysis_timeout');
  const attemptFinished = entries.find((entry) => entry.event === 'analysis_attempt_finished');
  assert.equal(timeout.phase, 'reading_body');
  assert.equal(timeout.timeout_type, 'attempt');
  assert.equal(timeout.provider_http_status, 200);
  assert.equal(attemptFinished.timeout_phase, 'reading_body');
  assert.equal(entries.some((entry) => entry.event === 'analysis_body_read_finished'), false);
});

test('classifies a body-read network failure after receiving provider headers', async (t) => {
  const { entries, logger } = createLogger();
  const { server, url } = await startTestServer({
    logger,
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.error(new TypeError('simulated body connection failure'));
      },
    }), { status: 200 }),
  });
  t.after(() => closeServer(server));

  const response = await postImage(url);
  const result = await response.json();

  assert.equal(response.status, 502);
  assert.equal(result.code, 'AI_CONNECTION_ERROR');
  assert.equal(entries.find((entry) => entry.event === 'analysis_headers_received').provider_http_status, 200);
  const attemptFinished = entries.find((entry) => entry.event === 'analysis_attempt_finished');
  assert.equal(attemptFinished.result, 'network_error');
  assert.equal(attemptFinished.phase, 'reading_body');
  assert.equal(attemptFinished.provider_http_status, 200);
});

test('rejects duplicate frontend activation until the active analysis releases its gate', () => {
  const gate = createAnalysisGate();

  assert.equal(gate.tryAcquire(), true);
  assert.equal(gate.tryAcquire(), false);
  gate.release();
  assert.equal(gate.tryAcquire(), true);
  gate.release();
});
