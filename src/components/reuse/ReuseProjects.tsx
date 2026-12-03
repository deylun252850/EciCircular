import { useState } from 'react';
import { getReuseProjects, type ReuseProject } from '../../data/reuseProjects';

const difficultyStyles: Record<ReuseProject['difficulty'], string> = {
  Fácil: 'border-eco-200 bg-eco-50 text-eco-800',
  Media: 'border-amber-200 bg-amber-50 text-amber-800',
  Avanzada: 'border-rose-200 bg-rose-50 text-rose-800',
};

interface ReuseProjectsProps {
  materialId: string | null;
  /** Identidad del análisis: permite reintentar una imagen que falló antes. */
  resetKey?: unknown;
}

/**
 * Catálogo estático de proyectos. Solo recibe el `materialId` inferido del
 * análisis; no lee ni interpreta los textos libres devueltos por Gemini.
 */
export function ReuseProjects({ materialId, resetKey }: ReuseProjectsProps) {
  const projects = getReuseProjects(materialId);
  if (projects.length === 0) return null;

  return (
    <section aria-labelledby="reuse-projects-title" className="space-y-3">
      <div>
        <h3 id="reuse-projects-title" className="flex items-center gap-1.5 font-bold text-slate-800">🧰 Catálogo de respaldo</h3>
        <p className="mt-1 text-[11px] leading-snug text-slate-500">Proyectos generales por material. No son recomendaciones personalizadas de la IA y pueden no ajustarse al estado observado.</p>
      </div>
      <div className="space-y-3">
        {projects.map((project) => <ReuseProjectCard key={project.id} project={project} resetKey={resetKey} />)}
      </div>
    </section>
  );
}

function ReuseProjectCard({ project, resetKey }: { project: ReuseProject; resetKey: unknown }) {
  return (
    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <ProjectImage project={project} resetKey={resetKey} />
      <div className="space-y-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <h4 className="text-sm font-bold leading-snug text-slate-900">{project.title}</h4>
          <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${difficultyStyles[project.difficulty]}`}>{project.difficulty}</span>
        </div>
        <p className="text-xs leading-relaxed text-slate-600">{project.description}</p>
        {project.safetyNote && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] leading-snug text-amber-900">⚠️ {project.safetyNote}</p>
        )}
        <details className="group border-t border-slate-100 pt-2">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-1 py-1.5 text-xs font-bold text-eco-800 hover:bg-eco-50 [&::-webkit-details-marker]:hidden">
            <span>Materiales y pasos</span>
            <span aria-hidden="true" className="text-[10px] transition-transform group-open:rotate-180">▼</span>
          </summary>
          <div className="mt-2 space-y-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Materiales necesarios</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {project.materials.map((material) => (
                  <li key={material} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700">{material}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Pasos</p>
              <ol className="ml-4 mt-1 list-decimal space-y-1 text-xs leading-relaxed text-slate-700">
                {project.steps.map((step, index) => <li key={`${project.id}-step-${index}`}>{step}</li>)}
              </ol>
            </div>
          </div>
        </details>
      </div>
    </article>
  );
}

function ProjectImage({ project, resetKey }: { project: ReuseProject; resetKey: unknown }) {
  const [state, setState] = useState<{ resetKey: unknown; failed: boolean }>({ resetKey, failed: false });

  if (state.resetKey !== resetKey) {
    setState({ resetKey, failed: false });
  }

  const failed = state.resetKey === resetKey ? state.failed : false;

  if (!project.image || failed) {
    return (
      <div className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-slate-100 via-slate-50 to-eco-50 px-4 text-center">
        <span aria-hidden="true" className="text-2xl">📷</span>
        <span className="text-[11px] font-semibold text-slate-600">{failed ? 'Imagen no disponible' : 'Fotografía del resultado pendiente'}</span>
        <span className="text-[10px] leading-snug text-slate-500">{failed ? 'Puedes consultar los materiales y los pasos del proyecto.' : 'Mientras tanto, consulta los materiales y los pasos.'}</span>
      </div>
    );
  }

  return (
    <>
      <img
        src={project.image}
        alt={project.imageAlt}
        loading="lazy"
        decoding="async"
        width={800}
        height={500}
        onError={() => setState((previous) => (previous.resetKey === resetKey ? { ...previous, failed: true } : previous))}
        className="aspect-[16/10] w-full object-cover"
      />
      {project.imageCredit && <p className="bg-slate-50 px-3 py-1 text-[9px] leading-snug text-slate-500">{project.imageCredit}</p>}
    </>
  );
}
