import Decimal from 'decimal.js';
import {safeDivide, toDecimal} from '@/src/lib/financial/decimal';
import type {IndustryKpiEvaluationItem} from '@/src/types/analytics';

export interface IndustryDriverInputs {
  revenue: string;
  cogs: string;
  opex: string;
  units_produced?: string;
  capacity_units?: string;
  store_count?: string;
  active_customers?: string;
  churned_customers?: string;
  mrr?: string;
  shipments_count?: string;
  occupied_rooms?: string;
  available_rooms?: string;
  student_count?: string;
  patient_visits?: string;
  tons_mined?: string;
  hectares_harvested?: string;
}

interface IndustryKpiRule {
  kpiCode: string;
  nameId: string;
  nameEn: string;
  formula: string;
  unit: string;
  caveat: string;
  compute: (d: IndustryDriverInputs) => string | null;
}

export const INDUSTRY_KPI_CATALOG: Record<
  string,
  {
    industryCode: string;
    nameId: string;
    nameEn: string;
    rules: IndustryKpiRule[];
  }
> = {
  'IND-MFG': {
    industryCode: 'IND-MFG',
    nameId: 'Manufaktur',
    nameEn: 'Manufacturing',
    rules: [
      {
        kpiCode: 'MFG-UTIL',
        nameId: 'Utilisasi Kapasitas Pabrik',
        nameEn: 'Plant Capacity Utilization %',
        formula: '(UNITS_PRODUCED / CAPACITY_UNITS) * 100',
        unit: 'PCT',
        caveat: 'Memerlukan data volume produksi dan kapasitas terpasang.',
        compute: (d) =>
          d.units_produced && d.capacity_units && !toDecimal(d.capacity_units).isZero()
            ? toDecimal(d.units_produced).div(d.capacity_units).times(100).toFixed(2)
            : null,
      },
      {
        kpiCode: 'MFG-CPU',
        nameId: 'Biaya Manufaktur per Unit',
        nameEn: 'Manufacturing Cost per Unit',
        formula: 'COGS / UNITS_PRODUCED',
        unit: 'CURRENCY',
        caveat: 'Bergantung pada keselarasan cutoff volume produksi periode.',
        compute: (d) => (d.units_produced ? safeDivide(d.cogs, d.units_produced, 2) : null),
      },
    ],
  },
  'IND-RET': {
    industryCode: 'IND-RET',
    nameId: 'Ritel & Jaringan Toko',
    nameEn: 'Retail',
    rules: [
      {
        kpiCode: 'RET-GM',
        nameId: 'Gross Margin Ritel',
        nameEn: 'Retail Gross Margin %',
        formula: '((REVENUE - COGS) / REVENUE) * 100',
        unit: 'PCT',
        caveat: 'Belum memperhitungkan shrinkage jika pencatatan stok opname belum masuk.',
        compute: (d) =>
          !toDecimal(d.revenue).isZero()
            ? toDecimal(d.revenue).minus(d.cogs).div(d.revenue).times(100).toFixed(2)
            : null,
      },
      {
        kpiCode: 'RET-SPS',
        nameId: 'Rata-rata Penjualan per Gerai',
        nameEn: 'Sales per Store',
        formula: 'REVENUE / STORE_COUNT',
        unit: 'CURRENCY',
        caveat: 'Memerlukan jumlah gerai aktif pada periode yang sama.',
        compute: (d) => (d.store_count ? safeDivide(d.revenue, d.store_count, 0) : null),
      },
    ],
  },
  'IND-SAAS': {
    industryCode: 'IND-SAAS',
    nameId: 'SaaS & Teknologi',
    nameEn: 'SaaS & Technology',
    rules: [
      {
        kpiCode: 'SAAS-ARR',
        nameId: 'Annual Recurring Revenue (ARR)',
        nameEn: 'Annual Recurring Revenue',
        formula: 'MRR * 12',
        unit: 'CURRENCY',
        caveat: 'Memerlukan pemisahan pendapatan berulang (MRR) dari jasa implementasi satu kali.',
        compute: (d) => (d.mrr ? toDecimal(d.mrr).times(12).toFixed(0) : null),
      },
      {
        kpiCode: 'SAAS-CHURN',
        nameId: 'Customer Churn Rate',
        nameEn: 'Monthly Customer Churn %',
        formula: '(CHURNED_CUSTOMERS / ACTIVE_CUSTOMERS) * 100',
        unit: 'PCT',
        caveat: 'Memerlukan data pelanggan aktif awal periode.',
        compute: (d) =>
          d.churned_customers && d.active_customers && !toDecimal(d.active_customers).isZero()
            ? toDecimal(d.churned_customers).div(d.active_customers).times(100).toFixed(2)
            : null,
      },
    ],
  },
  'IND-LOG': {
    industryCode: 'IND-LOG',
    nameId: 'Logistik & Distribusi',
    nameEn: 'Logistics',
    rules: [
      {
        kpiCode: 'LOG-CPS',
        nameId: 'Biaya per Pengiriman',
        nameEn: 'Cost per Shipment',
        formula: '(COGS + OPEX) / SHIPMENTS_COUNT',
        unit: 'CURRENCY',
        caveat: 'Memerlukan jumlah pengiriman selesai (completed shipments).',
        compute: (d) =>
          d.shipments_count
            ? safeDivide(new Decimal(d.cogs).plus(d.opex), d.shipments_count, 0)
            : null,
      },
    ],
  },
  'IND-HSP': {
    industryCode: 'IND-HSP',
    nameId: 'Perhotelan & Hospitality',
    nameEn: 'Hospitality',
    rules: [
      {
        kpiCode: 'HSP-OCC',
        nameId: 'Tingkat Okupansi Kamar',
        nameEn: 'Occupancy Rate %',
        formula: '(OCCUPIED_ROOMS / AVAILABLE_ROOMS) * 100',
        unit: 'PCT',
        caveat: 'Memerlukan data room nights terjual dan tersedia.',
        compute: (d) =>
          d.occupied_rooms && d.available_rooms && !toDecimal(d.available_rooms).isZero()
            ? toDecimal(d.occupied_rooms).div(d.available_rooms).times(100).toFixed(2)
            : null,
      },
      {
        kpiCode: 'HSP-REVPAR',
        nameId: 'RevPAR (Revenue per Available Room)',
        nameEn: 'RevPAR',
        formula: 'REVENUE / AVAILABLE_ROOMS',
        unit: 'CURRENCY',
        caveat: 'Hanya menggunakan pendapatan kamar apabila data F&B dipisahkan.',
        compute: (d) => (d.available_rooms ? safeDivide(d.revenue, d.available_rooms, 0) : null),
      },
    ],
  },
  'IND-FNB': {
    industryCode: 'IND-FNB',
    nameId: 'Makanan & Minuman (F&B)',
    nameEn: 'Food & Beverage',
    rules: [
      {
        kpiCode: 'FNB-FOODCOST',
        nameId: 'Food & Beverage Cost %',
        nameEn: 'Food Cost Percentage',
        formula: '(COGS / REVENUE) * 100',
        unit: 'PCT',
        caveat: 'Sensitif terhadap ketepatan pencatatan waste dan stok akhir dapur.',
        compute: (d) =>
          !toDecimal(d.revenue).isZero()
            ? toDecimal(d.cogs).div(d.revenue).times(100).toFixed(2)
            : null,
      },
    ],
  },
  'IND-EPC': {
    industryCode: 'IND-EPC',
    nameId: 'Konstruksi & EPC',
    nameEn: 'Construction & EPC',
    rules: [
      {
        kpiCode: 'EPC-MARGIN',
        nameId: 'Marjin Proyek Berjalan',
        nameEn: 'Project Margin %',
        formula: '((REVENUE - COGS) / REVENUE) * 100',
        unit: 'PCT',
        caveat: 'Memerlukan kesesuaian pengakuan progres (percentage of completion).',
        compute: (d) =>
          !toDecimal(d.revenue).isZero()
            ? toDecimal(d.revenue).minus(d.cogs).div(d.revenue).times(100).toFixed(2)
            : null,
      },
    ],
  },
  'IND-MIN': {
    industryCode: 'IND-MIN',
    nameId: 'Pertambangan',
    nameEn: 'Mining',
    rules: [
      {
        kpiCode: 'MIN-CPT',
        nameId: 'Cash Cost per Ton',
        nameEn: 'Cash Cost per Ton',
        formula: 'COGS / TONS_MINED',
        unit: 'CURRENCY',
        caveat: 'Memerlukan metrik tonase produksi dan pemisahan stripping ratio.',
        compute: (d) => (d.tons_mined ? safeDivide(d.cogs, d.tons_mined, 2) : null),
      },
    ],
  },
  'IND-AGR': {
    industryCode: 'IND-AGR',
    nameId: 'Perkebunan & Agrikultur',
    nameEn: 'Plantation & Agriculture',
    rules: [
      {
        kpiCode: 'AGR-YIELD',
        nameId: 'Biaya Panen per Hektar',
        nameEn: 'Operating Cost per Hectare',
        formula: 'COGS / HECTARES_HARVESTED',
        unit: 'CURRENCY',
        caveat: 'Memerlukan luasan panen efektif pada periode laporan.',
        compute: (d) => (d.hectares_harvested ? safeDivide(d.cogs, d.hectares_harvested, 0) : null),
      },
    ],
  },
  'IND-HLT': {
    industryCode: 'IND-HLT',
    nameId: 'Layanan Kesehatan',
    nameEn: 'Healthcare',
    rules: [
      {
        kpiCode: 'HLT-RPP',
        nameId: 'Pendapatan per Kunjungan Pasien',
        nameEn: 'Revenue per Patient Visit',
        formula: 'REVENUE / PATIENT_VISITS',
        unit: 'CURRENCY',
        caveat: 'Memerlukan jumlah kunjungan rawat jalan/inap tervalidasi.',
        compute: (d) => (d.patient_visits ? safeDivide(d.revenue, d.patient_visits, 0) : null),
      },
    ],
  },
  'IND-EDU': {
    industryCode: 'IND-EDU',
    nameId: 'Pendidikan',
    nameEn: 'Education',
    rules: [
      {
        kpiCode: 'EDU-RPS',
        nameId: 'Pendapatan per Siswa/Mahasiswa',
        nameEn: 'Revenue per Student',
        formula: 'REVENUE / STUDENT_COUNT',
        unit: 'CURRENCY',
        caveat: 'Memerlukan jumlah siswa aktif berstatus terdaftar.',
        compute: (d) => (d.student_count ? safeDivide(d.revenue, d.student_count, 0) : null),
      },
    ],
  },
  'IND-RES': {
    industryCode: 'IND-RES',
    nameId: 'Properti & Real Estate',
    nameEn: 'Real Estate',
    rules: [
      {
        kpiCode: 'RES-NOI',
        nameId: 'Net Operating Income Margin',
        nameEn: 'NOI Margin %',
        formula: '((REVENUE - COGS - OPEX) / REVENUE) * 100',
        unit: 'PCT',
        caveat: 'Tidak termasuk belanja modal renovasi aset (CAPEX).',
        compute: (d) =>
          !toDecimal(d.revenue).isZero()
            ? toDecimal(d.revenue).minus(d.cogs).minus(d.opex).div(d.revenue).times(100).toFixed(2)
            : null,
      },
    ],
  },
  'IND-ENG': {
    industryCode: 'IND-ENG',
    nameId: 'Energi & Utilitas',
    nameEn: 'Energy & Utilities',
    rules: [
      {
        kpiCode: 'ENG-OPEX',
        nameId: 'Rasio Beban Operasi Jaringan',
        nameEn: 'Network OPEX Ratio %',
        formula: '(OPEX / REVENUE) * 100',
        unit: 'PCT',
        caveat: 'Sensitif terhadap perubahan tarif regulasi dan biaya bahan bakar.',
        compute: (d) =>
          !toDecimal(d.revenue).isZero()
            ? toDecimal(d.opex).div(d.revenue).times(100).toFixed(2)
            : null,
      },
    ],
  },
};

export function evaluateIndustryKpis(
  industryCode: string,
  drivers: IndustryDriverInputs,
): IndustryKpiEvaluationItem[] {
  const tpl = INDUSTRY_KPI_CATALOG[industryCode] || INDUSTRY_KPI_CATALOG['IND-MFG'];
  return tpl.rules.map((rule) => {
    const val = rule.compute(drivers);
    return {
      kpiCode: rule.kpiCode,
      nameId: rule.nameId,
      nameEn: rule.nameEn,
      formula: rule.formula,
      unit: rule.unit,
      value: val,
      status: val !== null ? 'COMPUTED' : 'INSUFFICIENT_OPERATIONAL_DRIVERS',
      caveat: rule.caveat,
    };
  });
}
