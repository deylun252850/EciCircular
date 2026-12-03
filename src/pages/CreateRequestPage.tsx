import { useMemo, useRef, useState, type FormEvent } from 'react';
import { evaluateAgencies, materials } from '../data/agencies';
import { deleteDraft, DraftStorageError, listDrafts, saveDraft } from '../services/draftService';
import { readImageFile } from '../services/imageService';
import type { RequestFormValues } from '../types';

interface CreateRequestPageProps {
  initialValues: RequestFormValues;
  onSubmit: (values: RequestFormValues) => void | Promise<void>;
  onBack: () => void;
  onGoToScanner: (values: RequestFormValues) => void;
}

const phonePattern = /^(?:\+591[\s-]?)?(?:[2-7]\d{7}|[67]\d{7})$/;
const agencySelectionError = 'Selecciona una agencia elegible para registrar la solicitud.';

export function CreateRequestPage({ initialValues, onSubmit, onBack, onGoToScanner }: CreateRequestPageProps) {
  const [values, setValues] = useState(initialValues);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [drafts, setDrafts] = useState(() => {
    try { return listDrafts(); } catch { return []; }
  });
  const [draftError, setDraftError] = useState('');
  const submittingRef = useRef(false);

  const clearAgencySelectionError = () => {
    setError((currentError) => currentError === agencySelectionError ? '' : currentError);
  };

  const update = (field: keyof RequestFormValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    if (field === 'quantityKg' || field === 'materialId' || field === 'agencyId') {
      clearAgencySelectionError();
    }
  };

  const weight = Number(values.quantityKg);
  const evaluation = useMemo(
    () => evaluateAgencies(values.materialId, weight),
    [values.materialId, weight],
  );
  const mismatch = Boolean(
    values.analysisMaterialId &&
    values.materialId &&
    values.analysisMaterialId !== values.materialId,
  );

  const validate = () => {
    if (!values.fullName.trim() || values.fullName.trim().length < 3) return 'Ingresa tu nombre completo.';
    const normalizedPhone = values.phone.replace(/[\s()-]/g, '');
    if (!phonePattern.test(normalizedPhone)) return 'Ingresa un teléfono razonable para Bolivia.';
    if (values.quantityKg.trim() === '' || !Number.isFinite(weight) || weight <= 0) return 'Ingresa un peso numérico positivo.';
    if (weight < 0.5) return 'El peso mínimo general es 0.5 kg.';
    if (!values.materialId) return 'Selecciona el material de la solicitud.';
    if (mismatch && !confirmation) return 'Confirma la corrección del material antes de continuar.';
    return '';
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }
    const eligible = evaluation.eligible.find((item) => item.agency.id === values.agencyId);
    if (!eligible) {
      setError(agencySelectionError);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      await onSubmit({
        ...values,
        fullName: values.fullName.trim(),
        phone: values.phone.trim(),
        quantityKg: String(weight),
      });
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'No se pudo guardar la solicitud.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const saveAsDraft = () => {
    const validationError = validatePersonalFieldsOnly();
    if (validationError) {
      setError(validationError);
      return;
    }
    try {
      const draft = saveDraft({
        material: values.material,
        materialId: values.materialId,
        analysisMaterialId: values.analysisMaterialId,
        quantityKg: String(weight),
        agencyId: values.agencyId,
        notes: values.notes,
      }, values.draftId);
      setValues((current) => ({ ...current, draftId: draft.id }));
      setDrafts(listDrafts());
      setDraftError('');
      setError('');
      setSubmitting(false);
    } catch (error) {
      const message = error instanceof DraftStorageError
        ? error.message
        : 'No se pudo guardar el borrador local.';
      setDraftError(message);
    }
  };

  const validatePersonalFieldsOnly = () => {
    if (!values.fullName.trim() || values.fullName.trim().length < 3) return 'Ingresa tu nombre completo.';
    const normalizedPhone = values.phone.replace(/[\s()-]/g, '');
    if (!phonePattern.test(normalizedPhone)) return 'Ingresa un teléfono razonable para Bolivia.';
    if (!Number.isFinite(weight) || weight <= 0) return 'Ingresa un peso numérico positivo.';
    if (!values.materialId) return 'Selecciona el material.';
    return '';
  };

  const uploadPhoto = async (file?: File) => {
    if (!file) return;
    try {
      update('photoUrl', await readImageFile(file));
      setError('');
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'No se pudo leer la imagen.');
    }
  };

  return <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6"><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
    <header className="mb-6 border-b border-slate-100 pb-4"><button onClick={onBack} type="button" className="mb-2 text-xs font-semibold text-eco-700">← Volver al directorio</button><h1 className="text-2xl font-extrabold text-slate-900">Registrar solicitud</h1><p className="mt-1 text-xs text-slate-500">Escanea o selecciona el material, confirma tus datos y elige una agencia elegible.</p></header>
    <form onSubmit={submit} className="space-y-5 text-xs">
      <fieldset className="space-y-3"><legend className="mb-2 text-sm font-bold text-slate-800">1. Material</legend>
        <label className="block font-bold uppercase text-slate-700">Material seleccionado<select required value={values.materialId} onChange={(event) => {
          const id = event.target.value;
          const selected = materials.find((item) => item.id === id);
          update('materialId', id);
          update('material', selected?.label || '');
          update('agencyId', '');
          setConfirmation(false);
        }} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 normal-case">{materials.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        {values.material && <p className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-slate-600">Clasificación disponible: <strong>{values.material}</strong></p>}
        {mismatch && <label className="block rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900"><input type="checkbox" checked={confirmation} onChange={(event) => setConfirmation(event.target.checked)} className="mr-2" />Confirmo que corregí una diferencia importante con el análisis visual.</label>}
        {values.photoUrl ? <button type="button" onClick={() => onGoToScanner(values)} className="text-eco-700 underline">Volver al escáner/revisar fotografía</button> : <label className="inline-block cursor-pointer rounded-lg border border-eco-200 bg-eco-50 px-3 py-2 font-medium text-eco-800">Seleccionar fotografía<input type="file" accept="image/*" className="sr-only" onChange={(event) => void uploadPhoto(event.target.files?.[0])} /></label>}
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="mb-2 text-sm font-bold text-slate-800">2. Datos del solicitante</legend>
        <label className="block font-bold uppercase text-slate-700">Nombre completo<input required maxLength={120} value={values.fullName} onChange={(event) => update('fullName', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 normal-case" /></label>
        <label className="block font-bold uppercase text-slate-700">Teléfono<input required maxLength={24} value={values.phone} onChange={(event) => update('phone', event.target.value)} placeholder="+591 7..." className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 normal-case" /></label>
        <label className="block font-bold uppercase text-slate-700 sm:col-span-2">Peso declarado (kg)<input type="number" min="0.5" max="100000" step="0.1" required value={values.quantityKg} onChange={(event) => update('quantityKg', event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 normal-case" /></label>
      </fieldset>
      <fieldset className="space-y-3"><legend className="mb-2 text-sm font-bold text-slate-800">3. Agencias</legend>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="font-bold text-emerald-900">Agencias elegibles ({evaluation.eligible.length})</p>{evaluation.eligible.length === 0 ? <p className="mt-1 text-emerald-800">Ninguna agencia cumple el material y el peso declarados.</p> : <div className="mt-2 space-y-2">{evaluation.eligible.map((item) => <label key={item.agency.id} className="block rounded-lg border border-emerald-200 bg-white p-3"><input type="radio" name="agency" value={item.agency.id} checked={values.agencyId === item.agency.id} onChange={(event) => update('agencyId', event.target.value)} className="mr-2" /><strong>{item.agency.name}</strong> — {item.agency.city}<p className="mt-1 text-slate-600">{item.requirement.pricePerKg === null ? 'Precio por kg no informado.' : `Precio demostrativo: ${item.requirement.pricePerKg.toFixed(2)} ${item.requirement.currency}/kg`}{item.estimatedTotal !== null ? ` · Estimado: ${item.estimatedTotal.toFixed(2)} ${item.requirement.currency}` : ''}</p>{item.agency.verificationStatus !== 'verified' && <p className="mt-1 text-amber-800">Advertencia: agencia demostrativa o no verificada.</p>}</label>)}</div>}</div>
        {evaluation.ineligible.length > 0 && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="font-bold text-slate-800">Agencias no elegibles ({evaluation.ineligible.length})</p><div className="mt-2 space-y-1">{evaluation.ineligible.map((item) => <p key={item.agency.id} className="text-slate-600"><strong>{item.agency.name}:</strong> {item.reason}{item.missingKg !== null ? ` Falta ${item.missingKg.toFixed(2)} kg.` : ''}</p>)}</div></div>}
      </fieldset>
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800">{error}</p>}
      {draftError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800">{draftError}</p>}
      {evaluation.eligible.length === 0 && <button type="button" onClick={saveAsDraft} className="w-full rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 font-bold text-amber-900">Guardar borrador para continuar más adelante</button>}
      <button type="submit" disabled={submitting} className="w-full rounded-xl bg-eco-600 px-4 py-3 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-60">{submitting ? 'Guardando...' : 'Registrar solicitud confirmada'}</button>
      {drafts.length > 0 && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="mb-2 font-bold text-slate-700">Borradores locales</p><div className="space-y-2">{drafts.map((draft) => <div key={draft.id} className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white p-2"><button type="button" onClick={() => setValues((current) => ({
        ...current,
        material: draft.values.material,
        materialId: draft.values.materialId,
        analysisMaterialId: draft.values.analysisMaterialId,
        quantityKg: draft.values.quantityKg,
        agencyId: draft.values.agencyId,
        notes: draft.values.notes,
        photoUrl: '',
        fullName: '',
        phone: '',
        draftId: draft.id,
      }))} className="text-left text-eco-700 underline">Retomar: {draft.values.material || 'Material pendiente'} — {draft.values.quantityKg} kg</button><button type="button" onClick={() => {
        try { deleteDraft(draft.id); setDrafts(listDrafts()); setDraftError(''); }
        catch (deleteError) { setDraftError(deleteError instanceof Error ? deleteError.message : 'No se pudo eliminar el borrador.'); }
      }} className="text-rose-700">Eliminar</button></div>)}</div></div>}
    </form>
  </section></div>;
}
