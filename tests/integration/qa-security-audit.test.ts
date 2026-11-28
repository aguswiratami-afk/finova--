import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {analyticsService} from '@/server/analytics-service';
import {createApp} from '@/server/app';
import {DEV_SAMPLE_IDS} from '@/server/auth-store';
import type {AnalyticsOverviewPayload} from '@/src/types/analytics';
import type {CompanyMembershipSummary} from '@/src/types/domain';

describe('FINOVA Tahap 10 Independent QA, Security Audit & PoC Regression Suite', () => {
  const app = createApp();

  it('prevents platform privilege escalation on company registration (excludes platform.manage)', async () => {
    const agent = request.agent(app);
    const email = `owner.audit.${Date.now()}@finova.co.id`;
    const code = `AUD-${Date.now().toString().slice(-5)}`;

    const reg = await agent.post('/api/auth/register').send({
      full_name: 'Audit Owner',
      email,
      password: 'StrongPassword99!',
      company_name: 'PT Audit Guard',
      company_code: code,
      base_currency: 'IDR',
      default_locale: 'id',
    });

    expect(reg.status).toBe(201);
    const perms: string[] = reg.body.data.active_company.permissions;
    expect(perms).toContain('company.update');
    expect(perms).not.toContain('platform.manage');
    expect(reg.body.data.user.is_platform_admin).toBe(false);
  });

  it('enforces API security headers, no-store cache isolation, and brute-force rate limiting (429)', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers['cache-control']).toBe('no-store, private');
    expect(health.headers['pragma']).toBe('no-cache');
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');

    const targetEmail = `bruteforce.${Date.now()}@finova.co.id`;
    for (let i = 0; i < 12; i++) {
      const attempt = await request(app).post('/api/auth/login').send({
        email: targetEmail,
        password: 'WrongPassword123',
      });
      expect(attempt.status).toBe(401);
    }

    const blocked = await request(app).post('/api/auth/login').send({
      email: targetEmail,
      password: 'WrongPassword123',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('blocks cross-company IDOR action plan updates and preserves What-If & locale calculation invariance', async () => {
    // 1. Company 1 CFO creates an action plan
    const agent1 = request.agent(app);
    await agent1.post('/api/auth/dev-sample');
    const created = await agent1.post('/api/analytics/actions').send({
      action_title: 'Audit Protected Action Plan',
      description: 'Must not be accessible from Company C.',
      related_metric: 'EBITDA',
      owner_name: 'CFO',
      due_date: '2026-10-01',
      priority: 'HIGH',
      expected_financial_impact: '50000000',
    });
    expect(created.status).toBe(201);
    const comp1ActionId = created.body.data.id;

    // 2. Separate registered Company C (with intelligence.manage) attempts IDOR PATCH against Company 1 action ID
    const agentC = request.agent(app);
    await agentC.post('/api/auth/register').send({
      full_name: 'External Owner',
      email: `ext.${Date.now()}@otherco.co.id`,
      password: 'StrongPassword99!',
      company_name: 'PT Eksternal Terisolasi',
      company_code: `EXT-${Date.now().toString().slice(-5)}`,
      base_currency: 'USD',
      default_locale: 'en',
    });

    const idorPatch = await agentC
      .patch(`/api/analytics/actions/${comp1ActionId}`)
      .send({status: 'CANCELLED'});
    expect(idorPatch.status).toBe(404);

    // 3. Verify What-If does NOT mutate baseline overview & language switch does NOT alter numbers
    const beforeOverview = await agent1.get('/api/analytics/overview?persona=CFO');
    const simRes = await agent1.post('/api/analytics/what-if').send({
      revenue_growth_pct: 25,
      material_cost_pct: -10,
      capex_delta: 500000000,
    });
    expect(simRes.status).toBe(200);

    await agent1.patch('/api/auth/profile').send({preferred_locale: 'en'});
    const afterOverview = await agent1.get('/api/analytics/overview?persona=CFO');
    expect(afterOverview.body.data.reconciliation_proof).toEqual(
      beforeOverview.body.data.reconciliation_proof,
    );
  });

  it('enforces department-level scope isolation on analyticsService.getOverview', async () => {
    const scopedMembership: CompanyMembershipSummary = {
      member_id: 'm-dept-head',
      company_id: DEV_SAMPLE_IDS.COMP_1_ID,
      company_code: 'COMP-DEMO-01',
      company_name: 'PT Nusantara Karya Finansia (DEMO)',
      legal_name: 'PT Nusantara Karya Finansia Tbk',
      base_currency: 'IDR',
      default_locale: 'id',
      fiscal_start_month: 1,
      brand_color_tag: '#0F2942',
      status: 'ACTIVE',
      membership_status: 'ACTIVE',
      roles: [{role_code: 'DEPT_HEAD', role_name: 'Department Head'}],
      permissions: ['company.read', 'report.read'],
      scoped_department_ids: ['dept-mfg-prod'],
      policy: {
        company_id: DEV_SAMPLE_IDS.COMP_1_ID,
        overbudget_policy: 'SOFT_WARNING_WITH_REASON',
        overbudget_warning_threshold_pct: '85.0000',
        variance_explanation_threshold_pct: '5.0000',
        variance_explanation_threshold_amt: '25000000.0000',
        include_pr_in_commitment: false,
        enable_branch_accounting: true,
        allow_unbudgeted_commitment: false,
        payroll_detail_restricted: true,
        require_mfa_for_approvers: false,
        rounding_method: 'HALF_UP',
        display_currency_decimals: 0,
      },
    };

    const scopedOverview = await analyticsService.getOverview(scopedMembership, 'id', {
      persona: 'DEPARTMENT_HEAD',
    });
    expect(scopedOverview.department_rows).toHaveLength(1);
    expect(scopedOverview.department_rows[0].departmentId).toBe('dept-mfg-prod');

    await expect(
      analyticsService.getOverview(scopedMembership, 'id', {
        persona: 'DEPARTMENT_HEAD',
        departmentId: 'dept-mfg-proc',
      }),
    ).rejects.toThrow();
  });

  it('neutralizes CSV formula injection payloads while preserving negative numeric amounts', () => {
    const fakeOverview = {
      company: {
        id: 'c1',
        company_code: 'COMP-01',
        company_name: 'Test',
        base_currency: 'IDR',
        locale: 'id',
        rounding_method: 'HALF_UP',
        display_decimals: 0,
      },
      reconciliation_proof: {
        total_budget: '100',
        total_actual: '200',
        total_open_commitment: '0',
        total_available_budget: '-100',
        reconciled_fact_count: 1,
        unreconciled_fact_count: 0,
      },
      pnl_rows: [
        {
          lineCode: '=CMD|calc',
          lineNameId: "-1+cmd|'/C calc'!A0",
          lineNameEn: '\t@SUM(1+1)',
          nature: 'EXPENSE',
          budgetAmount: '100',
          actualAmount: '-150.25',
          openCommitmentAmount: '0',
          availableBudgetAmount: '-100',
          varianceAmount: '-50.25',
          variancePct: '-50.25',
          isFavorable: true,
        },
      ],
    } as unknown as AnalyticsOverviewPayload;

    const csv = analyticsService.buildCsvReportExport(fakeOverview);
    expect(csv).toContain("\"'=CMD|calc\"");
    expect(csv).toContain("\"'-1+cmd|'/C calc'!A0\"");
    expect(csv).toContain("\"'\t@SUM(1+1)\"");
    // Valid negative decimal must remain unprefixed
    expect(csv).toContain(',-150.25,');
  });

  it('allows authorized demo entity selection (COMP-DEMO-02 READ_ONLY) while blocking isolated COMP-ISO-03', async () => {
    const readOnlyRes = await request(app)
      .post('/api/auth/dev-sample')
      .send({company_id: DEV_SAMPLE_IDS.COMP_2_ID});
    expect(readOnlyRes.status).toBe(200);
    expect(readOnlyRes.body.data.authenticated).toBe(true);
    expect(readOnlyRes.body.data.active_company.company_id).toBe(DEV_SAMPLE_IDS.COMP_2_ID);
    expect(readOnlyRes.body.data.active_company.company_code).toBe('COMP-DEMO-02');
    expect(readOnlyRes.body.data.active_company.roles[0].role_code).toBe('READ_ONLY');

    const isolatedRes = await request(app)
      .post('/api/auth/dev-sample')
      .send({company_id: DEV_SAMPLE_IDS.COMP_ISOLATED_ID});
    expect(isolatedRes.status).toBe(403);
    expect(isolatedRes.body.error.code).toBe('TENANT_ACCESS_DENIED');
  });
});

