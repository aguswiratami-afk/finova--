import {toDecimal} from '@/src/lib/financial/decimal';
import type {
  AnalyticalFactRecord,
  ComputedKpiValue,
  DataQualityIssueItem,
  DepartmentPerformanceRow,
  FinancialRiskAlertItem,
  RootCauseItem,
} from '@/src/types/analytics';

export function detectDataQualityIssues(
  companyId: string,
  facts: AnalyticalFactRecord[],
): DataQualityIssueItem[] {
  const issues: DataQualityIssueItem[] = [];
  const seenRefs = new Set<string>();
  const now = new Date().toISOString();

  for (const f of facts) {
    if (f.external_ref) {
      const key = `${f.company_id}::${f.external_ref}`;
      if (seenRefs.has(key)) {
        issues.push({
          id: `DQ-DUP-${f.id}`,
          companyId,
          period: f.fiscal_period,
          category: 'DUPLICATE_TX',
          severity: 'HIGH',
          affectedMetric: f.account_name,
          sourceRef: f.external_ref,
          suggestedResolution: 'Tinjau dan rekonsiliasi referensi transaksi eksternal ganda.',
          status: 'OPEN',
          detectedAt: now,
        });
      }
      seenRefs.add(key);
    }

    if (f.fx_rate_missing) {
      issues.push({
        id: `DQ-FX-${f.id}`,
        companyId,
        period: f.fiscal_period,
        category: 'MISSING_FX_RATE',
        severity: 'CRITICAL',
        affectedMetric: f.account_name,
        sourceRef: f.external_ref || f.account_code,
        suggestedResolution: `Lengkapi kurs referensi ${f.currency_code} untuk periode ${f.fiscal_period}.`,
        status: 'OPEN',
        detectedAt: now,
      });
    }

    if (!f.reconciled) {
      issues.push({
        id: `DQ-REC-${f.id}`,
        companyId,
        period: f.fiscal_period,
        category: 'UNRECONCILED_ACTUAL',
        severity: 'MEDIUM',
        affectedMetric: f.account_name,
        sourceRef: f.external_ref || f.account_code,
        suggestedResolution: 'Lakukan rekonsiliasi batch transaksi aktual sebelum tutup periode.',
        status: 'OPEN',
        detectedAt: now,
      });
    }

    if (f.nature === 'EXPENSE' && toDecimal(f.budget_amount).isZero() && toDecimal(f.actual_amount).greaterThan(0)) {
      issues.push({
        id: `DQ-UNBDG-${f.id}`,
        companyId,
        period: f.fiscal_period,
        category: 'INCOMPLETE_BUDGET_COVERAGE',
        severity: 'LOW',
        affectedMetric: f.account_name,
        sourceRef: f.account_code,
        suggestedResolution: 'Akun memiliki realisasi aktual tanpa pagu anggaran pada periode ini.',
        status: 'OPEN',
        detectedAt: now,
      });
    }
  }

  return issues;
}

export function detectFinancialRisks(
  companyId: string,
  periodLabel: string,
  kpis: ComputedKpiValue[],
  departments: DepartmentPerformanceRow[],
  overbudgetWarningThresholdPct: string,
): FinancialRiskAlertItem[] {
  const alerts: FinancialRiskAlertItem[] = [];
  const now = new Date().toISOString();
  const warnPct = toDecimal(overbudgetWarningThresholdPct || '85');

  const ebitdaMargin = kpis.find((k) => k.kpiId === 'KPI-PRF-04');
  if (ebitdaMargin?.value !== null && ebitdaMargin?.value !== undefined) {
    const val = toDecimal(ebitdaMargin.value);
    if (val.lessThan(12)) {
      alerts.push({
        id: `RSK-EBITDA-${companyId}`,
        companyId,
        departmentId: null,
        riskCategory: 'MARGIN_DETERIORATION',
        severity: val.lessThan(5) ? 'CRITICAL' : 'HIGH',
        detectionRuleCode: 'RULE-EBITDA-MIN-12',
        affectedMetric: 'EBITDA Margin %',
        observedValue: `${val.toFixed(2)}%`,
        thresholdValue: '12.00%',
        baselineValue: '15.00%',
        period: periodLabel,
        recommendedAction: 'Audit struktur COGS dan beban OPEX non-esensial pada unit dengan varians terbesar.',
        status: 'OPEN',
        detectedAt: now,
      });
    }
  }

  const currentRatio = kpis.find((k) => k.kpiId === 'KPI-LIQ-02');
  if (currentRatio?.value !== null && currentRatio?.value !== undefined) {
    const val = toDecimal(currentRatio.value);
    if (val.lessThan(1.2)) {
      alerts.push({
        id: `RSK-LIQ-${companyId}`,
        companyId,
        departmentId: null,
        riskCategory: 'CASH_SHORTAGE',
        severity: val.lessThan(1.0) ? 'CRITICAL' : 'HIGH',
        detectionRuleCode: 'RULE-CURRENT-RATIO-1.2',
        affectedMetric: 'Current Ratio',
        observedValue: val.toFixed(2),
        thresholdValue: '1.20',
        baselineValue: '1.50',
        period: periodLabel,
        recommendedAction: 'Percepat penagihan piutang usaha (AR) dan jadwalkan ulang komitmen non-kritis.',
        status: 'OPEN',
        detectedAt: now,
      });
    }
  }

  for (const dept of departments) {
    if (dept.utilizationPct === null) continue;
    const util = toDecimal(dept.utilizationPct);
    if (util.greaterThanOrEqualTo(warnPct)) {
      alerts.push({
        id: `RSK-BDG-${dept.departmentId}`,
        companyId,
        departmentId: dept.departmentId,
        riskCategory: util.greaterThan(100) ? 'BUDGET_OVERRUN' : 'COST_OVERRUN',
        severity: util.greaterThan(100) ? 'CRITICAL' : 'MEDIUM',
        detectionRuleCode: 'RULE-DEPT-UTILIZATION',
        affectedMetric: `Utilisasi Anggaran — ${dept.departmentName}`,
        observedValue: `${util.toFixed(2)}%`,
        thresholdValue: `${warnPct.toFixed(2)}%`,
        baselineValue: '100.00%',
        period: periodLabel,
        recommendedAction:
          util.greaterThan(100)
            ? 'Tahan PO/komitmen baru dan ajukan revisi/transfer anggaran berotorisasi.'
            : 'Pantau sisa komitmen terbuka departemen sebelum akhir periode.',
        status: 'OPEN',
        detectedAt: now,
      });
    }
  }

  return alerts;
}

export function classifyRootCauses(
  facts: AnalyticalFactRecord[],
  qualityIssues: DataQualityIssueItem[],
): RootCauseItem[] {
  const causes: RootCauseItem[] = [];

  for (const f of facts) {
    if (f.nature !== 'EXPENSE') continue;
    const diff = toDecimal(f.actual_amount).minus(toDecimal(f.budget_amount));
    if (diff.lessThanOrEqualTo(0)) continue;

    let category: RootCauseItem['causeCategory'] = 'RATE_VARIANCE';
    let epistemicLabel: RootCauseItem['epistemicLabel'] = 'POTENTIAL_DRIVER';
    let evidence = `Realisasi ${f.account_name} melampaui anggaran sebesar ${diff.toFixed(0)} ${f.currency_code} pada ${f.fiscal_period}.`;

    const hasQualityLink = qualityIssues.some(
      (q) => q.period === f.fiscal_period && q.affectedMetric === f.account_name,
    );

    if (hasQualityLink) {
      category = 'DATA_QUALITY_ISSUE';
      epistemicLabel = 'REQUIRES_REVIEW';
      evidence = `${evidence} Terdapat isu kualitas data terbuka pada akun ini.`;
    } else if (f.canonical_line === 'COGS_MATERIAL') {
      category = 'CURRENCY_VARIANCE';
      epistemicLabel = 'POTENTIAL_DRIVER';
      evidence = `${evidence} Perlu verifikasi unit price bahan baku atau dampak selisih kurs impor.`;
    } else if (f.canonical_line === 'OPEX_PERSONNEL') {
      category = 'VOLUME_VARIANCE';
      epistemicLabel = 'SUSPECTED_CAUSE';
      evidence = `${evidence} Indikasi lembur atau penambahan headcount melebihi asumsi awal.`;
    }

    causes.push({
      id: `RC-${f.id}`,
      departmentName: f.department_name,
      accountName: f.account_name,
      causeCategory: category,
      epistemicLabel,
      varianceImpactAmount: diff.toFixed(0),
      evidenceSummary: evidence,
    });
  }

  return causes.slice(0, 8);
}
