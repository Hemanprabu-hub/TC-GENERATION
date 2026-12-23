import bcrypt from 'bcryptjs';
import { initDatabase, isDatabaseActive, query, withTransaction } from './db.js';
import { decryptSecret, encryptSecret, safeCompareStrings } from './security.js';

// Fallback in-memory storage (used ONLY when DATABASE_URL is not configured or unreachable)
let nextAdminId = 1;
let nextStudentId = 1;
let nextTcId = 1;
let nextLogId = 1;

const memAdmins = [];
const memStudents = [];
const memTcs = [];
const memLogs = [];
const memSettings = {
  id: 1,
  college_name: 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE',
  college_code: 'GITS-1042',
  affiliation: 'Affiliated to Anna University | Approved by AICTE, New Delhi',
  address: '123 University Campus Road, Knowledge City, Chennai - 600028',
  phone: '+91 44 2847 9000 / +91 98765 43210',
  email: 'info@gits.edu.in | tc@gits.edu.in',
  website: 'www.gits.edu.in',
  principal_name: 'Dr. R. K. Varma, M.E., Ph.D.',
  tc_prefix: 'TC/2026/',
  tc_counter: 1,
  logo_filename: 'AIT_logo.png',
  seal_filename: null,
  signature_filename: null,
  gdrive_folder_id: '',
  gdrive_enabled: false,
  gdrive_access_token: '',
  updated_at: new Date(),
};

const SAMPLE_STUDENTS = [
  {
    register_no: '312421104001',
    admission_no: 'ADM-2021-001',
    name: 'ARUN KUMAR R',
    father_mother_name: 'RAMESH KUMAR S',
    gender: 'Male',
    dob: '15/08/2003',
    dob_words: 'Fifteenth August Two Thousand Three',
    nationality: 'Indian',
    religion_community: 'Hindu / BC',
    identification_marks: '1. A mole on right cheek\n2. A scar on left forearm',
    admission_date: '01/08/2021',
    admission_class: 'B.E. Computer Science & Engineering',
    department: 'Computer Science & Engineering',
    batch: '2021-2025',
    medium_of_instruction: 'English',
    qualified_for_promotion: 'Yes, Higher Studies',
    fees_paid: 'Yes, All Dues Cleared',
    fee_concession: 'No',
    tc_application_date: '10/05/2025',
    conduct: 'Good',
    reason_for_leaving: 'Course Completed',
    umis_no: 'UMIS-2021-001',
  },
  {
    register_no: '312421104002',
    admission_no: 'ADM-2021-002',
    name: 'PRIYA SHARMA',
    father_mother_name: 'SURESH SHARMA',
    gender: 'Female',
    dob: '22/11/2002',
    dob_words: 'Twenty-Second November Two Thousand Two',
    nationality: 'Indian',
    religion_community: 'Hindu / OC',
    identification_marks: '1. A scar near right eye\n2. A mole on chin',
    admission_date: '01/08/2021',
    admission_class: 'B.E. Computer Science & Engineering',
    department: 'Computer Science & Engineering',
    batch: '2021-2025',
    medium_of_instruction: 'English',
    qualified_for_promotion: 'Yes, Higher Studies',
    fees_paid: 'Yes, All Dues Cleared',
    fee_concession: 'No',
    tc_application_date: '12/05/2025',
    conduct: 'Exemplary',
    reason_for_leaving: 'Course Completed',
    umis_no: 'UMIS-2021-002',
  },
  {
    register_no: '312421106015',
    admission_no: 'ADM-2021-045',
    name: 'MOHAMMED AFZAL',
    father_mother_name: 'ABDUL RAHIM',
    gender: 'Male',
    dob: '04/03/2003',
    dob_words: 'Fourth March Two Thousand Three',
    nationality: 'Indian',
    religion_community: 'Islam / BCM',
    identification_marks: '1. A birthmark on right neck\n2. A scar on right index finger',
    admission_date: '05/08/2021',
    admission_class: 'B.E. Electronics & Communication',
    department: 'Electronics & Communication',
    batch: '2021-2025',
    medium_of_instruction: 'English',
    qualified_for_promotion: 'Yes, Higher Studies',
    fees_paid: 'Yes, All Dues Cleared',
    fee_concession: 'Yes',
    tc_application_date: '15/05/2025',
    conduct: 'Good',
    reason_for_leaving: 'Course Completed',
    umis_no: 'UMIS-2021-045',
  },
  {
    register_no: '312421114030',
    admission_no: 'ADM-2021-088',
    name: 'SNEHA REDDY',
    father_mother_name: 'VENKAT REDDY',
    gender: 'Female',
    dob: '18/09/2003',
    dob_words: 'Eighteenth September Two Thousand Three',
    nationality: 'Indian',
    religion_community: 'Hindu / OC',
    identification_marks: '1. A mole on left collarbone\n2. A scar on left knee',
    admission_date: '10/08/2021',
    admission_class: 'B.E. Mechanical Engineering',
    department: 'Mechanical Engineering',
    batch: '2021-2025',
    medium_of_instruction: 'English',
    qualified_for_promotion: 'Yes, Higher Studies',
    fees_paid: 'Yes, All Dues Cleared',
    fee_concession: 'No',
    tc_application_date: '18/05/2025',
    conduct: 'Good',
    reason_for_leaving: 'Course Completed',
    umis_no: 'UMIS-2021-088',
  },
  {
    register_no: '312421205012',
    admission_no: 'ADM-2021-120',
    name: 'KAVITHA ANAND',
    father_mother_name: 'ANANDAN K',
    gender: 'Female',
    dob: '30/01/2004',
    dob_words: 'Thirtieth January Two Thousand Four',
    nationality: 'Indian',
    religion_community: 'Hindu / SC',
    identification_marks: '1. A mole on right shoulder\n2. A scar on chin',
    admission_date: '12/08/2021',
    admission_class: 'B.Tech Information Technology',
    department: 'Information Technology',
    batch: '2021-2025',
    medium_of_instruction: 'English',
    qualified_for_promotion: 'Yes, Higher Studies',
    fees_paid: 'Yes, All Dues Cleared',
    fee_concession: 'Yes',
    tc_application_date: '20/05/2025',
    conduct: 'Good',
    reason_for_leaving: 'Course Completed',
    umis_no: 'UMIS-2021-120',
  },
];

let initPromise = null;

export async function initStore() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const dbStatus = await initDatabase();

    // Ensure college_settings exists (never overwrites existing row)
    await getCollegeSettings();

    // If ADMIN_PASSWORD env var is configured, ensure admin account exists with it
    const envAdminPass = String(process.env.ADMIN_PASSWORD || '').trim();
    const envAdminUser = String(process.env.ADMIN_USERNAME || 'tcadmin').trim();
    if (envAdminPass) {
      const existing = await findAdminByUsername(envAdminUser);
      if (!existing) {
        await insertAdmin(envAdminUser, envAdminPass, 'System Administrator', 'admin@gits.edu.in');
      }
    }

    // Seed sample students only if database/store is completely empty and seeding not disabled
    if (process.env.SEED_SAMPLE_DATA !== 'false') {
      const count = await countStudents();
      if (count === 0) {
        for (const s of SAMPLE_STUDENTS) {
          await createStudent(s);
        }
      }
    }

    return dbStatus;
  })();
  return initPromise;
}

export function getStorageMode() {
  return isDatabaseActive() ? 'postgresql' : 'memory';
}

// ==========================================
// ADMINS & AUTH
// ==========================================
export async function hasAnyAdmin() {
  if (String(process.env.ADMIN_PASSWORD || '').trim()) return true;
  if (isDatabaseActive()) {
    const res = await query('SELECT COUNT(*)::int AS cnt FROM admins');
    return res.rows[0].cnt > 0;
  }
  return memAdmins.length > 0;
}

async function insertAdmin(username, plainPassword, fullName, email) {
  const passwordHash = await bcrypt.hash(plainPassword, 10);
  if (isDatabaseActive()) {
    const res = await query(
      `INSERT INTO admins (username, password_hash, full_name, email)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO NOTHING
       RETURNING id, username, password_hash, full_name, email, created_at`,
      [username, passwordHash, fullName || 'System Administrator', email || null]
    );
    return res.rows[0] || (await findAdminByUsername(username));
  }
  const existing = memAdmins.find((a) => a.username.toLowerCase() === username.toLowerCase());
  if (existing) return existing;
  const admin = {
    id: nextAdminId++,
    username,
    password_hash: passwordHash,
    full_name: fullName || 'System Administrator',
    email: email || null,
    created_at: new Date(),
  };
  memAdmins.push(admin);
  return admin;
}

export async function setupFirstAdmin(username, plainPassword, fullName = 'System Administrator', email = '') {
  if (await hasAnyAdmin()) {
    return { ok: false, error: 'Admin account is already configured.' };
  }
  const cleanUser = String(username || '').trim();
  if (!/^[a-zA-Z0-9._-]{3,50}$/.test(cleanUser)) {
    return { ok: false, error: 'Username must be 3-50 characters (letters, numbers, ., _, -).' };
  }
  if (String(plainPassword || '').length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }
  const admin = await insertAdmin(cleanUser, plainPassword, fullName, email);
  return { ok: true, admin };
}

export async function findAdminByUsername(username) {
  const normalized = String(username || '').trim().toLowerCase();
  if (!normalized) return null;
  if (isDatabaseActive()) {
    const res = await query(
      'SELECT id, username, password_hash, full_name, email, created_at FROM admins WHERE LOWER(username) = $1 LIMIT 1',
      [normalized]
    );
    return res.rows[0] || null;
  }
  return memAdmins.find((a) => a.username.toLowerCase() === normalized) || null;
}

export async function verifyAdminCredentials(username, password) {
  const cleanUser = String(username || '').trim();
  const cleanPass = String(password || '');
  if (!cleanUser || !cleanPass) return null;

  // Environment variable admin password always takes precedence when configured
  const envPass = String(process.env.ADMIN_PASSWORD || '');
  const envUser = String(process.env.ADMIN_USERNAME || 'tcadmin').trim();
  if (envPass && cleanUser.toLowerCase() === envUser.toLowerCase()) {
    if (safeCompareStrings(cleanPass, envPass)) {
      let admin = await findAdminByUsername(envUser);
      if (!admin) {
        admin = await insertAdmin(envUser, envPass, 'System Administrator', 'admin@gits.edu.in');
      }
      return admin;
    }
    return null;
  }

  const admin = await findAdminByUsername(cleanUser);
  if (!admin) return null;
  const ok = await bcrypt.compare(cleanPass, admin.password_hash);
  return ok ? admin : null;
}

// ==========================================
// COLLEGE SETTINGS
// ==========================================
export async function getCollegeSettings() {
  if (isDatabaseActive()) {
    const res = await query('SELECT * FROM college_settings ORDER BY id ASC LIMIT 1');
    if (res.rows[0]) {
      return {
        ...res.rows[0],
        gdrive_access_token: decryptSecret(res.rows[0].gdrive_access_token),
      };
    }
    const ins = await query(
      `INSERT INTO college_settings (
        college_name, college_code, affiliation, address, phone, email, website,
        principal_name, tc_prefix, tc_counter, logo_filename, gdrive_enabled
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING *`,
      [
        memSettings.college_name,
        memSettings.college_code,
        memSettings.affiliation,
        memSettings.address,
        memSettings.phone,
        memSettings.email,
        memSettings.website,
        memSettings.principal_name,
        memSettings.tc_prefix,
        memSettings.tc_counter,
        memSettings.logo_filename,
        false,
      ]
    );
    return { ...ins.rows[0], gdrive_access_token: '' };
  }
  return {
    ...memSettings,
    gdrive_access_token: decryptSecret(memSettings.gdrive_access_token),
  };
}

export async function updateCollegeSettings(fields) {
  const current = await getCollegeSettings();
  // Keep existing Google Drive token if user leaves the masked password field blank
  const plainNextToken =
    typeof fields.gdrive_access_token === 'string' && fields.gdrive_access_token.trim() !== ''
      ? fields.gdrive_access_token.trim()
      : fields.clear_gdrive_token
        ? ''
        : current.gdrive_access_token || '';
  const encryptedToken = plainNextToken ? encryptSecret(plainNextToken) : '';

  const updated = {
    college_name: fields.college_name ?? current.college_name,
    college_code: fields.college_code ?? current.college_code,
    affiliation: fields.affiliation ?? current.affiliation,
    address: fields.address ?? current.address,
    phone: fields.phone ?? current.phone,
    email: fields.email ?? current.email,
    website: fields.website ?? current.website,
    principal_name: fields.principal_name ?? current.principal_name,
    tc_prefix: fields.tc_prefix ?? current.tc_prefix,
    logo_filename: fields.logo_filename ?? current.logo_filename,
    seal_filename: fields.seal_filename ?? current.seal_filename ?? null,
    signature_filename: fields.signature_filename ?? current.signature_filename ?? null,
    gdrive_folder_id: fields.gdrive_folder_id ?? current.gdrive_folder_id ?? '',
    gdrive_enabled: Boolean(fields.gdrive_enabled),
    gdrive_access_token: encryptedToken,
    updated_at: new Date(),
  };

  if (isDatabaseActive()) {
    const res = await query(
      `UPDATE college_settings SET
        college_name = $1, college_code = $2, affiliation = $3, address = $4,
        phone = $5, email = $6, website = $7, principal_name = $8, tc_prefix = $9,
        logo_filename = $10, seal_filename = $11, signature_filename = $12,
        gdrive_folder_id = $13, gdrive_enabled = $14, gdrive_access_token = $15, updated_at = NOW()
       WHERE id = $16
       RETURNING *`,
      [
        updated.college_name, updated.college_code, updated.affiliation, updated.address,
        updated.phone, updated.email, updated.website, updated.principal_name, updated.tc_prefix,
        updated.logo_filename, updated.seal_filename, updated.signature_filename,
        updated.gdrive_folder_id, updated.gdrive_enabled, updated.gdrive_access_token, current.id,
      ]
    );
    return {
      ...res.rows[0],
      gdrive_access_token: decryptSecret(res.rows[0].gdrive_access_token),
    };
  }

  Object.assign(memSettings, updated);
  return {
    ...memSettings,
    gdrive_access_token: decryptSecret(memSettings.gdrive_access_token),
  };
}

// ==========================================
// STUDENTS
// ==========================================
export async function countStudents() {
  if (isDatabaseActive()) {
    const res = await query('SELECT COUNT(*)::int AS cnt FROM students');
    return res.rows[0].cnt;
  }
  return memStudents.length;
}

export async function getAllStudentRegisterNos() {
  if (isDatabaseActive()) {
    const res = await query('SELECT register_no FROM students');
    return new Set(res.rows.map((r) => r.register_no));
  }
  return new Set(memStudents.map((s) => s.register_no));
}

export async function listStudents({ q = '', department = '', batch = '' } = {}) {
  const searchQ = String(q || '').trim();
  const deptFilter = String(department || '').trim();
  const batchFilter = String(batch || '').trim();

  if (isDatabaseActive()) {
    const conditions = [];
    const params = [];
    if (searchQ) {
      params.push(`%${searchQ}%`);
      const p = `$${params.length}`;
      conditions.push(`(register_no ILIKE ${p} OR admission_no ILIKE ${p} OR name ILIKE ${p} OR department ILIKE ${p})`);
    }
    if (deptFilter) {
      params.push(deptFilter);
      conditions.push(`department = $${params.length}`);
    }
    if (batchFilter) {
      params.push(batchFilter);
      conditions.push(`batch = $${params.length}`);
    }
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const stuRes = await query(`SELECT * FROM students ${whereClause} ORDER BY register_no ASC`, params);
    const tcRes = await query('SELECT id, student_id, tc_number, issue_date, generated_at FROM transfer_certificates ORDER BY generated_at DESC');
    const tcMap = new Map();
    for (const tc of tcRes.rows) {
      if (!tcMap.has(tc.student_id)) tcMap.set(tc.student_id, []);
      tcMap.get(tc.student_id).push(tc);
    }
    return stuRes.rows.map((s) => ({ ...s, tcs: tcMap.get(s.id) || [] }));
  }

  let list = [...memStudents];
  if (searchQ) {
    const lower = searchQ.toLowerCase();
    list = list.filter(
      (s) =>
        s.register_no.toLowerCase().includes(lower) ||
        s.admission_no.toLowerCase().includes(lower) ||
        s.name.toLowerCase().includes(lower) ||
        s.department.toLowerCase().includes(lower)
    );
  }
  if (deptFilter) list = list.filter((s) => s.department === deptFilter);
  if (batchFilter) list = list.filter((s) => s.batch === batchFilter);
  list.sort((a, b) => a.register_no.localeCompare(b.register_no));
  return list.map((s) => ({
    ...s,
    tcs: memTcs.filter((tc) => tc.student_id === s.id).sort((a, b) => new Date(b.generated_at) - new Date(a.generated_at)),
  }));
}

export async function getStudentFilterOptions() {
  if (isDatabaseActive()) {
    const [dRes, bRes] = await Promise.all([
      query("SELECT DISTINCT department FROM students WHERE department IS NOT NULL AND department <> '' ORDER BY department ASC"),
      query("SELECT DISTINCT batch FROM students WHERE batch IS NOT NULL AND batch <> '' ORDER BY batch ASC"),
    ]);
    return {
      departments: dRes.rows.map((r) => r.department),
      batches: bRes.rows.map((r) => r.batch),
    };
  }
  return {
    departments: Array.from(new Set(memStudents.map((s) => s.department).filter(Boolean))).sort(),
    batches: Array.from(new Set(memStudents.map((s) => s.batch).filter(Boolean))).sort(),
  };
}

export async function getStudentById(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  if (isDatabaseActive()) {
    const res = await query('SELECT * FROM students WHERE id = $1 LIMIT 1', [numId]);
    return res.rows[0] || null;
  }
  return memStudents.find((s) => s.id === numId) || null;
}

export async function getStudentByRegisterNo(regNo) {
  const clean = String(regNo || '').trim();
  if (!clean) return null;
  if (isDatabaseActive()) {
    const res = await query('SELECT * FROM students WHERE register_no = $1 LIMIT 1', [clean]);
    return res.rows[0] || null;
  }
  return memStudents.find((s) => s.register_no === clean) || null;
}

export async function createStudent(data) {
  const clean = {
    register_no: String(data.register_no || '').trim(),
    admission_no: String(data.admission_no || '').trim(),
    name: String(data.name || '').trim(),
    father_mother_name: data.father_mother_name || '',
    nationality: data.nationality || 'Indian',
    religion_community: data.religion_community || 'Indian / OBC',
    gender: data.gender || 'Male',
    dob: data.dob || '',
    dob_words: data.dob_words || '',
    identification_marks: data.identification_marks || '',
    admission_date: data.admission_date || '',
    admission_class: data.admission_class || '',
    department: String(data.department || '').trim(),
    batch: String(data.batch || '').trim(),
    medium_of_instruction: data.medium_of_instruction || 'English',
    qualified_for_promotion: data.qualified_for_promotion || 'Yes, Qualified for Promotion',
    fees_paid: data.fees_paid || 'Yes, All Dues Cleared',
    fee_concession: data.fee_concession || 'No',
    tc_application_date: data.tc_application_date || '',
    conduct: data.conduct || 'Good',
    reason_for_leaving: data.reason_for_leaving || 'Course Completed',
    umis_no: data.umis_no || '',
  };

  if (isDatabaseActive()) {
    const res = await query(
      `INSERT INTO students (
        register_no, admission_no, name, father_mother_name, nationality, religion_community,
        gender, dob, dob_words, identification_marks, admission_date, admission_class,
        department, batch, medium_of_instruction, qualified_for_promotion, fees_paid,
        fee_concession, tc_application_date, conduct, reason_for_leaving, umis_no
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
      RETURNING *`,
      [
        clean.register_no, clean.admission_no, clean.name, clean.father_mother_name, clean.nationality,
        clean.religion_community, clean.gender, clean.dob, clean.dob_words, clean.identification_marks,
        clean.admission_date, clean.admission_class, clean.department, clean.batch, clean.medium_of_instruction,
        clean.qualified_for_promotion, clean.fees_paid, clean.fee_concession, clean.tc_application_date,
        clean.conduct, clean.reason_for_leaving, clean.umis_no,
      ]
    );
    return res.rows[0];
  }

  const now = new Date();
  const student = { id: nextStudentId++, ...clean, created_at: now, updated_at: now };
  memStudents.push(student);
  return student;
}

export async function createStudentsBatchTransactional(records) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  if (isDatabaseActive()) {
    return withTransaction(async (client) => {
      let imported = 0;
      for (const data of records) {
        const regNo = String(data.register_no || '').trim();
        if (!regNo) continue;
        const res = await client.query(
          `INSERT INTO students (
            register_no, admission_no, name, father_mother_name, nationality, religion_community,
            gender, dob, dob_words, identification_marks, admission_date, admission_class,
            department, batch, medium_of_instruction, qualified_for_promotion, fees_paid,
            fee_concession, tc_application_date, conduct, reason_for_leaving, umis_no
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
          ON CONFLICT (register_no) DO NOTHING`,
          [
            regNo,
            String(data.admission_no || '').trim(),
            String(data.name || '').trim(),
            data.father_mother_name || '',
            data.nationality || 'Indian',
            data.religion_community || 'Indian / OBC',
            data.gender || 'Male',
            data.dob || '',
            data.dob_words || '',
            data.identification_marks || '',
            data.admission_date || '',
            data.admission_class || '',
            String(data.department || '').trim(),
            String(data.batch || '').trim(),
            data.medium_of_instruction || 'English',
            data.qualified_for_promotion || 'Yes, Qualified for Promotion',
            data.fees_paid || 'Yes, All Dues Cleared',
            data.fee_concession || 'No',
            data.tc_application_date || '',
            data.conduct || 'Good',
            data.reason_for_leaving || 'Course Completed',
            data.umis_no || '',
          ]
        );
        imported += res.rowCount || 0;
      }
      return imported;
    });
  }

  let imported = 0;
  for (const data of records) {
    const regNo = String(data.register_no || '').trim();
    if (!regNo || memStudents.some((s) => s.register_no === regNo)) continue;
    await createStudent(data);
    imported += 1;
  }
  return imported;
}

export async function updateStudent(id, fields) {
  const numId = Number(id);
  const current = await getStudentById(numId);
  if (!current) return null;

  const updated = {
    name: fields.name ?? current.name,
    father_mother_name: fields.father_mother_name ?? current.father_mother_name,
    nationality: fields.nationality ?? current.nationality,
    religion_community: fields.religion_community ?? current.religion_community,
    gender: fields.gender ?? current.gender,
    dob: fields.dob ?? current.dob,
    dob_words: fields.dob_words ?? current.dob_words,
    identification_marks: fields.identification_marks ?? current.identification_marks,
    admission_date: fields.admission_date ?? current.admission_date,
    admission_class: fields.admission_class ?? current.admission_class,
    department: fields.department ?? current.department,
    batch: fields.batch ?? current.batch,
    medium_of_instruction: fields.medium_of_instruction ?? current.medium_of_instruction,
    qualified_for_promotion: fields.qualified_for_promotion ?? current.qualified_for_promotion,
    fees_paid: fields.fees_paid ?? current.fees_paid,
    fee_concession: fields.fee_concession ?? current.fee_concession,
    tc_application_date: fields.tc_application_date ?? current.tc_application_date,
    conduct: fields.conduct ?? current.conduct,
    reason_for_leaving: fields.reason_for_leaving ?? current.reason_for_leaving,
    umis_no: fields.umis_no ?? current.umis_no,
  };

  if (isDatabaseActive()) {
    const res = await query(
      `UPDATE students SET
        name=$1, father_mother_name=$2, nationality=$3, religion_community=$4,
        gender=$5, dob=$6, dob_words=$7, identification_marks=$8,
        admission_date=$9, admission_class=$10, department=$11, batch=$12,
        medium_of_instruction=$13, qualified_for_promotion=$14, fees_paid=$15,
        fee_concession=$16, tc_application_date=$17, conduct=$18,
        reason_for_leaving=$19, umis_no=$20, updated_at=NOW()
       WHERE id=$21
       RETURNING *`,
      [
        updated.name, updated.father_mother_name, updated.nationality, updated.religion_community,
        updated.gender, updated.dob, updated.dob_words, updated.identification_marks,
        updated.admission_date, updated.admission_class, updated.department, updated.batch,
        updated.medium_of_instruction, updated.qualified_for_promotion, updated.fees_paid,
        updated.fee_concession, updated.tc_application_date, updated.conduct,
        updated.reason_for_leaving, updated.umis_no, numId,
      ]
    );
    return res.rows[0];
  }

  Object.assign(current, updated, { updated_at: new Date() });
  return current;
}

export async function deleteStudentById(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  if (isDatabaseActive()) {
    const tcFiles = await query('SELECT pdf_filename, qr_code_filename FROM transfer_certificates WHERE student_id = $1', [numId]);
    const res = await query('DELETE FROM students WHERE id = $1 RETURNING *', [numId]);
    if (!res.rows[0]) return null;
    return { student: res.rows[0], deletedTcs: tcFiles.rows };
  }
  const idx = memStudents.findIndex((s) => s.id === numId);
  if (idx === -1) return null;
  const [removed] = memStudents.splice(idx, 1);
  const deletedTcs = [];
  for (let i = memTcs.length - 1; i >= 0; i--) {
    if (memTcs[i].student_id === numId) {
      deletedTcs.push(memTcs.splice(i, 1)[0]);
    }
  }
  return { student: removed, deletedTcs };
}

export function studentToDict(student, tcGenerated = false) {
  return {
    id: student.id,
    register_no: student.register_no,
    admission_no: student.admission_no,
    name: student.name,
    father_mother_name: student.father_mother_name || '',
    nationality: student.nationality || 'Indian',
    religion_community: student.religion_community || '',
    gender: student.gender || '',
    dob: student.dob || '',
    dob_words: student.dob_words || '',
    identification_marks: student.identification_marks || '',
    admission_date: student.admission_date || '',
    admission_class: student.admission_class || '',
    department: student.department || '',
    batch: student.batch || '',
    medium_of_instruction: student.medium_of_instruction || 'English',
    qualified_for_promotion: student.qualified_for_promotion || 'Yes, Qualified',
    fees_paid: student.fees_paid || 'Yes, Cleared',
    fee_concession: student.fee_concession || 'No',
    tc_application_date: student.tc_application_date || '',
    conduct: student.conduct || 'Good',
    reason_for_leaving: student.reason_for_leaving || 'Course Completed',
    umis_no: student.umis_no || '',
    tc_generated: Boolean(tcGenerated),
  };
}

// ==========================================
// TRANSFER CERTIFICATES
// ==========================================
export async function getTcById(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  if (isDatabaseActive()) {
    const res = await query('SELECT * FROM transfer_certificates WHERE id = $1 LIMIT 1', [numId]);
    return res.rows[0] || null;
  }
  return memTcs.find((t) => t.id === numId) || null;
}

export async function getTcByNumber(tcNumber) {
  const clean = String(tcNumber || '').trim();
  if (!clean) return null;
  if (isDatabaseActive()) {
    const res = await query('SELECT * FROM transfer_certificates WHERE tc_number = $1 LIMIT 1', [clean]);
    return res.rows[0] || null;
  }
  return memTcs.find((t) => t.tc_number === clean) || null;
}

export async function getLatestTcByStudentId(studentId) {
  const numId = Number(studentId);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  if (isDatabaseActive()) {
    const res = await query(
      'SELECT * FROM transfer_certificates WHERE student_id = $1 ORDER BY generated_at DESC LIMIT 1',
      [numId]
    );
    return res.rows[0] || null;
  }
  const matches = memTcs.filter((t) => t.student_id === numId);
  matches.sort((a, b) => new Date(b.generated_at) - new Date(a.generated_at));
  return matches[0] || null;
}

export async function createTc(data) {
  if (isDatabaseActive()) {
    const res = await query(
      `INSERT INTO transfer_certificates (
        tc_number, student_id, issue_date, qr_code_filename, pdf_filename,
        generated_by, status, verification_hash
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING *`,
      [
        data.tc_number,
        Number(data.student_id),
        data.issue_date,
        data.qr_code_filename || null,
        data.pdf_filename || null,
        data.generated_by || 'Admin',
        data.status || 'Active',
        data.verification_hash || null,
      ]
    );
    return res.rows[0];
  }

  const tc = {
    id: nextTcId++,
    tc_number: data.tc_number,
    student_id: Number(data.student_id),
    issue_date: data.issue_date,
    qr_code_filename: data.qr_code_filename || null,
    pdf_filename: data.pdf_filename || null,
    generated_by: data.generated_by || 'Admin',
    generated_at: new Date(),
    status: data.status || 'Active',
    verification_hash: data.verification_hash || null,
  };
  memTcs.push(tc);
  return tc;
}

export async function listTcs({ q = '' } = {}) {
  const searchQ = String(q || '').trim();
  if (isDatabaseActive()) {
    const params = [];
    let where = '';
    if (searchQ) {
      params.push(`%${searchQ}%`);
      where = `WHERE tc.tc_number ILIKE $1 OR s.register_no ILIKE $1 OR s.name ILIKE $1 OR s.department ILIKE $1`;
    }
    const res = await query(
      `SELECT tc.*, s.register_no AS s_register_no, s.name AS s_name, s.department AS s_department
       FROM transfer_certificates tc
       INNER JOIN students s ON s.id = tc.student_id
       ${where}
       ORDER BY tc.generated_at DESC`,
      params
    );
    return res.rows.map((r) => ({
      ...r,
      student: { id: r.student_id, register_no: r.s_register_no, name: r.s_name, department: r.s_department },
    }));
  }

  let list = memTcs
    .map((tc) => ({ ...tc, student: memStudents.find((s) => s.id === tc.student_id) }))
    .filter((tc) => tc.student);

  if (searchQ) {
    const lower = searchQ.toLowerCase();
    list = list.filter(
      (tc) =>
        tc.tc_number.toLowerCase().includes(lower) ||
        tc.student.register_no.toLowerCase().includes(lower) ||
        tc.student.name.toLowerCase().includes(lower) ||
        tc.student.department.toLowerCase().includes(lower)
    );
  }
  list.sort((a, b) => new Date(b.generated_at) - new Date(a.generated_at));
  return list;
}

export async function deleteTcById(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  if (isDatabaseActive()) {
    const res = await query('DELETE FROM transfer_certificates WHERE id = $1 RETURNING *', [numId]);
    return res.rows[0] || null;
  }
  const idx = memTcs.findIndex((t) => t.id === numId);
  if (idx === -1) return null;
  return memTcs.splice(idx, 1)[0];
}

export async function updateTcArtifact(id, { verification_hash, qr_code_filename, pdf_filename } = {}) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  if (isDatabaseActive()) {
    const res = await query(
      `UPDATE transfer_certificates SET
        verification_hash = COALESCE($1, verification_hash),
        qr_code_filename = COALESCE($2, qr_code_filename),
        pdf_filename = COALESCE($3, pdf_filename),
        generated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [verification_hash ?? null, qr_code_filename ?? null, pdf_filename ?? null, numId]
    );
    return res.rows[0] || null;
  }
  const tc = memTcs.find((t) => t.id === numId);
  if (!tc) return null;
  if (verification_hash !== undefined) tc.verification_hash = verification_hash;
  if (qr_code_filename !== undefined) tc.qr_code_filename = qr_code_filename;
  if (pdf_filename !== undefined) tc.pdf_filename = pdf_filename;
  tc.generated_at = new Date();
  return tc;
}

export async function getNextTcNumber() {
  const s = await getCollegeSettings();
  const prefix = s.tc_prefix || 'TC/2026/';
  const counter = Number(s.tc_counter) || 1;
  return `${prefix}${String(counter).padStart(4, '0')}`;
}

/**
 * Atomically reserves and returns the next unique TC number (prevents duplicate numbers under concurrency).
 */
export async function reserveNextTcNumber() {
  if (isDatabaseActive()) {
    for (let attempt = 0; attempt < 25; attempt++) {
      const res = await query(
        `UPDATE college_settings SET tc_counter = COALESCE(tc_counter, 1) + 1
         WHERE id = (SELECT id FROM college_settings ORDER BY id ASC LIMIT 1)
         RETURNING tc_prefix, tc_counter`
      );
      const row = res.rows[0];
      const prefix = row?.tc_prefix || 'TC/2026/';
      const seq = Math.max(1, (Number(row?.tc_counter) || 2) - 1);
      const candidate = `${prefix}${String(seq).padStart(4, '0')}`;
      const existing = await getTcByNumber(candidate);
      if (!existing) return candidate;
    }
    throw new Error('Unable to reserve a unique TC number after repeated attempts.');
  }

  for (let attempt = 0; attempt < 1000; attempt++) {
    const prefix = memSettings.tc_prefix || 'TC/2026/';
    const seq = Number(memSettings.tc_counter) || 1;
    memSettings.tc_counter = seq + 1;
    const candidate = `${prefix}${String(seq).padStart(4, '0')}`;
    if (!memTcs.some((t) => t.tc_number === candidate)) {
      return candidate;
    }
  }
  throw new Error('Unable to reserve a unique TC number.');
}

export function getRawEncryptedDriveTokenForTest() {
  return memSettings.gdrive_access_token;
}

export async function getAllTcsForBackup() {
  if (isDatabaseActive()) {
    const [stuRes, tcRes] = await Promise.all([
      query('SELECT * FROM students ORDER BY id ASC'),
      query('SELECT * FROM transfer_certificates ORDER BY id ASC'),
    ]);
    return { students: stuRes.rows, transferCertificates: tcRes.rows };
  }
  return { students: [...memStudents], transferCertificates: [...memTcs] };
}

// ==========================================
// ACTIVITY LOGS & DASHBOARD STATS
// ==========================================
export async function logActivity(user, action, details = '') {
  const u = String(user || 'System').slice(0, 100);
  const a = String(action || '').slice(0, 100);
  const d = String(details || '');
  if (isDatabaseActive()) {
    await query('INSERT INTO activity_logs ("user", action, details) VALUES ($1, $2, $3)', [u, a, d]);
    return;
  }
  memLogs.push({ id: nextLogId++, user: u, action: a, details: d, timestamp: new Date() });
}

export async function getRecentActivities(limit = 8) {
  if (isDatabaseActive()) {
    const res = await query('SELECT * FROM activity_logs ORDER BY timestamp DESC LIMIT $1', [limit]);
    return res.rows;
  }
  return [...memLogs].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, limit);
}

export async function getRecentTcs(limit = 5) {
  if (isDatabaseActive()) {
    const res = await query(
      `SELECT tc.*, s.register_no AS s_register_no, s.name AS s_name
       FROM transfer_certificates tc
       INNER JOIN students s ON s.id = tc.student_id
       ORDER BY tc.generated_at DESC
       LIMIT $1`,
      [limit]
    );
    return res.rows.map((r) => ({
      ...r,
      student: { id: r.student_id, register_no: r.s_register_no, name: r.s_name },
    }));
  }
  return [...memTcs]
    .sort((a, b) => new Date(b.generated_at) - new Date(a.generated_at))
    .slice(0, limit)
    .map((tc) => ({ ...tc, student: memStudents.find((s) => s.id === tc.student_id) }))
    .filter((tc) => tc.student);
}

export async function getDashboardStats(todayStr) {
  if (isDatabaseActive()) {
    const [stuCnt, tcCnt, todayCnt, deptRes] = await Promise.all([
      query('SELECT COUNT(*)::int AS cnt FROM students'),
      query('SELECT COUNT(*)::int AS cnt FROM transfer_certificates'),
      query('SELECT COUNT(*)::int AS cnt FROM transfer_certificates WHERE issue_date = $1', [todayStr]),
      query('SELECT department, COUNT(*)::int AS cnt FROM students GROUP BY department ORDER BY department ASC'),
    ]);
    return {
      totalStudents: stuCnt.rows[0].cnt,
      totalTcs: tcCnt.rows[0].cnt,
      todayTcs: todayCnt.rows[0].cnt,
      deptLabels: deptRes.rows.map((r) => r.department),
      deptCounts: deptRes.rows.map((r) => r.cnt),
    };
  }

  const deptCountsMap = new Map();
  for (const s of memStudents) {
    const dept = s.department || 'Unassigned';
    deptCountsMap.set(dept, (deptCountsMap.get(dept) || 0) + 1);
  }
  return {
    totalStudents: memStudents.length,
    totalTcs: memTcs.length,
    todayTcs: memTcs.filter((tc) => tc.issue_date === todayStr).length,
    deptLabels: Array.from(deptCountsMap.keys()),
    deptCounts: Array.from(deptCountsMap.values()),
  };
}
