/**
 * Catálogo estático de proyectos educativos de reutilización.
 *
 * Es independiente de `WasteAnalysis`: la selección se hace exclusivamente por
 * `materialId`, nunca por el texto libre que devuelve Gemini. Las ideas de la IA
 * se muestran en un bloque aparte.
 *
 * Imágenes pendientes:
 * El repositorio no contiene fotografías locales adecuadas y no se pudieron
 * verificar licencias de imágenes externas, por lo que no se incluyen recursos
 * inventados ni descargados. Cuando se disponga de una fotografía con licencia
 * verificable:
 *   1. Optimizarla a WebP (aprox. 800x500 px, menos de 150 KB).
 *   2. Guardarla como `public/images/reuse/projects/<id>.webp`.
 *   3. Asignar `image: '/images/reuse/projects/<id>.webp'` al proyecto.
 * El componente muestra un marcador de "fotografía pendiente" mientras `image`
 * sea `null` o la imagen no se pueda cargar.
 */

export type ReuseDifficulty = 'Fácil' | 'Media' | 'Avanzada';

export interface ReuseProject {
  id: string;
  materialId: string;
  title: string;
  description: string;
  difficulty: ReuseDifficulty;
  /** Ruta local a una fotografía WebP del resultado terminado; `null` si aún no existe. */
  image: string | null;
  imageAlt: string;
  /** Atribución exigida por la licencia de la imagen, si corresponde. */
  imageCredit?: string;
  materials: string[];
  steps: string[];
  safetyNote?: string;
}

export const reuseProjects: readonly ReuseProject[] = [
  {
    id: 'pet-maceta-florero',
    materialId: 'plastic',
    title: 'Maceta o florero con botella PET',
    description: 'Reutiliza una botella limpia como maceta colgante o florero minimalista. Solo necesitas cortar, lijar y decorar.',
    difficulty: 'Fácil',
    image: null,
    imageAlt: 'Maceta terminada hecha con la base de una botella PET cortada, lijada y decorada, con una planta pequeña.',
    materials: [
      'Botella PET limpia y seca',
      'Tijeras resistentes o cúter',
      'Lija fina',
      'Pintura acrílica o cinta decorativa',
      'Tierra y una planta pequeña, o agua y flores',
    ],
    steps: [
      'Retira la etiqueta, la tapa y el aro de la botella; lávala y sécala por completo.',
      'Marca con un lápiz la altura deseada y corta la botella sobre una superficie protegida.',
      'Lija el borde cortado hasta que quede suave y sin rebabas.',
      'Si será maceta, haz tres o cuatro agujeros pequeños en la base para que drene el agua.',
      'Decora la pieza y añade tierra con la planta, o agua con flores si prefieres un florero.',
    ],
    safetyNote: 'El plástico cortado puede tener bordes filosos. Usa guantes y lija siempre el borde antes de manipular la pieza.',
  },
  {
    id: 'carton-organizador-escritorio',
    materialId: 'paper-cardboard',
    title: 'Organizador de escritorio con cartón',
    description: 'Convierte cajas de cartón corrugado en un organizador de varios compartimentos para lápices, notas y cables.',
    difficulty: 'Fácil',
    image: null,
    imageAlt: 'Organizador de escritorio terminado, hecho con cartón corrugado y dividido en compartimentos para útiles.',
    materials: [
      'Caja de cartón corrugado limpia y seca',
      'Regla y lápiz',
      'Tijeras o cúter',
      'Cola blanca o pistola de pegamento',
      'Papel decorativo, pintura o cinta adhesiva',
    ],
    steps: [
      'Mide el espacio disponible y dibuja en el cartón un rectángulo para la base.',
      'Corta la base y cuatro paredes laterales; usa las medidas de la base como guía.',
      'Corta dos o tres divisores internos y prueba cómo encajan antes de pegarlos.',
      'Pega las paredes y los divisores sobre la base y refuerza las esquinas.',
      'Deja secar, decora el exterior y organiza los útiles en cada compartimento.',
    ],
    safetyNote: 'Corta el cartón sobre una superficie protegida y mantén los dedos lejos de la línea de corte. Si usas pistola de pegamento, evita tocar la punta caliente.',
  },
  {
    id: 'vidrio-florero-decorativo',
    materialId: 'glass',
    title: 'Florero decorativo con frasco de vidrio',
    description: 'Decora un frasco o botella de vidrio intacto para convertirlo en florero, sin necesidad de cortar el vidrio.',
    difficulty: 'Fácil',
    image: null,
    imageAlt: 'Florero decorativo terminado, hecho con un frasco de vidrio pintado a mano y flores frescas.',
    materials: [
      'Frasco o botella de vidrio intacto',
      'Agua y jabón',
      'Alcohol o vinagre blanco',
      'Cinta de papel o plantilla',
      'Pintura para vidrio o vinilo adhesivo',
      'Pincel y flores frescas',
    ],
    steps: [
      'Retira la etiqueta, lava el frasco con agua y jabón, sécalo y limpia la superficie con alcohol.',
      'Protege con cinta de papel las zonas que quieras dejar transparentes.',
      'Aplica pintura para vidrio en capas finas o pega el vinilo decorativo.',
      'Retira la cinta antes de que la pintura seque por completo.',
      'Deja curar según las indicaciones del fabricante y añade agua y flores.',
    ],
    safetyNote: 'No cortes ni perfores vidrio en casa. Si el frasco está agrietado o astillado, descártalo con cuidado y usa otro. No reutilices envases que hayan contenido químicos.',
  },
  {
    id: 'metal-portalapices',
    materialId: 'metal',
    title: 'Portalápices con lata metálica',
    description: 'Transforma una lata limpia en un portalápices resistente, cubriendo el borde para evitar cortes.',
    difficulty: 'Fácil',
    image: null,
    imageAlt: 'Portalápices terminado hecho con una lata metálica pintada y decorada, con lápices y pinceles dentro.',
    materials: [
      'Lata metálica vacía y limpia',
      'Lija fina',
      'Cinta aislante, tela o cuerda',
      'Pintura acrílica o esmalte',
      'Fieltro o cartón para la base',
      'Pincel',
    ],
    steps: [
      'Vacía, enjuaga y seca la lata; retira la etiqueta.',
      'Lija suavemente el borde superior y la superficie para que la pintura agarre.',
      'Cubre el borde con cinta, tela o cuerda para eliminar el filo.',
      'Pinta la lata en capas finas y deja secar entre capas.',
      'Pega un círculo de fieltro o cartón en la base y úsala para guardar lápices.',
    ],
    safetyNote: 'Revisa el borde de la lata: puede cortar. Cúbrelo antes de usar el portalápices y no introduzcas las manos en el interior.',
  },
  {
    id: 'organico-compost-domestico',
    materialId: 'organic',
    title: 'Compostaje doméstico sencillo',
    description: 'Convierte restos vegetales de la cocina y material seco en compost para tus plantas con un recipiente ventilado.',
    difficulty: 'Media',
    image: null,
    imageAlt: 'Compostera doméstica terminada con restos vegetales, material seco y compost oscuro maduro.',
    materials: [
      'Recipiente con tapa (balde o caja resistente)',
      'Taladro o clavo para hacer agujeros',
      'Restos de frutas y verduras',
      'Hojas secas, cartón limpio sin tinta o aserrín',
      'Tierra o compost maduro',
      'Guantes y una pala pequeña',
    ],
    steps: [
      'Haz varios agujeros de ventilación en los lados y en la base del recipiente.',
      'Coloca una capa de material seco y una capa de restos vegetales picados.',
      'Alterna capas húmedas y secas; la mezcla debe quedar como una esponja escurrida.',
      'Voltea la mezcla cada una o dos semanas para airearla.',
      'Cuando el material esté oscuro, suelto y con olor a tierra, úsalo como compost.',
    ],
    safetyNote: 'No añadas carne, lácteos, aceites, heces de mascotas ni restos con químicos. Si hay mal olor o exceso de humedad, añade material seco y voltea la mezcla.',
  },
  {
    id: 'electronico-reutilizacion-segura',
    materialId: 'electronic',
    title: 'Reutilización segura o entrega especializada',
    description: 'Da una segunda vida a un dispositivo intacto o entrégalo en un punto autorizado de residuos electrónicos, sin abrirlo.',
    difficulty: 'Fácil',
    image: null,
    imageAlt: 'Dispositivo electrónico intacto junto a una caja de transporte y un punto de acopio de residuos electrónicos.',
    materials: [
      'Dispositivo electrónico intacto',
      'Paño de microfibra',
      'Cargador compatible original, si está disponible',
      'Caja o bolsa para transportarlo',
      'Punto de acopio RAEE o campaña autorizada',
    ],
    steps: [
      'No abras el dispositivo ni la batería: la manipulación interna puede exponerte a riesgos.',
      'Límpialo por fuera y comprueba que no esté hinchado, caliente, con olor o dañado.',
      'Si funciona y es seguro, reutilízalo o dónalo con un cargador compatible.',
      'Si no funciona o está dañado, mantenlo intacto y llévalo a un punto RAEE.',
      'Nunca lo arrojes a la basura común ni lo dejes al alcance de niños o mascotas.',
    ],
    safetyNote: 'No abras baterías ni dispositivos. Si detectas hinchazón, calor, olor o daño, aísla el equipo y entrégalo en un punto especializado.',
  },
];

export function getReuseProjects(materialId: string | null | undefined): ReuseProject[] {
  if (!materialId) return [];
  return reuseProjects.filter((project) => project.materialId === materialId);
}
