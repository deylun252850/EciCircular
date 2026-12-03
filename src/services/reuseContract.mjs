import { inferMaterialId } from '../data/agencies.mjs';

/**
 * Contrato cerrado para las recomendaciones de reutilización generadas por la
 * IA. Este módulo no ejecuta ni interpreta texto libre: solo recorta, valida y
 * normaliza datos antes de que lleguen a la interfaz.
 *
 * El backend y el frontend comparten estas funciones. El backend es la
 * autoridad; el frontend vuelve a sanear como defensa en profundidad.
 */

export const REUSE_CONDITION_IDS = Object.freeze([
  'clean',
  'dirty',
  'intact',
  'deformed',
  'crushed',
  'cracked',
  'broken',
  'deteriorated',
  'wet',
  'dry',
  'undetermined',
]);

export const REUSE_CONDITION_LABELS = Object.freeze({
  clean: 'Aparentemente limpio',
  dirty: 'Aparentemente sucio',
  intact: 'Intacto',
  deformed: 'Deformado',
  crushed: 'Aplastado',
  cracked: 'Agrietado',
  broken: 'Roto',
  deteriorated: 'Deteriorado',
  wet: 'Húmedo',
  dry: 'Seco',
  undetermined: 'Condición no determinable',
});

export const REUSE_ADEQUACY_STATUSES = Object.freeze(['suitable', 'limited', 'not_recommended']);
export const REUSE_DIFFICULTIES = Object.freeze(['sencilla', 'media', 'alta']);
export const REUSE_CONFIDENCE_LEVELS = Object.freeze(['alta', 'media', 'baja']);
export const MAX_REUSE_RECOMMENDATIONS = 3;

/** Límites de longitud y cantidad aplicados antes de devolver datos al cliente. */
export const REUSE_LIMITS = Object.freeze({
  title: 120,
  description: 400,
  suitabilityReason: 300,
  material: 80,
  materials: 8,
  step: 240,
  steps: 8,
  safetyNote: 240,
  safetyNotes: 6,
  observation: 200,
  observations: 6,
  unverifiableCondition: 200,
  unverifiableConditions: 6,
  limitation: 200,
  limitations: 6,
  assessmentReason: 400,
  conditions: 8,
  recommendationCandidates: 12,
  object: 160,
  reuseIdea: 160,
  reuseIdeas: 6,
});

const DEFAULT_ASSESSMENT_REASONS = Object.freeze({
  suitable: 'La IA consideró el objeto adecuado para reutilización, sin detallar el motivo.',
  limited: 'La IA indicó que la reutilización tiene limitaciones, sin detallar el motivo.',
  not_recommended: 'La IA indicó que no es recomendable reutilizar este objeto en las condiciones observadas.',
});

const CONFLICT_GROUPS = Object.freeze([
  { keep: ['cracked', 'broken', 'deformed', 'crushed', 'deteriorated'], remove: ['intact'] },
  { keep: ['wet'], remove: ['dry'] },
  { keep: ['dirty'], remove: ['clean'] },
]);

const CUTTING_TOOL_PATTERN = /\b(c[uú]ter|cutter|tijeras|sierra|taladro|navaja|bistur[ií]|cuchillo)\b/i;
const SUPERVISION_PATTERN = /supervisi[oó]n|adulto|adultos/i;
const CUTTING_SUPERVISION_NOTE = 'Si hay menores de edad o personas sin experiencia, un adulto debe supervisar o realizar los cortes con herramientas filosas.';

const DANGEROUS_PHYSICAL_ACTION_PATTERNS = [
  /(?:quemar|incinerar|prender(?:le)? fuego|exponer a(?:l)? fuego|calentar con llama).{0,60}\b(?:pl[aá]stico|plastico|pvc|pet|polietileno|bolsa)/i,
  /(?:derretir|fundir|derretimiento|fundici[oó]n).{0,50}\b(?:pl[aá]stico|plastico|pvc|pet|polietileno|bolsa)/i,
  /(?:calentar|calienta(?:r)?|caliente).{0,60}\b(?:pl[aá]stico|plastico|pvc|pet|polietileno|bolsa)\b.{0,60}\b(?:molde(?:ar|arlo)|dar(?:le)? forma|formarlo)/i,
  /(?:derretir|fundir|derretirlo|fundirlo).{0,50}\b(?:para molde(?:ar|arlo)|para dar(?:le)? forma)\b/i,
  /(?:usar|utilizar|aplicar|verter|a[nñ]adir|diluir|mezclar).{0,30}\b(?:lej[ií]a)\b/i,
  /(?:usar|utilizar|manipular|mezclar|combinar|verter|manejar).{0,50}\b(?:sustancias?|productos?|qu[ií]micos?).{0,30}\b(?:desconocidas?|desconocidos?|sin identificar|sin conocer)\b/i,
  /(?:mezclar|combinar|verter|a[nñ]adir|aplicar|diluir|neutralizar).{0,70}\b(?:sustancia[s]? (?:qu[ií]mica[s]? )?desconocida[s]?|qu[ií]mico desconocido|producto desconocido|solvente|[aá]cido|base corrosiva|lej[ií]a|pesticida)/i,
  /(?:abrir|abri(?:r|a|e)|abras|perforar|punzar|pinchar|desarmar|desmontar|golpear|calentar|quemar).{0,50}\b(?:bater[ií]a|bateria|celda|pila)/i,
  /(?:abrir|abri(?:r|a|e)|abras|perforar|desarmar|desmontar|puentear|soldar|calentar).{0,70}\b(?:dispositivo|cargador|componente[s]? electr[oó]nico[s]?|circuito|placa|televisor)/i,
  /\b(?:el\s+)?(?:pl[aá]stico|plastico|pvc|pet|polietileno|bolsa)\b.{0,60}\b(?:se puede|se debe|puede|debe|conviene)\s+(?:calentar|derretir|fundir|quemar)\b.{0,60}\b(?:molde(?:ar|arlo)|dar(?:le)? forma|formarlo)?/i,
  /\b(?:las?\s+)?(?:sustancias?|productos?|qu[ií]micos?).{0,30}\b(?:qu[ií]mica[s]?|desconocida[s]?|desconocidos?|sin identificar)\b.{0,60}\b(?:se puede|se deben|puede|pueden|deben|debe|conviene)\s+(?:mezclar|combinar|verter|manipular|aplicar)\b/i,
  /\b(?:la\s+)?(?:bater[ií]a|bateria|celda|pila)\b.{0,60}\b(?:se puede|se debe|puede|debe|conviene)\s+(?:abrir|perforar|desarmar|desmontar|calentar)\b/i,
];

const UNSAFE_MATERIAL_PATTERN =
  /(?:\b(?:bater[ií]as?|pilas?|solventes?|lej[ií]a|pesticidas?|sopletes?|soldadores?\s+el[eé]ctricos?|mecheros?)\b|(?:[aá]cido\s+(?:muri[aá]tico|clorh[ií]drico|corrosivo|de\s+bater[ií]a)|productos?\s+(?:qu[ií]micos?\s+)?.{0,20}desconocidos?|sustancias?\s+(?:qu[ií]micas?\s+)?.{0,20}desconocidas?))/i;

/**
 * Afirmaciones que una fotografía no puede sustentar. EcoCircular descarta la
 * recomendación completa en lugar de mostrarla: no se corrige ni se matiza el
 * texto de la IA.
 *
 * Una negación solo protege a la afirmación que tiene inmediatamente delante y
 * dentro de la misma cláusula ("no está desinfectada", "sin garantía de que esté
 * libre de contaminación"). No basta con que aparezca un "no" en cualquier parte
 * del texto: "no solo está desinfectada" o "no cabe duda de que está
 * desinfectada" siguen siendo afirmaciones inseguras.
 */
const UNSAFE_CLAIM_PATTERN = /desinfectad[oa]|esterilizad[oa]|sanitizad[oa]|libre de (?:contaminaci[oó]n|bacterias|g[eé]rmenes|suciedad|virus|hongos)|apt[oa] para (?:el )?(?:consumo|alimentos|bebidas|uso alimentario)|segur[oa] para (?:el )?(?:consumo|alimentos|beber|uso alimentario)|(?:resiste|soporta|resistir[aá]|soportar[aá]) (?:el )?(?:peso|m[aá]s de|hasta)|resistente a(?:l)?\s+(?:los\s+|las\s+)?(?:peso|impactos|golpes|cargas|ca[ií]das)/i;

/** Negación segura que debe cerrar la cláusula justo antes de la afirmación. */
const SAFE_NEGATION_PREFIX = /(?:\bno\s+hay\s+garant[ií]a\s+de\s+(?:que\s+)?(?:est[eé]|sea|quede)?\s*|\bno\s+se\s+puede\s+garantizar\s+que\s+(?:est[eé]|sea|quede)?\s*|\bno(?:\s+(?:est[aá]|es|son|queda|quedan|se\s+ha|se\s+han|ha\s+sido|han\s+sido))?\s+(?:(?:del\s+todo|completamente|necesariamente|totalmente)\s+)?|\bsin\s+(?:(?:garant[ií]a\s+de\s+(?:que\s+)?)?(?:est[eé]|sea|quede)?\s*|(?:estar|ser|quedar)\s+)?)$/i;

function clauseBefore(text, index) {
  const before = text.slice(0, index);
  const boundary = Math.max(
    before.lastIndexOf('.'),
    before.lastIndexOf(','),
    before.lastIndexOf(';'),
    before.lastIndexOf(':'),
    before.lastIndexOf('!'),
    before.lastIndexOf('?'),
    before.lastIndexOf('\n'),
  );
  return before.slice(boundary + 1);
}

/**
 * Devuelve `true` solo si alguna afirmación insegura queda sin una negación
 * segura inmediata. Se usa para descartar texto libre, nunca para reescribirlo.
 */
function hasUnsafeClaim(text) {
  if (typeof text !== 'string' || !text) return false;
  const pattern = new RegExp(UNSAFE_CLAIM_PATTERN.source, 'gi');
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (!SAFE_NEGATION_PREFIX.test(clauseBefore(text, match.index))) return true;
  }
  return false;
}

function isNegatedAction(text, matchIndex, matchLength) {
  const matchEnd = matchIndex + matchLength;
  const clauseStart = Math.max(
    text.lastIndexOf('.', matchIndex),
    text.lastIndexOf(';', matchIndex),
    text.lastIndexOf(':', matchIndex),
    text.lastIndexOf('!', matchIndex),
    text.lastIndexOf('?', matchIndex),
    text.lastIndexOf('\n', matchIndex),
  );

  const tail = text.slice(matchEnd);
  let clauseEnd = text.length;
  for (const separator of ['.', ';', ':', '!', '?', '\n', ',']) {
    const separatorIndex = tail.indexOf(separator);
    if (separatorIndex !== -1) clauseEnd = Math.min(clauseEnd, matchEnd + separatorIndex);
  }

  const clause = text.slice(clauseStart + 1, clauseEnd);
  const lowerClause = clause.toLowerCase();
  const localMatchIndex = matchIndex - (clauseStart + 1);
  const beforeMatch = clause.slice(0, localMatchIndex);
  const afterMatch = clause.slice(localMatchIndex + matchLength);

  const conjunctionBefore = Math.max(
    lowerClause.lastIndexOf(' y ', Math.max(0, localMatchIndex)),
    lowerClause.lastIndexOf(', ', Math.max(0, localMatchIndex)),
  );
  const conjunctionAfter = Math.min(
    lowerClause.indexOf(' y ', Math.max(0, localMatchIndex)) === -1
      ? Number.MAX_SAFE_INTEGER
      : lowerClause.indexOf(' y ', Math.max(0, localMatchIndex)),
    lowerClause.indexOf(', ', Math.max(0, localMatchIndex)) === -1
      ? Number.MAX_SAFE_INTEGER
      : lowerClause.indexOf(', ', Math.max(0, localMatchIndex)),
  );
  const linkedStart = conjunctionBefore === -1 ? 0 : conjunctionBefore + 1;
  const linkedEnd = conjunctionAfter === Number.MAX_SAFE_INTEGER ? clause.length : conjunctionAfter;
  const linkedClause = beforeMatch.slice(linkedStart) + clause.slice(localMatchIndex, linkedEnd);

  const negationPattern = /\b(?:no|nunca|sin|evita(?:r)?|evite|eviten|prohibid[oa])\b/i;
  return negationPattern.test(linkedClause);
}

function hasDangerousPhysicalAction(text) {
  if (typeof text !== 'string' || !text) return false;
  for (const pattern of DANGEROUS_PHYSICAL_ACTION_PATTERNS) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const matcher = new RegExp(pattern.source, flags);
    let match;
    while ((match = matcher.exec(text)) !== null) {
      if (!isNegatedAction(text, match.index, match[0].length)) return true;
    }
  }
  return false;
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

function normalizeEnum(value, allowed) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return allowed.includes(normalized) ? normalized : null;
}

function cleanList(value, { maxItems, maxLength, minLength = 1, reject } = {}) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const seen = new Set();
  for (const entry of value) {
    if (result.length >= maxItems) break;
    if (typeof entry !== 'string') continue;
    const text = cleanText(entry, maxLength);
    if (text.length < minLength) continue;
    if (reject?.(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text);
  }
  return result;
}

function requiredList(value, options) {
  return Array.isArray(value) ? cleanList(value, options) : null;
}

function resolveConditionConflicts(conditions) {
  const selected = new Set(conditions);
  // "No determinable" no puede convivir con condiciones concretas.
  if (selected.size > 1) selected.delete('undetermined');

  for (const group of CONFLICT_GROUPS) {
    if (group.keep.some((condition) => selected.has(condition))) {
      for (const condition of group.remove) selected.delete(condition);
    }
  }

  return REUSE_CONDITION_IDS.filter((condition) => selected.has(condition));
}

export function sanitizeVisibleConditions(value, { maxItems = REUSE_LIMITS.conditions } = {}) {
  if (!Array.isArray(value)) return [];
  const conditions = [];
  for (const entry of value) {
    if (conditions.length >= maxItems) break;
    if (typeof entry !== 'string') continue;
    const condition = entry.trim().toLowerCase();
    if (!REUSE_CONDITION_IDS.includes(condition)) continue;
    if (!conditions.includes(condition)) conditions.push(condition);
  }
  return resolveConditionConflicts(conditions);
}

export function sanitizeConditionAssessment(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;

  const visibleConditions = sanitizeVisibleConditions(value.visibleConditions);
  const observations = cleanList(value.observations, {
    maxItems: REUSE_LIMITS.observations,
    maxLength: REUSE_LIMITS.observation,
    minLength: 3,
    reject: hasUnsafeClaim,
  });
  // `unverifiableConditions` es la excepción deliberada: debe poder declarar
  // desinfección, contaminación, resistencia o aptitud alimentaria como algo que
  // una fotografía no permite comprobar. Filtrarlo ocultaría justo la advertencia.
  const unverifiableConditions = cleanList(value.unverifiableConditions, {
    maxItems: REUSE_LIMITS.unverifiableConditions,
    maxLength: REUSE_LIMITS.unverifiableCondition,
    minLength: 3,
  });
  const confidence = normalizeEnum(value.confidence, REUSE_CONFIDENCE_LEVELS);

  if (visibleConditions.length === 0
    && observations.length === 0
    && unverifiableConditions.length === 0
    && !confidence) {
    return undefined;
  }

  return { visibleConditions, observations, unverifiableConditions, confidence };
}

export function sanitizeReuseAssessment(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;

  const status = normalizeEnum(value.status, REUSE_ADEQUACY_STATUSES);
  if (!status) return undefined;

  const requestedReason = cleanText(value.reason, REUSE_LIMITS.assessmentReason);
  const reason = requestedReason && !hasUnsafeClaim(requestedReason)
    ? requestedReason
    : DEFAULT_ASSESSMENT_REASONS[status];
  const limitations = cleanList(value.limitations, {
    maxItems: REUSE_LIMITS.limitations,
    maxLength: REUSE_LIMITS.limitation,
    minLength: 3,
    reject: hasUnsafeClaim,
  });

  return { status, reason, limitations };
}

function sanitizeRecommendation(value, context) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const mainMaterialId = context.materialId
    || inferMaterialId(context.material ?? '')
    || null;
  // Sin material principal no se puede vincular una recomendación con seguridad.
  if (!mainMaterialId) return null;

  // Si la IA declara otro material, la recomendación pertenece a otro objeto.
  if (typeof value.material === 'string' && value.material.trim()) {
    const declaredMaterialId = inferMaterialId(value.material);
    if (!declaredMaterialId || declaredMaterialId !== mainMaterialId) return null;
  }

  const title = cleanText(value.title, REUSE_LIMITS.title);
  if (title.length < 3) return null;

  const description = cleanText(value.description, REUSE_LIMITS.description);
  if (description.length < 10) return null;

  const suitabilityReason = cleanText(value.suitabilityReason, REUSE_LIMITS.suitabilityReason);
  if (suitabilityReason.length < 10) return null;

  // La apariencia no demuestra desinfección, inocuidad ni resistencia.
  if (hasUnsafeClaim(`${title} ${description} ${suitabilityReason}`)) return null;

  const materials = requiredList(value.materials, {
    maxItems: REUSE_LIMITS.materials,
    maxLength: REUSE_LIMITS.material,
    minLength: 2,
    reject: (text) => hasUnsafeClaim(text) || UNSAFE_MATERIAL_PATTERN.test(text),
  });
  if (!materials || materials.length === 0) return null;

  const difficulty = normalizeEnum(value.difficulty, REUSE_DIFFICULTIES);
  if (!difficulty) return null;

  const steps = requiredList(value.steps, {
    maxItems: REUSE_LIMITS.steps,
    maxLength: REUSE_LIMITS.step,
    minLength: 3,
  });
  if (!steps || steps.length === 0) return null;
  if (steps.some((step) => hasUnsafeClaim(step) || hasDangerousPhysicalAction(step))) return null;

  const safetyNotes = requiredList(value.safetyNotes, {
    maxItems: REUSE_LIMITS.safetyNotes,
    maxLength: REUSE_LIMITS.safetyNote,
    minLength: 3,
    reject: hasUnsafeClaim,
  });
  // Una recomendación sin precauciones no se acepta como válida.
  if (!safetyNotes || safetyNotes.length === 0) return null;

  const searchableText = [title, description, ...materials, ...steps].join(' ');
  if (CUTTING_TOOL_PATTERN.test(searchableText) && !safetyNotes.some((note) => SUPERVISION_PATTERN.test(note))) {
    // EcoCircular añade una precaución curada: no se delega en la IA.
    if (safetyNotes.length < REUSE_LIMITS.safetyNotes) safetyNotes.push(CUTTING_SUPERVISION_NOTE);
    else safetyNotes[REUSE_LIMITS.safetyNotes - 1] = CUTTING_SUPERVISION_NOTE;
  }

  // EcoCircular fija el vínculo, no la IA: así no se mezclan objetos.
  return {
    title,
    description,
    suitabilityReason,
    materials,
    difficulty,
    steps,
    safetyNotes,
    object: cleanText(context.object, REUSE_LIMITS.object) || null,
    material: cleanText(context.material, REUSE_LIMITS.material) || null,
  };
}

export function sanitizeReuseRecommendations(value, context = {}) {
  if (!Array.isArray(value)) return [];

  const recommendations = [];
  const seenTitles = new Set();
  for (const entry of value.slice(0, REUSE_LIMITS.recommendationCandidates)) {
    if (recommendations.length >= MAX_REUSE_RECOMMENDATIONS) break;
    const recommendation = sanitizeRecommendation(entry, context);
    if (!recommendation) continue;
    const key = recommendation.title.toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    recommendations.push(recommendation);
  }
  return recommendations;
}

export function sanitizeReuseIdeas(value) {
  return cleanList(value, {
    maxItems: REUSE_LIMITS.reuseIdeas,
    maxLength: REUSE_LIMITS.reuseIdea,
    minLength: 3,
    reject: (text) => hasUnsafeClaim(text) || hasDangerousPhysicalAction(text),
  });
}

export function sanitizeReusePayload(value, context = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  let reuseIdeas = sanitizeReuseIdeas(source.reuseIdeas);
  const reuseConditions = sanitizeConditionAssessment(source.reuseConditions);
  let reuseAssessment = sanitizeReuseAssessment(source.reuseAssessment);
  let reuseRecommendations = sanitizeReuseRecommendations(source.reuseRecommendations, context);

  // Una evaluación "no recomendado" nunca puede convivir con proyectos.
  if (reuseAssessment?.status === 'not_recommended') {
    reuseIdeas = [];
    reuseRecommendations = [];
  }

  // Salvaguarda determinista: el vidrio agrietado o roto no admite proyectos
  // manipulables, aunque la IA se contradiga y los proponga.
  const mainMaterialId = context.materialId || inferMaterialId(context.material ?? '') || null;
  const glassIsUnsafe = mainMaterialId === 'glass'
    && reuseConditions?.visibleConditions.some((condition) => condition === 'cracked' || condition === 'broken');
  if (glassIsUnsafe) {
    reuseIdeas = [];
    reuseRecommendations = [];
    if (!reuseAssessment || reuseAssessment.status !== 'not_recommended') {
      reuseAssessment = {
        status: 'not_recommended',
        reason: 'El vidrio agrietado o roto no es seguro para proyectos de reutilización manipulables.',
        limitations: [
          'Riesgo de corte o rotura.',
          'No se recomienda cortar, perforar ni llenar el recipiente.',
        ],
      };
    }
  }

  return { reuseIdeas, reuseConditions, reuseAssessment, reuseRecommendations };
}
