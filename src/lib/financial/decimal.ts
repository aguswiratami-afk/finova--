import Decimal from 'decimal.js';
import type {LocaleCode, RoundingMethod} from '@/src/types/domain';

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

function toDecimalRounding(method: RoundingMethod): Decimal.Rounding {
  return method === 'HALF_EVEN' ? Decimal.ROUND_HALF_EVEN : Decimal.ROUND_HALF_UP;
}

export type NumericInput = string | number | Decimal | null | undefined;

export function toDecimal(value: NumericInput): Decimal {
  if (value === null || value === undefined || value === '') {
    return new Decimal(0);
  }
  return new Decimal(value);
}

export function toOptionalDecimal(value: NumericInput): Decimal | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  return new Decimal(value);
}

export function roundMoney(
  value: NumericInput,
  decimals = 4,
  method: RoundingMethod = 'HALF_UP',
): string {
  return toDecimal(value).toDecimalPlaces(decimals, toDecimalRounding(method)).toFixed(decimals);
}

export function sumMoney(
  values: NumericInput[],
  decimals = 4,
  method: RoundingMethod = 'HALF_UP',
): string {
  const total = values.reduce<Decimal>((acc, current) => acc.plus(toDecimal(current)), new Decimal(0));
  return total.toDecimalPlaces(decimals, toDecimalRounding(method)).toFixed(decimals);
}

export function subtractMoney(
  left: NumericInput,
  right: NumericInput,
  decimals = 4,
  method: RoundingMethod = 'HALF_UP',
): string {
  return toDecimal(left)
    .minus(toDecimal(right))
    .toDecimalPlaces(decimals, toDecimalRounding(method))
    .toFixed(decimals);
}

export function safeDivide(
  numerator: NumericInput,
  denominator: NumericInput,
  decimals = 4,
  method: RoundingMethod = 'HALF_UP',
): string | null {
  const denom = toDecimal(denominator);
  if (denom.isZero()) {
    return null;
  }
  return toDecimal(numerator)
    .div(denom)
    .toDecimalPlaces(decimals, toDecimalRounding(method))
    .toFixed(decimals);
}

/**
 * Available Budget = Approved Budget - Actual - Open Commitment
 * Aligned with Tahap 2 FML specification and 0006_commitments.sql.
 */
export function computeAvailableBudget(
  approvedBudget: NumericInput,
  actualAmount: NumericInput,
  openCommitmentAmount: NumericInput,
  decimals = 4,
  method: RoundingMethod = 'HALF_UP',
): string {
  return toDecimal(approvedBudget)
    .minus(toDecimal(actualAmount))
    .minus(toDecimal(openCommitmentAmount))
    .toDecimalPlaces(decimals, toDecimalRounding(method))
    .toFixed(decimals);
}

/**
 * Budget Utilization % = ((Actual + Open Commitment) / Approved Budget) * 100
 * Returns null when Approved Budget is zero to handle zero-denominator safely.
 */
export function computeUtilizationPct(
  approvedBudget: NumericInput,
  actualAmount: NumericInput,
  openCommitmentAmount: NumericInput,
  decimals = 2,
  method: RoundingMethod = 'HALF_UP',
): string | null {
  const budget = toDecimal(approvedBudget);
  if (budget.isZero()) {
    return null;
  }
  const consumed = toDecimal(actualAmount).plus(toDecimal(openCommitmentAmount));
  return consumed
    .div(budget)
    .times(100)
    .toDecimalPlaces(decimals, toDecimalRounding(method))
    .toFixed(decimals);
}

export interface VarianceResult {
  varianceAmount: string;
  variancePct: string | null;
  isFavorable: boolean | null;
}

/**
 * Computes financial variance with explicit line nature:
 * - REVENUE / INCOME: positive (Actual - Budget) is favorable
 * - EXPENSE / COST / CAPEX: negative (Actual - Budget <= 0, i.e., under budget) is favorable
 */
export function computeVariance(
  budgetAmount: NumericInput,
  actualAmount: NumericInput,
  nature: 'REVENUE' | 'EXPENSE',
  decimals = 4,
  method: RoundingMethod = 'HALF_UP',
): VarianceResult {
  const budget = toDecimal(budgetAmount);
  const actual = toDecimal(actualAmount);
  const diff = actual.minus(budget);
  const varianceAmount = diff.toDecimalPlaces(decimals, toDecimalRounding(method)).toFixed(decimals);

  let variancePct: string | null = null;
  if (!budget.isZero()) {
    variancePct = diff
      .div(budget.abs())
      .times(100)
      .toDecimalPlaces(2, toDecimalRounding(method))
      .toFixed(2);
  }

  let isFavorable: boolean | null = null;
  if (!diff.isZero()) {
    isFavorable = nature === 'REVENUE' ? diff.greaterThan(0) : diff.lessThan(0);
  }

  return {
    varianceAmount,
    variancePct,
    isFavorable,
  };
}

export function formatCurrency(
  amount: NumericInput,
  currencyCode = 'IDR',
  locale: LocaleCode = 'id',
  decimals = 0,
): string {
  const parsed = toOptionalDecimal(amount);
  if (parsed === null) {
    return '—';
  }
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-US';
  return new Intl.NumberFormat(intlLocale, {
    style: 'currency',
    currency: currencyCode,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(parsed.toNumber());
}

export function formatNumber(
  value: NumericInput,
  locale: LocaleCode = 'id',
  decimals = 2,
): string {
  const parsed = toOptionalDecimal(value);
  if (parsed === null) {
    return '—';
  }
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-US';
  return new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(parsed.toNumber());
}

export function formatPercent(
  value: NumericInput,
  locale: LocaleCode = 'id',
  decimals = 2,
): string {
  const parsed = toOptionalDecimal(value);
  if (parsed === null) {
    return '—';
  }
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-US';
  return `${new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(parsed.toNumber())}%`;
}
