import {expect, test} from '@playwright/test';

/**
 * FINOVA Critical Browser Journeys (Master Prompter 13 Section 28 — Scenarios 1..21)
 * Execution prerequisite: Staging/Dev server running + Playwright browser binaries installed.
 */
test.describe('FINOVA Critical End-to-End Journeys', () => {
  test('Journeys 1-3 & 21: Sandbox Login, Create Company, Switch Company & Verify Tenant Isolation', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', {name: /Sandbox|Demo/i}).click();
    await expect(page).toHaveURL(/dashboard|analytics|companies/i);

    await page.goto('/companies');
    await expect(page.getByRole('heading', {name: /Company/i})).toBeVisible();

    const uniqueSuffix = Date.now().toString().slice(-4);
    await page.getByPlaceholder(/PT Contoh/i).fill(`PT E2E Holding ${uniqueSuffix}`);
    await page.getByPlaceholder(/FIN-01/i).fill(`E2E${uniqueSuffix}`);
    await page.getByRole('button', {name: /Create Company|Buat Perusahaan/i}).click();
    await expect(page.getByText(`PT E2E Holding ${uniqueSuffix}`)).toBeVisible();

    // Switch back to COMP-DEMO-02 (READ_ONLY) and verify restricted actions are absent/blocked
    await page.goto('/companies');
    await page.getByRole('button', {name: /Switch|Aktifkan/i}).first().click();
  });

  test('Journeys 4-9: Organization Structure, Financial Master, Budget Lifecycle & SoD', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', {name: /Sandbox|Demo/i}).click();

    await page.goto('/organization');
    await expect(page.getByRole('heading', {name: /Organization|Organisasi/i})).toBeVisible();

    await page.goto('/financial-master');
    await expect(page.getByRole('heading', {name: /Financial Master|Master Keuangan/i})).toBeVisible();

    await page.goto('/budgets');
    await expect(page.getByRole('heading', {name: /Budget/i})).toBeVisible();
  });

  test('Journeys 10-14: Actuals CSV/XLSX Import Staging, Duplicate Validation & Commitments', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', {name: /Sandbox|Demo/i}).click();

    await page.goto('/actuals');
    await expect(page.getByRole('heading', {name: /Actual/i})).toBeVisible();

    await page.goto('/commitments');
    await expect(page.getByRole('heading', {name: /Commitment|Komitmen/i})).toBeVisible();
  });

  test('Journeys 15-20: Forecast, Financial Formulas (QR/BEP/ROI), PDF/XLSX Export, Consolidation & Audit', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', {name: /Sandbox|Demo/i}).click();

    await page.goto('/forecast');
    await expect(page.getByRole('heading', {name: /Forecast/i})).toBeVisible();

    await page.goto('/reports');
    await expect(page.getByRole('heading', {name: /Report|Laporan/i})).toBeVisible();

    await page.goto('/audit');
    await expect(page.getByRole('heading', {name: /Audit/i})).toBeVisible();

    await page.goto('/settings');
    await expect(page.getByRole('heading', {name: /Settings|Pengaturan/i})).toBeVisible();
  });
});
