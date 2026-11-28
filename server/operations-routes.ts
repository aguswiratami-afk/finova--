import {Router, type NextFunction, type Request, type Response} from 'express';
import {z} from 'zod';
import {assertPermission} from '../src/lib/authorization/permissions.ts';
import {
  computeBreakEvenPoint,
  computeQuickRatio,
  computeRoi,
} from '../src/lib/analytics/financial-formulas.ts';
import {AppError} from '../src/lib/errors/app-error.ts';
import {
  addBudgetLineSchema,
  budgetTransferSchema,
  budgetTransitionSchema,
  cancelCommitmentSchema,
  createAccountSchema,
  createActualSchema,
  createBudgetVersionSchema,
  createCommitmentSchema,
  createCompanySchema,
  createConsolidationGroupSchema,
  createEliminationEntrySchema,
  createExchangeRateSchema,
  createOrgAssignmentSchema,
  createOrgUnitSchema,
  formulaEvalSchema,
  inviteMemberSchema,
  realizeCommitmentSchema,
  reverseActualSchema,
  transitionEliminationSchema,
  updateCompanySchema,
  updateFiscalPeriodStatusSchema,
  updateOrgUnitSchema,
  updateSettingsSchema,
} from '../src/lib/validation/operations.ts';
import type {CompanyMembershipSummary, UserProfile} from '../src/types/domain.ts';
import {analyticsService} from './analytics-service.ts';
import {authStore} from './auth-store.ts';
import {
  buildPdfReportBuffer,
  buildXlsxReportBuffer,
  remapStagedImportBatch,
  stageActualImportFile,
} from './import-export-service.ts';
import {opsMetrics} from './observability.ts';
import {operationsStore} from './operations-store.ts';
import {rateLimiter} from './rate-limiter.ts';

export interface ResolvedTenantSession {
  sid: string;
  authMode: 'supabase' | 'sandbox';
  supabaseAccessToken?: string;
  user: UserProfile;
  memberships: CompanyMembershipSummary[];
  activeCompany: CompanyMembershipSummary | null;
  companyCookieInvalid: boolean;
}

function parseOrThrow<T>(schema: z.ZodType<T>, body: unknown, message: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'VALIDATION_ERROR',
      message,
      400,
      parsed.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

const stageImportPayloadSchema = z.object({
  file_name: z.string().trim().min(3).max(180),
  file_content_base64: z.string().optional(),
  csv_text: z.string().optional(),
  number_locale: z.enum(['id-ID', 'en-US']).optional(),
  column_mapping: z.record(z.string(), z.string()).optional(),
});

const remapImportPayloadSchema = z.object({
  number_locale: z.enum(['id-ID', 'en-US']).optional(),
  column_mapping: z.record(z.string(), z.string()).optional(),
});

export function createOperationsRouter(
  resolveTenantContext: (req: Request) => Promise<ResolvedTenantSession>,
) {
  const router = Router();

  // ==================== COMPANIES & MEMBERSHIPS ====================
  router.get('/ops/companies', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.read');

      const companies = authStore.listAccessibleCompaniesForUser(resolved.user.id);
      const members = authStore.listMembersForCompany(activeCompany.company_id);
      const invitations = authStore.listInvitationsForCompany(activeCompany.company_id);

      res.json({
        ok: true,
        data: {
          companies,
          active_company_id: activeCompany.company_id,
          active_company_members: members,
          active_company_invitations: invitations,
        },
        meta: {request_id: ctx.requestId},
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/ops/companies', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.read');

      const input = parseOrThrow(createCompanySchema, req.body, 'Data pembuatan perusahaan tidak valid.');
      const created = authStore.createAdditionalCompanyForUser(resolved.user.id, input);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: created.id,
        action: 'company.create',
        outcome: 'SUCCESS',
        detail: `Created company ${created.company_code} (${created.base_currency})`,
      });

      res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.patch('/ops/companies/:id', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const targetCompanyId = String(req.params.id || '');
      const membership = resolved.memberships.find((m) => m.company_id === targetCompanyId);
      const accessible = authStore
        .listAccessibleCompaniesForUser(resolved.user.id)
        .find((c) => c.company_id === targetCompanyId);

      if (!membership && !accessible) {
        throw new AppError(
          'TENANT_ACCESS_DENIED',
          'Akses lintas perusahaan ditolak: Anda bukan anggota perusahaan target.',
          403,
        );
      }

      const perms = membership?.permissions || accessible?.permissions || [];
      assertPermission(perms, 'company.update');

      const patch = parseOrThrow(updateCompanySchema, req.body, 'Pembaruan profil perusahaan tidak valid.');
      const updated = authStore.updateCompanyRecord(targetCompanyId, patch);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: targetCompanyId,
        action: 'company.update',
        outcome: 'SUCCESS',
        detail: `Updated company ${updated.company_code} (status=${updated.status})`,
      });

      res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ops/companies/:id/invitations',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const targetCompanyId = String(req.params.id || '');
        const membership = resolved.memberships.find((m) => m.company_id === targetCompanyId);
        if (!membership) {
          throw new AppError('TENANT_ACCESS_DENIED', 'Akses lintas perusahaan ditolak.', 403);
        }
        assertPermission(membership.permissions, 'member.invite');

        const input = parseOrThrow(inviteMemberSchema, req.body, 'Data undangan anggota tidak valid.');
        const invitation = authStore.createInvitation(
          targetCompanyId,
          resolved.user.id,
          input.email,
          input.role_code,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: targetCompanyId,
          action: 'company.member_invite',
          outcome: 'SUCCESS',
          detail: `Invited ${invitation.email} as ${invitation.role_code}`,
        });

        res.status(201).json({ok: true, data: invitation, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== ORGANIZATION STRUCTURE ====================
  router.get('/ops/organization/units', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.read');

      const data = operationsStore.listOrganizationUnits(activeCompany.company_id);
      res.json({ok: true, data, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post('/ops/organization/units', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.update');

      const input = parseOrThrow(createOrgUnitSchema, req.body, 'Data unit organisasi tidak valid.');
      const created = operationsStore.createOrganizationUnit(activeCompany.company_id, input);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'organization.unit_create',
        outcome: 'SUCCESS',
        detail: `Created ${created.unit_type} ${created.code}`,
      });

      res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/ops/organization/units/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'company.update');

        const patch = parseOrThrow(updateOrgUnitSchema, req.body, 'Pembaruan unit organisasi tidak valid.');
        const updated = operationsStore.updateOrganizationUnit(
          activeCompany.company_id,
          String(req.params.id || ''),
          patch,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'organization.unit_update',
          outcome: 'SUCCESS',
          detail: `Updated ${updated.unit_type} ${updated.code} (active=${updated.is_active})`,
        });

        res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/ops/organization/units/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'company.update');

        const unitId = String(req.params.id || '');
        operationsStore.deleteOrganizationUnit(activeCompany.company_id, unitId);

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'organization.unit_delete',
          outcome: 'SUCCESS',
          detail: `Deleted unused organization unit ${unitId}`,
        });

        res.json({ok: true, data: {deleted: true}, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/organization/assignments',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'company.update');

        const input = parseOrThrow(
          createOrgAssignmentSchema,
          req.body,
          'Data penugasan unit organisasi tidak valid.',
        );
        const created = operationsStore.createOrganizationAssignment(activeCompany.company_id, input);

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'organization.assignment_create',
          outcome: 'SUCCESS',
          detail: `Assigned ${created.user_email} to ${created.unit_name}`,
        });

        res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== FINANCIAL MASTER DATA ====================
  router.get('/ops/financial-master', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.read');

      const data = operationsStore.listFinancialMaster(activeCompany.company_id);
      res.json({ok: true, data, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ops/financial-master/accounts',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'company.update');

        const input = parseOrThrow(createAccountSchema, req.body, 'Data akun COA tidak valid.');
        const created = operationsStore.createChartAccount(activeCompany.company_id, input);

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'financial_master.coa_create',
          outcome: 'SUCCESS',
          detail: `Created COA account ${created.account_code} (${created.category})`,
        });

        res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/ops/financial-master/accounts/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'company.update');

        const accountId = String(req.params.id || '');
        operationsStore.deleteChartAccount(activeCompany.company_id, accountId);

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'financial_master.coa_delete',
          outcome: 'SUCCESS',
          detail: `Deleted unused COA account ${accountId}`,
        });

        res.json({ok: true, data: {deleted: true}, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/ops/financial-master/periods/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'budget.lock');

        const input = parseOrThrow(
          updateFiscalPeriodStatusSchema,
          req.body,
          'Status periode fiskal tidak valid.',
        );
        const updated = operationsStore.updateFiscalPeriodStatus(
          activeCompany.company_id,
          String(req.params.id || ''),
          input.status,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'financial_master.period_status',
          outcome: 'SUCCESS',
          detail: `Period ${updated.period_code} set to ${updated.status}`,
        });

        res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/financial-master/exchange-rates',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'company.update');

        const input = parseOrThrow(createExchangeRateSchema, req.body, 'Data kurs mata uang tidak valid.');
        const created = operationsStore.createExchangeRate(activeCompany.company_id, input);

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'financial_master.fx_create',
          outcome: 'SUCCESS',
          detail: `Added ${created.rate_type} FX rate ${created.from_currency}/${created.to_currency}`,
        });

        res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== BUDGET LIFECYCLE & CONTROL ====================
  router.get('/ops/budgets', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'budget.read');

      const versions = operationsStore.listBudgetVersions(activeCompany.company_id);
      res.json({ok: true, data: {versions}, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post('/ops/budgets', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'budget.create');

      const input = parseOrThrow(createBudgetVersionSchema, req.body, 'Data versi anggaran tidak valid.');
      const created = operationsStore.createBudgetVersion(
        activeCompany.company_id,
        {userId: resolved.user.id, email: resolved.user.email},
        input,
      );

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'budget.version_create',
        outcome: 'SUCCESS',
        detail: `Created draft budget ${created.version_code}`,
      });

      res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post('/ops/budgets/:id/lines', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'budget.update');

      const input = parseOrThrow(addBudgetLineSchema, req.body, 'Data baris anggaran tidak valid.');
      const line = operationsStore.addBudgetLine(
        activeCompany.company_id,
        String(req.params.id || ''),
        input,
      );

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'budget.line_add',
        outcome: 'SUCCESS',
        detail: `Added budget line ${line.account_code} (${line.fiscal_period})`,
      });

      res.status(201).json({ok: true, data: line, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ops/budgets/:id/transition',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      let actorUserId: string | null = null;
      let scopedCompanyId: string | null = null;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        actorUserId = resolved.user.id;
        scopedCompanyId = activeCompany.company_id;
        const input = parseOrThrow(budgetTransitionSchema, req.body, 'Transisi anggaran tidak valid.');

        const updated = operationsStore.transitionBudgetVersion(
          activeCompany.company_id,
          String(req.params.id || ''),
          {
            userId: resolved.user.id,
            email: resolved.user.email,
            permissions: activeCompany.permissions,
          },
          input.action,
          input.reason,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: `budget.transition.${input.action.toLowerCase()}`,
          outcome: 'SUCCESS',
          detail: `Budget ${updated.version_code} -> ${updated.status}`,
        });

        res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
      } catch (err) {
        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: actorUserId,
          company_id: scopedCompanyId,
          action: 'budget.transition',
          outcome: 'DENIED',
          detail: err instanceof Error ? err.message : 'Budget transition failed',
        });
        next(err);
      }
    },
  );

  router.post(
    '/ops/budgets/:id/revision',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'budget.create');

        const revision = operationsStore.createBudgetRevision(
          activeCompany.company_id,
          String(req.params.id || ''),
          {userId: resolved.user.id, email: resolved.user.email},
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'budget.revision_create',
          outcome: 'SUCCESS',
          detail: `Created budget revision ${revision.version_code}`,
        });

        res.status(201).json({ok: true, data: revision, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/budgets/:id/transfer',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'budget.update');

        const input = parseOrThrow(budgetTransferSchema, req.body, 'Parameter transfer anggaran tidak valid.');
        const result = operationsStore.transferBudget(
          activeCompany.company_id,
          String(req.params.id || ''),
          {userId: resolved.user.id, email: resolved.user.email},
          input,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'budget.transfer',
          outcome: 'SUCCESS',
          detail: `Executed atomic transfer on ${result.version.version_code}`,
        });

        res.status(201).json({ok: true, data: result, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== ACTUALS & STAGING IMPORT ENGINE ====================
  router.get('/ops/actuals', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'actual.read');

      const data = operationsStore.listActuals(activeCompany.company_id);
      res.json({ok: true, data, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post('/ops/actuals', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'actual.adjust');

      const input = parseOrThrow(createActualSchema, req.body, 'Data transaksi aktual tidak valid.');
      const created = operationsStore.createManualActual(
        activeCompany.company_id,
        resolved.user.id,
        input,
      );

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'actual.manual_create',
        outcome: 'SUCCESS',
        detail: `Posted actual ${created.reference_no} (${created.account_code}, ${created.fiscal_period})`,
      });

      res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ops/actuals/:id/reconcile',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'actual.reconcile');

        const updated = operationsStore.reconcileActualTransaction(
          activeCompany.company_id,
          String(req.params.id || ''),
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'actual.reconcile',
          outcome: 'SUCCESS',
          detail: `Reconciled actual ${updated.reference_no}`,
        });

        res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/actuals/:id/reverse',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'actual.adjust');

        const input = parseOrThrow(reverseActualSchema, req.body, 'Alasan pembatalan transaksi tidak valid.');
        const result = operationsStore.reverseActualTransaction(
          activeCompany.company_id,
          String(req.params.id || ''),
          resolved.user.id,
          input.reason,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'actual.reverse',
          outcome: 'SUCCESS',
          detail: `Reversed actual ${result.original.reference_no}`,
        });

        res.json({ok: true, data: result, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/actuals/import/stage',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'actual.import');

        await rateLimiter.checkOrThrow(`${resolved.user.id}:${activeCompany.company_id}`, {
          routeKey: 'actual_import_stage',
          maxRequests: 25,
          windowMs: 60_000,
        });

        const input = parseOrThrow(
          stageImportPayloadSchema,
          req.body,
          'Payload unggahan file impor tidak valid.',
        );

        const batch = await stageActualImportFile({
          companyId: activeCompany.company_id,
          actorUserId: resolved.user.id,
          fileName: input.file_name,
          fileContentBase64: input.file_content_base64,
          csvText: input.csv_text,
          numberLocale: input.number_locale,
          columnMapping: input.column_mapping,
        });

        opsMetrics.recordImportOutcome(true);
        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'actual.import_stage',
          outcome: 'SUCCESS',
          detail: `Staged ${batch.file_type} import '${batch.file_name}' (valid=${batch.valid_rows}, invalid=${batch.invalid_rows}, dup=${batch.duplicate_rows})`,
        });

        res.status(201).json({ok: true, data: batch, meta: {request_id: ctx.requestId}});
      } catch (err) {
        opsMetrics.recordImportOutcome(false);
        next(err);
      }
    },
  );

  router.post(
    '/ops/actuals/import/:batchId/remap',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'actual.import');

        const input = parseOrThrow(
          remapImportPayloadSchema,
          req.body,
          'Pemetaan kolom impor tidak valid.',
        );
        const batch = remapStagedImportBatch({
          companyId: activeCompany.company_id,
          batchId: String(req.params.batchId || ''),
          numberLocale: input.number_locale,
          columnMapping: input.column_mapping,
        });

        res.json({ok: true, data: batch, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/actuals/import/:batchId/commit',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'actual.import');

        const result = operationsStore.commitImportBatch(
          activeCompany.company_id,
          String(req.params.batchId || ''),
          resolved.user.id,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'actual.import_commit',
          outcome: 'SUCCESS',
          detail: `Committed batch ${result.batch.file_name} (${result.committed_count} transactions)`,
        });

        res.json({ok: true, data: result, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/actuals/import/:batchId/cancel',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'actual.import');

        const batch = operationsStore.cancelImportBatch(
          activeCompany.company_id,
          String(req.params.batchId || ''),
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'actual.import_cancel',
          outcome: 'SUCCESS',
          detail: `Cancelled import batch ${batch.file_name}`,
        });

        res.json({ok: true, data: batch, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== COMMITMENTS ====================
  router.get('/ops/commitments', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'commitment.read');

      const commitments = operationsStore.listCommitments(activeCompany.company_id);
      res.json({ok: true, data: {commitments}, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post('/ops/commitments', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'commitment.create');

      const input = parseOrThrow(createCommitmentSchema, req.body, 'Data komitmen PO/Kontrak tidak valid.');
      const result = operationsStore.createCommitment(activeCompany.company_id, input);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'commitment.create',
        outcome: 'SUCCESS',
        detail: `Created ${result.commitment.reference_type} ${result.commitment.reference_no}`,
      });

      res.status(201).json({ok: true, data: result, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ops/commitments/:id/realize',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'commitment.release');

        const input = parseOrThrow(
          realizeCommitmentSchema,
          req.body,
          'Data realisasi komitmen tidak valid.',
        );
        const result = operationsStore.realizeCommitment(
          activeCompany.company_id,
          String(req.params.id || ''),
          resolved.user.id,
          input.realize_amount,
          input.actual_reference_no,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'commitment.realize',
          outcome: 'SUCCESS',
          detail: `Realized ${result.commitment.reference_no} -> ${result.commitment.status}`,
        });

        res.json({ok: true, data: result, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/ops/commitments/:id/cancel',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'commitment.release');

        const input = parseOrThrow(
          cancelCommitmentSchema,
          req.body,
          'Data pembatalan komitmen tidak valid.',
        );
        const updated = operationsStore.cancelCommitment(
          activeCompany.company_id,
          String(req.params.id || ''),
          input.cancel_amount,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'commitment.cancel',
          outcome: 'SUCCESS',
          detail: `Cancelled commitment ${updated.reference_no}: ${input.reason}`,
        });

        res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== AUDIT TRAIL ====================
  router.get('/ops/audit', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'audit.read');

      let logs = authStore.getAuditEventsForCompany(activeCompany.company_id);
      const actionFilter = req.query.action ? String(req.query.action).toLowerCase() : '';
      const outcomeFilter = req.query.outcome ? String(req.query.outcome).toUpperCase() : '';
      if (actionFilter) {
        logs = logs.filter((l) => l.action.toLowerCase().includes(actionFilter));
      }
      if (outcomeFilter && outcomeFilter !== 'ALL') {
        logs = logs.filter((l) => l.outcome === outcomeFilter);
      }

      res.json({ok: true, data: {logs}, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  // ==================== COMPANY & PLATFORM SETTINGS ====================
  router.get('/ops/settings', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.read');

      const companySettings = operationsStore.getCompanySettings(activeCompany.company_id);
      const platformSettings = operationsStore.getPlatformSettings();

      res.json({
        ok: true,
        data: {
          company_settings: companySettings,
          platform_settings: resolved.user.is_platform_admin ? platformSettings : null,
          is_platform_admin: resolved.user.is_platform_admin,
        },
        meta: {request_id: ctx.requestId},
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/ops/settings', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'company.update');

      const patch = parseOrThrow(updateSettingsSchema, req.body, 'Pengaturan kebijakan perusahaan tidak valid.');
      const updated = operationsStore.updateCompanySettings(activeCompany.company_id, patch);

      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'settings.company_update',
        outcome: 'SUCCESS',
        detail: `Updated policies (overbudget=${updated.overbudget_policy}, sod=${updated.require_sod_maker_checker})`,
      });

      res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
    } catch (err) {
      next(err);
    }
  });

  // ==================== CONSOLIDATION & INTERCOMPANY ELIMINATION ====================
  router.get(
    '/analytics/consolidation/groups',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'report.read');

        const accessible = new Set(
          authStore.listAccessibleCompaniesForUser(resolved.user.id).map((c) => c.company_id),
        );
        const groups = operationsStore.listConsolidationGroupsForUser(accessible);
        res.json({ok: true, data: {groups}, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/analytics/consolidation/groups',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'report.read');
        assertPermission(activeCompany.permissions, 'company.update');

        const accessible = new Set(
          authStore.listAccessibleCompaniesForUser(resolved.user.id).map((c) => c.company_id),
        );
        const input = parseOrThrow(
          createConsolidationGroupSchema,
          req.body,
          'Parameter grup konsolidasi tidak valid.',
        );
        const created = operationsStore.createConsolidationGroup(accessible, input);

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'consolidation.group_create',
          outcome: 'SUCCESS',
          detail: `Created consolidation group ${created.group_code}`,
        });

        res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/analytics/consolidation/eliminations',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'budget.approve');

        const accessible = new Set(
          authStore.listAccessibleCompaniesForUser(resolved.user.id).map((c) => c.company_id),
        );
        const input = parseOrThrow(
          createEliminationEntrySchema,
          req.body,
          'Data entri eliminasi antarperusahaan tidak valid.',
        );
        const created = operationsStore.createEliminationEntry(accessible, input);

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: 'consolidation.elimination_create',
          outcome: 'SUCCESS',
          detail: `Identified elimination ${created.reference_tx_id} (${created.seller_company_code} -> ${created.buyer_company_code})`,
        });

        res.status(201).json({ok: true, data: created, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/analytics/consolidation/eliminations/:id/transition',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'budget.approve');

        const accessible = new Set(
          authStore.listAccessibleCompaniesForUser(resolved.user.id).map((c) => c.company_id),
        );
        const input = parseOrThrow(
          transitionEliminationSchema,
          req.body,
          'Transisi status eliminasi tidak valid.',
        );
        const updated = operationsStore.transitionEliminationEntry(
          accessible,
          String(req.params.id || ''),
          resolved.user.id,
          input.action,
          input.reason,
        );

        authStore.recordAudit({
          request_id: ctx.requestId,
          correlation_id: ctx.correlationId,
          actor_user_id: resolved.user.id,
          company_id: activeCompany.company_id,
          action: `consolidation.elimination.${input.action.toLowerCase()}`,
          outcome: 'SUCCESS',
          detail: `Elimination ${updated.reference_tx_id} -> ${updated.status}`,
        });

        res.json({ok: true, data: updated, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/analytics/consolidation/report',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'report.read');

        const accessible = new Set(
          authStore.listAccessibleCompaniesForUser(resolved.user.id).map((c) => c.company_id),
        );
        const groups = operationsStore.listConsolidationGroupsForUser(accessible);
        const groupId = req.query.group_id ? String(req.query.group_id) : groups[0]?.id || '';
        const period = req.query.reporting_period ? String(req.query.reporting_period) : '2026-06';

        if (!groupId) {
          throw new AppError(
            'NOT_FOUND',
            'Tidak ada grup konsolidasi yang dapat diakses untuk akun Anda.',
            404,
          );
        }

        const report = operationsStore.computeConsolidatedReport(accessible, groupId, period);
        res.json({ok: true, data: report, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== RUNTIME FINANCIAL FORMULAS EVALUATOR ====================
  router.post(
    '/analytics/formulas/evaluate',
    async (req: Request, res: Response, next: NextFunction) => {
      const ctx = req.finovaCtx!;
      try {
        const resolved = await resolveTenantContext(req);
        const activeCompany = resolved.activeCompany!;
        assertPermission(activeCompany.permissions, 'report.read');

        const input = parseOrThrow(formulaEvalSchema, req.body, 'Parameter rumus keuangan tidak valid.');
        const decimals = activeCompany.policy.display_currency_decimals;
        const rounding = activeCompany.policy.rounding_method;

        let result: unknown;
        if (input.formula === 'QUICK_RATIO') {
          result = computeQuickRatio(input.payload as never, rounding);
        } else if (input.formula === 'BREAK_EVEN') {
          result = computeBreakEvenPoint(input.payload as never, decimals, rounding);
        } else {
          result = computeRoi(input.payload as never, decimals, rounding);
        }

        res.json({ok: true, data: result, meta: {request_id: ctx.requestId}});
      } catch (err) {
        next(err);
      }
    },
  );

  // ==================== REAL MULTI-SHEET XLSX & MULTI-PAGE PDF EXPORTS ====================
  router.get('/analytics/export/xlsx', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      assertPermission(activeCompany.permissions, 'report.export');

      await rateLimiter.checkOrThrow(`${resolved.user.id}:${activeCompany.company_id}`, {
        routeKey: 'report_export_xlsx',
        maxRequests: 30,
        windowMs: 60_000,
      });

      const fiscalPeriod = req.query.fiscal_period ? String(req.query.fiscal_period) : 'ALL';
      const departmentId = req.query.department_id ? String(req.query.department_id) : 'ALL';
      const groupId = req.query.group_id ? String(req.query.group_id) : undefined;

      const overview = await analyticsService.getOverview(
        activeCompany,
        resolved.user.preferred_locale || activeCompany.default_locale,
        {
          persona: 'CFO',
          fiscalPeriod,
          departmentId,
          supabaseAccessToken: resolved.supabaseAccessToken,
        },
      );

      let consolidation = null;
      if (groupId) {
        const accessible = new Set(
          authStore.listAccessibleCompaniesForUser(resolved.user.id).map((c) => c.company_id),
        );
        consolidation = operationsStore.computeConsolidatedReport(
          accessible,
          groupId,
          fiscalPeriod === 'ALL' ? '2026-06' : fiscalPeriod,
        );
      }

      const xlsxBuffer = await buildXlsxReportBuffer({
        overview,
        consolidation,
        actorEmail: resolved.user.email,
      });

      opsMetrics.recordExportOutcome(true);
      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'report.export_xlsx',
        outcome: 'SUCCESS',
        detail: `Exported multi-sheet XLSX report (${fiscalPeriod}, ${departmentId})`,
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="finova-${activeCompany.company_code.toLowerCase()}-report.xlsx"`,
      );
      res.send(xlsxBuffer);
    } catch (err) {
      opsMetrics.recordExportOutcome(false);
      next(err);
    }
  });

  router.get('/analytics/export/pdf', async (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.finovaCtx!;
    try {
      const resolved = await resolveTenantContext(req);
      const activeCompany = resolved.activeCompany!;
      const rawType = String(req.query.report_type || 'MANAGEMENT_PNL').toUpperCase();
      const reportType: 'MANAGEMENT_PNL' | 'CONSOLIDATED' | 'AUDIT_LOG' =
        rawType === 'CONSOLIDATED' || rawType === 'AUDIT_LOG' ? rawType : 'MANAGEMENT_PNL';

      if (reportType === 'AUDIT_LOG') {
        assertPermission(activeCompany.permissions, 'audit.read');
      } else {
        assertPermission(activeCompany.permissions, 'report.export');
      }

      await rateLimiter.checkOrThrow(`${resolved.user.id}:${activeCompany.company_id}`, {
        routeKey: 'report_export_pdf',
        maxRequests: 30,
        windowMs: 60_000,
      });

      const fiscalPeriod = req.query.fiscal_period ? String(req.query.fiscal_period) : 'ALL';
      const departmentId = req.query.department_id ? String(req.query.department_id) : 'ALL';

      const overview = await analyticsService.getOverview(
        activeCompany,
        resolved.user.preferred_locale || activeCompany.default_locale,
        {
          persona: 'CFO',
          fiscalPeriod,
          departmentId,
          supabaseAccessToken: resolved.supabaseAccessToken,
        },
      );

      let consolidation = null;
      if (reportType === 'CONSOLIDATED') {
        const accessible = new Set(
          authStore.listAccessibleCompaniesForUser(resolved.user.id).map((c) => c.company_id),
        );
        const groups = operationsStore.listConsolidationGroupsForUser(accessible);
        const groupId = req.query.group_id ? String(req.query.group_id) : groups[0]?.id || '';
        if (!groupId) {
          throw new AppError('NOT_FOUND', 'Grup konsolidasi tidak ditemukan.', 404);
        }
        consolidation = operationsStore.computeConsolidatedReport(
          accessible,
          groupId,
          fiscalPeriod === 'ALL' ? '2026-06' : fiscalPeriod,
        );
      }

      const auditLogs =
        reportType === 'AUDIT_LOG'
          ? authStore.getAuditEventsForCompany(activeCompany.company_id)
          : undefined;

      const pdfBuffer = await buildPdfReportBuffer({
        overview,
        reportType,
        consolidation,
        auditLogs,
        actorEmail: resolved.user.email,
      });

      opsMetrics.recordExportOutcome(true);
      authStore.recordAudit({
        request_id: ctx.requestId,
        correlation_id: ctx.correlationId,
        actor_user_id: resolved.user.id,
        company_id: activeCompany.company_id,
        action: 'report.export_pdf',
        outcome: 'SUCCESS',
        detail: `Exported PDF report (${reportType}, ${fiscalPeriod})`,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="finova-${activeCompany.company_code.toLowerCase()}-${reportType.toLowerCase()}.pdf"`,
      );
      res.send(pdfBuffer);
    } catch (err) {
      opsMetrics.recordExportOutcome(false);
      next(err);
    }
  });

  return router;
}
