import {describe, expect, it} from 'vitest';
import {assertPermission, hasAnyPermission, hasPermission} from '@/src/lib/authorization/permissions';
import {AppError} from '@/src/lib/errors/app-error';
import {
  loginSchema,
  profileUpdateSchema,
  registerSchema,
  switchCompanySchema,
} from '@/src/lib/validation/auth';

describe('Validation Schemas & RBAC Helpers', () => {
  it('validates login credentials strictly', () => {
    expect(loginSchema.safeParse({email: 'cfo@finova.co.id', password: 'password123'}).success).toBe(true);
    expect(loginSchema.safeParse({email: 'not-an-email', password: 'password123'}).success).toBe(false);
    expect(loginSchema.safeParse({email: 'cfo@finova.co.id', password: 'short'}).success).toBe(false);
  });

  it('validates atomic company registration payload', () => {
    const valid = registerSchema.safeParse({
      full_name: 'Nadia Kusuma',
      email: 'nadia@nusantara.co.id',
      password: 'SecurePassword123',
      company_name: 'PT Nusantara Finansia',
      company_code: 'NKF-01',
      base_currency: 'IDR',
      default_locale: 'id',
    });
    expect(valid.success).toBe(true);

    const badCode = registerSchema.safeParse({
      full_name: 'Nadia Kusuma',
      email: 'nadia@nusantara.co.id',
      password: 'SecurePassword123',
      company_name: 'PT Nusantara Finansia',
      company_code: 'nkf 01!',
      base_currency: 'IDR',
      default_locale: 'id',
    });
    expect(badCode.success).toBe(false);
  });

  it('validates company switch UUID and profile preferences', () => {
    expect(
      switchCompanySchema.safeParse({company_id: '22222222-2222-4222-8222-222222222201'}).success,
    ).toBe(true);
    expect(switchCompanySchema.safeParse({company_id: 'not-a-uuid'}).success).toBe(false);
    expect(
      profileUpdateSchema.safeParse({preferred_locale: 'en', preferred_theme: 'dark'}).success,
    ).toBe(true);
  });

  it('enforces RBAC permission assertions', () => {
    const granted = ['company.read', 'budget.read', 'budget.create'];
    expect(hasPermission(granted, 'budget.create')).toBe(true);
    expect(hasPermission(granted, 'budget.approve')).toBe(false);
    expect(hasPermission(granted, null)).toBe(true);
    expect(hasAnyPermission(granted, ['budget.approve', 'budget.read'])).toBe(true);

    expect(() => assertPermission(granted, 'budget.publish')).toThrowError(AppError);
  });
});
