import express from 'express';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { agencies, getAgencyRequirement, inferMaterialId } from './src/data/agencies.mjs';
import { sanitizeReusePayload } from './src/services/reuseContract.mjs';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3001);
const IS_RENDER = process.env.RENDER === 'true';
const BIND_HOST = (process.env.BIND_HOST || (
  IS_RENDER || process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
)).trim();
const REQUESTS_FILE_PATH = process.env.REQUESTS_FILE_PATH
  ? path.resolve(process.env.REQUESTS_FILE_PATH)
  : path.join(process.cwd(), 'data', 'requests.json');
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const RECEIPT_TOKEN_TTL_MS = 30 * 60 * 1000;
const IS_PRODUCTION = IS_RENDER || process.env.NODE_ENV === 'production';
const RECEIPT_TOKEN_SECRET = process.env.RECEIPT_TOKEN_SECRET
  ? process.env.RECEIPT_TOKEN_SECRET
  : (IS_PRODUCTION ? null : randomBytes(32).toString('hex'));
const ANALYSIS_MAX_CONCURRENT = 4;
const ANALYSIS_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const ANALYSIS_RATE_LIMIT_MAX_REQUESTS = 60;
const ANALYSIS_RATE_LIMIT_MAX_CLIENTS = 10000;
const ANALYSIS_GLOBAL_SHORT_WINDOW_MS = 5 * 60 * 1000;
const ANALYSIS_GLOBAL_SHORT_MAX_REQUESTS = 12;
const ANALYSIS_GLOBAL_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const ANALYSIS_GLOBAL_DAILY_MAX_REQUESTS = 120;
const ANALYSIS_ATTEMPT_TIMEOUT_MS = 20_000;
const ANALYSIS_TOTAL_TIMEOUT_MS = 25_000;
const ANALYSIS_MAX_ATTEMPTS = 2;
const ANALYSIS_RETRY_DELAY_MS = 250;
const ANALYSIS_BUSY_RETRY_AFTER_SECONDS = 5;
let requestMutationQueue = Promise.resolve();
const allowedOrigins = new Set(
  (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

app.set('trust proxy', IS_RENDER ? 1 : false);

app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (!origin) return next();
  if (allowedOrigins.size === 0) {
    return res.status(403).json({ message: 'No hay orígenes CORS configurados.' });
  }
  if (!allowedOrigins.has(origin)) return res.status(403).json({ message: 'Origen CORS no permitido.' });

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});
app.use(express.json({ limit: '20mb' }));

function requireAdminForSensitiveOperations(req, res, next) {
  const isRequestHistoryRead = req.method === 'GET' && req.path === '/api/requests';
  const isRequestMutation =
    (['PUT', 'DELETE'].includes(req.method) && req.path === '/api/requests') ||
    (req.method === 'DELETE' && /^\/api\/requests\/[^/]+$/.test(req.path));
  if (!isRequestHistoryRead && !isRequestMutation) return next();

  const configuredToken = (process.env.ADMIN_TOKEN || '').trim();
  const isProduction = Boolean(process.env.RENDER) || process.env.NODE_ENV === 'production';
  if (!configuredToken) {
    const isPublicBind = BIND_HOST !== '127.0.0.1' && BIND_HOST !== '::1' && BIND_HOST !== 'localhost';
    if (isProduction || isPublicBind) {
      return res.status(503).json({ message: 'La operación sensible no está configurada.' });
    }
    return next();
  }

  const authorization = req.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match) return res.status(401).json({ message: 'Se requiere autorización administrativa.' });

  const supplied = Buffer.from(match[1]);
  const expected = Buffer.from(configuredToken);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ message: 'Credenciales administrativas inválidas.' });
  }
  return next();
}

app.use(requireAdminForSensitiveOperations);

async function readRequests() {
  let content;
  try {
    content = await fs.readFile(REQUESTS_FILE_PATH, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }

  const parsed = JSON.parse(content);
  if (!Array.isArray(parsed) || !parsed.every(isRecyclingRequest)) {
    throw new Error('Stored request data is invalid.');
  }
  return parsed;
}

export async function writeRequests(requests, filePath = REQUESTS_FILE_PATH, fileSystem = fs) {
  const directory = path.dirname(filePath);
  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  await fileSystem.mkdir(directory, { recursive: true });

  let handle;
  try {
    handle = await fileSystem.open(temporaryPath, 'wx');
    await handle.writeFile(JSON.stringify(requests, null, 2), 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fileSystem.rename(temporaryPath, filePath);
  } catch (error) {
    const cleanupErrors = [];
    if (handle) {
      try {
        await handle.close();
      } catch (closeError) {
        cleanupErrors.push(closeError);
      }
    }
    try {
      await fileSystem.unlink(temporaryPath);
    } catch (cleanupError) {
      if (cleanupError?.code !== 'ENOENT') cleanupErrors.push(cleanupError);
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError([error, ...cleanupErrors], 'Request storage write failed and cleanup was incomplete.');
    }
    throw error;
  }
}

function isRecyclingRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const requiredStrings = ['id', 'date', 'material', 'quantityKg', 'agency', 'photoUrl', 'notes'];
  if (!requiredStrings.every((key) => typeof value[key] === 'string')) return false;
  const quantity = Number(value.quantityKg);
  const legacyValid = value.id.length > 0 && value.id.length <= 120 &&
    value.date.length > 0 && value.date.length <= 64 &&
    value.material.trim().length > 0 && value.material.length <= 120 &&
    Number.isFinite(quantity) && quantity >= 0.5 && quantity <= 100000 &&
    value.agency.trim().length > 0 && value.agency.length <= 300 &&
    (value.status === 'Pendiente' || value.status === 'Recibida' || value.status === 'Atendida') &&
    value.photoUrl.length <= 16 * 1024 * 1024 &&
    value.notes.length <= 500;
  if (!legacyValid) return false;
  if (!Object.hasOwn(value, 'fullName') && !Object.hasOwn(value, 'phone') && !Object.hasOwn(value, 'materialId') &&
      !Object.hasOwn(value, 'agencyId')) return true;
  return isSmartRecyclingRequest(value);
}

function isValidFullName(value) {
  return typeof value === 'string' && value.trim().length >= 3 && value.trim().length <= 120;
}

function isValidBoliviaPhone(value) {
  if (typeof value !== 'string') return false;
  const normalized = value.replace(/[\s()-]/g, '');
  return /^(?:\+591[\s-]?)?(?:[2-7]\d{7}|[67]\d{7})$/.test(normalized);
}

function isSmartRecyclingRequest(value) {
  if (!isValidFullName(value.fullName) || !isValidBoliviaPhone(value.phone)) return false;
  if (typeof value.materialId !== 'string' || typeof value.agencyId !== 'string') return false;
  if (!['Pendiente', 'Recibida', 'Atendida'].includes(value.status)) return false;
  if (!['scanner', 'manual'].includes(value.classificationOrigin)) return false;
  const inferredMaterialId = inferMaterialId(value.material);
  return inferredMaterialId === null
    ? false
    : inferredMaterialId === value.materialId;
}

function publicRequestConfirmation(request) {
  return {
    id: request.id,
    status: request.status,
    date: request.date,
  };
}

function deriveReceiptToken(operationId, requestId, expiresAt) {
  if (!RECEIPT_TOKEN_SECRET) return null;
  return createHmac('sha256', RECEIPT_TOKEN_SECRET)
    .update(`${operationId}:${requestId}:${expiresAt}`)
    .digest('hex');
}

function hashReceiptToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function ensureReceiptGrant(request, nowMs = Date.now()) {
  if (!RECEIPT_TOKEN_SECRET || !request.operationId || !request.id) return null;
  const existing = request.receiptGrant;
  if (existing?.expiresAt && Date.parse(existing.expiresAt) > nowMs &&
      existing.tokenHash && request.operationId) {
    const expiresAt = existing.expiresAt;
    const token = deriveReceiptToken(request.operationId, request.id, expiresAt);
    if (!token) return null;
    const derivedHash = Buffer.from(hashReceiptToken(token), 'hex');
    const storedHash = Buffer.from(existing.tokenHash, 'hex');
    if (derivedHash.length === storedHash.length && timingSafeEqual(derivedHash, storedHash)) {
      return { token, expiresAt, tokenHash: existing.tokenHash };
    }
  }
  const expiresAt = new Date(nowMs + RECEIPT_TOKEN_TTL_MS).toISOString();
  const token = deriveReceiptToken(request.operationId, request.id, expiresAt);
  if (!token) return null;
  const tokenHash = hashReceiptToken(token);
  request.receiptGrant = { tokenHash, expiresAt };
  return { token, expiresAt, tokenHash };
}

function normalizeReceiptGrant(request) {
  const grant = ensureReceiptGrant(request);
  if (!grant) return null;
  return {
    tokenHash: grant.tokenHash,
    expiresAt: grant.expiresAt,
  };
}

function isValidOperationId(value) {
  return typeof value === 'string' && /^OP-[A-Za-z0-9-]{10,120}$/.test(value);
}

function operationPayload(request) {
  return {
    fullName: request.fullName?.trim(),
    phone: request.phone?.trim(),
    material: request.material,
    materialId: request.materialId,
    quantityKg: request.quantityKg,
    agencyId: request.agencyId,
    photoUrl: request.photoUrl,
    notes: request.notes,
    classificationOrigin: request.classificationOrigin,
  };
}

function isValidRequestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(value);
}

function normalizeRecyclingRequest(request) {
  const normalized = {
    id: request.id,
    date: request.date,
    material: request.material,
    quantityKg: request.quantityKg,
    agency: request.agency,
    status: request.status,
    photoUrl: request.photoUrl,
    notes: request.notes,
  };
  if (Object.hasOwn(request, 'fullName') && Object.hasOwn(request, 'phone')) {
    Object.assign(normalized, {
      fullName: request.fullName.trim(),
      phone: request.phone.trim(),
      materialId: request.materialId,
      agencyId: request.agencyId,
      pricePerKg: request.pricePerKg,
      estimatedTotal: request.estimatedTotal,
      classificationOrigin: request.classificationOrigin,
      operationId: request.operationId,
      originalMaterial: request.originalMaterial,
      receiptGrant: request.receiptGrant,
    });
  }
  return normalized;
}

function serializeRequestMutation(operation) {
  const result = requestMutationQueue.then(operation);
  requestMutationQueue = result.then(() => undefined, () => undefined);
  return result;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    model: GEMINI_MODEL,
  });
});

app.get('/api/requests', async (_req, res) => {
  try {
    const requests = await readRequests();
    res.json(requests);
  } catch {
    res.status(500).json({ message: 'No se pudieron cargar las solicitudes.' });
  }
});

app.get('/api/receipts/current', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const authorization = req.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match || !RECEIPT_TOKEN_SECRET) return res.status(401).json({ message: 'El comprobante requiere autorización temporal.' });

  const suppliedHash = hashReceiptToken(match[1]);
  let requests;
  try {
    requests = await readRequests();
  } catch {
    return res.status(500).json({ message: 'No se pudo cargar el comprobante.' });
  }

  const request = requests.find((item) => {
    const grant = item.receiptGrant;
    if (!grant?.tokenHash || !grant.expiresAt) return false;
    const supplied = Buffer.from(suppliedHash, 'hex');
    const expected = Buffer.from(grant.tokenHash, 'hex');
    return supplied.length === expected.length &&
      timingSafeEqual(supplied, expected);
  });
  if (!request) return res.status(401).json({ message: 'El token del comprobante no es válido.' });
  if (Date.parse(request.receiptGrant.expiresAt) <= Date.now()) {
    return res.status(410).json({ message: 'El acceso temporal al comprobante venció.' });
  }

  const agency = request.agencyId
    ? agencies.find((item) => item.id === request.agencyId)
    : undefined;
  const requirement = agency && request.materialId
    ? getAgencyRequirement(agency, request.materialId)
    : undefined;
  return res.json({
    id: request.id,
    date: request.date,
    status: request.status,
    fullName: typeof request.fullName === 'string' ? request.fullName : null,
    phone: typeof request.phone === 'string' ? request.phone : null,
    photoUrl: typeof request.photoUrl === 'string' ? request.photoUrl : null,
    material: request.material,
    originalMaterial: typeof request.originalMaterial === 'string' ? request.originalMaterial : null,
    quantityKg: request.quantityKg,
    agency: agency ? {
      id: agency.id,
      name: agency.name,
      city: agency.city,
      address: agency.address || null,
      phone: agency.phone || null,
    } : {
      id: typeof request.agencyId === 'string' ? request.agencyId : null,
      name: request.agency || null,
      city: null,
      address: null,
      phone: null,
    },
    pricePerKg: requirement?.pricePerKg ?? (typeof request.pricePerKg === 'number' ? request.pricePerKg : null),
    estimatedTotal: requirement?.pricePerKg === null
      ? null
      : typeof request.quantityKg === 'string'
        ? Math.round(Number(request.quantityKg) * (requirement?.pricePerKg ?? 0) * 100) / 100
        : null,
    classificationOrigin: request.classificationOrigin || null,
  });
});

app.put('/api/requests', async (req, res) => {
  if (!Array.isArray(req.body) || !req.body.every(isRecyclingRequest)) {
    return res.status(400).json({ message: 'La lista contiene solicitudes inválidas.' });
  }
  const requests = req.body.map((item) => {
    if (!['fullName', 'phone', 'materialId', 'agencyId'].every((key) => Object.hasOwn(item, key))) {
      return normalizeRecyclingRequest(item);
    }
    if (!isSmartRecyclingRequest(item)) return null;
    const agency = agencies.find((agencyItem) => agencyItem.id === item.agencyId);
    const requirement = agency ? getAgencyRequirement(agency, item.materialId) : null;
    const quantity = Number(item.quantityKg);
    if (!agency || !requirement || !Number.isFinite(quantity) || quantity < 0.5 || quantity < requirement.minimumKg) return null;
    const pricePerKg = requirement.pricePerKg;
    return normalizeRecyclingRequest({
      ...item,
      agency: `${agency.name} (${agency.city})`,
      material: item.material?.trim() || requirement.label,
      status: item.status,
      pricePerKg,
      estimatedTotal: pricePerKg === null ? null : Math.round(quantity * pricePerKg * 100) / 100,
    });
  });
  if (requests.some((request) => request === null)) {
    return res.status(400).json({ message: 'La lista contiene datos inteligentes inválidos.' });
  }
  if (new Set(requests.map((request) => request.id)).size !== requests.length) {
    return res.status(400).json({ message: 'La lista contiene identificadores duplicados.' });
  }

  try {
    return await serializeRequestMutation(async () => {
      const currentRequests = await readRequests();
      const preservedRequests = requests.map((request) => {
        if (!Object.hasOwn(request, 'fullName') || !Object.hasOwn(request, 'phone')) {
          const existing = currentRequests.find((item) => item.id === request.id);
          return existing ? { ...request, status: existing.status } : request;
        }
        const existing = currentRequests.find((item) => item.id === request.id);
        return existing ? { ...request, status: existing.status } : { ...request, status: 'Pendiente' };
      });
      await writeRequests(preservedRequests);
      return res.json({ ok: true, count: preservedRequests.length });
    });
  } catch {
    return res.status(500).json({ message: 'No se pudieron guardar las solicitudes.' });
  }
});

app.post('/api/requests', async (req, res) => {
  const isSmartPayload = ['fullName', 'phone', 'materialId', 'agencyId'].every((key) => Object.hasOwn(req.body || {}, key));
  if (!isRecyclingRequest(req.body)) {
    return res.status(400).json({ message: 'La solicitud es inválida.' });
  }
  let request = normalizeRecyclingRequest(req.body);
  if (isSmartPayload) {
    if (!isValidOperationId(req.body.operationId)) {
      return res.status(400).json({ message: 'La operación no tiene una clave de idempotencia válida.' });
    }
    if (!isSmartRecyclingRequest(req.body)) {
      return res.status(400).json({ message: 'Los datos personales o la clasificación son inválidos.' });
    }
    const agency = agencies.find((item) => item.id === req.body.agencyId);
    if (!agency) return res.status(400).json({ message: 'La agencia seleccionada no existe.' });
    const requirement = getAgencyRequirement(agency, req.body.materialId);
    if (!requirement) return res.status(400).json({ message: 'La agencia no acepta el material seleccionado.' });
    const quantity = Number(req.body.quantityKg);
    if (!Number.isFinite(quantity) || quantity < 0.5) {
      return res.status(400).json({ message: 'El peso debe ser válido y mayor o igual a 0.5 kg.' });
    }
    if (quantity < requirement.minimumKg) {
      return res.status(400).json({ message: `El peso no alcanza el mínimo de ${requirement.minimumKg} kg para este material.` });
    }
    const pricePerKg = requirement.pricePerKg;
    const estimatedTotal = pricePerKg === null ? null : Math.round(quantity * pricePerKg * 100) / 100;
    request = normalizeRecyclingRequest({
      ...req.body,
      fullName: req.body.fullName.trim(),
      phone: req.body.phone.trim(),
      agency: `${agency.name} (${agency.city})`,
      material: req.body.material?.trim() || requirement.label,
      pricePerKg,
      estimatedTotal,
      status: 'Pendiente',
    });
  }

  try {
    return await serializeRequestMutation(async () => {
      const currentRequests = await readRequests();
      if (isSmartPayload) {
        const existingOperation = currentRequests.find((item) => item.operationId === request.operationId);
        if (existingOperation) {
          const samePayload = JSON.stringify(operationPayload(existingOperation)) === JSON.stringify(operationPayload(request));
          if (!samePayload) {
            return res.status(409).json({ message: 'La clave de operación ya fue usada con datos diferentes.' });
          }
          const grant = ensureReceiptGrant(existingOperation);
          if (!grant) return res.status(503).json({ message: 'La emisión de comprobantes no está configurada.' });
          return res.status(200).json({
            ...publicRequestConfirmation(existingOperation),
            receiptAccess: { token: grant.token, expiresAt: grant.expiresAt },
          });
        }
      }
      const existing = currentRequests.find((item) => item.id === request.id);
      if (existing) {
        const sameRequest = Object.keys(request).every((key) => existing[key] === request[key]);
        if (sameRequest) {
          if (!isSmartPayload) return res.status(200).json(publicRequestConfirmation(existing));
          const grant = ensureReceiptGrant(existing);
          if (!grant) return res.status(503).json({ message: 'La emisión de comprobantes no está configurada.' });
          return res.status(200).json({
            ...publicRequestConfirmation(existing),
            receiptAccess: { token: grant.token, expiresAt: grant.expiresAt },
          });
        }
        return res.status(409).json({ message: 'Ya existe una solicitud con ese identificador.' });
      }

      if (isSmartPayload) {
        if (!RECEIPT_TOKEN_SECRET) return res.status(503).json({ message: 'La emisión de comprobantes no está configurada.' });
        const expiresAt = new Date(Date.now() + RECEIPT_TOKEN_TTL_MS).toISOString();
        const token = deriveReceiptToken(request.operationId, request.id, expiresAt);
        if (!token) return res.status(503).json({ message: 'La emisión de comprobantes no está configurada.' });
        request.receiptGrant = { tokenHash: hashReceiptToken(token), expiresAt };
        await writeRequests([request, ...currentRequests]);
        return res.status(201).json({
          ...publicRequestConfirmation(request),
          receiptAccess: { token, expiresAt },
        });
      }
      await writeRequests([request, ...currentRequests]);
      return res.status(201).json(publicRequestConfirmation(request));
    });
  } catch {
    return res.status(500).json({ message: 'No se pudo guardar la solicitud.' });
  }
});

app.delete('/api/requests/:id', async (req, res) => {
  const { id } = req.params;
  if (!isValidRequestId(id)) {
    return res.status(400).json({ message: 'El identificador de solicitud es inválido.' });
  }

  try {
    return await serializeRequestMutation(async () => {
      const currentRequests = await readRequests();
      const requestIndex = currentRequests.findIndex((request) => request.id === id);
      if (requestIndex === -1) {
        return res.status(404).json({ message: 'No se encontró la solicitud.' });
      }

      const nextRequests = currentRequests.filter((request) => request.id !== id);
      await writeRequests(nextRequests);
      return res.json({ ok: true, deletedId: id });
    });
  } catch {
    return res.status(500).json({ message: 'No se pudo eliminar la solicitud. El historial no se actualizó.' });
  }
});

app.delete('/api/requests', async (_req, res) => {
  try {
    return await serializeRequestMutation(async () => {
      const currentRequests = await readRequests();
      await writeRequests([]);
      return res.json({ ok: true, deletedCount: currentRequests.length });
    });
  } catch {
    return res.status(500).json({ message: 'No se pudo vaciar el historial. No se confirmó ningún cambio.' });
  }
});

export function createAnalysisImageHandler({
  apiKey = process.env.GEMINI_API_KEY,
  model = GEMINI_MODEL,
  fetchImpl = fetch,
  attemptTimeoutMs = ANALYSIS_ATTEMPT_TIMEOUT_MS,
  totalTimeoutMs = ANALYSIS_TOTAL_TIMEOUT_MS,
  retryDelayMs = ANALYSIS_RETRY_DELAY_MS,
  logger = console,
  maxConcurrent = ANALYSIS_MAX_CONCURRENT,
  rateLimitWindowMs = ANALYSIS_RATE_LIMIT_WINDOW_MS,
  rateLimitMaxRequests = ANALYSIS_RATE_LIMIT_MAX_REQUESTS,
  maxTrackedRateLimitClients = ANALYSIS_RATE_LIMIT_MAX_CLIENTS,
  globalShortWindowMs = ANALYSIS_GLOBAL_SHORT_WINDOW_MS,
  globalShortMaxRequests = ANALYSIS_GLOBAL_SHORT_MAX_REQUESTS,
  globalDailyWindowMs = ANALYSIS_GLOBAL_DAILY_WINDOW_MS,
  globalDailyMaxRequests = ANALYSIS_GLOBAL_DAILY_MAX_REQUESTS,
  globalNow = () => performance.now(),
} = {}) {
  for (const [name, value] of [
    ['maxConcurrent', maxConcurrent],
    ['globalShortMaxRequests', globalShortMaxRequests],
    ['globalDailyMaxRequests', globalDailyMaxRequests],
  ]) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive safe integer.`);
    }
  }
  for (const [name, value] of [
    ['globalShortWindowMs', globalShortWindowMs],
    ['globalDailyWindowMs', globalDailyWindowMs],
  ]) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive finite number.`);
    }
  }
  if (typeof globalNow !== 'function') {
    throw new TypeError('globalNow must be a function.');
  }
  for (const [name, value] of [
    ['attemptTimeoutMs', attemptTimeoutMs],
    ['totalTimeoutMs', totalTimeoutMs],
  ]) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive finite number.`);
    }
  }
  if (!Number.isFinite(retryDelayMs) || retryDelayMs < 0) {
    throw new RangeError('retryDelayMs must be a non-negative finite number.');
  }

  let activeAnalyses = 0;
  const requestsByClient = new Map();
  const rateLimitHashKey = randomBytes(32);
  let nextRateLimitPruneAt = 0;
  // Cuota en memoria: se reinicia con el proceso y cada proceso tiene su propio contador.
  const geminiCallTimestamps = [];

  const pruneExpiredRateLimits = (now) => {
    for (const [clientKey, window] of requestsByClient) {
      if (now - window.startedAt >= rateLimitWindowMs) requestsByClient.delete(clientKey);
    }
    nextRateLimitPruneAt = now + Math.min(rateLimitWindowMs, 60 * 1000);
  };

  const checkRateLimit = (clientIp) => {
    const now = Date.now();
    if (now >= nextRateLimitPruneAt || requestsByClient.size >= maxTrackedRateLimitClients) {
      pruneExpiredRateLimits(now);
    }

    const clientKey = createHmac('sha256', rateLimitHashKey).update(clientIp).digest('hex');
    let window = requestsByClient.get(clientKey);
    if (window && now - window.startedAt >= rateLimitWindowMs) {
      requestsByClient.delete(clientKey);
      window = undefined;
    }

    if (!window) {
      if (requestsByClient.size >= maxTrackedRateLimitClients) {
        const nextExpiry = Math.min(...[...requestsByClient.values()].map((item) => item.startedAt + rateLimitWindowMs));
        return {
          allowed: false,
          capacityExceeded: true,
          retryAfterSeconds: Math.max(1, Math.ceil((nextExpiry - now) / 1000)),
        };
      }
      window = { startedAt: now, count: 0 };
      requestsByClient.set(clientKey, window);
    }

    if (window.count >= rateLimitMaxRequests) {
      return {
        allowed: false,
        capacityExceeded: false,
        retryAfterSeconds: Math.max(1, Math.ceil((window.startedAt + rateLimitWindowMs - now) / 1000)),
      };
    }

    window.count += 1;
    return { allowed: true };
  };

  const reserveGlobalQuota = () => {
    const now = globalNow();
    while (
      geminiCallTimestamps.length > 0
      && now - geminiCallTimestamps[0] >= globalDailyWindowMs
    ) {
      geminiCallTimestamps.shift();
    }

    const shortWindowCalls = geminiCallTimestamps.filter(
      (timestamp) => now - timestamp < globalShortWindowMs,
    );
    const shortLimitReached = shortWindowCalls.length >= globalShortMaxRequests;
    const dailyLimitReached = geminiCallTimestamps.length >= globalDailyMaxRequests;
    if (shortLimitReached || dailyLimitReached) {
      const shortWindowAvailableAt = shortLimitReached
        ? shortWindowCalls[0] + globalShortWindowMs
        : now;
      const dailyWindowAvailableAt = dailyLimitReached
        ? geminiCallTimestamps[0] + globalDailyWindowMs
        : now;
      const availableAt = Math.max(shortWindowAvailableAt, dailyWindowAvailableAt);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((availableAt - now) / 1000)),
      };
    }

    geminiCallTimestamps.push(now);
    return { allowed: true };
  };

  const sanitizeProviderDiagnostic = (value, maxLength) => {
    if (typeof value !== 'string') return undefined;
    let safeValue = value;
    if (apiKey) safeValue = safeValue.split(apiKey).join('[REDACTED]');
    return safeValue
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/\b(api[_ -]?key|access[_ -]?token|refresh[_ -]?token)\s*[:=]\s*["']?[^,\s;"']+/gi, '$1=[REDACTED]')
      .slice(0, maxLength);
  };

  return async (req, res) => {
    const requestId = randomUUID();
    const requestStartedAt = performance.now();
    let attemptStartedAt = requestStartedAt;
    let attemptCount = 0;
    let providerStatus = null;
    let requestPhase = 'request_received';
    let outcome = 'unknown';
    let timedOut = false;
    let timeoutPhase = null;
    let timeoutType = null;
    let clientDisconnected = false;
    let finishedLogged = false;

    const elapsed = () => Math.round(performance.now() - requestStartedAt);
    const log = (level, event, details = {}) => {
      try {
        logger[level](JSON.stringify({ event, request_id: requestId, ...details }));
      } catch {
        try {
          process.emitWarning('Analysis logger failed; request handling continued.', {
            code: 'ANALYSIS_LOGGER_FAILURE',
          });
        } catch {
          // A failure in the warning handler must not affect request processing.
        }
      }
    };

    log('info', 'analysis_request_started', { elapsed_ms: 0 });

    const finish = (status, code, message) => {
      outcome = code;
      log('info', 'analysis_finished', {
        outcome,
        attempt_count: attemptCount,
        provider_http_status: providerStatus,
        total_duration_ms: elapsed(),
      });
      finishedLogged = true;
      return res.status(status).json({ code, message });
    };

    let controller;
    let attemptController;
    let totalTimeout;
    let attemptTimeout;
    let onClientDisconnect;
    let onRequestAborted;
    let concurrencySlotAcquired = false;

    try {
      const { imageDataUrl } = req.body || {};
      if (!imageDataUrl || typeof imageDataUrl !== 'string') {
        return finish(400, 'INVALID_IMAGE', 'No se recibió una fotografía válida.');
      }

      const imageMatch = imageDataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!imageMatch || !imageMatch[2]) {
        return finish(400, 'INVALID_IMAGE', 'La imagen debe ser JPG, PNG o WebP y estar codificada correctamente.');
      }
      const base64 = imageMatch[2];
      const imageSize = Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
      if (imageSize <= 0 || imageSize > 8 * 1024 * 1024) {
        return finish(413, 'IMAGE_SIZE', 'La imagen está vacía o supera el límite de 8 MB.');
      }
      if (!apiKey) {
        return finish(503, 'AI_NOT_CONFIGURED', 'El servicio de análisis no está configurado. Comprueba la configuración del servidor.');
      }

      const clientIp = req.ip;
      if (!clientIp || (IS_RENDER && req.ips.length === 0)) {
        res.setHeader('Retry-After', String(ANALYSIS_BUSY_RETRY_AFTER_SECONDS));
        return finish(503, 'AI_BUSY', 'El servicio de análisis está temporalmente ocupado. Intenta nuevamente en unos segundos.');
      }

      const rateLimit = checkRateLimit(clientIp);
      if (!rateLimit.allowed) {
        res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
        if (rateLimit.capacityExceeded) {
          return finish(503, 'AI_BUSY', 'El servicio de análisis está temporalmente ocupado. Intenta nuevamente en unos segundos.');
        }
        return finish(429, 'AI_RATE_LIMIT', 'Se alcanzó el límite temporal de análisis desde esta conexión. Espera un momento y vuelve a intentarlo.');
      }

      if (activeAnalyses >= maxConcurrent) {
        res.setHeader('Retry-After', String(ANALYSIS_BUSY_RETRY_AFTER_SECONDS));
        return finish(503, 'AI_BUSY', 'El servicio de análisis está temporalmente ocupado. Intenta nuevamente en unos segundos.');
      }
      activeAnalyses += 1;
      concurrencySlotAcquired = true;

      controller = new AbortController();
      onClientDisconnect = () => {
        if (res.writableEnded || clientDisconnected) return;
        clientDisconnected = true;
        log('info', 'analysis_client_disconnected', {
          phase: requestPhase,
          elapsed_ms: elapsed(),
          provider_http_status: providerStatus,
        });
        const reason = new DOMException('Client disconnected', 'AbortError');
        controller.abort(reason);
        attemptController?.abort(reason);
      };
      onRequestAborted = () => onClientDisconnect();
      req.once('aborted', onRequestAborted);
      res.once('close', onClientDisconnect);

      if (req.aborted || res.destroyed) {
        clientDisconnected = true;
        outcome = 'CLIENT_CANCELLED';
        log('info', 'analysis_cancelled', {
          attempt: 0,
          phase: requestPhase,
          attempt_duration_ms: 0,
          total_duration_ms: elapsed(),
        });
        return;
      }

      log('info', 'analysis_started', { max_attempt_count: ANALYSIS_MAX_ATTEMPTS, elapsed_ms: elapsed() });
      const totalDeadline = performance.now() + totalTimeoutMs;
      const markTimedOut = (type) => {
        if (timedOut) return;
        timedOut = true;
        timeoutType = type;
        timeoutPhase = requestPhase;
        log('warn', 'analysis_timeout', {
          attempt: attemptCount || 1,
          phase: timeoutPhase,
          timeout_type: timeoutType,
          elapsed_ms: elapsed(),
          provider_http_status: providerStatus,
        });
        const reason = new DOMException('Analysis request timed out', 'TimeoutError');
        controller.abort(reason);
        attemptController?.abort(reason);
      };
      totalTimeout = setTimeout(() => markTimedOut('total'), totalTimeoutMs);

      let response;
      let rawText;
      try {
        const providerUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const providerOptions = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                {
                  text: `Analiza solo los residuos claramente visibles y devuelve únicamente JSON válido con este esquema:
{"status":"identified|uncertain|not_recyclable|not_relevant|poor_image","items":[{"object":"nombre o null","material":"Plástico|Papel y cartón|Vidrio|Metal|Orgánico|Electrónico|Textil|Otro|null","evidence":"evidencia visible o null","resinCode":"código claramente visible o null","visibleCondition":"estado observable o null","recyclable":true}],"object":"objeto principal o null","material":"material probable o null","specific":"descripción breve o null","resinCode":"código visible o null","visibleCondition":"estado observable o null","confidence":"alta|media|baja|null","recyclable":true,"explanation":"explicación breve","recommendations":["siguiente paso"],"reuseIdeas":["idea breve"],"warnings":["precaución"],"reuseConditions":{"visibleConditions":["clean|dirty|intact|deformed|crushed|cracked|broken|deteriorated|wet|dry|undetermined"],"observations":["hechos visibles"],"unverifiableConditions":["lo que la foto no permite comprobar"],"confidence":"alta|media|baja|null"},"reuseAssessment":{"status":"suitable|limited|not_recommended","reason":"motivo","limitations":["limitación"]},"reuseRecommendations":[{"title":"nombre","description":"descripción","suitabilityReason":"motivo","materials":["material"],"difficulty":"sencilla|media|alta","steps":["paso"],"safetyNotes":["precaución"],"object":"objeto principal o null","material":"material principal o null"}]}.

Usa solo evidencia visual; si no puedes identificar algo con seguridad, usa null o uncertain. Incluye solo objetos distinguibles en items y no inventes objetos, materiales, códigos ni condiciones.
Evalúa reuseConditions, reuseAssessment y reuseRecommendations solo para el objeto principal. visibleConditions admite únicamente los valores indicados: no supongas clean ni dry; usa undetermined si corresponde. Describe como unverifiableConditions la desinfección, contaminación, resistencia o aptitud alimentaria que la foto no pueda demostrar.
Genera 0 a 3 reuseRecommendations, solo si son seguras y apropiadas; cada una debe incluir todas las claves y al menos una safetyNote. Si ninguna es segura, devuelve [] y explica por qué en reuseAssessment. No propongas manipular vidrio roto, abrir electrónicos o baterías, quemar, derretir o calentar plástico, ni almacenar alimentos en objetos sucios o de procedencia desconocida. Advierte sobre bordes cortantes y supervisión adulta para herramientas filosas cuando aplique.
Usa textos breves; máximo 120 caracteres para title, 400 para description, 300 para suitabilityReason, 8 materials, 8 steps y 6 safetyNotes. Elige status según la evidencia: not_relevant si no es residuo, poor_image si no se puede evaluar la foto, not_recyclable si no es reciclable y uncertain si no se determina el material. No incluyas Markdown, HTML ni texto fuera del JSON.`,
                },
                { inline_data: { mime_type: imageMatch[1], data: base64 } },
              ],
            }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
        };
        const scheduleRetry = async (attempt, failure, status) => {
          if (attempt >= ANALYSIS_MAX_ATTEMPTS || timedOut || clientDisconnected || controller.signal.aborted) {
            return false;
          }
          const remainingTotalMs = totalDeadline - performance.now();
          if (remainingTotalMs <= 0) {
            markTimedOut('total');
            return false;
          }
          const retryWaitMs = Math.min(
            retryDelayMs * (2 ** (attempt - 1)),
            remainingTotalMs,
          );
          requestPhase = 'retry_wait';
          log('warn', 'analysis_retry_scheduled', {
            attempt: attempt + 1,
            failure,
            retry_delay_ms: retryWaitMs,
            provider_http_status: status,
            elapsed_ms: elapsed(),
          });
          await delay(retryWaitMs, undefined, { signal: controller.signal });
          if (performance.now() >= totalDeadline) {
            markTimedOut('total');
            return false;
          }
          return true;
        };
        for (let attempt = 1; attempt <= ANALYSIS_MAX_ATTEMPTS; attempt += 1) {
          if (clientDisconnected || res.destroyed) {
            outcome = 'CLIENT_CANCELLED';
            log('info', 'analysis_cancelled', {
              attempt: attemptCount,
              phase: requestPhase,
              attempt_duration_ms: Math.round(performance.now() - attemptStartedAt),
              total_duration_ms: elapsed(),
              provider_http_status: providerStatus,
            });
            return;
          }
          if (timedOut || performance.now() >= totalDeadline) {
            if (!timedOut) markTimedOut('total');
            return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
          }

          const quota = reserveGlobalQuota();
          if (!quota.allowed) {
            res.setHeader('Retry-After', String(quota.retryAfterSeconds));
            return finish(429, 'AI_QUOTA_EXCEEDED', 'Se alcanzó la cuota global temporal de análisis. Intenta nuevamente más tarde.');
          }

          attemptCount = attempt;
          attemptStartedAt = performance.now();
          const remainingTotalMs = totalDeadline - attemptStartedAt;
          if (remainingTotalMs <= 0) {
            markTimedOut('total');
            return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
          }
          const attemptTimeoutDuration = Math.min(attemptTimeoutMs, remainingTotalMs);
          const attemptTimeoutType = remainingTotalMs <= attemptTimeoutMs ? 'total' : 'attempt';
          const attemptDeadline = attemptStartedAt + attemptTimeoutDuration;
          attemptController = new AbortController();
          const currentAttemptController = attemptController;
          let attemptTimedOut = false;
          const clearCurrentAttempt = () => {
            clearTimeout(attemptTimeout);
            attemptTimeout = undefined;
            if (attemptController === currentAttemptController) attemptController = undefined;
          };
          const markAttemptTimedOut = () => {
            if (attemptTimedOut) return;
            attemptTimedOut = true;
            timeoutPhase = requestPhase;
            log('warn', 'analysis_timeout', {
              attempt,
              phase: timeoutPhase,
              timeout_type: 'attempt',
              elapsed_ms: elapsed(),
              provider_http_status: providerStatus,
            });
            currentAttemptController.abort(new DOMException('Analysis attempt timed out', 'TimeoutError'));
          };
          if (attemptTimeoutType === 'attempt') {
            attemptTimeout = setTimeout(markAttemptTimedOut, attemptTimeoutMs);
          }
          const handleTransportFailure = async (error) => {
            if (clientDisconnected || timedOut || controller.signal.aborted) {
              clearCurrentAttempt();
              throw error;
            }
            if (performance.now() >= attemptDeadline) {
              if (attemptTimeoutType === 'total') markTimedOut('total');
              else markAttemptTimedOut();
            }
            const didTimeOut = attemptTimedOut || timedOut;
            const failure = didTimeOut ? 'timeout' : 'network_error';
            const attemptDuration = Math.round(performance.now() - attemptStartedAt);
            log(didTimeOut ? 'warn' : 'error', 'analysis_attempt_finished', {
              attempt,
              duration_ms: attemptDuration,
              result: failure,
              ...(didTimeOut && { timeout_phase: timeoutPhase ?? requestPhase }),
              phase: requestPhase,
              provider_http_status: providerStatus,
            });
            clearCurrentAttempt();
            if (timedOut) return 'timeout';
            if (await scheduleRetry(attempt, failure, providerStatus)) return 'retry';
            return didTimeOut || timedOut ? 'timeout' : 'connection';
          };
          requestPhase = 'waiting_for_headers';
          log('info', 'analysis_attempt_started', { attempt, elapsed_ms: elapsed() });
          const fetchStartedAt = performance.now();
          log('info', 'analysis_fetch_started', { attempt, elapsed_ms: elapsed() });
          if (timedOut || performance.now() >= attemptDeadline) {
            if (!timedOut) {
              if (attemptTimeoutType === 'total') markTimedOut('total');
              else markAttemptTimedOut();
            }
          }
          if (timedOut) {
            clearCurrentAttempt();
            return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
          }
          if (attemptTimedOut) {
            const failure = await handleTransportFailure(new DOMException('Analysis attempt timed out', 'TimeoutError'));
            if (failure === 'retry') continue;
            return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
          }
          try {
            response = await fetchImpl(providerUrl, {
              ...providerOptions,
              signal: currentAttemptController.signal,
            });
          } catch (error) {
            const failure = await handleTransportFailure(error);
            if (failure === 'retry') continue;
            if (failure === 'timeout') {
              return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
            }
            return finish(502, 'AI_CONNECTION_ERROR', 'No se pudo conectar con Gemini. Comprueba tu conexión e inténtalo nuevamente.');
          }
          if (clientDisconnected || res.destroyed) {
            clearCurrentAttempt();
            throw new DOMException('Client disconnected', 'AbortError');
          }
          if (timedOut || attemptTimedOut || performance.now() >= attemptDeadline) {
            if (!timedOut && !attemptTimedOut) {
              if (attemptTimeoutType === 'total') markTimedOut('total');
              else markAttemptTimedOut();
            }
            if (timedOut) {
              clearCurrentAttempt();
              return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
            }
            const failure = await handleTransportFailure(new DOMException('Analysis attempt timed out', 'TimeoutError'));
            if (failure === 'retry') continue;
            return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
          }
          providerStatus = response.status;
          requestPhase = 'headers_received';
          log('info', 'analysis_headers_received', {
            attempt,
            provider_http_status: providerStatus,
            fetch_duration_ms: Math.round(performance.now() - fetchStartedAt),
            elapsed_ms: elapsed(),
          });

          if (!response.ok) {
            log('warn', 'analysis_attempt_finished', {
              attempt,
              duration_ms: Math.round(performance.now() - attemptStartedAt),
              result: 'provider_http_error',
              provider_http_status: providerStatus,
            });

            let providerError;
            try {
              providerError = await response.json();
            } catch (error) {
              if (controller.signal.aborted) throw error;
              log('warn', 'gemini_provider_error_body_unavailable', {
                attempt,
                provider_http_status: providerStatus,
              });
            }
            if (providerError && typeof providerError === 'object' && !Array.isArray(providerError)
              && providerError.error && typeof providerError.error === 'object'
              && !Array.isArray(providerError.error)) {
              const providerErrorDetails = providerError.error;
              const providerErrorStatus = sanitizeProviderDiagnostic(providerErrorDetails.status, 100);
              const providerErrorCode = typeof providerErrorDetails.code === 'number'
                && Number.isFinite(providerErrorDetails.code)
                ? providerErrorDetails.code
                : sanitizeProviderDiagnostic(providerErrorDetails.code, 100);
              const providerErrorMessage = sanitizeProviderDiagnostic(providerErrorDetails.message, 300);
              const providerErrorReasons = Array.isArray(providerErrorDetails.details)
                ? providerErrorDetails.details
                  .slice(0, 10)
                  .filter((detail) => detail && typeof detail === 'object' && !Array.isArray(detail))
                  .map((detail) => sanitizeProviderDiagnostic(detail.reason, 120))
                  .filter((reason) => reason !== undefined)
                : [];
              log('warn', 'gemini_provider_error', {
                attempt,
                provider_http_status: providerStatus,
                ...(providerErrorStatus !== undefined && { provider_error_status: providerErrorStatus }),
                ...(providerErrorCode !== undefined && { provider_error_code: providerErrorCode }),
                ...(providerErrorMessage !== undefined && { provider_error_message: providerErrorMessage }),
                ...(providerErrorReasons.length > 0 && { provider_error_details_reasons: providerErrorReasons }),
              });
            }
            const isTemporaryProviderError = providerStatus === 429
              || providerStatus === 500
              || providerStatus === 503;
            if (isTemporaryProviderError && attempt < ANALYSIS_MAX_ATTEMPTS) {
              clearCurrentAttempt();
              if (await scheduleRetry(attempt, 'provider_http_error', providerStatus)) continue;
              if (timedOut) {
                return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
              }
            }
            clearCurrentAttempt();
            if (providerStatus === 401 || providerStatus === 403) {
              return finish(502, 'AI_AUTH_ERROR', 'Gemini rechazó la credencial. Comprueba la configuración del servidor.');
            }
            if (providerStatus === 404) {
              return finish(502, 'AI_MODEL_ERROR', `El modelo "${model}" no está disponible para esta API.`);
            }
            if (providerStatus === 429) {
              return finish(503, 'AI_RATE_LIMIT', 'Gemini alcanzó el límite temporal de solicitudes. Espera un momento y vuelve a intentarlo.');
            }
            if (providerStatus >= 500) {
              return finish(502, 'AI_SERVICE_ERROR', 'Gemini no pudo procesar la fotografía. Intenta nuevamente más tarde.');
            }
            return finish(502, 'AI_SERVICE_ERROR', 'Gemini rechazó la solicitud. Comprueba la imagen e inténtalo nuevamente.');
          }

          requestPhase = 'reading_body';
          log('info', 'analysis_body_read_started', {
            attempt,
            provider_http_status: providerStatus,
            elapsed_ms: elapsed(),
          });
          const bodyStartedAt = performance.now();
          try {
            rawText = await response.text();
          } catch (error) {
            const failure = await handleTransportFailure(error);
            if (failure === 'retry') continue;
            if (failure === 'timeout') {
              return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
            }
            return finish(502, 'AI_CONNECTION_ERROR', 'No se pudo conectar con Gemini. Comprueba tu conexión e inténtalo nuevamente.');
          }
          if (clientDisconnected || res.destroyed) {
            clearCurrentAttempt();
            return;
          }
          if (timedOut || attemptTimedOut || performance.now() >= attemptDeadline) {
            if (!timedOut && !attemptTimedOut) {
              if (attemptTimeoutType === 'total') markTimedOut('total');
              else markAttemptTimedOut();
            }
            if (timedOut) {
              clearCurrentAttempt();
              return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
            }
            const failure = await handleTransportFailure(new DOMException('Analysis attempt timed out', 'TimeoutError'));
            if (failure === 'retry') continue;
            return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
          }
          clearCurrentAttempt();
          requestPhase = 'body_read';
          log('info', 'analysis_body_read_finished', {
            attempt,
            provider_http_status: providerStatus,
            body_duration_ms: Math.round(performance.now() - bodyStartedAt),
            elapsed_ms: elapsed(),
          });
          log('info', 'analysis_attempt_finished', {
            attempt,
            duration_ms: Math.round(performance.now() - attemptStartedAt),
            result: 'response_received',
            provider_http_status: providerStatus,
          });
          break;
        }
      } catch (error) {
        const attemptDuration = Math.round(performance.now() - attemptStartedAt);
        if (clientDisconnected) {
          outcome = 'CLIENT_CANCELLED';
          log('info', 'analysis_cancelled', {
            attempt: attemptCount,
            phase: requestPhase,
            attempt_duration_ms: attemptDuration,
            total_duration_ms: elapsed(),
            provider_http_status: providerStatus,
          });
          return;
        }
        if (timedOut) {
          log('warn', 'analysis_attempt_finished', {
            attempt: attemptCount,
            duration_ms: attemptDuration,
            result: 'timeout',
            timeout_phase: timeoutPhase,
            provider_http_status: providerStatus,
          });
          return finish(504, 'AI_TIMEOUT', 'Gemini tardó demasiado en responder. Comprueba tu conexión e inténtalo nuevamente.');
        }

        log('error', 'analysis_attempt_finished', {
          attempt: attemptCount,
          duration_ms: attemptDuration,
          result: 'network_error',
          phase: requestPhase,
          provider_http_status: providerStatus,
        });
        return finish(502, 'AI_CONNECTION_ERROR', 'No se pudo conectar con Gemini. Comprueba tu conexión e inténtalo nuevamente.');
      }

      let data;
      try {
        const envelope = JSON.parse(rawText);
        const rawAnalysis = envelope?.candidates?.[0]?.content?.parts?.find((part) => typeof part.text === 'string')?.text;
        if (typeof rawAnalysis !== 'string') throw new Error('missing response text');
        data = JSON.parse(rawAnalysis);
      } catch {
        return finish(502, 'AI_INVALID_RESPONSE', 'Gemini respondió con un formato que no se pudo validar. No se generó una identificación; puedes volver a intentarlo.');
      }

      const validStatuses = ['identified', 'uncertain', 'not_recyclable', 'not_relevant', 'poor_image'];
      if (!data || !validStatuses.includes(data.status)) {
        return finish(502, 'AI_INVALID_RESPONSE', 'Gemini respondió con un formato que no se pudo validar. No se generó una identificación; puedes volver a intentarlo.');
      }

      const items = Array.isArray(data.items) ? data.items
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          object: typeof item.object === 'string' ? item.object : null,
          material: typeof item.material === 'string' ? item.material : null,
          evidence: typeof item.evidence === 'string' ? item.evidence : null,
          resinCode: typeof item.resinCode === 'string' ? item.resinCode : null,
          visibleCondition: typeof item.visibleCondition === 'string' ? item.visibleCondition : null,
          recyclable: item.recyclable === true,
        }))
        .filter((item) => item.object || item.material)
        : [];
      const object = typeof data.object === 'string' ? data.object : items[0]?.object ?? null;
      const material = typeof data.material === 'string' ? data.material : items[0]?.material ?? null;
      if (data.status === 'identified' && (!object || !material)) {
        return finish(502, 'AI_INVALID_RESPONSE', 'Gemini respondió con un formato que no se pudo validar. No se generó una identificación; puedes volver a intentarlo.');
      }

      const specific = typeof data.specific === 'string' ? data.specific : null;
      const reuseFields = sanitizeReusePayload(data, {
        object,
        material,
        materialId: inferMaterialId(material ?? '') || inferMaterialId(specific ?? ''),
      });

      outcome = 'success';
      return res.json({
        status: data.status,
        items,
        object,
        material,
        specific,
        resinCode: typeof data.resinCode === 'string' ? data.resinCode : items[0]?.resinCode ?? null,
        visibleCondition: typeof data.visibleCondition === 'string' ? data.visibleCondition : items[0]?.visibleCondition ?? null,
        confidence: null,
        recyclable: data.status === 'identified' && (data.recyclable === true || items.some((item) => item.recyclable)),
        explanation: typeof data.explanation === 'string' ? data.explanation : 'No hay evidencia visual suficiente para una explicación adicional.',
        recommendations: Array.isArray(data.recommendations) ? data.recommendations.filter((item) => typeof item === 'string') : [],
        ...reuseFields,
        warnings: Array.isArray(data.warnings) ? data.warnings.filter((item) => typeof item === 'string') : [],
      });
    } finally {
      if (concurrencySlotAcquired) activeAnalyses -= 1;
      clearTimeout(totalTimeout);
      clearTimeout(attemptTimeout);
      if (onRequestAborted) req.off('aborted', onRequestAborted);
      if (onClientDisconnect) res.off('close', onClientDisconnect);
      if (!finishedLogged) {
        log('info', 'analysis_finished', {
          outcome,
          attempt_count: attemptCount,
          provider_http_status: providerStatus,
          total_duration_ms: elapsed(),
        });
      }
    }
  };
}

app.post('/api/analyze-image', createAnalysisImageHandler());

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error('PORT must be a valid TCP port.');
  }
  app.listen(PORT, BIND_HOST, () => {
    console.log(`EcoCircular server listening on ${BIND_HOST}:${PORT}`);
  });
}
