import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import multer from 'multer';
import { ZipArchive } from 'archiver';

import {
  students,
  transferCertificates,
  collegeSettings,
  seedInitialData,
  findAdminByUsername,
  verifyPassword,
  createStudent,
  getStudentById,
  getStudentByRegisterNo,
  getStudentTcs,
  studentToDict,
  deleteStudentById,
  createTc,
  getTcById,
  getTcByNumber,
  deleteTcById,
  getNextTcNumber,
  logActivity,
  getRecentActivities,
  getRecentTcs,
  getDepartmentStats,
} from './lib/store.js';
import {
  convertDateToWords,
  formatDateFigures,
  parseDate,
  todayDDMMYYYY,
  formatTimestamp,
} from './lib/dateUtils.js';
import { parseAndValidateExcel, createSampleExcelTemplate } from './lib/excelHandler.js';
import { generateTcQrCode } from './lib/qrGenerator.js';
import { generateTcPdf } from './lib/pdfGenerator.js';
import { uploadFileToGdrive, exportDataAndBackupToGdrive } from './lib/gdriveHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const UPLOAD_FOLDER = path.join(__dirname, 'static', 'uploads');
const PDF_FOLDER = path.join(__dirname, 'static', 'pdfs');
const QR_FOLDER = path.join(__dirname, 'static', 'qrcodes');

for (const dir of [UPLOAD_FOLDER, PDF_FOLDER, QR_FOLDER]) {
  fs.mkdirSync(dir, { recursive: true });
}

seedInitialData();

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true, limit: '16mb' }));
app.use(express.json({ limit: '16mb' }));
app.use('/static', express.static(path.join(__dirname, 'static')));

app.use(
  session({
    secret: process.env.SESSION_SECRET || 'tc_generator_dev_session_secret_change_me',
    resave: false,
    saveUninitialized: false,
    proxy: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000,
    },
  })
);

// Use SameSite=None; Secure; Partitioned when served over HTTPS (required inside cross-site preview iframes)
app.use((req, _res, next) => {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  const isHttps = req.secure || proto.includes('https');
  if (req.session && req.session.cookie) {
    req.session.cookie.secure = isHttps;
    req.session.cookie.sameSite = isHttps ? 'none' : 'lax';
    req.session.cookie.partitioned = isHttps;
  }
  next();
});

function flash(req, category, message) {
  if (!req.session.flashes) req.session.flashes = [];
  req.session.flashes.push({ category, message });
}

function getFlashes(req) {
  const list = req.session.flashes || [];
  req.session.flashes = [];
  return list;
}

function toArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function safeFilename(name) {
  return String(name || 'file')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '');
}

function getLogoPath() {
  if (collegeSettings.logo_filename) {
    const uploadLogo = path.join(UPLOAD_FOLDER, collegeSettings.logo_filename);
    if (fs.existsSync(uploadLogo)) return uploadLogo;
  }
  return path.join(__dirname, 'static', 'images', 'default_logo.png');
}

function getCollegePdfDict() {
  return {
    college_name: collegeSettings.college_name,
    affiliation: collegeSettings.affiliation,
    address: collegeSettings.address,
    phone: collegeSettings.phone,
    email: collegeSettings.email,
    website: collegeSettings.website,
    principal_name: collegeSettings.principal_name,
    city: 'Chennai',
    logo_path: getLogoPath(),
  };
}

function getBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function computeVerificationHash(tcNumber, registerNo, issueDate, studentName) {
  return crypto
    .createHash('sha256')
    .update(`${tcNumber}:${registerNo}:${issueDate}:${studentName}`)
    .digest('hex');
}

// Make common locals available to every EJS template
app.use((req, res, next) => {
  res.locals.settings = collegeSettings;
  res.locals.session = req.session;
  res.locals.messages = getFlashes(req);
  res.locals.currentPath = req.path;
  res.locals.formatTimestamp = formatTimestamp;
  res.locals.logoUrl =
    !collegeSettings.logo_filename || collegeSettings.logo_filename === 'default_logo.png'
      ? '/static/images/default_logo.png'
      : `/static/uploads/${collegeSettings.logo_filename}`;
  next();
});

function loginRequired(req, res, next) {
  if (!req.session.admin_id) {
    flash(req, 'warning', 'Please log in to access the system.');
    return res.redirect('/login');
  }
  return next();
}

// Multer storage for Excel and logo uploads
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_FOLDER),
  filename: (_req, file, cb) => {
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    const prefix = file.fieldname === 'logo_file' ? 'logo' : 'upload';
    cb(null, `${prefix}_${stamp}_${safeFilename(file.originalname)}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 16 * 1024 * 1024 },
});

// ==========================================
// AUTH ROUTES
// ==========================================
app.get('/', (req, res) => {
  if (req.session.admin_id) return res.redirect('/dashboard');
  return res.redirect('/login');
});

app.get('/login', (req, res) => {
  if (req.session.admin_id) return res.redirect('/dashboard');
  return res.render('login');
});

app.post('/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '').trim();

  const admin = findAdminByUsername(username);
  if (admin && verifyPassword(password, admin.password_hash)) {
    req.session.admin_id = admin.id;
    req.session.user = admin.username;
    req.session.admin_name = admin.full_name;
    logActivity(admin.username, 'Admin Login', `User '${username}' logged in successfully.`);
    flash(req, 'success', `Welcome back, ${admin.full_name}!`);
    return req.session.save(() => res.redirect('/dashboard'));
  }

  flash(req, 'danger', 'Invalid Username or Password. Please try again.');
  return res.redirect('/login');
});

app.get('/logout', (req, res) => {
  const user = req.session.user || 'Admin';
  logActivity(user, 'Admin Logout', `User '${user}' logged out.`);
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

// Google OAuth stub (not configured in default imported environment)
app.get('/google/login', (req, res) => {
  flash(req, 'danger', 'Google OAuth is not configured. Please set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET environment variables.');
  return res.redirect('/login');
});

app.get('/google/callback', (req, res) => {
  flash(req, 'danger', 'Google OAuth callback is not configured in this environment.');
  return res.redirect('/login');
});

// ==========================================
// DASHBOARD ROUTE
// ==========================================
app.get('/dashboard', loginRequired, (req, res) => {
  const todayStr = todayDDMMYYYY();
  const totalStudents = students.length;
  const totalTcs = transferCertificates.length;
  const todayTcs = transferCertificates.filter((tc) => tc.issue_date === todayStr).length;
  const deptStats = getDepartmentStats();
  const activities = getRecentActivities(8);
  const recentTcs = getRecentTcs(5);

  return res.render('dashboard', {
    total_students: totalStudents,
    total_tcs: totalTcs,
    today_tcs: todayTcs,
    dept_labels: deptStats.labels,
    dept_counts: deptStats.counts,
    activities,
    recent_tcs: recentTcs,
  });
});

// ==========================================
// IMPORT EXCEL ROUTES
// ==========================================
app.get('/import', loginRequired, (_req, res) => {
  return res.render('import', { preview: false, valid_records: [], invalid_records: [], stats: null });
});

app.post('/import', loginRequired, upload.single('excel_file'), (req, res) => {
  if (!req.file) {
    flash(req, 'danger', 'No file uploaded. Please select an Excel (.xlsx) file.');
    return res.redirect('/import');
  }

  const lowerName = req.file.originalname.toLowerCase();
  if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.xls')) {
    flash(req, 'danger', 'Invalid file type! Please upload a Microsoft Excel file (.xlsx or .xls).');
    return res.redirect('/import');
  }

  const existingRegs = new Set(students.map((s) => s.register_no));
  const { validRecords, invalidRecords, stats } = parseAndValidateExcel(req.file.path, existingRegs);

  if (stats && stats.error) {
    flash(req, 'danger', stats.error);
    return res.redirect('/import');
  }

  req.session.temp_import_path = req.file.path;
  req.session.valid_records = validRecords;

  return res.render('import', {
    preview: true,
    valid_records: validRecords,
    invalid_records: invalidRecords,
    stats,
  });
});

app.post('/confirm-import', loginRequired, (req, res) => {
  const validRecords = req.session.valid_records || [];
  if (!validRecords.length) {
    flash(req, 'warning', 'No valid records found to import.');
    return res.redirect('/import');
  }

  let importedCount = 0;
  for (const rec of validRecords) {
    if (!getStudentByRegisterNo(rec.register_no)) {
      createStudent(rec);
      importedCount += 1;
    }
  }

  logActivity(req.session.user, 'Import Students', `Successfully imported ${importedCount} student records from Excel.`);
  delete req.session.valid_records;
  delete req.session.temp_import_path;

  flash(req, 'success', `Successfully imported ${importedCount} student records into the database!`);
  return res.redirect('/students');
});

app.get('/download-sample-excel', (_req, res) => {
  const samplePath = path.join(UPLOAD_FOLDER, 'sample_students.xlsx');
  createSampleExcelTemplate(samplePath);
  return res.download(samplePath, 'Student_Import_Template.xlsx');
});

// ==========================================
// STUDENT MANAGEMENT ROUTES
// ==========================================
app.get('/students', loginRequired, (req, res) => {
  const searchQ = String(req.query.q || '').trim();
  const deptFilter = String(req.query.department || '').trim();
  const batchFilter = String(req.query.batch || '').trim();

  let list = [...students];
  if (searchQ) {
    const q = searchQ.toLowerCase();
    list = list.filter(
      (s) =>
        s.register_no.toLowerCase().includes(q) ||
        s.admission_no.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.department.toLowerCase().includes(q)
    );
  }
  if (deptFilter) {
    list = list.filter((s) => s.department === deptFilter);
  }
  if (batchFilter) {
    list = list.filter((s) => s.batch === batchFilter);
  }

  list.sort((a, b) => a.register_no.localeCompare(b.register_no));

  const enriched = list.map((s) => ({ ...s, tcs: getStudentTcs(s.id) }));
  const departments = Array.from(new Set(students.map((s) => s.department).filter(Boolean)));
  const batches = Array.from(new Set(students.map((s) => s.batch).filter(Boolean)));

  return res.render('students', {
    students: enriched,
    search_q: searchQ,
    selected_dept: deptFilter,
    selected_batch: batchFilter,
    departments,
    batches,
  });
});

app.post('/students/add', loginRequired, (req, res) => {
  const regNo = String(req.body.register_no || '').trim();
  const admNo = String(req.body.admission_no || '').trim();
  const name = String(req.body.name || '').trim();
  const dobRaw = String(req.body.dob || '').trim();
  const dept = String(req.body.department || '').trim();
  const batch = String(req.body.batch || '').trim();

  if (!regNo || !admNo || !name || !dobRaw || !dept || !batch) {
    flash(req, 'danger', 'Please fill in all required fields (Register No, Admission No, Name, DOB, Dept, Batch).');
    return res.redirect('/students');
  }

  if (getStudentByRegisterNo(regNo)) {
    flash(req, 'danger', `Student with Register Number '${regNo}' already exists!`);
    return res.redirect('/students');
  }

  const parsedDob = parseDate(dobRaw);
  const dobFmt = parsedDob ? formatDateFigures(parsedDob) : dobRaw;
  const dobWords = parsedDob ? convertDateToWords(parsedDob) : '';

  createStudent({
    register_no: regNo,
    admission_no: admNo,
    name,
    father_mother_name: String(req.body.father_mother_name || '').trim(),
    gender: req.body.gender || 'Male',
    dob: dobFmt,
    dob_words: dobWords,
    nationality: req.body.nationality || 'Indian',
    religion_community: req.body.religion_community || 'Indian / OBC',
    identification_marks: String(req.body.identification_marks || '').trim(),
    admission_date: String(req.body.admission_date || '').trim(),
    admission_class: String(req.body.admission_class || `${dept} - Year 1`).trim(),
    department: dept,
    batch,
    medium_of_instruction: req.body.medium_of_instruction || 'English',
    qualified_for_promotion: req.body.qualified_for_promotion || 'Yes, Qualified for Promotion',
    fees_paid: req.body.fees_paid || 'Yes, All Dues Cleared',
    fee_concession: req.body.fee_concession || 'No',
    tc_application_date: String(req.body.tc_application_date || '').trim(),
    conduct: req.body.conduct || 'Good',
    reason_for_leaving: req.body.reason_for_leaving || 'Course Completed',
    umis_no: String(req.body.umis_no || '').trim(),
  });

  logActivity(req.session.user, 'Add Student', `Added new student '${name}' (Reg: ${regNo}).`);
  flash(req, 'success', `Student '${name}' added successfully!`);
  return res.redirect('/students');
});

app.post('/students/edit/:id', loginRequired, (req, res) => {
  const student = getStudentById(req.params.id);
  if (!student) {
    flash(req, 'danger', 'Student not found.');
    return res.redirect('/students');
  }

  student.name = String(req.body.name ?? student.name).trim();
  student.father_mother_name = String(req.body.father_mother_name ?? student.father_mother_name).trim();
  student.gender = req.body.gender || student.gender;

  const dobRaw = String(req.body.dob || '').trim();
  if (dobRaw) {
    const parsedDob = parseDate(dobRaw);
    if (parsedDob) {
      student.dob = formatDateFigures(parsedDob);
      student.dob_words = convertDateToWords(parsedDob);
    } else {
      student.dob = dobRaw;
    }
  }

  student.nationality = req.body.nationality ?? student.nationality;
  student.religion_community = req.body.religion_community ?? student.religion_community;
  student.identification_marks = req.body.identification_marks ?? student.identification_marks;
  student.admission_date = req.body.admission_date ?? student.admission_date;
  student.admission_class = req.body.admission_class ?? student.admission_class;
  student.department = req.body.department ?? student.department;
  student.batch = req.body.batch ?? student.batch;
  student.medium_of_instruction = req.body.medium_of_instruction ?? student.medium_of_instruction;
  student.qualified_for_promotion = req.body.qualified_for_promotion ?? student.qualified_for_promotion;
  student.fees_paid = req.body.fees_paid ?? student.fees_paid;
  student.fee_concession = req.body.fee_concession ?? student.fee_concession;
  student.tc_application_date = req.body.tc_application_date ?? student.tc_application_date;
  student.conduct = req.body.conduct ?? student.conduct;
  student.reason_for_leaving = req.body.reason_for_leaving ?? student.reason_for_leaving;
  student.umis_no = String(req.body.umis_no ?? student.umis_no ?? '').trim();
  student.updated_at = new Date();

  logActivity(req.session.user, 'Edit Student', `Updated student record for '${student.name}' (Reg: ${student.register_no}).`);
  flash(req, 'success', `Student details for '${student.name}' updated successfully!`);
  return res.redirect('/students');
});

app.post('/students/delete/:id', loginRequired, (req, res) => {
  const removed = deleteStudentById(req.params.id);
  if (!removed) {
    flash(req, 'danger', 'Student not found.');
    return res.redirect('/students');
  }
  logActivity(req.session.user, 'Delete Student', `Deleted student '${removed.name}' (Reg: ${removed.register_no}).`);
  flash(req, 'info', `Student '${removed.name}' deleted successfully.`);
  return res.redirect('/students');
});

app.post('/students/bulk-delete', loginRequired, (req, res) => {
  const ids = toArray(req.body.student_ids);
  if (!ids.length) {
    flash(req, 'warning', 'Please select at least one student to delete.');
    return res.redirect('/students');
  }

  let deletedCount = 0;
  for (const sid of ids) {
    if (deleteStudentById(sid)) deletedCount += 1;
  }

  logActivity(req.session.user, 'Bulk Delete Students', `Successfully deleted ${deletedCount} student record(s).`);
  flash(req, 'success', `Successfully deleted ${deletedCount} student record(s) from directory.`);
  return res.redirect('/students');
});

// ==========================================
// TC GENERATION & PREVIEW ROUTES
// ==========================================
app.get('/generate-tc', loginRequired, (req, res) => {
  const studentId = req.query.student_id;
  const student = studentId ? getStudentById(studentId) : null;
  const studentsAll = [...students].sort((a, b) => a.name.localeCompare(b.name));

  return res.render('generate_tc', {
    student,
    students: studentsAll,
    suggested_tc_no: getNextTcNumber(),
    today_str: todayDDMMYYYY(),
  });
});

app.post('/generate-tc', loginRequired, async (req, res) => {
  try {
    const student = getStudentById(req.body.student_id);
    if (!student) {
      flash(req, 'danger', 'Selected student not found.');
      return res.redirect('/generate-tc');
    }

    const todayStr = todayDDMMYYYY();
    let tcNumber = String(req.body.tc_number || getNextTcNumber()).trim();
    const issueDate = String(req.body.issue_date || todayStr).trim();

    if (getTcByNumber(tcNumber)) {
      flash(req, 'warning', `TC Number '${tcNumber}' has already been issued! System generated new number.`);
      collegeSettings.tc_counter += 1;
      tcNumber = getNextTcNumber();
    }

    // Update student fields if edited in form
    student.name = String(req.body.name ?? student.name).trim();
    student.father_mother_name = String(req.body.father_mother_name ?? student.father_mother_name).trim();
    student.gender = req.body.gender || student.gender;

    const dobRaw = String(req.body.dob || '').trim();
    if (dobRaw) {
      const parsedDob = parseDate(dobRaw);
      if (parsedDob) {
        student.dob = formatDateFigures(parsedDob);
        student.dob_words = convertDateToWords(parsedDob);
      } else {
        student.dob = dobRaw;
      }
    }

    student.nationality = req.body.nationality ?? student.nationality;
    student.religion_community = req.body.religion_community ?? student.religion_community;
    student.identification_marks = req.body.identification_marks ?? student.identification_marks;
    student.admission_date = req.body.admission_date ?? student.admission_date;
    student.admission_class = req.body.admission_class ?? student.admission_class;
    student.medium_of_instruction = req.body.medium_of_instruction ?? student.medium_of_instruction;
    student.qualified_for_promotion = req.body.qualified_for_promotion ?? student.qualified_for_promotion;
    student.fees_paid = req.body.fees_paid ?? student.fees_paid;
    student.fee_concession = req.body.fee_concession ?? student.fee_concession;
    student.tc_application_date = req.body.tc_application_date ?? student.tc_application_date;
    student.conduct = req.body.conduct ?? student.conduct;
    student.reason_for_leaving = req.body.reason_for_leaving ?? student.reason_for_leaving;
    student.umis_no = String(req.body.umis_no ?? student.umis_no ?? '').trim();
    student.updated_at = new Date();

    const baseUrl = getBaseUrl(req);
    const { filename: qrFilename, filePath: qrPath } = await generateTcQrCode(
      tcNumber,
      student.name,
      student.register_no,
      baseUrl,
      QR_FOLDER
    );

    const pdfFilename = `TC_${tcNumber.replaceAll('/', '_')}_${student.register_no}.pdf`;
    const pdfPath = path.join(PDF_FOLDER, pdfFilename);

    await generateTcPdf(studentToDict(student), { tc_number: tcNumber, issue_date: issueDate }, getCollegePdfDict(), qrPath, pdfPath);

    const vHash = computeVerificationHash(tcNumber, student.register_no, issueDate, student.name);
    const tcRec = createTc({
      tc_number: tcNumber,
      student_id: student.id,
      issue_date: issueDate,
      qr_code_filename: qrFilename,
      pdf_filename: pdfFilename,
      generated_by: req.session.user || 'Admin',
      verification_hash: vHash,
    });

    collegeSettings.tc_counter += 1;
    logActivity(req.session.user, 'Generate TC', `Generated TC '${tcNumber}' for student '${student.name}' (Reg: ${student.register_no}).`);
    flash(req, 'success', `Transfer Certificate '${tcNumber}' generated successfully!`);
    return res.redirect(`/tc/preview-page/${tcRec.id}`);
  } catch (err) {
    console.error('Error generating TC:', err);
    flash(req, 'danger', `Failed to generate Transfer Certificate: ${err.message}`);
    return res.redirect('/generate-tc');
  }
});

app.get('/tc/preview-page/:tc_id', loginRequired, (req, res) => {
  const tc = getTcById(req.params.tc_id);
  if (!tc) {
    flash(req, 'danger', 'Transfer Certificate not found.');
    return res.redirect('/history');
  }
  const student = getStudentById(tc.student_id);
  if (!student) {
    flash(req, 'danger', 'Associated student record not found.');
    return res.redirect('/history');
  }
  return res.render('tc_preview', { tc, student, settings: collegeSettings });
});

app.get('/tc/download/:tc_id', loginRequired, async (req, res) => {
  const tc = getTcById(req.params.tc_id);
  if (!tc) {
    return res.status(404).send('Transfer Certificate not found');
  }
  const student = getStudentById(tc.student_id);
  if (!student) {
    return res.status(404).send('Student not found');
  }

  const pdfPath = path.join(PDF_FOLDER, tc.pdf_filename);
  if (!fs.existsSync(pdfPath)) {
    const baseUrl = getBaseUrl(req);
    const { filePath: qrPath } = await generateTcQrCode(tc.tc_number, student.name, student.register_no, baseUrl, QR_FOLDER);
    await generateTcPdf(studentToDict(student), { tc_number: tc.tc_number, issue_date: tc.issue_date }, getCollegePdfDict(), qrPath, pdfPath);
  }

  return res.download(pdfPath, tc.pdf_filename);
});

app.post('/bulk-generate-tc', loginRequired, async (req, res) => {
  const ids = toArray(req.body.student_ids);
  if (!ids.length) {
    flash(req, 'warning', 'Please select at least one student for bulk TC generation.');
    return res.redirect('/students');
  }

  const todayStr = todayDDMMYYYY();
  const baseUrl = getBaseUrl(req);
  const generatedFiles = [];

  for (const sid of ids) {
    const student = getStudentById(sid);
    if (!student) continue;

    const existing = transferCertificates.find((t) => t.student_id === student.id);
    if (existing) {
      const existingPath = path.join(PDF_FOLDER, existing.pdf_filename);
      if (fs.existsSync(existingPath)) {
        generatedFiles.push({ fname: existing.pdf_filename, fpath: existingPath });
        continue;
      }
    }

    const tcNumber = getNextTcNumber();
    const { filename: qrFilename, filePath: qrPath } = await generateTcQrCode(
      tcNumber,
      student.name,
      student.register_no,
      baseUrl,
      QR_FOLDER
    );

    const pdfFilename = `TC_${tcNumber.replaceAll('/', '_')}_${student.register_no}.pdf`;
    const pdfPath = path.join(PDF_FOLDER, pdfFilename);
    await generateTcPdf(studentToDict(student), { tc_number: tcNumber, issue_date: todayStr }, getCollegePdfDict(), qrPath, pdfPath);

    const vHash = computeVerificationHash(tcNumber, student.register_no, todayStr, student.name);
    createTc({
      tc_number: tcNumber,
      student_id: student.id,
      issue_date: todayStr,
      qr_code_filename: qrFilename,
      pdf_filename: pdfFilename,
      generated_by: req.session.user || 'Admin',
      verification_hash: vHash,
    });
    collegeSettings.tc_counter += 1;
    generatedFiles.push({ fname: pdfFilename, fpath: pdfPath });
  }

  logActivity(req.session.user, 'Bulk Generate TC', `Bulk generated ${generatedFiles.length} Transfer Certificates.`);

  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const zipFilename = `Transfer_Certificates_${stamp}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on('error', (err) => {
    console.error('ZIP error:', err);
    if (!res.headersSent) res.status(500).send('Error generating ZIP');
  });
  archive.pipe(res);

  for (const { fname, fpath } of generatedFiles) {
    if (fs.existsSync(fpath)) {
      archive.file(fpath, { name: fname });
    }
  }
  await archive.finalize();
});

// ==========================================
// TC HISTORY ROUTES
// ==========================================
app.get('/history', loginRequired, (req, res) => {
  const searchQ = String(req.query.q || '').trim();
  let list = transferCertificates
    .map((tc) => ({ ...tc, student: getStudentById(tc.student_id) }))
    .filter((tc) => tc.student);

  if (searchQ) {
    const q = searchQ.toLowerCase();
    list = list.filter(
      (tc) =>
        tc.tc_number.toLowerCase().includes(q) ||
        tc.student.register_no.toLowerCase().includes(q) ||
        tc.student.name.toLowerCase().includes(q) ||
        tc.student.department.toLowerCase().includes(q)
    );
  }

  list.sort((a, b) => b.generated_at - a.generated_at);
  return res.render('tc_history', { history: list, search_q: searchQ });
});

app.post('/tc/delete/:id', loginRequired, (req, res) => {
  const tc = deleteTcById(req.params.id);
  if (!tc) {
    flash(req, 'danger', 'Certificate record not found.');
    return res.redirect('/history');
  }
  const student = getStudentById(tc.student_id);
  const sName = student ? student.name : 'Unknown';

  if (tc.pdf_filename) {
    const pPath = path.join(PDF_FOLDER, tc.pdf_filename);
    if (fs.existsSync(pPath)) {
      try {
        fs.unlinkSync(pPath);
      } catch {
        // ignore
      }
    }
  }
  if (tc.qr_code_filename) {
    const qPath = path.join(QR_FOLDER, tc.qr_code_filename);
    if (fs.existsSync(qPath)) {
      try {
        fs.unlinkSync(qPath);
      } catch {
        // ignore
      }
    }
  }

  logActivity(req.session.user, 'Delete TC Record', `Deleted TC record '${tc.tc_number}' for student '${sName}'.`);
  flash(req, 'info', `Certificate record '${tc.tc_number}' deleted successfully.`);
  return res.redirect('/history');
});

// ==========================================
// PUBLIC QR VERIFICATION ROUTE
// ==========================================
app.get(/^\/verify\/(.+)$/, (req, res) => {
  const tcNumber = decodeURIComponent(req.params[0] || '');
  const tc = getTcByNumber(tcNumber);

  if (!tc) {
    return res.render('verification', {
      verified: false,
      error: 'Invalid Certificate Number. No record found.',
      tc: null,
      student: null,
      settings: collegeSettings,
    });
  }

  const student = getStudentById(tc.student_id);
  if (!student) {
    return res.render('verification', {
      verified: false,
      error: 'Student record associated with this certificate was not found.',
      tc: null,
      student: null,
      settings: collegeSettings,
    });
  }

  return res.render('verification', {
    verified: true,
    error: null,
    tc,
    student,
    settings: collegeSettings,
  });
});

// ==========================================
// SETTINGS & GOOGLE DRIVE ROUTES
// ==========================================
app.get('/settings', loginRequired, (_req, res) => {
  return res.render('settings', { settings: collegeSettings });
});

app.post('/settings', loginRequired, upload.single('logo_file'), (req, res) => {
  collegeSettings.college_name = String(req.body.college_name ?? collegeSettings.college_name).trim();
  collegeSettings.college_code = String(req.body.college_code ?? collegeSettings.college_code).trim();
  collegeSettings.affiliation = String(req.body.affiliation ?? collegeSettings.affiliation).trim();
  collegeSettings.address = String(req.body.address ?? collegeSettings.address).trim();
  collegeSettings.phone = String(req.body.phone ?? collegeSettings.phone).trim();
  collegeSettings.email = String(req.body.email ?? collegeSettings.email).trim();
  collegeSettings.website = String(req.body.website ?? collegeSettings.website).trim();
  collegeSettings.principal_name = String(req.body.principal_name ?? collegeSettings.principal_name).trim();
  collegeSettings.tc_prefix = String(req.body.tc_prefix ?? collegeSettings.tc_prefix).trim();

  collegeSettings.gdrive_folder_id = String(req.body.gdrive_folder_id ?? collegeSettings.gdrive_folder_id ?? '').trim();
  collegeSettings.gdrive_enabled = Boolean(req.body.gdrive_enabled);
  collegeSettings.gdrive_access_token = String(req.body.gdrive_access_token ?? collegeSettings.gdrive_access_token ?? '').trim();

  if (req.file) {
    collegeSettings.logo_filename = req.file.filename;
  }

  logActivity(req.session.user, 'Update Settings', 'Updated College Information and Google Drive settings.');
  flash(req, 'success', 'College & Google Drive settings saved successfully!');
  return res.redirect('/settings');
});

app.post('/gdrive/sync', loginRequired, async (req, res) => {
  const result = await exportDataAndBackupToGdrive(
    students,
    transferCertificates,
    UPLOAD_FOLDER,
    collegeSettings.gdrive_folder_id,
    collegeSettings.gdrive_access_token
  );

  if (result.success) {
    logActivity(req.session.user, 'Google Drive Sync', `Exported database & synced files to Google Drive (Backup: ${result.backup_filename}).`);
    flash(req, 'success', `Data & certificates backup created! ${result.message}`);
  } else {
    flash(req, 'danger', `Google Drive sync failed: ${result.error}`);
  }
  return res.redirect('/settings');
});

app.post('/gdrive/upload-tc/:tc_id', loginRequired, async (req, res) => {
  const tc = getTcById(req.params.tc_id);
  if (!tc) {
    flash(req, 'danger', 'Certificate not found.');
    return res.redirect('/history');
  }

  const pdfPath = path.join(PDF_FOLDER, tc.pdf_filename);
  if (!fs.existsSync(pdfPath)) {
    flash(req, 'danger', 'PDF file not found for this certificate.');
    return res.redirect(`/tc/preview-page/${tc.id}`);
  }

  const result = await uploadFileToGdrive(pdfPath, collegeSettings.gdrive_folder_id, collegeSettings.gdrive_access_token);
  if (result.success) {
    logActivity(req.session.user, 'Google Drive Upload', `Uploaded TC #${tc.tc_number} to Google Drive.`);
    flash(req, 'success', `Certificate #${tc.tc_number} saved to Google Drive! ${result.message}`);
  } else {
    flash(req, 'danger', `Upload to Google Drive failed: ${result.error}`);
  }
  return res.redirect(`/tc/preview-page/${tc.id}`);
});

// ==========================================
// SMART VALIDATION API ROUTE
// ==========================================
app.post('/api/validate-student', loginRequired, (req, res) => {
  const studentId = req.body?.student_id;
  if (!studentId) {
    return res.json({ valid: false, errors: ['No student selected'] });
  }

  const student = getStudentById(studentId);
  if (!student) {
    return res.json({ valid: false, errors: ['Student not found in database'] });
  }

  const errors = [];
  const warnings = [];

  if (!student.register_no) errors.push('Missing Register Number');
  if (!student.admission_no) errors.push('Missing Admission Number');
  if (!student.name) errors.push('Missing Student Name');
  if (!student.dob) {
    errors.push('Missing Date of Birth');
  } else if (!parseDate(student.dob)) {
    errors.push(`Invalid Date of Birth format: '${student.dob}'`);
  }
  if (!student.department) errors.push('Missing Department');
  if (!student.batch) errors.push('Missing Batch');

  const existingTc = transferCertificates.find((t) => t.student_id === student.id);
  if (existingTc) {
    warnings.push(
      `TC already generated for this student on ${existingTc.issue_date} (TC No: ${existingTc.tc_number}). Generating again will issue an updated certificate.`
    );
  }

  const parsedDob = parseDate(student.dob);
  return res.json({
    valid: errors.length === 0,
    errors,
    warnings,
    dob_words: student.dob_words || (parsedDob ? convertDateToWords(parsedDob) : ''),
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Smart TC Generator running on http://0.0.0.0:${PORT}`);
});
