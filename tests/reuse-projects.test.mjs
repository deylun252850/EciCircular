import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getReuseProjects, reuseProjects } from '../src/data/reuseProjects.ts';
import { MATERIAL_IDS } from '../src/data/agencies.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('cada material tiene al menos un proyecto estático', () => {
  for (const materialId of MATERIAL_IDS) {
    assert.ok(getReuseProjects(materialId).length > 0, `Falta un proyecto para ${materialId}`);
  }
});

test('los ids son únicos y los materialId pertenecen al catálogo de materiales', () => {
  const ids = reuseProjects.map((project) => project.id);
  assert.equal(new Set(ids).size, ids.length, 'Hay ids de proyecto duplicados');
  for (const project of reuseProjects) {
    assert.ok(MATERIAL_IDS.includes(project.materialId), `${project.id} usa un materialId inválido`);
  }
});

test('los proyectos tienen contenido completo y entre 3 y 5 pasos', () => {
  for (const project of reuseProjects) {
    assert.ok(project.title.trim().length > 0, `${project.id} no tiene título`);
    assert.ok(project.description.trim().length > 0, `${project.id} no tiene descripción`);
    assert.ok(project.imageAlt.trim().length > 0, `${project.id} no tiene texto alternativo`);
    assert.ok(['Fácil', 'Media', 'Avanzada'].includes(project.difficulty), `${project.id} tiene dificultad inválida`);
    assert.ok(project.materials.length > 0, `${project.id} no tiene materiales`);
    assert.ok(project.steps.length >= 3 && project.steps.length <= 5, `${project.id} debe tener entre 3 y 5 pasos`);
    assert.ok(project.steps.every((step) => step.trim().length > 0), `${project.id} tiene un paso vacío`);
  }
});

test('las imágenes declaradas son locales y existen', () => {
  for (const project of reuseProjects) {
    if (project.image === null) continue;
    assert.match(project.image, /^\/images\/reuse\/projects\/[a-z0-9-]+\.webp$/, `${project.id} no usa una ruta local WebP`);
    const file = path.join(root, 'public', project.image.replace(/^\//, ''));
    assert.ok(existsSync(file), `Falta la imagen ${project.image}`);
  }
});

test('no se devuelven proyectos para materiales desconocidos', () => {
  assert.deepEqual(getReuseProjects(null), []);
  assert.deepEqual(getReuseProjects(''), []);
  assert.deepEqual(getReuseProjects('textil'), []);
});
