import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Network, Plus, Power, Trash2, UserCheck} from 'lucide-react';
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
import type {
  OrganizationAssignmentRecord,
  OrganizationUnitRecord,
  OrganizationUnitType,
} from '@/src/types/operations';

interface OrgPayload {
  units: OrganizationUnitRecord[];
  assignments: OrganizationAssignmentRecord[];
}

export function OrganizationPage() {
  const {activeCompany, workspaceEpoch, user} = useAuth();
  const {locale} = useI18n();
  const {pushToast} = useToast();

  const [data, setData] = useState<OrgPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<string>('ALL');

  const [createOpen, setCreateOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [unitForm, setUnitForm] = useState({
    unit_type: 'DEPARTMENT' as OrganizationUnitType,
    code: '',
    name: '',
    parent_id: '',
    manager_name: '',
    effective_from: '2026-01-01',
    effective_to: '',
  });

  const [assignForm, setAssignForm] = useState({
    user_email: '',
    unit_id: '',
    assignment_role: 'Department Head',
    effective_from: '2026-01-01',
  });

  const canManage = hasPermission(activeCompany?.permissions, 'company.update');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiRequest<OrgPayload>('/api/ops/organization/units');
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load organization structure');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, workspaceEpoch]);

  const unitMap = useMemo(() => {
    const m = new Map<string, OrganizationUnitRecord>();
    data?.units.forEach((u) => m.set(u.id, u));
    return m;
  }, [data?.units]);

  const filteredUnits = useMemo(() => {
    if (!data) return [];
    if (filterType === 'ALL') return data.units;
    return data.units.filter((u) => u.unit_type === filterType);
  }, [data, filterType]);

  const handleCreateUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/ops/organization/units', {
        method: 'POST',
        body: JSON.stringify({
          unit_type: unitForm.unit_type,
          code: unitForm.code,
          name: unitForm.name,
          parent_id: unitForm.parent_id || null,
          manager_name: unitForm.manager_name || null,
          effective_from: unitForm.effective_from,
          effective_to: unitForm.effective_to || null,
        }),
      });
      setCreateOpen(false);
      setUnitForm({
        unit_type: 'DEPARTMENT',
        code: '',
        name: '',
        parent_id: '',
        manager_name: '',
        effective_from: '2026-01-01',
        effective_to: '',
      });
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Unit organisasi ditambahkan.' : 'Organization unit created.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (unit: OrganizationUnitRecord) => {
    try {
      await apiRequest(`/api/ops/organization/units/${unit.id}`, {
        method: 'PATCH',
        body: JSON.stringify({is_active: !unit.is_active}),
      });
      await loadData();
      pushToast({
        title: unit.is_active
          ? locale === 'id'
            ? 'Unit dinonaktifkan (historis tetap aman).'
            : 'Unit deactivated safely.'
          : locale === 'id'
            ? 'Unit diaktifkan kembali.'
            : 'Unit reactivated.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handleDeleteUnit = async (unit: OrganizationUnitRecord) => {
    try {
      await apiRequest(`/api/ops/organization/units/${unit.id}`, {method: 'DELETE'});
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Unit tidak terpakai dihapus.' : 'Unused unit deleted.',
        variant: 'success',
      });
    } catch (err) {
      pushToast({title: err instanceof Error ? err.message : 'Error', variant: 'error'});
    }
  };

  const handleAssignUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiRequest('/api/ops/organization/assignments', {
        method: 'POST',
        body: JSON.stringify(assignForm),
      });
      setAssignOpen(false);
      setAssignForm({
        user_email: '',
        unit_id: '',
        assignment_role: 'Department Head',
        effective_from: '2026-01-01',
      });
      await loadData();
      pushToast({
        title: locale === 'id' ? 'Penugasan user disimpan.' : 'Assignment saved.',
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
        title={locale === 'id' ? 'Gagal Memuat Struktur Organisasi' : 'Failed to Load Organization'}
        message={error || 'Unknown error'}
        onRetry={() => void loadData()}
      />
    );
  }

  const columns: Array<DataTableColumn<OrganizationUnitRecord>> = [
    {
      key: 'code',
      header: locale === 'id' ? 'Unit Organisasi' : 'Organization Unit',
      searchValue: (r) => `${r.code} ${r.name} ${r.unit_type}`,
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-slate-100">{r.name}</p>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {r.unit_type} · {r.code}
          </p>
        </div>
      ),
    },
    {
      key: 'parent',
      header: locale === 'id' ? 'Induk / Penanggung Jawab' : 'Parent / Manager',
      render: (r) => {
        const parent = r.parent_id ? unitMap.get(r.parent_id) : null;
        return (
          <div className="text-xs">
            <p className="text-slate-700 dark:text-slate-300">
              {parent ? `${parent.code} (${parent.name})` : 'ROOT'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {r.manager_name || '—'} · Eff. {r.effective_from}
            </p>
          </div>
        );
      },
    },
    {
      key: 'refs',
      header: locale === 'id' ? 'Referensi / Status' : 'Refs / Status',
      render: (r) => (
        <div className="font-mono text-xs">
          <span className={r.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
            {r.is_active ? 'ACTIVE' : 'INACTIVE'}
          </span>
          <span className="ml-2 text-slate-500">· {r.referenced_count} refs</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: locale === 'id' ? 'Aksi' : 'Actions',
      align: 'right',
      render: (r) =>
        canManage ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => void handleToggleActive(r)}>
              <Power className="h-3.5 w-3.5" />
              {r.is_active ? (locale === 'id' ? 'Nonaktifkan' : 'Deactivate') : 'Activate'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={r.referenced_count > 0}
              onClick={() => void handleDeleteUnit(r)}
              title={
                r.referenced_count > 0
                  ? 'Protected by referential integrity'
                  : 'Delete unused unit'
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">Read-only</span>
        ),
    },
  ];

  // Build simple indented hierarchy list
  const rootUnits = data.units.filter((u) => !u.parent_id);
  const childrenByParent = new Map<string, OrganizationUnitRecord[]>();
  data.units.forEach((u) => {
    if (u.parent_id) {
      const list = childrenByParent.get(u.parent_id) || [];
      list.push(u);
      childrenByParent.set(u.parent_id, list);
    }
  });

  const renderTreeNodes = (nodes: OrganizationUnitRecord[], depth = 0): React.ReactNode =>
    nodes.map((node) => (
      <div key={node.id} style={{paddingLeft: `${depth * 18}px`}} className="py-1">
        <div className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-800">
          <div>
            <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
              {node.code}
            </span>
            <span className="mx-2 text-slate-400">·</span>
            <span className="font-medium text-slate-900 dark:text-white">{node.name}</span>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            {node.unit_type} · {node.is_active ? 'ACTIVE' : 'INACTIVE'}
          </span>
        </div>
        {childrenByParent.has(node.id)
          ? renderTreeNodes(childrenByParent.get(node.id)!, depth + 1)
          : null}
      </div>
    ));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {locale === 'id' ? 'Struktur Organisasi & Pusat Pertanggungjawaban' : 'Organization Structure & Cost Centers'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {locale === 'id'
              ? 'Kelola Cabang, Business Unit, Divisi, Departemen, Cost Center, Profit Center, dan Proyek dengan validasi integritas referensial.'
              : 'Manage Branches, Business Units, Divisions, Departments, Cost/Profit Centers, and Projects with referential integrity protection.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={filterType} onChange={(e) => setFilterType(e.target.value)}>
            <option value="ALL">{locale === 'id' ? 'Semua Tipe Unit' : 'All Unit Types'}</option>
            <option value="BUSINESS_UNIT">BUSINESS_UNIT</option>
            <option value="BRANCH">BRANCH</option>
            <option value="DIVISION">DIVISION</option>
            <option value="DEPARTMENT">DEPARTMENT</option>
            <option value="COST_CENTER">COST_CENTER</option>
            <option value="PROFIT_CENTER">PROFIT_CENTER</option>
            <option value="PROJECT">PROJECT</option>
          </Select>
          {canManage ? (
            <>
              <Button variant="outline" onClick={() => setAssignOpen(true)}>
                <UserCheck className="h-4 w-4" />
                {locale === 'id' ? 'Tugaskan User' : 'Assign User'}
              </Button>
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                {locale === 'id' ? 'Tambah Unit' : 'Add Unit'}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {locale === 'id' ? 'Daftar Unit Organisasi' : 'Organization Units'}
          </h2>
        </CardHeader>
        <CardContent>
          <DataTable
            data={filteredUnits}
            columns={columns}
            getRowKey={(r) => r.id}
            density={user?.table_density || 'compact'}
            pageSize={10}
          />
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Network className="h-4 w-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {locale === 'id' ? 'Visualisasi Hierarki Organisasi' : 'Organization Hierarchy Tree'}
              </h2>
            </div>
          </CardHeader>
          <CardContent className="space-y-1">
            {rootUnits.length === 0 ? (
              <p className="text-xs text-slate-500">{locale === 'id' ? 'Belum ada unit.' : 'No units yet.'}</p>
            ) : (
              renderTreeNodes(rootUnits)
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'id' ? 'Penugasan User ke Unit' : 'User-to-Unit Assignments'}
            </h2>
          </CardHeader>
          <CardContent>
            <DataTable
              data={data.assignments}
              columns={[
                {
                  key: 'email',
                  header: 'User',
                  render: (r) => (
                    <div>
                      <p className="font-medium">{r.user_email}</p>
                      <p className="text-[11px] text-slate-500">{r.assignment_role}</p>
                    </div>
                  ),
                },
                {
                  key: 'unit',
                  header: 'Unit',
                  render: (r) => (
                    <span className="font-mono text-xs">
                      {r.unit_name} ({r.unit_type})
                    </span>
                  ),
                },
                {
                  key: 'eff',
                  header: 'Effective',
                  render: (r) => <span className="font-mono text-xs">{r.effective_from}</span>,
                },
              ]}
              getRowKey={(r) => r.id}
              density={user?.table_density || 'compact'}
              searchable={false}
              pageSize={6}
            />
          </CardContent>
        </Card>
      </div>

      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={locale === 'id' ? 'Tambah Unit Organisasi' : 'Create Organization Unit'}
      >
        <form onSubmit={(e) => void handleCreateUnit(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="org-type" label="Unit Type" required>
              <Select
                id="org-type"
                value={unitForm.unit_type}
                onChange={(e) =>
                  setUnitForm((f) => ({...f, unit_type: e.target.value as OrganizationUnitType}))
                }
              >
                <option value="BUSINESS_UNIT">BUSINESS_UNIT</option>
                <option value="BRANCH">BRANCH</option>
                <option value="DIVISION">DIVISION</option>
                <option value="DEPARTMENT">DEPARTMENT</option>
                <option value="COST_CENTER">COST_CENTER</option>
                <option value="PROFIT_CENTER">PROFIT_CENTER</option>
                <option value="PROJECT">PROJECT</option>
              </Select>
            </FormField>
            <FormField id="org-code" label="Code" required>
              <Input
                id="org-code"
                value={unitForm.code}
                onChange={(e) => setUnitForm((f) => ({...f, code: e.target.value}))}
                placeholder="DEPT-IT"
                required
              />
            </FormField>
          </div>
          <FormField id="org-name" label="Unit Name" required>
            <Input
              id="org-name"
              value={unitForm.name}
              onChange={(e) => setUnitForm((f) => ({...f, name: e.target.value}))}
              placeholder="Information Technology"
              required
            />
          </FormField>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="org-parent" label="Parent Unit">
              <Select
                id="org-parent"
                value={unitForm.parent_id}
                onChange={(e) => setUnitForm((f) => ({...f, parent_id: e.target.value}))}
              >
                <option value="">None (Root)</option>
                {data.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="org-mgr" label="Manager">
              <Input
                id="org-mgr"
                value={unitForm.manager_name}
                onChange={(e) => setUnitForm((f) => ({...f, manager_name: e.target.value}))}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="org-eff" label="Effective From" required>
              <Input
                id="org-eff"
                type="date"
                value={unitForm.effective_from}
                onChange={(e) => setUnitForm((f) => ({...f, effective_from: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="org-effto" label="Effective To">
              <Input
                id="org-effto"
                type="date"
                value={unitForm.effective_to}
                onChange={(e) => setUnitForm((f) => ({...f, effective_to: e.target.value}))}
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              {locale === 'id' ? 'Batal' : 'Cancel'}
            </Button>
            <Button type="submit" loading={submitting}>
              {locale === 'id' ? 'Simpan Unit' : 'Save Unit'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title={locale === 'id' ? 'Tugaskan User ke Unit Organisasi' : 'Assign User to Organization Unit'}
      >
        <form onSubmit={(e) => void handleAssignUser(e)} className="space-y-4">
          <FormField id="as-email" label="User Email" required>
            <Input
              id="as-email"
              type="email"
              value={assignForm.user_email}
              onChange={(e) => setAssignForm((f) => ({...f, user_email: e.target.value}))}
              required
            />
          </FormField>
          <FormField id="as-unit" label="Organization Unit" required>
            <Select
              id="as-unit"
              value={assignForm.unit_id}
              onChange={(e) => setAssignForm((f) => ({...f, unit_id: e.target.value}))}
              required
            >
              <option value="">Select unit...</option>
              {data.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code} — {u.name} ({u.unit_type})
                </option>
              ))}
            </Select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="as-role" label="Assignment Role" required>
              <Input
                id="as-role"
                value={assignForm.assignment_role}
                onChange={(e) => setAssignForm((f) => ({...f, assignment_role: e.target.value}))}
                required
              />
            </FormField>
            <FormField id="as-date" label="Effective From" required>
              <Input
                id="as-date"
                type="date"
                value={assignForm.effective_from}
                onChange={(e) => setAssignForm((f) => ({...f, effective_from: e.target.value}))}
                required
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setAssignOpen(false)}>
              {locale === 'id' ? 'Batal' : 'Cancel'}
            </Button>
            <Button type="submit" loading={submitting}>
              {locale === 'id' ? 'Simpan Penugasan' : 'Assign'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
