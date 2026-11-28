import React from 'react';
import {AlertTriangle, Database} from 'lucide-react';
import {useI18n} from '@/src/i18n/I18nContext';
import type {AnalyticsDataOrigin} from '@/src/types/analytics';

interface AnalyticsContextBannerProps {
  dataOrigin: AnalyticsDataOrigin;
}

export function AnalyticsContextBanner({dataOrigin}: AnalyticsContextBannerProps) {
  const {t} = useI18n();

  if (dataOrigin === 'SANDBOX_SAMPLE') {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50/70 p-3.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
        <div className="space-y-0.5">
          <p className="font-semibold">{t.analytics.sandboxBannerTitle}</p>
          <p className="text-amber-900/90 dark:text-amber-200/80">{t.analytics.sandboxBannerDesc}</p>
        </div>
      </div>
    );
  }

  if (dataOrigin === 'COMPANY_LEDGER_EMPTY') {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-slate-300 bg-slate-50 p-3.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-200">
        <Database className="mt-0.5 h-4 w-4 shrink-0 text-slate-600 dark:text-slate-400" />
        <div className="space-y-0.5">
          <p className="font-semibold">{t.analytics.emptyLedgerTitle}</p>
          <p className="text-slate-600 dark:text-slate-400">{t.analytics.emptyLedgerDesc}</p>
        </div>
      </div>
    );
  }

  return null;
}
