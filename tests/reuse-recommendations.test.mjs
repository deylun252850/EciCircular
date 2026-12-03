import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import test from 'node:test';

import { createAnalysisImageHandler } from '../server.mjs';
import { getReuseProjects } from '../src/data/reuseProjects.ts';
import {
  MAX_REUSE_RECOMMENDATIONS,
  sanitizeReusePayload,
} from '../src/services/reuseContract.mjs';
import { getReusePresentation } from '../src/services/reusePresentation.ts';

const PET = { object: 'Botella PET', material: 'Plástico', materialId: 'plastic' };
const CARDBOARD = { object: 'Caja de cartón', material: 'Cartón', materialId: 'paper-cardboard' };
const GLASS = { object: 'Frasco de vidrio', material: 'Vidrio', materialId: 'glass' };
const METAL = { object: 'Lata metálica', material: 'Metal', materialId: 'metal' };
const ELECTRONIC = { object: 'Cargador antiguo', material: 'Electrónico', materialId: 'electronic' };

function recommendation(overrides = {}) {
  return {
    title: 'Maceta con botella PET',
    description: 'Convierte la botella en una maceta pequeña para una planta.',
    suitabilityReason: 'La botella conserva su forma y permite cortar una base estable.',
    materials: ['Botella PET', 'Tijeras', 'Lija fina'],
    difficulty: 'sencilla',
    steps: ['Corta la botella', 'Lija el borde', 'Añade tierra y una planta'],
    safetyNotes: ['Lija el borde cortado antes de manipular la maceta.'],
    object: 'Botella PET',
    material: 'Plástico',
    ...overrides,
  };
}

function payload(overrides = {}) {
  return {
    reuseConditions: {
      visibleConditions: ['clean', 'intact'],
      observations: ['Botella transparente sin abolladuras visibles.'],
      unverifiableConditions: ['Desinfección interna y ausencia de contaminación.'],
      confidence: 'alta',
    },
    reuseAssessment: {
      status: 'suitable',
      reason: 'La botella conserva su forma y no se observan daños.',
      limitations: [],
    },
    reuseRecommendations: [recommendation()],
    ...overrides,
  };
}

test('botella limpia e intacta: conserva condiciones y recomendación válida', () => {
  const result = sanitizeReusePayload({
    ...payload(),
    reuseConditions: {
      visibleConditions: ['clean', 'intact', 'dry', 'intact', 'explosivo'],
      observations: ['Botella transparente sin abolladuras.'],
      unverifiableConditions: ['Desinfección interna.'],
      confidence: 'alta',
    },
  }, PET);

  assert.deepEqual(result.reuseConditions.visibleConditions, ['clean', 'intact', 'dry']);
  assert.equal(result.reuseConditions.confidence, 'alta');
  assert.equal(result.reuseAssessment.status, 'suitable');
  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].object, 'Botella PET');
  assert.equal(result.reuseRecommendations[0].material, 'Plástico');
});

test('botella aplastada: la condición visible se conserva y se vincula al objeto principal', () => {
  const result = sanitizeReusePayload({
    ...payload(),
    reuseConditions: {
      visibleConditions: ['crushed', 'dirty'],
      observations: ['La botella está deformada y no se sostiene sola.'],
      unverifiableConditions: [],
      confidence: 'media',
    },
    reuseAssessment: {
      status: 'limited',
      reason: 'La forma aplastada impide usarla como florero, pero podría admitir otro proyecto.',
      limitations: ['No conserva una base estable.'],
    },
    reuseRecommendations: [recommendation({
      title: 'Organizador pequeño con botella aplastada',
      suitabilityReason: 'La forma aplastada permite cortar una bandeja poco profunda.',
      object: 'Otra botella distinta',
      material: 'Plástico',
    })],
  }, PET);

  assert.deepEqual(result.reuseConditions.visibleConditions, ['dirty', 'crushed']);
  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].object, 'Botella PET');
  assert.equal(result.reuseRecommendations[0].material, 'Plástico');
});

test('cartón húmedo: no se inventan recomendaciones y se conserva la explicación', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['wet', 'deteriorated'],
      observations: ['El cartón presenta manchas de humedad y capas separadas.'],
      unverifiableConditions: [],
      confidence: 'alta',
    },
    reuseAssessment: {
      status: 'limited',
      reason: 'El cartón húmedo no conserva la rigidez necesaria para un organizador.',
      limitations: ['Riesgo de deformación al secarse.'],
    },
    reuseRecommendations: [],
  }, CARDBOARD);

  assert.deepEqual(result.reuseConditions.visibleConditions, ['deteriorated', 'wet']);
  assert.equal(result.reuseRecommendations.length, 0);
  assert.match(result.reuseAssessment.reason, /rigidez/i);
});

test('cartón seco y firme: acepta una recomendación compatible', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['dry', 'intact'],
      observations: ['Caja firme, sin humedad visible.'],
      unverifiableConditions: ['Resistencia estructural real.'],
      confidence: 'media',
    },
    reuseAssessment: {
      status: 'suitable',
      reason: 'El cartón se observa seco y conserva su forma.',
      limitations: [],
    },
    reuseRecommendations: [recommendation({
      title: 'Organizador de escritorio con cartón',
      description: 'Construye compartimentos para lápices y notas.',
      suitabilityReason: 'El cartón seco y firme permite cortar y pegar paredes rectas.',
      materials: ['Cartón corrugado seco', 'Regla', 'Tijeras', 'Cola blanca'],
      difficulty: 'media',
      steps: ['Mide la base', 'Corta las paredes', 'Pega y refuerza las esquinas'],
      safetyNotes: ['Corta sobre una superficie protegida y mantén los dedos lejos del filo.'],
      object: 'Caja de cartón',
      material: 'Cartón',
    })],
  }, CARDBOARD);

  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].difficulty, 'media');
});

test('vidrio agrietado: una evaluación no recomendada descarta los proyectos', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['cracked', 'intact'],
      observations: ['Grieta visible en la pared del frasco.'],
      unverifiableConditions: ['Resistencia al agua y al calor.'],
      confidence: 'alta',
    },
    reuseAssessment: {
      status: 'not_recommended',
      reason: 'Un frasco agrietado puede romperse al manipularlo o llenarlo.',
      limitations: ['Riesgo de corte.'],
    },
    reuseRecommendations: [recommendation({
      title: 'Florero con frasco de vidrio',
      suitabilityReason: 'El frasco conserva su forma general.',
      material: 'Vidrio',
    })],
  }, GLASS);

  assert.deepEqual(result.reuseConditions.visibleConditions, ['cracked']);
  assert.equal(result.reuseAssessment.status, 'not_recommended');
  assert.equal(result.reuseRecommendations.length, 0);
});

test('vidrio agrietado: una respuesta contradictoria no puede presentar proyectos', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['cracked'],
      observations: ['Grieta visible.'],
      unverifiableConditions: [],
      confidence: 'alta',
    },
    reuseAssessment: {
      status: 'suitable',
      reason: 'La IA se contradijo y lo consideró adecuado.',
      limitations: [],
    },
    reuseRecommendations: [recommendation({
      title: 'Florero con frasco de vidrio',
      suitabilityReason: 'El frasco conserva su forma general.',
      material: 'Vidrio',
    })],
  }, GLASS);

  assert.equal(result.reuseAssessment.status, 'not_recommended');
  assert.match(result.reuseAssessment.reason, /vidrio agrietado o roto/i);
  assert.equal(result.reuseRecommendations.length, 0);
});

test('afirmaciones de seguridad no verificables: se descarta la recomendación', () => {
  const claims = [
    'La botella está desinfectada y lista para usar.',
    'El envase queda libre de contaminación tras el lavado.',
    'El frasco es apto para alimentos y bebidas.',
    'La caja soporta el peso de varios libros.',
  ];

  for (const claim of claims) {
    const result = sanitizeReusePayload({
      reuseRecommendations: [recommendation({ description: claim })],
    }, PET);
    assert.equal(result.reuseRecommendations.length, 0, claim);
  }

  const safeNegative = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      description: 'No está desinfectada: lávala antes de manipularla y no la uses para alimentos.',
    })],
  }, PET);
  assert.equal(safeNegative.reuseRecommendations.length, 1);
});

test('motivo de idoneidad inseguro: se sustituye por el predeterminado y conserva el estado', () => {
  for (const status of ['suitable', 'limited', 'not_recommended']) {
    const result = sanitizeReusePayload({
      reuseAssessment: {
        status,
        reason: 'El envase está desinfectado y es apto para alimentos.',
        limitations: [],
      },
    }, PET);

    assert.equal(result.reuseAssessment.status, status);
    assert.match(result.reuseAssessment.reason, /La IA/i);
    assert.doesNotMatch(result.reuseAssessment.reason, /desinfectad|apto para alimentos/i);
  }
});

test('limitaciones: se descartan solo las afirmaciones inseguras', () => {
  const result = sanitizeReusePayload({
    reuseAssessment: {
      status: 'limited',
      reason: 'La botella conserva su forma y permite cortar una base estable.',
      limitations: [
        'Riesgo de corte en el borde.',
        'El envase queda libre de bacterias tras el lavado.',
        'No está desinfectada; requiere lavado.',
        'No hay garantía de que esté libre de contaminación.',
        'Puede rodar sobre superficies inclinadas.',
      ],
    },
  }, PET);

  assert.deepEqual(result.reuseAssessment.limitations, [
    'Riesgo de corte en el borde.',
    'No está desinfectada; requiere lavado.',
    'No hay garantía de que esté libre de contaminación.',
    'Puede rodar sobre superficies inclinadas.',
  ]);
});

test('observaciones: se descartan afirmaciones de seguridad y se conservan hechos visibles', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['clean', 'intact'],
      observations: [
        'Botella transparente con etiqueta parcial.',
        'La superficie está libre de gérmenes.',
        'El envase está esterilizado.',
        'No se observan grietas.',
      ],
      unverifiableConditions: [],
      confidence: 'alta',
    },
  }, PET);

  assert.deepEqual(result.reuseConditions.observations, [
    'Botella transparente con etiqueta parcial.',
    'No se observan grietas.',
  ]);
});

test('listas largas: el filtro de seguridad se aplica antes del límite de cantidad', () => {
  const unsafe = Array.from({ length: 6 }, (_, index) => `El envase está desinfectado ${index}.`);
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: [],
      observations: [...unsafe, 'Botella transparente.'],
      unverifiableConditions: [],
      confidence: 'baja',
    },
    reuseAssessment: {
      status: 'limited',
      reason: 'La botella conserva su forma.',
      limitations: [...unsafe, 'Riesgo de corte en el borde.'],
    },
  }, PET);

  assert.deepEqual(result.reuseConditions.observations, ['Botella transparente.']);
  assert.deepEqual(result.reuseAssessment.limitations, ['Riesgo de corte en el borde.']);
});

test('condiciones no verificables: se conservan las advertencias de seguridad', () => {
  const warnings = [
    'Desinfección interna.',
    'Podría estar libre de contaminación.',
    'Resistencia al peso de una maceta.',
    'Aptitud para contacto alimentario.',
  ];
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['clean'],
      observations: [],
      unverifiableConditions: warnings,
      confidence: 'baja',
    },
  }, PET);

  assert.deepEqual(result.reuseConditions.unverifiableConditions, warnings);
});

test('negaciones seguras: no se descartan como afirmaciones peligrosas', () => {
  const safeNegations = [
    'No está desinfectada; lávala antes de usarla.',
    'No está del todo desinfectada.',
    'No es apto para alimentos.',
    'No resiste el peso de una maceta.',
    'No es seguro para el consumo.',
    'No está libre de contaminación.',
    'Sin garantía de esterilidad.',
    'No hay garantía de que esté libre de contaminación.',
    'No se puede garantizar que esté libre de bacterias.',
  ];

  for (const text of safeNegations) {
    const result = sanitizeReusePayload({
      reuseConditions: {
        visibleConditions: [],
        observations: [text],
        unverifiableConditions: [],
        confidence: 'baja',
      },
      reuseAssessment: { status: 'limited', reason: text, limitations: [text] },
    }, PET);

    assert.equal(result.reuseAssessment.reason, text);
    assert.deepEqual(result.reuseAssessment.limitations, [text]);
    assert.deepEqual(result.reuseConditions.observations, [text]);
  }
});

test('negaciones aparentes: no se confunden con afirmaciones seguras', () => {
  const unsafeNegations = [
    'No solo está desinfectada.',
    'No cabe duda de que está desinfectada.',
    'No deja de estar desinfectada.',
    'Sin duda está desinfectada.',
    'Sin lugar a dudas está desinfectada.',
    'No está desinfectada, pero es apta para alimentos.',
  ];

  for (const text of unsafeNegations) {
    const result = sanitizeReusePayload({
      reuseAssessment: { status: 'suitable', reason: text, limitations: [text] },
    }, PET);

    assert.match(result.reuseAssessment.reason, /La IA/i);
    assert.deepEqual(result.reuseAssessment.limitations, []);
  }
});

test('variantes de afirmaciones inseguras: desinfección, contaminación, alimentación y resistencia', () => {
  const unsafeClaims = [
    'El envase está sanitizado.',
    'La botella está libre de virus.',
    'El envase está libre de hongos.',
    'El frasco es apto para uso alimentario.',
    'El frasco es seguro para el consumo.',
    'La caja es resistente a impactos.',
    'El envase es resistente al peso de una maceta.',
    'La caja es resistente a los golpes.',
    'La botella resistirá hasta 5 kg.',
    'El envase soporta más de 10 kg.',
  ];

  for (const text of unsafeClaims) {
    const result = sanitizeReusePayload({
      reuseConditions: {
        visibleConditions: [],
        observations: [text],
        unverifiableConditions: [],
        confidence: 'baja',
      },
      reuseAssessment: { status: 'suitable', reason: text, limitations: [text] },
    }, PET);

    assert.match(result.reuseAssessment.reason, /La IA/i);
    assert.deepEqual(result.reuseAssessment.limitations, []);
    assert.deepEqual(result.reuseConditions.observations, []);
  }
});

test('saneamiento idempotente: aplicar el contrato dos veces produce el mismo resultado', () => {
  const first = sanitizeReusePayload({
    ...payload(),
    reuseConditions: {
      visibleConditions: ['clean', 'intact'],
      observations: ['Botella transparente.', 'El envase está esterilizado.'],
      unverifiableConditions: ['Desinfección interna.', 'Podría estar libre de contaminación.'],
      confidence: 'alta',
    },
    reuseAssessment: {
      status: 'limited',
      reason: 'La botella está desinfectada.',
      limitations: ['Riesgo de corte.', 'El envase queda libre de gérmenes.'],
    },
  }, PET);
  const second = sanitizeReusePayload(first, PET);

  assert.deepEqual(second, first);
  assert.deepEqual(first.reuseConditions.observations, ['Botella transparente.']);
  assert.deepEqual(first.reuseConditions.unverifiableConditions, ['Desinfección interna.', 'Podría estar libre de contaminación.']);
  assert.match(first.reuseAssessment.reason, /La IA/i);
  assert.deepEqual(first.reuseAssessment.limitations, ['Riesgo de corte.']);
});

test('respuestas antiguas: siguen funcionando sin campos estructurados', () => {
  const result = sanitizeReusePayload({
    status: 'identified',
    object: 'Botella',
    material: 'Plástico',
    reuseIdeas: ['Idea antigua'],
  }, PET);

  assert.equal(result.reuseConditions, undefined);
  assert.equal(result.reuseAssessment, undefined);
  assert.deepEqual(result.reuseRecommendations, []);
});

test('herramientas de corte: se añade supervisión adulta si la IA no la incluyó', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      materials: ['Botella PET', 'Cúter'],
      steps: ['Corta la botella con el cúter'],
      safetyNotes: ['Trabaja sobre una superficie estable.'],
    })],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 1);
  assert.ok(result.reuseRecommendations[0].safetyNotes.some((note) => /supervisi[oó]n|adulto/i.test(note)));
});

test('herramientas de corte: no duplica la supervisión ya indicada', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      materials: ['Tijeras'],
      steps: ['Corta el cartón con tijeras'],
      safetyNotes: ['Un adulto debe supervisar el corte.'],
    })],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].safetyNotes.filter((note) => /supervisi[oó]n|adulto/i.test(note)).length, 1);
});

test('metal con bordes cortantes: conserva las precauciones', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['dirty', 'intact'],
      observations: ['Borde superior metálico con filo visible.'],
      unverifiableConditions: [],
      confidence: 'media',
    },
    reuseAssessment: {
      status: 'limited',
      reason: 'La lata puede reutilizarse si se cubre el borde cortante.',
      limitations: ['No introducir las manos en el interior.'],
    },
    reuseRecommendations: [recommendation({
      title: 'Portalápices con lata metálica',
      description: 'Convierte la lata en un portalápices cubriendo el borde.',
      suitabilityReason: 'La lata está entera y el borde puede protegerse antes de usarla.',
      materials: ['Lata metálica', 'Lija', 'Cinta aislante'],
      difficulty: 'sencilla',
      steps: ['Lija el borde', 'Cubre el borde con cinta', 'Decora la lata'],
      safetyNotes: [
        'Cubre el borde cortante antes de usar el portalápices.',
        'Realiza el lijado con supervisión adulta si hay menores.',
      ],
      object: 'Lata metálica',
      material: 'Metal',
    })],
  }, METAL);

  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].safetyNotes.length, 2);
  assert.match(result.reuseRecommendations[0].safetyNotes[0], /borde cortante/i);
});

test('electrónico: una recomendación sin precauciones se descarta', () => {
  const invalid = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      title: 'Reutilizar cargador antiguo',
      safetyNotes: [],
      material: 'Electrónico',
    })],
  }, ELECTRONIC);
  assert.equal(invalid.reuseRecommendations.length, 0);

  const valid = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      title: 'Donar cargador en buen estado',
      description: 'Entrega el cargador a una persona o punto autorizado.',
      suitabilityReason: 'El cargador se observa completo y sin daños externos.',
      materials: ['Cargador', 'Bolsa de transporte'],
      steps: ['Revisa el exterior sin abrirlo', 'Guárdalo en una bolsa', 'Llévalo a un punto autorizado'],
      safetyNotes: ['No abras el dispositivo ni la batería; si está hinchado, aísla el equipo.'],
      material: 'Electrónico',
    })],
  }, ELECTRONIC);
  assert.equal(valid.reuseRecommendations.length, 1);
});

test('material no identificado: no se aceptan recomendaciones personalizadas', () => {
  const result = sanitizeReusePayload(payload({
    reuseAssessment: {
      status: 'limited',
      reason: 'No se pudo confirmar el material con la fotografía.',
      limitations: [],
    },
  }), { object: 'Objeto', material: null, materialId: null });

  assert.equal(result.reuseRecommendations.length, 0);
  assert.equal(result.reuseAssessment.status, 'limited');
});

test('condición no determinable: se conserva sin inventar otras condiciones', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['undetermined', 'inventada'],
      observations: [],
      unverifiableConditions: ['No se distingue la textura.'],
      confidence: 'baja',
    },
  }, PET);

  assert.deepEqual(result.reuseConditions.visibleConditions, ['undetermined']);
  assert.equal(result.reuseConditions.confidence, 'baja');
});

test('recomendaciones vacías: se conserva el motivo de la IA', () => {
  const result = sanitizeReusePayload({
    reuseAssessment: {
      status: 'limited',
      reason: 'No hay un proyecto seguro para una botella con residuo desconocido.',
      limitations: ['Procedencia desconocida.'],
    },
    reuseRecommendations: [],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 0);
  assert.match(result.reuseAssessment.reason, /No hay un proyecto seguro/i);
});

test('dificultad inválida: se descarta solo esa recomendación', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [
      recommendation({ title: 'Proyecto con dificultad inválida', difficulty: 'fácil' }),
      recommendation({ title: 'Proyecto válido' }),
    ],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].title, 'Proyecto válido');
});

test('condiciones inválidas y contradictorias: se normalizan sin romper el análisis', () => {
  const result = sanitizeReusePayload({
    reuseConditions: {
      visibleConditions: ['intact', 'cracked', 'clean', 'explotar'],
      observations: [],
      unverifiableConditions: [],
      confidence: 'alta',
    },
  }, GLASS);

  assert.deepEqual(result.reuseConditions.visibleConditions, ['clean', 'cracked']);
});

test('demasiadas recomendaciones: se limita a tres', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: Array.from({ length: 6 }, (_, index) => recommendation({
      title: `Proyecto válido ${index + 1}`,
    })),
  }, PET);

  assert.equal(result.reuseRecommendations.length, MAX_REUSE_RECOMMENDATIONS);
});

test('campos ausentes: se descarta la recomendación incompleta y se conserva la válida', () => {
  const withoutSteps = recommendation({ title: 'Sin pasos' });
  delete withoutSteps.steps;
  const withoutSafety = recommendation({ title: 'Sin precauciones', safetyNotes: [] });

  const result = sanitizeReusePayload({
    reuseRecommendations: [withoutSteps, withoutSafety, recommendation({ title: 'Recomendación completa' })],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].title, 'Recomendación completa');
});

test('varios objetos y materiales: no se atribuyen recomendaciones cruzadas', () => {
  const result = sanitizeReusePayload({
    items: [
      { object: 'Botella', material: 'Plástico', visibleCondition: 'Entera' },
      { object: 'Lata', material: 'Metal', visibleCondition: 'Abollada' },
    ],
    reuseConditions: {
      visibleConditions: ['crushed'],
      observations: ['Solo la botella se evalúa para reutilización.'],
      unverifiableConditions: [],
      confidence: 'media',
    },
    reuseAssessment: {
      status: 'limited',
      reason: 'Se prioriza el objeto principal; la lata no se evalúa en esta respuesta.',
      limitations: ['Los objetos secundarios requieren una fotografía individual.'],
    },
    reuseRecommendations: [
      recommendation({ title: 'Proyecto para lata', material: 'Metal' }),
      recommendation({ title: 'Proyecto para botella', material: 'Plástico' }),
    ],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 1);
  assert.equal(result.reuseRecommendations[0].title, 'Proyecto para botella');
  assert.equal(result.reuseRecommendations[0].object, 'Botella PET');
  assert.equal(result.reuseRecommendations[0].material, 'Plástico');
});

test('respuesta antigua o parcial: no rompe y no inventa campos nuevos', () => {
  const result = sanitizeReusePayload({ object: 'Botella', material: 'Plástico' }, PET);

  assert.equal(result.reuseConditions, undefined);
  assert.equal(result.reuseAssessment, undefined);
  assert.deepEqual(result.reuseRecommendations, []);
});

test('estado de idoneidad inválido: se descarta la evaluación', () => {
  const result = sanitizeReusePayload({
    reuseAssessment: { status: 'quizas', reason: 'Motivo cualquiera.', limitations: [] },
    reuseRecommendations: [recommendation()],
  }, PET);

  assert.equal(result.reuseAssessment, undefined);
  assert.equal(result.reuseRecommendations.length, 1);
});

test('no recomendado sin motivo: se usa un motivo seguro y se descartan proyectos', () => {
  const result = sanitizeReusePayload({
    reuseAssessment: { status: 'not_recommended', limitations: [] },
    reuseRecommendations: [recommendation()],
  }, PET);

  assert.equal(result.reuseAssessment.status, 'not_recommended');
  assert.match(result.reuseAssessment.reason, /no es recomendable/i);
  assert.equal(result.reuseRecommendations.length, 0);
});

test('límites de longitud y cantidad: se recortan textos y listas', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      title: 'T'.repeat(300),
      description: 'D'.repeat(900),
      suitabilityReason: 'R'.repeat(700),
      materials: Array.from({ length: 12 }, (_, index) => `Material ${index}`),
      steps: Array.from({ length: 12 }, (_, index) => `Paso ${index}`),
      safetyNotes: Array.from({ length: 9 }, (_, index) => `Precaución ${index}`),
    })],
  }, PET);

  const rec = result.reuseRecommendations[0];
  assert.equal(rec.title.length, 120);
  assert.equal(rec.description.length, 400);
  assert.equal(rec.suitabilityReason.length, 300);
  assert.equal(rec.materials.length, 8);
  assert.equal(rec.steps.length, 8);
  assert.equal(rec.safetyNotes.length, 6);
});

test('reuseIdeas: limpia, deduplica, limita y filtra afirmaciones no verificables', () => {
  const result = sanitizeReusePayload({
    reuseIdeas: [
      '  Organizador  de escritorio  ',
      'Organizador de escritorio',
      '',
      'La botella está desinfectada.',
      'La botella es apta para alimentos.',
      'La caja queda libre de contaminación.',
      'La estructura resiste hasta 20 kg.',
      'Idea segura para decorar',
      'X'.repeat(300),
      'Otra idea útil',
    ],
  }, PET);

  assert.deepEqual(result.reuseIdeas, [
    'Organizador de escritorio',
    'Idea segura para decorar',
    'X'.repeat(160),
    'Otra idea útil',
  ]);
  assert.equal(result.reuseIdeas.length, 4);
});

test('reuseIdeas: excluye acciones físicas peligrosas pero conserva negaciones seguras', () => {
  const result = sanitizeReusePayload({
    reuseIdeas: [
      'Derretir el plástico para hacer una lámpara',
      'Abrir la batería para reutilizar sus partes',
      'Perforar el cargador antiguo',
      'Mezclar una sustancia desconocida con el residuo',
      'No quemar plástico',
      'No perforar baterías',
    ],
  }, PET);

  assert.deepEqual(result.reuseIdeas, ['No quemar plástico', 'No perforar baterías']);
});

test('materials: conserva materiales útiles y excluye riesgos graves', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      materials: [
        'Cartón corrugado',
        'Tijeras',
        'Caja apilable',
        'Ácido cítrico alimentario',
        'Ácido muriático',
        'Solvente industrial',
        'Soplete',
        'Batería usada',
      ],
    })],
  }, PET);

  assert.deepEqual(result.reuseRecommendations[0].materials, [
    'Cartón corrugado',
    'Tijeras',
    'Caja apilable',
    'Ácido cítrico alimentario',
  ]);
});

test('pasos: una recomendación se descarta completa si mezcla pasos seguros y peligrosos', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      title: 'Proyecto con un paso peligroso',
      steps: [
        'Corta el cartón sobre una superficie protegida',
        'Calienta el plástico para moldearlo',
        'Lija los bordes terminados',
      ],
    })],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 0);
});

test('acciones peligrosas: detecta calor, lejía y sustancias desconocidas', () => {
  const cases = [
    'Calienta el plástico para moldearlo',
    'Derretir el plástico para darle forma',
    'Usar lejía para limpiar el material',
    'Manipular sustancias químicas desconocidas',
  ];

  for (const step of cases) {
    const result = sanitizeReusePayload({
      reuseRecommendations: [recommendation({
        title: `Proyecto inseguro: ${step}`,
        steps: ['Prepara el área', 'Mide el material', step],
      })],
    }, PET);
    assert.equal(result.reuseRecommendations.length, 0, step);
  }
});

test('acciones ambiguas: conserva instrucciones educativas con negaciones', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      steps: [
        'Explica por qué no se debe calentar el plástico',
        'No usar lejía en procedimientos domésticos',
        'Identificar sustancias desconocidas con personal autorizado',
      ],
    })],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 1);
});

test('negaciones: una explicación educativa con texto previo conserva la prohibición vinculada', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      steps: [
        'Como explicación educativa sobre seguridad doméstica y prevención ambiental, conviene revisar los riesgos antes de continuar; no se debe calentar el plástico para moldearlo.',
        'Revisa el resultado terminado.',
      ],
    })],
  }, PET);

  assert.equal(result.reuseRecommendations.length, 1);
});

test('negaciones: una negación independiente no protege una acción peligrosa posterior', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      steps: [
        'No abras objetos innecesariamente.',
        'Después, abre la batería para reutilizarla.',
        'Separa sus componentes.',
      ],
    })],
  }, ELECTRONIC);

  assert.equal(result.reuseRecommendations.length, 0);
});

test('orden objeto-acción: bloquea plástico, sustancias desconocidas y baterías', () => {
  const cases = [
    'El plástico se puede calentar para moldearlo',
    'Las sustancias químicas desconocidas se deben mezclar con cuidado',
    'La batería se puede abrir para reutilizarla',
  ];

  for (const step of cases) {
    const result = sanitizeReusePayload({
      reuseRecommendations: [recommendation({
        title: `Caso inseguro: ${step}`,
        steps: ['Prepara el área', 'Revisa el objeto', step],
        material: 'Plástico',
      })],
    }, PET);
    assert.equal(result.reuseRecommendations.length, 0, step);
  }
});

test('orden objeto-acción: conserva explicaciones preventivas seguras', () => {
  const cases = [
    'El plástico no se debe calentar para moldearlo',
    'Las sustancias químicas desconocidas no se deben mezclar',
    'La batería no se debe abrir para reutilizarla',
  ];

  for (const step of cases) {
    const result = sanitizeReusePayload({
      reuseRecommendations: [recommendation({
        title: `Preventivo: ${step}`,
        steps: ['Prepara el área', 'Revisa el objeto', step],
      })],
    }, PET);
    assert.equal(result.reuseRecommendations.length, 1, step);
  }
});

test('steps: bloquea acciones peligrosas y conserva acciones seguras o negadas', () => {
  const dangerous = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      steps: [
        'Derretir el plástico con calor',
        'Quemar plástico para moldearlo',
        'Mezclar una sustancia química desconocida',
        'Abrir la batería',
        'Perforar el cargador',
      ],
    })],
  }, PET);
  assert.equal(dangerous.reuseRecommendations.length, 0);

  const safe = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      steps: [
        'Cortar el cartón sobre una superficie protegida',
        'No quemar plástico',
        'No perforar baterías',
        'Revisar el exterior sin abrir el cargador',
        'Ensartar una cuerda sin calentar el material',
      ],
    })],
  }, PET);
  assert.equal(safe.reuseRecommendations.length, 1);
  assert.deepEqual(safe.reuseRecommendations[0].steps, [
    'Cortar el cartón sobre una superficie protegida',
    'No quemar plástico',
    'No perforar baterías',
    'Revisar el exterior sin abrir el cargador',
    'Ensartar una cuerda sin calentar el material',
  ]);
});

test('safetyNotes: filtra afirmaciones inseguras y conserva advertencias preventivas', () => {
  const result = sanitizeReusePayload({
    reuseRecommendations: [recommendation({
      safetyNotes: [
        'No quemar plástico.',
        'No perforar baterías.',
        'No abras el cargador ni manipules el circuito.',
        'Usa guantes al cortar.',
        'El recipiente queda libre de contaminación.',
        'Es apto para alimentos.',
      ],
    })],
  }, PET);

  assert.deepEqual(result.reuseRecommendations[0].safetyNotes, [
    'No quemar plástico.',
    'No perforar baterías.',
    'No abras el cargador ni manipules el circuito.',
    'Usa guantes al cortar.',
    'Si hay menores de edad o personas sin experiencia, un adulto debe supervisar o realizar los cortes con herramientas filosas.',
  ]);
});

test('el catálogo estático sigue funcionando como respaldo sin recomendaciones', () => {
  const legacy = getReusePresentation({ reuseIdeas: ['Idea antigua'] }, 'plastic');
  const withRecommendations = getReusePresentation({
    reuseRecommendations: [{ title: 'Proyecto personalizado' }],
  }, 'plastic');
  const notRecommended = getReusePresentation({
    reuseAssessment: { status: 'not_recommended' },
  }, 'plastic');
  const crackedGlass = getReusePresentation({
    reuseConditions: { visibleConditions: ['cracked'] },
  }, 'glass');
  const wetCardboard = getReusePresentation({
    reuseConditions: { visibleConditions: ['wet'] },
  }, 'paper-cardboard');
  const crushedBottle = getReusePresentation({
    reuseConditions: { visibleConditions: ['crushed'] },
  }, 'plastic');
  const deterioratedOrganic = getReusePresentation({
    reuseConditions: { visibleConditions: ['deteriorated'] },
  }, 'organic');

  assert.equal(getReuseProjects('plastic').length, 1);
  assert.equal(legacy.showsStaticCatalog, true);
  assert.equal(withRecommendations.showsStaticCatalog, false);
  assert.equal(notRecommended.showsStaticCatalog, false);
  assert.equal(crackedGlass.showsStaticCatalog, false);
  assert.equal(crackedGlass.catalogBlockedByCondition, true);
  assert.equal(wetCardboard.showsStaticCatalog, false);
  assert.equal(crushedBottle.showsStaticCatalog, false);
  assert.equal(deterioratedOrganic.showsStaticCatalog, false);
  assert.equal(getReusePresentation(null, null).showsStaticCatalog, false);
});

function createLogger() {
  const noop = () => {};
  return { info: noop, warn: noop, error: noop };
}

async function startServer(fetchImpl) {
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.post('/api/analyze-image', createAnalysisImageHandler({
    apiKey: 'test-key',
    model: 'test-model',
    fetchImpl,
    timeoutMs: 1000,
    logger: createLogger(),
  }));
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}/api/analyze-image` };
}

function geminiResponse(analysis) {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify(analysis) }] } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

async function postImage(url) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageDataUrl: 'data:image/jpeg;base64,AAAA' }),
  });
}

test('endpoint: valida y acota recomendaciones antes de responder', async (t) => {
  let responseBody;
  const serverInfo = await startServer(async () => geminiResponse(responseBody));
  t.after(() => new Promise((resolve) => {
    serverInfo.server.close(resolve);
    serverInfo.server.closeAllConnections();
  }));

  responseBody = {
    status: 'identified',
    object: 'Botella PET',
    material: 'Plástico',
    specific: 'Botella de refresco',
    visibleCondition: 'Botella limpia y entera',
    items: [
      { object: 'Botella', material: 'Plástico', evidence: 'Forma visible', resinCode: '1', visibleCondition: 'Entera', recyclable: true },
      { object: 'Lata', material: 'Metal', evidence: 'Borde visible', resinCode: null, visibleCondition: 'Abollada', recyclable: true },
    ],
    recyclable: true,
    explanation: 'Botella visible.',
    recommendations: [],
    reuseIdeas: ['Idea libre'],
    warnings: [],
    reuseConditions: {
      visibleConditions: ['clean', 'intact', 'cracked', 'desconocida'],
      observations: ['Botella transparente.'],
      unverifiableConditions: ['Desinfección.'],
      confidence: 'alta',
    },
    reuseAssessment: {
      status: 'limited',
      reason: 'La botella está limpia, pero no se puede verificar su procedencia.',
      limitations: ['No usar para alimentos.'],
    },
    reuseRecommendations: [
      recommendation({ title: 'Proyecto válido 1' }),
      recommendation({ title: 'Proyecto válido 2' }),
      recommendation({ title: 'Proyecto válido 3' }),
      recommendation({ title: 'Proyecto válido 4' }),
      recommendation({ title: 'Dificultad inválida', difficulty: 'fácil' }),
      recommendation({ title: 'Material cruzado', material: 'Metal' }),
    ],
  };

  const response = await postImage(serverInfo.url);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, 'identified');
  assert.equal(body.specific, 'Botella de refresco');
  assert.equal(body.visibleCondition, 'Botella limpia y entera');
  assert.equal(body.items.length, 2);
  assert.equal(body.items[0].visibleCondition, 'Entera');
  assert.equal(body.items[1].visibleCondition, 'Abollada');
  assert.deepEqual(body.reuseIdeas, ['Idea libre']);
  assert.deepEqual(body.reuseConditions.visibleConditions, ['clean', 'cracked']);
  assert.equal(body.reuseAssessment.status, 'limited');
  assert.equal(body.reuseRecommendations.length, 3);
  assert.ok(body.reuseRecommendations.every((item) => item.title.startsWith('Proyecto válido')));
  assert.ok(body.reuseRecommendations.every((item) => item.object === 'Botella PET'));

  responseBody = {
    status: 'identified',
    object: 'Frasco de vidrio',
    material: 'Vidrio',
    recyclable: false,
    explanation: 'Frasco agrietado.',
    recommendations: [],
    reuseIdeas: [],
    warnings: [],
    reuseConditions: { visibleConditions: ['cracked'], observations: [], unverifiableConditions: [], confidence: 'alta' },
    reuseAssessment: { status: 'not_recommended', reason: 'Puede romperse.', limitations: [] },
    reuseRecommendations: [recommendation({ title: 'Florero', material: 'Vidrio' })],
  };

  const second = await postImage(serverInfo.url);
  const secondBody = await second.json();
  assert.equal(secondBody.reuseAssessment.status, 'not_recommended');
  assert.deepEqual(secondBody.reuseRecommendations, []);

  responseBody = {
    status: 'identified',
    object: 'Botella antigua',
    material: 'Plástico',
    recyclable: true,
    explanation: 'Respuesta antigua sin campos nuevos.',
    recommendations: [],
    reuseIdeas: ['Idea antigua'],
    warnings: [],
  };

  const third = await postImage(serverInfo.url);
  const thirdBody = await third.json();
  assert.equal(thirdBody.object, 'Botella antigua');
  assert.deepEqual(thirdBody.reuseRecommendations, []);
  assert.equal('reuseConditions' in thirdBody, false);
  assert.equal('reuseAssessment' in thirdBody, false);
});

test('endpoint: devuelve el motivo de idoneidad saneado', async (t) => {
  const serverInfo = await startServer(async () => geminiResponse({
    status: 'identified',
    object: 'Botella PET',
    material: 'Plástico',
    recyclable: true,
    explanation: 'Botella visible.',
    recommendations: [],
    reuseIdeas: [],
    warnings: [],
    reuseConditions: {
      visibleConditions: ['clean'],
      observations: ['Botella transparente.', 'El envase está esterilizado.'],
      unverifiableConditions: ['Desinfección interna.'],
      confidence: 'alta',
    },
    reuseAssessment: {
      status: 'suitable',
      reason: 'La botella está desinfectada y es apta para alimentos.',
      limitations: ['El envase queda libre de bacterias.', 'Riesgo de corte en el borde.'],
    },
    reuseRecommendations: [],
  }));
  t.after(() => new Promise((resolve) => {
    serverInfo.server.close(resolve);
    serverInfo.server.closeAllConnections();
  }));

  const response = await postImage(serverInfo.url);
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(body.reuseAssessment.status, 'suitable');
  assert.match(body.reuseAssessment.reason, /La IA/i);
  assert.doesNotMatch(body.reuseAssessment.reason, /desinfectad|apto para alimentos/i);
  assert.deepEqual(body.reuseAssessment.limitations, ['Riesgo de corte en el borde.']);
  assert.deepEqual(body.reuseConditions.observations, ['Botella transparente.']);
  assert.deepEqual(body.reuseConditions.unverifiableConditions, ['Desinfección interna.']);
});
