import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { ZipArchive } from 'archiver';

import { getPool, isDatabaseActive } from './lib/db.js';
import {
  safeFilenameToken,
  resolveInsideDir,
  safeUnlinkInside,
  detectAllowedImageType,
  isValidXlsxMagicBytes,
  ensureCsrfToken,
  isValidCsrfToken,
  isSameOriginRequest,
  isTokenEncryptionConfigured,
  validateStudentFields,
  validateSettingsFields,
} from './lib/security.js';
import {
  initStore,
  getStorageMode,
  hasAnyAdmin,
  setupFirstAdmin,
  verifyAdminCredentials,
  getCollegeSettings,
  updateCollegeSettings,
  getAllStudentRegisterNos,
  listStudents,
  getStudentFilterOptions,
  getStudentById,
  getStudentByRegisterNo,
  createStudent,
  createStudentsBatchTransactional,
  updateStudent,
  deleteStudentById,
  studentToDict,
  getTcById,
  getTcByNumber,
  getLatestTcByStudentId,
  createTc,
  listTcs,
  deleteTcById,
  getNextTcNumber,
  reserveNextTcNumber,
  updateTcArtifact,
  getAllTcsForBackup,
  logActivity,
  getRecentActivities,
  getRecentTcs,
  getDashboardStats,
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

// Use dynamic PORT on Render (RENDER env is automatically set by Render); keep 3000 inside AI Studio & local default
const PORT = process.env.RENDER
  ? Number(process.env.PORT) || 10000
  : Number(process.env.APP_PORT || process.env.DEFAULT_APP_PORT || 3000);
const RUNTIME_BASE = process.env.VERCEL
  ? path.join(os.tmpdir(), 'tc-generator')
  : path.join(__dirname, 'static');
const UPLOAD_FOLDER = path.join(RUNTIME_BASE, 'uploads');
const PDF_FOLDER = path.join(RUNTIME_BASE, 'pdfs');
const QR_FOLDER = path.join(RUNTIME_BASE, 'qrcodes');

for (const dir of [UPLOAD_FOLDER, PDF_FOLDER, QR_FOLDER]) {
  fs.mkdirSync(dir, { recursive: true });
}

// Initialize PostgreSQL (if DATABASE_URL is configured) or in-memory fallback before mounting session store
await initStore();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Security headers (allowing Bootstrap/FontAwesome/Chart.js CDNs and iframe embedding in preview)
app.use(
  helmet({
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com'],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'", 'https://*.run.app', 'https://aistudio.google.com', 'https://*.google.com'],
      },
    },
  })
);

app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));

// Only allow safe image types to be served directly from /static/uploads
app.use('/static/uploads', (req, res, next) => {
  const ext = path.extname(req.path || '').toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    return res.status(403).send('Forbidden');
  }
  return next();
}, express.static(UPLOAD_FOLDER, { index: false, dotfiles: 'ignore' }));

app.use('/static', express.static(path.join(__dirname, 'static'), { index: false, dotfiles: 'ignore' }));

// Session secret (never hardcoded; warns in production if missing)
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
  console.warn('[SECURITY] SESSION_SECRET is not set. Sessions will reset on restart.');
}

const sessionConfig = {
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  proxy: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000,
  },
};

if (isDatabaseActive()) {
  const PgSession = connectPgSimple(session);
  sessionConfig.store = new PgSession({
    pool: getPool(),
    tableName: 'session',
    createTableIfMissing: false,
  });
}

app.use(session(sessionConfig));

// Handle favicon before session/DB middleware to avoid unnecessary 404 console errors across browsers
app.get('/favicon.ico', (_req, res) => res.status(204).end());

function isHttpsRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  return Boolean(req.secure || proto.includes('https'));
}

function getSessionCookieOptions(req) {
  const isHttps = isHttpsRequest(req);
  return {
    path: '/',
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
  };
}

function applySessionCookiePolicy(req) {
  if (req.session && req.session.cookie) {
    const opts = getSessionCookieOptions(req);
    req.session.cookie.path = opts.path;
    req.session.cookie.httpOnly = opts.httpOnly;
    req.session.cookie.secure = opts.secure;
    req.session.cookie.sameSite = opts.sameSite;
    req.session.cookie.partitioned = opts.partitioned;
  }
}

// Use SameSite=None; Secure; Partitioned when served over HTTPS (required inside cross-site preview iframes)
app.use((req, _res, next) => {
  applySessionCookiePolicy(req);
  next();
});

function flash(req, category, message) {
  if (!req.session) return;
  if (!req.session.flashes) req.session.flashes = [];
  req.session.flashes.push({ category, message });
}

function getFlashes(req) {
  if (!req.session) return [];
  const list = req.session.flashes || [];
  req.session.flashes = [];
  return list;
}

function toArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function getLogoUrl(settings) {
  const fname = settings.logo_filename;
  if (!fname || fname === 'AIT_logo.png') {
    const aitBundled = path.join(__dirname, 'static', 'images', 'AIT_logo.png');
    if (fs.existsSync(aitBundled)) return '/static/images/AIT_logo.png';
    return '/static/images/default_logo.png';
  }
  if (fname === 'default_logo.png') {
    return '/static/images/default_logo.png';
  }
  return `/static/uploads/${encodeURIComponent(path.basename(fname))}`;
}

function getLogoPath(settings) {
  const fname = settings.logo_filename;
  if (fname && fname !== 'default_logo.png' && fname !== 'AIT_logo.png') {
    try {
      const uploadLogo = resolveInsideDir(UPLOAD_FOLDER, fname);
      if (fs.existsSync(uploadLogo)) return uploadLogo;
    } catch {
      // fall through to bundled official logo
    }
  }
  if (fname !== 'default_logo.png') {
    const aitBundled = path.join(__dirname, 'static', 'images', 'AIT_logo.png');
    if (fs.existsSync(aitBundled)) return aitBundled;
    const aitRoot = path.join(__dirname, 'AIT_logo.png');
    if (fs.existsSync(aitRoot)) return aitRoot;
  }
  return path.join(__dirname, 'static', 'images', 'default_logo.png');
}

function getOptionalUploadPath(filename) {
  if (!filename) return null;
  try {
    const p = resolveInsideDir(UPLOAD_FOLDER, filename);
    return fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

function getCollegePdfDict(settings) {
  return {
    college_name: settings.college_name,
    affiliation: settings.affiliation,
    address: settings.address,
    phone: settings.phone,
    email: settings.email,
    website: settings.website,
    principal_name: settings.principal_name,
    logo_path: getLogoPath(settings),
    seal_path: getOptionalUploadPath(settings.seal_filename),
    signature_path: getOptionalUploadPath(settings.signature_filename),
  };
}

function isTcArtifactStale(tc, student, settings, pdfPath) {
  if (!fs.existsSync(pdfPath)) return true;
  const tcTime = new Date(tc.generated_at || 0).getTime();
  const stuTime = new Date(student.updated_at || 0).getTime();
  const setTime = new Date(settings.updated_at || 0).getTime();
  return stuTime > tcTime || setTime > tcTime;
}

async function ensureFreshTcPdf(tc, student, settings, baseUrl) {
  const pdfFilename = buildPdfFilename(tc.tc_number, student.register_no);
  const storedName = tc.pdf_filename || pdfFilename;
  const pdfPath = resolveInsideDir(PDF_FOLDER, storedName);

  if (isTcArtifactStale(tc, student, settings, pdfPath)) {
    const { filename: qrFilename, filePath: qrPath } = await generateTcQrCode(
      tc.tc_number,
      student.name,
      student.register_no,
      baseUrl,
      QR_FOLDER
    );
    await generateTcPdf(
      studentToDict(student),
      { tc_number: tc.tc_number, issue_date: tc.issue_date },
      getCollegePdfDict(settings),
      qrPath,
      pdfPath
    );
    const updatedHash = computeVerificationHash(tc.tc_number, student.register_no, tc.issue_date, student.name);
    await updateTcArtifact(tc.id, { verification_hash: updatedHash, qr_code_filename: qrFilename, pdf_filename: storedName });
  }
  return { pdfPath, downloadName: pdfFilename };
}

function normalizeOptionalDateInput(rawVal, label) {
  const clean = String(rawVal ?? '').trim();
  if (!clean) return { ok: true, value: '' };
  const parsed = parseDate(clean);
  if (!parsed) {
    return { ok: false, error: `Invalid ${label} '${clean}'. Use DD/MM/YYYY or YYYY-MM-DD.` };
  }
  return { ok: true, value: formatDateFigures(parsed) };
}

function getBaseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

function computeVerificationHash(tcNumber, registerNo, issueDate, studentName) {
  return crypto
    .createHash('sha256')
    .update(`${tcNumber}:${registerNo}:${issueDate}:${studentName}`)
    .digest('hex');
}

function buildPdfFilename(tcNumber, registerNo) {
  return `TC_${safeFilenameToken(tcNumber, 'tc')}_${safeFilenameToken(registerNo, 'student')}.pdf`;
}

// Common locals + CSRF token provisioning for every request
app.use(async (req, res, next) => {
  try {
    const settings = await getCollegeSettings();
    const csrfToken = req.session ? ensureCsrfToken(req.session) : '';
    res.locals.settings = {
      ...settings,
      gdrive_access_token: undefined,
    };
    res.locals.hasGdriveToken = Boolean(settings.gdrive_access_token);
    res.locals.tokenEncryptionConfigured = isTokenEncryptionConfigured();
    res.locals.storageMode = getStorageMode();
    res.locals.csrfToken = csrfToken;
    res.locals.session = req.session || {};
    res.locals.messages = getFlashes(req);
    res.locals.currentPath = req.path;
    res.locals.formatTimestamp = formatTimestamp;
    res.locals.logoUrl = getLogoUrl(settings);
    next();
  } catch (err) {
    next(err);
  }
});

function loginRequired(req, res, next) {
  if (!req.session?.admin_id) {
    flash(req, 'warning', 'Please log in to access the system.');
    return res.redirect('/login');
  }
  return next();
}

function apiLoginRequired(req, res, next) {
  if (!req.session?.admin_id) {
    return res.status(401).json({ valid: false, error: 'Authentication required' });
  }
  return next();
}

// CSRF enforcement middleware (Origin check + timing-safe session token check)
function csrfVerifyOrigin(req, res, next) {
  if (!isSameOriginRequest(req)) {
    const sanitize = (v) => String(v || '').replace(/[\r\n]/g, ' ').slice(0, 160);
    console.warn('[SECURITY] Origin check rejected', {
      origin: sanitize(req.headers.origin),
      referer: sanitize(req.headers.referer ? (() => { try { return new URL(req.headers.referer).origin; } catch { return 'invalid'; } })() : ''),
      host: sanitize(req.headers.host),
      forwardedHost: sanitize(req.headers['x-forwarded-host']),
      path: sanitize(req.path),
    });
    if (req.path.startsWith('/api/')) {
      return res.status(403).json({ valid: false, error: 'Cross-origin request blocked.' });
    }
    return res.status(403).send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>403 Forbidden | Smart TC Generator</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet"></head>
<body class="bg-light d-flex align-items-center justify-content-center min-vh-100">
  <div class="text-center p-5 bg-white rounded-4 shadow-sm" style="max-width: 460px;">
    <h1 class="display-5 fw-bold text-danger">403</h1>
    <p class="text-muted mb-4">Security check failed (invalid origin). Please return and try again.</p>
    <a href="/login" class="btn btn-primary">Return to Login</a>
  </div>
</body></html>`);
  }
  return next();
}

function csrfCheckToken(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();

  const expected = req.session?.csrfToken;
  const provided = String(
    req.body?._csrf || req.headers['x-csrf-token'] || req.query?._csrf || ''
  );

  if (!expected || !isValidCsrfToken(expected, provided)) {
    // Clean up any multer file(s) uploaded before CSRF rejection
    if (req.file?.path) cleanupTempFile(req.file.path);
    if (req.files && typeof req.files === 'object') {
      for (const fileList of Object.values(req.files)) {
        for (const f of fileList || []) cleanupTempFile(f.path);
      }
    }
    if (req.path.startsWith('/api/')) {
      return res.status(403).json({ valid: false, error: 'Invalid or missing CSRF token.' });
    }
    return res.status(403).set('Cache-Control', 'no-store').send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>403 Forbidden | Smart TC Generator</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet"></head>
<body class="bg-light d-flex align-items-center justify-content-center min-vh-100">
  <div class="text-center p-5 bg-white rounded-4 shadow-sm" style="max-width: 460px;">
    <h1 class="display-5 fw-bold text-danger">403</h1>
    <p class="text-muted mb-4">Invalid or expired security token. Please reload the login page (ensure cookies are enabled) and try again.</p>
    <a href="/login" class="btn btn-primary">Return to Login</a>
  </div>
</body></html>`);
  }
  return next();
}

// Global CSRF check for non-multipart state-changing requests
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.startsWith('multipart/form-data')) {
    return csrfVerifyOrigin(req, res, next);
  }
  return csrfVerifyOrigin(req, res, () => csrfCheckToken(req, res, next));
});

// Rate limiter for auth endpoints (returns genuine HTTP 429 status without redirect override)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    if (String(req.headers.accept || '').includes('application/json') || req.path.startsWith('/api/')) {
      return res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes and try again.' });
    }
    return res.status(429).send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>429 Too Many Requests | Smart TC Generator</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet"></head>
<body class="bg-light d-flex align-items-center justify-content-center min-vh-100">
  <div class="text-center p-5 bg-white rounded-4 shadow-sm" style="max-width: 460px;">
    <h1 class="display-5 fw-bold text-warning">429</h1>
    <p class="text-muted mb-4">Too many login attempts. Please wait 15 minutes and try again.</p>
    <a href="/login" class="btn btn-primary">Return to Login</a>
  </div>
</body></html>`);
  },
});

// Multer storage for Excel and logo uploads
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_FOLDER),
  filename: (_req, file, cb) => {
    const unique = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
    const prefix = file.fieldname === 'logo_file' ? 'logo' : 'upload';
    cb(null, `${prefix}_${unique}${ext || '.bin'}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 16 * 1024 * 1024 },
});

function cleanupTempFile(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup failures
  }
}

// ==========================================
// HEALTH ENDPOINT
// ==========================================
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    storage: getStorageMode(),
  });
});

// ==========================================
// AUTH ROUTES
// ==========================================
app.get('/', (req, res) => {
  if (req.session?.admin_id) return res.redirect('/dashboard');
  return res.redirect('/login');
});

app.get(['/signin', '/admin', '/setup-admin', '/logout'], (req, res) => {
  if (req.session?.admin_id) return res.redirect('/dashboard');
  return res.redirect('/login');
});

app.get('/login', async (req, res, next) => {
  try {
    // Prevent Chrome, Edge, and Safari bfcache/HTTP cache from serving a stale CSRF token
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      Expires: '0',
      Vary: 'Cookie',
    });
    if (req.session?.admin_id) return res.redirect('/dashboard');
    const needsSetup = !(await hasAnyAdmin());
    if (req.session) {
      ensureCsrfToken(req.session);
      applySessionCookiePolicy(req);
      return req.session.save((saveErr) => {
        if (saveErr) return next(saveErr);
        return res.render('login', { needsSetup });
      });
    }
    return res.render('login', { needsSetup });
  } catch (err) {
    return next(err);
  }
});

app.post('/setup-admin', authLimiter, async (req, res, next) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const fullName = String(req.body.full_name || 'System Administrator').trim();
    const email = String(req.body.email || '').trim();

    const result = await setupFirstAdmin(username, password, fullName, email);
    if (!result.ok) {
      flash(req, 'danger', result.error);
      return req.session.save(() => res.redirect('/login'));
    }

    const admin = result.admin;
    return req.session.regenerate((regenErr) => {
      if (regenErr) return next(regenErr);
      (async () => {
        try {
          applySessionCookiePolicy(req);
          ensureCsrfToken(req.session);
          req.session.admin_id = admin.id;
          req.session.user = admin.username;
          req.session.admin_name = admin.full_name;
          await logActivity(admin.username, 'Admin Setup', `Initial administrator '${admin.username}' configured.`);
          flash(req, 'success', `Admin account created. Welcome, ${admin.full_name}!`);
          return req.session.save((saveErr) => {
            if (saveErr) return next(saveErr);
            return res.redirect('/dashboard');
          });
        } catch (err) {
          return next(err);
        }
      })();
    });
  } catch (err) {
    return next(err);
  }
});

app.post('/login', authLimiter, async (req, res, next) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    const admin = await verifyAdminCredentials(username, password);
    if (admin) {
      return req.session.regenerate((regenErr) => {
        if (regenErr) return next(regenErr);
        (async () => {
          try {
            applySessionCookiePolicy(req);
            ensureCsrfToken(req.session);
            req.session.admin_id = admin.id;
            req.session.user = admin.username;
            req.session.admin_name = admin.full_name;
            await logActivity(admin.username, 'Admin Login', `User '${admin.username}' logged in successfully.`);
            flash(req, 'success', `Welcome back, ${admin.full_name}!`);
            return req.session.save((saveErr) => {
              if (saveErr) return next(saveErr);
              return res.redirect('/dashboard');
            });
          } catch (err) {
            return next(err);
          }
        })();
      });
    }

    flash(req, 'danger', 'Invalid Username or Password. Please try again.');
    return req.session.save(() => res.redirect('/login'));
  } catch (err) {
    return next(err);
  }
});

app.post('/logout', async (req, res) => {
  const user = req.session?.user || 'Admin';
  try {
    await logActivity(user, 'Admin Logout', `User '${user}' logged out.`);
  } catch {
    // ignore log error during logout
  }
  const cookieOpts = getSessionCookieOptions(req);
  req.session.destroy(() => {
    res.clearCookie('connect.sid', cookieOpts);
    res.redirect('/login');
  });
});

// ==========================================
// DASHBOARD ROUTE
// ==========================================
app.get('/dashboard', loginRequired, async (_req, res, next) => {
  try {
    const todayStr = todayDDMMYYYY();
    const [stats, activities, recentTcs] = await Promise.all([
      getDashboardStats(todayStr),
      getRecentActivities(8),
      getRecentTcs(5),
    ]);

    return res.render('dashboard', {
      total_students: stats.totalStudents,
      total_tcs: stats.totalTcs,
      today_tcs: stats.todayTcs,
      dept_labels: stats.deptLabels,
      dept_counts: stats.deptCounts,
      activities,
      recent_tcs: recentTcs,
    });
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// IMPORT EXCEL ROUTES
// ==========================================
app.get('/import', loginRequired, (_req, res) => {
  return res.render('import', { preview: false, valid_records: [], invalid_records: [], stats: null });
});

app.post('/import', loginRequired, upload.single('excel_file'), csrfCheckToken, async (req, res, next) => {
  const uploadedPath = req.file?.path;
  try {
    if (!req.file) {
      flash(req, 'danger', 'No file uploaded. Please select an Excel (.xlsx) file.');
      return res.redirect('/import');
    }

    const lowerName = req.file.originalname.toLowerCase();
    if (!lowerName.endsWith('.xlsx')) {
      flash(req, 'danger', 'Invalid file type! Please upload a Microsoft Excel .xlsx file.');
      return res.redirect('/import');
    }

    if (!isValidXlsxMagicBytes(uploadedPath)) {
      flash(req, 'danger', 'The uploaded file is not a valid .xlsx workbook (corrupt or mismatched format).');
      return res.redirect('/import');
    }

    const existingRegs = await getAllStudentRegisterNos();
    const { validRecords, invalidRecords, stats } = await parseAndValidateExcel(uploadedPath, existingRegs);

    if (stats && stats.error) {
      flash(req, 'danger', stats.error);
      return res.redirect('/import');
    }

    req.session.valid_records = validRecords;

    return res.render('import', {
      preview: true,
      valid_records: validRecords,
      invalid_records: invalidRecords,
      stats,
    });
  } catch (err) {
    return next(err);
  } finally {
    cleanupTempFile(uploadedPath);
  }
});

app.post('/confirm-import', loginRequired, async (req, res, next) => {
  try {
    const validRecords = req.session.valid_records || [];
    if (!validRecords.length) {
      flash(req, 'warning', 'No valid records found to import.');
      return res.redirect('/import');
    }

    const importedCount = await createStudentsBatchTransactional(validRecords);

    await logActivity(req.session.user, 'Import Students', `Successfully imported ${importedCount} student records from Excel.`);
    delete req.session.valid_records;

    flash(req, 'success', `Successfully imported ${importedCount} student records into the database!`);
    return res.redirect('/students');
  } catch (err) {
    return next(err);
  }
});

let sampleTemplateReady = false;
app.get('/download-sample-excel', loginRequired, async (_req, res, next) => {
  try {
    const samplePath = resolveInsideDir(UPLOAD_FOLDER, 'sample_students.xlsx');
    if (!sampleTemplateReady || !fs.existsSync(samplePath)) {
      await createSampleExcelTemplate(samplePath);
      sampleTemplateReady = true;
    }
    return res.download(samplePath, 'Student_Import_Template.xlsx');
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// STUDENT MANAGEMENT ROUTES
// ==========================================
app.get('/students', loginRequired, async (req, res, next) => {
  try {
    const searchQ = String(req.query.q || '').trim();
    const deptFilter = String(req.query.department || '').trim();
    const batchFilter = String(req.query.batch || '').trim();

    const [enriched, filters] = await Promise.all([
      listStudents({ q: searchQ, department: deptFilter, batch: batchFilter }),
      getStudentFilterOptions(),
    ]);

    return res.render('students', {
      students: enriched,
      search_q: searchQ,
      selected_dept: deptFilter,
      selected_batch: batchFilter,
      departments: filters.departments,
      batches: filters.batches,
    });
  } catch (err) {
    return next(err);
  }
});

app.post('/students/add', loginRequired, async (req, res, next) => {
  try {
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

    const parsedDob = parseDate(dobRaw);
    if (!parsedDob) {
      flash(req, 'danger', `Invalid Date of Birth '${dobRaw}'. Use DD/MM/YYYY or YYYY-MM-DD.`);
      return res.redirect('/students');
    }

    if (await getStudentByRegisterNo(regNo)) {
      flash(req, 'danger', `Student with Register Number '${regNo}' already exists!`);
      return res.redirect('/students');
    }

    const admDateCheck = normalizeOptionalDateInput(req.body.admission_date, 'Admission Date');
    if (!admDateCheck.ok) {
      flash(req, 'danger', admDateCheck.error);
      return res.redirect('/students');
    }
    const appDateCheck = normalizeOptionalDateInput(req.body.tc_application_date, 'TC Application Date');
    if (!appDateCheck.ok) {
      flash(req, 'danger', appDateCheck.error);
      return res.redirect('/students');
    }

    const newStudentData = {
      register_no: regNo,
      admission_no: admNo,
      name,
      father_mother_name: String(req.body.father_mother_name || '').trim(),
      gender: req.body.gender || 'Male',
      dob: formatDateFigures(parsedDob),
      dob_words: convertDateToWords(parsedDob),
      nationality: req.body.nationality || 'Indian',
      religion_community: req.body.religion_community || 'Indian / OBC',
      identification_marks: String(req.body.identification_marks || '').trim(),
      admission_date: admDateCheck.value,
      admission_class: String(req.body.admission_class || `${dept} - Year 1`).trim(),
      department: dept,
      batch,
      medium_of_instruction: req.body.medium_of_instruction || 'English',
      qualified_for_promotion: req.body.qualified_for_promotion || 'Yes, Qualified for Promotion',
      fees_paid: req.body.fees_paid || 'Yes, All Dues Cleared',
      fee_concession: req.body.fee_concession || 'No',
      tc_application_date: appDateCheck.value,
      conduct: req.body.conduct || 'Good',
      reason_for_leaving: req.body.reason_for_leaving || 'Course Completed',
      umis_no: String(req.body.umis_no || '').trim(),
    };

    const lengthErrors = validateStudentFields(newStudentData);
    if (lengthErrors.length > 0) {
      flash(req, 'danger', lengthErrors.join(' '));
      return res.redirect('/students');
    }

    await createStudent(newStudentData);

    await logActivity(req.session.user, 'Add Student', `Added new student '${name}' (Reg: ${regNo}).`);
    flash(req, 'success', `Student '${name}' added successfully!`);
    return res.redirect('/students');
  } catch (err) {
    if (err.cause?.code === '23505') {
      flash(req, 'danger', 'A student with that Register Number already exists.');
      return res.redirect('/students');
    }
    return next(err);
  }
});

app.post('/students/edit/:id', loginRequired, async (req, res, next) => {
  try {
    const student = await getStudentById(req.params.id);
    if (!student) {
      flash(req, 'danger', 'Student not found.');
      return res.redirect('/students');
    }

    const dobRaw = String(req.body.dob || '').trim();
    let nextDob = student.dob;
    let nextDobWords = student.dob_words;
    if (dobRaw) {
      const parsedDob = parseDate(dobRaw);
      if (!parsedDob) {
        flash(req, 'danger', `Invalid Date of Birth '${dobRaw}'. Use DD/MM/YYYY or YYYY-MM-DD.`);
        return res.redirect('/students');
      }
      nextDob = formatDateFigures(parsedDob);
      nextDobWords = convertDateToWords(parsedDob);
    }

    const admDateCheck = req.body.admission_date !== undefined
      ? normalizeOptionalDateInput(req.body.admission_date, 'Admission Date')
      : { ok: true, value: student.admission_date };
    if (!admDateCheck.ok) {
      flash(req, 'danger', admDateCheck.error);
      return res.redirect('/students');
    }
    const appDateCheck = req.body.tc_application_date !== undefined
      ? normalizeOptionalDateInput(req.body.tc_application_date, 'TC Application Date')
      : { ok: true, value: student.tc_application_date };
    if (!appDateCheck.ok) {
      flash(req, 'danger', appDateCheck.error);
      return res.redirect('/students');
    }

    const editFields = {
      name: String(req.body.name ?? student.name).trim(),
      father_mother_name: String(req.body.father_mother_name ?? student.father_mother_name).trim(),
      gender: req.body.gender || student.gender,
      dob: nextDob,
      dob_words: nextDobWords,
      nationality: req.body.nationality ?? student.nationality,
      religion_community: req.body.religion_community ?? student.religion_community,
      identification_marks: req.body.identification_marks ?? student.identification_marks,
      admission_date: admDateCheck.value,
      admission_class: req.body.admission_class ?? student.admission_class,
      department: req.body.department ?? student.department,
      batch: req.body.batch ?? student.batch,
      medium_of_instruction: req.body.medium_of_instruction ?? student.medium_of_instruction,
      qualified_for_promotion: req.body.qualified_for_promotion ?? student.qualified_for_promotion,
      fees_paid: req.body.fees_paid ?? student.fees_paid,
      fee_concession: req.body.fee_concession ?? student.fee_concession,
      tc_application_date: appDateCheck.value,
      conduct: req.body.conduct ?? student.conduct,
      reason_for_leaving: req.body.reason_for_leaving ?? student.reason_for_leaving,
      umis_no: String(req.body.umis_no ?? student.umis_no ?? '').trim(),
    };

    const lengthErrors = validateStudentFields(editFields);
    if (lengthErrors.length > 0) {
      flash(req, 'danger', lengthErrors.join(' '));
      return res.redirect('/students');
    }

    const updated = await updateStudent(student.id, editFields);

    await logActivity(req.session.user, 'Edit Student', `Updated student record for '${updated.name}' (Reg: ${updated.register_no}).`);
    flash(req, 'success', `Student details for '${updated.name}' updated successfully!`);
    return res.redirect('/students');
  } catch (err) {
    return next(err);
  }
});

app.post('/students/delete/:id', loginRequired, async (req, res, next) => {
  try {
    const result = await deleteStudentById(req.params.id);
    if (!result) {
      flash(req, 'danger', 'Student not found.');
      return res.redirect('/students');
    }
    for (const tc of result.deletedTcs || []) {
      safeUnlinkInside(PDF_FOLDER, tc.pdf_filename);
      safeUnlinkInside(QR_FOLDER, tc.qr_code_filename);
    }
    await logActivity(req.session.user, 'Delete Student', `Deleted student '${result.student.name}' (Reg: ${result.student.register_no}).`);
    flash(req, 'info', `Student '${result.student.name}' deleted successfully.`);
    return res.redirect('/students');
  } catch (err) {
    return next(err);
  }
});

app.post('/students/bulk-delete', loginRequired, async (req, res, next) => {
  try {
    const ids = toArray(req.body.student_ids);
    if (!ids.length) {
      flash(req, 'warning', 'Please select at least one student to delete.');
      return res.redirect('/students');
    }

    let deletedCount = 0;
    for (const sid of ids) {
      const result = await deleteStudentById(sid);
      if (result) {
        deletedCount += 1;
        for (const tc of result.deletedTcs || []) {
          safeUnlinkInside(PDF_FOLDER, tc.pdf_filename);
          safeUnlinkInside(QR_FOLDER, tc.qr_code_filename);
        }
      }
    }

    await logActivity(req.session.user, 'Bulk Delete Students', `Successfully deleted ${deletedCount} student record(s).`);
    flash(req, 'success', `Successfully deleted ${deletedCount} student record(s) from directory.`);
    return res.redirect('/students');
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// TC GENERATION & PREVIEW ROUTES
// ==========================================
app.get('/generate-tc', loginRequired, async (req, res, next) => {
  try {
    const studentId = req.query.student_id;
    const [student, allStudents, suggestedTcNo] = await Promise.all([
      studentId ? getStudentById(studentId) : Promise.resolve(null),
      listStudents(),
      getNextTcNumber(),
    ]);
    allStudents.sort((a, b) => a.name.localeCompare(b.name));

    return res.render('generate_tc', {
      student,
      students: allStudents,
      suggested_tc_no: suggestedTcNo,
      today_str: todayDDMMYYYY(),
    });
  } catch (err) {
    return next(err);
  }
});

app.post('/generate-tc', loginRequired, async (req, res, next) => {
  try {
    const student = await getStudentById(req.body.student_id);
    if (!student) {
      flash(req, 'danger', 'Selected student not found.');
      return res.redirect('/generate-tc');
    }

    const dobRaw = String(req.body.dob || '').trim();
    let nextDob = student.dob;
    let nextDobWords = student.dob_words;
    if (dobRaw) {
      const parsedDob = parseDate(dobRaw);
      if (!parsedDob) {
        flash(req, 'danger', `Invalid Date of Birth '${dobRaw}'. Use DD/MM/YYYY or YYYY-MM-DD.`);
        return res.redirect(`/generate-tc?student_id=${student.id}`);
      }
      nextDob = formatDateFigures(parsedDob);
      nextDobWords = convertDateToWords(parsedDob);
    }

    const admDateCheck = req.body.admission_date !== undefined
      ? normalizeOptionalDateInput(req.body.admission_date, 'Admission Date')
      : { ok: true, value: student.admission_date };
    if (!admDateCheck.ok) {
      flash(req, 'danger', admDateCheck.error);
      return res.redirect(`/generate-tc?student_id=${student.id}`);
    }
    const appDateCheck = req.body.tc_application_date !== undefined
      ? normalizeOptionalDateInput(req.body.tc_application_date, 'TC Application Date')
      : { ok: true, value: student.tc_application_date };
    if (!appDateCheck.ok) {
      flash(req, 'danger', appDateCheck.error);
      return res.redirect(`/generate-tc?student_id=${student.id}`);
    }

    const tcFields = {
      name: String(req.body.name ?? student.name).trim(),
      father_mother_name: String(req.body.father_mother_name ?? student.father_mother_name).trim(),
      gender: req.body.gender || student.gender,
      dob: nextDob,
      dob_words: nextDobWords,
      nationality: req.body.nationality ?? student.nationality,
      religion_community: req.body.religion_community ?? student.religion_community,
      identification_marks: req.body.identification_marks ?? student.identification_marks,
      admission_date: admDateCheck.value,
      admission_class: req.body.admission_class ?? student.admission_class,
      medium_of_instruction: req.body.medium_of_instruction ?? student.medium_of_instruction,
      qualified_for_promotion: req.body.qualified_for_promotion ?? student.qualified_for_promotion,
      fees_paid: req.body.fees_paid ?? student.fees_paid,
      fee_concession: req.body.fee_concession ?? student.fee_concession,
      tc_application_date: appDateCheck.value,
      conduct: req.body.conduct ?? student.conduct,
      reason_for_leaving: req.body.reason_for_leaving ?? student.reason_for_leaving,
      umis_no: String(req.body.umis_no ?? student.umis_no ?? '').trim(),
    };

    const lengthErrors = validateStudentFields(tcFields);
    if (lengthErrors.length > 0) {
      flash(req, 'danger', lengthErrors.join(' '));
      return res.redirect(`/generate-tc?student_id=${student.id}`);
    }

    const todayStr = todayDDMMYYYY();
    const requestedTcNo = String(req.body.tc_number || '').trim();
    const issueDate = String(req.body.issue_date || todayStr).trim();
    if (requestedTcNo.length > 50 || issueDate.length > 20) {
      flash(req, 'danger', 'TC Number (max 50 chars) or Issue Date (max 20 chars) is too long.');
      return res.redirect(`/generate-tc?student_id=${student.id}`);
    }

    let tcNumber;
    if (!requestedTcNo || (await getTcByNumber(requestedTcNo))) {
      if (requestedTcNo) {
        flash(req, 'warning', `TC Number '${requestedTcNo}' has already been issued! System assigned the next unique number.`);
      }
      tcNumber = await reserveNextTcNumber();
    } else {
      // If user accepted the suggested counter value, advance counter atomically to avoid collisions
      const suggested = await getNextTcNumber();
      tcNumber = requestedTcNo === suggested ? await reserveNextTcNumber() : requestedTcNo;
    }

    const updatedStudent = await updateStudent(student.id, tcFields);

    const settings = await getCollegeSettings();
    const baseUrl = getBaseUrl(req);
    const { filename: qrFilename, filePath: qrPath } = await generateTcQrCode(
      tcNumber,
      updatedStudent.name,
      updatedStudent.register_no,
      baseUrl,
      QR_FOLDER
    );

    const pdfFilename = buildPdfFilename(tcNumber, updatedStudent.register_no);
    const pdfPath = resolveInsideDir(PDF_FOLDER, pdfFilename);

    await generateTcPdf(
      studentToDict(updatedStudent),
      { tc_number: tcNumber, issue_date: issueDate },
      getCollegePdfDict(settings),
      qrPath,
      pdfPath
    );

    const vHash = computeVerificationHash(tcNumber, updatedStudent.register_no, issueDate, updatedStudent.name);
    const tcRec = await createTc({
      tc_number: tcNumber,
      student_id: updatedStudent.id,
      issue_date: issueDate,
      qr_code_filename: qrFilename,
      pdf_filename: pdfFilename,
      generated_by: req.session.user || 'Admin',
      verification_hash: vHash,
    });

    await logActivity(req.session.user, 'Generate TC', `Generated TC '${tcNumber}' for student '${updatedStudent.name}' (Reg: ${updatedStudent.register_no}).`);
    flash(req, 'success', `Transfer Certificate '${tcNumber}' generated successfully!`);
    return res.redirect(`/tc/preview-page/${tcRec.id}`);
  } catch (err) {
    if (err.cause?.code === '23505') {
      flash(req, 'danger', 'That TC Number was just issued by another request. Please try again.');
      return res.redirect('/generate-tc');
    }
    console.error('Error generating TC:', err.message);
    flash(req, 'danger', 'Failed to generate Transfer Certificate. Please check student details and try again.');
    return res.redirect('/generate-tc');
  }
});

app.get('/tc/preview-page/:tc_id', loginRequired, async (req, res, next) => {
  try {
    const tc = await getTcById(req.params.tc_id);
    if (!tc) {
      flash(req, 'danger', 'Transfer Certificate not found.');
      return res.redirect('/history');
    }
    const student = await getStudentById(tc.student_id);
    if (!student) {
      flash(req, 'danger', 'Associated student record not found.');
      return res.redirect('/history');
    }
    return res.render('tc_preview', { tc, student });
  } catch (err) {
    return next(err);
  }
});

app.get('/tc/qr/:tc_id', loginRequired, async (req, res, next) => {
  try {
    const tc = await getTcById(req.params.tc_id);
    if (!tc) return res.status(404).send('Not found');
    const student = await getStudentById(tc.student_id);
    if (!student) return res.status(404).send('Not found');

    const safeQrName = tc.qr_code_filename || `qr_${safeFilenameToken(tc.tc_number, 'tc')}.png`;
    let qrPath = resolveInsideDir(QR_FOLDER, safeQrName);
    if (!fs.existsSync(qrPath)) {
      const generated = await generateTcQrCode(tc.tc_number, student.name, student.register_no, getBaseUrl(req), QR_FOLDER);
      qrPath = generated.filePath;
    }
    return res.sendFile(qrPath);
  } catch (err) {
    return next(err);
  }
});

app.get('/tc/download/:tc_id', loginRequired, async (req, res, next) => {
  try {
    const tc = await getTcById(req.params.tc_id);
    if (!tc) {
      return res.status(404).send('Transfer Certificate not found');
    }
    const student = await getStudentById(tc.student_id);
    if (!student) {
      return res.status(404).send('Student not found');
    }

    const settings = await getCollegeSettings();
    const { pdfPath, downloadName } = await ensureFreshTcPdf(tc, student, settings, getBaseUrl(req));
    return res.download(pdfPath, downloadName);
  } catch (err) {
    return next(err);
  }
});

app.post('/bulk-generate-tc', loginRequired, async (req, res, next) => {
  try {
    const ids = toArray(req.body.student_ids);
    if (!ids.length) {
      flash(req, 'warning', 'Please select at least one student for bulk TC generation.');
      return res.redirect('/students');
    }

    const settings = await getCollegeSettings();
    const todayStr = todayDDMMYYYY();
    const baseUrl = getBaseUrl(req);
    const generatedFiles = [];

    for (const sid of ids) {
      const student = await getStudentById(sid);
      if (!student) continue;

      const existing = await getLatestTcByStudentId(student.id);
      if (existing) {
        const { pdfPath: existingPath, downloadName } = await ensureFreshTcPdf(existing, student, settings, baseUrl);
        generatedFiles.push({ fname: downloadName, fpath: existingPath });
        continue;
      }

      const tcNumber = await reserveNextTcNumber();
      const { filename: qrFilename, filePath: qrPath } = await generateTcQrCode(
        tcNumber,
        student.name,
        student.register_no,
        baseUrl,
        QR_FOLDER
      );

      const pdfFilename = buildPdfFilename(tcNumber, student.register_no);
      const pdfPath = resolveInsideDir(PDF_FOLDER, pdfFilename);
      await generateTcPdf(
        studentToDict(student),
        { tc_number: tcNumber, issue_date: todayStr },
        getCollegePdfDict(settings),
        qrPath,
        pdfPath
      );

      const vHash = computeVerificationHash(tcNumber, student.register_no, todayStr, student.name);
      await createTc({
        tc_number: tcNumber,
        student_id: student.id,
        issue_date: todayStr,
        qr_code_filename: qrFilename,
        pdf_filename: pdfFilename,
        generated_by: req.session.user || 'Admin',
        verification_hash: vHash,
      });
      generatedFiles.push({ fname: pdfFilename, fpath: pdfPath });
    }

    if (!generatedFiles.length) {
      flash(req, 'warning', 'No matching students were found for bulk TC generation.');
      return res.redirect('/students');
    }

    await logActivity(req.session.user, 'Bulk Generate TC', `Bulk generated ${generatedFiles.length} Transfer Certificates.`);

    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    const zipFilename = `Transfer_Certificates_${stamp}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on('error', (err) => {
      console.error('ZIP error:', err.message);
      if (!res.headersSent) res.status(500).send('Error generating ZIP');
    });
    archive.pipe(res);

    for (const { fname, fpath } of generatedFiles) {
      if (fs.existsSync(fpath)) {
        archive.file(fpath, { name: fname });
      }
    }
    await archive.finalize();
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// TC HISTORY ROUTES
// ==========================================
app.get('/history', loginRequired, async (req, res, next) => {
  try {
    const searchQ = String(req.query.q || '').trim();
    const list = await listTcs({ q: searchQ });
    return res.render('tc_history', { history: list, search_q: searchQ });
  } catch (err) {
    return next(err);
  }
});

app.post('/tc/delete/:id', loginRequired, async (req, res, next) => {
  try {
    const tc = await deleteTcById(req.params.id);
    if (!tc) {
      flash(req, 'danger', 'Certificate record not found.');
      return res.redirect('/history');
    }
    const student = await getStudentById(tc.student_id);
    const sName = student ? student.name : 'Unknown';

    safeUnlinkInside(PDF_FOLDER, tc.pdf_filename);
    safeUnlinkInside(QR_FOLDER, tc.qr_code_filename);

    await logActivity(req.session.user, 'Delete TC Record', `Deleted TC record '${tc.tc_number}' for student '${sName}'.`);
    flash(req, 'info', `Certificate record '${tc.tc_number}' deleted successfully.`);
    return res.redirect('/history');
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// PUBLIC QR VERIFICATION ROUTE
// ==========================================
app.get(/^\/verify\/(.+)$/, async (req, res, next) => {
  try {
    let tcNumber;
    try {
      tcNumber = decodeURIComponent(req.params[0] || '');
    } catch {
      return res.status(400).render('verification', {
        verified: false,
        error: 'Malformed certificate number in verification URL.',
        tc: null,
        student: null,
      });
    }

    const tc = await getTcByNumber(tcNumber);
    if (!tc) {
      return res.status(404).render('verification', {
        verified: false,
        error: 'Invalid Certificate Number. No record found.',
        tc: null,
        student: null,
      });
    }

    if (tc.status && tc.status !== 'Active') {
      return res.status(403).render('verification', {
        verified: false,
        error: `This certificate is marked as '${tc.status}' and is not currently valid.`,
        tc: null,
        student: null,
      });
    }

    const student = await getStudentById(tc.student_id);
    if (!student) {
      return res.status(404).render('verification', {
        verified: false,
        error: 'Student record associated with this certificate was not found.',
        tc: null,
        student: null,
      });
    }

    const expectedHash = computeVerificationHash(tc.tc_number, student.register_no, tc.issue_date, student.name);
    if (tc.verification_hash && tc.verification_hash !== expectedHash) {
      return res.status(409).render('verification', {
        verified: false,
        error: 'Certificate details were modified after issuance. Please contact the college office to regenerate this certificate.',
        tc: null,
        student: null,
      });
    }

    return res.render('verification', {
      verified: true,
      error: null,
      tc,
      student,
    });
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// SETTINGS & GOOGLE DRIVE ROUTES
// ==========================================
app.get('/settings', loginRequired, (_req, res) => {
  return res.render('settings');
});

const settingsUploadFields = upload.fields([
  { name: 'logo_file', maxCount: 1 },
  { name: 'seal_file', maxCount: 1 },
  { name: 'signature_file', maxCount: 1 },
]);

function cleanupUploadedSettingsFiles(filesObj) {
  if (!filesObj || typeof filesObj !== 'object') return;
  for (const list of Object.values(filesObj)) {
    for (const f of list || []) cleanupTempFile(f.path);
  }
}

app.post('/settings', loginRequired, settingsUploadFields, csrfCheckToken, async (req, res, next) => {
  const stagedFiles = [];
  try {
    const previous = await getCollegeSettings();
    const updates = {
      college_name: String(req.body.college_name ?? '').trim() || undefined,
      college_code: req.body.college_code !== undefined ? String(req.body.college_code).trim() : undefined,
      affiliation: req.body.affiliation !== undefined ? String(req.body.affiliation).trim() : undefined,
      address: req.body.address !== undefined ? String(req.body.address).trim() : undefined,
      phone: req.body.phone !== undefined ? String(req.body.phone).trim() : undefined,
      email: req.body.email !== undefined ? String(req.body.email).trim() : undefined,
      website: req.body.website !== undefined ? String(req.body.website).trim() : undefined,
      principal_name: req.body.principal_name !== undefined ? String(req.body.principal_name).trim() : undefined,
      tc_prefix: req.body.tc_prefix !== undefined ? String(req.body.tc_prefix).trim() : undefined,
      gdrive_folder_id: req.body.gdrive_folder_id !== undefined ? String(req.body.gdrive_folder_id).trim() : undefined,
      gdrive_enabled: Boolean(req.body.gdrive_enabled),
      gdrive_access_token: req.body.gdrive_access_token,
      clear_gdrive_token: Boolean(req.body.clear_gdrive_token),
    };

    const settingsErrors = validateSettingsFields(updates);
    if (settingsErrors.length > 0) {
      cleanupUploadedSettingsFiles(req.files);
      flash(req, 'danger', settingsErrors.join(' '));
      return res.redirect('/settings');
    }

    const oldFilesToRemove = [];
    const assetSpecs = [
      { field: 'logo_file', key: 'logo_filename', prefix: 'logo', label: 'logo' },
      { field: 'seal_file', key: 'seal_filename', prefix: 'seal', label: 'seal' },
      { field: 'signature_file', key: 'signature_filename', prefix: 'signature', label: 'signature' },
    ];

    for (const spec of assetSpecs) {
      const uploaded = req.files?.[spec.field]?.[0];
      if (!uploaded) continue;
      const detectedExt = detectAllowedImageType(uploaded.path);
      if (!detectedExt) {
        cleanupUploadedSettingsFiles(req.files);
        for (const sf of stagedFiles) cleanupTempFile(sf);
        flash(req, 'danger', `Invalid ${spec.label} file! Only valid PNG, JPG, or WEBP images are allowed.`);
        return res.redirect('/settings');
      }
      const safeName = `${spec.prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${detectedExt}`;
      const finalPath = resolveInsideDir(UPLOAD_FOLDER, safeName);
      fs.renameSync(uploaded.path, finalPath);
      stagedFiles.push(finalPath);
      updates[spec.key] = safeName;
      const prevName = previous[spec.key];
      if (prevName && prevName !== 'default_logo.png' && prevName !== 'AIT_logo.png' && prevName !== safeName) {
        oldFilesToRemove.push(prevName);
      }
    }

    await updateCollegeSettings(updates);
    for (const oldName of oldFilesToRemove) {
      safeUnlinkInside(UPLOAD_FOLDER, oldName);
    }

    await logActivity(req.session.user, 'Update Settings', 'Updated College Information and Google Drive settings.');
    flash(req, 'success', 'College & Google Drive settings saved successfully!');
    return res.redirect('/settings');
  } catch (err) {
    cleanupUploadedSettingsFiles(req.files);
    for (const sf of stagedFiles) cleanupTempFile(sf);
    if (String(err.message || '').includes('TOKEN_ENCRYPTION_KEY')) {
      flash(req, 'danger', err.message);
      return res.redirect('/settings');
    }
    return next(err);
  }
});

app.post('/gdrive/sync', loginRequired, async (req, res, next) => {
  try {
    const [settings, backupData] = await Promise.all([getCollegeSettings(), getAllTcsForBackup()]);
    const result = await uploadDataBackupOrFail(settings, backupData);

    if (result.success) {
      await logActivity(req.session.user, 'Google Drive Sync', `Exported database & synced files to Google Drive (Backup: ${result.backup_filename}).`);
      flash(req, 'success', `Data & certificates backup created! ${result.message}`);
    } else {
      flash(req, 'danger', `Google Drive sync failed: ${result.error}`);
    }
    return res.redirect('/settings');
  } catch (err) {
    return next(err);
  }
});

async function uploadDataBackupOrFail(settings, backupData) {
  return exportDataAndBackupToGdrive(
    backupData.students,
    backupData.transferCertificates,
    UPLOAD_FOLDER,
    settings.gdrive_folder_id,
    settings.gdrive_access_token
  );
}

app.post('/gdrive/upload-tc/:tc_id', loginRequired, async (req, res, next) => {
  try {
    const tc = await getTcById(req.params.tc_id);
    if (!tc) {
      flash(req, 'danger', 'Certificate not found.');
      return res.redirect('/history');
    }

    const pdfPath = resolveInsideDir(PDF_FOLDER, tc.pdf_filename);
    if (!fs.existsSync(pdfPath)) {
      flash(req, 'danger', 'PDF file not found for this certificate.');
      return res.redirect(`/tc/preview-page/${tc.id}`);
    }

    const settings = await getCollegeSettings();
    const result = await uploadFileToGdrive(pdfPath, settings.gdrive_folder_id, settings.gdrive_access_token);
    if (result.success) {
      await logActivity(req.session.user, 'Google Drive Upload', `Uploaded TC #${tc.tc_number} to Google Drive.`);
      flash(req, 'success', `Certificate #${tc.tc_number} saved to Google Drive! ${result.message}`);
    } else {
      flash(req, 'danger', `Upload to Google Drive failed: ${result.error}`);
    }
    return res.redirect(`/tc/preview-page/${tc.id}`);
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// SMART VALIDATION API ROUTE
// ==========================================
app.post('/api/validate-student', apiLoginRequired, async (req, res, next) => {
  try {
    const studentId = req.body?.student_id;
    if (!studentId) {
      return res.status(400).json({ valid: false, errors: ['No student selected'] });
    }

    const student = await getStudentById(studentId);
    if (!student) {
      return res.status(404).json({ valid: false, errors: ['Student not found in database'] });
    }

    const errors = [];
    const warnings = [];

    if (!student.register_no) errors.push('Missing Register Number');
    if (!student.admission_no) errors.push('Missing Admission Number');
    if (!student.name) errors.push('Missing Student Name');
    if (!student.dob) {
      errors.push('Missing Date of Birth');
    } else if (!parseDate(student.dob)) {
      errors.push('Invalid Date of Birth format (expected DD/MM/YYYY)');
    }
    if (!student.department) errors.push('Missing Department');
    if (!student.batch) errors.push('Missing Batch');

    const existingTc = await getLatestTcByStudentId(student.id);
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
  } catch (err) {
    return next(err);
  }
});

// ==========================================
// 404 & GLOBAL ERROR HANDLERS
// ==========================================
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint not found' });
  }
  return res.status(404).send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>404 Not Found | Smart TC Generator</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet"></head>
<body class="bg-light d-flex align-items-center justify-content-center min-vh-100">
  <div class="text-center p-5 bg-white rounded-4 shadow-sm" style="max-width: 440px;">
    <h1 class="display-4 fw-bold text-primary">404</h1>
    <p class="text-muted mb-4">The page you requested could not be found.</p>
    <a href="/" class="btn btn-primary">Return Home</a>
  </div>
</body></html>`);
});

app.use((err, req, res, _next) => {
  const isBadInput =
    err instanceof URIError ||
    err.type === 'entity.parse.failed' ||
    err.code === 'LIMIT_FILE_SIZE' ||
    err.status === 400;

  const status = isBadInput ? 400 : 500;
  const userMessage =
    err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds the 16 MB limit.'
      : isBadInput
        ? 'Malformed request. Please check your input and try again.'
        : 'An unexpected server error occurred.';

  if (!isBadInput) {
    console.error('[SERVER ERROR]', err.message);
  }

  if (req.path.startsWith('/api/') || String(req.headers.accept || '').includes('application/json')) {
    return res.status(status).json({ error: userMessage });
  }

  return res.status(status).send(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Error ${status} | Smart TC Generator</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet"></head>
<body class="bg-light d-flex align-items-center justify-content-center min-vh-100">
  <div class="text-center p-5 bg-white rounded-4 shadow-sm" style="max-width: 460px;">
    <h1 class="display-5 fw-bold text-danger">Error ${status}</h1>
    <p class="text-muted mb-4">${userMessage}</p>
    <a href="/" class="btn btn-primary">Return Home</a>
  </div>
</body></html>`);
});

if (!process.env.VERCEL) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart TC Generator running on http://0.0.0.0:${PORT} (storage: ${getStorageMode()})`);
  });
}

export default app;
