import { agencies } from '../data/agencies';
import type { RecyclingRequest } from '../types';

export function ReceiptPage({
  request,
  onViewHistory,
  onGoHome,
}: {
  request: RecyclingRequest;
  onViewHistory: () => void;
  onGoHome?: () => void;
}) {
  const agency = request.agencyId
    ? agencies.find((item) => item.id === request.agencyId)
    : undefined;
  const statusLabel = {
    Pendiente: 'Pendiente',
    Recibida: 'Recibida',
    Atendida: 'Atendida',
  }[request.status] || 'Estado no informado';
  const corrected = Boolean(
    request.originalMaterial &&
    request.originalMaterial !== request.material &&
    request.classificationOrigin === 'scanner',
  );

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <section className="receipt-print relative overflow-hidden rounded-3xl border-2 border-eco-200 bg-white p-5 shadow-xl sm:p-8">
        <div className="mb-6 text-center">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Comprobante de solicitud</span>
          <h1 className="mt-1 break-all text-xl font-extrabold text-slate-900">{request.id || 'Identificador no disponible'}</h1>
          <p className="mt-1 text-xs text-slate-500">{request.date ? `${request.date} (Hora Bolivia)` : 'Fecha no disponible'}</p>
        </div>

        {request.photoUrl && (
          <div className="mb-4 aspect-video w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
            <img src={request.photoUrl} alt="Fotografía del material" className="h-full w-full object-cover" />
          </div>
        )}

        <dl className="mb-4 grid gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-4 text-xs">
          <Row label="Nombre completo" value={request.fullName?.trim() || 'No disponible en solicitudes antiguas'} />
          <Row label="Teléfono" value={request.phone?.trim() || 'No disponible en solicitudes antiguas'} />
          <Row label="Material confirmado" value={request.material || 'No informado'} highlight />
          {corrected && <Row label="Material detectado originalmente" value={request.originalMaterial || 'No registrado'} />}
          <Row label="Peso declarado" value={request.quantityKg ? `${request.quantityKg} kg` : 'No informado'} highlight />
          <Row label="Agencia seleccionada" value={agency?.name || request.agency || 'No informada'} />
          {agency?.address && <Row label="Dirección" value={agency.address} />}
          {agency?.phone && <Row label="Contacto" value={agency.phone} />}
          {request.pricePerKg !== undefined && request.pricePerKg !== null && (
            <Row label="Precio por kilogramo" value={`${request.pricePerKg.toFixed(2)} BOB/kg`} />
          )}
          {request.pricePerKg === null && <Row label="Precio por kilogramo" value="No informado" />}
          {request.estimatedTotal !== undefined && request.estimatedTotal !== null && (
            <Row label="Importe estimado" value={`${request.estimatedTotal.toFixed(2)} BOB`} highlight />
          )}
          {request.estimatedTotal === null && <Row label="Importe estimado" value="No disponible sin precio informado" />}
          <Row label="Estado" value={statusLabel} />
          {request.notes && (
            <div className="pt-1">
              <dt className="mb-1 text-slate-500">Notas:</dt>
              <dd className="rounded border border-slate-200 bg-white p-2 text-slate-700">“{request.notes}”</dd>
            </div>
          )}
        </dl>

        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
          Advertencia: las agencias, precios y contactos actuales son demostrativos y deben verificarse. EcoCircular no confirma que la agencia haya recibido, aceptado o retirado esta solicitud.
        </p>

        <div className="receipt-actions flex flex-col gap-2 sm:flex-row">
          {onGoHome && <button type="button" onClick={onGoHome} className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-xs font-bold text-slate-700">Volver al inicio</button>}
          <button type="button" onClick={onViewHistory} className="flex-1 rounded-xl bg-eco-600 px-4 py-3 text-xs font-bold text-white">Ir al historial</button>
          <button type="button" onClick={() => window.print()} className="rounded-xl bg-slate-100 px-4 py-3 text-xs font-bold text-slate-700">Imprimir / Guardar PDF</button>
        </div>
      </section>
    </div>
  );
}

function Row({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex justify-between gap-4 border-b border-slate-200/60 pb-1.5">
      <dt className="text-slate-500">{label}:</dt>
      <dd className={`text-right font-bold ${highlight ? 'text-eco-700' : 'text-slate-900'}`}>{value}</dd>
    </div>
  );
}
