import ExcelJS from 'exceljs';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {createApp} from '@/server/app';
import {operationsStore} from '@/server/operations-store';

describe('FINOVA Master Prompter 14 Cross-Module Operational-to-Analytics Integration', () => {
  const app = createApp();

  it('reflects newly created organization, COA, budget, actual, and commitment records in analytics overview, exports, and What-If without cross-tenant leakage', async () => {
    const agent = request.agent(app);
    const suffix = Date.now().toString().slice(-6);

    // 1. Register brand-new company (starts with empty ledger)
    const regRes = await agent.post('/api/auth/register').send({
      full_name: 'Sari Kusuma',
      email: `sari.${suffix}@finova-e2e.co.id`,
      password: 'EnterprisePassword99!',
      company_name: 'PT Integrasi Nusantara',
      company_code: `INT-${suffix}`,
      base_currency: 'IDR',
      default_locale: 'id',
    });
    expect(regRes.status).toBe(201);
    const companyId = regRes.body.data.active_company.company_id;

    const emptyOverview = await agent.get('/api/analytics/overview');
    expect(emptyOverview.status).toBe(200);
    expect(emptyOverview.body.data.data_origin).toBe('COMPANY_LEDGER_EMPTY');

    // 2. Create Department in Organization module
    const deptRes = await agent.post('/api/ops/organization/units').send({
      unit_type: 'DEPARTMENT',
      code: 'DEPT-OPS',
      name: 'Operations & Plant',
      effective_from: '2026-01-01',
    });
    expect(deptRes.status).toBe(201);
    const deptId = deptRes.body.data.id;

    // 3. Create Revenue & COGS Accounts in Financial Master module
    const revAcctRes = await agent.post('/api/ops/financial-master/accounts').send({
      account_code: '4100-01',
      account_name: 'Pendapatan Penjualan',
      category: 'REVENUE',
      nature: 'REVENUE',
      cost_classification: 'REVENUE',
      canonical_line: 'REV_OPERATING',
    });
    expect(revAcctRes.status).toBe(201);
    const revAcctId = revAcctRes.body.data.id;

    const cogsAcctRes = await agent.post('/api/ops/financial-master/accounts').send({
      account_code: '5100-01',
      account_name: 'Beban Bahan Baku',
      category: 'COGS',
      nature: 'EXPENSE',
      cost_classification: 'COGS',
      canonical_line: 'COGS_MATERIAL',
    });
    expect(cogsAcctRes.status).toBe(201);
    const cogsAcctId = cogsAcctRes.body.data.id;

    // 4. Create Budget Version + Budget Lines (Revenue 1,000,000,000; COGS 500,000,000), Submit -> Approve -> Publish
    const verRes = await agent.post('/api/ops/budgets').send({
      version_code: `BDG-${suffix}`,
      version_name: 'FY2026 Operating Budget',
      fiscal_year: 'FY2026',
      scope_description: 'Core Plant Operations',
      scenario: 'BASELINE',
      require_sod_maker_checker: true,
    });
    expect(verRes.status).toBe(201);
    const versionId = verRes.body.data.id;

    const addRevLine = await agent.post(`/api/ops/budgets/${versionId}/lines`).send({
      fiscal_period: '2026-06',
      account_id: revAcctId,
      department_id: deptId,
      amount: '1000000000',
    });
    expect(addRevLine.status).toBe(201);

    const addCogsLine = await agent.post(`/api/ops/budgets/${versionId}/lines`).send({
      fiscal_period: '2026-06',
      account_id: cogsAcctId,
      department_id: deptId,
      amount: '500000000',
    });
    expect(addCogsLine.status).toBe(201);

    expect((await agent.post(`/api/ops/budgets/${versionId}/transition`).send({action: 'SUBMIT'})).status).toBe(200);
    expect((await agent.post(`/api/ops/budgets/${versionId}/transition`).send({action: 'START_REVIEW'})).status).toBe(200);
    operationsStore.transitionBudgetVersion(
      companyId,
      versionId,
      {
        userId: 'checker-ctrl-777',
        email: 'checker@finova-e2e.co.id',
        permissions: ['budget.approve', 'budget.publish'],
      },
      'APPROVE',
      'Approved for live budget control',
    );
    expect((await agent.post(`/api/ops/budgets/${versionId}/transition`).send({action: 'PUBLISH'})).status).toBe(200);

    // 5. Post Actual Revenue (950,000,000) & Actual COGS (300,000,000)
    const postRevAct = await agent.post('/api/ops/actuals').send({
      source_system: 'ERP_SAP',
      external_tx_id: `REV-${suffix}`,
      reference_no: `INV-REV-${suffix}`,
      tx_date: '2026-06-15',
      fiscal_period: '2026-06',
      account_id: revAcctId,
      department_id: deptId,
      amount: '950000000',
      description: 'Realisasi penjualan Juni',
    });
    expect(postRevAct.status).toBe(201);

    const postCogsAct = await agent.post('/api/ops/actuals').send({
      source_system: 'ERP_SAP',
      external_tx_id: `COGS-${suffix}`,
      reference_no: `INV-COGS-${suffix}`,
      tx_date: '2026-06-18',
      fiscal_period: '2026-06',
      account_id: cogsAcctId,
      department_id: deptId,
      amount: '300000000',
      description: 'Pembelian bahan baku Juni',
    });
    expect(postCogsAct.status).toBe(201);

    // 6. Create Open Commitment PO (75,000,000) under published COGS budget line
    const comRes = await agent.post('/api/ops/commitments').send({
      reference_type: 'PO',
      reference_no: `PO-${suffix}`,
      vendor_name: 'PT Pemasok Material',
      account_code: '5100-01',
      department_id: deptId,
      fiscal_period: '2026-06',
      original_amount: '75000000',
      start_date: '2026-06-01',
      expiry_date: '2026-09-30',
    });
    expect(comRes.status).toBe(201);

    // 7. Verify /api/analytics/overview reconciles every module identically
    const liveOverview = await agent.get('/api/analytics/overview');
    expect(liveOverview.status).toBe(200);
    expect(liveOverview.body.data.data_origin).toBe('SANDBOX_OPERATIONAL');

    const proof = liveOverview.body.data.reconciliation_proof;
    expect(proof.total_budget).toBe('500000000');
    expect(proof.total_actual).toBe('300000000');
    expect(proof.total_open_commitment).toBe('75000000');
    expect(proof.total_available_budget).toBe('125000000');
    expect(proof.reconciled).toBe(true);
    expect(proof.reconciliation_difference).toBe('0');

    const initialVersion = liveOverview.body.data.freshness.data_version;
    expect(initialVersion).toBeGreaterThan(1);
    expect(liveOverview.body.data.freshness.freshness_policy).toBe('REALTIME_DIRECT');
    expect(liveOverview.body.data.freshness.source_updated_at).toBeTruthy();
    expect(liveOverview.body.data.freshness.analytics_calculated_at).toBeTruthy();

    const revRow = liveOverview.body.data.pnl_rows.find(
      (r: {lineCode: string}) => r.lineCode === 'REV_OPERATING',
    );
    expect(revRow.actualAmount).toBe('950000000');

    // 8. Verify What-If simulation now works on live operational baseline
    const simRes = await agent.post('/api/analytics/what-if').send({revenue_growth_pct: 10});
    expect(simRes.status).toBe(200);
    expect(simRes.body.data.projected.revenue).toBe('1045000000');

    // 9. Verify CSV, XLSX (cell-level), and PDF exports reconcile with overview totals
    const csvRes = await agent.get('/api/analytics/export');
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('# Reconciliation Expense Budget Total: 500000000');
    expect(csvRes.text).toContain('# Reconciliation Expense Actual Total: 300000000');
    expect(csvRes.text).toContain('# Reconciliation Open Commitment Total: 75000000');

    const binaryParse = (res: NodeJS.ReadableStream, cb: (err: Error | null, data: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };

    const xlsxRes = await agent
      .get('/api/analytics/export/xlsx')
      .buffer(true)
      .parse(binaryParse as never);
    expect(xlsxRes.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const summaryWs = wb.getWorksheet('Summary');
    const deptWs = wb.getWorksheet('Departments');
    expect(summaryWs).toBeDefined();
    expect(wb.getWorksheet('Management_PnL')).toBeDefined();
    expect(deptWs).toBeDefined();
    expect(summaryWs?.getCell('B5').value).toBe(500000000);
    expect(summaryWs?.getCell('B6').value).toBe(300000000);
    expect(summaryWs?.getCell('B7').value).toBe(75000000);
    expect(deptWs?.getCell('B2').value).toBe(500000000);
    expect(deptWs?.getCell('C2').value).toBe(300000000);
    expect(deptWs?.getCell('D2').value).toBe(75000000);

    const pdfRes = await agent
      .get('/api/analytics/export/pdf?report_type=MANAGEMENT_PNL')
      .buffer(true)
      .parse(binaryParse as never);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const pdfBuf = pdfRes.body as unknown as Buffer;
    expect(pdfBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdfBuf.byteLength).toBeGreaterThan(1000);

    // 10. Commitment realization -> zero double counting + freshness increment
    const commitmentId = comRes.body.data.commitment.id;
    const realizeRes = await agent.post(`/api/ops/commitments/${commitmentId}/realize`).send({
      realize_amount: '25000000',
      actual_reference_no: `INV-REL-${suffix}`,
    });
    expect(realizeRes.status).toBe(200);
    expect(realizeRes.body.data.commitment.remaining_amount).toBe('50000000');

    const afterRealize = await agent.get('/api/analytics/overview');
    expect(afterRealize.body.data.reconciliation_proof.total_actual).toBe('325000000');
    expect(afterRealize.body.data.reconciliation_proof.total_open_commitment).toBe('50000000');
    expect(afterRealize.body.data.reconciliation_proof.total_available_budget).toBe('125000000');
    expect(afterRealize.body.data.freshness.data_version).toBeGreaterThan(initialVersion);

    // 11. Cancel remaining commitment -> frees remaining 50,000,000 back into available budget
    const cancelRes = await agent.post(`/api/ops/commitments/${commitmentId}/cancel`).send({
      reason: 'Remaining delivery cancelled by vendor agreement',
    });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');

    const afterCancel = await agent.get('/api/analytics/overview');
    expect(afterCancel.body.data.reconciliation_proof.total_open_commitment).toBe('0');
    expect(afterCancel.body.data.reconciliation_proof.total_available_budget).toBe('175000000');

    // 12. Duplicate actual blocked (409) & reversal excludes original from posted actuals
    const dupRes = await agent.post('/api/ops/actuals').send({
      source_system: 'ERP_SAP',
      external_tx_id: `COGS-${suffix}`,
      reference_no: `INV-COGS-${suffix}`,
      tx_date: '2026-06-18',
      fiscal_period: '2026-06',
      account_id: cogsAcctId,
      department_id: deptId,
      amount: '300000000',
      description: 'Duplicate entry attempt',
    });
    expect(dupRes.status).toBe(409);

    const revTxRes = await agent.post(`/api/ops/actuals/${postCogsAct.body.data.id}/reverse`).send({
      reason: 'Correction of June material invoice posting',
    });
    expect(revTxRes.status).toBe(200);

    const afterReversal = await agent.get('/api/analytics/overview');
    expect(afterReversal.body.data.reconciliation_proof.total_actual).toBe('25000000');
    expect(afterReversal.body.data.reconciliation_proof.total_available_budget).toBe('475000000');

    // 13. Zero-budget account edge case -> utilizationPct must be null (never NaN/Infinity)
    const opexAcctRes = await agent.post('/api/ops/financial-master/accounts').send({
      account_code: '6200-01',
      account_name: 'Beban Utilitas Unbudgeted',
      category: 'OPEX',
      nature: 'EXPENSE',
      cost_classification: 'OPEX',
      canonical_line: 'OPEX_GA',
    });
    expect(opexAcctRes.status).toBe(201);
    const unbudgetedDeptRes = await agent.post('/api/ops/organization/units').send({
      unit_type: 'DEPARTMENT',
      code: 'DEPT-GA-ZB',
      name: 'Corporate Zero Budget Dept',
      effective_from: '2026-01-01',
    });
    expect(unbudgetedDeptRes.status).toBe(201);
    const postZbAct = await agent.post('/api/ops/actuals').send({
      source_system: 'MANUAL',
      external_tx_id: `ZB-${suffix}`,
      reference_no: `INV-ZB-${suffix}`,
      tx_date: '2026-06-20',
      fiscal_period: '2026-06',
      account_id: opexAcctRes.body.data.id,
      department_id: unbudgetedDeptRes.body.data.id,
      amount: '15000000',
      description: 'Unbudgeted utility spend',
    });
    expect(postZbAct.status).toBe(201);

    const afterZb = await agent.get('/api/analytics/overview');
    const zbDeptRow = afterZb.body.data.department_rows.find(
      (d: {departmentId: string}) => d.departmentId === unbudgetedDeptRes.body.data.id,
    );
    expect(zbDeptRow.budgetAmount).toBe('0');
    expect(zbDeptRow.actualAmount).toBe('15000000');
    expect(zbDeptRow.utilizationPct).toBeNull();

    // 14. Closed period rejection (409) & Cross-company tenant isolation (403/404)
    const masterRes = await agent.get('/api/ops/financial-master');
    const junePeriod = masterRes.body.data.fiscal_periods.find(
      (fp: {period_code: string}) => fp.period_code === '2026-06',
    );
    expect(junePeriod).toBeDefined();
    const closePeriodRes = await agent
      .patch(`/api/ops/financial-master/periods/${junePeriod.id}`)
      .send({status: 'CLOSED'});
    expect(closePeriodRes.status).toBe(200);

    const closedPeriodPost = await agent.post('/api/ops/actuals').send({
      source_system: 'MANUAL',
      external_tx_id: `CLOSED-${suffix}`,
      reference_no: `INV-CL-${suffix}`,
      tx_date: '2026-06-25',
      fiscal_period: '2026-06',
      account_id: cogsAcctId,
      department_id: deptId,
      amount: '1000000',
      description: 'Blocked closed period entry',
    });
    expect(closedPeriodPost.status).toBe(409);

    const otherAgent = request.agent(app);
    await otherAgent.post('/api/auth/register').send({
      full_name: 'Tenant Dua',
      email: `other.${suffix}@finova-e2e.co.id`,
      password: 'EnterprisePassword99!',
      company_name: 'PT Tenant Terpisah',
      company_code: `SEP-${suffix}`,
      base_currency: 'IDR',
      default_locale: 'id',
    });
    const crossCompanyOverview = await otherAgent.get('/api/analytics/overview');
    expect(crossCompanyOverview.body.data.data_origin).toBe('COMPANY_LEDGER_EMPTY');
    const crossBudgetMut = await otherAgent
      .post(`/api/ops/budgets/${versionId}/transition`)
      .send({action: 'LOCK', reason: 'Unauthorized lock'});
    expect([403, 404]).toContain(crossBudgetMut.status);
  });
});
