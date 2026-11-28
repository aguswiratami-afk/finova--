import ExcelJS from 'exceljs';
import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {createApp} from '@/server/app';
import {DEV_SAMPLE_IDS} from '@/server/auth-store';
import {operationsStore} from '@/server/operations-store';

describe('FINOVA Operational Modules, SoD, Import/Export, Commitments & Consolidation', () => {
  const app = createApp();

  it('supports Company CRUD, switching, invitations, and cross-tenant IDOR protection', async () => {
    const agentA = request.agent(app);
    const agentB = request.agent(app);
    const ts = Date.now();

    const regA = await agentA.post('/api/auth/register').send({
      full_name: 'Owner Alpha',
      email: `alpha.${ts}@finova.test`,
      password: 'StrongPassword99!',
      company_name: 'PT Alpha Nusantara',
      company_code: `ALP-${ts.toString().slice(-5)}`,
      base_currency: 'IDR',
      default_locale: 'id',
    });
    expect(regA.status).toBe(201);
    const compAId = regA.body.data.active_company.company_id;

    const regB = await agentB.post('/api/auth/register').send({
      full_name: 'Owner Beta',
      email: `beta.${ts}@finova.test`,
      password: 'StrongPassword99!',
      company_name: 'PT Beta Sejahtera',
      company_code: `BET-${ts.toString().slice(-5)}`,
      base_currency: 'IDR',
      default_locale: 'id',
    });
    expect(regB.status).toBe(201);
    const compBId = regB.body.data.active_company.company_id;

    // Owner A creates an additional subsidiary company atomically
    const createExtra = await agentA.post('/api/ops/companies').send({
      company_code: `SUB-${ts.toString().slice(-5)}`,
      company_name: 'PT Alpha Anak Usaha',
      base_currency: 'USD',
      reporting_currency: 'IDR',
      default_locale: 'en',
      fiscal_start_month: 1,
    });
    expect(createExtra.status).toBe(201);
    const subId = createExtra.body.data.id;

    // Owner A invites a controller
    const inviteRes = await agentA.post(`/api/ops/companies/${subId}/invitations`).send({
      email: `ctrl.${ts}@finova.test`,
      role_code: 'FINANCE_CONTROLLER',
    });
    expect(inviteRes.status).toBe(201);

    // Non-destructive deactivation (SUSPENDED)
    const suspendRes = await agentA
      .patch(`/api/ops/companies/${subId}`)
      .send({status: 'SUSPENDED'});
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.status).toBe('SUSPENDED');

    // Cross-tenant IDOR attempt: Owner A tries to patch Owner B's company -> 403 TENANT_ACCESS_DENIED
    const idorPatch = await agentA
      .patch(`/api/ops/companies/${compBId}`)
      .send({company_name: 'Hijacked Corp'});
    expect(idorPatch.status).toBe(403);
    expect(idorPatch.body.error.code).toBe('TENANT_ACCESS_DENIED');

    // Owner A lists only owned companies (never compBId)
    const listRes = await agentA.get('/api/ops/companies');
    expect(listRes.status).toBe(200);
    const listedIds = listRes.body.data.companies.map((c: {company_id: string}) => c.company_id);
    expect(listedIds).toContain(compAId);
    expect(listedIds).toContain(subId);
    expect(listedIds).not.toContain(compBId);
  });

  it('enforces Organization hierarchy CRUD, cross-tenant parent check, and referential delete guard', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/dev-sample');

    const listBefore = await agent.get('/api/ops/organization/units');
    expect(listBefore.status).toBe(200);
    const units = listBefore.body.data.units as Array<{id: string; code: string; referenced_count: number}>;
    const deptInUse = units.find((u) => u.referenced_count > 0);
    expect(deptInUse).toBeTruthy();

    // Non-destructive delete protection on referenced department -> 409 CONFLICT
    const deleteBlocked = await agent.delete(`/api/ops/organization/units/${deptInUse!.id}`);
    expect(deleteBlocked.status).toBe(409);

    // Create & delete unused project unit cleanly
    const code = `PRJ-T-${Date.now().toString().slice(-4)}`;
    const createProj = await agent.post('/api/ops/organization/units').send({
      unit_type: 'PROJECT',
      code,
      name: 'Audit Automation Project',
      parent_id: deptInUse!.id,
      effective_from: '2026-01-01',
    });
    expect(createProj.status).toBe(201);
    const projId = createProj.body.data.id;

    // Cross-tenant parent injection check: COMP-DEMO-02 unit ID cannot be parent in COMP-DEMO-01
    const crossParent = await agent.post('/api/ops/organization/units').send({
      unit_type: 'COST_CENTER',
      code: `CC-X-${Date.now().toString().slice(-4)}`,
      name: 'Invalid Cross Tenant CC',
      parent_id: 'dept-ret-store',
      effective_from: '2026-01-01',
    });
    expect(crossParent.status).toBe(403);

    const assignRes = await agent.post('/api/ops/organization/assignments').send({
      user_email: 'controller@finova.test',
      unit_id: projId,
      assignment_role: 'PROJECT_LEAD',
      effective_from: '2026-02-01',
    });
    expect(assignRes.status).toBe(201);

    // Deleting an unused unit succeeds only when not assigned, or test PATCH deactivate
    const patchRes = await agent
      .patch(`/api/ops/organization/units/${projId}`)
      .send({is_active: false});
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.is_active).toBe(false);
  });

  it('validates COA classification consistency, Fiscal Period locks, and FX rate recording', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/dev-sample');

    // Invalid COA classification (REVENUE category with EXPENSE nature) -> 400
    const badCoa = await agent.post('/api/ops/financial-master/accounts').send({
      account_code: '4999',
      account_name: 'Mismatched Account',
      category: 'REVENUE',
      nature: 'EXPENSE',
      cost_classification: 'REVENUE',
      canonical_line: 'REV_OPERATING',
    });
    expect(badCoa.status).toBe(400);

    // Valid COA + FX Rate
    const goodCoa = await agent.post('/api/ops/financial-master/accounts').send({
      account_code: `68${Date.now().toString().slice(-2)}`,
      account_name: 'Cloud Security Subscriptions',
      category: 'OPEX',
      nature: 'EXPENSE',
      cost_classification: 'OPEX',
      canonical_line: 'OPEX_GA',
    });
    expect(goodCoa.status).toBe(201);

    const fxRes = await agent.post('/api/ops/financial-master/exchange-rates').send({
      from_currency: 'USD',
      to_currency: 'IDR',
      rate: '16250.50',
      rate_type: 'CLOSING',
      effective_date: '2026-06-30',
      source: 'BI_JISDOR',
    });
    expect(fxRes.status).toBe(201);

    // Lock period 2026-07, verify manual actual posting is blocked with 409, then reopen
    const fmRes = await agent.get('/api/ops/financial-master');
    expect(fmRes.status).toBe(200);
    const period07 = (fmRes.body.data.fiscal_periods as Array<{id: string; period_code: string}>).find(
      (p) => p.period_code === '2026-06',
    );
    expect(period07).toBeTruthy();

    const lockRes = await agent
      .patch(`/api/ops/financial-master/periods/${period07!.id}`)
      .send({status: 'LOCKED'});
    expect(lockRes.status).toBe(200);

    const coa0 = fmRes.body.data.accounts[0];
    const blockedActual = await agent.post('/api/ops/actuals').send({
      source_system: 'MANUAL_ENTRY',
      external_tx_id: `EXT-LOCK-${Date.now()}`,
      reference_no: `REF-LOCK-${Date.now()}`,
      tx_date: '2026-06-15',
      fiscal_period: '2026-06',
      account_id: coa0.id,
      department_id: 'dept-mfg-prod',
      amount: '5000000',
      description: 'Should be blocked in locked period',
    });
    expect(blockedActual.status).toBe(409);

    // Restore period 2026-06 to OPEN so other tests remain unaffected
    const unlockRes = await agent
      .patch(`/api/ops/financial-master/periods/${period07!.id}`)
      .send({status: 'OPEN'});
    expect(unlockRes.status).toBe(200);
  });

  it('enforces Budget Lifecycle State Machine, SoD Maker!=Approver, Revisions, and Atomic Transfer', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/dev-sample');

    const fmRes = await agent.get('/api/ops/financial-master');
    const opexAcc = (fmRes.body.data.accounts as Array<{id: string; category: string}>).find(
      (a) => a.category === 'OPEX',
    )!;

    // 1. Create SoD-enforced budget version
    const bvCode = `BV-SOD-${Date.now().toString().slice(-5)}`;
    const createBv = await agent.post('/api/ops/budgets').send({
      version_code: bvCode,
      version_name: 'FY2026 Mid-Year Control Budget',
      fiscal_year: 'FY2026',
      scope_description: 'Production & Procurement OPEX',
      scenario: 'BASELINE',
      require_sod_maker_checker: true,
    });
    expect(createBv.status).toBe(201);
    const bvId = createBv.body.data.id;

    // Add 2 budget lines so we can also test atomic transfer
    const line1Res = await agent.post(`/api/ops/budgets/${bvId}/lines`).send({
      fiscal_period: '2026-08',
      account_id: opexAcc.id,
      department_id: 'dept-mfg-prod',
      amount: '200000000',
      notes: 'Plant Energy Allocation',
    });
    expect(line1Res.status).toBe(201);
    const line1Id = line1Res.body.data.id;

    const line2Res = await agent.post(`/api/ops/budgets/${bvId}/lines`).send({
      fiscal_period: '2026-08',
      account_id: opexAcc.id,
      department_id: 'dept-mfg-proc',
      amount: '100000000',
      notes: 'Logistics Allocation',
    });
    expect(line2Res.status).toBe(201);
    const line2Id = line2Res.body.data.id;

    // Submit -> Start Review
    const submitRes = await agent.post(`/api/ops/budgets/${bvId}/transition`).send({action: 'SUBMIT'});
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.data.status).toBe('SUBMITTED');

    // Creator attempts self-APPROVE -> must fail (either invalid transition before START_REVIEW or SoD)
    const reviewRes = await agent
      .post(`/api/ops/budgets/${bvId}/transition`)
      .send({action: 'START_REVIEW'});
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.data.status).toBe('UNDER_REVIEW');

    const selfApproveBlocked = await agent
      .post(`/api/ops/budgets/${bvId}/transition`)
      .send({action: 'APPROVE', reason: 'Self approve attempt'});
    expect(selfApproveBlocked.status).toBe(403);
    expect(selfApproveBlocked.body.error.code).toBe('FORBIDDEN');

    // Distinct checker user approves cleanly via operationsStore
    const approved = operationsStore.transitionBudgetVersion(
      DEV_SAMPLE_IDS.COMP_1_ID,
      bvId,
      {
        userId: 'checker-cfo-999',
        email: 'checker@finova.co.id',
        permissions: ['budget.approve', 'budget.publish', 'budget.lock'],
      },
      'APPROVE',
      'Verified by independent Finance Controller',
    );
    expect(approved.status).toBe('APPROVED');

    // Publish -> Lock -> Reopen (requires reason) -> Atomic Transfer
    const pubRes = await agent.post(`/api/ops/budgets/${bvId}/transition`).send({action: 'PUBLISH'});
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.status).toBe('PUBLISHED');

    const lockRes = await agent.post(`/api/ops/budgets/${bvId}/transition`).send({action: 'LOCK'});
    expect(lockRes.status).toBe(200);
    expect(lockRes.body.data.status).toBe('LOCKED');

    // Locked budget cannot receive new lines
    const lockedLineBlocked = await agent.post(`/api/ops/budgets/${bvId}/lines`).send({
      fiscal_period: '2026-08',
      account_id: opexAcc.id,
      department_id: 'dept-mfg-ga',
      amount: '10000000',
    });
    expect(lockedLineBlocked.status).toBe(409);

    // Reopen without reason rejected (400), with reason succeeds
    const reopenNoReason = await agent
      .post(`/api/ops/budgets/${bvId}/transition`)
      .send({action: 'REOPEN', reason: ''});
    expect(reopenNoReason.status).toBe(400);

    const reopenOk = await agent
      .post(`/api/ops/budgets/${bvId}/transition`)
      .send({action: 'REOPEN', reason: 'CFO approved emergency reallocation'});
    expect(reopenOk.status).toBe(200);
    expect(reopenOk.body.data.status).toBe('REOPENED');

    // Atomic budget transfer preserves total (300,000,000 -> 300,000,000)
    const xferRes = await agent.post(`/api/ops/budgets/${bvId}/transfer`).send({
      from_line_id: line1Id,
      to_line_id: line2Id,
      amount: '50000000',
      reason: 'Rebalance Q3 logistics buffer',
    });
    expect(xferRes.status).toBe(201);
    expect(Number(xferRes.body.data.version.total_budget_amount)).toBe(300000000);

    // Re-lock and create Revision (retains previous version & creates new DRAFT revision)
    const relockRes = await agent.post(`/api/ops/budgets/${bvId}/transition`).send({action: 'LOCK'});
    expect(relockRes.status).toBe(200);

    const revRes = await agent.post(`/api/ops/budgets/${bvId}/revision`).send({});
    expect(revRes.status).toBe(201);
    expect(revRes.body.data.status).toBe('DRAFT');
    expect(revRes.body.data.version_number).toBeGreaterThan(1);
  });

  it('stages CSV & real XLSX imports with locale decimals, duplicate detection, and idempotent commit + reversal', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/dev-sample');

    const uniq = Date.now().toString().slice(-6);
    const csvPayload = [
      'source_system;external_tx_id;reference_no;tx_date;fiscal_period;account_code;department_code;currency;amount;description',
      `ERP_SAP;SAP-${uniq}-1;REF-${uniq}-1;2026-06-10;2026-06;6200-01;DEPT-PROD;IDR;Rp 125.000.000,50;Valid ID locale row`,
      `ERP_SAP;SAP-${uniq}-1;REF-${uniq}-1;2026-06-10;2026-06;6200-01;DEPT-PROD;IDR;125.000.000,50;In-file duplicate row`,
      `ERP_SAP;SAP-${uniq}-2;REF-${uniq}-2;2026-06-11;2026-06;9999;DEPT-PROD;IDR;1000000;Invalid unknown COA`,
    ].join('\n');

    const stageCsv = await agent.post('/api/ops/actuals/import/stage').send({
      file_name: `actuals-${uniq}.csv`,
      csv_text: csvPayload,
      number_locale: 'id-ID',
    });
    expect(stageCsv.status).toBe(201);
    expect(stageCsv.body.data.valid_rows).toBe(1);
    expect(stageCsv.body.data.duplicate_rows).toBe(1);
    expect(stageCsv.body.data.invalid_rows).toBe(1);

    const batchId = stageCsv.body.data.id;
    const commitRes = await agent.post(`/api/ops/actuals/import/${batchId}/commit`).send({});
    expect(commitRes.status).toBe(200);
    expect(commitRes.body.data.committed_count).toBe(1);

    // Double commit blocked (idempotency) -> 409 CONFLICT
    const doubleCommit = await agent.post(`/api/ops/actuals/import/${batchId}/commit`).send({});
    expect(doubleCommit.status).toBe(409);

    // Build a real .xlsx workbook via ExcelJS and import it
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Actuals');
    sheet.addRow([
      'source_system',
      'external_tx_id',
      'reference_no',
      'tx_date',
      'fiscal_period',
      'account_code',
      'department_code',
      'currency',
      'amount',
      'description',
    ]);
    sheet.addRow([
      'ERP_SAP',
      `XLSX-${uniq}-1`,
      `XREF-${uniq}-1`,
      '2026-06-12',
      '2026-06',
      '6200-01',
      'DEPT-PROC',
      'IDR',
      '45,250,000.75',
      'Real XLSX transaction',
    ]);
    const xlsxArrayBuf = await wb.xlsx.writeBuffer();
    const xlsxB64 = Buffer.from(xlsxArrayBuf).toString('base64');

    const stageXlsx = await agent.post('/api/ops/actuals/import/stage').send({
      file_name: `actuals-${uniq}.xlsx`,
      file_content_base64: xlsxB64,
      number_locale: 'en-US',
    });
    expect(stageXlsx.status).toBe(201);
    expect(stageXlsx.body.data.file_type).toBe('XLSX');
    expect(stageXlsx.body.data.valid_rows).toBe(1);

    const commitXlsx = await agent
      .post(`/api/ops/actuals/import/${stageXlsx.body.data.id}/commit`)
      .send({});
    expect(commitXlsx.status).toBe(200);
    expect(commitXlsx.body.data.committed_count).toBe(1);

    const actualsListRes = await agent.get('/api/ops/actuals');
    expect(actualsListRes.status).toBe(200);
    const postedTx = (actualsListRes.body.data.transactions as Array<{id: string; reference_no: string}>).find(
      (a) => a.reference_no === `XREF-${uniq}-1`,
    );
    expect(postedTx).toBeTruthy();
    const postedId = postedTx!.id;
    const recRes = await agent.post(`/api/ops/actuals/${postedId}/reconcile`).send({});
    expect(recRes.status).toBe(200);
    expect(recRes.body.data.reconciled).toBe(true);

    const revRes = await agent
      .post(`/api/ops/actuals/${postedId}/reverse`)
      .send({reason: 'Duplicate accrual posted in subledger'});
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.original.status).toBe('REVERSED');
    expect(Number(revRes.body.data.reversal.amount)).toBeLessThan(0);
  });

  it('manages Commitments with HARD_BLOCK overbudget policy and partial realization without double counting', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/dev-sample');

    // Switch to HARD_BLOCK policy temporarily and verify overbudget commitment is blocked
    const setHard = await agent.patch('/api/ops/settings').send({overbudget_policy: 'HARD_BLOCK'});
    expect(setHard.status).toBe(200);

    const hugePo = await agent.post('/api/ops/commitments').send({
      reference_type: 'PO',
      reference_no: `PO-HUGE-${Date.now().toString().slice(-4)}`,
      vendor_name: 'PT Vendor Raksasa',
      account_code: '6200-01',
      department_id: 'dept-mfg-prod',
      fiscal_period: '2026-06',
      original_amount: '999999999999',
      start_date: '2026-06-01',
      expiry_date: '2026-12-31',
    });
    expect(hugePo.status).toBe(409);

    // Create valid commitment within budget on seeded (6200-01, dept-mfg-ga, 2026-06)
    const poRef = `PO-OK-${Date.now().toString().slice(-5)}`;
    const createPo = await agent.post('/api/ops/commitments').send({
      reference_type: 'PO',
      reference_no: poRef,
      vendor_name: 'PT Energi Prima',
      account_code: '6200-01',
      department_id: 'dept-mfg-ga',
      fiscal_period: '2026-06',
      original_amount: '50000000',
      start_date: '2026-06-01',
      expiry_date: '2026-12-31',
    });
    expect(createPo.status).toBe(201);
    const poId = createPo.body.data.commitment.id;

    // Partial realization 20,000,000 -> remaining = 30,000,000 + actual created = 20,000,000 (no double count!)
    const realizeRes = await agent.post(`/api/ops/commitments/${poId}/realize`).send({
      realize_amount: '20000000',
      actual_reference_no: `GRN-${Date.now().toString().slice(-5)}`,
    });
    expect(realizeRes.status).toBe(200);
    expect(realizeRes.body.data.commitment.status).toBe('PARTIALLY_REALIZED');
    expect(Number(realizeRes.body.data.commitment.remaining_amount)).toBe(30000000);
    expect(Number(realizeRes.body.data.actualTx.amount)).toBe(20000000);

    // Cancel remaining 30,000,000
    const cancelRes = await agent.post(`/api/ops/commitments/${poId}/cancel`).send({
      reason: 'Remaining scope deferred to FY2027',
    });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');
    expect(Number(cancelRes.body.data.remaining_amount)).toBe(0);

    // Restore SOFT_WARNING_WITH_REASON default
    await agent.patch('/api/ops/settings').send({overbudget_policy: 'SOFT_WARNING_WITH_REASON'});
  });

  it('executes Consolidation Elimination workflow, prevents duplicate eliminations, and exports valid multi-sheet XLSX & PDF', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/dev-sample');

    const groupsRes = await agent.get('/api/analytics/consolidation/groups');
    expect(groupsRes.status).toBe(200);
    const groupId = groupsRes.body.data.groups[0].id;

    // Identify intercompany elimination
    const refTx = `IC-INV-${Date.now().toString().slice(-5)}`;
    const createElim = await agent.post('/api/analytics/consolidation/eliminations').send({
      group_id: groupId,
      reporting_period: '2026-06',
      seller_company_id: DEV_SAMPLE_IDS.COMP_1_ID,
      buyer_company_id: DEV_SAMPLE_IDS.COMP_2_ID,
      intercompany_account_code: '4900-IC',
      reference_tx_id: refTx,
      category: 'REVENUE_COGS',
      transaction_currency: 'IDR',
      transaction_amount: '150000000',
      exchange_rate_used: '1',
    });
    expect(createElim.status).toBe(201);
    const elimId = createElim.body.data.id;

    // Duplicate active elimination must be blocked (409)
    const dupElim = await agent.post('/api/analytics/consolidation/eliminations').send({
      group_id: groupId,
      reporting_period: '2026-06',
      seller_company_id: DEV_SAMPLE_IDS.COMP_1_ID,
      buyer_company_id: DEV_SAMPLE_IDS.COMP_2_ID,
      intercompany_account_code: '4900-IC',
      reference_tx_id: refTx,
      category: 'REVENUE_COGS',
      transaction_currency: 'IDR',
      transaction_amount: '150000000',
      exchange_rate_used: '1',
    });
    expect(dupElim.status).toBe(409);

    // Lifecycle: MATCH -> REVIEW -> ELIMINATE -> RECONCILE
    for (const action of ['MATCH', 'REVIEW', 'ELIMINATE', 'RECONCILE']) {
      const tr = await agent
        .post(`/api/analytics/consolidation/eliminations/${elimId}/transition`)
        .send({action, reason: `Automated ${action}`});
      expect(tr.status).toBe(200);
    }

    const reportRes = await agent.get(
      `/api/analytics/consolidation/report?group_id=${groupId}&reporting_period=2026-06`,
    );
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.data.reconciled).toBe(true);
    expect(Number(reportRes.body.data.elimination_adjustments.revenue_eliminated)).toBeGreaterThanOrEqual(
      150000000,
    );

    // Verify Runtime Financial Formula API
    const formulaRes = await agent.post('/api/analytics/formulas/evaluate').send({
      formula: 'QUICK_RATIO',
      payload: {
        cash: '500000000',
        netReceivables: '250000000',
        currentLiabilities: '375000000',
        period: '2026-06',
      },
    });
    expect(formulaRes.status).toBe(200);
    expect(formulaRes.body.data.ratio).toBe('2.00');

    // Verify Multi-Sheet XLSX export parses cleanly as real workbook
    const xlsxRes = await agent
      .get(`/api/analytics/export/xlsx?group_id=${groupId}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const parsedWb = new ExcelJS.Workbook();
    const xlsxBuf = xlsxRes.body as Buffer;
    await parsedWb.xlsx.load(xlsxBuf.buffer.slice(xlsxBuf.byteOffset, xlsxBuf.byteOffset + xlsxBuf.byteLength) as ArrayBuffer);
    const sheetNames = parsedWb.worksheets.map((w) => w.name);
    expect(sheetNames).toContain('Summary');
    expect(sheetNames).toContain('Management_PnL');
    expect(sheetNames).toContain('Departments');
    expect(sheetNames).toContain('Consolidated_Report');
    expect(sheetNames).toContain('Metadata');

    // Verify Multi-Page PDF export begins with %PDF-
    const pdfRes = await agent
      .get('/api/analytics/export/pdf?type=MANAGEMENT_PNL')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect((pdfRes.body as Buffer).subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Audit trail redaction & Settings distinction
    const auditRes = await agent.get('/api/ops/audit');
    expect(auditRes.status).toBe(200);
    expect(Array.isArray(auditRes.body.data.logs)).toBe(true);

    const settingsRes = await agent.get('/api/ops/settings');
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.data.company_settings.company_id).toBe(DEV_SAMPLE_IDS.COMP_1_ID);

    // Switch to READ_ONLY COMP-DEMO-02 and verify XLSX/PDF export & audit export are blocked (403)
    await agent.post('/api/auth/company').send({company_id: DEV_SAMPLE_IDS.COMP_2_ID});
    const blockedXlsx = await agent.get('/api/analytics/export/xlsx');
    expect(blockedXlsx.status).toBe(403);
    const blockedPdf = await agent.get('/api/analytics/export/pdf?type=AUDIT_LOG');
    expect(blockedPdf.status).toBe(403);
  });
});
