export const indicatorLabels = {
  bodyIntegrity: 'Integridade do corpo', moduleFit: 'Encaixe dos módulos', lidCondition: 'Condição da tampa',
  supportIntegrity: 'Integridade visual do apoio', entranceObstruction: 'Passagem da entrada', entranceAccess: 'Acesso imediato à entrada',
  coverCondition: 'Cobertura de proteção', labelLegibility: 'Legibilidade da identificação', imageQuality: 'Qualidade da fotografia',
} as const;
export interface Indicator {
  status: 'assessed' | 'not_evaluable' | 'not_applicable';
  score: 1 | 2 | 3 | null; evidence: string; limitation: string | null;
}
export type Indicators = Record<keyof typeof indicatorLabels, Indicator>;
export function isIndicators(value: unknown): value is Indicators {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  return Object.keys(indicatorLabels).every(key => {
    const entry = data[key];
    if (!entry || typeof entry !== 'object') return false;
    const rating = entry as Record<string, unknown>;
    return ['assessed','not_evaluable','not_applicable'].includes(String(rating.status))
      && (rating.status === 'assessed' ? [1,2,3].includes(rating.score as number) : rating.score === null)
      && typeof rating.evidence === 'string' && rating.evidence.length > 0 && rating.evidence.length <= 320
      && (rating.limitation === null || (typeof rating.limitation === 'string' && rating.limitation.length > 0 && rating.limitation.length <= 280));
  });
}
export function indicatorCaption(entry: Indicator): string {
  if (entry.status === 'not_applicable') return 'Não aplicável';
  if (entry.status !== 'assessed') return 'Não avaliável';
  return `${entry.score} · ${entry.score === 3 ? 'Bom' : entry.score === 2 ? 'Regular' : 'Ruim'}`;
}
