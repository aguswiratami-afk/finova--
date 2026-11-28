import {GoogleGenAI, Type} from '@google/genai';
import {AppError} from '../src/lib/errors/app-error.ts';
import type {AiAssistantStructuredOutput, AnalyticsOverviewPayload} from '../src/types/analytics.ts';
import type {LocaleCode} from '../src/types/domain.ts';

export const FINOVA_AI_PROMPT_VERSION = 'finova-decision-support-v1.0';
export const FINOVA_AI_MODEL = 'gemini-4-hydrogen';

export interface AiInteractionLogRecord {
  id: string;
  company_id: string;
  actor_user_id: string;
  model_name: string;
  prompt_version: string;
  question: string;
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  cited_sources: string[];
  latency_ms: number;
  created_at: string;
}

const interactionLogs: AiInteractionLogRecord[] = [];

export function getAiLogsForCompany(companyId: string): AiInteractionLogRecord[] {
  return interactionLogs.filter((l) => l.company_id === companyId).slice(0, 25);
}

export async function queryFinancialAiAssistant(params: {
  companyId: string;
  actorUserId: string;
  question: string;
  locale: LocaleCode;
  overview: AnalyticsOverviewPayload;
}): Promise<AiAssistantStructuredOutput> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AppError(
      'SERVICE_UNAVAILABLE',
      'GEMINI_API_KEY belum dikonfigurasi pada server Secrets. Fitur Asisten AI tidak dapat diproses tanpa kunci API yang valid.',
      503,
    );
  }

  // Least-privilege context payload: only aggregated metrics user is already authorized to see
  const contextDigest = {
    company_code: params.overview.company.company_code,
    company_name: params.overview.company.company_name,
    currency: params.overview.company.base_currency,
    data_origin: params.overview.data_origin,
    period_filter: params.overview.filters.fiscal_period,
    department_filter: params.overview.filters.department_id,
    reconciliation: params.overview.reconciliation_proof,
    kpis: params.overview.kpis.map((k) => ({
      id: k.kpiId,
      name: params.locale === 'id' ? k.nameId : k.nameEn,
      value: k.value,
      unit: k.unit,
      completeness: k.dataCompleteness,
      caveat: k.caveat,
    })),
    open_risks: params.overview.risk_alerts.map((r) => ({
      rule: r.detectionRuleCode,
      severity: r.severity,
      metric: r.affectedMetric,
      observed: r.observedValue,
      threshold: r.thresholdValue,
    })),
    root_causes: params.overview.root_causes.map((rc) => ({
      dept: rc.departmentName,
      account: rc.accountName,
      category: rc.causeCategory,
      epistemic: rc.epistemicLabel,
      variance: rc.varianceImpactAmount,
    })),
    data_quality_open: params.overview.data_quality_issues.length,
    forecast_accuracy: params.overview.forecast_accuracy,
  };

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const started = Date.now();
  const systemInstruction =
    params.locale === 'id'
      ? 'Anda adalah Financial Decision Support Assistant FINOVA. Aturan wajib: (1) Gunakan hanya angka dari CONTEXT JSON yang diberikan—dilarang mengarang angka atau asumsi baru tanpa bukti; (2) Pisahkan fakta terobservasi dari interpretasi analitis; (3) Nyatakan keterbatasan data dengan jujur (misalnya jika data_origin adalah SANDBOX_SAMPLE atau COMPANY_LEDGER_EMPTY); (4) Jangan pernah menyetujui budget atau mengubah transaksi; (5) Balas dalam Bahasa Indonesia profesional.'
      : 'You are FINOVA Financial Decision Support Assistant. Mandatory rules: (1) Cite only figures present in CONTEXT JSON—never fabricate metrics; (2) Strictly separate observed facts from analytical interpretation; (3) Disclose data limitations transparently (including SANDBOX_SAMPLE or COMPANY_LEDGER_EMPTY); (4) Never approve budgets or mutate transactions; (5) Respond in professional English.';

  try {
    const response = await ai.models.generateContent({
      model: FINOVA_AI_MODEL,
      contents: `CONTEXT JSON:\n${JSON.stringify(contextDigest)}\n\nMANAGEMENT QUESTION:\n${params.question}`,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            observed_facts: {
              type: Type.ARRAY,
              items: {type: Type.STRING},
              description: 'Fakta terverifikasi langsung dari KPI/varians/alert pada CONTEXT JSON.',
            },
            interpretation: {
              type: Type.STRING,
              description: 'Penjelasan analitis mengenai penyebab atau implikasi bisnis yang terpisah dari fakta.',
            },
            data_limitations: {
              type: Type.ARRAY,
              items: {type: Type.STRING},
              description: 'Keterbatasan cakupan data, periode belum rekonsiliasi, atau status sampel.',
            },
            cited_sources: {
              type: Type.ARRAY,
              items: {type: Type.STRING},
              description: 'Daftar KPI ID, Rule Code, atau sumber metrik yang dirujuk.',
            },
            recommended_actions: {
              type: Type.ARRAY,
              items: {type: Type.STRING},
              description: 'Rekomendasi tindakan manajemen yang dapat diverifikasi manusia.',
            },
            confidence: {
              type: Type.STRING,
              description: 'LOW, MEDIUM, atau HIGH berdasarkan kelengkapan data.',
            },
          },
        },
      },
    });

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText) as Partial<AiAssistantStructuredOutput>;
    const confidence =
      parsed.confidence === 'HIGH' || parsed.confidence === 'LOW' ? parsed.confidence : 'MEDIUM';

    const result: AiAssistantStructuredOutput = {
      observed_facts: Array.isArray(parsed.observed_facts) ? parsed.observed_facts : [],
      interpretation: parsed.interpretation || '',
      data_limitations: Array.isArray(parsed.data_limitations) ? parsed.data_limitations : [],
      cited_sources: Array.isArray(parsed.cited_sources) ? parsed.cited_sources : [],
      recommended_actions: Array.isArray(parsed.recommended_actions) ? parsed.recommended_actions : [],
      confidence,
      model_name: FINOVA_AI_MODEL,
      prompt_version: FINOVA_AI_PROMPT_VERSION,
      generated_at: new Date().toISOString(),
    };

    interactionLogs.unshift({
      id: `AI-${Date.now()}`,
      company_id: params.companyId,
      actor_user_id: params.actorUserId,
      model_name: FINOVA_AI_MODEL,
      prompt_version: FINOVA_AI_PROMPT_VERSION,
      question: params.question,
      confidence: result.confidence,
      cited_sources: result.cited_sources,
      latency_ms: Date.now() - started,
      created_at: result.generated_at,
    });

    return result;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : 'Upstream Gemini API request failed.';
    throw new AppError('SERVICE_UNAVAILABLE', `Layanan AI Assistant gagal merespons: ${msg}`, 502);
  }
}
