import type {
  AiReuseDifficulty,
  AiReuseRecommendation,
  ReuseAdequacyStatus,
  ReuseAssessment,
  ReuseConditionAssessment,
  ReuseConditionConfidence,
  ReuseConditionId,
} from '../types/index';

export const REUSE_CONDITION_IDS: readonly ReuseConditionId[];
export const REUSE_CONDITION_LABELS: Readonly<Record<ReuseConditionId, string>>;
export const REUSE_ADEQUACY_STATUSES: readonly ReuseAdequacyStatus[];
export const REUSE_DIFFICULTIES: readonly AiReuseDifficulty[];
export const REUSE_CONFIDENCE_LEVELS: readonly ReuseConditionConfidence[];
export const MAX_REUSE_RECOMMENDATIONS: number;

export const REUSE_LIMITS: Readonly<{
  title: number;
  description: number;
  suitabilityReason: number;
  material: number;
  materials: number;
  step: number;
  steps: number;
  safetyNote: number;
  safetyNotes: number;
  observation: number;
  observations: number;
  unverifiableCondition: number;
  unverifiableConditions: number;
  limitation: number;
  limitations: number;
  assessmentReason: number;
  conditions: number;
  recommendationCandidates: number;
  object: number;
  reuseIdea: number;
  reuseIdeas: number;
}>;

export interface ReusePayloadContext {
  object?: string | null;
  material?: string | null;
  materialId?: string | null;
}

export interface SanitizedReusePayload {
  reuseIdeas: string[];
  reuseConditions?: ReuseConditionAssessment;
  reuseAssessment?: ReuseAssessment;
  reuseRecommendations: AiReuseRecommendation[];
}

export function sanitizeVisibleConditions(
  value: unknown,
  options?: { maxItems?: number },
): ReuseConditionId[];

export function sanitizeConditionAssessment(value: unknown): ReuseConditionAssessment | undefined;

export function sanitizeReuseAssessment(value: unknown): ReuseAssessment | undefined;

export function sanitizeReuseRecommendations(
  value: unknown,
  context?: ReusePayloadContext,
): AiReuseRecommendation[];

export function sanitizeReuseIdeas(value: unknown): string[];

export function sanitizeReusePayload(
  value: unknown,
  context?: ReusePayloadContext,
): SanitizedReusePayload;
