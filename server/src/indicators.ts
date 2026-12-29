import { z } from 'zod';

const indicator = z.object({
  status: z.enum(['assessed', 'not_evaluable', 'not_applicable']),
  score: z.number().int().min(1).max(3).nullable(),
  evidence: z.string().min(1).max(320),
  limitation: z.string().min(1).max(280).nullable(),
}).strict();
export const indicatorsSchema = z.object({
  bodyIntegrity: indicator, moduleFit: indicator, lidCondition: indicator,
  supportIntegrity: indicator, entranceObstruction: indicator, entranceAccess: indicator,
  coverCondition: indicator, labelLegibility: indicator,
}).strict();
export type Indicator = z.infer<typeof indicator>;
export type Indicators = z.infer<typeof indicatorsSchema> & { imageQuality: Indicator };
export const indicatorInstructions = `Aplique também a rubrica external-1 aos indicadores, sem nota geral e sem diagnóstico biológico.
score: 3=bom, 2=regular/atenção, 1=ruim/problema visível. Cada nota exige evidence curta do sinal concreto.
status assessed exige score 1/2/3; not_evaluable e not_applicable exigem score null e limitation explicando por quê.
Use not_evaluable quando faltar nitidez, enquadramento ou contexto. Use not_applicable somente quando o elemento claramente não se aplica.
Uma face oculta não está boa: avalie apenas a região visível, identificando a limitação. Não use a confiança para inventar nota.
Critérios específicos, na ordem 3 / 2 / 1:
bodyIntegrity: corpo sem dano aberto nas faces avaliadas / dano superficial localizado sem abertura / rachadura aberta, ruptura ou parte faltante indevida.
moduleFit: corpos claramente distintos alinhados sem fresta indevida / desalinhamento localizado sem separação aberta / corpos deslocados ou fresta indevida claramente aberta.
Não confunda módulos com tábuas, decoração ou fita; corpo único claramente identificável é not_applicable.
lidCondition: tampa íntegra e assentada / borda danificada ou deslocamento localizado / tampa quebrada ou deslocada deixando abertura superior exposta.
supportIntegrity: elementos visíveis íntegros e apoio sob a caixa / desgaste ou fissura localizada / peça quebrada ou apoio interrompido.
Não teste estabilidade, resistência ou fixação pela aparência; não confunda perspectiva com inclinação real.
entranceObstruction: passagem visível sem objeto estranho / objeto estranho restringindo parte / objeto estranho bloqueando a passagem.
Resina, cera, barro, cerume, geoprópolis e tubos naturais não são obstrução artificial presumida. Material ambíguo é not_evaluable.
entranceAccess: região imediatamente à frente livre de barreiras / interferência parcial por folha ou objeto / barreira diretamente sobre o acesso.
Não classifique vegetação ao fundo como obstáculo. Se não puder distinguir os planos, use not_evaluable.
Peça de entrada, redutor e construção natural não recebem nota 1/2 só por estarem próximos da abertura: identifique um objeto estranho e o efeito visível de bloqueio, ou use not_evaluable.
coverCondition: cobertura protetora individual OU abrigo coletivo visível íntegro sobre a caixa / dano ou deslocamento localizado / ruptura ou deslocamento da proteção existente expondo a região.
Não confunda cobertura de proteção com tampa; não penalize falta de telha individual quando existir abrigo coletivo.
Não ver o telhado não significa ausência de proteção: not_evaluable. Não infira impermeabilidade, temperatura ou proteção diária.
labelLegibility: identificação física existente totalmente legível / parcialmente legível / presente, mas ilegível.
Sem identificação física aparente e com região adequada visível: not_applicable. Região oculta: not_evaluable. Não complete texto ausente.
Somente código/placa de identificação da caixa conta para labelLegibility; marca de produto, texto no apoio e decoração não contam.
Caixa escura, antiga, rústica, sem pintura ou com manchas não recebe nota ruim por esses motivos. Manchas não comprovam fungo, umidade ou apodrecimento.
Forma, material e cores não recebem notas. Não pontue força, saúde, rainha, cria, reservas, população, produtividade ou infestação.`;

export function normalizeIndicators(value: z.infer<typeof indicatorsSchema>, boxVisible: boolean, quality: 'boa' | 'limitada' | 'insuficiente', fields?: { visibleModules?: { value: string } | null; cover?: { value: string } | null }): Indicators {
  for (const key of Object.keys(value) as (keyof typeof value)[]) {
    const entry = value[key];
    const unknown = (reason: string) => { entry.status = 'not_evaluable'; entry.score = null; entry.limitation = reason; };
    if (key === 'moduleFit' && fields?.visibleModules?.value.trim() === '1') {
      entry.status = 'not_applicable'; entry.score = null;
      entry.limitation = 'A foto identifica um único corpo externo; não há encaixe entre módulos para pontuar.';
    }
    if (key === 'coverCondition') {
      const protection = `${entry.evidence} ${fields?.cover?.value || ''}`;
      if (entry.status === 'not_applicable' || (entry.status === 'assessed' && !/(telha|telhado|abrigo|protetor|cobertura\s+(maior|coletiva|individual|externa|adicional))/i.test(protection))) {
        unknown('A foto não permite avaliar uma proteção externa distinta da tampa da caixa.');
      }
    }
    if ((key === 'entranceObstruction' || key === 'entranceAccess') && entry.status === 'assessed' && entry.score !== null && entry.score < 3) {
      const evidence = entry.evidence;
      const context = `${evidence} ${entry.limitation || ''}`;
      const identifiedObject = /(objeto estranho|fita|plástico|plastico|folha|galho|pedra|papel|lixo|vegetação|vegetacao|detrito|resíduo|residuo|saco|barreira)/i.test(evidence);
      const visibleEffect = /(obstru|bloque|restring|imped|barreira|cobrindo|atravess|interfer)/i.test(evidence);
      const ambiguity = /(não.{0,50}(distinguir|separar|inferir|clareza)|perspectiva|desfoque|material natural|parece)/i.test(context);
      if (!identifiedObject || !visibleEffect || ambiguity) unknown('Não há evidência suficiente de um objeto estranho causando obstrução; peça da entrada ou material natural não é defeito presumido.');
    }
    if (!boxVisible || quality === 'insuficiente') {
      entry.status = 'not_evaluable'; entry.score = null;
      entry.limitation = !boxVisible ? 'A caixa principal não pôde ser identificada.' : 'A imagem não permite avaliar este componente.';
      entry.evidence = entry.limitation;
    } else if (entry.status !== 'assessed') {
      entry.score = null;
      entry.limitation ||= entry.status === 'not_applicable' ? 'Este componente não se aplica à estrutura observada.' : 'Falta evidência visual suficiente.';
    } else if (entry.score === null) {
      entry.status = 'not_evaluable'; entry.limitation ||= 'Não há evidência suficiente para atribuir uma nota.';
    }
  }
  return { ...value, imageQuality: {
    status: 'assessed', score: !boxVisible || quality === 'insuficiente' ? 1 : quality === 'limitada' ? 2 : 3,
    evidence: !boxVisible ? 'A caixa principal não está identificável na imagem.' : quality === 'boa' ? 'A foto foi classificada como boa para observar os detalhes disponíveis.' : quality === 'limitada' ? 'A foto permite observações, com limitações de enquadramento ou nitidez.' : 'A foto foi classificada como insuficiente para a avaliação.',
    limitation: 'Esta nota avalia a fotografia, não a caixa ou a saúde da colônia.',
  } };
}
