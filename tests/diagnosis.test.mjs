import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMeliponarySummary } from '../dist/meliponary-report.js';

const photo = new Blob(['img'], { type: 'image/jpeg' });
const assessed = (score) => ({ status: 'assessed', score, evidence: 'Visível.', limitation: null });
const fullIndicators = (overrides = {}) => ({
  bodyIntegrity: assessed(3),
  moduleFit: assessed(3),
  lidCondition: assessed(3),
  supportIntegrity: assessed(3),
  entranceObstruction: assessed(3),
  entranceAccess: assessed(3),
  coverCondition: assessed(3),
  labelLegibility: assessed(3),
  imageQuality: assessed(3),
  ...overrides,
});

test('Diagnóstico agregado consolida espécies, zonas, módulos, ataques e alertas críticos', () => {
  const summary = buildMeliponarySummary([
    {
      id: '1', number: 1, createdAt: '2026-12-01T10:00:00.000Z', photo, width: 100, height: 100, ownerId: 'u',
      speciesId: 'tetragonisca-angustula', zoneId: 'zona-1', moduleCount: 3, divisionDate: '2026-10-01',
      honeyHarvestDate: '2026-12-10', honeyQuantity: '450 ml',
      analysisStatus: 'completed',
      analysis: {
        schemaVersion: 1, rubricVersion: 1, analyzedAt: '2026-12-01T10:05:00.000Z', model: 'gemini',
        boxVisible: true, photoQuality: 'boa', summary: 'Caixa ok.',
        fields: { shape: null, material: null, colors: null, entrance: null, visibleModules: null, cover: null, support: null, externalCondition: null, visibleMarkings: null },
        notes: [],
        indicators: fullIndicators({ bodyIntegrity: assessed(1) }),
      },
    },
    {
      id: '2', number: 2, createdAt: '2026-12-02T10:00:00.000Z', photo, width: 100, height: 100, ownerId: 'u',
      speciesId: 'tetragona-clavipes', zoneId: 'zona-5', moduleCount: 5,
      attackDate: '2026-12-20', attackType: 'Forídeos',
      analysisStatus: 'queued',
    },
  ]);

  assert.equal(summary.totalBoxes, 2);
  assert.equal(summary.withSpecies, 2);
  assert.equal(summary.withZone, 2);
  assert.equal(summary.withAnalysis, 1);
  assert.equal(summary.totalModules, 8);
  assert.equal(summary.avgModules, 4);
  assert.equal(summary.totalAttacks, 1);
  assert.equal(summary.totalDivisions, 1);
  assert.equal(summary.totalHarvests, 1);
  assert.equal(summary.alerts.length, 2);
  assert.ok(summary.alerts.some(a => a.boxNumber === 2 && a.severity === 'alta' && a.title.includes('Forídeos')));
  assert.ok(summary.alerts.some(a => a.boxNumber === 1 && a.severity === 'alta' && a.detail.includes('Integridade do corpo')));
});
