import {describe, expect, it} from 'vitest';
import {
  computeBreakEvenPoint,
  computeQuickRatio,
  computeRoi,
  FORMULA_ENGINE_VERSION,
} from '@/src/lib/analytics/financial-formulas';

describe('FINOVA Financial Formula Runtime (Quick Ratio, Break-Even Point, ROI)', () => {
  describe('Quick Ratio (FIN-LIQ-QUICK-RATIO)', () => {
    it('computes Quick Ratio accurately without automatically including inventory', () => {
      const res = computeQuickRatio({
        cash: '500000000',
        cashEquivalents: '100000000',
        marketableSecurities: '50000000',
        netReceivables: '350000000',
        inventory: '900000000', // Must NOT be included by default
        currentLiabilities: '500000000',
        previousPeriodRatio: '1.85',
        period: '2026-06',
      });

      expect(res.formulaId).toBe('FIN-LIQ-QUICK-RATIO');
      expect(res.formulaVersion).toBe(FORMULA_ENGINE_VERSION);
      expect(res.status).toBe('COMPUTED');
      expect(res.includedInventory).toBe(false);
      expect(res.quickAssets).toBe('1000000000.00');
      expect(res.ratio).toBe('2.00');
      expect(res.periodDelta).toBe('0.15');
    });

    it('handles zero current liabilities safely without Infinity or NaN', () => {
      const res = computeQuickRatio({
        cash: '250000000',
        netReceivables: '100000000',
        currentLiabilities: '0',
        period: '2026-06',
      });

      expect(res.status).toBe('UNDEFINED_ZERO_DENOMINATOR');
      expect(res.ratio).toBeNull();
      expect(res.caveat).toContain('zero');
    });

    it('rejects negative inputs and handles missing receivables/cash with explicit warnings', () => {
      const neg = computeQuickRatio({
        cash: '-1000',
        netReceivables: '5000',
        currentLiabilities: '2000',
        period: '2026-06',
      });
      expect(neg.status).toBe('INVALID_NEGATIVE_INPUT');
      expect(neg.ratio).toBeNull();

      const missing = computeQuickRatio({
        cash: null,
        netReceivables: undefined,
        currentLiabilities: '100000',
        period: '2026-06',
      });
      expect(missing.status).toBe('COMPUTED');
      expect(missing.ratio).toBe('0.00');
      expect(missing.warnings.length).toBeGreaterThanOrEqual(2);
    });

    it('supports policy-based FX translation with recorded rate and inventory override', () => {
      const res = computeQuickRatio({
        cash: '10000',
        netReceivables: '5000',
        inventory: '5000',
        currentLiabilities: '10000',
        period: '2026-06',
        policy: {
          includeInventory: true,
          sourceCurrency: 'USD',
          baseCurrency: 'IDR',
          fxRateToBase: '16000',
          fxRateDate: '2026-06-30',
        },
      });

      expect(res.status).toBe('COMPUTED');
      expect(res.fxApplied).toBe(true);
      expect(res.currency).toBe('IDR');
      expect(res.includedInventory).toBe(true);
      expect(res.quickAssets).toBe('320000000.00');
      expect(res.ratio).toBe('2.00');
    });
  });

  describe('Break-Even Point (FIN-PRF-BREAK-EVEN)', () => {
    it('computes single-unit and revenue-ratio break-even accurately', () => {
      const single = computeBreakEvenPoint({
        mode: 'SINGLE_UNIT',
        fixedCosts: '600000000',
        sellingPricePerUnit: '150000',
        variableCostPerUnit: '90000',
        period: '2026-06',
        currency: 'IDR',
      });
      expect(single.status).toBe('COMPUTED');
      expect(single.unitContributionMargin).toBe('60000.00');
      expect(single.contributionMarginRatioPct).toBe('40.00');
      expect(single.breakEvenUnits).toBe('10000.00');
      expect(single.breakEvenRevenue).toBe('1500000000.00');

      const rev = computeBreakEvenPoint({
        mode: 'REVENUE_RATIO',
        fixedCosts: '400000000',
        contributionMarginRatio: '40',
        isCmRatioPercent: true,
        period: '2026-06',
      });
      expect(rev.status).toBe('COMPUTED');
      expect(rev.breakEvenRevenue).toBe('1000000000.00');
    });

    it('blocks non-positive contribution margin without fabricating break-even numbers', () => {
      const invalid = computeBreakEvenPoint({
        mode: 'SINGLE_UNIT',
        fixedCosts: '500000000',
        sellingPricePerUnit: '80000',
        variableCostPerUnit: '95000',
        period: '2026-06',
      });

      expect(invalid.status).toBe('NOT_ACHIEVABLE_NON_POSITIVE_CM');
      expect(invalid.assumptionsSatisfied).toBe(false);
      expect(invalid.breakEvenUnits).toBeNull();
      expect(invalid.breakEvenRevenue).toBeNull();
    });

    it('computes weighted-average multi-product break-even and validates 100% mix sum', () => {
      const multi = computeBreakEvenPoint({
        mode: 'MULTI_PRODUCT',
        fixedCosts: '300000000',
        period: '2026-06',
        products: [
          {name: 'SKU-A', sellingPricePerUnit: '100000', variableCostPerUnit: '60000', salesMixPct: '50'},
          {name: 'SKU-B', sellingPricePerUnit: '200000', variableCostPerUnit: '120000', salesMixPct: '50'},
        ],
      });
      expect(multi.status).toBe('COMPUTED');
      expect(multi.unitContributionMargin).toBe('60000.00');
      expect(multi.breakEvenUnits).toBe('5000.00');
      expect(multi.breakEvenRevenue).toBe('750000000.00');

      const badMix = computeBreakEvenPoint({
        mode: 'MULTI_PRODUCT',
        fixedCosts: '300000000',
        period: '2026-06',
        products: [
          {name: 'SKU-A', sellingPricePerUnit: '100000', variableCostPerUnit: '60000', salesMixPct: '60'},
        ],
      });
      expect(badMix.status).toBe('INVALID_INPUT');
      expect(badMix.assumptionsSatisfied).toBe(false);
    });
  });

  describe('Return on Investment (FIN-CAP-ROI)', () => {
    it('computes Simple, Annualized, Project, and Operational ROI distinct from IRR/NPV', () => {
      const simple = computeRoi({
        roiType: 'SIMPLE',
        totalFinancialBenefit: '1500000000',
        investmentCost: '1000000000',
        period: '2026-Q2',
      });
      expect(simple.status).toBe('COMPUTED');
      expect(simple.netBenefit).toBe('500000000.00');
      expect(simple.simpleRoiPct).toBe('50.00');
      expect(simple.methodologyNote).toContain('never conflated with IRR or NPV');

      const annualized = computeRoi({
        roiType: 'ANNUALIZED',
        totalFinancialBenefit: '1440000000',
        investmentCost: '1000000000',
        durationMonths: 24,
        period: '2026-2027',
      });
      expect(annualized.status).toBe('COMPUTED');
      expect(annualized.simpleRoiPct).toBe('44.00');
      expect(annualized.annualizedRoiPct).toBe('20.00');
    });

    it('rejects zero/negative investment cost and missing duration for Annualized ROI', () => {
      const zeroCost = computeRoi({
        roiType: 'PROJECT',
        totalFinancialBenefit: '500000',
        investmentCost: '0',
        period: '2026-06',
      });
      expect(zeroCost.status).toBe('INVALID_ZERO_OR_NEGATIVE_INVESTMENT');
      expect(zeroCost.simpleRoiPct).toBeNull();

      const badDuration = computeRoi({
        roiType: 'ANNUALIZED',
        totalFinancialBenefit: '1200000',
        investmentCost: '1000000',
        durationMonths: 0,
        period: '2026-06',
      });
      expect(badDuration.status).toBe('INVALID_DURATION_FOR_ANNUALIZED');
      expect(badDuration.annualizedRoiPct).toBeNull();
    });
  });
});
