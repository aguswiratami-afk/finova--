import {describe, expect, it} from 'vitest';
import {
  computeAvailableBudget,
  computeUtilizationPct,
  computeVariance,
  formatCurrency,
  roundMoney,
  safeDivide,
  subtractMoney,
  sumMoney,
} from '@/src/lib/financial/decimal';

describe('FINOVA Financial Decimal Engine', () => {
  it('avoids IEEE-754 floating-point drift on sums and subtractions', () => {
    expect(sumMoney(['0.1', '0.2'], 4)).toBe('0.3000');
    expect(subtractMoney('1000000.05', '0.02', 4)).toBe('1000000.0300');
  });

  it('supports HALF_UP and HALF_EVEN rounding policies consistently', () => {
    expect(roundMoney('12.50', 0, 'HALF_UP')).toBe('13');
    expect(roundMoney('12.50', 0, 'HALF_EVEN')).toBe('12');
    expect(roundMoney('13.50', 0, 'HALF_EVEN')).toBe('14');
  });

  it('computes Available Budget = Approved - Actual - Open Commitment', () => {
    expect(computeAvailableBudget('1000000000', '600000000', '150000000', 0)).toBe('250000000');
    expect(computeAvailableBudget('500000', '450000', '100000', 0)).toBe('-50000');
  });

  it('handles zero denominator safely in utilization and division', () => {
    expect(computeUtilizationPct('0', '100', '50')).toBeNull();
    expect(computeUtilizationPct('1000', '600', '250')).toBe('85.00');
    expect(safeDivide('100', '0')).toBeNull();
  });

  it('computes expense vs revenue variance favorability accurately', () => {
    // Expense: spending less than budget is favorable
    const expenseUnder = computeVariance('1000', '800', 'EXPENSE', 2);
    expect(expenseUnder).toEqual({
      varianceAmount: '-200.00',
      variancePct: '-20.00',
      isFavorable: true,
    });

    // Expense: spending more than budget is unfavorable
    const expenseOver = computeVariance('1000', '1150', 'EXPENSE', 2);
    expect(expenseOver).toEqual({
      varianceAmount: '150.00',
      variancePct: '15.00',
      isFavorable: false,
    });

    // Revenue: exceeding budget is favorable
    const revOver = computeVariance('1000', '1200', 'REVENUE', 2);
    expect(revOver).toEqual({
      varianceAmount: '200.00',
      variancePct: '20.00',
      isFavorable: true,
    });

    // Zero budget baseline returns null percentage
    const zeroBudget = computeVariance('0', '500', 'EXPENSE', 2);
    expect(zeroBudget.variancePct).toBeNull();
  });

  it('formats currency with locale context', () => {
    const idr = formatCurrency('1500000', 'IDR', 'id', 0);
    expect(idr).toContain('1.500.000');
    const usd = formatCurrency('1500.50', 'USD', 'en', 2);
    expect(usd).toContain('1,500.50');
  });
});
