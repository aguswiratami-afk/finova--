import Decimal from 'decimal.js';
import {roundMoney, safeDivide, toDecimal, toOptionalDecimal} from '@/src/lib/financial/decimal';
import type {RoundingMethod} from '@/src/types/domain';

export const FORMULA_ENGINE_VERSION = '2.0.0';

export interface QuickRatioPolicy {
  includeInventory?: boolean; // Defaults to false per financial policy
  fxRateToBase?: string | number | null;
  fxRateDate?: string | null;
  sourceCurrency?: string;
  baseCurrency?: string;
}

export interface QuickRatioInput {
  cash: string | number | null | undefined;
  cashEquivalents?: string | number | null | undefined;
  marketableSecurities?: string | number | null | undefined;
  netReceivables: string | number | null | undefined;
  inventory?: string | number | null | undefined;
  currentLiabilities: string | number | null | undefined;
  period: string;
  previousPeriodRatio?: string | number | null | undefined;
  policy?: QuickRatioPolicy;
}

export interface QuickRatioResult {
  formulaId: 'FIN-LIQ-QUICK-RATIO';
  formulaVersion: string;
  period: string;
  currency: string;
  unit: 'RATIO';
  status: 'COMPUTED' | 'UNDEFINED_ZERO_DENOMINATOR' | 'INVALID_NEGATIVE_INPUT' | 'INSUFFICIENT_INPUT';
  quickAssets: string | null;
  currentLiabilities: string | null;
  ratio: string | null;
  previousPeriodRatio: string | null;
  periodDelta: string | null;
  includedInventory: boolean;
  fxApplied: boolean;
  fxRate: string | null;
  fxRateDate: string | null;
  warnings: string[];
  caveat: string | null;
}

/**
 * Quick Ratio = (Cash + Cash Equivalents + Marketable Securities + Net Receivables) / Current Liabilities
 * Inventory is NEVER automatically included unless explicitly enabled in company policy.
 */
export function computeQuickRatio(
  input: QuickRatioInput,
  method: RoundingMethod = 'HALF_UP',
): QuickRatioResult {
  const policy = input.policy || {};
  const includeInventory = policy.includeInventory === true;
  const baseCurrency = policy.baseCurrency || policy.sourceCurrency || 'IDR';
  const fxRateDec = toOptionalDecimal(policy.fxRateToBase);
  const fxApplied = Boolean(
    fxRateDec && policy.sourceCurrency && policy.baseCurrency && policy.sourceCurrency !== policy.baseCurrency,
  );
  const effectiveRate = fxApplied && fxRateDec ? fxRateDec : new Decimal(1);

  if (fxApplied && (!fxRateDec || fxRateDec.lessThanOrEqualTo(0))) {
    return {
      formulaId: 'FIN-LIQ-QUICK-RATIO',
      formulaVersion: FORMULA_ENGINE_VERSION,
      period: input.period,
      currency: baseCurrency,
      unit: 'RATIO',
      status: 'INSUFFICIENT_INPUT',
      quickAssets: null,
      currentLiabilities: null,
      ratio: null,
      previousPeriodRatio: null,
      periodDelta: null,
      includedInventory: includeInventory,
      fxApplied: false,
      fxRate: null,
      fxRateDate: policy.fxRateDate || null,
      warnings: ['Invalid or missing FX conversion rate for multi-currency quick ratio.'],
      caveat: 'FX rate must be positive when converting source currency to base currency.',
    };
  }

  const cashOpt = toOptionalDecimal(input.cash);
  const eqOpt = toOptionalDecimal(input.cashEquivalents);
  const secOpt = toOptionalDecimal(input.marketableSecurities);
  const recOpt = toOptionalDecimal(input.netReceivables);
  const invOpt = toOptionalDecimal(input.inventory);
  const liabOpt = toOptionalDecimal(input.currentLiabilities);

  const warnings: string[] = [];
  if (cashOpt === null) warnings.push('Cash input is missing (treated as 0).');
  if (recOpt === null) warnings.push('Net receivables input is missing (treated as 0).');
  if (liabOpt === null) {
    return {
      formulaId: 'FIN-LIQ-QUICK-RATIO',
      formulaVersion: FORMULA_ENGINE_VERSION,
      period: input.period,
      currency: baseCurrency,
      unit: 'RATIO',
      status: 'INSUFFICIENT_INPUT',
      quickAssets: null,
      currentLiabilities: null,
      ratio: null,
      previousPeriodRatio: null,
      periodDelta: null,
      includedInventory: includeInventory,
      fxApplied,
      fxRate: fxApplied ? effectiveRate.toFixed(6) : null,
      fxRateDate: policy.fxRateDate || null,
      warnings: [...warnings, 'Current liabilities is required to compute Quick Ratio.'],
      caveat: 'Current liabilities missing.',
    };
  }

  const cash = cashOpt ?? new Decimal(0);
  const eq = eqOpt ?? new Decimal(0);
  const sec = secOpt ?? new Decimal(0);
  const rec = recOpt ?? new Decimal(0);
  const inv = invOpt ?? new Decimal(0);

  if (
    cash.isNegative() ||
    eq.isNegative() ||
    sec.isNegative() ||
    rec.isNegative() ||
    liabOpt.isNegative()
  ) {
    return {
      formulaId: 'FIN-LIQ-QUICK-RATIO',
      formulaVersion: FORMULA_ENGINE_VERSION,
      period: input.period,
      currency: baseCurrency,
      unit: 'RATIO',
      status: 'INVALID_NEGATIVE_INPUT',
      quickAssets: null,
      currentLiabilities: roundMoney(liabOpt.times(effectiveRate), 2, method),
      ratio: null,
      previousPeriodRatio: null,
      periodDelta: null,
      includedInventory: includeInventory,
      fxApplied,
      fxRate: fxApplied ? effectiveRate.toFixed(6) : null,
      fxRateDate: policy.fxRateDate || null,
      warnings: ['Negative balance sheet inputs are invalid for standard Quick Ratio calculation.'],
      caveat: 'One or more Quick Ratio inputs are negative; verify ledger classification before computing.',
    };
  }

  let quickAssets = cash.plus(eq).plus(sec).plus(rec);
  if (includeInventory) {
    quickAssets = quickAssets.plus(inv);
    warnings.push('Company policy override active: inventory included in Quick Assets.');
  }

  const convertedAssets = quickAssets.times(effectiveRate);
  const convertedLiab = liabOpt.times(effectiveRate);

  if (convertedLiab.isZero()) {
    return {
      formulaId: 'FIN-LIQ-QUICK-RATIO',
      formulaVersion: FORMULA_ENGINE_VERSION,
      period: input.period,
      currency: baseCurrency,
      unit: 'RATIO',
      status: 'UNDEFINED_ZERO_DENOMINATOR',
      quickAssets: roundMoney(convertedAssets, 2, method),
      currentLiabilities: '0.00',
      ratio: null,
      previousPeriodRatio: null,
      periodDelta: null,
      includedInventory: includeInventory,
      fxApplied,
      fxRate: fxApplied ? effectiveRate.toFixed(6) : null,
      fxRateDate: policy.fxRateDate || null,
      warnings,
      caveat: 'Current liabilities is zero; Quick Ratio is undefined (zero denominator).',
    };
  }

  const ratio = safeDivide(convertedAssets, convertedLiab, 2, method);
  const prevDec = toOptionalDecimal(input.previousPeriodRatio);
  const prevStr = prevDec !== null ? roundMoney(prevDec, 2, method) : null;
  const deltaStr =
    ratio !== null && prevDec !== null
      ? roundMoney(toDecimal(ratio).minus(prevDec), 2, method)
      : null;

  return {
    formulaId: 'FIN-LIQ-QUICK-RATIO',
    formulaVersion: FORMULA_ENGINE_VERSION,
    period: input.period,
    currency: baseCurrency,
    unit: 'RATIO',
    status: 'COMPUTED',
    quickAssets: roundMoney(convertedAssets, 2, method),
    currentLiabilities: roundMoney(convertedLiab, 2, method),
    ratio,
    previousPeriodRatio: prevStr,
    periodDelta: deltaStr,
    includedInventory: includeInventory,
    fxApplied,
    fxRate: fxApplied ? effectiveRate.toFixed(6) : null,
    fxRateDate: policy.fxRateDate || null,
    warnings,
    caveat: warnings.length > 0 ? warnings.join(' ') : null,
  };
}

export interface ProductMixItem {
  name: string;
  sellingPricePerUnit: string | number;
  variableCostPerUnit: string | number;
  salesMixPct: string | number; // 0..100, total must sum to 100
}

export interface BreakEvenInput {
  mode: 'SINGLE_UNIT' | 'REVENUE_RATIO' | 'MULTI_PRODUCT';
  fixedCosts: string | number;
  sellingPricePerUnit?: string | number | null;
  variableCostPerUnit?: string | number | null;
  contributionMarginRatio?: string | number | null; // Decimal ratio 0..1 or percentage if isCmRatioPercent=true
  isCmRatioPercent?: boolean;
  products?: ProductMixItem[];
  period: string;
  currency?: string;
}

export interface BreakEvenResult {
  formulaId: 'FIN-PRF-BREAK-EVEN';
  formulaVersion: string;
  mode: BreakEvenInput['mode'];
  period: string;
  currency: string;
  status: 'COMPUTED' | 'NOT_ACHIEVABLE_NON_POSITIVE_CM' | 'INVALID_INPUT';
  fixedCosts: string;
  unitContributionMargin: string | null;
  contributionMarginRatioPct: string | null;
  breakEvenUnits: string | null;
  breakEvenRevenue: string | null;
  assumptionsSatisfied: boolean;
  caveat: string | null;
}

/**
 * Break-Even Point:
 * - Single-product units = Fixed Costs / (Selling Price per Unit - Variable Cost per Unit)
 * - Revenue = Fixed Costs / Contribution Margin Ratio
 * - Multi-product = Fixed Costs / Weighted Average Contribution Margin
 */
export function computeBreakEvenPoint(
  input: BreakEvenInput,
  decimals = 2,
  method: RoundingMethod = 'HALF_UP',
): BreakEvenResult {
  const currency = input.currency || 'IDR';
  const fixedCosts = toOptionalDecimal(input.fixedCosts);

  if (!fixedCosts || fixedCosts.isNegative()) {
    return {
      formulaId: 'FIN-PRF-BREAK-EVEN',
      formulaVersion: FORMULA_ENGINE_VERSION,
      mode: input.mode,
      period: input.period,
      currency,
      status: 'INVALID_INPUT',
      fixedCosts: fixedCosts ? roundMoney(fixedCosts, decimals, method) : '0.00',
      unitContributionMargin: null,
      contributionMarginRatioPct: null,
      breakEvenUnits: null,
      breakEvenRevenue: null,
      assumptionsSatisfied: false,
      caveat: 'Fixed costs must be a non-negative number.',
    };
  }

  if (input.mode === 'SINGLE_UNIT') {
    const price = toOptionalDecimal(input.sellingPricePerUnit);
    const varCost = toOptionalDecimal(input.variableCostPerUnit);
    if (!price || !varCost || price.isNegative() || varCost.isNegative()) {
      return {
        formulaId: 'FIN-PRF-BREAK-EVEN',
        formulaVersion: FORMULA_ENGINE_VERSION,
        mode: input.mode,
        period: input.period,
        currency,
        status: 'INVALID_INPUT',
        fixedCosts: roundMoney(fixedCosts, decimals, method),
        unitContributionMargin: null,
        contributionMarginRatioPct: null,
        breakEvenUnits: null,
        breakEvenRevenue: null,
        assumptionsSatisfied: false,
        caveat: 'Selling price and variable cost per unit must be non-negative.',
      };
    }

    const unitCm = price.minus(varCost);
    if (unitCm.lessThanOrEqualTo(0) || price.isZero()) {
      return {
        formulaId: 'FIN-PRF-BREAK-EVEN',
        formulaVersion: FORMULA_ENGINE_VERSION,
        mode: input.mode,
        period: input.period,
        currency,
        status: 'NOT_ACHIEVABLE_NON_POSITIVE_CM',
        fixedCosts: roundMoney(fixedCosts, decimals, method),
        unitContributionMargin: roundMoney(unitCm, decimals, method),
        contributionMarginRatioPct: price.isZero()
          ? null
          : roundMoney(unitCm.div(price).times(100), 2, method),
        breakEvenUnits: null,
        breakEvenRevenue: null,
        assumptionsSatisfied: false,
        caveat:
          'Break-even is not achievable: selling price per unit must exceed variable cost per unit (positive contribution margin).',
      };
    }

    const cmRatio = unitCm.div(price);
    const beUnits = fixedCosts.div(unitCm);
    const beRevenue = fixedCosts.div(cmRatio);

    return {
      formulaId: 'FIN-PRF-BREAK-EVEN',
      formulaVersion: FORMULA_ENGINE_VERSION,
      mode: input.mode,
      period: input.period,
      currency,
      status: 'COMPUTED',
      fixedCosts: roundMoney(fixedCosts, decimals, method),
      unitContributionMargin: roundMoney(unitCm, decimals, method),
      contributionMarginRatioPct: roundMoney(cmRatio.times(100), 2, method),
      breakEvenUnits: roundMoney(beUnits, 2, method),
      breakEvenRevenue: roundMoney(beRevenue, decimals, method),
      assumptionsSatisfied: true,
      caveat: null,
    };
  }

  if (input.mode === 'REVENUE_RATIO') {
    const rawRatio = toOptionalDecimal(input.contributionMarginRatio);
    if (!rawRatio) {
      return {
        formulaId: 'FIN-PRF-BREAK-EVEN',
        formulaVersion: FORMULA_ENGINE_VERSION,
        mode: input.mode,
        period: input.period,
        currency,
        status: 'INVALID_INPUT',
        fixedCosts: roundMoney(fixedCosts, decimals, method),
        unitContributionMargin: null,
        contributionMarginRatioPct: null,
        breakEvenUnits: null,
        breakEvenRevenue: null,
        assumptionsSatisfied: false,
        caveat: 'Contribution margin ratio is required.',
      };
    }

    const cmRatio = input.isCmRatioPercent ? rawRatio.div(100) : rawRatio;
    if (cmRatio.lessThanOrEqualTo(0) || cmRatio.greaterThan(1)) {
      return {
        formulaId: 'FIN-PRF-BREAK-EVEN',
        formulaVersion: FORMULA_ENGINE_VERSION,
        mode: input.mode,
        period: input.period,
        currency,
        status: 'NOT_ACHIEVABLE_NON_POSITIVE_CM',
        fixedCosts: roundMoney(fixedCosts, decimals, method),
        unitContributionMargin: null,
        contributionMarginRatioPct: roundMoney(cmRatio.times(100), 2, method),
        breakEvenUnits: null,
        breakEvenRevenue: null,
        assumptionsSatisfied: false,
        caveat:
          'Contribution margin ratio must be > 0% and <= 100% for break-even revenue to be achievable.',
      };
    }

    return {
      formulaId: 'FIN-PRF-BREAK-EVEN',
      formulaVersion: FORMULA_ENGINE_VERSION,
      mode: input.mode,
      period: input.period,
      currency,
      status: 'COMPUTED',
      fixedCosts: roundMoney(fixedCosts, decimals, method),
      unitContributionMargin: null,
      contributionMarginRatioPct: roundMoney(cmRatio.times(100), 2, method),
      breakEvenUnits: null,
      breakEvenRevenue: roundMoney(fixedCosts.div(cmRatio), decimals, method),
      assumptionsSatisfied: true,
      caveat: null,
    };
  }

  // MULTI_PRODUCT weighted average contribution margin
  const products = input.products || [];
  if (products.length === 0) {
    return {
      formulaId: 'FIN-PRF-BREAK-EVEN',
      formulaVersion: FORMULA_ENGINE_VERSION,
      mode: input.mode,
      period: input.period,
      currency,
      status: 'INVALID_INPUT',
      fixedCosts: roundMoney(fixedCosts, decimals, method),
      unitContributionMargin: null,
      contributionMarginRatioPct: null,
      breakEvenUnits: null,
      breakEvenRevenue: null,
      assumptionsSatisfied: false,
      caveat: 'Multi-product break-even requires at least one product mix item.',
    };
  }

  let totalMix = new Decimal(0);
  let weightedUnitCm = new Decimal(0);
  let weightedPrice = new Decimal(0);

  for (const item of products) {
    const mix = toDecimal(item.salesMixPct);
    const p = toDecimal(item.sellingPricePerUnit);
    const v = toDecimal(item.variableCostPerUnit);
    if (mix.isNegative() || p.isNegative() || v.isNegative()) {
      return {
        formulaId: 'FIN-PRF-BREAK-EVEN',
        formulaVersion: FORMULA_ENGINE_VERSION,
        mode: input.mode,
        period: input.period,
        currency,
        status: 'INVALID_INPUT',
        fixedCosts: roundMoney(fixedCosts, decimals, method),
        unitContributionMargin: null,
        contributionMarginRatioPct: null,
        breakEvenUnits: null,
        breakEvenRevenue: null,
        assumptionsSatisfied: false,
        caveat: 'Product prices, variable costs, and sales mix percentages must be non-negative.',
      };
    }
    const weight = mix.div(100);
    totalMix = totalMix.plus(mix);
    weightedUnitCm = weightedUnitCm.plus(p.minus(v).times(weight));
    weightedPrice = weightedPrice.plus(p.times(weight));
  }

  if (totalMix.minus(100).abs().greaterThan(0.01)) {
    return {
      formulaId: 'FIN-PRF-BREAK-EVEN',
      formulaVersion: FORMULA_ENGINE_VERSION,
      mode: input.mode,
      period: input.period,
      currency,
      status: 'INVALID_INPUT',
      fixedCosts: roundMoney(fixedCosts, decimals, method),
      unitContributionMargin: null,
      contributionMarginRatioPct: null,
      breakEvenUnits: null,
      breakEvenRevenue: null,
      assumptionsSatisfied: false,
      caveat: `Sales mix percentages must sum to 100% (currently ${totalMix.toFixed(2)}%).`,
    };
  }

  if (weightedUnitCm.lessThanOrEqualTo(0) || weightedPrice.lessThanOrEqualTo(0)) {
    return {
      formulaId: 'FIN-PRF-BREAK-EVEN',
      formulaVersion: FORMULA_ENGINE_VERSION,
      mode: input.mode,
      period: input.period,
      currency,
      status: 'NOT_ACHIEVABLE_NON_POSITIVE_CM',
      fixedCosts: roundMoney(fixedCosts, decimals, method),
      unitContributionMargin: roundMoney(weightedUnitCm, decimals, method),
      contributionMarginRatioPct: weightedPrice.isZero()
        ? null
        : roundMoney(weightedUnitCm.div(weightedPrice).times(100), 2, method),
      breakEvenUnits: null,
      breakEvenRevenue: null,
      assumptionsSatisfied: false,
      caveat: 'Weighted average contribution margin is non-positive; multi-product break-even cannot be reached.',
    };
  }

  const weightedCmRatio = weightedUnitCm.div(weightedPrice);
  return {
    formulaId: 'FIN-PRF-BREAK-EVEN',
    formulaVersion: FORMULA_ENGINE_VERSION,
    mode: input.mode,
    period: input.period,
    currency,
    status: 'COMPUTED',
    fixedCosts: roundMoney(fixedCosts, decimals, method),
    unitContributionMargin: roundMoney(weightedUnitCm, decimals, method),
    contributionMarginRatioPct: roundMoney(weightedCmRatio.times(100), 2, method),
    breakEvenUnits: roundMoney(fixedCosts.div(weightedUnitCm), 2, method),
    breakEvenRevenue: roundMoney(fixedCosts.div(weightedCmRatio), decimals, method),
    assumptionsSatisfied: true,
    caveat: 'Assumes constant sales mix across the evaluated fiscal period.',
  };
}

export type RoiType = 'SIMPLE' | 'ANNUALIZED' | 'PROJECT' | 'OPERATIONAL';

export interface RoiInput {
  roiType: RoiType;
  totalFinancialBenefit: string | number;
  investmentCost: string | number;
  durationMonths?: number; // Required when roiType === 'ANNUALIZED'
  period: string;
  currency?: string;
  benefitDefinition?: string;
}

export interface RoiResult {
  formulaId: 'FIN-CAP-ROI';
  formulaVersion: string;
  roiType: RoiType;
  period: string;
  currency: string;
  unit: 'PCT';
  status: 'COMPUTED' | 'INVALID_ZERO_OR_NEGATIVE_INVESTMENT' | 'INVALID_DURATION_FOR_ANNUALIZED';
  totalFinancialBenefit: string;
  investmentCost: string;
  netBenefit: string;
  simpleRoiPct: string | null;
  annualizedRoiPct: string | null;
  durationMonths: number | null;
  benefitDefinition: string;
  methodologyNote: string;
}

/**
 * ROI = (Net Benefit / Investment Cost) * 100%, where Net Benefit = Total Financial Benefit - Investment Cost.
 * Strictly distinct from time-discounted IRR and NPV.
 */
export function computeRoi(
  input: RoiInput,
  decimals = 2,
  method: RoundingMethod = 'HALF_UP',
): RoiResult {
  const currency = input.currency || 'IDR';
  const benefit = toDecimal(input.totalFinancialBenefit);
  const cost = toDecimal(input.investmentCost);
  const netBenefit = benefit.minus(cost);
  const benefitDef =
    input.benefitDefinition?.trim() ||
    (input.roiType === 'OPERATIONAL'
      ? 'Operating Cash Flow / EBITDA Benefit over period'
      : 'Total Cumulative Financial Return over investment lifecycle');

  if (cost.lessThanOrEqualTo(0)) {
    return {
      formulaId: 'FIN-CAP-ROI',
      formulaVersion: FORMULA_ENGINE_VERSION,
      roiType: input.roiType,
      period: input.period,
      currency,
      unit: 'PCT',
      status: 'INVALID_ZERO_OR_NEGATIVE_INVESTMENT',
      totalFinancialBenefit: roundMoney(benefit, decimals, method),
      investmentCost: roundMoney(cost, decimals, method),
      netBenefit: roundMoney(netBenefit, decimals, method),
      simpleRoiPct: null,
      annualizedRoiPct: null,
      durationMonths: input.durationMonths ?? null,
      benefitDefinition: benefitDef,
      methodologyNote:
        'Investment cost must be strictly positive; ROI is undefined for zero or negative investment cost (distinct from IRR/NPV).',
    };
  }

  const simpleRoiDecimal = netBenefit.div(cost);
  const simpleRoiPct = roundMoney(simpleRoiDecimal.times(100), 2, method);

  let annualizedRoiPct: string | null = null;
  if (input.roiType === 'ANNUALIZED') {
    const months = input.durationMonths ?? 0;
    if (months <= 0) {
      return {
        formulaId: 'FIN-CAP-ROI',
        formulaVersion: FORMULA_ENGINE_VERSION,
        roiType: input.roiType,
        period: input.period,
        currency,
        unit: 'PCT',
        status: 'INVALID_DURATION_FOR_ANNUALIZED',
        totalFinancialBenefit: roundMoney(benefit, decimals, method),
        investmentCost: roundMoney(cost, decimals, method),
        netBenefit: roundMoney(netBenefit, decimals, method),
        simpleRoiPct,
        annualizedRoiPct: null,
        durationMonths: months,
        benefitDefinition: benefitDef,
        methodologyNote: 'Annualized ROI requires a positive durationMonths (> 0).',
      };
    }

    const years = new Decimal(months).div(12);
    const totalReturnFactor = benefit.div(cost);
    if (totalReturnFactor.greaterThan(0)) {
      const annualized = totalReturnFactor.pow(new Decimal(1).div(years)).minus(1).times(100);
      annualizedRoiPct = roundMoney(annualized, 2, method);
    } else {
      // Total loss >= 100% cannot take fractional root cleanly; report -100% floor
      annualizedRoiPct = '-100.00';
    }
  }

  return {
    formulaId: 'FIN-CAP-ROI',
    formulaVersion: FORMULA_ENGINE_VERSION,
    roiType: input.roiType,
    period: input.period,
    currency,
    unit: 'PCT',
    status: 'COMPUTED',
    totalFinancialBenefit: roundMoney(benefit, decimals, method),
    investmentCost: roundMoney(cost, decimals, method),
    netBenefit: roundMoney(netBenefit, decimals, method),
    simpleRoiPct,
    annualizedRoiPct,
    durationMonths: input.durationMonths ?? null,
    benefitDefinition: benefitDef,
    methodologyNote:
      'ROI measures undiscounted accounting/financial return ((Total Benefit - Investment Cost) / Investment Cost * 100); never conflated with IRR or NPV.',
  };
}
