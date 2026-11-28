import React from 'react';
import {ArrowLeft, Lock, ShieldCheck} from 'lucide-react';
import {NAVIGATION_ITEMS} from '@/src/config/navigation';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {hasPermission} from '@/src/lib/authorization/permissions';
import type {RouteKey} from '@/src/types/domain';

export function ModuleGatePage({
  routeKey,
  onNavigate,
}: {
  routeKey: RouteKey;
  onNavigate: (route: RouteKey) => void;
}) {
  const {activeCompany} = useAuth();
  const {t} = useI18n();

  const item = NAVIGATION_ITEMS.find((nav) => nav.key === routeKey);
  const authorized = hasPermission(activeCompany?.permissions, item?.requiredPermission || null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.nav[routeKey]}
          </h1>
          <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              {t.moduleGate.scheduledPhase} {item?.phase}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{activeCompany?.company_code}</span>
          </div>
        </div>

        <Button variant="outline" size="sm" onClick={() => onNavigate('dashboard')}>
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{t.moduleGate.returnDashboard}</span>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.moduleGate.roadmapHeading}
          </h2>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-slate-700 dark:text-slate-300">
          <p className="leading-relaxed">{t.moduleGate.description}</p>

          <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 md:grid-cols-2 dark:border-slate-800">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {t.moduleGate.permissionsHeading}
              </p>
              <div className="mt-2 flex items-center gap-2 text-xs">
                {authorized ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                )}
                <span className="font-mono">{item?.requiredPermission || 'authenticated'}</span>
                <span aria-hidden="true">·</span>
                <span>{authorized ? t.dashboard.granted : t.dashboard.denied}</span>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {t.moduleGate.tablesHeading}
              </p>
              <p className="mt-2 font-mono text-xs text-slate-700 dark:text-slate-300">
                {item?.tables.join(' · ')}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
