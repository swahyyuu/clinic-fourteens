import crypto from 'node:crypto';
import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { hashPassword } from '../security/password.js';
import { encryptAead, signPrescriptionEd25519 } from '../security/crypto.js';
import { buildChatMessageAad } from '../modules/live-chat/helpers.js';

dotenv.config({ path: '../.env' });
dotenv.config();

const { Client } = pg;

function detUuid(key: string): string {
  const hash = crypto.createHash('sha256').update(`cf-seed-v3:${key}`).digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function getSeedCryptoKeys(): { aeadKey: string; rxPrivateKeyPem: string } {
  let aeadKey = process.env.AEAD_MASTER_KEY_V1;
  if (!aeadKey || Buffer.from(aeadKey, 'base64').length !== 32) {
    aeadKey = crypto.createHash('sha256').update('cf-dev-seed-aead-fallback-v1').digest('base64');
  }
  let rxPrivateKeyPem = process.env.RX_SIGNING_PRIVATE_KEY_V1;
  if (!rxPrivateKeyPem) {
    const pair = crypto.generateKeyPairSync('ed25519');
    rxPrivateKeyPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  }
  return { aeadKey, rxPrivateKeyPem };
}

function daysFromNowIso(days: number, hourUtc = 3, minuteUtc = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hourUtc, minuteUtc, 0, 0);
  return d.toISOString();
}

const DEFAULT_MEDICINE_OBJECT_KEYS: Record<string, string> = {
  'paracetamol-500mg': 'medicine-image/paracetamol-500mg.webp',
  'ibuprofen-200mg': 'medicine-image/ibuprofen-200mg.webp',
  'antacid-mint-chewable': 'medicine-image/antacid-mint-chewable.webp',
  'vitamin-c-500mg': 'medicine-image/vitamin-c-500mg.webp',
  'cough-relief-syrup': 'medicine-image/cough-relief-syrup-60ml.webp',
  'oral-rehydration-salt': 'medicine-image/oral-rehydration-salt.webp',
  'cetirizine-10mg': 'medicine-image/cetirizine-10mg.webp',
  'zinc-sulfate-20mg': 'medicine-image/zinc-sulfate-20mg.webp',
  'amoxicillin-500mg': 'medicine-image/amoxicillin-500mg.webp',
  'azithromycin-500mg': 'medicine-image/azithromycin-500mg.webp',
  'mometasone-cream': 'medicine-image/mometasone-furoate-cream-10g.webp',
  'omeprazole-20mg': 'medicine-image/omeprazole-20mg.webp',
};

const SEED_WEEKLY_QUOTAS: Record<string, number | null> = {
  'ibuprofen-200mg': 2,
  'cough-relief-syrup': 2,
  'cetirizine-10mg': 3,
};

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
      ['dewi.lestari@clinicfourteens.local', 'Dewi Lestari', '081200000103', 'CUSTOMER'],
      ['ahmad.fauzi@clinicfourteens.local', 'Ahmad Fauzi', '081200000104', 'CUSTOMER'],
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
      const weeklyQuota = cls === 'OBAT_BEBAS_TERBATAS' ? (SEED_WEEKLY_QUOTAS[slug] ?? 2) : null;
      const defaultImageKey = DEFAULT_MEDICINE_OBJECT_KEYS[slug];
      const defaultImagesJson = JSON.stringify(defaultImageKey ? [defaultImageKey] : []);

      const prodRes = await client.query<{ id: string }>(
        `INSERT INTO products (
           slug, name, price_idr, category_id, classification_id, dosage_form_id, manufacturer_id,
           recommended_spec_id, bpom_nie, bpom_issue_date, bpom_valid_until, cpob_cert_ref,
           active_ingredients, indications, target_symptoms, dosage_administration,
           contraindications, side_effects, storage_conditions, image_media_keys,
           weekly_max_qty_per_account, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21,'PUBLISHED')
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name,
           weekly_max_qty_per_account = CASE
             WHEN EXCLUDED.weekly_max_qty_per_account IS NOT NULL THEN COALESCE(products.weekly_max_qty_per_account, EXCLUDED.weekly_max_qty_per_account)
             ELSE NULL
           END,
           image_media_keys = CASE
             WHEN jsonb_array_length(products.image_media_keys) = 0 THEN EXCLUDED.image_media_keys
             ELSE products.image_media_keys
           END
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
          defaultImagesJson,
          weeklyQuota,
        ],
      );
      const productId = prodRes.rows[0]?.id;
      if (!productId) continue;

      const recommendedSpecId = specMap.get(spec);
      if (recommendedSpecId) {
        await client.query(
          `INSERT INTO product_specialties (product_id, specialty_id)
           VALUES ($1, $2) ON CONFLICT (product_id, specialty_id) DO NOTHING`,
          [productId, recommendedSpecId],
        );
      }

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

    // 9. Active OTC_ONLY Coupons (idempotent)
    const activeCoupons = [
      ['SEHATOTC10', 'PERCENTAGE', 10, 50000, 50000, 500, 1, -1, 90],
      ['HEMAT25K', 'FIXED_IDR', 25000, 25000, 100000, 300, 1, -1, 120],
      ['SEHAT15OTC', 'PERCENTAGE', 15, 75000, 150000, 200, 1, -1, 60],
      ['IMUNITAS20', 'PERCENTAGE', 20, 40000, 75000, 250, 1, -1, 45],
    ] as const;
    for (const [code, discountType, discountValue, maxDiscountIdr, minOtcSpendIdr, maxUses, perUserLimit, startDays, endDays] of activeCoupons) {
      await client.query(
        `INSERT INTO coupons (
           code, scope, discount_type, discount_value, max_discount_idr, min_otc_spend_idr,
           max_uses, per_user_limit, starts_at, ends_at, is_active
         ) VALUES ($1, 'OTC_ONLY', $2::discount_enum, $3, $4, $5, $6, $7, now() + ($8 || ' days')::interval, now() + ($9 || ' days')::interval, true)
         ON CONFLICT (code) DO NOTHING`,
        [code, discountType, discountValue, maxDiscountIdr, minOtcSpendIdr, maxUses, perUserLimit, startDays, endDays],
      );
    }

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

    // 10. FAQ / User Guide Entries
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

    // -----------------------------------------------------------------------
    // 11. Iteration 3 Comprehensive Idempotent Operational Seeds (Item #32)
    //     Covers EVERY enum status for Appointments, Live Consultations,
    //     E-Prescriptions, Orders (all 3 drug labels), Tickets & Notifications.
    // -----------------------------------------------------------------------
    const { aeadKey, rxPrivateKeyPem } = getSeedCryptoKeys();

    const userRows = await client.query<{ id: string; email: string; full_name: string }>(
      `SELECT id, email, full_name FROM users`,
    );
    const userByEmail = new Map(userRows.rows.map((u) => [u.email, u]));

    const budi = userByEmail.get('budi.santoso@clinicfourteens.local');
    const siti = userByEmail.get('siti.rahma@clinicfourteens.local');
    const dewi = userByEmail.get('dewi.lestari@clinicfourteens.local');
    const ahmad = userByEmail.get('ahmad.fauzi@clinicfourteens.local');

    const drAndi = userByEmail.get('dr.andi@clinicfourteens.local');
    const drLaras = userByEmail.get('dr.laras@clinicfourteens.local');
    const drFajar = userByEmail.get('dr.fajar@clinicfourteens.local');
    const drMaya = userByEmail.get('dr.maya@clinicfourteens.local');
    const drHendra = userByEmail.get('dr.hendra@clinicfourteens.local');

    const prodRows = await client.query<{
      id: string;
      slug: string;
      name: string;
      price_idr: string;
      bpom_nie: string;
      class_code: string;
      batch_id: string | null;
    }>(
      `SELECT p.id, p.slug, p.name, p.price_idr::text, p.bpom_nie, dc.code AS class_code,
              (SELECT b.id FROM product_batches b WHERE b.product_id = p.id ORDER BY b.expiry_date ASC LIMIT 1) AS batch_id
       FROM products p
       JOIN drug_classifications dc ON dc.id = p.classification_id`,
    );
    const prodBySlug = new Map(prodRows.rows.map((p) => [p.slug, p]));

    const docProfRows = await client.query<{
      user_id: string;
      str_number: string;
      sip_number: string;
      sip_expiry_date: string | Date;
      specialty_name: string;
    }>(
      `SELECT dp.user_id, dp.str_number, dp.sip_number, dp.sip_expiry_date, ds.name AS specialty_name
       FROM doctor_profiles dp
       JOIN doctor_specializations ds ON ds.id = dp.specialization_id`,
    );
    const docProfById = new Map(docProfRows.rows.map((d) => [d.user_id, d]));

    if (budi && siti && dewi && ahmad && drAndi && drLaras && drFajar && drMaya && drHendra) {
      // 11a. Seeded customer addresses (primary address guarded by partial unique index)
      const addrSeeds = [
        [detUuid('addr-budi-home'), budi.id, 'Home', 'Budi Santoso', '081200000101', 'DKI Jakarta', 'Jakarta Selatan', 'Kebayoran Baru', '12110', 'Jl. Senopati No. 14, Kebayoran Baru', -6.2297, 106.8095, 'Leave at front security desk', true],
        [detUuid('addr-siti-home'), siti.id, 'Home', 'Siti Rahma', '081200000102', 'DKI Jakarta', 'Jakarta Pusat', 'Menteng', '10310', 'Jl. Diponegoro No. 28, Menteng', -6.1984, 106.8358, 'Ring lobby bell', true],
        [detUuid('addr-dewi-office'), dewi.id, 'Office', 'Dewi Lestari', '081200000103', 'DKI Jakarta', 'Jakarta Selatan', 'Setiabudi', '12920', 'Jl. Jend. Sudirman Kav. 52, SCBD', -6.2253, 106.8098, 'Lobby Tower B reception', true],
      ] as const;
      for (const [id, userId, label, recName, recPhone, prov, city, dist, zip, street, lat, lng, notes, isPrimary] of addrSeeds) {
        await client.query(
          `INSERT INTO user_addresses (
             id, user_id, label, recipient_name, recipient_phone, province, city, district,
             postal_code, street_address, latitude, longitude, courier_notes, is_primary
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           ON CONFLICT DO NOTHING`,
          [id, userId, label, recName, recPhone, prov, city, dist, zip, street, lat, lng, notes, isPrimary],
        );
      }

      // 11b. Appointments — ALL 10 appt_status_enum statuses
      const apptSeeds = [
        ['APT-SEED-001', budi.id, drAndi.id, 3, 2, 'Routine general health checkup', 120000n, 10, 'SPECIALTY_DEFAULT', 'PENDING_DOCTOR_CONFIRM'],
        ['APT-SEED-002', siti.id, drLaras.id, 4, 3, 'Follow-up blood pressure review', 220000n, 0, 'NONE', 'DECLINED_BY_DOCTOR'],
        ['APT-SEED-003', budi.id, drFajar.id, 5, 2, 'Pediatric fever & immunity consult', 200000n, 15, 'DOCTOR_OVERRIDE', 'AWAITING_PAYMENT_24H'],
        ['APT-SEED-004', dewi.id, drMaya.id, 6, 4, 'Sensitive skin rash evaluation', 240000n, 0, 'NONE', 'EXPIRED_UNPAID'],
        ['APT-SEED-005', ahmad.id, drHendra.id, 7, 3, 'Chronic sinus congestion visit', 215000n, 0, 'NONE', 'CANCELLED_UNPAID'],
        ['APT-SEED-006', siti.id, drAndi.id, 8, 5, 'Annual preventive screening', 120000n, 0, 'NONE', 'CANCELLED_SYSTEM'],
        ['APT-SEED-007', budi.id, drLaras.id, 9, 2, 'Digestive wellness consultation', 220000n, 10, 'SPECIALTY_DEFAULT', 'CONFIRMED_PAID'],
        ['APT-SEED-008', dewi.id, drAndi.id, 1, 3, 'Headache and hydration review', 120000n, 0, 'NONE', 'CHECKED_IN'],
        ['APT-SEED-009', budi.id, drMaya.id, -14, 2, 'Seasonal eczema follow-up', 240000n, 0, 'NONE', 'COMPLETED'],
        ['APT-SEED-010', ahmad.id, drFajar.id, -10, 4, 'Childhood nutrition consult', 200000n, 0, 'NONE', 'NO_SHOW'],
      ] as const;

      for (const [ref, patId, docId, dayOffset, hourUtc, reason, origFee, discPct, discSrc, status] of apptSeeds) {
        const startIso = daysFromNowIso(dayOffset, hourUtc, 0);
        const endIso = new Date(new Date(startIso).getTime() + 30 * 60 * 1000).toISOString();
        const finalFee = discPct > 0 ? (origFee * BigInt(100 - discPct) + 50n) / 100n : origFee;
        const isPaid = ['CONFIRMED_PAID', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW'].includes(status);
        const confirmedAt = ['AWAITING_PAYMENT_24H', 'EXPIRED_UNPAID', 'CANCELLED_UNPAID', ...['CONFIRMED_PAID', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW']].includes(status)
          ? startIso
          : null;
        await client.query(
          `INSERT INTO appointments (
             id, appointment_ref, patient_id, doctor_id, slot_start_at, slot_end_at,
             visit_reason, fee_idr, original_fee_idr, discount_percent, final_fee_idr,
             discount_source, status, decline_note, confirmed_at, payment_expires_at, paid_at
           ) VALUES (
             $1,$2,$3,$4,$5::timestamptz,$6::timestamptz,
             $7,$8,$9,$10,$11,
             $12,$13::appt_status_enum,$14,$15::timestamptz,$16::timestamptz,$17::timestamptz
           ) ON CONFLICT (appointment_ref) DO NOTHING`,
          [
            detUuid(`appt:${ref}`),
            ref,
            patId,
            docId,
            startIso,
            endIso,
            reason,
            finalFee.toString(),
            origFee.toString(),
            discPct,
            finalFee.toString(),
            discSrc,
            status,
            status === 'DECLINED_BY_DOCTOR' ? 'Slot unavailable due to ward round; please choose afternoon slot.' : null,
            confirmedAt,
            status === 'AWAITING_PAYMENT_24H' ? daysFromNowIso(1, hourUtc, 0) : null,
            isPaid ? new Date(new Date(startIso).getTime() - 24 * 60 * 60 * 1000).toISOString() : null,
          ],
        );
      }

      // 11c. Live Consultations — ALL 11 chat_status_enum statuses (with AEAD messages & read/unread mix)
      const amox = prodBySlug.get('amoxicillin-500mg');
      const azith = prodBySlug.get('azithromycin-500mg');
      const momet = prodBySlug.get('mometasone-cream');
      const omep = prodBySlug.get('omeprazole-20mg');
      const para = prodBySlug.get('paracetamol-500mg');
      const ibu = prodBySlug.get('ibuprofen-200mg');
      const cough = prodBySlug.get('cough-relief-syrup');
      const cet = prodBySlug.get('cetirizine-10mg');

      const chatSeeds = [
        ['CHAT-01', budi.id, drAndi.id, 'GENERAL', para?.id ?? null, 50000n, 'PENDING_PAYMENT', -1],
        ['CHAT-02', siti.id, drLaras.id, 'GENERAL', null, 85000n, 'EXPIRED_UNPAID', -5],
        ['CHAT-03', dewi.id, drMaya.id, 'OBAT_KERAS_DISCOUNTED', momet?.id ?? null, 65000n, 'CANCELLED_UNPAID', -4],
        ['CHAT-04', ahmad.id, drHendra.id, 'GENERAL', null, 85000n, 'PAYMENT_FAILED', -3],
        ['CHAT-05', budi.id, drAndi.id, 'OBAT_KERAS_DISCOUNTED', amox?.id ?? null, 35000n, 'WAITING_DOCTOR', -1],
        ['CHAT-06', siti.id, drLaras.id, 'OBAT_KERAS_DISCOUNTED', omep?.id ?? null, 60000n, 'ACTIVE', 0],
        ['CHAT-07', dewi.id, drFajar.id, 'GENERAL', null, 80000n, 'WRAP_UP', 0],
        ['CHAT-08', ahmad.id, drMaya.id, 'OBAT_KERAS_DISCOUNTED', momet?.id ?? null, 65000n, 'DOCTOR_CLOSE_PENDING', -2],
        ['CHAT-09', budi.id, drHendra.id, 'GENERAL', null, 85000n, 'PATIENT_CLOSE_PENDING', -2],
        ['CHAT-10', budi.id, drLaras.id, 'OBAT_KERAS_DISCOUNTED', azith?.id ?? null, 60000n, 'CLOSED_DUAL', -15],
        ['CHAT-11', siti.id, drAndi.id, 'OBAT_KERAS_DISCOUNTED', amox?.id ?? null, 35000n, 'CLOSED_AUTO_24H', -18],
      ] as const;

      for (const [key, patId, docId, cType, triggerProdId, fee, status, dayOffset] of chatSeeds) {
        const sessionId = detUuid(`chat:${key}`);
        const createdIso = daysFromNowIso(dayOffset, 4, 0);
        const isStarted = ['ACTIVE', 'WRAP_UP', 'DOCTOR_CLOSE_PENDING', 'PATIENT_CLOSE_PENDING', 'CLOSED_DUAL', 'CLOSED_AUTO_24H'].includes(status);
        const isClosed = ['CLOSED_DUAL', 'CLOSED_AUTO_24H'].includes(status);
        const hasRx = ['CHAT-08', 'CHAT-10', 'CHAT-11'].includes(key);
        await client.query(
          `INSERT INTO consultation_sessions (
             id, patient_id, doctor_id, consultation_type, trigger_product_id, fee_idr,
             original_fee_idr, discount_percent, final_fee_idr, discount_source,
             status, started_at, consult_end_at, wrap_up_at, doctor_closed_at,
             patient_closed_at, closed_at, closure_reason, has_e_prescription, created_at
           ) VALUES (
             $1,$2,$3,$4::consult_type_enum,$5,$6,
             $6,0,$6,'NONE',
             $7::chat_status_enum,$8::timestamptz,$9::timestamptz,$10::timestamptz,$11::timestamptz,
             $12::timestamptz,$13::timestamptz,$14,$15,$16::timestamptz
           ) ON CONFLICT (id) DO NOTHING`,
          [
            sessionId,
            patId,
            docId,
            cType,
            triggerProdId,
            fee.toString(),
            status,
            isStarted ? createdIso : null,
            isStarted ? new Date(new Date(createdIso).getTime() + 15 * 60 * 1000).toISOString() : null,
            ['WRAP_UP', 'DOCTOR_CLOSE_PENDING', 'PATIENT_CLOSE_PENDING', 'CLOSED_DUAL', 'CLOSED_AUTO_24H'].includes(status) ? createdIso : null,
            ['DOCTOR_CLOSE_PENDING', 'CLOSED_DUAL'].includes(status) ? createdIso : null,
            ['PATIENT_CLOSE_PENDING', 'CLOSED_DUAL'].includes(status) ? createdIso : null,
            isClosed ? createdIso : null,
            status === 'CLOSED_DUAL' ? 'DUAL_AGREEMENT' : status === 'CLOSED_AUTO_24H' ? 'AUTO_24H' : null,
            hasRx,
            createdIso,
          ],
        );

        // Seed AEAD-encrypted messages on active/waiting/closed chats (mixed read/unread)
        if (isStarted || status === 'WAITING_DOCTOR') {
          const msg1Id = detUuid(`chat-msg:${key}:1`);
          const msg1Text = 'Hello Doctor, I have been experiencing symptoms for two days and would like advice.';
          const enc1 = encryptAead(msg1Text, aeadKey, buildChatMessageAad(sessionId, msg1Id, patId), 'v1');
          const msg1ReadAt = status === 'WAITING_DOCTOR' ? null : createdIso;
          await client.query(
            `INSERT INTO consultation_messages (
               id, session_id, sender_id, client_message_id, body_ciphertext, key_version, read_at, created_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::timestamptz)
             ON CONFLICT (session_id, client_message_id) DO NOTHING`,
            [msg1Id, sessionId, patId, detUuid(`chat-cmsg:${key}:1`), enc1.ciphertext, enc1.keyVersion, msg1ReadAt, createdIso],
          );

          if (isStarted) {
            const msg2Id = detUuid(`chat-msg:${key}:2`);
            const msg2Text = 'Thank you for reaching out. Let us review your history, allergies, and current fever before deciding on medication.';
            const enc2 = encryptAead(msg2Text, aeadKey, buildChatMessageAad(sessionId, msg2Id, docId), 'v1');
            const msg2Created = new Date(new Date(createdIso).getTime() + 2 * 60 * 1000).toISOString();
            const msg2ReadAt = ['ACTIVE', 'WRAP_UP'].includes(status) ? null : msg2Created; // intentionally unread on active/wrap_up!
            await client.query(
              `INSERT INTO consultation_messages (
                 id, session_id, sender_id, client_message_id, body_ciphertext, key_version, read_at, created_at
               ) VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::timestamptz)
               ON CONFLICT (session_id, client_message_id) DO NOTHING`,
              [msg2Id, sessionId, docId, detUuid(`chat-cmsg:${key}:2`), enc2.ciphertext, enc2.keyVersion, msg2ReadAt, msg2Created],
            );
          }
        }
      }

      // 11d. E-Prescriptions — ALL 11 rx_status_enum statuses (strictly OBAT_KERAS only — never OBAT_BEBAS_TERBATAS!)
      const rxProductList = [amox, azith, momet, omep].filter(Boolean);
      const rxSeeds = [
        ['RX-SEED-001', 'CHAT-10', budi.id, drLaras.id, azith, 'DRAFT', 0, 7],
        ['RX-SEED-002', 'CHAT-10', budi.id, drLaras.id, amox, 'ISSUED_SIGNED', -1, 6],
        ['RX-SEED-003', 'CHAT-11', siti.id, drAndi.id, omep, 'PENDING_KYC', -1, 6],
        ['RX-SEED-004', 'CHAT-11', siti.id, drAndi.id, momet, 'KYC_BLOCKED', -2, 5],
        ['RX-SEED-005', 'CHAT-08', ahmad.id, drMaya.id, momet, 'IN_CART_HOLD', -1, 6],
        ['RX-SEED-006', 'CHAT-10', budi.id, drLaras.id, omep, 'PENDING_PAYMENT', -1, 6],
        ['RX-SEED-007', 'CHAT-10', budi.id, drLaras.id, azith, 'CONSUMED_ONLINE', -15, -8],
        ['RX-SEED-008', 'CHAT-08', ahmad.id, drMaya.id, momet, 'ACTIVE_PICKUP', -1, 6],
        ['RX-SEED-009', 'CHAT-11', siti.id, drAndi.id, amox, 'REDEEMED_OFFLINE', -18, -11],
        ['RX-SEED-010', 'CHAT-10', dewi.id, drLaras.id, amox, 'EXPIRED_7D', -16, -9],
        ['RX-SEED-011', 'CHAT-10', budi.id, drAndi.id, omep, 'VOIDED', -10, -3],
      ] as const;

      for (const [pickupRef, chatKey, patId, docId, prodOpt, status, issuedOffset, expiresOffset] of rxSeeds) {
        const prod = prodOpt ?? rxProductList[0];
        if (!prod) continue;
        const rxId = detUuid(`rx:${pickupRef}`);
        const docProf = docProfById.get(docId);
        const docUser = [...userByEmail.values()].find((u) => u.id === docId);
        const issuedAt = daysFromNowIso(issuedOffset, 5, 0);
        const expiresAt = daysFromNowIso(expiresOffset, 5, 0);
        const canonicalSnapshot: Record<string, unknown> = {
          prescription_id: rxId,
          pickup_ref_id: pickupRef,
          consultation_session_id: detUuid(`chat:${chatKey}`),
          patient_user_id: patId,
          doctor_user_id: docId,
          doctor: {
            fullName: docUser?.full_name ?? 'Clinic Fourteens Doctor',
            specialty: docProf?.specialty_name ?? 'Dokter Umum',
            strNumber: docProf?.str_number ?? '3111100123456701',
            sipNumber: docProf?.sip_number ?? 'SIP/C14/DU/2026/001',
          },
          items: [
            {
              productId: prod.id,
              name: prod.name,
              bpomNie: prod.bpom_nie.trim(),
              classificationCode: prod.class_code,
              prescribedQty: 1,
              dosageInstructions: 'Take as directed by prescribing physician after meals.',
            },
          ],
          issued_at: issuedAt,
          expires_at: expiresAt,
        };
        const signed = signPrescriptionEd25519(canonicalSnapshot, rxPrivateKeyPem, 'rx-v1');
        const kycVerifiedAt = ['CONSUMED_ONLINE', 'ACTIVE_PICKUP', 'REDEEMED_OFFLINE', 'IN_CART_HOLD', 'PENDING_PAYMENT'].includes(status)
          ? issuedAt
          : null;
        const redeemedAt = ['CONSUMED_ONLINE', 'REDEEMED_OFFLINE'].includes(status) ? issuedAt : null;

        await client.query(
          `INSERT INTO e_prescriptions (
             id, pickup_ref_id, consultation_session_id, doctor_id, patient_id,
             has_obat_keras, clinical_notes, canonical_snapshot, signature_ed25519,
             signing_key_id, status, issued_at, expires_at, kyc_verified_at, redeemed_at, void_reason
           ) VALUES (
             $1,$2,$3,$4,$5,
             true,$6,$7::jsonb,$8,
             $9,$10::rx_status_enum,$11::timestamptz,$12::timestamptz,$13::timestamptz,$14::timestamptz,$15
           ) ON CONFLICT (pickup_ref_id) DO NOTHING`,
          [
            rxId,
            pickupRef,
            detUuid(`chat:${chatKey}`),
            docId,
            patId,
            'Follow prescribed duration strictly and complete full course if antibiotic.',
            JSON.stringify(canonicalSnapshot),
            signed.signatureBase64,
            signed.keyId,
            status,
            issuedAt,
            expiresAt,
            kycVerifiedAt,
            redeemedAt,
            status === 'VOIDED' ? 'Superseded by updated clinical assessment.' : null,
          ],
        );

        await client.query(
          `INSERT INTO e_prescription_items (
             id, prescription_id, product_id, prescribed_qty, dosage_instructions, reserved_allocations
           ) VALUES ($1,$2,$3,1,$4,'[]'::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [
            detUuid(`rx-item:${pickupRef}:1`),
            rxId,
            prod.id,
            'Take as directed by prescribing physician after meals.',
          ],
        );
      }

      // 11e. Orders — ALL 11 order_status_enum statuses + ALL 3 drug classifications
      //      IMPORTANT: budi.santoso gets >=2 confirmed/paid orders for Item #25 testing,
      //      AND all OBAT_BEBAS_TERBATAS orders are dated >7 days ago so fresh weekly quota room remains!
      const orderSeeds = [
        ['ORD-SEED-001', budi.id, para, 1, 'REGULAR', 'PENDING_PAYMENT', null, -1],
        ['ORD-SEED-002', siti.id, para, 2, 'INSTANT', 'PAYMENT_EXPIRED', null, -10],
        ['ORD-SEED-003', dewi.id, ibu, 1, 'SAME_DAY', 'CANCELLED_UNPAID', null, -12],
        ['ORD-SEED-004', budi.id, para, 2, 'REGULAR', 'PAID_PROCESSING', null, -1],
        ['ORD-SEED-005', budi.id, azith, 1, 'CLINIC_SELF_PICKUP', 'COMPLETED', 'RX-SEED-007', -15],
        ['ORD-SEED-006', budi.id, ibu, 1, 'REGULAR', 'DELIVERED', null, -14],
        ['ORD-SEED-007', siti.id, cough, 1, 'INSTANT', 'PACKING', null, -16],
        ['ORD-SEED-008', dewi.id, cet, 1, 'SAME_DAY', 'SHIPPED', null, -17],
        ['ORD-SEED-009', ahmad.id, para, 1, 'CLINIC_SELF_PICKUP', 'READY_FOR_PICKUP', null, -2],
        ['ORD-SEED-010', siti.id, amox, 1, 'CLINIC_SELF_PICKUP', 'COLLECTED', 'RX-SEED-009', -18],
        ['ORD-SEED-011', ahmad.id, cough, 1, 'REGULAR', 'DISPUTED', null, -20],
      ] as const;

      for (const [orderRef, userId, prodOpt, qty, fulMode, status, rxRef, dayOffset] of orderSeeds) {
        if (!prodOpt?.batch_id) continue;
        const orderId = detUuid(`order:${orderRef}`);
        const createdIso = daysFromNowIso(dayOffset, 6, 0);
        const unitPrice = BigInt(prodOpt.price_idr);
        const lineTotal = unitPrice * BigInt(qty);
        const isKeras = prodOpt.class_code === 'OBAT_KERAS';
        const shippingFee = fulMode === 'CLINIC_SELF_PICKUP' ? 0n : 18000n;
        const grandTotal = lineTotal + shippingFee;
        const isPaid = !['PENDING_PAYMENT', 'PAYMENT_EXPIRED', 'CANCELLED_UNPAID'].includes(status);

        await client.query(
          `INSERT INTO orders (
             id, order_ref, user_id, prescription_id, fulfillment_mode, courier_code, tracking_number,
             shipping_address_snapshot, otc_subtotal_idr, rx_subtotal_idr, coupon_discount_idr,
             shipping_fee_idr, grand_total_idr, status, payment_expires_at, paid_at, completed_at, created_at
           ) VALUES (
             $1,$2,$3,$4,$5::fulfillment_enum,$6,$7,
             $8::jsonb,$9,$10,0,
             $11,$12,$13::order_status_enum,$14::timestamptz,$15::timestamptz,$16::timestamptz,$17::timestamptz
           ) ON CONFLICT (order_ref) DO NOTHING`,
          [
            orderId,
            orderRef,
            userId,
            rxRef ? detUuid(`rx:${rxRef}`) : null,
            fulMode,
            fulMode === 'CLINIC_SELF_PICKUP' ? 'CF-PICKUP' : 'CF-REG',
            `TRK-${orderRef}`,
            JSON.stringify({ label: 'Seeded Address', city: 'Jakarta Selatan', streetSummary: 'Clinic Fourteens Coverage Area' }),
            isKeras ? '0' : lineTotal.toString(),
            isKeras ? lineTotal.toString() : '0',
            shippingFee.toString(),
            grandTotal.toString(),
            status,
            status === 'PENDING_PAYMENT' ? daysFromNowIso(1, 6, 0) : null,
            isPaid ? createdIso : null,
            ['COMPLETED', 'COLLECTED', 'DELIVERED'].includes(status) ? createdIso : null,
            createdIso,
          ],
        );

        await client.query(
          `INSERT INTO order_items (
             id, order_id, product_id, batch_id, quantity, unit_price_idr, line_total_idr, is_obat_keras
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (id) DO NOTHING`,
          [
            detUuid(`order-item:${orderRef}:1`),
            orderId,
            prodOpt.id,
            prodOpt.batch_id,
            qty,
            unitPrice.toString(),
            lineTotal.toString(),
            isKeras,
          ],
        );

        await client.query(
          `INSERT INTO payment_transactions (
             id, target_type, target_id, user_id, method, amount_idr, status, provider_event_id, paid_at, created_at
           ) VALUES ($1,'ORDER',$2,$3,'QRIS',$4,$5::payment_status_enum,$6,$7::timestamptz,$8::timestamptz)
           ON CONFLICT (id) DO NOTHING`,
          [
            detUuid(`pay:${orderRef}`),
            orderId,
            userId,
            grandTotal.toString(),
            isPaid ? 'PAID' : status === 'PENDING_PAYMENT' ? 'PENDING' : 'EXPIRED',
            `seed-evt-${orderRef}`,
            isPaid ? createdIso : null,
            createdIso,
          ],
        );
      }

      // 11f. Support Tickets spanning categories & statuses
      const ticketSeeds = [
        ['TKT-SEED-001', budi.id, 'ORDER_DELIVERY', 'NORMAL', 'OPEN', 'ORD-SEED-004', 'Delivery ETA question for my confirmed order'],
        ['TKT-SEED-002', budi.id, 'PAID_CHAT_APPOINTMENT_ISSUE', 'HIGH', 'IN_REVIEW', 'APT-SEED-007', 'Clinic arrival checklist question'],
        ['TKT-SEED-003', siti.id, 'OBAT_KERAS_KYC', 'NORMAL', 'AWAITING_CUSTOMER', 'RX-SEED-003', 'Camera confirmation prompt on mobile browser'],
        ['TKT-SEED-004', dewi.id, 'ACCOUNT_SECURITY', 'LOW', 'RESOLVED', null, 'Question about updating notification preferences'],
        ['TKT-SEED-005', ahmad.id, 'PRIVACY_DATA_RIGHTS_UUPDP', 'NORMAL', 'CLOSED', null, 'UU PDP personal data retention inquiry'],
        ['TKT-SEED-006', siti.id, 'OTHER', 'LOW', 'OPEN', null, 'Clinic operating hours during holiday'],
      ] as const;

      for (const [ref, userId, cat, prio, status, linkedRef, subject] of ticketSeeds) {
        const ticketId = detUuid(`ticket:${ref}`);
        await client.query(
          `INSERT INTO support_tickets (
             id, ticket_ref, user_id, category, priority, status, linked_ref_id, subject, sla_due_at
           ) VALUES ($1,$2,$3,$4::ticket_cat_enum,$5::ticket_prio_enum,$6::ticket_status_enum,$7,$8,now() + INTERVAL '48 hours')
           ON CONFLICT (ticket_ref) DO NOTHING`,
          [ticketId, ref, userId, cat, prio, status, linkedRef, subject],
        );
        await client.query(
          `INSERT INTO support_ticket_messages (id, ticket_id, sender_id, body, is_internal)
           VALUES ($1,$2,$3,$4,false)
           ON CONFLICT (id) DO NOTHING`,
          [detUuid(`ticket-msg:${ref}:1`), ticketId, userId, `Seeded inquiry: ${subject}`],
        );
      }

      // 11g. Notifications spanning categories (mixed read & unread)
      const notifSeeds = [
        ['NTF-01', budi.id, 'Orders', 'Order ORD-SEED-004 Confirmed', 'Your pharmacy order is being prepared for dispatch.', `/account/orders/${detUuid('order:ORD-SEED-004')}`, false],
        ['NTF-02', budi.id, 'Orders', 'Order ORD-SEED-005 Completed', 'Thank you for collecting your order at Clinic Fourteens.', `/account/orders/${detUuid('order:ORD-SEED-005')}`, true],
        ['NTF-03', budi.id, 'Appointments', 'Appointment APT-SEED-007 Confirmed', 'Your 30-minute WIB clinic slot with dr. Larasati Putri is confirmed.', `/account/appointments/${detUuid('appt:APT-SEED-007')}`, false],
        ['NTF-04', budi.id, 'Live Chat', 'Consultation waiting for doctor', 'Your specialist consultation is queued and ready.', `/account/chats/${detUuid('chat:CHAT-05')}`, false],
        ['NTF-05', budi.id, 'E-Prescriptions', 'New signed E-Prescription ready', 'E-Prescription RX-SEED-002 is valid for 7 days.', `/account/prescriptions/${detUuid('rx:RX-SEED-002')}`, false],
        ['NTF-06', budi.id, 'Tickets', 'Support ticket TKT-SEED-002 updated', 'Our care team is reviewing your appointment checklist inquiry.', `/account/tickets/${detUuid('ticket:TKT-SEED-002')}`, true],
        ['NTF-07', budi.id, 'System', 'Weekly quota policy reminder', 'Obat Bebas Terbatas medicines enforce a rolling 7-day unit allowance per account.', '/pharmacy', true],
        ['NTF-08', siti.id, 'Orders', 'Order ORD-SEED-007 Packing', 'Your medicine package is being sealed with FEFO verification.', `/account/orders/${detUuid('order:ORD-SEED-007')}`, false],
      ] as const;

      for (const [key, userId, category, title, body, targetUrl, isRead] of notifSeeds) {
        await client.query(
          `INSERT INTO notifications (id, user_id, category, title, body, target_url, read_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz)
           ON CONFLICT (id) DO NOTHING`,
          [detUuid(`notif:${key}`), userId, category, title, body, targetUrl, isRead ? daysFromNowIso(-1, 8, 0) : null],
        );
      }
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
