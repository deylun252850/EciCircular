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
  verificationStatus: 'demo' | 'unverified' | 'verified';
  materials: AgencyMaterialRequirement[];
  serviceType?: string;
  observations?: string;
}

export const MATERIAL_IDS: readonly string[];
export const agencies: Agency[];
export const cities: readonly string[];
export const materials: readonly { id: string; label: string }[];
export function validateAgencyData(value: unknown): string[];
export function getAgencyMaterialRequirements(agency: Agency): AgencyMaterialRequirement[];
export function getAgencyRequirement(agency: Agency, materialId: string): AgencyMaterialRequirement | undefined;
export function inferMaterialId(materialText: string): string | null;
export function evaluateAgencies(materialId: string, weightKg: number): {
  eligible: { agency: Agency; requirement: AgencyMaterialRequirement; estimatedTotal: number | null }[];
  ineligible: { agency: Agency; reason: string; missingKg: number | null }[];
};
