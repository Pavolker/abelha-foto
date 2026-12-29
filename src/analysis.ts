import { isIndicators, type Indicators } from './indicators.js';
export const analysisLabels = {
  shape: 'Formato', material: 'Material aparente', colors: 'Cores visíveis', entrance: 'Entrada',
  visibleModules: 'Módulos externos visíveis', cover: 'Cobertura', support: 'Apoio',
  externalCondition: 'Aspecto externo', visibleMarkings: 'Inscrições legíveis',
} as const;
export type AnalysisStatus = 'queued' | 'processing' | 'completed' | 'failed';
export type Observation = { value: string; confidence: 'alta' | 'media'; evidence: string };
export interface AnalysisResult {
  schemaVersion: 1; analyzedAt: string; model: string; boxVisible: boolean;
  photoQuality: 'boa' | 'limitada' | 'insuficiente'; summary: string;
  fields: Record<keyof typeof analysisLabels, Observation | null>; notes: string[];
  rubricVersion?: 1; indicators?: Indicators;
}
export function visibleObservation(key: keyof typeof analysisLabels, field: Observation | null | undefined): Observation | null {
  if (!field || !/[\p{L}\p{N}]/u.test(field.value)
    || /^(?:n[aã]o\b|sem\b|ileg[ií]vel\b|indeterminado\b|desconhecido\b|n\/a\b)/i.test(field.value.trim())
    || (['material','visibleModules','visibleMarkings'].includes(key) && field.confidence !== 'alta')
    || (key === 'visibleModules' && !/^[1-9]\d?$/.test(field.value.trim()))) return null;
  return field;
}
export function isAnalysisResult(value: unknown): value is AnalysisResult {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  const short = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
  if (data.schemaVersion !== 1 || typeof data.boxVisible !== 'boolean' || !short(data.model, 150)
    || typeof data.analyzedAt !== 'string' || !Number.isFinite(Date.parse(data.analyzedAt))
    || !['boa','limitada','insuficiente'].includes(String(data.photoQuality)) || !short(data.summary, 600)
    || !Array.isArray(data.notes) || data.notes.length > 5 || !data.notes.every(note => short(note, 300))
    || !data.fields || typeof data.fields !== 'object'
    || (data.rubricVersion !== undefined && data.rubricVersion !== 1)
    || (data.rubricVersion === 1 && !isIndicators(data.indicators))) return false;
  const fields = data.fields as Record<string, unknown>;
  return Object.keys(analysisLabels).every(key => {
    const observation = fields[key];
    if (observation === null) return true;
    if (!data.boxVisible || data.photoQuality === 'insuficiente' || !observation || typeof observation !== 'object') return false;
    const field = observation as Record<string, unknown>;
    return short(field.value, 240) && ['alta','media'].includes(String(field.confidence)) && short(field.evidence, 280);
  });
}
