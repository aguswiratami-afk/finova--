import request from 'supertest';
import {describe, expect, it} from 'vitest';
import {createApp} from '@/server/app';
import {DEV_SAMPLE_IDS} from '@/server/auth-store';

describe('FINOVA Auth, Session Persistence & Multi-Tenant Isolation API', () => {
  const app = createApp();

  it('rejects unauthenticated access to protected endpoints', async () => {
    const res = await request(app).get('/api/protected/workspace-summary');
    expect(res.status).toBe(401);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body.error.request_id).toBeTruthy();
  });

  it('registers user + company atomically, persists session, supports login/logout, and updates preferences', async () => {
    const agent = request.agent(app);
    const uniqueEmail = `cfo.${Date.now()}@testfinova.co.id`;
    const uniqueCode = `TST-${Date.now().toString().slice(-6)}`;

    const regRes = await agent.post('/api/auth/register').send({
      full_name: 'Rama Pratama',
      email: uniqueEmail,
      password: 'StrongPassword99!',
      company_name: 'PT Test Finova Sejahtera',
      company_code: uniqueCode,
      base_currency: 'IDR',
      default_locale: 'id',
    });

    expect(regRes.status).toBe(201);
    expect(regRes.body.ok).toBe(true);
    expect(regRes.body.data.authenticated).toBe(true);
    expect(regRes.body.data.active_company.company_code).toBe(uniqueCode);

    // Session persists on GET /api/auth/session
    const sessRes = await agent.get('/api/auth/session');
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.data.authenticated).toBe(true);
    expect(sessRes.body.data.user.email).toBe(uniqueEmail);

    // Protected workspace summary works with valid session + company context
    const wsRes = await agent.get('/api/protected/workspace-summary');
    expect(wsRes.status).toBe(200);
    expect(wsRes.body.data.company.company_code).toBe(uniqueCode);

    // Profile update persists locale and theme
    const profRes = await agent
      .patch('/api/auth/profile')
      .send({preferred_locale: 'en', preferred_theme: 'dark', table_density: 'comfortable'});
    expect(profRes.status).toBe(200);
    expect(profRes.body.data.user.preferred_locale).toBe('en');
    expect(profRes.body.data.user.preferred_theme).toBe('dark');

    // Logout destroys session and blocks subsequent protected calls
    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(200);

    const blockedAfterLogout = await agent.get('/api/protected/workspace-summary');
    expect(blockedAfterLogout.status).toBe(401);

    // Wrong password rejected
    const badLogin = await agent.post('/api/auth/login').send({
      email: uniqueEmail,
      password: 'WrongPassword123',
    });
    expect(badLogin.status).toBe(401);

    // Valid password re-authenticates
    const goodLogin = await agent.post('/api/auth/login').send({
      email: uniqueEmail,
      password: 'StrongPassword99!',
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.data.authenticated).toBe(true);
  });

  it('switches authorized companies cleanly and blocks cross-tenant access (403 TENANT_ACCESS_DENIED)', async () => {
    const agent = request.agent(app);

    const devRes = await agent.post('/api/auth/dev-sample');
    expect(devRes.status).toBe(200);
    expect(devRes.body.data.active_company.company_id).toBe(DEV_SAMPLE_IDS.COMP_1_ID);

    // Switch to authorized second company
    const switchRes = await agent
      .post('/api/auth/company')
      .send({company_id: DEV_SAMPLE_IDS.COMP_2_ID});
    expect(switchRes.status).toBe(200);
    expect(switchRes.body.data.active_company.company_id).toBe(DEV_SAMPLE_IDS.COMP_2_ID);

    const ws2 = await agent.get('/api/protected/workspace-summary');
    expect(ws2.status).toBe(200);
    expect(ws2.body.data.company.company_code).toBe('COMP-DEMO-02');
    expect(ws2.body.data.policy.overbudget_policy).toBe('HARD_BLOCK');

    // Attempt cross-tenant switch to isolated company the user does NOT belong to
    const attackRes = await agent
      .post('/api/auth/company')
      .send({company_id: DEV_SAMPLE_IDS.COMP_ISOLATED_ID});
    expect(attackRes.status).toBe(403);
    expect(attackRes.body.error.code).toBe('TENANT_ACCESS_DENIED');

    // Attempt forged/tampered finova_company_id cookie alongside valid session cookie
    const setCookies = devRes.headers['set-cookie'];
    const rawSetCookies = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    const sessionPair = rawSetCookies
      .find((c: string) => c.startsWith('finova_session='))
      ?.split(';')[0];
    const forgedCookieRes = await request(app)
      .get('/api/protected/workspace-summary')
      .set('Cookie', `${sessionPair}; finova_company_id=${DEV_SAMPLE_IDS.COMP_ISOLATED_ID}.forgedsig`);
    expect(forgedCookieRes.status).toBe(403);
    expect(forgedCookieRes.body.error.code).toBe('TENANT_ACCESS_DENIED');
  });

  it('blocks mismatched cross-origin mutating requests (CSRF protection)', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Host', 'localhost:3000')
      .set('Origin', 'https://attacker.example');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});
