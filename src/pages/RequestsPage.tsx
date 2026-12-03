import { useState } from 'react';
import type { RecyclingRequest } from '../types';

interface RequestsPageProps {
  requests: RecyclingRequest[];
  storageError: boolean;
  onNewRequest: () => void;
  onViewReceipt: (request: RecyclingRequest) => void;
  onDeleteRequest: (id: string) => Promise<void>;
  onClearRequests: () => Promise<void>;
}

export function RequestsPage({ requests, storageError, onNewRequest, onViewReceipt, onDeleteRequest, onClearRequests }: RequestsPageProps) {
  const [actionError, setActionError] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const deleteRequest = async (request: RecyclingRequest) => {
    if (!window.confirm(`¿Eliminar la solicitud ${request.id} del historial?`)) return;
    setActionError('');
    setPendingId(request.id);
    try {
      await onDeleteRequest(request.id);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'No se pudo eliminar la solicitud. El registro se conserva.');
    } finally {
      setPendingId(null);
    }
  };

  const clearRequests = async () => {
    if (!window.confirm(`Esta acción eliminará todas las ${requests.length} solicitudes almacenadas en el historial. No se puede deshacer. ¿Deseas continuar?`)) return;
    setActionError('');
    setClearing(true);
    try {
      await onClearRequests();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'No se pudo vaciar el historial. Los registros se conservan.');
    } finally {
      setClearing(false);
    }
  };

  return <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
    <header className="mb-6 flex flex-wrap items-center justify-between gap-2"><div><h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">Historial de Solicitudes</h1><p className="text-sm text-slate-600">Solicitudes registradas en el servidor local del prototipo.</p></div><div className="flex gap-2"><button onClick={() => void clearRequests()} disabled={requests.length === 0 || clearing || pendingId !== null} className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50">{clearing ? 'Vaciando...' : 'Vaciar historial'}</button><button onClick={onNewRequest} className="rounded-xl bg-eco-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-eco-700">+ Nueva Entrega</button></div></header>
    {storageError && <p role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">No se pudo completar una operación con el historial del servidor. Verifica la conexión antes de volver a intentarlo.</p>}
    {actionError && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">{actionError}</p>}
    {requests.length === 0 ? <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">No tienes solicitudes registradas aún.</div> : <div className="space-y-3">{requests.map((request) => <article key={request.id} className="flex flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:p-5"><img src={request.photoUrl} alt={request.material} className="h-24 w-full flex-shrink-0 rounded-xl border border-slate-100 object-cover sm:w-24" /><div className="w-full flex-1 space-y-1 text-center sm:text-left"><div className="flex flex-wrap items-center justify-center gap-2 sm:justify-between"><h2 className="text-sm font-extrabold text-slate-900">{request.material}</h2><span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${request.status === 'Atendida' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : request.status === 'Recibida' ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>{request.status}</span></div><p className="text-xs text-slate-500">Destino: <strong className="text-slate-700">{request.agency}</strong></p><p className="text-xs text-slate-500">Cantidad: <strong className="text-eco-700">{request.quantityKg} Kg</strong> | Creado: {request.date}</p><p className="truncate text-[11px] italic text-slate-600">“{request.notes}”</p></div><div className="flex w-full gap-2 sm:w-auto sm:flex-col"><button onClick={() => onViewReceipt(request)} className="flex-1 rounded-lg bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200 sm:flex-none">Ver Voucher</button><button onClick={() => void deleteRequest(request)} disabled={clearing || pendingId !== null} className="flex-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:cursor-wait disabled:opacity-50 sm:flex-none">{pendingId === request.id ? 'Eliminando...' : 'Eliminar'}</button></div></article>)}</div>}
  </div>;
}
