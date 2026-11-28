import {AppError} from '@/src/lib/errors/app-error';

/**
 * Exact 28 global permissions aligned 1:1 with supabase/seed/0001_reference_data.sql
 */
export const FINOVA_PERMISSIONS = [
  'company.read',
  'company.update',
  'member.invite',
  'member.manage',
  'budget.read',
  'budget.create',
  'budget.update',
  'budget.submit',
  'budget.approve',
  'budget.publish',
  'budget.lock',
  'budget.transfer',
  'actual.read',
  'actual.import',
  'actual.adjust',
  'actual.reconcile',
  'commitment.read',
  'commitment.create',
  'commitment.release',
  'forecast.read',
  'forecast.create',
  'report.read',
  'report.export',
  'intelligence.read',
  'intelligence.manage',
  'audit.read',
  'payroll.detail.read',
  'platform.manage',
] as const;

export type FinovaPermission = (typeof FINOVA_PERMISSIONS)[number];

export function hasPermission(
  grantedPermissions: readonly string[] | undefined | null,
  required: string | null,
): boolean {
  if (!required) {
    return true;
  }
  if (!grantedPermissions || grantedPermissions.length === 0) {
    return false;
  }
  return grantedPermissions.includes(required);
}

export function hasAnyPermission(
  grantedPermissions: readonly string[] | undefined | null,
  requiredList: readonly string[],
): boolean {
  if (requiredList.length === 0) {
    return true;
  }
  if (!grantedPermissions || grantedPermissions.length === 0) {
    return false;
  }
  return requiredList.some((perm) => grantedPermissions.includes(perm));
}

export function assertPermission(
  grantedPermissions: readonly string[] | undefined | null,
  required: string,
): void {
  if (!hasPermission(grantedPermissions, required)) {
    throw new AppError(
      'FORBIDDEN',
      `Akses ditolak: izin '${required}' diperlukan untuk operasi ini.`,
      403,
    );
  }
}
