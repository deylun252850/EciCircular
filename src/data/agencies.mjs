export const MATERIAL_IDS = Object.freeze([
  'plastic',
  'paper-cardboard',
  'glass',
  'metal',
  'electronic',
  'organic',
]);

export const agencies = [
  {
    id: 'ag-1',
    name: 'Recicladora Illimani Verde',
    description: 'Centro de acopio demostrativo para residuos comunes.',
    city: 'La Paz',
    zone: 'Sopocachi / Cotahuma',
    address: 'Av. Mario Mercado N° 1420',
    phone: '+591 71542890',
    whatsapp: '59171542890',
    schedule: 'Lun a Vie: 08:30 - 17:00 | Sáb: 08:30 - 13:00',
    verificationStatus: 'demo',
    serviceType: 'Recepción en planta y Recojo programado',
    observations: 'Datos y precios demostrativos. No representan una operación comercial real.',
    materials: [
      { materialId: 'plastic', label: 'Plástico (PET)', pricePerKg: 2.8, minimumKg: 5, currency: 'BOB', observations: 'Precio demostrativo.' },
      { materialId: 'paper-cardboard', label: 'Cartón', pricePerKg: 1.2, minimumKg: 5, currency: 'BOB', observations: 'Precio demostrativo.' },
      { materialId: 'metal', label: 'Aluminio', pricePerKg: 8.5, minimumKg: 5, currency: 'BOB', observations: 'Precio demostrativo.' },
    ],
  },
  {
    id: 'ag-2',
    name: 'EcoValle Soluciones Limpias',
    description: 'Punto demostrativo de recepción para vidrio y residuos orgánicos.',
    city: 'Cochabamba',
    zone: 'Zona Norte / Cala Cala',
    address: 'Calle Teófilo Vargas N° 380',
    phone: '+591 79781234',
    whatsapp: '59179781234',
    schedule: 'Lun a Sáb: 08:00 - 16:30',
    verificationStatus: 'demo',
    serviceType: 'Recepción en planta',
    observations: 'Datos y precios demostrativos. No representan una operación comercial real.',
    materials: [
      { materialId: 'glass', label: 'Vidrio entero', pricePerKg: 0.7, minimumKg: 3, currency: 'BOB', observations: 'Precio demostrativo.' },
      { materialId: 'organic', label: 'Compostable', pricePerKg: 0, minimumKg: 3, currency: 'BOB', observations: 'Gratuito / intercambio por abono, según información demostrativa.' },
      { materialId: 'paper-cardboard', label: 'Papel y Cartón', pricePerKg: null, minimumKg: 3, currency: 'BOB', observations: 'Aceptado en el prototipo; precio no informado.' },
    ],
  },
  {
    id: 'ag-3',
    name: 'Metales & Residuos del Oriente',
    description: 'Centro demostrativo orientado a metales y residuos electrónicos.',
    city: 'Santa Cruz',
    zone: 'Parque Industrial / 4to Anillo',
    address: 'PI-27 Manzano 12, Galpón 4',
    phone: '+591 76098765',
    whatsapp: '59176098765',
    schedule: 'Lun a Vie: 07:30 - 18:00',
    verificationStatus: 'demo',
    serviceType: 'Recepción a granel y recojo industrial',
    observations: 'Datos y precios demostrativos. No representan una operación comercial real.',
    materials: [
      { materialId: 'metal', label: 'Cobre y chatarra', pricePerKg: 1.5, minimumKg: 10, currency: 'BOB', observations: 'Se conserva el precio base demostrativo de chatarra; el cobre tenía una referencia de 42 Bs/kg.' },
      { materialId: 'electronic', label: 'Electrónico (RAEE)', pricePerKg: null, minimumKg: 10, currency: 'BOB', observations: 'Aceptado en el prototipo; precio no informado.' },
      { materialId: 'plastic', label: 'Plástico', pricePerKg: null, minimumKg: 10, currency: 'BOB', observations: 'Aceptado en el prototipo; precio no informado.' },
    ],
  },
  {
    id: 'ag-4',
    name: 'Punto Verde Alto Andino',
    description: 'Centro demostrativo de acopio para plásticos y papel.',
    city: 'El Alto',
    zone: 'Villa Adela / Cruce Viacha',
    address: 'Av. Bolivia N° 905',
    phone: '+591 72019283',
    whatsapp: '59172019283',
    schedule: 'Lun a Sáb: 08:00 - 18:00',
    verificationStatus: 'demo',
    serviceType: 'Recepción en centro de acopio',
    observations: 'Datos y precios demostrativos. No representan una operación comercial real.',
    materials: [
      { materialId: 'plastic', label: 'PET cristal', pricePerKg: 2.9, minimumKg: 2, currency: 'BOB', observations: 'Precio demostrativo.' },
      { materialId: 'paper-cardboard', label: 'Papel bond blanco', pricePerKg: 1.8, minimumKg: 2, currency: 'BOB', observations: 'Precio demostrativo.' },
      { materialId: 'electronic', label: 'Electrónico (RAEE)', pricePerKg: null, minimumKg: 2, currency: 'BOB', observations: 'Aceptado en el prototipo; precio no informado.' },
    ],
  },
];

export const cities = Object.freeze([...new Set(agencies.map((agency) => agency.city))]);

export const materials = Object.freeze([
  { id: 'plastic', label: 'Plástico' },
  { id: 'paper-cardboard', label: 'Papel y Cartón' },
  { id: 'glass', label: 'Vidrio' },
  { id: 'metal', label: 'Metal' },
  { id: 'electronic', label: 'Electrónico (RAEE)' },
  { id: 'organic', label: 'Orgánico' },
]);

export function validateAgencyData(value) {
  const errors = [];
  if (!Array.isArray(value)) return ['La lista de agencias debe ser un arreglo.'];

  const agencyIds = new Set();
  for (const agency of value) {
    if (!agency || typeof agency !== 'object') {
      errors.push('Existe una agencia inválida.');
      continue;
    }
    if (!agency.id || typeof agency.id !== 'string') errors.push('Una agencia no tiene identificador válido.');
    else if (agencyIds.has(agency.id)) errors.push(`Identificador duplicado: ${agency.id}`);
    else agencyIds.add(agency.id);

    if (!agency.name || typeof agency.name !== 'string') errors.push(`La agencia ${agency.id || 'sin id'} no tiene nombre.`);
    if (!agency.city || typeof agency.city !== 'string') errors.push(`La agencia ${agency.id || 'sin id'} no tiene ciudad.`);
    if (!['demo', 'unverified', 'verified'].includes(agency.verificationStatus)) {
      errors.push(`Estado de verificación inválido: ${agency.id}`);
    }
    if (!Array.isArray(agency.materials)) {
      errors.push(`La agencia ${agency.id} no tiene una lista de materiales.`);
      continue;
    }

    const materialIds = new Set();
    for (const requirement of agency.materials) {
      if (!requirement || typeof requirement !== 'object') {
        errors.push(`Requisito inválido en ${agency.id}`);
        continue;
      }
      if (!MATERIAL_IDS.includes(requirement.materialId)) {
        errors.push(`Material desconocido: ${requirement.materialId}`);
      }
      if (materialIds.has(requirement.materialId)) {
        errors.push(`Material duplicado ${requirement.materialId} en ${agency.id}`);
      } else {
        materialIds.add(requirement.materialId);
      }
      if (!Number.isFinite(requirement.minimumKg) || requirement.minimumKg <= 0) {
        errors.push(`Peso mínimo inválido para ${requirement.materialId} en ${agency.id}`);
      }
      if (requirement.pricePerKg !== null &&
        (!Number.isFinite(requirement.pricePerKg) || requirement.pricePerKg < 0)) {
        errors.push(`Precio inválido para ${requirement.materialId} en ${agency.id}`);
      }
      if (requirement.currency !== 'BOB') {
        errors.push(`Moneda inválida para ${requirement.materialId} en ${agency.id}`);
      }
    }
  }
  return errors;
}

export function getAgencyMaterialRequirements(agency) {
  return agency?.materials ?? [];
}

export function getAgencyRequirement(agency, materialId) {
  return agency?.materials?.find((requirement) => requirement.materialId === materialId);
}

const MATERIAL_RULES = [
  [/pet|plástico|plastico|polietileno/, 'plastic'],
  [/cartón|carton|papel|bond|corrugado/, 'paper-cardboard'],
  [/vidrio|cristal/, 'glass'],
  [/metálico|metálica|metalico|metalica|metal|aluminio|cobre|chatarra/, 'metal'],
  [/electrón|electron|batería|bateria|raee/, 'electronic'],
  [/orgánico|organico|compost|residuo org/, 'organic'],
];

function firstMaterialIn(text) {
  let first = null;
  for (const [pattern, id] of MATERIAL_RULES) {
    const index = text.search(pattern);
    if (index !== -1 && (!first || index < first.index)) first = { id, index };
  }
  return first;
}

export function inferMaterialId(materialText) {
  const text = String(materialText || '').toLowerCase();
  const bottleIndex = text.search(/botella/);

  // El material declarado junto al objeto prevalece sobre componentes posteriores.
  const declared = text.match(
    /(?:botellas?|frascos?|latas?|cajas?)[\s-]+(?:de[\s-]+)?(?!con\b|y\b)([^,;]+?)(?=[\s-]+(?:con|y)\b|$|[;,])/,
  )?.[1];
  if (declared) {
    const material = firstMaterialIn(declared);
    if (material) return material.id;
  }

  // "Vidrio — Botella": el material aparece antes que el objeto.
  const material = firstMaterialIn(text);
  if (material && (bottleIndex === -1 || material.index < bottleIndex)) {
    return material.id;
  }

  // "Botella" sin material declarado: se conserva el respaldo histórico.
  return bottleIndex === -1 ? null : 'plastic';
}

export function evaluateAgencies(materialId, weightKg) {
  const weight = Number(weightKg);
  if (!materialId || !Number.isFinite(weight) || weight <= 0) {
    return { eligible: [], ineligible: agencies.map((agency) => ({
      agency,
      reason: 'Datos insuficientes para evaluar esta agencia.',
      missingKg: null,
    })) };
  }

  const eligible = [];
  const ineligible = [];
  for (const agency of agencies) {
    const requirement = getAgencyRequirement(agency, materialId);
    if (!requirement) {
      ineligible.push({ agency, reason: 'No acepta el material seleccionado.', missingKg: null });
      continue;
    }
    const missingKg = Math.max(0, requirement.minimumKg - weight);
    if (missingKg > 0) {
      ineligible.push({
        agency,
        reason: `El peso declarado no alcanza el mínimo para este material.`,
        missingKg,
      });
      continue;
    }
    eligible.push({
      agency,
      requirement,
      estimatedTotal: requirement.pricePerKg === null
        ? null
        : Math.round(weight * requirement.pricePerKg * 100) / 100,
    });
  }
  return { eligible, ineligible };
}
