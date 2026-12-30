import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { hashPassword } from '../security/password.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

function buildMinimalPdf(title: string): Buffer {
  const safe = title.replace(/[()\\]/g, ' ');
  const content = `BT /F1 14 Tf 50 720 Td (${safe}) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${content.length} >> stream
${content}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000334 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
404
%%EOF
`;
  return Buffer.from(pdf, 'utf8');
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const DOCTOR_EXPERIENCES_SEED: Record<
  string,
  ReadonlyArray<{ institution: string; roleTitle: string; startYear: number; endYear: number | null }>
> = {
  'dokter-umum': [
    { institution: 'Clinic Fourteens', roleTitle: 'General Practitioner', startYear: 2021, endYear: null },
    { institution: 'RSUPN Dr. Cipto Mangunkusumo', roleTitle: 'Internship Physician', startYear: 2018, endYear: 2020 },
  ],
  'penyakit-dalam': [
    { institution: 'Clinic Fourteens', roleTitle: 'Internal Medicine Specialist', startYear: 2020, endYear: null },
    { institution: 'RSUP Fatmawati', roleTitle: 'Internal Medicine Resident', startYear: 2016, endYear: 2020 },
  ],
  anak: [
    { institution: 'Clinic Fourteens', roleTitle: 'Pediatric Specialist', startYear: 2022, endYear: null },
    { institution: 'RSAB Harapan Kita', roleTitle: 'Pediatrician', startYear: 2018, endYear: 2022 },
  ],
  'kulit-kelamin': [
    { institution: 'Clinic Fourteens', roleTitle: 'Dermatology Specialist', startYear: 2021, endYear: null },
    { institution: 'RSUD Dr. Soetomo', roleTitle: 'Dermatology Resident', startYear: 2017, endYear: 2021 },
  ],
  tht: [
    { institution: 'Clinic Fourteens', roleTitle: 'ENT Specialist (Sp.THT-KL)', startYear: 2019, endYear: null },
    { institution: 'RSUP Dr. Kariadi', roleTitle: 'ENT Associate Physician', startYear: 2015, endYear: 2019 },
  ],
};

async function seed() {
  const connectionString = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_ADMIN_URL or DATABASE_URL is required');

  const mediaRoot = process.env.MEDIA_LOCAL_DIR ?? './media-storage';
  const credDir = path.join(mediaRoot, 'credentials');
  await fs.mkdir(credDir, { recursive: true });

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query('BEGIN');

    // 1. Master Data: 5 V1 Doctor Specializations
    const specs = [
      ['Dokter Umum', 'dokter-umum'],
      ['Penyakit Dalam', 'penyakit-dalam'],
      ['Anak', 'anak'],
      ['Kulit & Kelamin', 'kulit-kelamin'],
      ['THT', 'tht'],
    ] as const;
    for (const [name, slug] of specs) {
      await client.query(
        `INSERT INTO doctor_specializations (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name`,
        [name, slug],
      );
    }

    // 2. Master Data: 3 Golongan Obat Classifications
    const classes = [
      ['OBAT_BEBAS', 'Obat Bebas', '#16A34A'],
      ['OBAT_BEBAS_TERBATAS', 'Obat Bebas Terbatas', '#2563EB'],
      ['OBAT_KERAS', 'Obat Keras', '#DC2626'],
    ] as const;
    for (const [code, displayName, badgeColor] of classes) {
      await client.query(
        `INSERT INTO drug_classifications (code, display_name, badge_color, is_system_locked)
         VALUES ($1, $2, $3, true) ON CONFLICT (code) DO UPDATE SET display_name = EXCLUDED.display_name`,
        [code, displayName, badgeColor],
      );
    }

    // 3. Master Data: 4 Dosage Forms
    const forms = [
      ['10', 'Tablet'],
      ['01', 'Capsule'],
      ['37', 'Syrup'],
      ['29', 'Topical Cream'],
    ] as const;
    for (const [bpomCode, name] of forms) {
      await client.query(
        `INSERT INTO dosage_forms (bpom_code, name) VALUES ($1, $2) ON CONFLICT (bpom_code) DO UPDATE SET name = EXCLUDED.name`,
        [bpomCode, name],
      );
    }

    // 4. Master Data: 4 Indonesian Manufacturers
    const manufacturers = [
      ['PT Kalbe Farma Tbk', 'Bekasi', 'Indonesia', 'CPOB certified solid and liquid lines'],
      ['PT Kimia Farma Tbk', 'Jakarta', 'Indonesia', 'CPOB certified national pharmaceutical plant'],
      ['PT Dexa Medica', 'Palembang', 'Indonesia', 'CPOB certified sterile and oral facilities'],
      ['PT Sanbe Farma', 'Bandung', 'Indonesia', 'CPOB certified antibiotic and OTC facilities'],
    ] as const;
    for (const [company, city, country, notes] of manufacturers) {
      await client.query(
        `INSERT INTO manufacturers (company_name, city, country, default_cpob_notes)
         VALUES ($1, $2, $3, $4) ON CONFLICT (company_name) DO UPDATE SET city = EXCLUDED.city`,
        [company, city, country, notes],
      );
    }

    // 5. Master Data: 6 Medicine Categories
    const categories = [
      ['Demam & Nyeri', 'demam-nyeri', 'Fever and everyday pain relief medicines'],
      ['Batuk & Flu', 'batuk-flu', 'Cough, congestion, and seasonal cold relief'],
      ['Pencernaan', 'pencernaan', 'Digestive and gastric support remedies'],
      ['Alergi & Kulit', 'alergi-kulit', 'Allergy relief and topical skin treatments'],
      ['Antibiotik Resep', 'antibiotik-resep', 'Prescription-only bacterial infection care'],
      ['Vitamin & Imunitas', 'vitamin-imunitas', 'Daily supplements and immunity support'],
    ] as const;
    for (const [name, slug, desc] of categories) {
      await client.query(
        `INSERT INTO medicine_categories (name, slug, description) VALUES ($1, $2, $3) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name`,
        [name, slug, desc],
      );
    }

    // Look up IDs
    const specRows = await client.query<{ id: string; slug: string }>('SELECT id, slug FROM doctor_specializations');
    const classRows = await client.query<{ id: string; code: string }>('SELECT id, code FROM drug_classifications');
    const formRows = await client.query<{ id: string; bpom_code: string }>('SELECT id, bpom_code FROM dosage_forms');
    const mfgRows = await client.query<{ id: string; company_name: string }>('SELECT id, company_name FROM manufacturers');
    const catRows = await client.query<{ id: string; slug: string }>('SELECT id, slug FROM medicine_categories');

    const specMap = new Map(specRows.rows.map((r) => [r.slug, r.id]));
    const classMap = new Map(classRows.rows.map((r) => [r.code, r.id]));
    const formMap = new Map(formRows.rows.map((r) => [r.bpom_code.trim(), r.id]));
    const mfgMap = new Map(mfgRows.rows.map((r) => [r.company_name, r.id]));
    const catMap = new Map(catRows.rows.map((r) => [r.slug, r.id]));

    // 6. Staff, Doctors & Customers (Argon2id hashed password)
    const defaultPwHash = await hashPassword('ClinicFourteens#2026');
    const accounts = [
      ['dev@clinicfourteens.local', 'Raka Pratama', '081200000001', 'DEVELOPER'],
      ['manager@clinicfourteens.local', 'Nadia Kusuma', '081200000002', 'ADMIN_MANAGER'],
      ['admin@clinicfourteens.local', 'Dimas Hidayat', '081200000003', 'BASIC_ADMIN'],
      ['budi.santoso@clinicfourteens.local', 'Budi Santoso', '081200000101', 'CUSTOMER'],
      ['siti.rahma@clinicfourteens.local', 'Siti Rahma', '081200000102', 'CUSTOMER'],
    ] as const;

    for (const [email, fullName, phone, role] of accounts) {
      await client.query(
        `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
         VALUES ($1, $2, $3, $4::user_role_enum, 'ACTIVE', $5, now())
         ON CONFLICT (email) DO NOTHING`,
        [email, fullName, phone, role, defaultPwHash],
      );
    }

    const doctors = [
      {
        email: 'dr.andi@clinicfourteens.local',
        name: 'dr. Andi Wijaya',
        phone: '081200000201',
        spec: 'dokter-umum',
        str: '3111100123456701',
        sip: 'SIP/C14/DU/2026/001',
        generalFee: 50000n,
        rxFee: 35000n,
        apptFee: 120000n,
        avail: 'ONLINE',
      },
      {
        email: 'dr.laras@clinicfourteens.local',
        name: 'dr. Larasati Putri, Sp.PD',
        phone: '081200000202',
        spec: 'penyakit-dalam',
        str: '3111100123456702',
        sip: 'SIP/C14/PD/2026/002',
        generalFee: 85000n,
        rxFee: 60000n,
        apptFee: 220000n,
        avail: 'ONLINE',
      },
      {
        email: 'dr.fajar@clinicfourteens.local',
        name: 'dr. Fajar Nugroho, Sp.A',
        phone: '081200000203',
        spec: 'anak',
        str: '3111100123456703',
        sip: 'SIP/C14/AN/2026/003',
        generalFee: 80000n,
        rxFee: 55000n,
        apptFee: 200000n,
        avail: 'LEMBUR',
      },
      {
        email: 'dr.maya@clinicfourteens.local',
        name: 'dr. Maya Puspita, Sp.KK',
        phone: '081200000204',
        spec: 'kulit-kelamin',
        str: '3111100123456704',
        sip: 'SIP/C14/KK/2026/004',
        generalFee: 90000n,
        rxFee: 65000n,
        apptFee: 240000n,
        avail: 'ONLINE',
      },
      {
        email: 'dr.hendra@clinicfourteens.local',
        name: 'dr. Hendra Gunawan, Sp.THT-KL',
        phone: '081200000205',
        spec: 'tht',
        str: '3111100123456705',
        sip: 'SIP/C14/TH/2026/005',
        generalFee: 85000n,
        rxFee: 60000n,
        apptFee: 215000n,
        avail: 'OFFLINE',
      },
    ] as const;

    for (const doc of doctors) {
      const userRes = await client.query<{ id: string }>(
        `INSERT INTO users (email, full_name, phone, role, status, password_hash, email_verified_at)
         VALUES ($1, $2, $3, 'DOCTOR', 'ACTIVE', $4, now())
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
         RETURNING id`,
        [doc.email, doc.name, doc.phone, defaultPwHash],
      );
      const userId = userRes.rows[0]?.id;
      if (!userId) continue;

      const strKey = `credentials/${doc.spec}-str.pdf`;
      const sipKey = `credentials/${doc.spec}-sip.pdf`;
      await fs.writeFile(path.join(mediaRoot, strKey), buildMinimalPdf(`STR Verification ${doc.name} - ${doc.str}`));
      await fs.writeFile(path.join(mediaRoot, sipKey), buildMinimalPdf(`SIP Clinic Fourteens ${doc.name} - ${doc.sip}`));

      await client.query(
        `INSERT INTO doctor_profiles (
           user_id, specialization_id, bio, general_chat_fee_idr, obat_keras_chat_fee_idr,
           appointment_fee_idr, str_number, sip_number, sip_expiry_date, str_pdf_media_key,
           sip_pdf_media_key, availability_status, break_blocked
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::doc_avail_enum,true)
         ON CONFLICT (user_id) DO NOTHING`,
        [
          userId,
          specMap.get(doc.spec),
          `Licensed Indonesian specialist practicing at Clinic Fourteens (${doc.spec}).`,
          doc.generalFee.toString(),
          doc.rxFee.toString(),
          doc.apptFee.toString(),
          doc.str,
          doc.sip,
          addDaysIso(1825),
          strKey,
          sipKey,
          doc.avail,
        ],
      );

      // Realistic work experience history (idempotent via unique index)
      const expRows = DOCTOR_EXPERIENCES_SEED[doc.spec] ?? [];
      for (let idx = 0; idx < expRows.length; idx++) {
        const exp = expRows[idx]!;
        await client.query(
          `INSERT INTO doctor_experiences (doctor_id, institution, role_title, start_year, end_year, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (doctor_id, institution, role_title, start_year) DO NOTHING`,
          [userId, exp.institution, exp.roleTitle, exp.startYear, exp.endYear, idx],
        );
      }
    }

    // 7. 12 BPOM-Verified Medicines across all 3 Golongan Obat
    const products = [
      ['paracetamol-500mg', 'Paracetamol 500mg', 12000n, 'demam-nyeri', 'OBAT_BEBAS', '10', 'PT Kimia Farma Tbk', 'dokter-umum', 'DBL2514000110A1', 'Paracetamol 500 mg'],
      ['ibuprofen-200mg', 'Ibuprofen 200mg', 18000n, 'demam-nyeri', 'OBAT_BEBAS_TERBATAS', '10', 'PT Kalbe Farma Tbk', 'dokter-umum', 'DTL2514000210A1', 'Ibuprofen 200 mg'],
      ['antacid-mint-chewable', 'Antacid Mint Chewable', 15000n, 'pencernaan', 'OBAT_BEBAS', '10', 'PT Kalbe Farma Tbk', 'penyakit-dalam', 'DBL2514000310A1', 'Aluminium Hydroxide 200 mg, Magnesium Hydroxide 200 mg'],
      ['vitamin-c-500mg', 'Vitamin C 500mg', 25000n, 'vitamin-imunitas', 'OBAT_BEBAS', '10', 'PT Kalbe Farma Tbk', 'dokter-umum', 'DBL2514000410A1', 'Ascorbic Acid 500 mg'],
      ['cough-relief-syrup', 'Cough Relief Syrup 60ml', 32000n, 'batuk-flu', 'OBAT_BEBAS_TERBATAS', '37', 'PT Kimia Farma Tbk', 'tht', 'DTL2514001437A1', 'Dextromethorphan HBr 10 mg/5 ml'],
      ['oral-rehydration-salt', 'Oral Rehydration Salt', 9000n, 'pencernaan', 'OBAT_BEBAS', '10', 'PT Kimia Farma Tbk', 'anak', 'DBL2514000610A1', 'Sodium Chloride, Potassium Chloride, Glucose'],
      ['cetirizine-10mg', 'Cetirizine 10mg', 22000n, 'alergi-kulit', 'OBAT_BEBAS_TERBATAS', '10', 'PT Dexa Medica', 'kulit-kelamin', 'DTL2514000710A1', 'Cetirizine HCl 10 mg'],
      ['zinc-sulfate-20mg', 'Zinc Sulfate 20mg', 21000n, 'vitamin-imunitas', 'OBAT_BEBAS', '10', 'PT Sanbe Farma', 'anak', 'DBL2514000810A1', 'Zinc Sulfate Monohydrate 20 mg'],
      ['amoxicillin-500mg', 'Amoxicillin 500mg', 28000n, 'antibiotik-resep', 'OBAT_KERAS', '01', 'PT Sanbe Farma', 'dokter-umum', 'DKL2414002801A1', 'Amoxicillin Trihydrate 500 mg'],
      ['azithromycin-500mg', 'Azithromycin 500mg', 85000n, 'antibiotik-resep', 'OBAT_KERAS', '10', 'PT Dexa Medica', 'penyakit-dalam', 'DKL2414002910A1', 'Azithromycin Dihydrate 500 mg'],
      ['mometasone-cream', 'Mometasone Furoate Cream 10g', 54000n, 'alergi-kulit', 'OBAT_KERAS', '29', 'PT Kalbe Farma Tbk', 'kulit-kelamin', 'DKL2414003029A1', 'Mometasone Furoate 0.1%'],
      ['omeprazole-20mg', 'Omeprazole 20mg', 42000n, 'pencernaan', 'OBAT_KERAS', '01', 'PT Dexa Medica', 'penyakit-dalam', 'DKL2414003101A1', 'Omeprazole 20 mg'],
    ] as const;

    for (let i = 0; i < products.length; i++) {
      const p = products[i];
      if (!p) continue;
      const [slug, name, priceIdr, cat, cls, form, mfg, spec, bpomNie, ingredient] = p;
      const prodRes = await client.query<{ id: string }>(
        `INSERT INTO products (
           slug, name, price_idr, category_id, classification_id, dosage_form_id, manufacturer_id,
           recommended_spec_id, bpom_nie, bpom_issue_date, bpom_valid_until, cpob_cert_ref,
           active_ingredients, indications, target_symptoms, dosage_administration,
           contraindications, side_effects, storage_conditions, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'PUBLISHED')
         ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [
          slug,
          name,
          priceIdr.toString(),
          catMap.get(cat),
          classMap.get(cls),
          formMap.get(form),
          mfgMap.get(mfg),
          specMap.get(spec),
          bpomNie,
          addDaysIso(-365),
          addDaysIso(1460),
          `CPOB-ID-2025-04${String(i + 10).padStart(2, '0')}`,
          ingredient,
          `Clinically indicated support for ${name}.`,
          `Common symptoms covered under ${cat.replace('-', ' ')}.`,
          'Follow package label or licensed doctor instructions.',
          'Hypersensitivity to active ingredients.',
          'Mild gastrointestinal discomfort in sensitive individuals.',
          'Store below 30C in a dry place away from direct sunlight.',
        ],
      );
      const productId = prodRes.rows[0]?.id;
      if (!productId) continue;

      // Batch 1 intentionally within <= 90 days of expiry for Paracetamol to test 90d Admin alert KPI
      const isNearExpiry = i === 0;
      const mfgDate = isNearExpiry ? addDaysIso(-300) : addDaysIso(-90);
      const expDate = isNearExpiry ? addDaysIso(45) : addDaysIso(540);
      const alertStatus = isNearExpiry ? 'EXPIRING_90D' : 'OK';
      const lotCode = `LOT-202604-${String(1000 + i).padStart(4, '0')}`;

      await client.query(
        `INSERT INTO product_batches (
           product_id, batch_lot_code, manufacture_date, expiry_date, quantity, alert_status
         ) VALUES ($1,$2,$3,$4,$5,$6::batch_alert_enum)
         ON CONFLICT (product_id, batch_lot_code) DO NOTHING`,
        [productId, lotCode, mfgDate, expDate, isNearExpiry ? 25 : 120, alertStatus],
      );
    }

    // 8. 4 Published + 1 Draft SEO Health Articles
    const managerRes = await client.query<{ id: string }>(`SELECT id FROM users WHERE email = 'manager@clinicfourteens.local'`);
    const adminRes = await client.query<{ id: string }>(`SELECT id FROM users WHERE email = 'admin@clinicfourteens.local'`);
    const managerId = managerRes.rows[0]?.id;
    const adminId = adminRes.rows[0]?.id;

    if (managerId && adminId) {
      const articles = [
        ['how-to-verify-bpom-nie', 'How to Verify a 15-Character BPOM NIE Before Buying Medicine', 'Pharmacy & BPOM', 'PUBLISHED', managerId, managerId],
        ['understanding-golongan-obat', 'Understanding Obat Bebas, Bebas Terbatas, and Obat Keras Badges', 'Medication Safety', 'PUBLISHED', managerId, managerId],
        ['preparing-for-15-min-teleconsultation', 'Preparing for Your 15-Minute Specialist Live Chat Consultation', 'Telemedicine', 'PUBLISHED', adminId, managerId],
        ['when-to-book-clinic-appointment', 'When to Book a 30-Minute In-Clinic Appointment Instead of Chat', 'Clinic Visits', 'PUBLISHED', adminId, managerId],
        ['draft-antibiotic-stewardship-guide', 'Draft: Antibiotic Stewardship at Home', 'Medication Safety', 'DRAFT', adminId, null],
      ] as const;

      for (const [slug, title, category, status, authorId, reviewerId] of articles) {
        await client.query(
          `INSERT INTO seo_articles (
             slug, title, category, meta_title, meta_description, body_sanitized_html,
             status, author_id, reviewer_id, published_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::article_status_enum,$8,$9,CASE WHEN $7 = 'PUBLISHED' THEN now() ELSE NULL END)
           ON CONFLICT (slug) DO NOTHING`,
          [
            slug,
            title,
            category,
            title,
            `Clinic Fourteens clinical guidance: ${title}.`,
            `<p>${title}. Always verify medicine provenance and consult a licensed Indonesian specialist when symptoms persist.</p>`,
            status,
            authorId,
            reviewerId,
          ],
        );
      }

      // 8b. Realistic article -> drug category/tag links for Health Articles & Specific Drug Page integration
      const articleDrugLinks = [
        ['how-to-verify-bpom-nie', 'demam-nyeri', 'FACT_CHECK'],
        ['how-to-verify-bpom-nie', 'batuk-flu', 'FACT_CHECK'],
        ['understanding-golongan-obat', 'antibiotik-resep', 'FACT_CHECK'],
        ['understanding-golongan-obat', 'alergi-kulit', 'MEDICATION_GUIDE'],
        ['preparing-for-15-min-teleconsultation', 'demam-nyeri', 'DISEASE_TOPIC'],
        ['preparing-for-15-min-teleconsultation', 'pencernaan', 'DISEASE_TOPIC'],
        ['when-to-book-clinic-appointment', 'batuk-flu', 'DISEASE_TOPIC'],
        ['when-to-book-clinic-appointment', 'vitamin-imunitas', 'PREVENTION'],
        ['draft-antibiotic-stewardship-guide', 'antibiotik-resep', 'FACT_CHECK'],
      ] as const;

      for (const [articleSlug, catSlug, articleTag] of articleDrugLinks) {
        const categoryId = catMap.get(catSlug);
        if (!categoryId) continue;
        await client.query(
          `INSERT INTO article_drug_categories (article_id, category_id, article_tag)
           SELECT a.id, $2::uuid, $3
           FROM seo_articles a
           WHERE a.slug = $1
           ON CONFLICT (article_id, category_id)
           DO UPDATE SET article_tag = EXCLUDED.article_tag`,
          [articleSlug, categoryId, articleTag],
        );
      }
    }

    // 9. 1 Active OTC_ONLY Coupon
    await client.query(
      `INSERT INTO coupons (
         code, scope, discount_type, discount_value, max_discount_idr, min_otc_spend_idr,
         max_uses, per_user_limit, starts_at, ends_at, is_active
       ) VALUES ('SEHATOTC10', 'OTC_ONLY', 'PERCENTAGE', 10, 50000, 50000, 500, 1, now() - INTERVAL '1 day', now() + INTERVAL '90 days', true)
       ON CONFLICT (code) DO NOTHING`,
    );

    // 9b. Default Courier Services configuration (idempotent, preserves admin edits)
    const courierServices = [
      ['CF-REG', 'Regular Courier (Nationwide)', 'REGULAR', '18000', '2-4 business days', 'REGULAR'],
      ['CF-SD', 'Instant / Same-Day Delivery', 'SAME_DAY', '22000', 'Same-day (2-6 hours)', 'SAME_DAY'],
      ['CF-PICKUP', 'Clinic Fourteens Self-Pickup', 'CLINIC_SELF_PICKUP', '0', 'Ready in 1-2 hours after payment', 'CLINIC_SELF_PICKUP'],
      ['GOSEND', 'GoSend Instant', 'INSTANT', '20000', '1-2 hours (Jabodetabek)', 'brand-logo/gosend.webp'],
      ['GRAB_EXPRESS', 'GrabExpress Same-Day', 'SAME_DAY', '18000', '2-4 hours (Jabodetabek)', 'brand-logo/grab-express.webp'],
    ] as const;
    for (const [code, displayName, fulfillmentMode, baseRateIdr, etaLabel, logoSlot] of courierServices) {
      await client.query(
        `INSERT INTO courier_services (
           code, display_name, fulfillment_mode, base_rate_idr, eta_label, logo_slot, is_active
         ) VALUES ($1, $2, $3::fulfillment_enum, $4::bigint, $5, $6, true)
         ON CONFLICT (code) DO NOTHING`,
        [code, displayName, fulfillmentMode, baseRateIdr, etaLabel, logoSlot],
      );
    }

    // 10. FAQ / Usage Guide Entries
    const faqs = [
      ['faq-bpom-nie', 'Pharmacy & BPOM', 'How does Clinic Fourteens verify medicines?', 'Every medicine lists a 15-character BPOM NIE, CPOB certificate reference, manufacturer origin, and FEFO batch expiry.', 1],
      ['faq-obat-keras', 'Obat Keras & E-Prescription', 'Why is Add-to-Cart disabled on Obat Keras products?', 'Obat Keras medicines require a doctor-signed Ed25519 E-Prescription plus fresh 16-digit KTP NIK re-entry and Face Confirmation before online or clinic pickup fulfillment.', 2],
      ['faq-live-chat', 'Live Chat', 'How long does a specialist live chat session last?', 'Each paid consultation includes a 15-minute window starting on the doctor’s first reply, followed by Wrap-Up and dual-agreement closure.', 3],
      ['faq-appointments', 'Clinic Appointments', 'How far in advance must I book a clinic appointment?', '30-minute WIB clinic slots (09:00–16:00) require at least 2 calendar days advance booking and doctor confirmation before the 24-hour payment hold.', 4],
      ['faq-paid-finality', 'Payments & Paid Finality', 'Can I cancel or refund an order or consultation after paying?', 'No. Once payment is confirmed as PAID, transactions in Clinic Fourteens are final and cannot be cancelled or refunded.', 5],
      ['faq-uupdp-privacy', 'Privacy & UU PDP', 'How is my KTP NIK and live chat data protected?', 'KTP NIK, face payloads, linked wallet tokens, and chat messages are encrypted at rest with AES-256-GCM. Operational admins never receive chat transcripts or raw KTP exports.', 6],
    ] as const;
    for (const [slug, topic, question, answer, sortOrder] of faqs) {
      await client.query(
        `INSERT INTO faq_entries (slug, topic, question, answer, sort_order)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO UPDATE SET answer = EXCLUDED.answer`,
        [slug, topic, question, answer, sortOrder],
      );
    }

    await client.query('COMMIT');
    console.log('Deterministic seed completed successfully.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
