import { GoogleGenAI } from '@google/genai';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AnalysisError, type GeminiInteractionRunner, type AnalysisResult } from './analysis.js';

export const diagnosisSchema = z.object({
  overallStatus: z.enum(['saudavel', 'atencao', 'critico']),
  executiveSummary: z.string().min(1).max(1200),
  strengths: z.array(z.string().min(1).max(300)).max(6),
  risksAndAlerts: z.array(z.string().min(1).max(300)).max(8),
  priorityActions: z.array(z.object({
    priority: z.enum(['alta', 'media', 'baixa']),
    action: z.string().min(1).max(300),
    target: z.string().min(1).max(120),
  }).strict()).max(8),
  zoneInsights: z.array(z.object({
    zone: z.string().min(1).max(60),
    summary: z.string().min(1).max(300),
  }).strict()).max(6),
  limitations: z.array(z.string().min(1).max(300)).max(5),
}).strict();

export type MeliponaryDiagnosis = z.infer<typeof diagnosisSchema> & {
  generatedAt: string;
  model: string;
  totalBoxes: number;
};

interface BoxRow {
  number: number;
  captured_at: Date;
  species_id: string | null;
  zone_id: string | null;
  box_origin: string | null;
  box_created_date: string | null;
  division_date: string | null;
  attack_date: string | null;
  attack_type: string | null;
  honey_harvest_date: string | null;
  honey_quantity: string | null;
  module_count: number | null;
  user_note: string | null;
  analysis_status: string;
  analysis_result: AnalysisResult | null;
}

const SPECIES_NAMES: Record<string, string> = {
  'tetragona-clavipes': 'Borá (Tetragona clavipes)',
  'tetragonisca-angustula': 'Jataí (Tetragonisca angustula)',
  'leurotrigona-muelleri': 'Lambe-Olhos (Leurotrigona muelleri)',
  'melipona-quadrifasciata': 'Mandaçaia MQA (Melipona quadrifasciata anthidioides)',
  'scaptotrigona-postica': 'Mandaguari Preta (Scaptotrigona postica)',
  'plebeia-droryana': 'Mirim Droryana (Plebeia droryana)',
  'scaptotrigona-bipunctata': 'Tubuna (Scaptotrigona bipunctata)',
  'melipona-flavolineata': 'Uruçu Amarela (Melipona flavolineata)',
};

const diagnosisInstructions = `Você é um especialista sênior em meliponicultura (criação racional de abelhas sem ferrão nativas do Brasil).
Analise os dados consolidados das fichas de todas as caixas de um meliponário e produza um diagnóstico técnico sintético, prático e acionável em português brasileiro.

Regras:
1. Baseie-se ESTRITAMENTE nos dados fornecidos (números das caixas, espécies, zonas 1 a 5, datas de criação/divisão/ataque/colheita, módulos, anotações e indicadores visuais externos).
2. Não invente dados ausentes. Se muitas caixas estiverem sem espécie, sem zona ou sem análise visual, aponte isso claramente em limitations e priorityActions.
3. Cruzamentos importantes que um especialista deve avaliar:
   - Concentração de ataques (forídeos, formigas, abelha-limão, etc.) por zona ou espécie;
   - Estado físico externo recorrente (cobertura, tampa, apoio, entrada obstruída, encaixe de módulos) com notas 1 (Ruim) ou 2 (Regular);
   - Equilíbrio do plantel (diversidade de espécies, número de módulos, divisões recentes e colheitas);
   - Compatibilidade de manejo territorial (ex.: Borá/Tetragona clavipes é muito defensiva e pode invadir ninhos vizinhos se muito próxima).
4. Cite os números das caixas (ex.: "Caixa 004") e as zonas (ex.: "Zona 3") ao recomendar ações concretas.
5. Nunca dê diagnóstico clínico interno de saúde da colônia sem evidência; mantenha o rigor técnico sobre o que é externo/manejo.`;

export class MeliponaryDiagnoser {
  private readonly run: GeminiInteractionRunner;
  constructor(
    private readonly pool: Pool,
    apiKey: string,
    private readonly model = 'gemini-3.5-flash-lite',
    runner?: GeminiInteractionRunner,
  ) {
    if (runner) {
      this.run = runner;
    } else {
      const ai = new GoogleGenAI({ apiKey });
      this.run = (params, options) => ai.interactions.create(params as Parameters<typeof ai.interactions.create>[0], options) as Promise<ReturnType<GeminiInteractionRunner> extends Promise<infer R> ? R : never>;
    }
  }

  async diagnose(clientId: string): Promise<MeliponaryDiagnosis> {
    const result = await this.pool.query<BoxRow>(
      `SELECT number, captured_at, species_id, zone_id, box_origin, box_created_date, division_date,
              attack_date, attack_type, honey_harvest_date, honey_quantity, module_count, user_note,
              analysis_status, analysis_result
       FROM boxes
       WHERE client_id=$1 AND deleted_at IS NULL
       ORDER BY number ASC`,
      [clientId],
    );

    if (!result.rows.length) {
      throw new Error('NO_BOXES');
    }

    const boxesPayload = result.rows.map(row => ({
      caixa: row.number,
      especie: row.species_id ? (SPECIES_NAMES[row.species_id] || row.species_id) : null,
      zona: row.zone_id,
      origem: row.box_origin,
      dataCriacao: row.box_created_date,
      dataDivisao: row.division_date,
      dataAtaque: row.attack_date,
      tipoAtaque: row.attack_type,
      dataMel: row.honey_harvest_date,
      qtdMel: row.honey_quantity,
      modulos: row.module_count,
      anotacao: row.user_note,
      analiseFoto: row.analysis_status === 'completed' && row.analysis_result ? {
        qualidadeFoto: row.analysis_result.photoQuality,
        resumo: row.analysis_result.summary,
        indicadores: row.analysis_result.indicators
          ? Object.fromEntries(
              Object.entries(row.analysis_result.indicators).map(([k, v]) => [k, v.score ?? v.status]),
            )
          : null,
      } : row.analysis_status,
    }));

    let response;
    try {
      response = await this.run({
        model: this.model,
        store: false,
        system_instruction: diagnosisInstructions,
        input: [
          {
            type: 'text',
            text: `Data de referência: ${new Date().toISOString().slice(0, 10)}. Total de caixas: ${boxesPayload.length}.\nDados das fichas:\n${JSON.stringify(boxesPayload)}`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: z.toJSONSchema(diagnosisSchema, { target: 'draft-7' }),
        },
        generation_config: { max_output_tokens: 4096 },
      }, { signal: AbortSignal.timeout(90_000) });
    } catch (error) {
      const status = typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status?: unknown }).status) : 0;
      const rawMessage = error instanceof Error ? error.message : String(error);
      console.error(`Erro no diagnóstico Gemini (model=${this.model}, status=${status}): ${rawMessage.slice(0, 300)}`);
      if (status === 402 || /billing|credit|payment|hard_limit/.test(rawMessage.toLowerCase())) throw new AnalysisError('billing');
      throw new AnalysisError('unavailable', status === 0 || status === 429 || status >= 500);
    }

    try {
      if (response.status && response.status !== 'completed') throw new Error(`Status ${response.status}`);
      const text = response.output_text ?? (response.outputs || []).filter(item => item.type === 'text').map(item => item.text || '').join('');
      if (!text) throw new Error('Resposta vazia');
      const parsed = diagnosisSchema.parse(JSON.parse(text));
      return {
        ...parsed,
        generatedAt: new Date().toISOString(),
        model: this.model,
        totalBoxes: result.rows.length,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`Diagnóstico inválido do Gemini (model=${this.model}): ${msg.slice(0, 300)}`);
      throw new AnalysisError('invalid_response');
    }
  }
}
