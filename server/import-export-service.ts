import crypto from 'node:crypto';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {roundMoney} from '../src/lib/financial/decimal.ts';
import {AppError} from '../src/lib/errors/app-error.ts';
import type {AnalyticsOverviewPayload} from '../src/types/analytics.ts';
import type {ServerAuditEntry} from './auth-store.ts';
import {authStore} from './auth-store.ts';
import {buildDedupFingerprint, operationsStore} from './operations-store.ts';
import type {
  ConsolidatedReportResult,
  ImportBatchRecord,
  ImportStagingRow,
} from '../src/types/operations.ts';

const MAX_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB

export type CanonicalImportField =
  | 'source_system'
  | 'external_tx_id'
  | 'reference_no'
  | 'tx_date'
  | 'fiscal_period'
  | 'account_code'
  | 'department_code'
  | 'cost_center_code'
  | 'project_code'
  | 'currency_code'
  | 'amount'
  | 'description';

const HEADER_ALIASES: Record<CanonicalImportField, string[]> = {
  source_system: ['source_system', 'source', 'sistem_sumber', 'erp'],
  external_tx_id: ['external_tx_id', 'ext_id', 'transaction_id', 'tx_id', 'id_eksternal'],
  reference_no: ['reference_no', 'ref_no', 'reference', 'no_referensi', 'invoice_no', 'voucher_no'],
  tx_date: ['tx_date', 'date', 'tanggal', 'posting_date', 'tgl_transaksi'],
  fiscal_period: ['fiscal_period', 'period', 'periode', 'periode_fiskal'],
  account_code: ['account_code', 'account', 'coa', 'kode_akun', 'akun'],
  department_code: ['department_code', 'department', 'dept_code', 'dept', 'kode_departemen', 'departemen'],
  cost_center_code: ['cost_center_code', 'cost_center', 'cc', 'pusat_biaya'],
  project_code: ['project_code', 'project', 'proyek'],
  currency_code: ['currency_code', 'currency', 'curr', 'mata_uang'],
  amount: ['amount', 'nominal', 'value', 'nilai', 'jumlah'],
  description: ['description', 'desc', 'notes', 'memo', 'keterangan', 'uraian'],
};

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function parseLocalizedDecimal(raw: string, locale: 'id-ID' | 'en-US'): string | null {
  let cleaned = String(raw || '').trim();
  if (!cleaned) return null;

  let negative = false;
  if (/^\(.*\)$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/^(IDR|USD|EUR|SGD|MYR|Rp|\$)\s*/i, '').replace(/\s+/g, '');
  if (!cleaned) return null;

  if (cleaned.startsWith('-')) {
    negative = !negative;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }

  let normalized = cleaned;
  if (locale === 'id-ID') {
    if (cleaned.includes(',') && cleaned.includes('.')) {
      // 1.250.000,75 -> 1250000.75
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else if (cleaned.includes(',')) {
      // 1250000,75 -> 1250000.75
      normalized = cleaned.replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
      // 1.250.000 -> 1250000
      normalized = cleaned.replace(/\./g, '');
    } else if ((cleaned.match(/\./g) || []).length > 1) {
      normalized = cleaned.replace(/\./g, '');
    }
  } else {
    // en-US: 1,250,000.75 -> 1250000.75
    if (cleaned.includes(',') && cleaned.includes('.')) {
      normalized = cleaned.replace(/,/g, '');
    } else if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, '');
    } else if ((cleaned.match(/,/g) || []).length > 1) {
      normalized = cleaned.replace(/,/g, '');
    } else if (cleaned.includes(',') && !cleaned.includes('.')) {
      normalized = cleaned.replace(/,/g, '');
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  try {
    const dec = new Decimal(normalized);
    if (!dec.isFinite()) return null;
    const signed = negative ? dec.negated() : dec;
    return signed.toFixed();
  } catch {
    return null;
  }
}

function parseCsvRows(csvText: string): {headers: string[]; records: Array<Record<string, string>>} {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rawLines = cleanText
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim().length > 0);
  if (rawLines.length === 0) {
    return {headers: [], records: []};
  }

  const headerLine = rawLines[0];
  const commaCount = (headerLine.match(/,/g) || []).length;
  const semiCount = (headerLine.match(/;/g) || []).length;
  const tabCount = (headerLine.match(/\t/g) || []).length;
  const delimiter = tabCount > commaCount && tabCount > semiCount ? '\t' : semiCount > commaCount ? ';' : ',';

  const splitLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = splitLine(rawLines[0]).map((h) => h.trim()).filter(Boolean);
  const records: Array<Record<string, string>> = [];
  for (let i = 1; i < rawLines.length; i += 1) {
    const cells = splitLine(rawLines[i]);
    if (cells.every((c) => c === '')) continue;
    const rowObj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rowObj[h] = cells[idx] ?? '';
    });
    records.push(rowObj);
  }
  return {headers, records};
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) {
      return cellValueToString(val.result as ExcelJS.CellValue);
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((rt) => rt.text).join('');
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text;
    }
  }
  return String(val).trim();
}

async function parseXlsxRows(buffer: Buffer): Promise<{headers: string[]; records: Array<Record<string, string>>}> {
  const workbook = new ExcelJS.Workbook();
  // @ts-expect-error ExcelJS load expects Buffer/ArrayBuffer depending on @types/node version
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.worksheets.find((ws) => ws.rowCount > 0);
  if (!worksheet) {
    return {headers: [], records: []};
  }

  const headers: string[] = [];
  const headerRow = worksheet.getRow(1);
  headerRow.eachCell({includeEmpty: false}, (cell, colNumber) => {
    headers[colNumber - 1] = cellValueToString(cell.value);
  });
  const cleanHeaders = headers.filter(Boolean);
  if (cleanHeaders.length === 0) {
    return {headers: [], records: []};
  }

  const records: Array<Record<string, string>> = [];
  for (let r = 2; r <= worksheet.rowCount; r += 1) {
    const row = worksheet.getRow(r);
    const obj: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const str = cellValueToString(row.getCell(idx + 1).value);
      if (str) hasValue = true;
      obj[h] = str;
    });
    if (hasValue) {
      records.push(obj);
    }
  }
  return {headers: cleanHeaders, records};
}

function autoDetectColumnMapping(
  headers: string[],
  overrides?: Record<string, string>,
): Record<string, string> {
  const mapping: Record<string, string> = {};
  const normalizedHeaders = headers.map((h) => ({raw: h, norm: normalizeHeaderKey(h)}));

  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<[CanonicalImportField, string[]]>) {
    if (overrides?.[field] && headers.includes(overrides[field])) {
      mapping[field] = overrides[field];
      continue;
    }
    const matched = normalizedHeaders.find(
      (h) => h.norm === field || aliases.includes(h.norm),
    );
    if (matched) {
      mapping[field] = matched.raw;
    }
  }
  return mapping;
}

function validateAndStageRows(
  companyId: string,
  records: Array<Record<string, string>>,
  mapping: Record<string, string>,
  numberLocale: 'id-ID' | 'en-US',
): {
  rows: ImportStagingRow[];
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
} {
  const master = operationsStore.listFinancialMaster(companyId);
  const org = operationsStore.listOrganizationUnits(companyId);
  const company = authStore.getCompanyRecord(companyId);
  const rounding = company?.policy.rounding_method || 'HALF_UP';

  const accountByCode = new Map(master.accounts.map((a) => [a.account_code.toUpperCase(), a]));
  const periodByCode = new Map(master.fiscal_periods.map((p) => [p.period_code, p]));
  const depts = org.units.filter((u) => u.unit_type === 'DEPARTMENT');
  const seenFingerprints = new Set<string>();

  const rows: ImportStagingRow[] = [];
  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;

  records.forEach((raw, idx) => {
    const rowNumber = idx + 2; // 1-based accounting for header row
    const getVal = (field: CanonicalImportField) => {
      const col = mapping[field];
      return col ? String(raw[col] ?? '').trim() : '';
    };

    const errors: string[] = [];
    const sourceSystem = getVal('source_system') || 'CSV_IMPORT';
    const referenceNo = getVal('reference_no');
    const externalTxId = getVal('external_tx_id') || `${referenceNo || 'ROW'}-${rowNumber}`;
    const rawTxDate = getVal('tx_date');
    let txDate = rawTxDate;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawTxDate)) {
      const [dd, mm, yyyy] = rawTxDate.split('/');
      txDate = `${yyyy}-${mm}-${dd}`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
      errors.push('Tanggal transaksi (tx_date) wajib format YYYY-MM-DD atau DD/MM/YYYY.');
    }

    const fiscalPeriod = getVal('fiscal_period') || (/^\d{4}-\d{2}/.test(txDate) ? txDate.slice(0, 7) : '');
    if (!/^\d{4}-\d{2}$/.test(fiscalPeriod)) {
      errors.push('Periode fiskal wajib format YYYY-MM.');
    } else {
      const fp = periodByCode.get(fiscalPeriod);
      if (fp && fp.status !== 'OPEN') {
        errors.push(`Periode fiskal '${fiscalPeriod}' berstatus ${fp.status} (terkunci untuk posting).`);
      }
    }

    if (!referenceNo) {
      errors.push('Nomor referensi (reference_no) wajib diisi.');
    }

    const accountCode = getVal('account_code').toUpperCase();
    const acct = accountByCode.get(accountCode);
    if (!acct) {
      errors.push(`Kode akun '${accountCode || '(kosong)'}' tidak ditemukan dalam COA perusahaan.`);
    } else if (acct.nature === 'BALANCE') {
      errors.push(`Akun '${accountCode}' bertipe BALANCE; tidak dapat diposting ke P&L aktual.`);
    }

    const deptCode = getVal('department_code');
    const dept = depts.find(
      (d) =>
        d.code.toUpperCase() === deptCode.toUpperCase() ||
        d.name.toUpperCase() === deptCode.toUpperCase() ||
        d.id === deptCode,
    );
    if (!dept) {
      errors.push(`Departemen '${deptCode || '(kosong)'}' tidak valid dalam struktur organisasi perusahaan.`);
    }

    const originalAmount = getVal('amount');
    const parsedRaw = parseLocalizedDecimal(originalAmount, numberLocale);
    let parsedAmount: string | null = null;
    if (!parsedRaw || new Decimal(parsedRaw).isZero()) {
      errors.push(`Nominal '${originalAmount || '(kosong)'}' gagal diparse sebagai desimal non-nol (${numberLocale}).`);
    } else {
      parsedAmount = roundMoney(parsedRaw, 0, rounding);
    }

    const currencyCode = (getVal('currency_code') || company?.base_currency || 'IDR').toUpperCase();
    const description = getVal('description') || `Imported row ${rowNumber} (${referenceNo})`;

    let fingerprint: string | null = null;
    let isDuplicate = false;

    if (errors.length === 0 && parsedAmount && acct) {
      fingerprint = buildDedupFingerprint({
        source_system: sourceSystem,
        external_tx_id: externalTxId,
        company_id: companyId,
        tx_date: txDate,
        account_code: acct.account_code,
        amount: parsedAmount,
        reference_no: referenceNo,
      });

      if (seenFingerprints.has(fingerprint)) {
        isDuplicate = true;
        errors.push('Duplikasi baris ditemukan di dalam file yang sama.');
      } else if (operationsStore.hasFingerprintInCompany(companyId, fingerprint)) {
        isDuplicate = true;
        errors.push('Transaksi dengan sidik jari identik sudah tercatat pada buku besar perusahaan.');
      } else {
        seenFingerprints.add(fingerprint);
      }
    }

    const status: ImportStagingRow['status'] = isDuplicate
      ? 'DUPLICATE'
      : errors.length > 0
        ? 'INVALID'
        : 'VALID';

    if (status === 'VALID') validCount += 1;
    else if (status === 'DUPLICATE') duplicateCount += 1;
    else invalidCount += 1;

    rows.push({
      row_number: rowNumber,
      raw_data: raw,
      mapped_data: {
        source_system: sourceSystem,
        external_tx_id: externalTxId,
        reference_no: referenceNo,
        tx_date: txDate,
        fiscal_period: fiscalPeriod,
        account_code: accountCode,
        department_code: dept?.code || deptCode,
        cost_center_code: getVal('cost_center_code'),
        project_code: getVal('project_code'),
        currency_code: currencyCode,
        original_amount: originalAmount,
        parsed_amount: parsedAmount,
        description,
      },
      status,
      errors,
      dedup_fingerprint: fingerprint,
    });
  });

  return {rows, validCount, invalidCount, duplicateCount};
}

export async function stageActualImportFile(params: {
  companyId: string;
  actorUserId: string;
  fileName: string;
  fileContentBase64?: string;
  csvText?: string;
  numberLocale?: 'id-ID' | 'en-US';
  columnMapping?: Record<string, string>;
}): Promise<ImportBatchRecord> {
  const lower = params.fileName.trim().toLowerCase();
  const isCsv = lower.endsWith('.csv');
  const isXlsx = lower.endsWith('.xlsx');

  if (!isCsv && !isXlsx) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Format file tidak didukung. Gunakan file .csv atau .xlsx.',
      400,
    );
  }

  let rawBuffer: Buffer;
  if (params.fileContentBase64) {
    const cleanB64 = params.fileContentBase64.replace(/^data:[^;]+;base64,/, '');
    rawBuffer = Buffer.from(cleanB64, 'base64');
  } else if (params.csvText !== undefined && isCsv) {
    rawBuffer = Buffer.from(params.csvText, 'utf8');
  } else {
    throw new AppError('VALIDATION_ERROR', 'Konten file impor kosong.', 400);
  }

  if (rawBuffer.byteLength === 0) {
    throw new AppError('VALIDATION_ERROR', 'File impor tidak memiliki isi.', 400);
  }
  if (rawBuffer.byteLength > MAX_IMPORT_BYTES) {
    throw new AppError(
      'PAYLOAD_TOO_LARGE',
      'Ukuran file melebihi batas maksimal 5 MB per batch.',
      413,
    );
  }

  const fileSha256 = crypto.createHash('sha256').update(rawBuffer).digest('hex');
  const parsed = isCsv ? parseCsvRows(rawBuffer.toString('utf8')) : await parseXlsxRows(rawBuffer);
  if (parsed.headers.length === 0 || parsed.records.length === 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      'File tidak memiliki header atau baris transaksi yang dapat diparse.',
      400,
    );
  }

  const companySettings = operationsStore.getCompanySettings(params.companyId);
  const numberLocale = params.numberLocale || companySettings.default_import_locale || 'id-ID';
  const mapping = autoDetectColumnMapping(parsed.headers, params.columnMapping);

  const staged = validateAndStageRows(params.companyId, parsed.records, mapping, numberLocale);

  const batch: ImportBatchRecord = {
    id: crypto.randomUUID(),
    company_id: params.companyId,
    file_name: params.fileName.trim(),
    file_type: isCsv ? 'CSV' : 'XLSX',
    file_size_bytes: rawBuffer.byteLength,
    file_sha256: fileSha256,
    number_locale: numberLocale,
    detected_headers: parsed.headers,
    column_mapping: mapping,
    status: 'VALIDATED',
    total_rows: staged.rows.length,
    valid_rows: staged.validCount,
    invalid_rows: staged.invalidCount,
    duplicate_rows: staged.duplicateCount,
    committed_tx_ids: [],
    rows: staged.rows,
    created_by_user_id: params.actorUserId,
    created_at: new Date().toISOString(),
    committed_at: null,
  };

  return operationsStore.saveImportBatch(batch);
}

export function remapStagedImportBatch(params: {
  companyId: string;
  batchId: string;
  numberLocale?: 'id-ID' | 'en-US';
  columnMapping?: Record<string, string>;
}): ImportBatchRecord {
  const batch = operationsStore.getImportBatch(params.companyId, params.batchId);
  if (!batch) {
    throw new AppError('NOT_FOUND', 'Batch impor tidak ditemukan.', 404);
  }
  if (batch.status === 'COMMITTED' || batch.status === 'CANCELLED') {
    throw new AppError('CONFLICT', `Batch berstatus ${batch.status} tidak dapat dipetakan ulang.`, 409);
  }

  const nextLocale = params.numberLocale || batch.number_locale;
  const nextMapping = params.columnMapping
    ? autoDetectColumnMapping(batch.detected_headers, params.columnMapping)
    : batch.column_mapping;
  const records = batch.rows.map((r) => r.raw_data);
  const revalidated = validateAndStageRows(params.companyId, records, nextMapping, nextLocale);

  batch.number_locale = nextLocale;
  batch.column_mapping = nextMapping;
  batch.valid_rows = revalidated.validCount;
  batch.invalid_rows = revalidated.invalidCount;
  batch.duplicate_rows = revalidated.duplicateCount;
  batch.rows = revalidated.rows;
  return batch;
}

function safeSpreadsheetText(val: string | null | undefined): string {
  const s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function formatAccountingNumber(raw: string | number | null | undefined, decimals = 0): string {
  if (raw === null || raw === undefined || raw === '') return '—';
  const num = Number(raw);
  if (!Number.isFinite(num)) return String(raw);
  const absFormatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(num));
  return num < 0 ? `(${absFormatted})` : absFormatted;
}

export async function buildXlsxReportBuffer(params: {
  overview: AnalyticsOverviewPayload;
  consolidation?: ConsolidatedReportResult | null;
  actorEmail: string;
}): Promise<Buffer> {
  const {overview, consolidation, actorEmail} = params;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'FINOVA Enterprise Platform';
  workbook.created = new Date();
  const numFmt = overview.company.display_decimals > 0 ? '#,##0.00;(#,##0.00);"-"' : '#,##0;(#,##0);"-"';

  // Sheet 1: Summary
  const summaryWs = workbook.addWorksheet('Summary', {views: [{state: 'frozen', ySplit: 3}]});
  summaryWs.columns = [
    {width: 34},
    {width: 28},
    {width: 24},
  ];
  summaryWs.addRow(['FINOVA — Executive Management Report Summary']);
  summaryWs.getRow(1).font = {bold: true, size: 14};
  summaryWs.addRow([
    'Company',
    `${overview.company.company_code} — ${overview.company.company_name}`,
    `Currency: ${overview.company.base_currency}`,
  ]);
  summaryWs.addRow(['Metric', 'Value', 'Notes']);
  summaryWs.getRow(3).font = {bold: true};
  summaryWs.addRow(['Data Origin', overview.data_origin, 'Authoritative source tag']);
  summaryWs.addRow([
    'Total Expense Budget',
    Number(overview.reconciliation_proof.total_budget),
    'Sum of approved expense budgets',
  ]);
  summaryWs.addRow([
    'Total Expense Actual',
    Number(overview.reconciliation_proof.total_actual),
    'Sum of posted expense actuals',
  ]);
  summaryWs.addRow([
    'Open Commitments',
    Number(overview.reconciliation_proof.total_open_commitment),
    'Active/partial PO & contracts',
  ]);
  summaryWs.addRow([
    'Available Budget (Formula)',
    {formula: 'B5-B6-B7'},
    'Approved - Actual - Open Commitment',
  ]);
  for (let r = 5; r <= 8; r += 1) {
    summaryWs.getCell(`B${r}`).numFmt = numFmt;
  }

  // Sheet 2: Management_PnL with live Excel formulas
  const pnlWs = workbook.addWorksheet('Management_PnL', {views: [{state: 'frozen', ySplit: 1}]});
  pnlWs.columns = [
    {header: 'Line Code', key: 'lineCode', width: 18},
    {header: 'Line Description', key: 'desc', width: 34},
    {header: 'Nature', key: 'nature', width: 12},
    {header: 'Budget', key: 'budget', width: 18},
    {header: 'Actual', key: 'actual', width: 18},
    {header: 'Open Commitment', key: 'commitment', width: 18},
    {header: 'Available Budget', key: 'available', width: 18},
    {header: 'Variance (Bud - Act)', key: 'variance', width: 18},
  ];
  pnlWs.getRow(1).font = {bold: true};
  pnlWs.autoFilter = 'A1:H1';

  overview.pnl_rows.forEach((row, idx) => {
    const excelRowNum = idx + 2;
    const added = pnlWs.addRow({
      lineCode: safeSpreadsheetText(row.lineCode),
      desc: safeSpreadsheetText(row.lineNameEn),
      nature: row.nature,
      budget: Number(row.budgetAmount),
      actual: Number(row.actualAmount),
      commitment: Number(row.openCommitmentAmount),
      available:
        row.nature === 'EXPENSE'
          ? {formula: `D${excelRowNum}-E${excelRowNum}-F${excelRowNum}`}
          : Number(row.availableBudgetAmount),
      variance:
        row.nature === 'REVENUE'
          ? {formula: `E${excelRowNum}-D${excelRowNum}`}
          : {formula: `D${excelRowNum}-E${excelRowNum}`},
    });
    if (row.nature === 'SUBTOTAL') {
      added.font = {bold: true};
    }
    ['D', 'E', 'F', 'G', 'H'].forEach((col) => {
      pnlWs.getCell(`${col}${excelRowNum}`).numFmt = numFmt;
    });
  });

  // Sheet 3: Departments
  const deptWs = workbook.addWorksheet('Departments', {views: [{state: 'frozen', ySplit: 1}]});
  deptWs.columns = [
    {header: 'Department', key: 'dept', width: 28},
    {header: 'Budget', key: 'budget', width: 18},
    {header: 'Actual', key: 'actual', width: 18},
    {header: 'Open Commitment', key: 'commit', width: 18},
    {header: 'Available Budget', key: 'avail', width: 18},
    {header: 'Utilization Ratio', key: 'util', width: 16},
  ];
  deptWs.getRow(1).font = {bold: true};
  deptWs.autoFilter = 'A1:F1';
  overview.department_rows.forEach((d, idx) => {
    const r = idx + 2;
    deptWs.addRow({
      dept: safeSpreadsheetText(d.departmentName),
      budget: Number(d.budgetAmount),
      actual: Number(d.actualAmount),
      commit: Number(d.openCommitmentAmount),
      avail: {formula: `B${r}-C${r}-D${r}`},
      util: {formula: `IF(B${r}=0,0,(C${r}+D${r})/B${r})`},
    });
    ['B', 'C', 'D', 'E'].forEach((col) => {
      deptWs.getCell(`${col}${r}`).numFmt = numFmt;
    });
    deptWs.getCell(`F${r}`).numFmt = '0.00%';
  });
  if (overview.department_rows.length > 0) {
    const lastDataRow = overview.department_rows.length + 1;
    const totalRowIdx = lastDataRow + 1;
    const totalRow = deptWs.addRow({
      dept: 'TOTAL DEPARTMENTS',
      budget: {formula: `SUM(B2:B${lastDataRow})`},
      actual: {formula: `SUM(C2:C${lastDataRow})`},
      commit: {formula: `SUM(D2:D${lastDataRow})`},
      avail: {formula: `SUM(E2:E${lastDataRow})`},
      util: {formula: `IF(B${totalRowIdx}=0,0,(C${totalRowIdx}+D${totalRowIdx})/B${totalRowIdx})`},
    });
    totalRow.font = {bold: true};
    ['B', 'C', 'D', 'E'].forEach((col) => {
      deptWs.getCell(`${col}${totalRowIdx}`).numFmt = numFmt;
    });
    deptWs.getCell(`F${totalRowIdx}`).numFmt = '0.00%';
  }

  // Sheet 4: Consolidated Report (if provided)
  if (consolidation) {
    const cWs = workbook.addWorksheet('Consolidated_Report', {views: [{state: 'frozen', ySplit: 1}]});
    cWs.columns = [
      {header: 'Entity / Adjustment', key: 'name', width: 34},
      {header: 'Currency', key: 'curr', width: 12},
      {header: 'FX Avg Rate', key: 'rate', width: 14},
      {header: 'Revenue (Reporting)', key: 'rev', width: 22},
      {header: 'Expense (Reporting)', key: 'exp', width: 22},
      {header: 'EBITDA (Formula)', key: 'ebitda', width: 22},
    ];
    cWs.getRow(1).font = {bold: true};
    consolidation.member_summaries.forEach((m, idx) => {
      const r = idx + 2;
      cWs.addRow({
        name: safeSpreadsheetText(`${m.company_code} — ${m.company_name}`),
        curr: m.base_currency,
        rate: Number(m.translation_rate_income),
        rev: Number(m.pre_elimination_revenue),
        exp: Number(m.pre_elimination_expense),
        ebitda: {formula: `D${r}-E${r}`},
      });
      ['D', 'E', 'F'].forEach((col) => {
        cWs.getCell(`${col}${r}`).numFmt = numFmt;
      });
    });
    const lastMemberRow = consolidation.member_summaries.length + 1;
    const preRowIdx = lastMemberRow + 1;
    cWs.addRow({
      name: 'Pre-Elimination Total',
      curr: consolidation.reporting_currency,
      rate: 1,
      rev: {formula: `SUM(D2:D${lastMemberRow})`},
      exp: {formula: `SUM(E2:E${lastMemberRow})`},
      ebitda: {formula: `D${preRowIdx}-E${preRowIdx}`},
    }).font = {bold: true};
    const elimRowIdx = preRowIdx + 1;
    cWs.addRow({
      name: 'Intercompany Eliminations (-)',
      curr: consolidation.reporting_currency,
      rate: 1,
      rev: -Number(consolidation.elimination_adjustments.revenue_eliminated),
      exp: -Number(consolidation.elimination_adjustments.expense_eliminated),
      ebitda: {formula: `D${elimRowIdx}-E${elimRowIdx}`},
    });
    const postRowIdx = elimRowIdx + 1;
    cWs.addRow({
      name: 'Post-Elimination Consolidated Total',
      curr: consolidation.reporting_currency,
      rate: 1,
      rev: {formula: `D${preRowIdx}+D${elimRowIdx}`},
      exp: {formula: `E${preRowIdx}+E${elimRowIdx}`},
      ebitda: {formula: `D${postRowIdx}-E${postRowIdx}`},
    }).font = {bold: true};
    for (let r = preRowIdx; r <= postRowIdx; r += 1) {
      ['D', 'E', 'F'].forEach((col) => {
        cWs.getCell(`${col}${r}`).numFmt = numFmt;
      });
    }
  }

  // Sheet 5: Metadata
  const metaWs = workbook.addWorksheet('Metadata');
  metaWs.columns = [
    {header: 'Property', width: 28},
    {header: 'Value', width: 58},
  ];
  metaWs.getRow(1).font = {bold: true};
  metaWs.addRows([
    ['Generated At (UTC)', new Date().toISOString()],
    ['Generated By', safeSpreadsheetText(actorEmail)],
    ['Company Code', safeSpreadsheetText(overview.company.company_code)],
    ['Reporting Currency', overview.company.base_currency],
    ['Fiscal Period Filter', overview.filters.fiscal_period],
    ['Department Filter', overview.filters.department_id],
    ['Rounding Policy', overview.company.rounding_method],
    ['Data Origin', overview.data_origin],
    ['Reconciled Fact Count', overview.reconciliation_proof.reconciled_fact_count],
    ['Unreconciled Fact Count', overview.reconciliation_proof.unreconciled_fact_count],
  ]);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function buildPdfReportBuffer(params: {
  overview: AnalyticsOverviewPayload;
  reportType: 'MANAGEMENT_PNL' | 'CONSOLIDATED' | 'AUDIT_LOG';
  consolidation?: ConsolidatedReportResult | null;
  auditLogs?: ServerAuditEntry[];
  actorEmail: string;
}): Promise<Buffer> {
  const {overview, reportType, consolidation, auditLogs, actorEmail} = params;
  const decimals = overview.company.display_decimals;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({size: 'A4', margin: 40, bufferPages: true});
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const reportTitle =
      reportType === 'CONSOLIDATED'
        ? 'Multi-Company Consolidated Report & Eliminations'
        : reportType === 'AUDIT_LOG'
          ? 'Enterprise Audit & Compliance Trail'
          : 'Management P&L, Budget Control & Variance Report';

    const drawPageBanner = () => {
      doc.fillColor('#0F2942').fontSize(13).font('Helvetica-Bold').text('FINOVA', 40, 32, {continued: true});
      doc
        .fillColor('#475569')
        .fontSize(9)
        .font('Helvetica')
        .text(`   ${overview.company.company_code} — ${overview.company.company_name}`);
      doc.fillColor('#0F172A').fontSize(12).font('Helvetica-Bold').text(reportTitle, 40, 49);
      doc
        .fillColor('#64748B')
        .fontSize(8)
        .font('Helvetica')
        .text(
          `Period: ${overview.filters.fiscal_period} · Currency: ${overview.company.base_currency} · Origin: ${overview.data_origin} · Generated: ${new Date().toISOString()} · Actor: ${actorEmail}`,
          40,
          65,
        );
      doc.moveTo(40, 80).lineTo(555, 80).strokeColor('#CBD5E1').lineWidth(0.8).stroke();
    };

    const drawTableHeaders = (cols: Array<{label: string; x: number; w: number; align?: 'left' | 'right'}>, y: number) => {
      doc.rect(40, y, 515, 18).fill('#F1F5F9');
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
      for (const col of cols) {
        doc.text(col.label, col.x + 3, y + 5, {width: col.w - 6, align: col.align || 'left'});
      }
      return y + 20;
    };

    drawPageBanner();
    let y = 92;

    if (reportType === 'AUDIT_LOG') {
      const cols = [
        {label: 'Timestamp (UTC)', x: 40, w: 108, align: 'left' as const},
        {label: 'Action', x: 148, w: 120, align: 'left' as const},
        {label: 'Outcome', x: 268, w: 58, align: 'left' as const},
        {label: 'Detail (Redacted)', x: 326, w: 229, align: 'left' as const},
      ];
      y = drawTableHeaders(cols, y);
      const rows = (auditLogs || []).slice(0, 120);
      for (const item of rows) {
        if (y > doc.page.height - 65) {
          doc.addPage();
          drawPageBanner();
          y = drawTableHeaders(cols, 92);
        }
        doc.fillColor('#1E293B').font('Helvetica').fontSize(7.5);
        doc.text(item.timestamp.slice(0, 19).replace('T', ' '), cols[0].x + 3, y + 3, {width: cols[0].w - 6});
        doc.text(item.action, cols[1].x + 3, y + 3, {width: cols[1].w - 6});
        doc.text(item.outcome, cols[2].x + 3, y + 3, {width: cols[2].w - 6});
        doc.text(item.detail.slice(0, 85), cols[3].x + 3, y + 3, {width: cols[3].w - 6});
        y += 16;
        doc.moveTo(40, y).lineTo(555, y).strokeColor('#E2E8F0').lineWidth(0.4).stroke();
      }
    } else if (reportType === 'CONSOLIDATED' && consolidation) {
      const cols = [
        {label: 'Entity / Consolidation Layer', x: 40, w: 195, align: 'left' as const},
        {label: 'Curr', x: 235, w: 40, align: 'left' as const},
        {label: 'Revenue', x: 275, w: 92, align: 'right' as const},
        {label: 'Expense', x: 367, w: 92, align: 'right' as const},
        {label: 'EBITDA', x: 459, w: 96, align: 'right' as const},
      ];
      y = drawTableHeaders(cols, y);

      const drawConsRow = (
        label: string,
        curr: string,
        rev: string,
        exp: string,
        ebitda: string,
        bold = false,
      ) => {
        if (y > doc.page.height - 65) {
          doc.addPage();
          drawPageBanner();
          y = drawTableHeaders(cols, 92);
        }
        doc.fillColor('#0F172A').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        doc.text(label, cols[0].x + 3, y + 4, {width: cols[0].w - 6});
        doc.text(curr, cols[1].x + 3, y + 4, {width: cols[1].w - 6});
        doc.text(formatAccountingNumber(rev, decimals), cols[2].x + 3, y + 4, {
          width: cols[2].w - 6,
          align: 'right',
        });
        doc.text(formatAccountingNumber(exp, decimals), cols[3].x + 3, y + 4, {
          width: cols[3].w - 6,
          align: 'right',
        });
        doc.text(formatAccountingNumber(ebitda, decimals), cols[4].x + 3, y + 4, {
          width: cols[4].w - 6,
          align: 'right',
        });
        y += 18;
        doc.moveTo(40, y).lineTo(555, y).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
      };

      for (const m of consolidation.member_summaries) {
        drawConsRow(
          `${m.company_code} — ${m.company_name}`,
          m.base_currency,
          m.pre_elimination_revenue,
          m.pre_elimination_expense,
          m.pre_elimination_ebitda,
        );
      }
      drawConsRow(
        'Pre-Elimination Total',
        consolidation.reporting_currency,
        consolidation.pre_elimination_totals.revenue,
        consolidation.pre_elimination_totals.expense,
        consolidation.pre_elimination_totals.ebitda,
        true,
      );
      drawConsRow(
        `Elimination Adjustments (${consolidation.elimination_adjustments.active_elimination_count} entries)`,
        consolidation.reporting_currency,
        `-${consolidation.elimination_adjustments.revenue_eliminated}`,
        `-${consolidation.elimination_adjustments.expense_eliminated}`,
        consolidation.elimination_adjustments.net_ebitda_adjustment,
      );
      drawConsRow(
        'Post-Elimination Consolidated Total',
        consolidation.reporting_currency,
        consolidation.post_elimination_totals.revenue,
        consolidation.post_elimination_totals.expense,
        consolidation.post_elimination_totals.ebitda,
        true,
      );

      y += 12;
      doc.font('Helvetica-Bold').fontSize(9).text('Consolidation & Translation Notes', 40, y);
      y += 14;
      doc.font('Helvetica').fontSize(8).fillColor('#334155');
      for (const note of consolidation.assumptions_and_notes) {
        doc.text(`• ${note}`, 40, y, {width: 515});
        y += 14;
      }
      doc.text(
        `• Reconciliation Status: ${consolidation.reconciled ? 'RECONCILED' : 'UNBALANCED'} (Diff: ${consolidation.reconciliation_difference})`,
        40,
        y,
      );
    } else {
      const cols = [
        {label: 'Management P&L Line', x: 40, w: 165, align: 'left' as const},
        {label: 'Budget', x: 205, w: 86, align: 'right' as const},
        {label: 'Actual', x: 291, w: 86, align: 'right' as const},
        {label: 'Commitment', x: 377, w: 86, align: 'right' as const},
        {label: 'Available', x: 463, w: 92, align: 'right' as const},
      ];
      y = drawTableHeaders(cols, y);

      for (const r of overview.pnl_rows) {
        if (y > doc.page.height - 68) {
          doc.addPage();
          drawPageBanner();
          y = drawTableHeaders(cols, 92);
        }
        const bold = r.nature === 'SUBTOTAL';
        doc.fillColor('#0F172A').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        doc.text(`${r.lineCode} · ${r.lineNameEn}`, cols[0].x + 3, y + 4, {width: cols[0].w - 6});
        doc.text(formatAccountingNumber(r.budgetAmount, decimals), cols[1].x + 3, y + 4, {
          width: cols[1].w - 6,
          align: 'right',
        });
        doc.text(formatAccountingNumber(r.actualAmount, decimals), cols[2].x + 3, y + 4, {
          width: cols[2].w - 6,
          align: 'right',
        });
        doc.text(formatAccountingNumber(r.openCommitmentAmount, decimals), cols[3].x + 3, y + 4, {
          width: cols[3].w - 6,
          align: 'right',
        });
        doc.text(formatAccountingNumber(r.availableBudgetAmount, decimals), cols[4].x + 3, y + 4, {
          width: cols[4].w - 6,
          align: 'right',
        });
        y += 18;
        doc.moveTo(40, y).lineTo(555, y).strokeColor('#E2E8F0').lineWidth(bold ? 0.9 : 0.4).stroke();
      }

      if (overview.department_rows.length > 0) {
        y += 16;
        if (y > doc.page.height - 120) {
          doc.addPage();
          drawPageBanner();
          y = 92;
        }
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text('Department Budget Control', 40, y);
        y += 14;
        const dCols = [
          {label: 'Department', x: 40, w: 165, align: 'left' as const},
          {label: 'Budget', x: 205, w: 92, align: 'right' as const},
          {label: 'Actual', x: 297, w: 92, align: 'right' as const},
          {label: 'Available', x: 389, w: 96, align: 'right' as const},
          {label: 'Util %', x: 485, w: 70, align: 'right' as const},
        ];
        y = drawTableHeaders(dCols, y);
        for (const d of overview.department_rows) {
          if (y > doc.page.height - 68) {
            doc.addPage();
            drawPageBanner();
            y = drawTableHeaders(dCols, 92);
          }
          doc.fillColor('#1E293B').font('Helvetica').fontSize(8);
          doc.text(d.departmentName, dCols[0].x + 3, y + 4, {width: dCols[0].w - 6});
          doc.text(formatAccountingNumber(d.budgetAmount, decimals), dCols[1].x + 3, y + 4, {
            width: dCols[1].w - 6,
            align: 'right',
          });
          doc.text(formatAccountingNumber(d.actualAmount, decimals), dCols[2].x + 3, y + 4, {
            width: dCols[2].w - 6,
            align: 'right',
          });
          doc.text(formatAccountingNumber(d.availableBudgetAmount, decimals), dCols[3].x + 3, y + 4, {
            width: dCols[3].w - 6,
            align: 'right',
          });
          doc.text(d.utilizationPct ? `${d.utilizationPct}%` : '—', dCols[4].x + 3, y + 4, {
            width: dCols[4].w - 6,
            align: 'right',
          });
          y += 17;
          doc.moveTo(40, y).lineTo(555, y).strokeColor('#E2E8F0').lineWidth(0.4).stroke();
        }
      }

      y += 14;
      if (y > doc.page.height - 70) {
        doc.addPage();
        drawPageBanner();
        y = 92;
      }
      doc.fillColor('#334155').font('Helvetica').fontSize(8).text(
        `Reconciliation Proof: Expense Budget ${formatAccountingNumber(overview.reconciliation_proof.total_budget, decimals)} | Expense Actual ${formatAccountingNumber(overview.reconciliation_proof.total_actual, decimals)} | Open Commitment ${formatAccountingNumber(overview.reconciliation_proof.total_open_commitment, decimals)} | Available ${formatAccountingNumber(overview.reconciliation_proof.total_available_budget, decimals)}`,
        40,
        y,
        {width: 515},
      );
    }

    const pageRange = doc.bufferedPageRange();
    for (let i = 0; i < pageRange.count; i += 1) {
      doc.switchToPage(pageRange.start + i);
      doc.moveTo(40, doc.page.height - 42).lineTo(555, doc.page.height - 42).strokeColor('#CBD5E1').lineWidth(0.5).stroke();
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(7.5)
        .text(
          `CONFIDENTIAL — ${overview.company.company_code} (${overview.data_origin})`,
          40,
          doc.page.height - 34,
          {width: 350},
        );
      doc.text(
        `Page ${i + 1} of ${pageRange.count}`,
        400,
        doc.page.height - 34,
        {width: 155, align: 'right'},
      );
    }

    doc.end();
  });
}
