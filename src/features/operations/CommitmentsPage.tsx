import React, {useCallback, useEffect, useState} from 'react';
import {CheckSquare, FileCheck2, Plus, XOctagon} from 'lucide-react';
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
import {formatCurrency} from '@/src/lib/financial/decimal';
import type {ChartAccountRecord, CommitmentRecord, OrganizationUnitRecord} from '@/src/types/operations';

export function CommitmentsPage() {
  const {activeCompany, workspaceEpoch, user} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [commitments, setCommitments] = useState<CommitmentRecord[]>([]);
  const [accounts, setAccounts] = useState<ChartAccountRecord[]>([]);
  const [departments, setDepartments] = useState<OrganizationUnitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [realizeTarget, setRealizeTarget] = useState<CommitmentRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CommitmentRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [createForm, setCreateForm] = useState({
    reference_type: 'PO' as 'PO' | 'CONTRACT',
    reference_no: '',
    vendor_name: '',
    account_code: '5100-01',
    department_id: '',
    fiscal_period: '2026-06',
    original_amount: '',
    start_date: '2026-06-01',
    expiry_date: '2026-09-30',
  });

  const [realizeForm, setRealizeForm] = useState({
    realize_amount: '',
    actual_reference_no: '',
  });
  const [cancelReason, setCancelReason] = useState('');

  const canCreate = hasPermission(activeCompany?.permissions, 'commitment.create');
  const canApprove = hasPermission(activeCompany?.permissions, 'commitment.approve');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [comData, masterData, orgData] = await Promise.all([
        apiRequest<{commitments: CommitmentRecord[]}>('/api/ops/commitments'),
        apiRequest<{accounts: ChartAccountRecord[]}>('/api/ops/financial-master'),
        apiRequest<{units: OrganizationUnitRecord[]}>('/api/ops/organization/units'),
      ]);
      setCommitments(comData.commitments);
      setAccounts(masterData.accounts.filter((a) => a.nature === 'EXPENSE'));
      setDepartments(orgData.units.filter((u) => u.unit_type === 'DEPARTMENT' && u.is_active));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load commitments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest<{commitment: CommitmentRecord; budgetWarning: string | null}>(
        '/api/ops/commitments',
        {
          method: 'POST',
          body: JSON.stringify(createForm),
        },
      );
      setCreateOpen(false);
      await loadData();
      pushToast({
        title: res.budgetWarning || `${res.commitment.reference_no} created`,
        variant: res.budgetWarning ? 'info' : 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleRealize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!realizeTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/commitments/${realizeTarget.id}/realize`, {
        method: 'POST',
        body: JSON.stringify(realizeForm),
      });
      setRealizeTarget(null);
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Realisasi komitmen tercatat tanpa double counting.' : 'Commitment realized cleanly.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/commitments/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({reason: cancelReason}),
      });
      setCancelTarget(null);
      setCancelReason('');
      await loadData();
      pushToast({title: locale === 'id' ? 'Sisa komitmen dilepas.' : 'Remaining commitment released.', variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <PageSkeleton />;
  if (error) {
    return (
      <ErrorState
        title={locale === 'id' ? 'Gagal Memuat Komitmen' : 'Failed to Load Commitments'}
        message={error}
        onRetry={() => void loadData()}
      />
    );
  }

  const currency = activeCompany?.base_currency || 'IDR';
  const decimals = activeCompany?.policy.display_currency_decimals ?? 0;

  const columns: Array<DataTableColumn<CommitmentRecord>> = [
    {
      key: 'ref',
      header: 'PO / Contract',
      searchValue: (r) => `${r.reference_no} ${r.vendor_name} ${r.account_code}`,
      render: (r) => (
        <div>
          <p className="font-semibold">
            {r.reference_type} · {r.reference_no}
          </p>
          <p className="text-xs text-slate-500">
            {r.vendor_name} · {r.department_name} ({r.account_code})
          </p>
        </div>
      ),
    },
    {
      key: 'orig',
      header: 'Original',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.original_amount, currency, locale, decimals)}</span>,
    },
    {
      key: 'real',
      header: 'Realized',
      align: 'right',
      render: (r) => <span className="font-mono tabular-nums">{formatCurrency(r.realized_amount, currency, locale, decimals)}</span>,
    },
    {
      key: 'rem',
      header: 'Open Remaining',
      align: 'right',
      render: (r) => (
        <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
          {formatCurrency(r.remaining_amount, currency, locale, decimals)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status / Expiry',
      render: (r) => (
        <div className="font-mono text-xs">
          <p className="font-semibold">{r.status}</p>
          <p className="text-[11px] text-slate-500">Exp {r.expiry_date}</p>
        </div>
      ),
    },
    {
      key: 'actions',
      header: locale === 'id' ? 'Aksi' : 'Actions',
      align: 'right',
      render: (r) =>
        canApprove && (r.status === 'ACTIVE' || r.status === 'PARTIALLY_REALIZED') ? (
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setRealizeTarget(r);
                setRealizeForm({
                  realize_amount: r.remaining_amount,
                  actual_reference_no: `INV-${r.reference_no}`,
                });
              }}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              Realize
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCancelTarget(r)}>
              <XOctagon className="h-3.5 w-3.5" />
              Cancel
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {locale === 'id' ? 'Komitmen PO/Kontrak & Kontrol Pagu Anggaran' : 'Commitments & Budget Control'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {locale === 'id'
              ? `Kebijakan Overbudget Aktif: ${activeCompany?.policy.overbudget_policy || 'SOFT_WARNING_WITH_REASON'}. Sisa Komitmen = Original - Realized - Cancelled (tanpa double counting).`
              : `Active Policy: ${activeCompany?.policy.overbudget_policy || 'SOFT_WARNING_WITH_REASON'}. Remaining = Original - Realized - Cancelled (zero double counting).`}
          </p>
        </div>

        {canCreate ? (
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            {locale === 'id' ? 'Buat Komitmen PO/Kontrak' : 'New Commitment'}
          </Button>
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold">
              {locale === 'id' ? 'Daftar Komitmen Aktif & Historis' : 'Commitments Register'}
            </h2>
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            data={commitments}
            columns={columns}
            getRowKey={(r) => r.id}
            density={user?.table_density || 'compact'}
            pageSize={10}
          />
        </CardContent>
      </Card>

      <ModalDialog open={createOpen} onClose={() => setCreateOpen(false)} title="Buat Komitmen PO / Kontrak">
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField id="cm-type" label="Type">
              <Select
                id="cm-type"
                value={createForm.reference_type}
                onChange={(e) =>
                  setCreateForm((f) => ({...f, reference_type: e.target.value as 'PO' | 'CONTRACT'}))
                }
              >
                <option value="PO">Purchase Order (PO)</option>
                <option value="CONTRACT">Contract</option>
              </Select>
            </FormField>
            <FormField id="cm-no" label="Reference No" required>
              <Input
                id="cm-no"
                value={createForm.reference_no}
                onChange={(e) => setCreateForm((f) => ({...f, reference_no: e.target.value}))}
                placeholder="PO-2026-102"
                required
              />
            </FormField>
          </div>
          <FormField id="cm-vendor" label="Vendor Name" required>
            <Input
              id="cm-vendor"
              value={createForm.vendor_name}
              onChange={(e) => setCreateForm((f) => ({...f, vendor_name: e.target.value}))}
              required
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="cm-acct" label="Account Code" required>
              <Select
                id="cm-acct"
                value={createForm.account_code}
                onChange={(e) => setCreateForm((f) => ({...f, account_code: e.target.value}))}
                required
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.account_code}>
                    {a.account_code} — {a.account_name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="cm-dept" label="Department" required>
              <Select
                id="cm-dept"
                value={createForm.department_id}
                onChange={(e) => setCreateForm((f) => ({...f, department_id: e.target.value}))}
                required
              >
                <option value="">Select department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <FormField id="cm-amt" label="Amount" required>
              <Input
                id="cm-amt"
                value={createForm.original_amount}
                onChange={(e) => setCreateForm((f) => ({...f, original_amount: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="cm-fp" label="Fiscal Period" required>
              <Input
                id="cm-fp"
                value={createForm.fiscal_period}
                onChange={(e) => setCreateForm((f) => ({...f, fiscal_period: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="cm-exp" label="Expiry Date" required>
              <Input
                id="cm-exp"
                type="date"
                value={createForm.expiry_date}
                onChange={(e) => setCreateForm((f) => ({...f, expiry_date: e.target.value}))}
                required
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Create Commitment
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(realizeTarget)}
        onClose={() => setRealizeTarget(null)}
        title={`Realize Commitment — ${realizeTarget?.reference_no || ''}`}
      >
        <form onSubmit={(e) => void handleRealize(e)} className="space-y-4">
          <FormField id="rl-amt" label="Realize Amount (<= Remaining)" required>
            <Input
              id="rl-amt"
              value={realizeForm.realize_amount}
              onChange={(e) => setRealizeForm((f) => ({...f, realize_amount: e.target.value}))}
              required
            />
          </FormField>
          <FormField id="rl-ref" label="Linked Invoice / Actual Ref" required>
            <Input
              id="rl-ref"
              value={realizeForm.actual_reference_no}
              onChange={(e) => setRealizeForm((f) => ({...f, actual_reference_no: e.target.value}))}
              required
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRealizeTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Confirm Realization
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title={`Cancel Commitment — ${cancelTarget?.reference_no || ''}`}
      >
        <form onSubmit={(e) => void handleCancel(e)} className="space-y-4">
          <FormField id="cn-reason" label="Cancellation Reason" required>
            <Input
              id="cn-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              minLength={3}
              required
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCancelTarget(null)}>
              Back
            </Button>
            <Button type="submit" variant="danger" loading={submitting}>
              Cancel Commitment
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
