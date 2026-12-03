import { REUSE_CONDITION_LABELS } from '../../services/reuseContract.mjs';
import type {
  AiReuseRecommendation,
  ReuseAssessment,
  ReuseConditionAssessment,
  ReuseConditionConfidence,
  WasteAnalysis,
} from '../../types';

const difficultyStyles: Record<AiReuseRecommendation['difficulty'], string> = {
  sencilla: 'border-eco-200 bg-eco-50 text-eco-800',
  media: 'border-amber-200 bg-amber-50 text-amber-800',
  alta: 'border-rose-200 bg-rose-50 text-rose-800',
};

const difficultyLabels: Record<AiReuseRecommendation['difficulty'], string> = {
  sencilla: 'Sencilla',
  media: 'Media',
  alta: 'Alta',
};

const assessmentStyles: Record<ReuseAssessment['status'], { label: string; container: string; badge: string }> = {
  suitable: {
    label: 'Adecuado para reutilizar',
    container: 'border-eco-200 bg-eco-50 text-eco-900',
    badge: 'border-eco-300 bg-white text-eco-800',
  },
  limited: {
    label: 'Reutilización con limitaciones',
    container: 'border-amber-200 bg-amber-50 text-amber-900',
    badge: 'border-amber-300 bg-white text-amber-800',
  },
  not_recommended: {
    label: 'No recomendado para reutilizar',
    container: 'border-rose-200 bg-rose-50 text-rose-900',
    badge: 'border-rose-300 bg-white text-rose-800',
  },
};

const confidenceLabels: Record<ReuseConditionConfidence, string> = {
  alta: 'Confianza alta',
  media: 'Confianza media',
  baja: 'Confianza baja',
};

interface ReuseRecommendationsProps {
  analysis: WasteAnalysis;
}

/**
 * Recomendaciones personalizadas de la IA. EcoCircular ya validó y acotó los
 * datos; este componente solo los presenta y nunca interpreta HTML o código.
 */
export function ReuseRecommendations({ analysis }: ReuseRecommendationsProps) {
  const conditions = analysis.reuseConditions;
  const assessment = analysis.reuseAssessment;
  const recommendations = analysis.reuseRecommendations ?? [];

  if (!conditions && !assessment && recommendations.length === 0) return null;

  const assessmentStyle = assessment ? assessmentStyles[assessment.status] : null;

  return (
    <section aria-labelledby="reuse-recommendations-title" className="space-y-3">
      <div>
        <h3 id="reuse-recommendations-title" className="flex items-center gap-1.5 font-bold text-slate-800">✨ Recomendaciones personalizadas (IA)</h3>
        <p className="mt-1 text-[11px] leading-snug text-slate-500">
          Sugerencias para el objeto principal según su estado visible. EcoCircular valida su estructura y limita su contenido; no sustituyen una revisión de seguridad.
        </p>
      </div>

      {assessment && assessmentStyle && (
        <div role="status" className={`rounded-xl border p-3 text-xs ${assessmentStyle.container}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${assessmentStyle.badge}`}>{assessmentStyle.label}</span>
            <span className="font-bold">Idoneidad de reutilización</span>
          </div>
          <p className="mt-1.5 break-words leading-relaxed">{assessment.reason}</p>
          {assessment.limitations.length > 0 && (
            <div className="mt-2">
              <p className="font-bold">Limitaciones observadas</p>
              <ul className="ml-4 mt-0.5 list-disc space-y-0.5">
                {assessment.limitations.map((limitation) => <li key={limitation} className="break-words">{limitation}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}

      {conditions && <ConditionPanel conditions={conditions} />}

      {recommendations.length > 0 ? (
        <div className="space-y-3">
          {recommendations.map((recommendation, index) => (
            <RecommendationCard key={`${recommendation.title}-${index}`} recommendation={recommendation} />
          ))}
        </div>
      ) : (
        assessment?.status !== 'not_recommended' && (
          <p className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] leading-snug text-slate-600">
            La IA no generó recomendaciones personalizadas válidas para este estado. Si corresponde, abajo se muestra el catálogo general de respaldo.
          </p>
        )
      )}
    </section>
  );
}

function ConditionPanel({ conditions }: { conditions: ReuseConditionAssessment }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold text-slate-800">Estado observado del objeto principal</p>
        {conditions.confidence && (
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
            {confidenceLabels[conditions.confidence]}
          </span>
        )}
      </div>
      {conditions.visibleConditions.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {conditions.visibleConditions.map((condition) => (
            <li key={condition} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
              {REUSE_CONDITION_LABELS[condition]}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-slate-500">No se registraron condiciones visibles concretas.</p>
      )}
      {conditions.observations.length > 0 && <TextList title="Observaciones visibles" items={conditions.observations} />}
      {conditions.unverifiableConditions.length > 0 && (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
          <p className="font-bold">No verificable con una fotografía</p>
          <ul className="ml-4 mt-0.5 list-disc space-y-0.5">
            {conditions.unverifiableConditions.map((condition) => <li key={condition} className="break-words">{condition}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function TextList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="mt-2">
      <p className="font-bold text-slate-700">{title}</p>
      <ul className="ml-4 mt-0.5 list-disc space-y-0.5 text-slate-600">
        {items.map((item) => <li key={item} className="break-words">{item}</li>)}
      </ul>
    </div>
  );
}

function RecommendationCard({ recommendation }: { recommendation: AiReuseRecommendation }) {
  return (
    <article className="overflow-hidden rounded-xl border border-eco-200 bg-white shadow-sm">
      <div className="space-y-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <h4 className="min-w-0 break-words text-sm font-bold leading-snug text-slate-900">{recommendation.title}</h4>
          <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${difficultyStyles[recommendation.difficulty]}`}>
            {difficultyLabels[recommendation.difficulty]}
          </span>
        </div>
        <p className="break-words text-xs leading-relaxed text-slate-600">{recommendation.description}</p>
        <div className="rounded-lg border border-eco-100 bg-eco-50/70 p-2 text-[11px] leading-snug text-eco-900">
          <span className="font-bold">Motivo de idoneidad: </span>
          <span className="break-words">{recommendation.suitabilityReason}</span>
        </div>
        {(recommendation.object || recommendation.material) && (
          <p className="text-[10px] font-semibold text-slate-500">
            Vinculado a: {recommendation.object ?? 'objeto principal'}{recommendation.material ? ` · ${recommendation.material}` : ''}
          </p>
        )}
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] leading-snug text-amber-900">
          <p className="font-bold">⚠️ Precauciones</p>
          <ul className="ml-4 mt-0.5 list-disc space-y-0.5">
            {recommendation.safetyNotes.map((note) => <li key={note} className="break-words">{note}</li>)}
          </ul>
        </div>
        <details className="group border-t border-slate-100 pt-2">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-1 py-1.5 text-xs font-bold text-eco-800 hover:bg-eco-50 [&::-webkit-details-marker]:hidden">
            <span>Materiales y pasos</span>
            <span aria-hidden="true" className="text-[10px] transition-transform group-open:rotate-180">▼</span>
          </summary>
          <div className="mt-2 space-y-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Materiales necesarios</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {recommendation.materials.map((material) => (
                  <li key={material} className="break-words rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700">{material}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Pasos</p>
              <ol className="ml-4 mt-1 list-decimal space-y-1 text-xs leading-relaxed text-slate-700">
                {recommendation.steps.map((step, index) => (
                  <li key={`${recommendation.title}-step-${index}`} className="break-words">{step}</li>
                ))}
              </ol>
            </div>
          </div>
        </details>
      </div>
    </article>
  );
}
