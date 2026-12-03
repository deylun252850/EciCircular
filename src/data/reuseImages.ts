import { inferMaterialId } from './agencies';

export interface ReuseIllustration {
  materialId: string;
  title: string;
  alt: string;
  src: string;
}

/**
 * Catálogo estático de ilustraciones educativas por material.
 * Las claves coinciden exactamente con los identificadores de `MATERIAL_IDS`
 * y con los valores que devuelve `inferMaterialId`.
 */
export const reuseIllustrations: Readonly<Record<string, ReuseIllustration>> = {
  plastic: {
    materialId: 'plastic',
    title: 'Reutilización de plástico',
    alt: 'Ilustración de una botella plástica con una flecha de reutilización',
    src: '/images/reuse/plastic.svg',
  },
  'paper-cardboard': {
    materialId: 'paper-cardboard',
    title: 'Reutilización de cartón y papel',
    alt: 'Ilustración de una caja de cartón con un brote verde',
    src: '/images/reuse/paper-cardboard.svg',
  },
  metal: {
    materialId: 'metal',
    title: 'Reutilización de metal',
    alt: 'Ilustración de una lata metálica reutilizada como portalápices',
    src: '/images/reuse/metal.svg',
  },
  glass: {
    materialId: 'glass',
    title: 'Reutilización de vidrio',
    alt: 'Ilustración de un frasco de vidrio reutilizado como florero',
    src: '/images/reuse/glass.svg',
  },
  organic: {
    materialId: 'organic',
    title: 'Reutilización de residuos orgánicos',
    alt: 'Ilustración de un compostador con un brote verde',
    src: '/images/reuse/organic.svg',
  },
  electronic: {
    materialId: 'electronic',
    title: 'Reutilización de residuos electrónicos',
    alt: 'Ilustración de un dispositivo electrónico con una flecha de reutilización',
    src: '/images/reuse/electronic.svg',
  },
};

/** Ilustración de respaldo cuando no hay material identificado o falla la específica. */
export const genericReuseIllustration: ReuseIllustration = {
  materialId: 'generic',
  title: 'Reutilización de residuos',
  alt: 'Ilustración genérica de economía circular con una hoja verde',
  src: '/images/reuse/generic.svg',
};

export function getReuseIllustration(materialText: string | null | undefined): ReuseIllustration {
  const materialId = inferMaterialId(materialText ?? '');
  return (materialId && reuseIllustrations[materialId]) || genericReuseIllustration;
}
