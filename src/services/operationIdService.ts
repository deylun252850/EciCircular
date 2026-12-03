const OPERATION_KEY = 'ecocircular-current-operation';

export function hashOperationPayload(payload: unknown): string {
  const text = JSON.stringify(payload);
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash) ^ text.charCodeAt(index);
  }
  return (hash >>> 0).toString(16);
}

export function getOperationId(payload: unknown): string {
  const payloadHash = hashOperationPayload(payload);
  try {
    const stored = JSON.parse(sessionStorage.getItem(OPERATION_KEY) || 'null') as
      { id?: unknown; payloadHash?: unknown } | null;
    if (typeof stored?.id === 'string' &&
        /^OP-[A-Za-z0-9-]{10,120}$/.test(stored.id) &&
        stored.payloadHash === payloadHash) {
      return stored.id;
    }
  } catch {
    // A sessionStorage failure must not expose PII or block the in-memory flow.
  }

  const id = `OP-${crypto.randomUUID()}`;
  try {
    sessionStorage.setItem(OPERATION_KEY, JSON.stringify({ id, payloadHash }));
  } catch {
    // The in-memory operation ID remains available for retries in this page.
  }
  return id;
}

export function clearOperationId(): void {
  try {
    sessionStorage.removeItem(OPERATION_KEY);
  } catch {
    // The request was confirmed; a storage cleanup failure does not undo it.
  }
}
