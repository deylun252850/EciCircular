import type { ReuseConditionId, WasteAnalysis } from '../types';

export interface ReusePresentation {
  hasPersonalizedRecommendations: boolean;
  notRecommended: boolean;
  /** Muestra el catálogo estático solo como respaldo general. */
  showsStaticCatalog: boolean;
  /** El catálogo se oculta por una condición visible incompatible. */
  catalogBlockedByCondition: boolean;
}

/**
 * Condiciones que hacen inseguro o inadecuado mostrar el catálogo general de
 * respaldo. Se aplica solo cuando la IA no devolvió una evaluación utilizable;
 * si la IA evaluó el objeto, su veredicto tiene prioridad.
 */
const INCOMPATIBLE_CONDITIONS: Readonly<Record<string, readonly ReuseConditionId[]>> = {
  plastic: ['crushed', 'deformed'],
  'paper-cardboard': ['wet', 'deteriorated'],
  glass: ['cracked', 'broken'],
  organic: ['deteriorated'],
};

export function getReusePresentation(
  analysis: Pick<WasteAnalysis, 'reuseRecommendations' | 'reuseAssessment' | 'reuseConditions'> | null | undefined,
  materialId: string | null,
): ReusePresentation {
  const hasPersonalizedRecommendations = (analysis?.reuseRecommendations?.length ?? 0) > 0;
  const notRecommended = analysis?.reuseAssessment?.status === 'not_recommended';
  const visibleConditions = analysis?.reuseConditions?.visibleConditions ?? [];
  const incompatible = materialId ? INCOMPATIBLE_CONDITIONS[materialId] ?? [] : [];
  const catalogBlockedByCondition = incompatible.some((condition) => visibleConditions.includes(condition));

  return {
    hasPersonalizedRecommendations,
    notRecommended,
    showsStaticCatalog: Boolean(materialId)
      && !hasPersonalizedRecommendations
      && !notRecommended
      && !catalogBlockedByCondition,
    catalogBlockedByCondition,
  };
}
