import assert from 'node:assert/strict';
import test from 'node:test';
import {
  agencies,
  getAgencyRequirement,
  inferMaterialId,
  validateAgencyData,
} from '../src/data/agencies.mjs';

test('validates the four demonstrative agencies with unique ids and consistent requirements', () => {
  assert.equal(validateAgencyData(agencies).length, 0);
  assert.equal(new Set(agencies.map((agency) => agency.id)).size, agencies.length);
  assert.ok(agencies.every((agency) => agency.verificationStatus === 'demo'));
});

test('rejects duplicate agency ids and duplicate materials within an agency', () => {
  const duplicateAgency = structuredClone(agencies[0]);
  duplicateAgency.id = agencies[1].id;
  assert.ok(validateAgencyData([duplicateAgency, agencies[1]]).some((error) => /duplicado/i.test(error)));

  const duplicateMaterial = structuredClone(agencies[0]);
  duplicateMaterial.materials.push({ ...duplicateMaterial.materials[0] });
  assert.ok(validateAgencyData([duplicateMaterial]).some((error) => /duplicado/i.test(error)));
});

test('rejects negative prices, non-positive minimum weights, unknown materials and invalid currencies', () => {
  const invalid = structuredClone(agencies[0]);
  invalid.materials[0].pricePerKg = -1;
  invalid.materials[1].minimumKg = 0;
  invalid.materials[2].currency = 'USD';
  invalid.materials[2].materialId = 'unknown';
  const errors = validateAgencyData([invalid]);
  assert.ok(errors.some((error) => /Precio inválido/i.test(error)));
  assert.ok(errors.some((error) => /Peso mínimo inválido/i.test(error)));
  assert.ok(errors.some((error) => /Moneda inválida/i.test(error)));
  assert.ok(errors.some((error) => /Material desconocido/i.test(error)));
});

test('allows optional contact and location fields and exposes requirements for future lookup', () => {
  const agency = structuredClone(agencies[0]);
  delete agency.phone;
  delete agency.whatsapp;
  delete agency.address;
  delete agency.schedule;
  delete agency.zone;

  assert.equal(validateAgencyData([agency]).length, 0);
  assert.equal(getAgencyRequirement(agency, 'plastic').minimumKg, 5);
  assert.equal(getAgencyRequirement(agency, 'organic'), undefined);
});

test('evaluates exact minimum, lower weight, higher weight and missing prices', async () => {
  const { evaluateAgencies } = await import('../src/data/agencies.mjs');
  assert.equal(inferMaterialId('Botella PET de plástico'), 'plastic');

  const exact = evaluateAgencies('plastic', 5);
  assert.ok(exact.eligible.some((item) => item.agency.id === 'ag-1'));
  assert.equal(exact.eligible.find((item) => item.agency.id === 'ag-1').estimatedTotal, 14);

  const low = evaluateAgencies('plastic', 4);
  assert.ok(low.ineligible.some((item) => item.agency.id === 'ag-1' && item.missingKg === 1));

  const high = evaluateAgencies('plastic', 6);
  assert.equal(high.eligible.find((item) => item.agency.id === 'ag-1').estimatedTotal, 16.8);

  const noPrice = evaluateAgencies('electronic', 10);
  const ag3 = noPrice.eligible.find((item) => item.agency.id === 'ag-3');
  assert.ok(ag3);
  assert.equal(ag3.estimatedTotal, null);
  assert.equal(ag3.requirement.pricePerKg, null);
});

test('prioritizes the explicitly declared material over the object and components', () => {
  const cases = [
    ['Botella de vidrio', 'glass'],
    ['Botella PET', 'plastic'],
    ['Botella de plástico', 'plastic'],
    ['Frasco de vidrio', 'glass'],
    ['Lata metálica', 'metal'],
    ['Caja de cartón', 'paper-cardboard'],
    ['Objeto electrónico', 'electronic'],
    ['Material orgánico', 'organic'],
    ['Botella', 'plastic'],
    ['Botella con tapa metálica', 'plastic'],
    ['Botella con etiqueta de papel', 'plastic'],
    ['Botella de vidrio con tapa metálica', 'glass'],
    ['Botella de plástico con tapa de vidrio', 'plastic'],
    ['Vidrio — Botella', 'glass'],
    ['Botella-de-vidrio', 'glass'],
  ];

  for (const [text, expected] of cases) {
    assert.equal(inferMaterialId(text), expected, text);
  }
});
