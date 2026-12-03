import { useMemo, useState } from 'react';
import { agencies, cities, materials } from '../data/agencies';
import type { Agency } from '../types';

export function AgenciesPage({ onSelectAgency }: { onSelectAgency: (agency: Agency) => void }) {
  const [city, setCity] = useState('Todas');
  const [material, setMaterial] = useState('Todos');
  const [search, setSearch] = useState('');
  const visibleAgencies = useMemo(() => agencies.filter((agency) =>
    (city === 'Todas' || agency.city === city) &&
    (material === 'Todos' || agency.materials.some((requirement) => requirement.materialId === material)) &&
    [agency.name, agency.zone || '', agency.address || '', agency.description].some((text) => text.toLowerCase().includes(search.toLowerCase())),
  ), [city, material, search]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-8 space-y-4"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">Directorio de Agencias Recicladoras</h1><p className="text-sm text-slate-600">Centros de acopio demostrativos para compra y recepción de reciclables en Bolivia.</p></div><p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900">ℹ Datos, contactos y precios ficticios. Verifica cualquier información antes de acudir.</p></div>
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3">
          <label className="text-xs font-bold uppercase text-slate-600">Buscar por nombre o zona<input type="search" placeholder="Ej. Sopocachi, Illimani..." value={search} onChange={(event) => setSearch(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-normal normal-case text-slate-800 focus:outline-none focus:ring-2 focus:ring-eco-500" /></label>
          <label className="text-xs font-bold uppercase text-slate-600">Filtrar por ciudad<select value={city} onChange={(event) => setCity(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-normal normal-case text-slate-800 focus:outline-none focus:ring-2 focus:ring-eco-500"><option>Todas</option>{cities.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="text-xs font-bold uppercase text-slate-600">Tipo de material<select value={material} onChange={(event) => setMaterial(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-normal normal-case text-slate-800 focus:outline-none focus:ring-2 focus:ring-eco-500"><option value="Todos">Todos</option>{materials.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        </div>
      </div>
      {visibleAgencies.length === 0 ? <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">No hay agencias para esos filtros.</p> : <div className="grid gap-5 md:grid-cols-2">{visibleAgencies.map((agency) => <article key={agency.id} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-eco-300"><div>
        <div className="mb-2 flex items-start justify-between gap-2"><div><h2 className="font-bold text-slate-900">{agency.name}</h2><p className="mt-1 text-[11px] text-slate-500">{agency.description}</p></div><span className="whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold uppercase text-amber-800">{agency.verificationStatus === 'demo' ? 'Demostrativa' : agency.verificationStatus}</span></div>
        <p className="mb-1 text-xs text-slate-600">📍 {agency.city}{agency.zone ? ` — ${agency.zone}` : ''}</p>
        {agency.address && <p className="mb-3 text-xs text-slate-600">{agency.address}</p>}
        {agency.verificationStatus === 'demo' && <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">Información demostrativa: precios y contactos no deben considerarse reales.</p>}
        <div className="mb-3"><span className="mb-1.5 block text-[10px] font-bold uppercase text-slate-400">Materiales y requisitos</span><div className="space-y-2">{agency.materials.map((requirement) => <div key={requirement.materialId} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border border-slate-100 bg-slate-50 p-2 text-xs"><div><p className="font-bold text-slate-700">{requirement.label}</p><p className="text-[10px] text-slate-500">Mínimo: {requirement.minimumKg} kg</p>{requirement.observations && <p className="mt-0.5 text-[10px] text-slate-500">{requirement.observations}</p>}</div><p className="self-start whitespace-nowrap text-right font-bold text-eco-800">{requirement.pricePerKg === null ? 'Precio no informado' : `${requirement.pricePerKg.toFixed(2)} ${requirement.currency}/kg`}</p></div>)}</div></div>
        <div className="mb-4 space-y-1 text-[11px] text-slate-500">{agency.schedule && <p><strong>🕒 Horario:</strong> {agency.schedule}</p>}{agency.serviceType && <p><strong>🚚 Modalidad:</strong> {agency.serviceType}</p>}{agency.phone && <p><strong>📞 Contacto:</strong> {agency.phone}</p>}</div>
      </div><div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">{agency.whatsapp ? <a href={`https://wa.me/${agency.whatsapp}?text=${encodeURIComponent(`Hola ${agency.name}, vi su perfil demostrativo en EcoCircular y tengo material reciclable para entregar.`)}`} target="_blank" rel="noopener noreferrer" className="flex-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-center text-xs font-bold text-emerald-800 transition hover:bg-emerald-100">💬 WhatsApp {agency.verificationStatus === 'demo' ? '(demo)' : ''}</a> : null}{agency.phone ? <a href={`tel:${agency.phone.replace(/[\s-]/g, '')}`} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700">Llamar</a> : null}<button onClick={() => onSelectAgency(agency)} className="flex-1 rounded-xl bg-eco-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-eco-700">Enviar Solicitud</button></div></article>)}</div>}
    </div>
  );
}
