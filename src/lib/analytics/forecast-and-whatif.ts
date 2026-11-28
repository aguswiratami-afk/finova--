import Decimal from 'decimal.js';
import {computeUtilizationPct, roundMoney, safeDivide, toDecimal} from '@/src/lib/financial/decimal';
import type {
  ForecastAccuracySummary,
  ForecastSeriesPoint,
  WhatIfComparisonOutput,
  WhatIfParametersInput,
} from '@/src/types/analytics';
import type {RoundingMethod} from '@/src/types/domain';

export interface HistoricalPeriodMetric {
  period: string;
  budgetRevenue: string;
  actualRevenue: string;
  forecastRevenue?: string;
  budgetCost: string;
  actualCost: string;
}

export function generateRollingForecast(
  history: HistoricalPeriodMetric[],
  horizonMonths: number,
  method: 'SMA' | 'WMA' | 'LINEAR_TREND' = 'WMA',
): ForecastSeriesPoint[] {
  if (history.length === 0) {
    return [];
  }

  const locked: ForecastSeriesPoint[] = history.map((h) => ({
    period: h.period,
    sourceLayer: 'ACTUAL_LOCKED',
    budgetRevenue: toDecimal(h.budgetRevenue).toNumber(),
    actualOrForecastRevenue: toDecimal(h.actualRevenue).toNumber(),
    budgetCost: toDecimal(h.budgetCost).toNumber(),
    actualOrForecastCost: toDecimal(h.actualCost).toNumber(),
    lowerBoundRevenue: null,
    upperBoundRevenue: null,
  }));

  const revWindow = history.slice(-3).map((h) => toDecimal(h.actualRevenue));
  const costWindow = history.slice(-3).map((h) => toDecimal(h.actualCost));
  const avgBudgetRev = history[history.length - 1]
    ? toDecimal(history[history.length - 1].budgetRevenue)
    : new Decimal(0);
  const avgBudgetCost = history[history.length - 1]
    ? toDecimal(history[history.length - 1].budgetCost)
    : new Decimal(0);

  const projectNext = (series: Decimal[], step: number): Decimal => {
    if (series.length === 0) return new Decimal(0);
    if (method === 'SMA' || series.length === 1) {
      const sum = series.reduce((acc, v) => acc.plus(v), new Decimal(0));
      return sum.div(series.length);
    }
    if (method === 'WMA') {
      const weights = series.map((_, idx) => idx + 1);
      const weightSum = weights.reduce((a, b) => a + b, 0);
      const weighted = series.reduce((acc, v, idx) => acc.plus(v.times(weights[idx])), new Decimal(0));
      return weighted.div(weightSum);
    }
    // LINEAR_TREND using simple first-to-last slope
    const first = series[0];
    const last = series[series.length - 1];
    const slope = series.length > 1 ? last.minus(first).div(series.length - 1) : new Decimal(0);
    return Decimal.max(0, last.plus(slope.times(step)));
  };

  const lastPeriod = history[history.length - 1]?.period || '2026-06';
  const [yearStr, monthStr] = lastPeriod.split('-');
  let year = Number(yearStr) || 2026;
  let month = Number(monthStr) || 6;

  const projected: ForecastSeriesPoint[] = [];
  for (let i = 1; i <= horizonMonths; i++) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    const periodLabel = `${year}-${String(month).padStart(2, '0')}`;
    const projRev = projectNext(revWindow, i);
    const projCost = projectNext(costWindow, i);
    const bandSpread = projRev.times(0.05 * Math.sqrt(i));

    projected.push({
      period: periodLabel,
      sourceLayer: 'FORECAST',
      budgetRevenue: avgBudgetRev.toNumber(),
      actualOrForecastRevenue: projRev.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
      budgetCost: avgBudgetCost.toNumber(),
      actualOrForecastCost: projCost.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
      lowerBoundRevenue: Decimal.max(0, projRev.minus(bandSpread)).toDecimalPlaces(0).toNumber(),
      upperBoundRevenue: projRev.plus(bandSpread).toDecimalPlaces(0).toNumber(),
    });

    revWindow.push(projRev);
    if (revWindow.length > 3) revWindow.shift();
    costWindow.push(projCost);
    if (costWindow.length > 3) costWindow.shift();
  }

  return [...locked, ...projected];
}

export function computeForecastAccuracy(
  pairs: Array<{period: string; forecast: string; actual: string}>,
  decimals = 0,
  method: RoundingMethod = 'HALF_UP',
): ForecastAccuracySummary {
  if (pairs.length === 0) {
    return {
      sampleCount: 0,
      mae: null,
      rmse: null,
      wapePct: null,
      mapePct: null,
      biasAmount: null,
      biasDirection: 'INSUFFICIENT_DATA',
      note: 'Data historis perbandingan forecast vs actual belum tersedia.',
    };
  }

  let absErrSum = new Decimal(0);
  let sqErrSum = new Decimal(0);
  let signedErrSum = new Decimal(0);
  let actualAbsSum = new Decimal(0);
  let apeSum = new Decimal(0);
  let hasNearZeroActual = false;

  for (const p of pairs) {
    const f = toDecimal(p.forecast);
    const a = toDecimal(p.actual);
    const err = f.minus(a); // positive = overestimate
    absErrSum = absErrSum.plus(err.abs());
    sqErrSum = sqErrSum.plus(err.pow(2));
    signedErrSum = signedErrSum.plus(err);
    actualAbsSum = actualAbsSum.plus(a.abs());

    if (a.abs().lessThan(1)) {
      hasNearZeroActual = true;
    } else {
      apeSum = apeSum.plus(err.abs().div(a.abs()));
    }
  }

  const n = new Decimal(pairs.length);
  const mae = roundMoney(absErrSum.div(n), decimals, method);
  const rmse = roundMoney(sqErrSum.div(n).sqrt(), decimals, method);
  const bias = signedErrSum.div(n);
  const biasAmount = roundMoney(bias, decimals, method);

  const wapePct = actualAbsSum.isZero()
    ? null
    : roundMoney(absErrSum.div(actualAbsSum).times(100), 2, method);

  const mapePct = hasNearZeroActual
    ? null
    : roundMoney(apeSum.div(n).times(100), 2, method);

  const tolerance = actualAbsSum.isZero() ? new Decimal(0) : actualAbsSum.div(n).times(0.01);
  let biasDirection: ForecastAccuracySummary['biasDirection'] = 'BALANCED';
  if (bias.greaterThan(tolerance)) {
    biasDirection = 'OVERESTIMATE';
  } else if (bias.lessThan(tolerance.negated())) {
    biasDirection = 'UNDERESTIMATE';
  }

  return {
    sampleCount: pairs.length,
    mae,
    rmse,
    wapePct,
    mapePct,
    biasAmount,
    biasDirection,
    note: hasNearZeroActual
      ? 'MAPE disembunyikan karena terdapat nilai aktual nol/mendekati nol; gunakan WAPE sebagai metrik utama.'
      : 'WAPE, MAE, RMSE, dan Forecast Bias dihitung secara deterministik dari periode aktual terkunci.',
  };
}

export function runWhatIfSensitivity(
  baseline: {
    revenue: string;
    cogsMaterial: string;
    cogsLabor: string;
    opex: string;
    da: string;
    financeExpense: string;
    taxRatePct: string;
    approvedExpenseBudget: string;
    openCommitment: string;
    fxExposedCostSharePct: string;
    floatingDebtPrincipal: string;
  },
  params: WhatIfParametersInput,
  decimals = 0,
  method: RoundingMethod = 'HALF_UP',
): WhatIfComparisonOutput {
  const baseRev = toDecimal(baseline.revenue);
  const baseMat = toDecimal(baseline.cogsMaterial);
  const baseLab = toDecimal(baseline.cogsLabor);
  const baseOpex = toDecimal(baseline.opex);
  const baseDa = toDecimal(baseline.da);
  const baseFin = toDecimal(baseline.financeExpense);
  const taxRate = toDecimal(baseline.taxRatePct).div(100);
  const expBudget = toDecimal(baseline.approvedExpenseBudget);
  const openCommit = toDecimal(baseline.openCommitment);

  const baseCogs = baseMat.plus(baseLab);
  const baseGp = baseRev.minus(baseCogs);
  const baseEbitda = baseGp.minus(baseOpex);
  const baseEbit = baseEbitda.minus(baseDa);
  const baseEbt = baseEbit.minus(baseFin);
  const baseTax = baseEbt.greaterThan(0) ? baseEbt.times(taxRate) : new Decimal(0);
  const baseNetIncome = baseEbt.minus(baseTax);
  const baseOcf = baseEbitda.minus(baseTax);

  const baseFixedCost = baseOpex.plus(baseDa).plus(baseFin);
  const baseCmRatio = baseRev.isZero() ? new Decimal(0) : baseGp.div(baseRev);
  const baseBreakEven = baseCmRatio.greaterThan(0)
    ? roundMoney(baseFixedCost.div(baseCmRatio), decimals, method)
    : null;

  const baseTotalExp = baseCogs.plus(baseOpex);
  const baseUtil = computeUtilizationPct(expBudget, baseTotalExp, openCommit, 2, method);

  // Projected sensitivity
  const revFactor = new Decimal(1)
    .plus(toDecimal(params.revenue_growth_pct).div(100))
    .times(new Decimal(1).plus(toDecimal(params.selling_price_pct).div(100)))
    .times(new Decimal(1).plus(toDecimal(params.sales_volume_pct).div(100)));

  const volumeFactor = new Decimal(1).plus(toDecimal(params.sales_volume_pct).div(100));
  const fxCostAmplifier = toDecimal(baseline.fxExposedCostSharePct)
    .div(100)
    .times(toDecimal(params.fx_rate_pct).div(100));

  const projRev = baseRev.times(revFactor);
  const projMat = baseMat
    .times(volumeFactor)
    .times(new Decimal(1).plus(toDecimal(params.material_cost_pct).div(100)).plus(fxCostAmplifier));
  const projLab = baseLab
    .times(volumeFactor)
    .times(new Decimal(1).plus(toDecimal(params.labor_cost_pct).div(100)));
  const projOpex = baseOpex.times(new Decimal(1).plus(toDecimal(params.inflation_pct).div(100)));

  const interestDelta = toDecimal(baseline.floatingDebtPrincipal)
    .times(toDecimal(params.interest_rate_bps).div(10000));
  const projFin = Decimal.max(0, baseFin.plus(interestDelta));

  const projCogs = projMat.plus(projLab);
  const projGp = projRev.minus(projCogs);
  const projEbitda = projGp.minus(projOpex);
  const projEbit = projEbitda.minus(baseDa);
  const projEbt = projEbit.minus(projFin);
  const projTax = projEbt.greaterThan(0) ? projEbt.times(taxRate) : new Decimal(0);
  const projNetIncome = projEbt.minus(projTax);
  const projOcf = projEbitda.minus(projTax).minus(toDecimal(params.capex_delta));

  const projFixedCost = projOpex.plus(baseDa).plus(projFin);
  const projCmRatio = projRev.isZero() ? new Decimal(0) : projGp.div(projRev);
  const projBreakEven = projCmRatio.greaterThan(0)
    ? roundMoney(projFixedCost.div(projCmRatio), decimals, method)
    : null;

  const projTotalExp = projCogs.plus(projOpex);
  const projUtil = safeDivide(projTotalExp.plus(openCommit).times(100), expBudget, 2, method);

  return {
    baseline: {
      revenue: roundMoney(baseRev, decimals, method),
      grossProfit: roundMoney(baseGp, decimals, method),
      ebitda: roundMoney(baseEbitda, decimals, method),
      netIncome: roundMoney(baseNetIncome, decimals, method),
      operatingCashFlow: roundMoney(baseOcf, decimals, method),
      breakEvenRevenue: baseBreakEven,
      budgetUtilizationPct: baseUtil,
    },
    projected: {
      revenue: roundMoney(projRev, decimals, method),
      grossProfit: roundMoney(projGp, decimals, method),
      ebitda: roundMoney(projEbitda, decimals, method),
      netIncome: roundMoney(projNetIncome, decimals, method),
      operatingCashFlow: roundMoney(projOcf, decimals, method),
      breakEvenRevenue: projBreakEven,
      budgetUtilizationPct: projUtil,
    },
    deltas: {
      revenueDelta: roundMoney(projRev.minus(baseRev), decimals, method),
      ebitdaDelta: roundMoney(projEbitda.minus(baseEbitda), decimals, method),
      netIncomeDelta: roundMoney(projNetIncome.minus(baseNetIncome), decimals, method),
      cashFlowDelta: roundMoney(projOcf.minus(baseOcf), decimals, method),
    },
    methodologyNote:
      'Simulasi sensitivitas matematis deterministik (decimal.js); tidak mengubah data anggaran/aktual dan tidak mengklaim hubungan kausal historis.',
  };
}
