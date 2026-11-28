-- =============================================================================
-- Seed 0002: All 19 Enterprise Industry Templates (Versioned, Bilingual ID/EN)
-- Idempotency: Uses deterministic UUIDs or UPSERT on natural keys (industry_code).
-- =============================================================================

DO $$
DECLARE
  v_tpl RECORD;
  v_tpl_id UUID;
  v_ver_id UUID;
BEGIN
  -- Temporary mapping table for all 19 industries from Master Blueprint
  CREATE TEMP TABLE _seed_industries (
    industry_code TEXT PRIMARY KEY,
    name_id TEXT,
    name_en TEXT,
    desc_id TEXT,
    desc_en TEXT,
    kpi1_code TEXT, kpi1_id TEXT, kpi1_en TEXT, kpi1_expr TEXT, kpi1_unit TEXT, kpi1_dir TEXT,
    kpi2_code TEXT, kpi2_id TEXT, kpi2_en TEXT, kpi2_expr TEXT, kpi2_unit TEXT, kpi2_dir TEXT,
    kpi3_code TEXT, kpi3_id TEXT, kpi3_en TEXT, kpi3_expr TEXT, kpi3_unit TEXT, kpi3_dir TEXT,
    drv1_code TEXT, drv1_id TEXT, drv1_en TEXT, drv1_unit TEXT,
    drv2_code TEXT, drv2_id TEXT, drv2_en TEXT, drv2_unit TEXT,
    macro_cat TEXT, macro_dir TEXT
  ) ON COMMIT DROP;

  INSERT INTO _seed_industries VALUES
    ('IND-MFG', 'Manufaktur', 'Manufacturing', 'Produksi diskrit & proses dengan pengendalian COGS, OEE, dan kapasitas pabrik.', 'Discrete & process manufacturing with COGS, OEE, and plant utilization control.',
      'MFG_OEE', 'Efektivitas Peralatan Keseluruhan (OEE)', 'Overall Equipment Effectiveness', 'AVAILABILITY * PERFORMANCE * QUALITY', 'PCT', 'HIGHER',
      'MFG_SCRAP_RATE', 'Rasio Sisa Produksi (Scrap Rate)', 'Scrap & Waste Rate', '(SCRAP_COST / COGS) * 100', 'PCT', 'LOWER',
      'MFG_UNIT_COST', 'Biaya Produksi per Unit', 'Production Cost per Unit', 'COGS / UNITS_PRODUCED', 'CURRENCY', 'LOWER',
      'UNITS_PRODUCED', 'Volume Produksi', 'Production Volume', 'UNIT',
      'MACHINE_HOURS', 'Jam Operasi Mesin', 'Machine Operating Hours', 'HOURS', 'COMMODITY', 'NEGATIVE'),

    ('IND-RET', 'Ritel & Jaringan Toko', 'Retail', 'Operasional multi-gerai dengan pemantauan SSSG, margin kategori, dan perputaran stok.', 'Multi-store retail operations tracking SSSG, category margin, and inventory turns.',
      'RET_SSSG', 'Pertumbuhan Penjualan Toko Sama (SSSG)', 'Same-Store Sales Growth', '((REV_CY - REV_PY) / REV_PY) * 100', 'PCT', 'HIGHER',
      'RET_GMROI', 'Pengembalian Margin atas Persediaan (GMROI)', 'Gross Margin Return on Inventory', 'GROSS_PROFIT / AVG_INVENTORY', 'RATIO', 'HIGHER',
      'RET_SHRINKAGE', 'Rasio Penyusutan Stok', 'Inventory Shrinkage Rate', '(SHRINKAGE_LOSS / REVENUE) * 100', 'PCT', 'LOWER',
      'STORE_FOOTFALL', 'Jumlah Pengunjung Toko', 'Store Footfall', 'VISITS',
      'AVG_BASKET_SIZE', 'Nilai Rata-rata Transaksi', 'Average Basket Size', 'CURRENCY', 'INFLATION', 'NEGATIVE'),

    ('IND-WHL', 'Grosir & Distribusi', 'Wholesale & Distribution', 'Distribusi B2B dengan kontrol kredit piutang, rute logistik, dan margin grosir.', 'B2B distribution focusing on credit control, logistics cost, and wholesale margin.',
      'WHL_OTIF', 'Ketepatan Pengiriman Penuh (OTIF)', 'On-Time In-Full Delivery', '(OTIF_ORDERS / TOTAL_ORDERS) * 100', 'PCT', 'HIGHER',
      'WHL_LOG_PCT', 'Rasio Biaya Logistik terhadap Penjualan', 'Logistics Cost to Sales %', '(LOGISTICS_COST / REVENUE) * 100', 'PCT', 'LOWER',
      'WHL_DSO', 'Rata-rata Hari Tagih Piutang (DSO)', 'Days Sales Outstanding', '(AR / REVENUE) * PERIOD_DAYS', 'DAYS', 'LOWER',
      'TONNAGE_SHIPPED', 'Tonase Pengiriman', 'Tonnage Shipped', 'TON',
      'ACTIVE_OUTLETS', 'Jumlah Outlet Aktif', 'Active Outlets', 'COUNT', 'EXCHANGE_RATE', 'MIXED'),

    ('IND-FNB', 'Makanan & Minuman (F&B)', 'Food & Beverage', 'Restoran dan manufaktur pangan dengan pengendalian food cost, prime cost, dan waste.', 'Restaurants & food businesses managing food cost %, prime cost, and wastage.',
      'FNB_FOOD_COST', 'Rasio Biaya Bahan Baku (Food Cost %)', 'Food Cost Percentage', '(FOOD_COGS / FOOD_REVENUE) * 100', 'PCT', 'LOWER',
      'FNB_PRIME_COST', 'Rasio Prime Cost (Bahan + SDM)', 'Prime Cost Percentage', '((COGS + STORE_LABOR) / REVENUE) * 100', 'PCT', 'LOWER',
      'FNB_REV_SEAT', 'Pendapatan per Kursi Tersedia', 'Revenue per Available Seat Hour', 'REVENUE / SEAT_HOURS', 'CURRENCY', 'HIGHER',
      'COVERS_SERVED', 'Jumlah Transaksi/Tamu', 'Covers Served', 'PAX',
      'OUTLET_COUNT', 'Jumlah Gerai Beroperasi', 'Operating Outlets', 'COUNT', 'COMMODITY', 'NEGATIVE'),

    ('IND-CON', 'Konstruksi & EPC', 'Construction & EPC', 'Manajemen anggaran proyek berbasis termin, EAC/ETC, dan retensi kontraktor.', 'Project-based EPC accounting with progress billing, EAC/ETC, and retention tracking.',
      'CON_CPI', 'Indeks Kinerja Biaya Proyek (CPI)', 'Cost Performance Index', 'EARNED_VALUE / ACTUAL_COST', 'RATIO', 'HIGHER',
      'CON_EAC_VAR', 'Varians Estimasi Akhir Proyek (EAC)', 'Estimate at Completion Variance', 'CONTRACT_BUDGET - EAC', 'CURRENCY', 'HIGHER',
      'CON_GROSS_MARGIN', 'Margin Kotor Proyek (%)', 'Project Gross Margin %', '((PROJ_REV - PROJ_COGS) / PROJ_REV) * 100', 'PCT', 'HIGHER',
      'PROGRESS_PCT', 'Persentase Progres Fisik', 'Physical Completion %', 'PCT',
      'ACTIVE_RIG_DAYS', 'Hari Kerja Alat Berat/Tim', 'Equipment & Crew Days', 'DAYS', 'INTEREST_RATE', 'NEGATIVE'),

    ('IND-MIN', 'Pertambangan', 'Mining', 'Kontrol biaya ekstraksi per ton, stripping ratio, dan sensitivitas harga komoditas.', 'Extraction cost per ton, stripping ratio control, and commodity price sensitivity.',
      'MIN_CASH_COST', 'Biaya Tunai Produksi per Ton', 'Cash Cost per Ton', 'PRODUCTION_CASH_COST / TONS_PRODUCED', 'CURRENCY', 'LOWER',
      'MIN_STRIP_RATIO', 'Rasio Pengupasan Tanah (Stripping Ratio)', 'Stripping Ratio', 'OVERBURDEN_BCM / ORE_TONS', 'RATIO', 'LOWER',
      'MIN_EBITDA_TON', 'EBITDA per Metrik Ton', 'EBITDA per Metric Ton', 'EBITDA / TONS_SOLD', 'CURRENCY', 'HIGHER',
      'ORE_TONS', 'Volume Bijih/Batubara (Ton)', 'Ore/Coal Volume (MT)', 'TON',
      'FUEL_LITERS', 'Konsumsi Solar/BBM', 'Diesel Fuel Consumption', 'LITER', 'COMMODITY', 'POSITIVE'),

    ('IND-AGR', 'Perkebunan & Agribisnis', 'Plantation & Agriculture', 'Pengelolaan biaya pemeliharaan kebun, panen per hektar, dan biaya pengolahan CPO/hasil.', 'Estate upkeep budgeting, yield per hectare, and mill processing cost control.',
      'AGR_YIELD_HA', 'Produktivitas Panen per Hektar', 'Yield per Mature Hectare', 'HARVEST_TONS / MATURE_HECTARES', 'TON/HA', 'HIGHER',
      'AGR_UPKEEP_HA', 'Biaya Pemeliharaan per Hektar', 'Upkeep Cost per Hectare', 'UPKEEP_COST / TOTAL_HECTARES', 'CURRENCY', 'LOWER',
      'AGR_OER', 'Rendemen Ekstraksi Pabrik (OER)', 'Oil Extraction Rate', '(CRUDE_OIL_TONS / FFB_PROCESSED_TONS) * 100', 'PCT', 'HIGHER',
      'HARVEST_TONS', 'Tonase Panen (TBS/Hasil)', 'Harvest Tonnage', 'TON',
      'FERTILIZER_KG', 'Volume Pemupukan', 'Fertilizer Application Volume', 'KG', 'EXCHANGE_RATE', 'POSITIVE'),

    ('IND-LOG', 'Logistik & Transportasi', 'Logistics & Transportation', 'Utilisasi armada, biaya bahan bakar per km, dan margin per rute pengiriman.', 'Fleet utilization, fuel cost per km, and route profitability management.',
      'LOG_UTILIZATION', 'Tingkat Utilisasi Armada', 'Fleet Utilization Rate', '(ACTIVE_LOAD_DAYS / AVAILABLE_FLEET_DAYS) * 100', 'PCT', 'HIGHER',
      'LOG_COST_KM', 'Biaya Operasional per Kilometer', 'Operating Cost per Km', '(FLEET_COGS / TOTAL_KM) ', 'CURRENCY', 'LOWER',
      'LOG_FUEL_RATIO', 'Rasio Biaya BBM terhadap Pendapatan', 'Fuel Cost to Revenue %', '(FUEL_COST / REVENUE) * 100', 'PCT', 'LOWER',
      'TOTAL_KM', 'Jarak Tempuh Armada', 'Total Fleet Kilometers', 'KM',
      'SHIPMENT_COUNT', 'Jumlah Pengiriman', 'Total Shipments', 'COUNT', 'COMMODITY', 'NEGATIVE'),

    ('IND-SVC', 'Jasa Profesional & Konsultansi', 'Professional Services', 'Utilisasi konsultan, realization rate, dan margin per proyek/klien.', 'Consultant utilization, realization rate, and engagement margin analytics.',
      'SVC_UTILIZATION', 'Tingkat Utilisasi Jam Tertagih', 'Billable Utilization Rate', '(BILLABLE_HOURS / AVAILABLE_HOURS) * 100', 'PCT', 'HIGHER',
      'SVC_REALIZATION', 'Rasio Realisasi Penagihan', 'Billing Realization Rate', '(BILLED_REV / STANDARD_BILLABLE_VALUE) * 100', 'PCT', 'HIGHER',
      'SVC_REV_FTE', 'Pendapatan per Karyawan (FTE)', 'Revenue per FTE', 'REVENUE / TOTAL_FTE', 'CURRENCY', 'HIGHER',
      'BILLABLE_HOURS', 'Jam Konsultan Tertagih', 'Billable Hours', 'HOURS',
      'HEADCOUNT_FTE', 'Jumlah Staf Profesional (FTE)', 'Professional Headcount', 'FTE', 'INFLATION', 'NEGATIVE'),

    ('IND-RES', 'Properti & Real Estat', 'Real Estate & Property', 'Pengawasan CAPEX pengembangan lahan, marketing sales, dan recurring yield.', 'Land development CAPEX tracking, presales velocity, and recurring rental yield.',
      'RES_OCCUPANCY', 'Tingkat Okupansi Properti Sewa', 'Leased Occupancy Rate', '(LEASED_SQM / NLA_SQM) * 100', 'PCT', 'HIGHER',
      'RES_NOI_MARGIN', 'Margin Pendapatan Operasional Bersih (NOI)', 'Net Operating Income Margin', '(NOI / PROPERTY_REVENUE) * 100', 'PCT', 'HIGHER',
      'RES_PRESALES_ACH', 'Pencapaian Target Marketing Sales', 'Presales Target Achievement', '(ACTUAL_PRESALES / TARGET_PRESALES) * 100', 'PCT', 'HIGHER',
      'NLA_SQM', 'Luas Area Sewa Bersih (NLA)', 'Net Leasable Area', 'SQM',
      'UNITS_HANDED_OVER', 'Unit Serah Terima', 'Units Handed Over', 'UNIT', 'INTEREST_RATE', 'NEGATIVE'),

    ('IND-HSP', 'Perhotelan & Pariwisata', 'Hospitality', 'Pemantauan ADR, RevPAR, tingkat hunian kamar, dan biaya F&B hotel.', 'Hotel ADR, RevPAR, occupancy rate, and departmental F&B GOPPAR tracking.',
      'HSP_OCC', 'Tingkat Okupansi Kamar', 'Room Occupancy Rate', '(ROOMS_SOLD / ROOMS_AVAILABLE) * 100', 'PCT', 'HIGHER',
      'HSP_REVPAR', 'Pendapatan per Kamar Tersedia (RevPAR)', 'Revenue per Available Room', 'ROOM_REVENUE / ROOMS_AVAILABLE', 'CURRENCY', 'HIGHER',
      'HSP_GOP_MARGIN', 'Margin Gross Operating Profit (GOP)', 'GOP Margin %', '(GOP / TOTAL_REVENUE) * 100', 'PCT', 'HIGHER',
      'ROOMS_SOLD', 'Jumlah Malam Kamar Terjual', 'Room Nights Sold', 'NIGHTS',
      'ADR_RATE', 'Tarif Rata-Rata Kamar (ADR)', 'Average Daily Rate', 'CURRENCY', 'EXCHANGE_RATE', 'POSITIVE'),

    ('IND-HLT', 'Layanan Kesehatan & Rumah Sakit', 'Healthcare', 'Kontrol BOR tempat tidur, pendapatan per pasien, dan rasio beban farmasi/medis.', 'Hospital bed occupancy (BOR), revenue per patient, and medical supply ratio.',
      'HLT_BOR', 'Tingkat Hunian Tempat Tidur (BOR)', 'Bed Occupancy Rate', '(PATIENT_DAYS / AVAILABLE_BED_DAYS) * 100', 'PCT', 'BALANCED',
      'HLT_MED_RATIO', 'Rasio Beban Obat & Alkes terhadap Pendapatan', 'Medical Supply to Revenue %', '(MEDICAL_COGS / REVENUE) * 100', 'PCT', 'LOWER',
      'HLT_ALOS', 'Rata-Rata Lama Rawat Inap (ALOS)', 'Average Length of Stay', 'TOTAL_INPATIENT_DAYS / DISCHARGES', 'DAYS', 'LOWER',
      'INPATIENT_VISITS', 'Jumlah Kunjungan Rawat Inap', 'Inpatient Admissions', 'VISITS',
      'OUTPATIENT_VISITS', 'Jumlah Kunjungan Rawat Jalan', 'Outpatient Visits', 'VISITS', 'INFLATION', 'NEGATIVE'),

    ('IND-EDU', 'Pendidikan', 'Education', 'Perencanaan anggaran per siswa, rasio pengajar, dan tingkat retensi pendaftaran.', 'Tuition revenue planning, student-to-faculty ratios, and enrollment retention.',
      'EDU_ENROLL_RATE', 'Rasio Keterisian Kuota Siswa', 'Enrollment Capacity Fill Rate', '(ENROLLED_STUDENTS / SEAT_CAPACITY) * 100', 'PCT', 'HIGHER',
      'EDU_COST_STUDENT', 'Biaya Operasional per Siswa', 'Operating Cost per Student', '(OPEX + COGS) / ENROLLED_STUDENTS', 'CURRENCY', 'LOWER',
      'EDU_FACULTY_RATIO', 'Rasio Siswa per Pengajar', 'Student-to-Faculty Ratio', 'ENROLLED_STUDENTS / FACULTY_FTE', 'RATIO', 'BALANCED',
      'ACTIVE_STUDENTS', 'Jumlah Siswa/Mahasiswa Aktif', 'Active Enrolled Students', 'STUDENTS',
      'AVG_TUITION_FEE', 'Rata-rata SPP per Periode', 'Average Tuition Fee', 'CURRENCY', 'INFLATION', 'NEGATIVE'),

    ('IND-LVF', 'Peternakan & Perikanan', 'Livestock & Fisheries', 'Kontrol rasio konversi pakan (FCR), mortalitas, dan biaya per kg biomassa.', 'Feed conversion ratio (FCR), mortality control, and cost per kg biomass.',
      'LVF_FCR', 'Rasio Konversi Pakan (FCR)', 'Feed Conversion Ratio', 'FEED_KG_CONSUMED / BIOMASS_GAIN_KG', 'RATIO', 'LOWER',
      'LVF_MORTALITY', 'Tingkat Mortalitas (%)', 'Mortality Rate %', '(MORTALITY_HEADS / INITIAL_STOCK) * 100', 'PCT', 'LOWER',
      'LVF_COST_KG', 'Harga Pokok per Kilogram Panen', 'Production Cost per Kg', 'COGS / HARVEST_KG', 'CURRENCY', 'LOWER',
      'HARVEST_KG', 'Bobot Panen (Kg)', 'Harvest Biomass Weight', 'KG',
      'FEED_PRICE_KG', 'Harga Pakan per Kg', 'Feed Price per Kg', 'CURRENCY', 'COMMODITY', 'NEGATIVE'),

    ('IND-SAAS', 'Teknologi & SaaS', 'SaaS & Technology', 'Pengendalian ARR/MRR, NRR, CAC Payback, Cloud COGS, dan Rule of 40.', 'ARR/MRR growth, Net Revenue Retention, CAC Payback, Cloud COGS, and Rule of 40.',
      'SAAS_RULE40', 'Rule of 40 (Pertumbuhan + Margin EBITDA)', 'Rule of 40', 'ARR_GROWTH_PCT + EBITDA_MARGIN_PCT', 'PCT', 'HIGHER',
      'SAAS_NRR', 'Net Revenue Retention (NRR)', 'Net Revenue Retention %', '((START_ARR + EXPANSION - CHURN) / START_ARR) * 100', 'PCT', 'HIGHER',
      'SAAS_CAC_PAYBACK', 'Periode Pengembalian CAC', 'CAC Payback Months', 'CAC / (ARPA * GROSS_MARGIN_DEC)', 'MONTHS', 'LOWER',
      'ACTIVE_ARR', 'Annual Recurring Revenue (ARR)', 'Annual Recurring Revenue', 'CURRENCY',
      'CLOUD_COMPUTE_UNITS', 'Konsumsi Infrastruktur Cloud', 'Cloud Compute Units', 'UNITS', 'EXCHANGE_RATE', 'NEGATIVE'),

    ('IND-ENG', 'Energi & Utilitas', 'Energy & Utilities', 'Ketersediaan pembangkit, biaya pembangkitan per kWh, dan pengawasan CAPEX jaringan.', 'Plant availability, generation cost per kWh, and grid CAPEX asset tracking.',
      'ENG_COST_KWH', 'Biaya Produksi per kWh', 'Generation Cost per kWh', 'COGS / KWH_GENERATED', 'CURRENCY', 'LOWER',
      'ENG_AVAILABILITY', 'Faktor Ketersediaan Pembangkit', 'Plant Availability Factor', '(AVAILABLE_HOURS / TOTAL_HOURS) * 100', 'PCT', 'HIGHER',
      'ENG_LOSS_PCT', 'Rasio Susut Jaringan / Distribusi', 'Transmission/Distribution Loss %', '((GENERATED_KWH - BILLED_KWH) / GENERATED_KWH) * 100', 'PCT', 'LOWER',
      'KWH_DELIVERED', 'Energi Terjual (kWh/MWh)', 'Energy Delivered', 'MWH',
      'FUEL_HEAT_RATE', 'Konsumsi Energi Primer', 'Primary Fuel Consumption', 'MMBTU', 'REGULATION', 'MIXED'),

    ('IND-AUT', 'Otomotif', 'Automotive', 'Margin penjualan unit vs aftersales, perputaran suku cadang, dan kapasitas bengkel.', 'Unit sales vs aftersales margin mix, spare parts turnover, and workshop bay yield.',
      'AUT_AFTERSALES_MIX', 'Kontribusi Laba Kotor Aftersales', 'Aftersales Gross Profit Mix %', '(AFTERSALES_GP / TOTAL_GP) * 100', 'PCT', 'HIGHER',
      'AUT_BAY_UTIL', 'Utilisasi Stall Bengkel', 'Service Bay Utilization %', '(BILLED_BAY_HOURS / AVAILABLE_BAY_HOURS) * 100', 'PCT', 'HIGHER',
      'AUT_PARTS_TURN', 'Perputaran Persediaan Suku Cadang', 'Spare Parts Inventory Turnover', 'PARTS_COGS / AVG_PARTS_INVENTORY', 'RATIO', 'HIGHER',
      'UNITS_SOLD', 'Volume Penjualan Unit Kendaraan', 'Vehicle Units Sold', 'UNIT',
      'WORKSHOP_ORDERS', 'Jumlah Work Order Servis', 'Service Work Orders', 'COUNT', 'INTEREST_RATE', 'NEGATIVE'),

    ('IND-TEL', 'Telekomunikasi', 'Telecommunications', 'ARPU pelanggan, biaya akuisisi, utilisasi menara/bandwidth, dan rasio CAPEX.', 'Subscriber ARPU, churn rate, network OPEX per site, and CAPEX intensity.',
      'TEL_ARPU', 'Pendapatan Rata-Rata per Pengguna (ARPU)', 'Average Revenue Per User', 'MONTHLY_REVENUE / AVG_SUBSCRIBERS', 'CURRENCY', 'HIGHER',
      'TEL_CAPEX_INT', 'Intensitas CAPEX terhadap Pendapatan', 'CAPEX Intensity %', '(CAPEX / REVENUE) * 100', 'PCT', 'BALANCED',
      'TEL_EBITDA_AL', 'Margin EBITDA Setelah Sewa Menara', 'EBITDAaL Margin %', '((EBITDA - TOWER_LEASE) / REVENUE) * 100', 'PCT', 'HIGHER',
      'ACTIVE_SUBSCRIBERS', 'Jumlah Pelanggan Aktif', 'Active Subscribers', 'SUBS',
      'ACTIVE_SITES', 'Jumlah Menara / Node Aktif', 'Active Network Sites', 'SITES', 'EXCHANGE_RATE', 'NEGATIVE'),

    ('IND-FIN', 'Jasa Keuangan Non-Bank', 'Financial Services', 'Rasio BOPO, Net Interest/Fee Margin, dan pencadangan risiko kredit.', 'Cost-to-income ratio (BOPO), net fee/spread margin, and credit provisioning.',
      'FIN_BOPO', 'Rasio Biaya Operasional terhadap Pendapatan (BOPO)', 'Cost-to-Income Ratio (BOPO)', '(OPEX / OPERATING_REVENUE) * 100', 'PCT', 'LOWER',
      'FIN_NIM', 'Margin Bunga / Jasa Bersih', 'Net Interest / Spread Margin %', '(NET_FINANCE_MARGIN / EARNING_ASSETS) * 100', 'PCT', 'HIGHER',
      'FIN_NPL_RATIO', 'Rasio Kredit/Pembiayaan Bermasalah', 'Non-Performing Ratio %', '(NPL_BALANCE / TOTAL_PORTFOLIO) * 100', 'PCT', 'LOWER',
      'EARNING_PORTFOLIO', 'Nilai Portofolio Pembiayaan', 'Earning Portfolio Balance', 'CURRENCY',
      'ACTIVE_BORROWERS', 'Jumlah Nasabah Aktif', 'Active Customers', 'COUNT', 'INTEREST_RATE', 'MIXED');

  FOR v_tpl IN SELECT * FROM _seed_industries LOOP
    INSERT INTO public.industry_templates (industry_code, industry_name_id, industry_name_en, description_id, description_en, is_active)
    VALUES (v_tpl.industry_code, v_tpl.name_id, v_tpl.name_en, v_tpl.desc_id, v_tpl.desc_en, TRUE)
    ON CONFLICT (industry_code) DO UPDATE
      SET industry_name_id = EXCLUDED.industry_name_id,
          industry_name_en = EXCLUDED.industry_name_en,
          description_id = EXCLUDED.description_id,
          description_en = EXCLUDED.description_en
    RETURNING id INTO v_tpl_id;

    INSERT INTO public.industry_template_versions (template_id, version_number, version_label, is_latest, coa_blueprint_json)
    VALUES (
      v_tpl_id, 1, 'v1.0', TRUE,
      jsonb_build_array(
        jsonb_build_object('code', '4100', 'name_id', 'Pendapatan Utama ' || v_tpl.name_id, 'type', 'REVENUE'),
        jsonb_build_object('code', '5100', 'name_id', 'Beban Pokok ' || v_tpl.name_id, 'type', 'COGS'),
        jsonb_build_object('code', '6100', 'name_id', 'Beban Operasional & SDM', 'type', 'OPEX'),
        jsonb_build_object('code', '1500', 'name_id', 'Belanja Modal (CAPEX)', 'type', 'CAPEX')
      )
    )
    ON CONFLICT (template_id, version_number) DO UPDATE
      SET coa_blueprint_json = EXCLUDED.coa_blueprint_json
    RETURNING id INTO v_ver_id;

    -- 3 Industry KPIs
    INSERT INTO public.industry_kpis (template_version_id, kpi_code, kpi_name_id, kpi_name_en, formula_expression, unit, favorable_direction)
    VALUES
      (v_ver_id, v_tpl.kpi1_code, v_tpl.kpi1_id, v_tpl.kpi1_en, v_tpl.kpi1_expr, v_tpl.kpi1_unit, v_tpl.kpi1_dir),
      (v_ver_id, v_tpl.kpi2_code, v_tpl.kpi2_id, v_tpl.kpi2_en, v_tpl.kpi2_expr, v_tpl.kpi2_unit, v_tpl.kpi2_dir),
      (v_ver_id, v_tpl.kpi3_code, v_tpl.kpi3_id, v_tpl.kpi3_en, v_tpl.kpi3_expr, v_tpl.kpi3_unit, v_tpl.kpi3_dir)
    ON CONFLICT (template_version_id, kpi_code) DO NOTHING;

    -- Core Industry Budget Line Templates (idempotent check)
    IF NOT EXISTS (SELECT 1 FROM public.industry_budget_templates WHERE template_version_id = v_ver_id) THEN
      INSERT INTO public.industry_budget_templates (template_version_id, line_code, line_name_id, line_name_en, account_type, canonical_line_code, cost_behavior, default_driver_code) VALUES
        (v_ver_id, 'REV_MAIN', 'Pendapatan Utama ' || v_tpl.name_id, 'Primary Revenue - ' || v_tpl.name_en, 'REVENUE', 'REV_OPERATING', 'VARIABLE', v_tpl.drv1_code),
        (v_ver_id, 'COGS_DIRECT', 'Beban Pokok Langsung ' || v_tpl.name_id, 'Direct Cost - ' || v_tpl.name_en, 'COGS', 'COGS_MATERIAL', 'VARIABLE', v_tpl.drv1_code),
        (v_ver_id, 'OPEX_HR', 'Beban SDM & Tunjangan', 'Personnel & Benefits', 'OPEX', 'OPEX_PERSONNEL', 'FIXED', NULL),
        (v_ver_id, 'OPEX_OPS', 'Beban Operasional & Umum', 'Operating & G&A Expense', 'OPEX', 'OPEX_GA', 'SEMI_VARIABLE', v_tpl.drv2_code),
        (v_ver_id, 'CAPEX_CORE', 'Investasi Aset Operasional', 'Core Operational CAPEX', 'CAPEX', 'CAPEX_ASSET', 'NON_APPLICABLE', NULL);
    END IF;

    -- 2 Industry Forecast Drivers
    INSERT INTO public.industry_forecast_drivers (template_version_id, driver_code, driver_name_id, driver_name_en, unit_label, default_method)
    VALUES
      (v_ver_id, v_tpl.drv1_code, v_tpl.drv1_id, v_tpl.drv1_en, v_tpl.drv1_unit, 'DRIVER_BASED'),
      (v_ver_id, v_tpl.drv2_code, v_tpl.drv2_id, v_tpl.drv2_en, v_tpl.drv2_unit, 'DRIVER_BASED')
    ON CONFLICT (template_version_id, driver_code) DO NOTHING;

    -- Macro Sensitivity Baseline
    IF NOT EXISTS (SELECT 1 FROM public.industry_exposures WHERE template_id = v_tpl_id AND indicator_category = v_tpl.macro_cat) THEN
      INSERT INTO public.industry_exposures (template_id, indicator_category, typical_sensitivity_direction, notes)
      VALUES (v_tpl_id, v_tpl.macro_cat, v_tpl.macro_dir, 'Baseline sensitivity mapping for ' || v_tpl.name_en);
    END IF;
  END LOOP;
END $$;
