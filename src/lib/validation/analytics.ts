import {z} from 'zod';

export const whatIfRequestSchema = z.object({
  revenue_growth_pct: z.number().min(-80).max(200).default(0),
  selling_price_pct: z.number().min(-50).max(100).default(0),
  sales_volume_pct: z.number().min(-80).max(200).default(0),
  material_cost_pct: z.number().min(-50).max(150).default(0),
  labor_cost_pct: z.number().min(-30).max(100).default(0),
  fx_rate_pct: z.number().min(-50).max(100).default(0),
  interest_rate_bps: z.number().min(-500).max(1000).default(0),
  inflation_pct: z.number().min(-10).max(50).default(0),
  capex_delta: z.number().min(-100000000000).max(100000000000).default(0),
});

export const createActionPlanSchema = z.object({
  related_alert_id: z.string().max(80).nullable().optional(),
  action_title: z.string().trim().min(4, 'Judul tindakan minimal 4 karakter').max(160),
  description: z.string().trim().min(4, 'Deskripsi minimal 4 karakter').max(500),
  related_metric: z.string().trim().min(2).max(100),
  owner_name: z.string().trim().min(2).max(100),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  expected_financial_impact: z.string().regex(/^-?\d+(\.\d{1,4})?$/, 'Nilai dampak harus numerik valid'),
});

export const updateActionStatusSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'PENDING_REVIEW', 'COMPLETED', 'REJECTED', 'CANCELLED']),
  realized_financial_impact: z
    .string()
    .regex(/^-?\d+(\.\d{1,4})?$/)
    .nullable()
    .optional(),
});

export const aiAssistantQuerySchema = z.object({
  question: z.string().trim().min(5, 'Pertanyaan minimal 5 karakter').max(600),
  locale: z.enum(['id', 'en']).default('id'),
  fiscal_period: z.string().max(20).optional(),
  department_id: z.string().max(64).optional(),
});
