import type { RequestDraft, RequestDraftValues } from '../types';

const DRAFT_KEY = 'ecocircular-request-drafts-v1';
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class DraftStorageError extends Error {
  constructor(message = 'No se pudo acceder a los borradores locales.') {
    super(message);
    this.name = 'DraftStorageError';
  }
}

function parseDrafts(): RequestDraft[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(DRAFT_KEY);
  } catch {
    throw new DraftStorageError();
  }
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((entry): entry is RequestDraft => {
      if (!entry || typeof entry !== 'object') return false;
      const draft = entry as Partial<RequestDraft>;
      const updatedAt = typeof draft.updatedAt === 'string' ? Date.parse(draft.updatedAt) : NaN;
      if (!Number.isFinite(updatedAt) || now - updatedAt > DRAFT_TTL_MS) return false;
      const values = draft.values as Partial<RequestDraftValues> | undefined;
      return Boolean(
        draft.id &&
        draft.createdAt &&
        values &&
        typeof values.material === 'string' &&
        typeof values.materialId === 'string' &&
        typeof values.quantityKg === 'string' &&
        typeof values.agencyId === 'string' &&
        typeof values.notes === 'string',
      );
    });
  } catch {
    throw new DraftStorageError('Los borradores locales están dañados o no se pueden leer.');
  }
}

function writeDrafts(drafts: RequestDraft[]): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts));
  } catch {
    throw new DraftStorageError('No se pudo guardar el borrador. Revisa el almacenamiento del navegador.');
  }
}

export function saveDraft(values: RequestDraftValues, draftId?: string): RequestDraft {
  const drafts = parseDrafts();
  const now = new Date().toISOString();
  const existing = draftId ? drafts.find((draft) => draft.id === draftId) : undefined;
  const draft: RequestDraft = {
    id: existing?.id || `draft-${crypto.randomUUID()}`,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    values: {
      material: values.material,
      materialId: values.materialId,
      ...(values.analysisMaterialId ? { analysisMaterialId: values.analysisMaterialId } : {}),
      quantityKg: values.quantityKg,
      agencyId: values.agencyId,
      notes: values.notes,
    },
  };
  writeDrafts([draft, ...drafts.filter((item) => item.id !== draft.id)]);
  return draft;
}

export function listDrafts(): RequestDraft[] {
  const drafts = parseDrafts();
  writeDrafts(drafts);
  return drafts;
}

export function deleteDraft(id: string): void {
  writeDrafts(parseDrafts().filter((draft) => draft.id !== id));
}
