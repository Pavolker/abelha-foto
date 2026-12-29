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
export function visibleIndicator(key: keyof typeof indicatorLabels, source: Indicator, fields: { visibleModules?: { value: string } | null; cover?: { value: string } | null }): Indicator {
  const rating = { ...source };
  const unknown = (reason: string) => { rating.status = 'not_evaluable'; rating.score = null; rating.limitation = reason; };
  if (key === 'moduleFit' && fields.visibleModules?.value.trim() === '1') {
    rating.status = 'not_applicable'; rating.score = null;
    rating.limitation = 'A foto identifica um único corpo externo; não há encaixe entre módulos para pontuar.';
  }
  if (key === 'coverCondition') {
    if (rating.status === 'not_applicable' || (rating.status === 'assessed' && !/(telha|telhado|abrigo|protetor|cobertura\s+(maior|coletiva|individual|externa|adicional))/i.test(`${rating.evidence} ${fields.cover?.value || ''}`))) unknown('A foto não permite avaliar uma proteção externa distinta da tampa da caixa.');
  }
  if ((key === 'entranceObstruction' || key === 'entranceAccess') && rating.status === 'assessed' && rating.score !== null && rating.score < 3) {
    const object = /(objeto estranho|fita|plástico|plastico|folha|galho|pedra|papel|lixo|vegetação|vegetacao|detrito|resíduo|residuo|saco|barreira)/i.test(rating.evidence);
    const effect = /(obstru|bloque|restring|imped|barreira|cobrindo|atravess|interfer)/i.test(rating.evidence);
    const ambiguous = /(não.{0,50}(distinguir|separar|inferir|clareza)|perspectiva|desfoque|material natural|parece)/i.test(`${rating.evidence} ${rating.limitation || ''}`);
    if (!object || !effect || ambiguous) unknown('Não há evidência suficiente de um objeto estranho causando obstrução; peça da entrada ou material natural não é defeito presumido.');
  }
  return rating;
}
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
