import http from 'k6/http';
import {check, group, sleep} from 'k6';
import {Rate, Trend} from 'k6/metrics';

/**
 * FINOVA k6 Load & Reliability Test Plan (Master Prompter 13 Section 29)
 * Execute ONLY against an approved staging environment:
 *   k6 run -e BASE_URL=https://staging.finova.example.com tests/load/finova-k6-plan.js
 */

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const errorRate = new Rate('finova_errors');
const exportDuration = new Trend('finova_export_duration_ms');
const importStageDuration = new Trend('finova_import_stage_duration_ms');

export const options = {
  scenarios: {
    steady_operations: {
      executor: 'ramping-vus',
      startVUs: 2,
      stages: [
        {duration: '1m', target: 15},
        {duration: '3m', target: 25},
        {duration: '1m', target: 0},
      ],
      exec: 'steadyStateFlow',
    },
    spike_analytics_burst: {
      executor: 'ramping-arrival-rate',
      startRate: 2,
      timeUnit: '1s',
      preAllocatedVUs: 20,
      maxVUs: 50,
      stages: [
        {duration: '30s', target: 5},
        {duration: '1m', target: 25},
        {duration: '30s', target: 5},
      ],
      exec: 'analyticsBurstFlow',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    finova_errors: ['rate<0.02'],
    'http_req_duration{endpoint:dashboard}': ['p(95)<500', 'p(99)<1200'],
    'http_req_duration{endpoint:budgets}': ['p(95)<450', 'p(99)<1000'],
    'http_req_duration{endpoint:actuals}': ['p(95)<450', 'p(99)<1000'],
    'http_req_duration{endpoint:forecast}': ['p(95)<750', 'p(99)<1500'],
    finova_export_duration_ms: ['p(95)<2500'],
    finova_import_stage_duration_ms: ['p(95)<1500'],
  },
};

function authenticateSandboxSession() {
  const loginRes = http.post(`${BASE_URL}/api/auth/dev-sample`, null, {
    tags: {endpoint: 'login'},
  });
  check(loginRes, {'auth dev-sample 200': (r) => r.status === 200}) || errorRate.add(1);
  return loginRes.cookies;
}

export function steadyStateFlow() {
  authenticateSandboxSession();

  group('Dashboard & Financial Aggregation', () => {
    const res = http.get(`${BASE_URL}/api/analytics/overview?persona=CFO`, {
      tags: {endpoint: 'dashboard'},
    });
    check(res, {'overview 200': (r) => r.status === 200}) || errorRate.add(1);
  });

  group('Budget & Actual Listing', () => {
    const bRes = http.get(`${BASE_URL}/api/ops/budgets`, {tags: {endpoint: 'budgets'}});
    check(bRes, {'budgets 200': (r) => r.status === 200}) || errorRate.add(1);

    const aRes = http.get(`${BASE_URL}/api/ops/actuals`, {tags: {endpoint: 'actuals'}});
    check(aRes, {'actuals 200': (r) => r.status === 200}) || errorRate.add(1);
  });

  group('Forecast & Consolidation', () => {
    const fRes = http.post(
      `${BASE_URL}/api/analytics/what-if`,
      JSON.stringify({revenue_growth_pct: 4, fx_rate_pct: 2, interest_rate_bps: 25}),
      {headers: {'Content-Type': 'application/json'}, tags: {endpoint: 'forecast'}},
    );
    check(fRes, {'what-if 200': (r) => r.status === 200}) || errorRate.add(1);

    const cRes = http.get(`${BASE_URL}/api/analytics/consolidation/report`, {
      tags: {endpoint: 'consolidation'},
    });
    check(cRes, {'consolidation 200': (r) => r.status === 200}) || errorRate.add(1);
  });

  group('Import Validation & XLSX/PDF Export', () => {
    const csv = [
      'source_system,external_tx_id,reference_no,tx_date,fiscal_period,account_code,department_code,currency,amount,description',
      `K6_LOAD,K6-${__VU}-${__ITER},K6REF-${__VU}-${__ITER},2026-08-15,2026-08,6100,DEPT-PROD,IDR,1500000,Load test staged row`,
    ].join('\n');

    const impRes = http.post(
      `${BASE_URL}/api/ops/actuals/import/stage`,
      JSON.stringify({file_name: `k6-${__VU}-${__ITER}.csv`, csv_text: csv, number_locale: 'en-US'}),
      {headers: {'Content-Type': 'application/json'}, tags: {endpoint: 'import_stage'}},
    );
    importStageDuration.add(impRes.timings.duration);
    check(impRes, {'import stage 201': (r) => r.status === 201}) || errorRate.add(1);

    const xlsxRes = http.get(`${BASE_URL}/api/analytics/export/xlsx`, {
      tags: {endpoint: 'export_xlsx'},
    });
    exportDuration.add(xlsxRes.timings.duration);
    check(xlsxRes, {'xlsx 200': (r) => r.status === 200}) || errorRate.add(1);
  });

  sleep(1);
}

export function analyticsBurstFlow() {
  const health = http.get(`${BASE_URL}/api/health/ready`, {tags: {endpoint: 'health'}});
  check(health, {'health ready 200|503': (r) => r.status === 200 || r.status === 503}) ||
    errorRate.add(1);
}
