import {z} from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid'),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter'),
});

export const registerSchema = z.object({
  full_name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120),
  email: z.string().trim().email('Format email tidak valid'),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter').max(128),
  company_name: z.string().trim().min(2, 'Nama perusahaan minimal 2 karakter').max(150),
  company_code: z
    .string()
    .trim()
    .min(3, 'Kode perusahaan minimal 3 karakter')
    .max(24)
    .regex(/^[A-Z0-9_-]+$/, 'Gunakan huruf kapital, angka, tanda hubung (-), atau garis bawah (_)'),
  base_currency: z
    .string()
    .trim()
    .length(3, 'Mata uang dasar harus 3 huruf ISO (contoh: IDR)')
    .regex(/^[A-Z]{3}$/, 'Gunakan kode mata uang ISO 3 huruf kapital'),
  default_locale: z.enum(['id', 'en']),
});

export const switchCompanySchema = z.object({
  company_id: z.string().uuid('company_id harus berupa UUID valid'),
});

export const profileUpdateSchema = z.object({
  full_name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120).optional(),
  preferred_locale: z.enum(['id', 'en']).optional(),
  preferred_theme: z.enum(['light', 'dark']).optional(),
  table_density: z.enum(['compact', 'comfortable']).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type SwitchCompanyInput = z.infer<typeof switchCompanySchema>;
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
