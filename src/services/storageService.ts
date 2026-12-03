import type { RecyclingRequest } from '../types';
import { apiUrl } from './api';

export async function loadRequests(): Promise<RecyclingRequest[]> {
  const response = await fetch(apiUrl('/api/requests'));
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('No tienes autorización para consultar el historial.');
    }
    if (response.status === 503) {
      throw new Error('La consulta del historial no está disponible hasta configurar la autorización administrativa.');
    }
    throw new Error('No se pudieron cargar las solicitudes del servidor.');
  }

  const payload = await response.json() as unknown;
  if (!Array.isArray(payload)) {
    return [];
  }

  return payload.filter(isRecyclingRequest);
}

export async function createRequest(request: RecyclingRequest): Promise<RecyclingRequest> {
  const response = await fetch(apiUrl('/api/requests'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    throw new Error('No se pudo guardar la solicitud en el servidor.');
  }

  const payload = await response.json() as unknown;
  if (!payload || typeof payload !== 'object') {
    throw new Error('El servidor devolvió una confirmación inválida.');
  }
  const confirmation = payload as {
    id?: unknown;
    status?: unknown;
    date?: unknown;
    receiptAccess?: { token?: unknown; expiresAt?: unknown };
  };
  if (confirmation.id !== request.id ||
      (confirmation.status !== 'Pendiente' && confirmation.status !== 'Recibida' && confirmation.status !== 'Atendida') ||
      typeof confirmation.date !== 'string') {
    throw new Error('El servidor no confirmó correctamente la solicitud.');
  }
  if (confirmation.receiptAccess &&
      typeof confirmation.receiptAccess.token === 'string' &&
      typeof confirmation.receiptAccess.expiresAt === 'string') {
    try {
      sessionStorage.setItem('ecocircular-receipt-access', JSON.stringify({
        token: confirmation.receiptAccess.token,
        expiresAt: confirmation.receiptAccess.expiresAt,
      }));
    } catch {
      throw new Error('La solicitud fue registrada, pero no pudo mantenerse el acceso temporal al comprobante.');
    }
  }
  return {
    ...request,
    id: confirmation.id,
    status: confirmation.status,
    date: confirmation.date,
    receiptAccess: confirmation.receiptAccess &&
      typeof confirmation.receiptAccess.token === 'string' &&
      typeof confirmation.receiptAccess.expiresAt === 'string'
        ? {
          token: confirmation.receiptAccess.token,
          expiresAt: confirmation.receiptAccess.expiresAt,
        }
        : undefined,
  };
}

export async function loadCurrentReceipt(): Promise<RecyclingRequest | null> {
  let stored: unknown;
  try {
    const raw = sessionStorage.getItem('ecocircular-receipt-access');
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
  if (!stored || typeof stored !== 'object') return null;
  const access = stored as { token?: unknown; expiresAt?: unknown };
  if (typeof access.token !== 'string' || typeof access.expiresAt !== 'string') return null;
  if (Date.parse(access.expiresAt) <= Date.now()) {
    try { sessionStorage.removeItem('ecocircular-receipt-access'); } catch {}
    return null;
  }

  const response = await fetch(apiUrl('/api/receipts/current'), {
    headers: { Authorization: `Bearer ${access.token}` },
  });
  if (response.status === 401 || response.status === 410) {
    try { sessionStorage.removeItem('ecocircular-receipt-access'); } catch {}
    return null;
  }
  if (!response.ok) throw new Error('No se pudo recuperar el comprobante persistido.');
  const payload = await response.json() as unknown;
  if (!payload || typeof payload !== 'object') throw new Error('El comprobante recibido no es válido.');
  const receipt = payload as Partial<RecyclingRequest>;
  return {
    id: typeof receipt.id === 'string' ? receipt.id : '',
    date: typeof receipt.date === 'string' ? receipt.date : '',
    material: typeof receipt.material === 'string' ? receipt.material : '',
    quantityKg: typeof receipt.quantityKg === 'string' ? receipt.quantityKg : '',
    agency: typeof receipt.agency === 'object' && receipt.agency
      ? String((receipt.agency as { name?: unknown }).name || '')
      : '',
    status: receipt.status === 'Recibida' || receipt.status === 'Atendida' ? receipt.status : 'Pendiente',
    photoUrl: typeof receipt.photoUrl === 'string' ? receipt.photoUrl : '',
    notes: '',
    fullName: typeof receipt.fullName === 'string' ? receipt.fullName : undefined,
    phone: typeof receipt.phone === 'string' ? receipt.phone : undefined,
    agencyId: typeof receipt.agency === 'object' && receipt.agency
      ? typeof (receipt.agency as { id?: unknown }).id === 'string'
        ? (receipt.agency as { id: string }).id
        : undefined
      : undefined,
    pricePerKg: typeof receipt.pricePerKg === 'number' ? receipt.pricePerKg : null,
    estimatedTotal: typeof receipt.estimatedTotal === 'number' ? receipt.estimatedTotal : null,
    originalMaterial: typeof receipt.originalMaterial === 'string' ? receipt.originalMaterial : undefined,
    classificationOrigin: receipt.classificationOrigin === 'scanner' ? 'scanner' : 'manual',
  };
}

export async function deleteRequest(id: string): Promise<void> {
  const response = await fetch(apiUrl(`/api/requests/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  });
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('No tienes autorización para eliminar esta solicitud.');
    }
    if (response.status === 503) {
      throw new Error('La eliminación no está disponible hasta configurar la autorización administrativa.');
    }
    throw new Error(response.status === 404
      ? 'La solicitud ya no existe en el historial.'
      : 'No se pudo eliminar la solicitud del servidor.');
  }

  const payload = await response.json() as { ok?: unknown; deletedId?: unknown };
  if (payload?.ok !== true || payload.deletedId !== id) {
    throw new Error('El servidor no confirmó la eliminación de la solicitud.');
  }
}

export async function clearRequests(): Promise<void> {
  const response = await fetch(apiUrl('/api/requests'), {
    method: 'DELETE',
  });
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('No tienes autorización para vaciar el historial.');
    }
    if (response.status === 503) {
      throw new Error('El vaciado no está disponible hasta configurar la autorización administrativa.');
    }
    throw new Error('No se pudo vaciar el historial del servidor.');
  }

  const payload = await response.json() as { ok?: unknown; deletedCount?: unknown };
  if (payload?.ok !== true || typeof payload.deletedCount !== 'number' || payload.deletedCount < 0) {
    throw new Error('El servidor no confirmó que el historial se haya vaciado.');
  }
}

function isRecyclingRequest(value: unknown): value is RecyclingRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<RecyclingRequest>;
  return ['id', 'date', 'material', 'quantityKg', 'agency', 'photoUrl', 'notes']
    .every((key) => typeof request[key as keyof RecyclingRequest] === 'string') &&
    (request.status === 'Pendiente' || request.status === 'Recibida' || request.status === 'Atendida');
}
