import Decimal from 'decimal.js';
import {
  computeAvailableBudget,
  computeUtilizationPct,
  computeVariance,
  roundMoney,
  safeDivide,
  sumMoney,
  toDecimal,
} from '@/src/lib/financial/decimal';
import {
  computeBreakEvenPoint,
  computeQuickRatio,
  computeRoi,
} from '@/src/lib/analytics/financial-formulas';
import type {
  AnalyticalFactRecord,
  CompanyBalanceSnapshot,
  ComputedKpiValue,
  DepartmentPerformanceRow,
  KpiMetadata,
  ManagementPnlRow,
} from '@/src/types/analytics';
import type {RoundingMethod} from '@/src/types/domain';

export const OFFICIAL_KPI_DICTIONARY: KpiMetadata[] = [
  {
    kpiId: 'KPI-REV-01',
    nameId: 'Total Pendapatan Aktual',
    nameEn: 'Total Actual Revenue',
    category: 'REVENUE',
    formula: 'SUM(ACTUAL_REVENUE)',
    unit: 'CURRENCY',
    purposeId: 'Mengukur total pendapatan yang terealisasi pada periode terpilih.',
    purposeEn: 'Measures realized revenue for the selected scope and period.',
  },
  {
    kpiId: 'KPI-PRF-01',
    nameId: 'Laba Kotor (Gross Profit)',
    nameEn: 'Gross Profit',
    category: 'PROFITABILITY',
    formula: 'REVENUE - COGS',
    unit: 'CURRENCY',
    purposeId: 'Mengukur margin sebelum beban operasional dan overhead.',
    purposeEn: 'Measures profit after direct material and labor cost of goods sold.',
  },
  {
    kpiId: 'KPI-PRF-02',
    nameId: 'Marjin Laba Kotor (%)',
    nameEn: 'Gross Margin %',
    category: 'PROFITABILITY',
    formula: '(GROSS_PROFIT / REVENUE) * 100',
    unit: 'PCT',
    purposeId: 'Mengukur efisiensi produksi/pengadaan langsung tanpa menjumlahkan persentase.',
    purposeEn: 'Measures direct production/procurement efficiency via numerator/denominator ratio.',
  },
  {
    kpiId: 'KPI-PRF-03',
    nameId: 'EBITDA',
    nameEn: 'EBITDA',
    category: 'PROFITABILITY',
    formula: 'GROSS_PROFIT - OPEX',
    unit: 'CURRENCY',
    purposeId: 'Mengukur profitabilitas operasional sebelum depresiasi, bunga, dan pajak.',
    purposeEn: 'Measures core operating cash earnings before D&A, interest, and tax.',
  },
  {
    kpiId: 'KPI-PRF-04',
    nameId: 'Marjin EBITDA (%)',
    nameEn: 'EBITDA Margin %',
    category: 'PROFITABILITY',
    formula: '(EBITDA / REVENUE) * 100',
    unit: 'PCT',
    purposeId: 'Mengukur konversi pendapatan menjadi laba operasional tunai.',
    purposeEn: 'Measures operating profit margin prior to non-cash depreciation.',
  },
  {
    kpiId: 'KPI-PRF-05',
    nameId: 'Laba Bersih (Net Income)',
    nameEn: 'Net Income',
    category: 'PROFITABILITY',
    formula: 'EBITDA - DA - FIN_EXPENSE - TAX',
    unit: 'CURRENCY',
    purposeId: 'Mengukur hasil bersih manajemen setelah depresiasi, beban bunga, dan pajak.',
    purposeEn: 'Measures bottom-line management earnings after D&A, finance costs, and taxes.',
  },
  {
    kpiId: 'KPI-CST-01',
    nameId: 'Rasio Beban Operasional (OPEX Ratio)',
    nameEn: 'OPEX Ratio %',
    category: 'COST_EFFICIENCY',
    formula: '(OPEX / REVENUE) * 100',
    unit: 'PCT',
    purposeId: 'Mengukur porsi beban operasional terhadap pendapatan.',
    purposeEn: 'Measures operating expense share of revenue.',
  },
  {
    kpiId: 'KPI-BDG-01',
    nameId: 'Utilisasi Anggaran (%)',
    nameEn: 'Budget Utilization %',
    category: 'BUDGET',
    formula: '((ACTUAL_EXPENSE + OPEN_COMMITMENT) / APPROVED_EXPENSE_BUDGET) * 100',
    unit: 'PCT',
    purposeId: 'Mengukur serapan anggaran termasuk komitmen terbuka (PO/Kontrak).',
    purposeEn: 'Measures approved expense budget absorption including open commitments.',
  },
  {
    kpiId: 'KPI-BDG-02',
    nameId: 'Sisa Anggaran Tersedia',
    nameEn: 'Available Budget',
    category: 'BUDGET',
    formula: 'APPROVED_EXPENSE_BUDGET - ACTUAL_EXPENSE - OPEN_COMMITMENT',
    unit: 'CURRENCY',
    purposeId: 'Menunjukkan sisa pagu yang aman untuk komitmen baru.',
    purposeEn: 'Shows remaining spend capacity after actuals and open commitments.',
  },
  {
    kpiId: 'KPI-LIQ-01',
    nameId: 'Posisi Kas',
    nameEn: 'Cash Balance',
    category: 'LIQUIDITY',
    formula: 'CLOSING_CASH_SNAPSHOT',
    unit: 'CURRENCY',
    purposeId: 'Menunjukkan saldo kas operasional yang tersedia.',
    purposeEn: 'Shows available operating cash balance.',
  },
  {
    kpiId: 'KPI-LIQ-02',
    nameId: 'Rasio Lancar (Current Ratio)',
    nameEn: 'Current Ratio',
    category: 'LIQUIDITY',
    formula: 'CURRENT_ASSETS / CURRENT_LIABILITIES',
    unit: 'RATIO',
    purposeId: 'Mengukur kecukupan aset lancar menutup liabilitas jangka pendek.',
    purposeEn: 'Measures short-term liquidity coverage against current liabilities.',
  },
  {
    kpiId: 'KPI-WKC-01',
    nameId: 'Cash Conversion Cycle (CCC)',
    nameEn: 'Cash Conversion Cycle (Days)',
    category: 'WORKING_CAPITAL',
    formula: 'DSO + DIO - DPO',
    unit: 'DAYS',
    purposeId: 'Mengukur jumlah hari modal kerja tertahan antara pembayaran pemasok dan penagihan pelanggan.',
    purposeEn: 'Measures days cash is tied up across receivables, inventory, and payables.',
  },
  {
    kpiId: 'KPI-LIQ-03',
    nameId: 'Rasio Cepat (Quick Ratio)',
    nameEn: 'Quick Ratio',
    category: 'LIQUIDITY',
    formula: '(CASH + CASH_EQUIV + MARKETABLE_SEC + NET_RECEIVABLES) / CURRENT_LIABILITIES',
    unit: 'RATIO',
    purposeId: 'Mengukur likuiditas jangka pendek tanpa mengandalkan persediaan.',
    purposeEn: 'Measures immediate liquidity excluding inventory by default.',
  },
  {
    kpiId: 'KPI-BEP-01',
    nameId: 'Titik Impas Pendapatan (Break-Even Revenue)',
    nameEn: 'Break-Even Revenue',
    category: 'PROFITABILITY',
    formula: 'FIXED_COSTS / CONTRIBUTION_MARGIN_RATIO',
    unit: 'CURRENCY',
    purposeId: 'Menunjukkan pendapatan minimum untuk menutup beban tetap pada rasio margin kontribusi saat ini.',
    purposeEn: 'Shows minimum revenue needed to cover fixed costs at current contribution margin.',
  },
  {
    kpiId: 'KPI-ROI-01',
    nameId: 'Return on Investment Operasional (ROI %)',
    nameEn: 'Operational ROI %',
    category: 'CAPITAL',
    formula: '((NET_OPERATIONAL_BENEFIT) / CAPEX_ACTUAL) * 100',
    unit: 'PCT',
    purposeId: 'Mengukur imbal hasil operasional (EBITDA terhadap realisasi investasi modal).',
    purposeEn: 'Measures operational return of EBITDA against actual capital investment.',
  },
];

function pct(
  numerator: Decimal,
  denominator: Decimal,
  method: RoundingMethod,
): string | null {
  if (denominator.isZero()) {
    return null;
  }
  const rounding = method === 'HALF_EVEN' ? Decimal.ROUND_HALF_EVEN : Decimal.ROUND_HALF_UP;
  return numerator
    .div(denominator)
    .times(100)
    .toDecimalPlaces(2, rounding)
    .toFixed(2);
}

export function computeManagementPnl(
  facts: AnalyticalFactRecord[],
  decimals = 0,
  method: RoundingMethod = 'HALF_UP',
): {
  rows: ManagementPnlRow[];
  totals: {
    revenueBudget: string;
    revenueActual: string;
    cogsActual: string;
    opexActual: string;
    daActual: string;
    financeActual: string;
    taxActual: string;
    capexBudget: string;
    capexActual: string;
    grossProfitActual: string;
    ebitdaActual: string;
    ebitActual: string;
    netIncomeActual: string;
    expenseBudget: string;
    expenseActual: string;
    expenseCommitment: string;
    expenseAvailable: string;
  };
} {
  const lineDefs: Array<{
    code: AnalyticalFactRecord['canonical_line'];
    nameId: string;
    nameEn: string;
    nature: 'REVENUE' | 'EXPENSE';
  }> = [
    {code: 'REV_OPERATING', nameId: 'Pendapatan Operasional', nameEn: 'Operating Revenue', nature: 'REVENUE'},
    {code: 'COGS_MATERIAL', nameId: 'Beban Pokok - Bahan Baku & Barang', nameEn: 'COGS - Materials', nature: 'EXPENSE'},
    {code: 'COGS_LABOR', nameId: 'Beban Pokok - Tenaga Kerja Langsung', nameEn: 'COGS - Direct Labor', nature: 'EXPENSE'},
    {code: 'OPEX_PERSONNEL', nameId: 'Beban Operasional - SDM & Gaji', nameEn: 'OPEX - Personnel', nature: 'EXPENSE'},
    {code: 'OPEX_GA', nameId: 'Beban Umum & Administrasi', nameEn: 'OPEX - General & Admin', nature: 'EXPENSE'},
    {code: 'DA_DEPRECIATION', nameId: 'Depresiasi & Amortisasi', nameEn: 'Depreciation & Amortization', nature: 'EXPENSE'},
    {code: 'FIN_EXPENSE', nameId: 'Beban Bunga & Keuangan', nameEn: 'Finance Expense', nature: 'EXPENSE'},
    {code: 'TAX_INCOME', nameId: 'Beban Pajak Penghasilan', nameEn: 'Income Tax Expense', nature: 'EXPENSE'},
  ];

  const rows: ManagementPnlRow[] = [];
  const lineBuckets = new Map<string, {budget: Decimal; actual: Decimal; commitment: Decimal}>();

  for (const fact of facts) {
    const existing = lineBuckets.get(fact.canonical_line) || {
      budget: new Decimal(0),
      actual: new Decimal(0),
      commitment: new Decimal(0),
    };
    existing.budget = existing.budget.plus(toDecimal(fact.budget_amount));
    existing.actual = existing.actual.plus(toDecimal(fact.actual_amount));
    existing.commitment = existing.commitment.plus(toDecimal(fact.open_commitment_amount));
    lineBuckets.set(fact.canonical_line, existing);
  }

  for (const def of lineDefs) {
    const bucket = lineBuckets.get(def.code) || {
      budget: new Decimal(0),
      actual: new Decimal(0),
      commitment: new Decimal(0),
    };
    const bStr = roundMoney(bucket.budget, decimals, method);
    const aStr = roundMoney(bucket.actual, decimals, method);
    const cStr = roundMoney(bucket.commitment, decimals, method);
    const availStr =
      def.nature === 'EXPENSE'
        ? computeAvailableBudget(bStr, aStr, cStr, decimals, method)
        : '0';
    const v = computeVariance(bStr, aStr, def.nature, decimals, method);

    rows.push({
      lineCode: def.code,
      lineNameId: def.nameId,
      lineNameEn: def.nameEn,
      nature: def.nature,
      budgetAmount: bStr,
      actualAmount: aStr,
      openCommitmentAmount: cStr,
      availableBudgetAmount: availStr,
      varianceAmount: v.varianceAmount,
      variancePct: v.variancePct,
      isFavorable: v.isFavorable,
    });
  }

  const getBucket = (code: AnalyticalFactRecord['canonical_line']) =>
    lineBuckets.get(code) || {budget: new Decimal(0), actual: new Decimal(0), commitment: new Decimal(0)};

  const rev = getBucket('REV_OPERATING');
  const cogsMat = getBucket('COGS_MATERIAL');
  const cogsLab = getBucket('COGS_LABOR');
  const opexPer = getBucket('OPEX_PERSONNEL');
  const opexGa = getBucket('OPEX_GA');
  const da = getBucket('DA_DEPRECIATION');
  const fin = getBucket('FIN_EXPENSE');
  const tax = getBucket('TAX_INCOME');
  const capex = getBucket('CAPEX_ASSET');

  const cogsBudget = cogsMat.budget.plus(cogsLab.budget);
  const cogsActual = cogsMat.actual.plus(cogsLab.actual);
  const cogsCommit = cogsMat.commitment.plus(cogsLab.commitment);

  const opexBudget = opexPer.budget.plus(opexGa.budget);
  const opexActual = opexPer.actual.plus(opexGa.actual);
  const opexCommit = opexPer.commitment.plus(opexGa.commitment);

  const grossProfitBudget = rev.budget.minus(cogsBudget);
  const grossProfitActual = rev.actual.minus(cogsActual);
  const ebitdaBudget = grossProfitBudget.minus(opexBudget);
  const ebitdaActual = grossProfitActual.minus(opexActual);
  const ebitActual = ebitdaActual.minus(da.actual);
  const netIncomeBudget = ebitdaBudget.minus(da.budget).minus(fin.budget).minus(tax.budget);
  const netIncomeActual = ebitActual.minus(fin.actual).minus(tax.actual);

  const gpVar = computeVariance(grossProfitBudget, grossProfitActual, 'REVENUE', decimals, method);
  const ebitdaVar = computeVariance(ebitdaBudget, ebitdaActual, 'REVENUE', decimals, method);
  const niVar = computeVariance(netIncomeBudget, netIncomeActual, 'REVENUE', decimals, method);

  rows.splice(
    3,
    0,
    {
      lineCode: 'SUB_GROSS_PROFIT',
      lineNameId: 'Laba Kotor (Gross Profit)',
      lineNameEn: 'Gross Profit',
      nature: 'SUBTOTAL',
      budgetAmount: roundMoney(grossProfitBudget, decimals, method),
      actualAmount: roundMoney(grossProfitActual, decimals, method),
      openCommitmentAmount: roundMoney(cogsCommit, decimals, method),
      availableBudgetAmount: '0',
      varianceAmount: gpVar.varianceAmount,
      variancePct: gpVar.variancePct,
      isFavorable: gpVar.isFavorable,
    },
  );

  rows.splice(
    6,
    0,
    {
      lineCode: 'SUB_EBITDA',
      lineNameId: 'EBITDA (Laba Operasional Sebelum D&A)',
      lineNameEn: 'EBITDA',
      nature: 'SUBTOTAL',
      budgetAmount: roundMoney(ebitdaBudget, decimals, method),
      actualAmount: roundMoney(ebitdaActual, decimals, method),
      openCommitmentAmount: roundMoney(opexCommit, decimals, method),
      availableBudgetAmount: '0',
      varianceAmount: ebitdaVar.varianceAmount,
      variancePct: ebitdaVar.variancePct,
      isFavorable: ebitdaVar.isFavorable,
    },
  );

  rows.push({
    lineCode: 'SUB_NET_INCOME',
    lineNameId: 'Laba Bersih Manajemen (Net Income)',
    lineNameEn: 'Net Income',
    nature: 'SUBTOTAL',
    budgetAmount: roundMoney(netIncomeBudget, decimals, method),
    actualAmount: roundMoney(netIncomeActual, decimals, method),
    openCommitmentAmount: '0',
    availableBudgetAmount: '0',
    varianceAmount: niVar.varianceAmount,
    variancePct: niVar.variancePct,
    isFavorable: niVar.isFavorable,
  });

  const expenseFacts = facts.filter((f) => f.nature === 'EXPENSE');
  const expenseBudget = sumMoney(expenseFacts.map((f) => f.budget_amount), decimals, method);
  const expenseActual = sumMoney(expenseFacts.map((f) => f.actual_amount), decimals, method);
  const expenseCommitment = sumMoney(expenseFacts.map((f) => f.open_commitment_amount), decimals, method);
  const expenseAvailable = computeAvailableBudget(expenseBudget, expenseActual, expenseCommitment, decimals, method);

  return {
    rows,
    totals: {
      revenueBudget: roundMoney(rev.budget, decimals, method),
      revenueActual: roundMoney(rev.actual, decimals, method),
      cogsActual: roundMoney(cogsActual, decimals, method),
      opexActual: roundMoney(opexActual, decimals, method),
      daActual: roundMoney(da.actual, decimals, method),
      financeActual: roundMoney(fin.actual, decimals, method),
      taxActual: roundMoney(tax.actual, decimals, method),
      capexBudget: roundMoney(capex.budget, decimals, method),
      capexActual: roundMoney(capex.actual, decimals, method),
      grossProfitActual: roundMoney(grossProfitActual, decimals, method),
      ebitdaActual: roundMoney(ebitdaActual, decimals, method),
      ebitActual: roundMoney(ebitActual, decimals, method),
      netIncomeActual: roundMoney(netIncomeActual, decimals, method),
      expenseBudget,
      expenseActual,
      expenseCommitment,
      expenseAvailable,
    },
  };
}

export function computeFinancialKpis(
  facts: AnalyticalFactRecord[],
  balance: CompanyBalanceSnapshot | null,
  decimals = 0,
  method: RoundingMethod = 'HALF_UP',
): ComputedKpiValue[] {
  const hasFacts = facts.length > 0;
  const {totals} = computeManagementPnl(facts, decimals, method);

  const rev = toDecimal(totals.revenueActual);
  const gp = toDecimal(totals.grossProfitActual);
  const ebitda = toDecimal(totals.ebitdaActual);
  const opex = toDecimal(totals.opexActual);
  const cogs = toDecimal(totals.cogsActual);
  const netIncome = toDecimal(totals.netIncomeActual);
  const expBudget = toDecimal(totals.expenseBudget);
  const expActual = toDecimal(totals.expenseActual);
  const expCommit = toDecimal(totals.expenseCommitment);

  const lookup = new Map(OFFICIAL_KPI_DICTIONARY.map((k) => [k.kpiId, k]));
  const meta = (id: string) => lookup.get(id)!;

  const dso =
    balance && !rev.isZero()
      ? toDecimal(balance.accounts_receivable).div(rev).times(balance.period_days)
      : null;
  const dio =
    balance && !cogs.isZero()
      ? toDecimal(balance.inventory).div(cogs).times(balance.period_days)
      : null;
  const dpo =
    balance && !cogs.isZero()
      ? toDecimal(balance.accounts_payable).div(cogs).times(balance.period_days)
      : null;
  const ccc =
    dso && dio && dpo ? roundMoney(dso.plus(dio).minus(dpo), 1, method) : null;

  const currentRatio =
    balance && !toDecimal(balance.current_liabilities).isZero()
      ? safeDivide(balance.current_assets, balance.current_liabilities, 2, method)
      : null;

  const quickRatioResult = balance
    ? computeQuickRatio(
        {
          cash: balance.cash_balance,
          netReceivables: balance.accounts_receivable,
          inventory: balance.inventory,
          currentLiabilities: balance.current_liabilities,
          period: 'CURRENT',
        },
        method,
      )
    : null;

  const fixedCosts = opex.plus(toDecimal(totals.daActual)).plus(toDecimal(totals.financeActual));
  const cmRatio = !rev.isZero() ? gp.div(rev) : new Decimal(0);
  const breakEvenResult =
    hasFacts && !rev.isZero()
      ? computeBreakEvenPoint(
          {
            mode: 'REVENUE_RATIO',
            fixedCosts: fixedCosts.toFixed(4),
            contributionMarginRatio: cmRatio.toFixed(6),
            period: 'CURRENT',
          },
          decimals,
          method,
        )
      : null;

  const capexActualDec = balance ? toDecimal(balance.capex_actual) : new Decimal(0);
  const roiResult =
    hasFacts && balance && capexActualDec.greaterThan(0)
      ? computeRoi(
          {
            roiType: 'OPERATIONAL',
            totalFinancialBenefit: ebitda.plus(capexActualDec).toFixed(4),
            investmentCost: balance.capex_actual,
            period: 'CURRENT',
            benefitDefinition: 'EBITDA + Capital Recovery vs CapEx Actual',
          },
          decimals,
          method,
        )
      : null;

  const completeness = (val: string | null): 'COMPLETE' | 'MISSING' =>
    !hasFacts ? 'MISSING' : val === null ? 'MISSING' : 'COMPLETE';

  return [
    {
      ...meta('KPI-REV-01'),
      numerator: hasFacts ? totals.revenueActual : null,
      denominator: null,
      value: hasFacts ? totals.revenueActual : null,
      dataCompleteness: hasFacts ? 'COMPLETE' : 'MISSING',
      caveat: hasFacts ? null : 'Belum ada data transaksi pendapatan aktual.',
    },
    {
      ...meta('KPI-PRF-01'),
      numerator: hasFacts ? totals.grossProfitActual : null,
      denominator: null,
      value: hasFacts ? totals.grossProfitActual : null,
      dataCompleteness: hasFacts ? 'COMPLETE' : 'MISSING',
      caveat: hasFacts ? null : 'Membutuhkan data pendapatan & COGS.',
    },
    {
      ...meta('KPI-PRF-02'),
      numerator: hasFacts ? totals.grossProfitActual : null,
      denominator: hasFacts ? totals.revenueActual : null,
      value: hasFacts ? pct(gp, rev, method) : null,
      dataCompleteness: completeness(hasFacts ? pct(gp, rev, method) : null),
      caveat: !hasFacts
        ? 'Belum ada data aktual.'
        : rev.isZero()
          ? 'Pembagi nol (Pendapatan = 0).'
          : null,
    },
    {
      ...meta('KPI-PRF-03'),
      numerator: hasFacts ? totals.ebitdaActual : null,
      denominator: null,
      value: hasFacts ? totals.ebitdaActual : null,
      dataCompleteness: hasFacts ? 'COMPLETE' : 'MISSING',
      caveat: hasFacts ? null : 'Membutuhkan data pendapatan, COGS, dan OPEX.',
    },
    {
      ...meta('KPI-PRF-04'),
      numerator: hasFacts ? totals.ebitdaActual : null,
      denominator: hasFacts ? totals.revenueActual : null,
      value: hasFacts ? pct(ebitda, rev, method) : null,
      dataCompleteness: completeness(hasFacts ? pct(ebitda, rev, method) : null),
      caveat: !hasFacts
        ? 'Belum ada data aktual.'
        : rev.isZero()
          ? 'Pembagi nol (Pendapatan = 0).'
          : null,
    },
    {
      ...meta('KPI-PRF-05'),
      numerator: hasFacts ? totals.netIncomeActual : null,
      denominator: null,
      value: hasFacts ? roundMoney(netIncome, decimals, method) : null,
      dataCompleteness: hasFacts ? 'COMPLETE' : 'MISSING',
      caveat: hasFacts ? null : 'Membutuhkan komponen lengkap Management P&L.',
    },
    {
      ...meta('KPI-CST-01'),
      numerator: hasFacts ? totals.opexActual : null,
      denominator: hasFacts ? totals.revenueActual : null,
      value: hasFacts ? pct(opex, rev, method) : null,
      dataCompleteness: completeness(hasFacts ? pct(opex, rev, method) : null),
      caveat: !hasFacts
        ? 'Belum ada data OPEX.'
        : rev.isZero()
          ? 'Pembagi nol (Pendapatan = 0).'
          : null,
    },
    {
      ...meta('KPI-BDG-01'),
      numerator: hasFacts ? roundMoney(expActual.plus(expCommit), decimals, method) : null,
      denominator: hasFacts ? totals.expenseBudget : null,
      value: hasFacts ? computeUtilizationPct(expBudget, expActual, expCommit, 2, method) : null,
      dataCompleteness: completeness(
        hasFacts ? computeUtilizationPct(expBudget, expActual, expCommit, 2, method) : null,
      ),
      caveat: !hasFacts
        ? 'Belum ada anggaran pengeluaran.'
        : expBudget.isZero()
          ? 'Anggaran beban = 0 (unbudgeted).'
          : null,
    },
    {
      ...meta('KPI-BDG-02'),
      numerator: hasFacts ? totals.expenseAvailable : null,
      denominator: null,
      value: hasFacts ? totals.expenseAvailable : null,
      dataCompleteness: hasFacts ? 'COMPLETE' : 'MISSING',
      caveat: hasFacts ? null : 'Belum ada pagu anggaran dan komitmen.',
    },
    {
      ...meta('KPI-LIQ-01'),
      numerator: balance ? roundMoney(balance.cash_balance, decimals, method) : null,
      denominator: null,
      value: balance ? roundMoney(balance.cash_balance, decimals, method) : null,
      dataCompleteness: balance ? 'COMPLETE' : 'MISSING',
      caveat: balance ? null : 'Snapshot posisi kas belum tersedia.',
    },
    {
      ...meta('KPI-LIQ-02'),
      numerator: balance ? balance.current_assets : null,
      denominator: balance ? balance.current_liabilities : null,
      value: currentRatio,
      dataCompleteness: balance && currentRatio ? 'COMPLETE' : 'MISSING',
      caveat: balance ? null : 'Snapshot aset lancar & liabilitas lancar belum tersedia.',
    },
    {
      ...meta('KPI-WKC-01'),
      numerator: null,
      denominator: null,
      value: ccc,
      dataCompleteness: ccc ? 'COMPLETE' : 'MISSING',
      caveat: ccc ? null : 'Membutuhkan AR, AP, Inventory, Revenue, dan COGS.',
    },
    {
      ...meta('KPI-LIQ-03'),
      numerator: quickRatioResult?.quickAssets ?? null,
      denominator: quickRatioResult?.currentLiabilities ?? null,
      value: quickRatioResult?.ratio ?? null,
      dataCompleteness: quickRatioResult?.ratio ? 'COMPLETE' : 'MISSING',
      caveat:
        quickRatioResult?.caveat ??
        (balance ? null : 'Snapshot kas, piutang, dan liabilitas lancar belum tersedia (persediaan dikecualikan).'),
    },
    {
      ...meta('KPI-BEP-01'),
      numerator: hasFacts ? fixedCosts.toFixed(decimals) : null,
      denominator: hasFacts && !rev.isZero() ? cmRatio.toFixed(4) : null,
      value: breakEvenResult?.breakEvenRevenue ?? null,
      dataCompleteness: breakEvenResult?.breakEvenRevenue ? 'COMPLETE' : 'MISSING',
      caveat:
        breakEvenResult?.caveat ??
        (hasFacts ? null : 'Membutuhkan pendapatan, beban tetap, dan rasio margin kontribusi positif.'),
    },
    {
      ...meta('KPI-ROI-01'),
      numerator: roiResult?.netBenefit ?? null,
      denominator: balance ? balance.capex_actual : null,
      value: roiResult?.simpleRoiPct ?? null,
      dataCompleteness: roiResult?.simpleRoiPct ? 'COMPLETE' : 'MISSING',
      caveat:
        !hasFacts || !balance
          ? 'Membutuhkan EBITDA aktual dan data realisasi CapEx.'
          : capexActualDec.lessThanOrEqualTo(0)
            ? 'Realisasi CapEx nol atau belum tercatat; ROI operasional tidak terdefinisi.'
            : null,
    },
  ];
}

export function computeDepartmentBreakdown(
  facts: AnalyticalFactRecord[],
  decimals = 0,
  method: RoundingMethod = 'HALF_UP',
): DepartmentPerformanceRow[] {
  const expenseFacts = facts.filter((f) => f.nature === 'EXPENSE');
  const map = new Map<
    string,
    {name: string; budget: Decimal; actual: Decimal; commit: Decimal}
  >();

  for (const f of expenseFacts) {
    const cur = map.get(f.department_id) || {
      name: f.department_name,
      budget: new Decimal(0),
      actual: new Decimal(0),
      commit: new Decimal(0),
    };
    cur.budget = cur.budget.plus(toDecimal(f.budget_amount));
    cur.actual = cur.actual.plus(toDecimal(f.actual_amount));
    cur.commit = cur.commit.plus(toDecimal(f.open_commitment_amount));
    map.set(f.department_id, cur);
  }

  return Array.from(map.entries()).map(([departmentId, item]) => {
    const budgetAmount = roundMoney(item.budget, decimals, method);
    const actualAmount = roundMoney(item.actual, decimals, method);
    const openCommitmentAmount = roundMoney(item.commit, decimals, method);
    const availableBudgetAmount = computeAvailableBudget(
      budgetAmount,
      actualAmount,
      openCommitmentAmount,
      decimals,
      method,
    );
    const utilizationPct = computeUtilizationPct(
      budgetAmount,
      actualAmount,
      openCommitmentAmount,
      2,
      method,
    );
    const v = computeVariance(budgetAmount, actualAmount, 'EXPENSE', decimals, method);

    return {
      departmentId,
      departmentName: item.name,
      budgetAmount,
      actualAmount,
      openCommitmentAmount,
      availableBudgetAmount,
      utilizationPct,
      varianceAmount: v.varianceAmount,
      variancePct: v.variancePct,
      isFavorable: v.isFavorable,
    };
  });
}
