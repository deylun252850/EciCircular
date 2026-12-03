export type View =
  | 'home'
  | 'scanner'
  | 'agencies'
  | 'guide'
  | 'requests'
  | 'create-request'
  | 'receipt';

export type AgencyVerificationStatus = 'demo' | 'unverified' | 'verified';

export interface AgencyMaterialRequirement {
  materialId: string;
  label: string;
  pricePerKg: number | null;
  minimumKg: number;
  currency: 'BOB';
  observations?: string;
}

export interface Agency {
  id: string;
  name: string;
  description: string;
  city: string;
  zone?: string;
  address?: string;
  phone?: string;
  whatsapp?: string;
  schedule?: string;
  verificationStatus: AgencyVerificationStatus;
  materials: AgencyMaterialRequirement[];
  serviceType?: string;
  observations?: string;
}

export type AnalysisStatus = 'identified' | 'uncertain' | 'not_recyclable' | 'not_relevant' | 'poor_image' | 'error';

/**
 * Condiciones observables de un residuo. Es un conjunto cerrado: la IA debe
 * elegir solo las que pueda sustentar con la fotografía.
 */
export type ReuseConditionId =
  | 'clean'
  | 'dirty'
  | 'intact'
  | 'deformed'
  | 'crushed'
  | 'cracked'
  | 'broken'
  | 'deteriorated'
  | 'wet'
  | 'dry'
  | 'undetermined';

export type ReuseAdequacyStatus = 'suitable' | 'limited' | 'not_recommended';

export type ReuseConditionConfidence = 'alta' | 'media' | 'baja';

export type AiReuseDifficulty = 'sencilla' | 'media' | 'alta';

export interface ReuseConditionAssessment {
  visibleConditions: ReuseConditionId[];
  /** Observaciones visibles y concretas, no conclusiones de seguridad. */
  observations: string[];
  /** Condiciones que una fotografía no permite verificar. */
  unverifiableConditions: string[];
  confidence: ReuseConditionConfidence | null;
}

export interface ReuseAssessment {
  status: ReuseAdequacyStatus;
  reason: string;
  limitations: string[];
}

export interface AiReuseRecommendation {
  title: string;
  description: string;
  suitabilityReason: string;
  materials: string[];
  difficulty: AiReuseDifficulty;
  steps: string[];
  safetyNotes: string[];
  /** Objeto principal al que EcoCircular vincula la recomendación. */
  object: string | null;
  /** Material principal al que EcoCircular vincula la recomendación. */
  material: string | null;
}

export interface WasteObjectAnalysis {
  object: string | null;
  material: string | null;
  evidence: string | null;
  resinCode: string | null;
  visibleCondition: string | null;
  recyclable: boolean;
}

export interface WasteAnalysis {
  status: AnalysisStatus;
  items?: WasteObjectAnalysis[];
  object: string | null;
  material: string | null;
  specific: string | null;
  resinCode: string | null;
  visibleCondition: string | null;
  confidence: string | null;
  recyclable: boolean;
  explanation: string;
  recommendations: string[];
  reuseIdeas: string[];
  /** Evaluación estructurada del estado observable del objeto principal. */
  reuseConditions?: ReuseConditionAssessment;
  /** Idoneidad general del objeto principal para reutilización. */
  reuseAssessment?: ReuseAssessment;
  /** Hasta tres recomendaciones personalizadas y validadas por EcoCircular. */
  reuseRecommendations?: AiReuseRecommendation[];
  warnings: string[];
  preparation?: string;
  reuse?: string;
  precautions?: string;
  disposal?: string;
  environmentalImpact?: string;
  isDemo?: boolean;
  demoNote?: string;
}

export interface WasteSample {
  id: string;
  name: string;
  imageUrl: string;
  analysis: Omit<WasteAnalysis, 'isDemo' | 'demoNote'>;
}

export type RequestStatus = 'Pendiente' | 'Recibida' | 'Atendida';

export interface RecyclingRequest {
  id: string;
  date: string;
  material: string;
  quantityKg: string;
  agency: string;
  status: RequestStatus;
  photoUrl: string;
  notes: string;
  fullName?: string;
  phone?: string;
  materialId?: string;
  agencyId?: string;
  pricePerKg?: number | null;
  estimatedTotal?: number | null;
  classificationOrigin?: 'scanner' | 'manual';
  operationId?: string;
  originalMaterial?: string;
  originalMaterialId?: string;
  isDraft?: false;
  receiptAccess?: {
    token: string;
    expiresAt: string;
  };
}

export interface RequestFormValues {
  material: string;
  materialId: string;
  analysisMaterialId?: string;
  fullName: string;
  phone: string;
  quantityKg: string;
  agencyId: string;
  notes: string;
  operationId?: string;
  photoUrl: string;
  draftId?: string;
  originalMaterial?: string;
}

export interface RequestDraft {
  id: string;
  createdAt: string;
  updatedAt: string;
  values: RequestDraftValues;
}

export interface RequestDraftValues {
  material: string;
  materialId: string;
  analysisMaterialId?: string;
  quantityKg: string;
  agencyId: string;
  notes: string;
}
