import type { BoxRecord } from './store.js';
import { indicatorLabels, visibleIndicator } from './indicators.js';
type IndicatorKey = keyof typeof indicatorLabels;
import { findSpecies } from './species.js';
import { TERRITORY_ZONES, findZone } from './zones.js';

export interface CountBucket {
  id: string;
  label: string;
  count: number;
}

export interface IndicatorSummary {
  key: IndicatorKey;
  label: string;
  assessed: number;
  average: number | null;
  good: number;
  regular: number;
  poor: number;
}

export interface BoxAlert {
  boxId: string;
  boxNumber: number;
  severity: 'alta' | 'media';
  title: string;
  detail: string;
}

export interface MeliponarySummary {
  totalBoxes: number;
  withSpecies: number;
  withZone: number;
  withAnalysis: number;
  totalModules: number;
  avgModules: number | null;
  totalAttacks: number;
  totalDivisions: number;
  totalHarvests: number;
  bySpecies: CountBucket[];
  byZone: CountBucket[];
  indicators: IndicatorSummary[];
  alerts: BoxAlert[];
  recentAttacks: { boxId: string; boxNumber: number; date: string; type: string; zone: string | null }[];
  recentHarvests: { boxId: string; boxNumber: number; date: string; quantity: string; species: string | null }[];
}

const INDICATOR_KEYS = Object.keys(indicatorLabels) as IndicatorKey[];

export function buildMeliponarySummary(records: BoxRecord[]): MeliponarySummary {
  const speciesCounts = new Map<string, CountBucket>();
  const zoneCounts = new Map<string, CountBucket>(
    TERRITORY_ZONES.map(zone => [zone.id, { id: zone.id, label: zone.name, count: 0 }]),
  );

  const indicatorStats = new Map<IndicatorKey, { sum: number; assessed: number; good: number; regular: number; poor: number }>(
    INDICATOR_KEYS.map(key => [key, { sum: 0, assessed: 0, good: 0, regular: 0, poor: 0 }]),
  );

  const alerts: BoxAlert[] = [];
  const recentAttacks: MeliponarySummary['recentAttacks'] = [];
  const recentHarvests: MeliponarySummary['recentHarvests'] = [];

  let withSpecies = 0;
  let withZone = 0;
  let withAnalysis = 0;
  let totalModules = 0;
  let boxesWithModules = 0;
  let totalDivisions = 0;

  for (const record of records) {
    const species = findSpecies(record.speciesId);
    if (species) {
      withSpecies++;
      const bucket = speciesCounts.get(species.id) || { id: species.id, label: species.commonName, count: 0 };
      bucket.count++;
      speciesCounts.set(species.id, bucket);
    } else {
      const bucket = speciesCounts.get('_none') || { id: '_none', label: 'Sem espécie', count: 0 };
      bucket.count++;
      speciesCounts.set('_none', bucket);
    }

    const zone = findZone(record.zoneId);
    if (zone) {
      withZone++;
      zoneCounts.get(zone.id)!.count++;
    } else {
      const bucket = zoneCounts.get('_none') || { id: '_none', label: 'Sem zona', count: 0 };
      bucket.count++;
      zoneCounts.set('_none', bucket);
    }

    if (record.moduleCount != null && record.moduleCount > 0) {
      totalModules += record.moduleCount;
      boxesWithModules++;
    }
    if (record.divisionDate) totalDivisions++;

    if (record.attackDate || record.attackType) {
      recentAttacks.push({
        boxId: record.id,
        boxNumber: record.number,
        date: record.attackDate || '',
        type: record.attackType || 'Ataque registrado',
        zone: zone?.name || null,
      });
      alerts.push({
        boxId: record.id,
        boxNumber: record.number,
        severity: 'alta',
        title: `Caixa ${String(record.number).padStart(3, '0')} · ${record.attackType || 'Ataque registrado'}`,
        detail: [record.attackDate ? `Data: ${record.attackDate}` : null, zone?.name || null].filter(Boolean).join(' · ') || 'Verificar colônia',
      });
    }

    if (record.honeyHarvestDate || record.honeyQuantity) {
      recentHarvests.push({
        boxId: record.id,
        boxNumber: record.number,
        date: record.honeyHarvestDate || '',
        quantity: record.honeyQuantity || 'Quantidade não informada',
        species: species?.commonName || null,
      });
    }

    if (record.analysis && record.analysisStatus === 'completed') {
      withAnalysis++;
      const poorLabels: string[] = [];
      const regularLabels: string[] = [];
      for (const key of INDICATOR_KEYS) {
        const raw = record.analysis.indicators?.[key];
        if (!raw) continue;
        const rating = visibleIndicator(key, raw, record.analysis.fields);
        if (rating.status !== 'assessed' || rating.score == null) continue;
        const stat = indicatorStats.get(key)!;
        stat.assessed++;
        stat.sum += rating.score;
        if (rating.score === 3) stat.good++;
        else if (rating.score === 2) {
          stat.regular++;
          if (key !== 'imageQuality') regularLabels.push(indicatorLabels[key]);
        } else if (rating.score === 1) {
          stat.poor++;
          if (key !== 'imageQuality') poorLabels.push(indicatorLabels[key]);
        }
      }
      if (poorLabels.length > 0) {
        alerts.push({
          boxId: record.id,
          boxNumber: record.number,
          severity: 'alta',
          title: `Caixa ${String(record.number).padStart(3, '0')} · ${poorLabels.length} ${poorLabels.length === 1 ? 'item crítico' : 'itens críticos'}`,
          detail: poorLabels.join(', '),
        });
      } else if (regularLabels.length >= 2) {
        alerts.push({
          boxId: record.id,
          boxNumber: record.number,
          severity: 'media',
          title: `Caixa ${String(record.number).padStart(3, '0')} · Atenção visual`,
          detail: `Regular em: ${regularLabels.join(', ')}`,
        });
      }
    }
  }

  recentAttacks.sort((a, b) => b.date.localeCompare(a.date));
  recentHarvests.sort((a, b) => b.date.localeCompare(a.date));
  alerts.sort((a, b) => (a.severity === b.severity ? a.boxNumber - b.boxNumber : a.severity === 'alta' ? -1 : 1));

  const indicators: IndicatorSummary[] = INDICATOR_KEYS.map(key => {
    const stat = indicatorStats.get(key)!;
    return {
      key,
      label: indicatorLabels[key],
      assessed: stat.assessed,
      average: stat.assessed > 0 ? Number((stat.sum / stat.assessed).toFixed(2)) : null,
      good: stat.good,
      regular: stat.regular,
      poor: stat.poor,
    };
  });

  const bySpecies = [...speciesCounts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const byZone = [...zoneCounts.values()].filter(bucket => bucket.count > 0 || bucket.id !== '_none');

  return {
    totalBoxes: records.length,
    withSpecies,
    withZone,
    withAnalysis,
    totalModules,
    avgModules: boxesWithModules > 0 ? Number((totalModules / boxesWithModules).toFixed(1)) : null,
    totalAttacks: recentAttacks.length,
    totalDivisions,
    totalHarvests: recentHarvests.length,
    bySpecies,
    byZone,
    indicators,
    alerts,
    recentAttacks,
    recentHarvests,
  };
}
