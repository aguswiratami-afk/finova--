import React, {useMemo} from 'react';
import {zodResolver} from '@hookform/resolvers/zod';
import {useForm} from 'react-hook-form';
import {DataTable, type DataTableColumn} from '@/src/components/data-display/DataTable';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent, CardHeader} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {Select} from '@/src/components/ui/Select';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {ApiClientError} from '@/src/lib/api-client';
import {profileUpdateSchema, type ProfileUpdateInput} from '@/src/lib/validation/auth';
import type {CompanyMembershipSummary} from '@/src/types/domain';

export function ProfilePage() {
  const {user, memberships, activeCompany, updateProfile, switchCompany} = useAuth();
  const {t} = useI18n();
  const {pushToast} = useToast();

  const form = useForm<ProfileUpdateInput>({
    resolver: zodResolver(profileUpdateSchema),
    values: {
      full_name: user?.full_name || '',
      preferred_locale: user?.preferred_locale || 'id',
      preferred_theme: user?.preferred_theme || 'light',
      table_density: user?.table_density || 'compact',
    },
  });

  const handleSave = form.handleSubmit(async (values) => {
    try {
      await updateProfile(values);
      pushToast({title: t.profile.savedToast, variant: 'success'});
    } catch (err) {
      pushToast({
        title: t.common.errorTitle,
        description: err instanceof ApiClientError ? err.message : t.errors.unauthorized,
        variant: 'error',
      });
    }
  });

  const columns: Array<DataTableColumn<CompanyMembershipSummary>> = useMemo(
    () => [
      {
        key: 'code',
        header: t.profile.colCompanyCode,
        sortable: true,
        sortValue: (row) => row.company_code,
        searchValue: (row) => row.company_code,
        render: (row) => <span className="font-mono font-medium">{row.company_code}</span>,
      },
      {
        key: 'name',
        header: t.profile.colCompanyName,
        sortable: true,
        sortValue: (row) => row.company_name,
        searchValue: (row) => row.company_name,
        render: (row) => (
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">{row.company_name}</p>
            {row.company_id === activeCompany?.company_id ? (
              <p className="text-[11px] font-medium text-[#0F2942] dark:text-sky-400">
                {t.common.active}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        key: 'currency',
        header: t.profile.colCurrency,
        render: (row) => <span className="font-mono">{row.base_currency}</span>,
      },
      {
        key: 'roles',
        header: t.profile.colRoles,
        render: (row) => row.roles.map((r) => r.role_name).join(', '),
      },
      {
        key: 'actions',
        header: t.common.actions,
        align: 'right',
        render: (row) =>
          row.company_id === activeCompany?.company_id ? (
            <span className="text-xs text-slate-400">—</span>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  await switchCompany(row.company_id);
                  pushToast({title: t.topbar.companySwitched, variant: 'success'});
                } catch (err) {
                  pushToast({
                    title: t.common.errorTitle,
                    description: err instanceof ApiClientError ? err.message : t.errors.forbidden,
                    variant: 'error',
                  });
                }
              }}
            >
              {t.common.active}
            </Button>
          ),
      },
    ],
    [activeCompany?.company_id, pushToast, switchCompany, t],
  );

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t.profile.title}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t.profile.subtitle}</p>
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.profile.preferencesSection}
          </h2>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="grid grid-cols-1 gap-4 md:grid-cols-2" noValidate>
            <FormField
              id="profile-fullname"
              label={t.auth.fullNameLabel}
              required
              error={form.formState.errors.full_name?.message}
            >
              <Input
                id="profile-fullname"
                hasError={Boolean(form.formState.errors.full_name)}
                {...form.register('full_name')}
              />
            </FormField>

            <FormField id="profile-email" label={t.auth.emailLabel}>
              <Input id="profile-email" value={user?.email || ''} disabled />
            </FormField>

            <FormField id="profile-locale" label={t.common.language}>
              <Select id="profile-locale" {...form.register('preferred_locale')}>
                <option value="id">Bahasa Indonesia (id-ID)</option>
                <option value="en">English (en-US)</option>
              </Select>
            </FormField>

            <FormField id="profile-theme" label="Theme">
              <Select id="profile-theme" {...form.register('preferred_theme')}>
                <option value="light">{t.common.lightMode}</option>
                <option value="dark">{t.common.darkMode}</option>
              </Select>
            </FormField>

            <FormField id="profile-density" label="Table Density">
              <Select id="profile-density" {...form.register('table_density')}>
                <option value="compact">{t.common.compact}</option>
                <option value="comfortable">{t.common.comfortable}</option>
              </Select>
            </FormField>

            <div className="flex items-end md:justify-end">
              <Button type="submit" loading={form.formState.isSubmitting}>
                {t.common.save}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.profile.membershipsSection}
          </h2>
        </CardHeader>
        <CardContent>
          <DataTable
            data={memberships}
            columns={columns}
            getRowKey={(row) => row.member_id}
            density={user?.table_density || 'compact'}
            searchable={false}
          />
        </CardContent>
      </Card>
    </div>
  );
}
