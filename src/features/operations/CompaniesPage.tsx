import React, {useCallback, useEffect, useState} from 'react';
import {Building2, Plus, RefreshCw, UserPlus} from 'lucide-react';
import {DataTable, type DataTableColumn} from '@/src/components/data-display/DataTable';
import {ModalDialog} from '@/src/components/dialogs/ModalDialog';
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
import type {CompanyInvitationRecord} from '@/src/types/operations';

interface AccessibleCompanyItem {
  company_id: string;
  company_code: string;
  company_name: string;
  legal_name: string | null;
  base_currency: string;
  reporting_currency: string;
  default_locale: 'id' | 'en';
  fiscal_start_month: number;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  roles: Array<{role_code: string; role_name: string}>;
}

interface CompanyMemberRow {
  member_id: string;
  user_id: string;
  email: string;
  full_name: string;
  membership_status: string;
  roles: Array<{role_code: string; role_name: string}>;
}

interface CompaniesPayload {
  companies: AccessibleCompanyItem[];
  active_company_id: string;
  active_company_members: CompanyMemberRow[];
  active_company_invitations: CompanyInvitationRecord[];
}

export function CompaniesPage() {
  const {activeCompany, workspaceEpoch, switchCompany, refreshSession, user} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [data, setData] = useState<CompaniesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AccessibleCompanyItem | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [createForm, setCreateForm] = useState({
    company_code: '',
    company_name: '',
    legal_name: '',
    base_currency: 'IDR',
    reporting_currency: 'IDR',
    default_locale: 'id' as 'id' | 'en',
    fiscal_start_month: '1',
  });

  const [editForm, setEditForm] = useState({
    company_name: '',
    legal_name: '',
    base_currency: 'IDR',
    reporting_currency: 'IDR',
    default_locale: 'id' as 'id' | 'en',
    fiscal_start_month: '1',
    status: 'ACTIVE' as 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
  });

  const [inviteForm, setInviteForm] = useState({
    email: '',
    role_code: 'FINANCE_CONTROLLER',
  });

  const canUpdate = hasPermission(activeCompany?.permissions, 'company.update');
  const canInvite = hasPermission(activeCompany?.permissions, 'member.invite');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiRequest<CompaniesPayload>('/api/ops/companies');
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load companies');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/ops/companies', {
        method: 'POST',
        body: JSON.stringify({
          company_code: createForm.company_code,
          company_name: createForm.company_name,
          legal_name: createForm.legal_name || null,
          base_currency: createForm.base_currency,
          reporting_currency: createForm.reporting_currency || createForm.base_currency,
          default_locale: createForm.default_locale,
          fiscal_start_month: Number(createForm.fiscal_start_month),
        }),
      });
      setCreateOpen(false);
      setCreateForm({
        company_code: '',
        company_name: '',
        legal_name: '',
        base_currency: 'IDR',
        reporting_currency: 'IDR',
        default_locale: 'id',
        fiscal_start_month: '1',
      });
      await refreshSession();
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Perusahaan baru berhasil dibuat secara atomik.' : 'Company created atomically.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (item: AccessibleCompanyItem) => {
    setEditTarget(item);
    setEditForm({
      company_name: item.company_name,
      legal_name: item.legal_name || '',
      base_currency: item.base_currency,
      reporting_currency: item.reporting_currency,
      default_locale: item.default_locale,
      fiscal_start_month: String(item.fiscal_start_month),
      status: item.status,
    });
  };

  const handleEditCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/companies/${editTarget.company_id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          company_name: editForm.company_name,
          legal_name: editForm.legal_name || null,
          base_currency: editForm.base_currency,
          reporting_currency: editForm.reporting_currency,
          default_locale: editForm.default_locale,
          fiscal_start_month: Number(editForm.fiscal_start_month),
          status: editForm.status,
        }),
      });
      setEditTarget(null);
      await refreshSession();
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Profil perusahaan diperbarui.' : 'Company profile updated.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/companies/${activeCompany.company_id}/invitations`, {
        method: 'POST',
        body: JSON.stringify(inviteForm),
      });
      setInviteOpen(false);
      setInviteForm({email: '', role_code: 'FINANCE_CONTROLLER'});
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Undangan anggota tercatat.' : 'Member invitation recorded.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <PageSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        title={locale === 'id' ? 'Gagal Memuat Perusahaan' : 'Failed to Load Companies'}
        message={error || 'Unknown error'}
        retryLabel={locale === 'id' ? 'Coba Lagi' : 'Retry'}
        onRetry={() => void loadData()}
      />
    );
  }

  const companyColumns: Array<DataTableColumn<AccessibleCompanyItem>> = [
    {
      key: 'code',
      header: locale === 'id' ? 'Entitas & Kode' : 'Entity & Code',
      searchValue: (r) => `${r.company_code} ${r.company_name} ${r.legal_name || ''}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-slate-100">{r.company_name}</p>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {r.company_code} · {r.legal_name || '—'}
          </p>
        </div>
      ),
    },
    {
      key: 'currency',
      header: locale === 'id' ? 'Mata Uang / Fiskal' : 'Currency / Fiscal',
      render: (r) => (
        <div className="font-mono text-xs tabular-nums">
          <p>
            Base {r.base_currency} · Rpt {r.reporting_currency}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Start M{r.fiscal_start_month} · {r.default_locale.toUpperCase()}
          </p>
        </div>
      ),
    },
    {
      key: 'roles',
      header: locale === 'id' ? 'Peran Anda' : 'Your Roles',
      render: (r) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
          {r.roles.map((role) => role.role_code).join(', ')}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span
          className={`font-mono text-xs font-semibold ${
            r.status === 'ACTIVE'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-amber-700 dark:text-amber-400'
          }`}
        >
          {r.status}
          {r.company_id === activeCompany?.company_id ? ' · ACTIVE CONTEXT' : ''}
        </span>
      ),
    },
    {
      key: 'actions',
      header: locale === 'id' ? 'Aksi' : 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex justify-end gap-2">
          {r.company_id !== activeCompany?.company_id && r.status === 'ACTIVE' ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void switchCompany(r.company_id)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {locale === 'id' ? 'Aktifkan' : 'Switch'}
            </Button>
          ) : null}
          {canUpdate ? (
            <Button size="sm" variant="secondary" onClick={() => openEditModal(r)}>
              {locale === 'id' ? 'Ubah' : 'Edit'}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const memberColumns: Array<DataTableColumn<CompanyMemberRow>> = [
    {
      key: 'member',
      header: locale === 'id' ? 'Anggota' : 'Member',
      searchValue: (r) => `${r.full_name} ${r.email}`,
      render: (r) => (
        <div>
          <p className="font-medium">{r.full_name}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{r.email}</p>
        </div>
      ),
    },
    {
      key: 'role',
      header: locale === 'id' ? 'Peran' : 'Role',
      render: (r) => (
        <span className="font-mono text-xs">{r.roles.map((x) => x.role_code).join(', ')}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <span className="font-mono text-xs">{r.membership_status}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {locale === 'id' ? 'Perusahaan, Entitas & Keanggotaan' : 'Companies, Entities & Memberships'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {locale === 'id'
              ? 'Kelola entitas perusahaan multi-tenant, mata uang pelaporan, tahun fiskal, keanggotaan, dan nonaktifkan entitas tanpa menghapus data historis.'
              : 'Manage multi-tenant companies, reporting currencies, fiscal start months, memberships, and non-destructive status control.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            {locale === 'id' ? 'Tambah Perusahaan' : 'New Company'}
          </Button>
          {canInvite ? (
            <Button variant="outline" onClick={() => setInviteOpen(true)}>
              <UserPlus className="h-4 w-4" />
              {locale === 'id' ? 'Undang Anggota' : 'Invite Member'}
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'id' ? 'Daftar Entitas Terotorisasi' : 'Authorized Company Entities'}
            </h2>
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            data={data.companies}
            columns={companyColumns}
            getRowKey={(r) => r.company_id}
            density={user?.table_density || 'compact'}
            pageSize={10}
          />
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'id'
                ? `Anggota Perusahaan Aktif (${activeCompany?.company_code || ''})`
                : `Active Company Members (${activeCompany?.company_code || ''})`}
            </h2>
          </CardHeader>
          <CardContent>
            <DataTable
              data={data.active_company_members}
              columns={memberColumns}
              getRowKey={(r) => r.member_id}
              density={user?.table_density || 'compact'}
              searchable={false}
              pageSize={6}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'id' ? 'Riwayat Undangan Keanggotaan' : 'Membership Invitations'}
            </h2>
          </CardHeader>
          <CardContent>
            <DataTable
              data={data.active_company_invitations}
              columns={[
                {
                  key: 'email',
                  header: 'Email',
                  render: (r) => <span className="font-medium">{r.email}</span>,
                },
                {
                  key: 'role',
                  header: 'Role',
                  render: (r) => <span className="font-mono text-xs">{r.role_code}</span>,
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (r) => <span className="font-mono text-xs">{r.status}</span>,
                },
              ]}
              getRowKey={(r) => r.id}
              density={user?.table_density || 'compact'}
              searchable={false}
              emptyTitle={locale === 'id' ? 'Belum ada undangan tertunda' : 'No pending invitations'}
              emptyDescription={
                locale === 'id'
                  ? 'Undang controller, budget owner, atau auditor untuk perusahaan aktif.'
                  : 'Invite controllers, budget owners, or auditors for the active company.'
              }
              pageSize={6}
            />
          </CardContent>
        </Card>
      </div>

      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={locale === 'id' ? 'Buat Perusahaan Baru' : 'Create Additional Company'}
        description={
          locale === 'id'
            ? 'Membuat perusahaan, kebijakan awal, dan keanggotaan owner secara atomik.'
            : 'Atomically creates company, default financial policy, and owner membership.'
        }
      >
        <form onSubmit={(e) => void handleCreateCompany(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="co-code" label={locale === 'id' ? 'Kode Perusahaan' : 'Company Code'} required>
              <Input
                id="co-code"
                value={createForm.company_code}
                onChange={(e) => setCreateForm((f) => ({...f, company_code: e.target.value}))}
                placeholder="NKF-SUB01"
                required
              />
            </FormField>
            <FormField id="co-name" label={locale === 'id' ? 'Nama Perusahaan' : 'Company Name'} required>
              <Input
                id="co-name"
                value={createForm.company_name}
                onChange={(e) => setCreateForm((f) => ({...f, company_name: e.target.value}))}
                placeholder="PT Nusantara Energi"
                required
              />
            </FormField>
          </div>
          <FormField id="co-legal" label={locale === 'id' ? 'Nama Badan Hukum' : 'Legal Name'}>
            <Input
              id="co-legal"
              value={createForm.legal_name}
              onChange={(e) => setCreateForm((f) => ({...f, legal_name: e.target.value}))}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <FormField id="co-curr" label="Base Currency" required>
              <Select
                id="co-curr"
                value={createForm.base_currency}
                onChange={(e) => setCreateForm((f) => ({...f, base_currency: e.target.value}))}
              >
                <option value="IDR">IDR</option>
                <option value="USD">USD</option>
                <option value="SGD">SGD</option>
                <option value="EUR">EUR</option>
              </Select>
            </FormField>
            <FormField id="co-rcurr" label="Reporting" required>
              <Select
                id="co-rcurr"
                value={createForm.reporting_currency}
                onChange={(e) => setCreateForm((f) => ({...f, reporting_currency: e.target.value}))}
              >
                <option value="IDR">IDR</option>
                <option value="USD">USD</option>
                <option value="SGD">SGD</option>
                <option value="EUR">EUR</option>
              </Select>
            </FormField>
            <FormField id="co-loc" label="Locale">
              <Select
                id="co-loc"
                value={createForm.default_locale}
                onChange={(e) =>
                  setCreateForm((f) => ({...f, default_locale: e.target.value === 'en' ? 'en' : 'id'}))
                }
              >
                <option value="id">ID</option>
                <option value="en">EN</option>
              </Select>
            </FormField>
            <FormField id="co-fm" label="Fiscal Start">
              <Select
                id="co-fm"
                value={createForm.fiscal_start_month}
                onChange={(e) => setCreateForm((f) => ({...f, fiscal_start_month: e.target.value}))}
              >
                {Array.from({length: 12}, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    Month {m}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              {locale === 'id' ? 'Batal' : 'Cancel'}
            </Button>
            <Button type="submit" loading={submitting}>
              {locale === 'id' ? 'Simpan Entitas' : 'Create Company'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={locale === 'id' ? `Ubah Profil — ${editTarget?.company_code || ''}` : `Edit Company — ${editTarget?.company_code || ''}`}
      >
        <form onSubmit={(e) => void handleEditCompany(e)} className="space-y-4">
          <FormField id="ed-name" label={locale === 'id' ? 'Nama Perusahaan' : 'Company Name'} required>
            <Input
              id="ed-name"
              value={editForm.company_name}
              onChange={(e) => setEditForm((f) => ({...f, company_name: e.target.value}))}
              required
            />
          </FormField>
          <FormField id="ed-legal" label={locale === 'id' ? 'Nama Legal' : 'Legal Name'}>
            <Input
              id="ed-legal"
              value={editForm.legal_name}
              onChange={(e) => setEditForm((f) => ({...f, legal_name: e.target.value}))}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="ed-curr" label="Reporting Currency">
              <Select
                id="ed-curr"
                value={editForm.reporting_currency}
                onChange={(e) => setEditForm((f) => ({...f, reporting_currency: e.target.value}))}
              >
                <option value="IDR">IDR</option>
                <option value="USD">USD</option>
                <option value="SGD">SGD</option>
                <option value="EUR">EUR</option>
              </Select>
            </FormField>
            <FormField id="ed-status" label="Status (Non-Destructive)">
              <Select
                id="ed-status"
                value={editForm.status}
                onChange={(e) =>
                  setEditForm((f) => ({
                    ...f,
                    status: e.target.value as 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
                  }))
                }
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="SUSPENDED">SUSPENDED (Deactivated)</option>
                <option value="ARCHIVED">ARCHIVED</option>
              </Select>
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setEditTarget(null)}>
              {locale === 'id' ? 'Batal' : 'Cancel'}
            </Button>
            <Button type="submit" loading={submitting}>
              {locale === 'id' ? 'Simpan Perubahan' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={locale === 'id' ? 'Undang Anggota Perusahaan' : 'Invite Company Member'}
      >
        <form onSubmit={(e) => void handleInviteMember(e)} className="space-y-4">
          <FormField id="inv-email" label="Email" required>
            <Input
              id="inv-email"
              type="email"
              value={inviteForm.email}
              onChange={(e) => setInviteForm((f) => ({...f, email: e.target.value}))}
              required
            />
          </FormField>
          <FormField id="inv-role" label={locale === 'id' ? 'Peran RBAC' : 'RBAC Role'} required>
            <Select
              id="inv-role"
              value={inviteForm.role_code}
              onChange={(e) => setInviteForm((f) => ({...f, role_code: e.target.value}))}
            >
              <option value="CFO">CFO</option>
              <option value="FINANCE_CONTROLLER">FINANCE_CONTROLLER</option>
              <option value="BUDGET_OWNER">BUDGET_OWNER</option>
              <option value="DEPT_HEAD">DEPT_HEAD</option>
              <option value="AUDITOR">AUDITOR</option>
              <option value="READ_ONLY">READ_ONLY</option>
            </Select>
          </FormField>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setInviteOpen(false)}>
              {locale === 'id' ? 'Batal' : 'Cancel'}
            </Button>
            <Button type="submit" loading={submitting}>
              {locale === 'id' ? 'Kirim Undangan' : 'Send Invitation'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
