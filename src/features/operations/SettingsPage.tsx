import React, {useCallback, useEffect, useState} from 'react';
import {Save, Server, Settings2} from 'lucide-react';
import {ErrorState} from '@/src/components/feedback/StatePanels';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {Select} from '@/src/components/ui/Select';
import {PageSkeleton} from '@/src/components/ui/Skeleton';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest} from '@/src/lib/api-client';
import {hasPermission} from '@/src/lib/authorization/permissions';
import type {CompanySettingsPayload, PlatformSettingsPayload} from '@/src/types/operations';

interface SettingsResponse {
  company_settings: CompanySettingsPayload;
  platform_settings: PlatformSettingsPayload | null;
  is_platform_admin: boolean;
}

export function SettingsPage() {
  const {activeCompany, workspaceEpoch, refreshSession} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [form, setForm] = useState<CompanySettingsPayload | null>(null);
  const [platform, setPlatform] = useState<PlatformSettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canUpdate = hasPermission(activeCompany?.permissions, 'company.update');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiRequest<SettingsResponse>('/api/ops/settings');
      setForm(payload.company_settings);
      setPlatform(payload.platform_settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const updated = await apiRequest<CompanySettingsPayload>('/api/ops/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          company_name: form.company_name,
          reporting_currency: form.reporting_currency,
          default_locale: form.default_locale,
          fiscal_start_month: form.fiscal_start_month,
          overbudget_policy: form.overbudget_policy,
          overbudget_warning_threshold_pct: form.overbudget_warning_threshold_pct,
          variance_explanation_threshold_pct: form.variance_explanation_threshold_pct,
          allow_unbudgeted_commitment: form.allow_unbudgeted_commitment,
          require_sod_maker_checker: form.require_sod_maker_checker,
          require_mfa_for_approvers: form.require_mfa_for_approvers,
          rounding_method: form.rounding_method,
          display_currency_decimals: form.display_currency_decimals,
          default_import_locale: form.default_import_locale,
          notifications_enabled: form.notifications_enabled,
          webhook_alerts_enabled: form.webhook_alerts_enabled,
        }),
      });
      setForm(updated);
      await refreshSession();
      pushToast({
        title: locale === 'id' ? 'Kebijakan perusahaan disimpan & diaudit.' : 'Company policies saved & audited.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <PageSkeleton />;
  if (error || !form) {
    return (
      <ErrorState
        title={locale === 'id' ? 'Gagal Memuat Pengaturan' : 'Failed to Load Settings'}
        message={error || 'Unknown error'}
        onRetry={() => void loadData()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          {locale === 'id' ? 'Pengaturan Kebijakan Perusahaan & RBAC' : 'Company Policy & Platform Settings'}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          {locale === 'id'
            ? 'Pemisahan tegas antara Pengaturan Perusahaan (kebijakan overbudget, SoD, pembulatan, impor) dan Pengaturan Platform.'
            : 'Clear boundary between Company Settings (overbudget, SoD, rounding, import locale) and Platform Settings.'}
        </p>
      </div>

      <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-slate-500" />
              <h2 className="text-sm font-semibold">
                {locale === 'id' ? '1. Pengaturan Perusahaan (Company Settings)' : '1. Company Settings'}
              </h2>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField id="st-name" label="Company Name">
                <Input
                  id="st-name"
                  value={form.company_name}
                  disabled={!canUpdate}
                  onChange={(e) => setForm({...form, company_name: e.target.value})}
                />
              </FormField>
              <FormField id="st-rcurr" label="Reporting Currency">
                <Select
                  id="st-rcurr"
                  value={form.reporting_currency}
                  disabled={!canUpdate}
                  onChange={(e) => setForm({...form, reporting_currency: e.target.value})}
                >
                  <option value="IDR">IDR</option>
                  <option value="USD">USD</option>
                  <option value="SGD">SGD</option>
                  <option value="EUR">EUR</option>
                </Select>
              </FormField>
              <FormField id="st-imploc" label="Default Import Number Locale">
                <Select
                  id="st-imploc"
                  value={form.default_import_locale}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({...form, default_import_locale: e.target.value === 'en-US' ? 'en-US' : 'id-ID'})
                  }
                >
                  <option value="id-ID">id-ID (1.250.000,50)</option>
                  <option value="en-US">en-US (1,250,000.50)</option>
                </Select>
              </FormField>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField id="st-ob" label="Overbudget Policy">
                <Select
                  id="st-ob"
                  value={form.overbudget_policy}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      overbudget_policy: e.target.value as CompanySettingsPayload['overbudget_policy'],
                    })
                  }
                >
                  <option value="SOFT_WARNING_WITH_REASON">SOFT_WARNING_WITH_REASON</option>
                  <option value="HARD_BLOCK">HARD_BLOCK</option>
                </Select>
              </FormField>
              <FormField id="st-round" label="Rounding Method">
                <Select
                  id="st-round"
                  value={form.rounding_method}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      rounding_method: e.target.value as CompanySettingsPayload['rounding_method'],
                    })
                  }
                >
                  <option value="HALF_UP">HALF_UP</option>
                  <option value="HALF_EVEN">HALF_EVEN</option>
                </Select>
              </FormField>
              <FormField id="st-dec" label="Display Decimals">
                <Select
                  id="st-dec"
                  value={String(form.display_currency_decimals)}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({...form, display_currency_decimals: Number(e.target.value)})
                  }
                >
                  <option value="0">0</option>
                  <option value="2">2</option>
                  <option value="4">4</option>
                </Select>
              </FormField>
            </div>

            <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.require_sod_maker_checker}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({...form, require_sod_maker_checker: e.target.checked})
                  }
                />
                Enforce Segregation of Duties (Maker != Approver)
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.allow_unbudgeted_commitment}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({...form, allow_unbudgeted_commitment: e.target.checked})
                  }
                />
                Allow Unbudgeted Commitments
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.require_mfa_for_approvers}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({...form, require_mfa_for_approvers: e.target.checked})
                  }
                />
                Require MFA for Budget Approvers
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.notifications_enabled}
                  disabled={!canUpdate}
                  onChange={(e) =>
                    setForm({...form, notifications_enabled: e.target.checked})
                  }
                />
                Enable Overbudget & Approval Alerts
              </label>
            </div>

            {canUpdate ? (
              <div className="flex justify-end border-t border-slate-200 pt-4 dark:border-slate-800">
                <Button type="submit" loading={saving}>
                  <Save className="h-4 w-4" />
                  {locale === 'id' ? 'Simpan Kebijakan Perusahaan' : 'Save Company Policies'}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </form>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold">
              {locale === 'id' ? '2. Pengaturan Platform (Global Admin Boundary)' : '2. Platform Settings (Global Admin Boundary)'}
            </h2>
          </div>
        </CardHeader>
        <CardContent>
          {platform ? (
            <div className="grid grid-cols-1 gap-4 font-mono text-xs sm:grid-cols-3">
              <div>
                <p className="text-slate-500">Rate Limit Backend</p>
                <p className="font-semibold">{platform.rate_limit_backend}</p>
              </div>
              <div>
                <p className="text-slate-500">Require Supabase Ready</p>
                <p className="font-semibold">{String(platform.require_supabase_ready)}</p>
              </div>
              <div>
                <p className="text-slate-500">Max Import Size / Audit Retention</p>
                <p className="font-semibold">
                  {platform.max_import_file_mb} MB / {platform.retention_days_audit} days
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {locale === 'id'
                ? 'Pengaturan level platform dikelola secara terpisah oleh Platform Admin (memerlukan flag is_platform_admin).'
                : 'Platform-level settings are strictly isolated to Platform Admins (requires is_platform_admin).'}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
