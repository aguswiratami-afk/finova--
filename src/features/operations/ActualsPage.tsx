import React, {useCallback, useEffect, useState} from 'react';
import {CheckCircle2, FileSpreadsheet, Plus, RotateCcw, Upload, XCircle} from 'lucide-react';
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
import {Textarea} from '@/src/components/ui/Textarea';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {apiRequest} from '@/src/lib/api-client';
import {hasPermission} from '@/src/lib/authorization/permissions';
import {formatCurrency} from '@/src/lib/financial/decimal';
import type {
  ActualTransactionRecord,
  ChartAccountRecord,
  ImportBatchRecord,
  OrganizationUnitRecord,
} from '@/src/types/operations';

interface ActualsPayload {
  transactions: ActualTransactionRecord[];
  import_batches: ImportBatchRecord[];
}

export function ActualsPage() {
  const {activeCompany, workspaceEpoch, user} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [data, setData] = useState<ActualsPayload | null>(null);
  const [accounts, setAccounts] = useState<ChartAccountRecord[]>([]);
  const [departments, setDepartments] = useState<OrganizationUnitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [manualOpen, setManualOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<ActualTransactionRecord | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Import wizard state
  const [importLocale, setImportLocale] = useState<'id-ID' | 'en-US'>('id-ID');
  const [importFileName, setImportFileName] = useState('actuals-import.csv');
  const [importFileB64, setImportFileB64] = useState<string>('');
  const [importCsvText, setImportCsvText] = useState<string>(
    'source_system,external_tx_id,reference_no,tx_date,fiscal_period,account_code,department_code,amount,description\nERP_SAP,EXT-2026-901,INV-2026-901,2026-06-22,2026-06,5100-01,DEPT-PROC,"125.000.000,00",Pembelian bahan baku Juni',
  );
  const [stagedBatch, setStagedBatch] = useState<ImportBatchRecord | null>(null);

  const [manualForm, setManualForm] = useState({
    source_system: 'MANUAL_ENTRY',
    external_tx_id: '',
    reference_no: '',
    tx_date: '2026-06-28',
    fiscal_period: '2026-06',
    account_id: '',
    department_id: '',
    amount: '',
    description: '',
  });

  const canCreate = hasPermission(activeCompany?.permissions, 'actual.create');
  const canImport = hasPermission(activeCompany?.permissions, 'actual.import');
  const canReconcile = hasPermission(activeCompany?.permissions, 'actual.reconcile');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [actData, masterData, orgData] = await Promise.all([
        apiRequest<ActualsPayload>('/api/ops/actuals'),
        apiRequest<{accounts: ChartAccountRecord[]}>('/api/ops/financial-master'),
        apiRequest<{units: OrganizationUnitRecord[]}>('/api/ops/organization/units'),
      ]);
      setData(actData);
      setAccounts(masterData.accounts.filter((a) => a.nature !== 'BALANCE'));
      setDepartments(orgData.units.filter((u) => u.unit_type === 'DEPARTMENT' && u.is_active));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load actual transactions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/ops/actuals', {
        method: 'POST',
        body: JSON.stringify(manualForm),
      });
      setManualOpen(false);
      setManualForm({
        source_system: 'MANUAL_ENTRY',
        external_tx_id: '',
        reference_no: '',
        tx_date: '2026-06-28',
        fiscal_period: '2026-06',
        account_id: '',
        department_id: '',
        amount: '',
        description: '',
      });
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Transaksi aktual diposting ke ledger.' : 'Actual transaction posted.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleReconcile = async (tx: ActualTransactionRecord) => {
    try {
      await apiRequest(`/api/ops/actuals/${tx.id}/reconcile`, {method: 'POST'});
      await loadData();
      pushToast({title: `${tx.reference_no} reconciled`, variant: 'success'});
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handleReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/ops/actuals/${reverseTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({reason: reverseReason}),
      });
      setReverseTarget(null);
      setReverseReason('');
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Jurnal pembalik (reversal) dibuat.' : 'Reversal journal created.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const b64 = res.includes(',') ? res.split(',')[1] : '';
      setImportFileB64(b64);
    };
    reader.readAsDataURL(file);
  };

  const handleStageImport = async () => {
    setSubmitting(true);
    try {
      const batch = await apiRequest<ImportBatchRecord>('/api/ops/actuals/import/stage', {
        method: 'POST',
        body: JSON.stringify({
          file_name: importFileName,
          file_content_base64: importFileB64 || undefined,
          csv_text: importFileB64 ? undefined : importCsvText,
          number_locale: importLocale,
        }),
      });
      setStagedBatch(batch);
      await loadData();
      pushToast({
        title: `Staged ${batch.valid_rows} valid / ${batch.invalid_rows} invalid / ${batch.duplicate_rows} duplicate`,
        variant: batch.invalid_rows > 0 ? 'info' : 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemapLocale = async (nextLoc: 'id-ID' | 'en-US') => {
    setImportLocale(nextLoc);
    if (!stagedBatch) return;
    setSubmitting(true);
    try {
      const updated = await apiRequest<ImportBatchRecord>(
        `/api/ops/actuals/import/${stagedBatch.id}/remap`,
        {
          method: 'POST',
          body: JSON.stringify({number_locale: nextLoc}),
        },
      );
      setStagedBatch(updated);
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleCommitBatch = async () => {
    if (!stagedBatch) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{batch: ImportBatchRecord; committed_count: number}>(
        `/api/ops/actuals/import/${stagedBatch.id}/commit`,
        {method: 'POST'},
      );
      setStagedBatch(res.batch);
      await loadData();
      pushToast({
        title: `${res.committed_count} transaksi berhasil di-commit ke ledger.`,
        variant: 'success',
      });
      setImportOpen(false);
      setStagedBatch(null);
      setImportFileB64('');
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelBatch = async () => {
    if (!stagedBatch) return;
    try {
      await apiRequest(`/api/ops/actuals/import/${stagedBatch.id}/cancel`, {method: 'POST'});
      setStagedBatch(null);
      setImportOpen(false);
      await loadData();
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  if (loading) return <PageSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        title={locale === 'id' ? 'Gagal Memuat Transaksi Aktual' : 'Failed to Load Actuals'}
        message={error || 'Unknown error'}
        onRetry={() => void loadData()}
      />
    );
  }

  const currency = activeCompany?.base_currency || 'IDR';
  const decimals = activeCompany?.policy.display_currency_decimals ?? 0;

  const txColumns: Array<DataTableColumn<ActualTransactionRecord>> = [
    {
      key: 'ref',
      header: locale === 'id' ? 'Referensi & Sumber' : 'Reference & Source',
      searchValue: (r) => `${r.reference_no} ${r.account_code} ${r.description}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-slate-100">{r.reference_no}</p>
          <p className="font-mono text-[11px] text-slate-500">
            {r.tx_date} · {r.fiscal_period} · {r.source_system}
          </p>
        </div>
      ),
    },
    {
      key: 'acct',
      header: locale === 'id' ? 'Akun & Unit' : 'Account & Dept',
      render: (r) => (
        <div>
          <p className="text-xs font-medium">{r.account_name}</p>
          <p className="font-mono text-[11px] text-slate-500">
            {r.account_code} · {r.department_name}
          </p>
        </div>
      ),
    },
    {
      key: 'amt',
      header: locale === 'id' ? 'Nominal' : 'Amount',
      align: 'right',
      sortable: true,
      sortValue: (r) => Number(r.amount),
      render: (r) => (
        <span className="font-mono font-semibold tabular-nums">
          {formatCurrency(r.amount, r.currency_code || currency, locale, decimals)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status / Recon',
      render: (r) => (
        <span
          className={`font-mono text-xs font-semibold ${
            r.status === 'REVERSED'
              ? 'text-rose-700 dark:text-rose-400'
              : r.reconciled
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
          }`}
        >
          {r.status} · {r.reconciled ? 'RECONCILED' : 'UNRECONCILED'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: locale === 'id' ? 'Aksi' : 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex justify-end gap-2">
          {!r.reconciled && r.status === 'POSTED' && canReconcile ? (
            <Button size="sm" variant="outline" onClick={() => void handleReconcile(r)}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Reconcile
            </Button>
          ) : null}
          {r.status === 'POSTED' && canCreate ? (
            <Button size="sm" variant="ghost" onClick={() => setReverseTarget(r)}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reverse
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {locale === 'id' ? 'Transaksi Aktual & Mesin Impor CSV/XLSX' : 'Actual Ledger & Staging Import Engine'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {locale === 'id'
              ? 'Entri manual, validasi kunci periode, rekonsiliasi, reversal auditable, serta alur staging UPLOAD → PARSE → PREVIEW → VALIDATE → COMMIT (CSV & XLSX).'
              : 'Manual posting, period lock enforcement, reconciliation, auditable reversals, and full CSV/XLSX staging import pipeline.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canImport ? (
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4" />
              {locale === 'id' ? 'Impor CSV / XLSX' : 'Import CSV / XLSX'}
            </Button>
          ) : null}
          {canCreate ? (
            <Button variant="primary" onClick={() => setManualOpen(true)}>
              <Plus className="h-4 w-4" />
              {locale === 'id' ? 'Catat Aktual Manual' : 'Record Actual'}
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold">
            {locale === 'id' ? 'Buku Besar Transaksi Aktual' : 'Actual Transactions Ledger'}
          </h2>
        </CardHeader>
        <CardContent>
          <DataTable
            data={data.transactions}
            columns={txColumns}
            getRowKey={(r) => r.id}
            density={user?.table_density || 'compact'}
            pageSize={12}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold">
              {locale === 'id' ? 'Riwayat Batch Impor' : 'Import Batch History'}
            </h2>
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            data={data.import_batches}
            columns={[
              {
                key: 'file',
                header: 'Batch File',
                render: (r) => (
                  <div>
                    <p className="font-medium">{r.file_name}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {r.file_type} · {r.number_locale} · SHA256 {r.file_sha256.slice(0, 12)}
                    </p>
                  </div>
                ),
              },
              {
                key: 'counts',
                header: 'Row Summary',
                render: (r) => (
                  <span className="font-mono text-xs tabular-nums">
                    Total {r.total_rows} · Valid {r.valid_rows} · Invalid {r.invalid_rows} · Dup {r.duplicate_rows}
                  </span>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (r) => <span className="font-mono text-xs font-semibold">{r.status}</span>,
              },
            ]}
            getRowKey={(r) => r.id}
            density={user?.table_density || 'compact'}
            searchable={false}
            pageSize={5}
          />
        </CardContent>
      </Card>

      {/* Manual Entry Modal */}
      <ModalDialog open={manualOpen} onClose={() => setManualOpen(false)} title="Catat Transaksi Aktual">
        <form onSubmit={(e) => void handleManualSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField id="ac-ref" label="Reference No" required>
              <Input
                id="ac-ref"
                value={manualForm.reference_no}
                onChange={(e) => setManualForm((f) => ({...f, reference_no: e.target.value}))}
                placeholder="INV-2026-9901"
                required
              />
            </FormField>
            <FormField id="ac-ext" label="External Tx ID" required>
              <Input
                id="ac-ext"
                value={manualForm.external_tx_id}
                onChange={(e) => setManualForm((f) => ({...f, external_tx_id: e.target.value}))}
                placeholder="SAP-9901"
                required
              />
            </FormField>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <FormField id="ac-date" label="Tx Date" required>
              <Input
                id="ac-date"
                type="date"
                value={manualForm.tx_date}
                onChange={(e) =>
                  setManualForm((f) => ({
                    ...f,
                    tx_date: e.target.value,
                    fiscal_period: e.target.value.slice(0, 7),
                  }))
                }
                required
              />
            </FormField>
            <FormField id="ac-fp" label="Period" required>
              <Input
                id="ac-fp"
                value={manualForm.fiscal_period}
                onChange={(e) => setManualForm((f) => ({...f, fiscal_period: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="ac-amt" label="Amount" required>
              <Input
                id="ac-amt"
                value={manualForm.amount}
                onChange={(e) => setManualForm((f) => ({...f, amount: e.target.value}))}
                placeholder="45000000"
                required
              />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="ac-coa" label="Account (COA)" required>
              <Select
                id="ac-coa"
                value={manualForm.account_id}
                onChange={(e) => setManualForm((f) => ({...f, account_id: e.target.value}))}
                required
              >
                <option value="">Select account...</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.account_code} — {a.account_name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="ac-dept" label="Department" required>
              <Select
                id="ac-dept"
                value={manualForm.department_id}
                onChange={(e) => setManualForm((f) => ({...f, department_id: e.target.value}))}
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
          <FormField id="ac-desc" label="Description" required>
            <Input
              id="ac-desc"
              value={manualForm.description}
              onChange={(e) => setManualForm((f) => ({...f, description: e.target.value}))}
              required
            />
          </FormField>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setManualOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Post Transaction
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Reverse Modal */}
      <ModalDialog
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
        title={`Reverse Transaction — ${reverseTarget?.reference_no || ''}`}
      >
        <form onSubmit={(e) => void handleReverse(e)} className="space-y-4">
          <FormField id="rev-reason" label="Audit Reason for Reversal" required>
            <Input
              id="rev-reason"
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              minLength={3}
              required
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReverseTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={submitting}>
              Confirm Reversal
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Import Staging Wizard Modal */}
      <ModalDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        maxWidthClass="max-w-3xl"
        title={locale === 'id' ? 'Import Transaksi Aktual (CSV / XLSX Staging)' : 'Import Actuals (CSV / XLSX Staging)'}
        description={
          locale === 'id'
            ? 'Alur aman: Upload & Parse -> Deteksi Kolom & Locale Angka -> Validasi COA/Periode/Duplikat -> Preview -> Commit.'
            : 'Safe pipeline: Upload & Parse -> Column & Locale Mapping -> COA/Period/Duplicate Validation -> Preview -> Commit.'
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField id="imp-file" label="Upload File (.csv / .xlsx)">
              <Input
                id="imp-file"
                type="file"
                accept=".csv,.xlsx"
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
            </FormField>
            <FormField id="imp-fname" label="Filename">
              <Input
                id="imp-fname"
                value={importFileName}
                onChange={(e) => setImportFileName(e.target.value)}
              />
            </FormField>
            <FormField id="imp-loc" label="Number Format Locale">
              <Select
                id="imp-loc"
                value={importLocale}
                onChange={(e) => void handleRemapLocale(e.target.value === 'en-US' ? 'en-US' : 'id-ID')}
              >
                <option value="id-ID">id-ID (1.250.000,50)</option>
                <option value="en-US">en-US (1,250,000.50)</option>
              </Select>
            </FormField>
          </div>

          {!importFileB64 ? (
            <FormField id="imp-csv" label="Or Paste CSV Content for Staging Preview">
              <Textarea
                id="imp-csv"
                rows={4}
                value={importCsvText}
                onChange={(e) => setImportCsvText(e.target.value)}
                className="font-mono text-xs"
              />
            </FormField>
          ) : (
            <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
              Loaded binary file payload: {importFileName}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="primary" loading={submitting} onClick={() => void handleStageImport()}>
              Parse & Validate Preview
            </Button>
            {stagedBatch ? (
              <>
                <Button
                  variant="secondary"
                  disabled={stagedBatch.valid_rows === 0 || submitting}
                  onClick={() => void handleCommitBatch()}
                >
                  Commit {stagedBatch.valid_rows} Valid Rows
                </Button>
                <Button variant="ghost" onClick={() => void handleCancelBatch()}>
                  <XCircle className="h-4 w-4" />
                  Cancel Batch
                </Button>
              </>
            ) : null}
          </div>

          {stagedBatch ? (
            <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="flex flex-wrap gap-4 font-mono text-xs">
                <span>Total: {stagedBatch.total_rows}</span>
                <span className="text-emerald-700 dark:text-emerald-400">Valid: {stagedBatch.valid_rows}</span>
                <span className="text-rose-700 dark:text-rose-400">Invalid: {stagedBatch.invalid_rows}</span>
                <span className="text-amber-700 dark:text-amber-400">Duplicate: {stagedBatch.duplicate_rows}</span>
              </div>
              <div className="max-h-56 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Ref / Account</th>
                      <th className="px-3 py-2 text-right">Parsed Amount</th>
                      <th className="px-3 py-2">Validation Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {stagedBatch.rows.map((r) => (
                      <tr key={r.row_number}>
                        <td className="px-3 py-1.5 font-mono">#{r.row_number}</td>
                        <td className="px-3 py-1.5">
                          <span className="font-mono">
                            {r.mapped_data?.reference_no} · {r.mapped_data?.account_code}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                          {r.mapped_data?.parsed_amount || r.mapped_data?.original_amount || '—'}
                        </td>
                        <td className="px-3 py-1.5">
                          <span
                            className={`font-mono font-semibold ${
                              r.status === 'VALID'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : r.status === 'DUPLICATE'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {r.status}
                          </span>
                          {r.errors.length > 0 ? (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400">{r.errors.join(' ')}</p>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </ModalDialog>
    </div>
  );
}
