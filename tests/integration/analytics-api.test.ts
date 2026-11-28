import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {createApp} from '@/server/app';
import {DEV_SAMPLE_IDS} from '@/server/auth-store';

describe('FINOVA Tahap 9 Analytics API, RBAC, Tenant Isolation & Reconciliation', () => {
  const app = createApp();

  it('rejects unauthenticated analytics requests with 401 and attaches Request/Correlation IDs', async () => {
    const res = await request(app)
      .get('/api/analytics/overview')
      .set('X-Correlation-Id', 'corr-test-123');
    expect(res.status).toBe(401);
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['x-correlation-id']).toBe('corr-test-123');
  });

  it('returns honest empty ledger state for newly registered companies and blocks empty What-If', async () => {
    const agent = request.agent(app);
    const uniqueEmail = `newowner.${Date.now()}@finova.co.id`;
    const uniqueCode = `NEW-${Date.now().toString().slice(-5)}`;

    const regRes = await agent.post('/api/auth/register').send({
      full_name: 'Dewi Anggraini',
      email: uniqueEmail,
      password: 'StrongPassword99!',
      company_name: 'PT Baru Mandiri',
      company_code: uniqueCode,
      base_currency: 'IDR',
      default_locale: 'id',
    });
    expect(regRes.status).toBe(201);

    const overviewRes = await agent.get('/api/analytics/overview');
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.data_origin).toBe('COMPANY_LEDGER_EMPTY');
    expect(overviewRes.body.data.pnl_rows.every((r: {actualAmount: string}) => Number(r.actualAmount) === 0)).toBe(
      true,
    );

    const simRes = await agent.post('/api/analytics/what-if').send({revenue_growth_pct: 5});
    expect(simRes.status).toBe(400);
  });

  it('enforces RBAC permissions on export/action-plans across CFO vs READ_ONLY companies and reconciles CSV export', async () => {
    const agent = request.agent(app);

    // 1. Login as development sample -> active COMP-DEMO-01 (CFO role)
    const devRes = await agent.post('/api/auth/dev-sample');
    expect(devRes.status).toBe(200);
    expect(devRes.body.data.active_company.company_id).toBe(DEV_SAMPLE_IDS.COMP_1_ID);

    // 2. Fetch analytics overview for COMP-DEMO-01
    const overviewRes = await agent.get('/api/analytics/overview?persona=CFO');
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.data_origin).toBe('SANDBOX_SAMPLE');
    const proof = overviewRes.body.data.reconciliation_proof;

    // 3. Export CSV report and reconcile footer totals against JSON overview totals
    const csvRes = await agent.get('/api/analytics/export');
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain(`# Reconciliation Expense Budget Total: ${proof.total_budget}`);
    expect(csvRes.text).toContain(`# Reconciliation Expense Actual Total: ${proof.total_actual}`);
    expect(csvRes.text).toContain(`# Reconciliation Open Commitment Total: ${proof.total_open_commitment}`);

    // 4. What-If simulation works for CFO
    const simRes = await agent.post('/api/analytics/what-if').send({
      revenue_growth_pct: 5,
      fx_rate_pct: 10,
      interest_rate_bps: 50,
    });
    expect(simRes.status).toBe(200);
    expect(Number(simRes.body.data.projected.revenue)).toBeGreaterThan(
      Number(simRes.body.data.baseline.revenue),
    );

    // 5. Create & update Action Plan for COMP-DEMO-01
    const createActRes = await agent.post('/api/analytics/actions').send({
      action_title: 'Optimasi Konsolidasi Pengadaan Q3',
      description: 'Menurunkan varians harga material dengan kontrak jangka menengah.',
      related_metric: 'COGS Material Variance',
      owner_name: 'Procurement Lead',
      due_date: '2026-09-30',
      priority: 'HIGH',
      expected_financial_impact: '125000000',
    });
    expect(createActRes.status).toBe(201);
    const createdId = createActRes.body.data.id;

    const patchActRes = await agent
      .patch(`/api/analytics/actions/${createdId}`)
      .send({status: 'COMPLETED', realized_financial_impact: '130000000'});
    expect(patchActRes.status).toBe(200);
    expect(patchActRes.body.data.status).toBe('COMPLETED');
    expect(patchActRes.body.data.realizedFinancialImpact).toBe('130000000');

    // 6. Switch to COMP-DEMO-02 (READ_ONLY role — lacks report.export and intelligence.manage)
    const switchRes = await agent
      .post('/api/auth/company')
      .send({company_id: DEV_SAMPLE_IDS.COMP_2_ID});
    expect(switchRes.status).toBe(200);

    // Cross-company action plan mutation must be denied (403 FORBIDDEN)
    const deniedExport = await agent.get('/api/analytics/export');
    expect(deniedExport.status).toBe(403);
    expect(deniedExport.body.error.code).toBe('FORBIDDEN');

    const deniedActionCreate = await agent.post('/api/analytics/actions').send({
      action_title: 'Unauthorized Action',
      description: 'Should fail RBAC check.',
      related_metric: 'OPEX',
      owner_name: 'Viewer',
      due_date: '2026-09-30',
      priority: 'LOW',
      expected_financial_impact: '1000',
    });
    expect(deniedActionCreate.status).toBe(403);
    expect(deniedActionCreate.body.error.code).toBe('FORBIDDEN');
  });

  it('returns explicit 503 when GEMINI_API_KEY is missing instead of fabricating AI answers', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    try {
      const agent = request.agent(app);
      await agent.post('/api/auth/dev-sample');

      const aiRes = await agent.post('/api/analytics/ai-assistant').send({
        question: 'Apa penyebab utama penyimpangan biaya material kuartal ini?',
        locale: 'id',
      });
      expect(aiRes.status).toBe(503);
      expect(aiRes.body.ok).toBe(false);
      expect(aiRes.body.error.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });
});
