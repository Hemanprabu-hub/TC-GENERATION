import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

import { parseDate, formatDateFigures, convertDateToWords } from '../lib/dateUtils.js';
import { parseAndValidateExcel, createSampleExcelTemplate } from '../lib/excelHandler.js';
import { generateTcPdf } from '../lib/pdfGenerator.js';
import { generateTcQrCode } from '../lib/qrGenerator.js';
import { uploadFileToGdrive, exportDataAndBackupToGdrive } from '../lib/gdriveHandler.js';
import {
  safeFilenameToken,
  resolveInsideDir,
  detectAllowedImageType,
  isValidXlsxMagicBytes,
  isValidCsrfToken,
  isSameOriginRequest,
  encryptSecret,
  decryptSecret,
  validateStudentFields,
  validateSettingsFields,
} from '../lib/security.js';
import {
  getCollegeSettings,
  getRawEncryptedDriveTokenForTest,
  getTcById,
  reserveNextTcNumber,
  updateTcArtifact,
} from '../lib/store.js';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-healthcheck-'));

after(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

// Simple cookie-jar helper for Express HTTP integration tests
class CookieJar {
  constructor() {
    this.cookies = new Map();
  }
  update(res) {
    const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const line of raw) {
      const pair = line.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  }
  header() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

function extractCsrf(html) {
  const m1 = html.match(/name="_csrf"\s+value="([^"]+)"/);
  if (m1) return m1[1];
  const m2 = html.match(/name="csrf-token"\s+content="([^"]+)"/);
  return m2 ? m2[1] : '';
}

describe('1. Date Utilities', () => {
  it('parses valid DD/MM/YYYY, YYYY-MM-DD, leap year, and Excel serial dates', () => {
    assert.equal(formatDateFigures(parseDate('15/08/2003')), '15/08/2003');
    assert.equal(formatDateFigures(parseDate('2003-08-15')), '15/08/2003');
    assert.equal(formatDateFigures(parseDate('29/02/2004')), '29/02/2004');
    assert.equal(formatDateFigures(parseDate(37848)), '15/08/2003');
    assert.equal(convertDateToWords('15/08/2003'), 'Fifteenth August Two Thousand Three');
  });

  it('rejects invalid dates cleanly', () => {
    assert.equal(parseDate('31/02/2003'), null);
    assert.equal(parseDate('29/02/2003'), null);
    assert.equal(parseDate('not-a-date'), null);
  });
});

describe('2. Security Helpers', () => {
  it('sanitizes dangerous filenames and blocks path traversal', () => {
    assert.equal(safeFilenameToken('../../etc/passwd'), 'etc_passwd');
    assert.equal(safeFilenameToken('TC/2026/0001'), 'TC_2026_0001');
    const resolved = resolveInsideDir(TMP_DIR, '../../secret.pdf');
    assert.equal(path.dirname(resolved), path.resolve(TMP_DIR));
  });

  it('validates image magic bytes and rejects HTML/SVG/JS disguised uploads', () => {
    const htmlFile = path.join(TMP_DIR, 'fake.png');
    fs.writeFileSync(htmlFile, '<html><script>alert(1)</script></html>');
    assert.equal(detectAllowedImageType(htmlFile), null);

    const svgFile = path.join(TMP_DIR, 'fake.svg');
    fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    assert.equal(detectAllowedImageType(svgFile), null);

    const pngPath = path.join(process.cwd(), 'static', 'images', 'default_logo.png');
    assert.equal(detectAllowedImageType(pngPath), '.png');
  });

  it('validates XLSX magic bytes and rejects corrupt text', () => {
    const fakeXlsx = path.join(TMP_DIR, 'corrupt.xlsx');
    fs.writeFileSync(fakeXlsx, 'not a zip file');
    assert.equal(isValidXlsxMagicBytes(fakeXlsx), false);
  });

  it('performs timing-safe CSRF comparison', () => {
    assert.equal(isValidCsrfToken('abcdef123456', 'abcdef123456'), true);
    assert.equal(isValidCsrfToken('abcdef123456', 'abcdef123457'), false);
    assert.equal(isValidCsrfToken('abcdef123456', ''), false);
  });

  it('enforces exact allowed origins (production Vercel origin, ALLOWED_ORIGINS, scheme check, Safari Origin: null, Referer fallback, local dev) and blocks foreign/wildcard origins', () => {
    const prevVercelUrl = process.env.VERCEL_URL;
    const prevAllowedOrigins = process.env.ALLOWED_ORIGINS;
    process.env.VERCEL_URL = 'tc-gen-preview-123.vercel.app';
    process.env.ALLOWED_ORIGINS = 'https://tc.customcollege.edu, https://*.evil.com';
    try {
      // Exact configured production Vercel origin & AI Studio dev/shared preview origins
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'https://tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app',
          host: 'internal-lambda-host',
          'x-forwarded-proto': 'https',
        },
      }), true);
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'https://ais-dev-45esjqzotzpecn2j4dvej3-143837192986.asia-southeast1.run.app',
          host: '127.0.0.1:3000',
        },
      }), true);
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'https://ais-pre-45esjqzotzpecn2j4dvej3-143837192986.asia-southeast1.run.app',
          host: '127.0.0.1:3000',
        },
      }), true);
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'https://evil-attacker.asia-southeast1.run.app',
          host: '127.0.0.1:3000',
        },
      }), false);

      // Scheme downgrade http:// against https:// production origin must be blocked
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'http://tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app',
          host: 'tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app',
          'x-forwarded-proto': 'https',
        },
      }), false);

      // Exact Vercel preview host matching X-Forwarded-Host list
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'https://tc-gen-preview-123.vercel.app',
          'x-forwarded-host': 'other-alias.vercel.app, tc-gen-preview-123.vercel.app',
          'x-forwarded-proto': 'https',
          host: 'internal-host:443',
        },
      }), true);

      // Exact ALLOWED_ORIGINS entry works while wildcard entry is ignored
      assert.equal(isSameOriginRequest({
        headers: { origin: 'https://tc.customcollege.edu', host: 'internal-host', 'x-forwarded-proto': 'https' },
      }), true);
      assert.equal(isSameOriginRequest({
        headers: { origin: 'https://sub.evil.com', host: 'internal-host', 'x-forwarded-proto': 'https' },
      }), false);

      // Local HTTP development continues to work
      assert.equal(isSameOriginRequest({
        headers: { origin: 'http://localhost:3000', host: 'localhost:3000' },
      }), true);

      // Default port normalization (:443)
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'https://tc-gen.example.edu',
          host: 'tc-gen.example.edu:443',
          'x-forwarded-proto': 'https',
        },
      }), true);

      // Safari Origin: null with same-origin Referer
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'null',
          referer: 'https://tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app/login',
          host: 'tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app',
          'x-forwarded-proto': 'https',
        },
      }), true);

      // Missing Origin with foreign Referer must be blocked
      assert.equal(isSameOriginRequest({
        headers: {
          referer: 'https://attacker.example/csrf.html',
          host: 'tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app',
          'x-forwarded-proto': 'https',
        },
      }), false);

      // Origin: null without Referer or with foreign Referer must be blocked
      assert.equal(isSameOriginRequest({
        headers: { origin: 'null', host: 'tc-gen-preview-123.vercel.app', 'x-forwarded-proto': 'https' },
      }), false);
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'null',
          referer: 'https://evil.vercel.app/phish',
          host: 'tc-gen-preview-123.vercel.app',
          'x-forwarded-proto': 'https',
        },
      }), false);

      // Different Vercel app origin must be strictly blocked
      assert.equal(isSameOriginRequest({
        headers: {
          origin: 'https://tc-generation-evil.vercel.app',
          host: 'tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app',
          'x-forwarded-proto': 'https',
        },
      }), false);
    } finally {
      if (prevVercelUrl === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = prevVercelUrl;
      if (prevAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prevAllowedOrigins;
    }
  });

  it('encrypts and decrypts secrets with AES-256-GCM and keeps legacy plaintext readable', () => {
    const prevKey = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    try {
      const c1 = encryptSecret('drive-secret-token');
      const c2 = encryptSecret('drive-secret-token');
      assert.ok(c1.startsWith('enc:v1:'));
      assert.ok(c2.startsWith('enc:v1:'));
      assert.notEqual(c1, c2, 'Each encryption must use a fresh random IV');
      assert.equal(decryptSecret(c1), 'drive-secret-token');
      assert.equal(decryptSecret('legacy-plaintext-token'), 'legacy-plaintext-token');
      // Tampered ciphertext must fail authentication tag verification
      const tampered = c1.slice(0, -4) + (c1.endsWith('AAAA') ? 'BBBB' : 'AAAA');
      assert.equal(decryptSecret(tampered), '');
    } finally {
      if (prevKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = prevKey;
    }
  });

  it('validates student and settings field lengths against schema limits', () => {
    assert.equal(validateStudentFields({ name: 'ARUN KUMAR', register_no: '312421104001' }).length, 0);
    assert.ok(validateStudentFields({ name: 'X'.repeat(151), register_no: 'R'.repeat(51) }).length >= 2);
    assert.equal(validateSettingsFields({ college_name: 'AIT', tc_prefix: 'TC/2026/' }).length, 0);
    assert.ok(validateSettingsFields({ college_name: 'C'.repeat(201), tc_prefix: 'T'.repeat(21) }).length >= 2);
  });
});

describe('3. Excel Processing (exceljs)', () => {
  it('creates sample template and parses valid records accurately', async () => {
    const samplePath = path.join(TMP_DIR, 'sample.xlsx');
    await createSampleExcelTemplate(samplePath);
    assert.equal(isValidXlsxMagicBytes(samplePath), true);

    const { validRecords, invalidRecords, stats } = await parseAndValidateExcel(samplePath, new Set());
    assert.equal(stats.total, 5);
    assert.equal(validRecords.length, 5);
    assert.equal(invalidRecords.length, 0);
    assert.equal(validRecords[0].dob_words, 'Fifteenth August Two Thousand Three');
  });

  it('skips completely blank rows and detects duplicates, DB conflicts, Tamil Unicode, and bad DOB', async () => {
    const testPath = path.join(TMP_DIR, 'mixed.xlsx');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow(['Register Number', 'Admission Number', 'Student Name', 'Date of Birth', 'Department', 'Batch']);
    ws.addRow(['REG100', 'ADM100', 'அருண் குமார்', '10/05/2003', 'CSE', '2021-2025']);
    ws.addRow(['', '', '', '', '', '']); // blank row — must be skipped
    ws.addRow(['REG100', 'ADM101', 'DUPLICATE IN SHEET', '10/05/2003', 'CSE', '2021-2025']);
    ws.addRow(['EXISTING1', 'ADM102', 'DB CONFLICT', '10/05/2003', 'CSE', '2021-2025']);
    ws.addRow(['REG103', 'ADM103', 'BAD DOB', '31/02/2003', 'CSE', '2021-2025']);
    await wb.xlsx.writeFile(testPath);

    const { validRecords, invalidRecords, stats } = await parseAndValidateExcel(testPath, new Set(['EXISTING1']));
    assert.equal(stats.total, 4); // blank row excluded!
    assert.equal(validRecords.length, 1);
    assert.equal(validRecords[0].name, 'அருண் குமார்');
    assert.equal(invalidRecords.length, 3);
  });

  it('rejects corrupt Excel files with explicit error', async () => {
    const badPath = path.join(TMP_DIR, 'bad.xlsx');
    fs.writeFileSync(badPath, 'CORRUPT DATA');
    const { stats } = await parseAndValidateExcel(badPath, new Set());
    assert.ok(stats.error && stats.error.length > 0);
  });

  it('parses 500-row workbook quickly', async () => {
    const bigPath = path.join(TMP_DIR, 'big500.xlsx');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow(['Register Number', 'Admission Number', 'Student Name', 'Date of Birth', 'Department', 'Batch']);
    for (let i = 1; i <= 500; i++) {
      ws.addRow([`BIG${String(i).padStart(4, '0')}`, `ADM${i}`, `Student ${i}`, '01/01/2003', 'CSE', '2021-2025']);
    }
    await wb.xlsx.writeFile(bigPath);

    const start = Date.now();
    const { validRecords, stats } = await parseAndValidateExcel(bigPath, new Set());
    const elapsedMs = Date.now() - start;
    assert.equal(stats.total, 500);
    assert.equal(validRecords.length, 500);
    assert.ok(elapsedMs < 5000, `Expected <5000ms, got ${elapsedMs}ms`);
  });

  it('rejects partial missing required headers with an explicit error', async () => {
    const partialPath = path.join(TMP_DIR, 'partial_headers.xlsx');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow(['Register Number', 'Admission Number', 'Student Name', 'Date of Birth']); // missing Department & Batch
    ws.addRow(['REG-P1', 'ADM-P1', 'Partial Row', '10/05/2003']);
    await wb.xlsx.writeFile(partialPath);

    const { validRecords, stats } = await parseAndValidateExcel(partialPath, new Set());
    assert.equal(validRecords, null);
    assert.ok(stats.error && stats.error.toLowerCase().includes('missing'));
  });

  it('rejects oversized cell values and invalid optional dates in Excel preview', async () => {
    const badMetaPath = path.join(TMP_DIR, 'bad_meta.xlsx');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow([
      'Register Number',
      'Admission Number',
      'Student Name',
      'Date of Birth',
      'Department',
      'Batch',
      'Date of Admission',
      'Date of TC Application',
    ]);
    ws.addRow(['R'.repeat(60), 'ADM-OV', 'Oversized Reg', '10/05/2003', 'CSE', '2021-2025', '', '']);
    ws.addRow(['REG-BAD-AD', 'ADM-BA', 'Bad Admission Date', '10/05/2003', 'CSE', '2021-2025', '31/02/2021', '']);
    ws.addRow(['REG-BAD-TC', 'ADM-BT', 'Bad TC App Date', '10/05/2003', 'CSE', '2021-2025', '15/07/2021', '99/99/2025']);
    await wb.xlsx.writeFile(badMetaPath);

    const { validRecords, invalidRecords, stats } = await parseAndValidateExcel(badMetaPath, new Set());
    assert.equal(stats.total, 3);
    assert.equal(validRecords.length, 0);
    assert.equal(invalidRecords.length, 3);
  });
});

describe('4. PDF Generation & Tamil Font Embedding', () => {
  it('generates valid 2-page A4 PDF with embedded Tamil font when Tamil text is present', async () => {
    const qrDir = path.join(TMP_DIR, 'qr');
    const { filePath: qrPath } = await generateTcQrCode('TC/2026/0999', 'அருண் குமார்', 'REG-TAMIL-1', 'http://localhost:3000', qrDir);
    const pdfPath = path.join(TMP_DIR, 'tamil_tc.pdf');
    await generateTcPdf(
      {
        register_no: 'REG-TAMIL-1',
        admission_no: 'ADM-T-1',
        name: 'அருண் குமார் (ARUN KUMAR)',
        father_mother_name: 'ரமேஷ் குமார்',
        gender: 'Male',
        dob: '15/08/2003',
        dob_words: 'Fifteenth August Two Thousand Three',
        nationality: 'Indian',
        religion_community: 'Hindu / BC',
        department: 'கணினி அறிவியல் / CSE',
        batch: '2021-2025',
        umis_no: 'UMIS-TAMIL-01',
      },
      { tc_number: 'TC/2026/0999', issue_date: '21/12/2026' },
      {
        college_name: 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE',
        logo_path: path.join(process.cwd(), 'static', 'images', 'default_logo.png'),
      },
      qrPath,
      pdfPath
    );

    const buf = fs.readFileSync(pdfPath);
    const text = buf.toString('latin1');
    assert.ok(buf.subarray(0, 5).toString('ascii') === '%PDF-');
    const pageMatches = text.match(/\/Type\s*\/Page\b/g) || [];
    assert.equal(pageMatches.length, 2);
    assert.ok(text.includes('NotoSansTamil') || text.includes('/Type0'), 'Expected embedded Tamil Unicode font in PDF');
  });

  it('renders official AIT_logo.png banner crisply on exact A4 2-page PDF', async () => {
    const aitLogo = path.join(process.cwd(), 'static', 'images', 'AIT_logo.png');
    assert.ok(fs.existsSync(aitLogo), 'Bundled official AIT_logo.png must exist');
    const qrDir = path.join(TMP_DIR, 'qr_ait');
    const { filePath: qrPath } = await generateTcQrCode('TC/2026/0888', 'காவியா தேவி', 'REG-AIT-1', 'http://localhost:3000', qrDir);
    const pdfPath = path.join(TMP_DIR, 'ait_tamil_tc.pdf');
    await generateTcPdf(
      {
        register_no: 'REG-AIT-1',
        admission_no: 'ADM-AIT-1',
        name: 'காவியா தேவி (KAVIYA DEVI)',
        father_mother_name: 'சுப்பிரமணியன்',
        gender: 'Female',
        dob: '22/11/2003',
        dob_words: 'Twenty-Second November Two Thousand Three',
        nationality: 'Indian',
        religion_community: 'Hindu / BC',
        department: 'B.E. கணினி அறிவியல் / CSE',
        batch: '2021-2025',
        umis_no: 'UMIS-AIT-001',
      },
      { tc_number: 'TC/2026/0888', issue_date: '23/12/2026' },
      {
        college_name: 'ADITHYA INSTITUTE OF TECHNOLOGY',
        address: 'Sathy Road, Kurumbapalayam, Coimbatore - 641107',
        phone: '0422-2984245',
        website: 'www.adithyatech.edu.in',
        email: 'info@adithyatech.edu.in',
        logo_path: aitLogo,
      },
      qrPath,
      pdfPath
    );

    const buf = fs.readFileSync(pdfPath);
    const text = buf.toString('latin1');
    assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(text.includes('/MediaBox [0 0 595.28 841.89]') || text.includes('/MediaBox [ 0 0 595.28 841.89 ]'), 'Expected exact A4 MediaBox');
    assert.equal((text.match(/\/Type\s*\/Page\b/g) || []).length, 2);
  });

  it('renders optional seal_path and signature_path cleanly on 2-page A4 PDF', async () => {
    const samplePng = path.join(process.cwd(), 'static', 'images', 'default_logo.png');
    const qrDir = path.join(TMP_DIR, 'qr_seal');
    const { filePath: qrPath } = await generateTcQrCode('TC/2026/0777', 'Test Seal Student', 'REG-SEAL-1', 'http://localhost:3000', qrDir);
    const pdfPath = path.join(TMP_DIR, 'seal_sig_tc.pdf');
    await generateTcPdf(
      {
        register_no: 'REG-SEAL-1',
        admission_no: 'ADM-SEAL-1',
        name: 'Test Seal Student',
        father_mother_name: 'Parent Name',
        gender: 'Male',
        dob: '12/04/2003',
        dob_words: 'Twelfth April Two Thousand Three',
        nationality: 'Indian',
        religion_community: 'Hindu / BC',
        department: 'CSE',
        batch: '2021-2025',
      },
      { tc_number: 'TC/2026/0777', issue_date: '23/12/2026' },
      {
        college_name: 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE',
        logo_path: samplePng,
        seal_path: samplePng,
        signature_path: samplePng,
      },
      qrPath,
      pdfPath
    );

    const buf = fs.readFileSync(pdfPath);
    const text = buf.toString('latin1');
    assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal((text.match(/\/Type\s*\/Page\b/g) || []).length, 2);
  });
});

describe('5. Google Drive Handler Honesty', () => {
  it('never fakes success when access token is missing', async () => {
    const dummy = path.join(TMP_DIR, 'dummy.txt');
    fs.writeFileSync(dummy, 'hello');
    const res = await uploadFileToGdrive(dummy, '', '');
    assert.equal(res.success, false);
    assert.ok(res.error && res.error.includes('not configured'));
  });

  it('does not write backup dumps inside static/uploads when access token is missing', async () => {
    const backupDir = path.join(process.cwd(), 'static', 'uploads', 'gdrive_backups');
    const before = fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : [];
    const res = await exportDataAndBackupToGdrive(
      [{ register_no: 'NO_LEAK_01', name: 'Should Not Write' }],
      [],
      '',
      ''
    );
    assert.equal(res.success, false);
    const after = fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : [];
    assert.deepEqual(after, before);
  });
});

describe('6. End-to-End HTTP Security & Functional Tests', () => {
  let server;
  let baseUrl;
  const testPassword = 'TestStrongPassword!2026';

  before(async () => {
    process.env.VERCEL = '1'; // export app without binding port 3000; use isolated temp runtime folder
    process.env.ADMIN_USERNAME = 'qaadmin';
    process.env.ADMIN_PASSWORD = testPassword;
    process.env.TOKEN_ENCRYPTION_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    delete process.env.DATABASE_URL; // explicitly test fallback mode when Neon URL is not set

    const mod = await import('../server.js');
    server = mod.default.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('exposes /health with memory mode when DATABASE_URL is unset', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.storage, 'memory');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  it('prevents cross-browser login 404/403 issues (favicon, auth GET redirects, no-store, HTTPS cookie regeneration, Vercel/Safari origin)', async () => {
    const favRes = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(favRes.status, 204);

    for (const p of ['/setup-admin', '/logout', '/signin', '/admin']) {
      const r = await fetch(`${baseUrl}${p}`, { redirect: 'manual' });
      assert.equal(r.status, 302, `Expected ${p} to redirect instead of 404`);
      assert.equal(r.headers.get('location'), '/login');
    }

    const jar = new CookieJar();
    const proxyHost = 'tc-gen-cross-browser.vercel.app';
    const loginGet = await fetch(`${baseUrl}/login`, {
      headers: { 'X-Forwarded-Host': proxyHost, 'X-Forwarded-Proto': 'https' },
    });
    assert.equal(loginGet.status, 200);
    assert.ok((loginGet.headers.get('cache-control') || '').includes('no-store'));
    const getCookieHeader = (loginGet.headers.getSetCookie ? loginGet.headers.getSetCookie() : []).join('; ');
    assert.ok(/Secure/i.test(getCookieHeader) && /SameSite=None/i.test(getCookieHeader) && /Partitioned/i.test(getCookieHeader));
    jar.update(loginGet);
    const loginHtml = await loginGet.text();
    assert.ok(loginHtml.includes("addEventListener('pageshow'"));
    assert.ok(!loginHtml.includes('/setup-admin'), 'Login page must not include first-time admin setup form');
    assert.ok(!loginHtml.includes('First-Time Setup'), 'Login page must not include First-Time Setup banner');
    const csrf = extractCsrf(loginHtml);

    // Ensure POST /setup-admin is completely removed (404 even with valid CSRF & Origin)
    const removedSetupPost = await fetch(`${baseUrl}/setup-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: `https://${proxyHost}`,
        'X-Forwarded-Host': proxyHost,
        'X-Forwarded-Proto': 'https',
        Cookie: jar.header(),
      },
      body: new URLSearchParams({ _csrf: csrf, username: 'rogueadmin', password: 'RoguePassword!123' }),
    });
    assert.equal(removedSetupPost.status, 404, 'POST /setup-admin must return 404 after removing setup page');

    // Simulate HTTPS POST login with matching Origin + X-Forwarded-Host
    const loginPost = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: `https://${proxyHost}`,
        'X-Forwarded-Host': proxyHost,
        'X-Forwarded-Proto': 'https',
        Cookie: jar.header(),
      },
      body: new URLSearchParams({ _csrf: csrf, username: 'qaadmin', password: testPassword }),
    });
    assert.equal(loginPost.status, 302);
    assert.equal(loginPost.headers.get('location'), '/dashboard');
    const regenCookies = (loginPost.headers.getSetCookie ? loginPost.headers.getSetCookie() : []).join('; ');
    assert.ok(/Secure/i.test(regenCookies), 'Regenerated session cookie must stay Secure on HTTPS');
    assert.ok(/SameSite=None/i.test(regenCookies), 'Regenerated session cookie must keep SameSite=None on HTTPS');
    assert.ok(/Partitioned/i.test(regenCookies), 'Regenerated session cookie must keep Partitioned on HTTPS');
    jar.update(loginPost);

    // Fetch fresh CSRF token on dashboard and verify logout emits matching clearCookie attributes
    const dash = await fetch(`${baseUrl}/dashboard`, {
      headers: { 'X-Forwarded-Host': proxyHost, 'X-Forwarded-Proto': 'https', Cookie: jar.header() },
    });
    assert.equal(dash.status, 200);
    const dashCsrf = extractCsrf(await dash.text());

    const logoutPost = await fetch(`${baseUrl}/logout`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'null',
        Referer: `https://${proxyHost}/dashboard`,
        'X-Forwarded-Host': proxyHost,
        'X-Forwarded-Proto': 'https',
        Cookie: jar.header(),
      },
      body: new URLSearchParams({ _csrf: dashCsrf }),
    });
    assert.equal(logoutPost.status, 302);
    assert.equal(logoutPost.headers.get('location'), '/login');
    const clearCookies = (logoutPost.headers.getSetCookie ? logoutPost.headers.getSetCookie() : []).join('; ');
    assert.ok(/Secure/i.test(clearCookies) && /SameSite=None/i.test(clearCookies) && /Partitioned/i.test(clearCookies));
  });

  it('returns 401 JSON for unauthenticated /api/validate-student and 302 for protected HTML pages', async () => {
    const jar = new CookieJar();
    const loginPage = await fetch(`${baseUrl}/login`);
    jar.update(loginPage);
    const csrf = extractCsrf(await loginPage.text());

    const apiRes = await fetch(`${baseUrl}/api/validate-student`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
        Cookie: jar.header(),
      },
      body: JSON.stringify({ student_id: 1 }),
    });
    assert.equal(apiRes.status, 401);
    const apiJson = await apiRes.json();
    assert.equal(apiJson.valid, false);

    const dashRes = await fetch(`${baseUrl}/dashboard`, { redirect: 'manual' });
    assert.equal(dashRes.status, 302);
    assert.equal(dashRes.headers.get('location'), '/login');

    const sampleRes = await fetch(`${baseUrl}/download-sample-excel`, { redirect: 'manual' });
    assert.equal(sampleRes.status, 302);
    assert.equal(sampleRes.headers.get('location'), '/login');
  });

  it('blocks POST /login without CSRF token', async () => {
    const res = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'qaadmin', password: testPassword }),
      redirect: 'manual',
    });
    assert.equal(res.status, 403);
  });

  it('handles malformed URI and malformed JSON cleanly without stack traces', async () => {
    const badUri = await fetch(`${baseUrl}/verify/%E0%A4%A`);
    assert.ok(badUri.status === 400 || badUri.status === 404);
    const badUriText = await badUri.text();
    assert.ok(!badUriText.includes('node_modules'));

    const badJson = await fetch(`${baseUrl}/api/validate-student`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
    const badJsonText = await badJson.text();
    assert.ok(!badJsonText.includes('at JSON.parse'));
  });

  it('completes full authenticated workflow: login, CRUD, XSS escape, invalid DOB reject, logo upload reject, TC generate, QR, PDF, bulk ZIP, logout', async () => {
    const jar = new CookieJar();
    const loginGet = await fetch(`${baseUrl}/login`);
    jar.update(loginGet);
    let loginHtml = await loginGet.text();
    assert.ok(!loginHtml.includes('tcadmin2026'), 'Login page must not expose hardcoded password');
    assert.ok(loginHtml.includes('AIT_logo.png'), 'Login page must render official college logo');
    assert.ok(loginHtml.includes('name="csrf-token"'), 'Login page must include CSRF meta tag');
    let csrf = extractCsrf(loginHtml);

    // Login
    const loginPost = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({ _csrf: csrf, username: 'qaadmin', password: testPassword }),
    });
    jar.update(loginPost);
    assert.equal(loginPost.status, 302);
    assert.equal(loginPost.headers.get('location'), '/dashboard');

    // Dashboard & fresh CSRF token after session regeneration
    const dashRes = await fetch(`${baseUrl}/dashboard`, { headers: { Cookie: jar.header() } });
    assert.equal(dashRes.status, 200);
    const dashHtml = await dashRes.text();
    assert.ok(dashHtml.includes('id="sidebarClose"'), 'Sidebar must include mobile close button');
    assert.ok(dashHtml.includes('id="sidebarBackdrop"'), 'Layout must include mobile sidebar backdrop');
    csrf = extractCsrf(dashHtml);
    assert.ok(csrf.length >= 16);

    // Reject invalid DOB on add student
    const badDobRes = await fetch(`${baseUrl}/students/add`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        _csrf: csrf,
        register_no: 'BADDOB01',
        admission_no: 'ADM-BD',
        name: 'Bad Dob Student',
        dob: '99/99/2020',
        department: 'CSE',
        batch: '2021-2025',
      }),
    });
    assert.equal(badDobRes.status, 302);

    // Reject invalid optional admission_date on add student
    const badAdmDateRes = await fetch(`${baseUrl}/students/add`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        _csrf: csrf,
        register_no: 'BADADMDATE01',
        admission_no: 'ADM-BAD-D',
        name: 'Bad Admission Date Student',
        dob: '15/08/2003',
        admission_date: '31/02/2021',
        department: 'CSE',
        batch: '2021-2025',
      }),
    });
    assert.equal(badAdmDateRes.status, 302);
    const badAdmCheck = await fetch(`${baseUrl}/students?q=BADADMDATE01`, { headers: { Cookie: jar.header() } });
    assert.ok(!(await badAdmCheck.text()).includes('Bad Admission Date Student'), 'Invalid admission_date must be rejected');

    // Add valid student containing quotes & script payload to test XSS safety
    const addRes = await fetch(`${baseUrl}/students/add`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        _csrf: csrf,
        register_no: 'QAREG001',
        admission_no: 'QAADM001',
        name: "Test');<script>alert(1)</script>",
        dob: '15/08/2003',
        department: 'CSE',
        batch: '2021-2025',
        umis_no: 'UMIS-QA-01',
      }),
    });
    assert.equal(addRes.status, 302);

    const studentsRes = await fetch(`${baseUrl}/students?q=QAREG001`, { headers: { Cookie: jar.header() } });
    assert.equal(studentsRes.status, 200);
    const studentsHtml = await studentsRes.text();
    assert.ok(studentsHtml.includes('QAREG001'));
    assert.ok(!studentsHtml.includes('onsubmit="return confirm'), 'Must not use inline confirm JS');
    assert.ok(!studentsHtml.includes('<script>alert(1)</script>'), 'Must escape script tags');

    // Find newly added student ID
    const idMatch = studentsHtml.match(/name="student_ids" value="(\d+)"/);
    assert.ok(idMatch, 'Expected student checkbox id');
    const studentId = idMatch[1];

    // Check Generate TC form numbering matches official TC fields (including 8. Date of Admission and 16. Conduct)
    const genPage = await fetch(`${baseUrl}/generate-tc?student_id=${studentId}`, { headers: { Cookie: jar.header() } });
    const genHtml = await genPage.text();
    assert.ok(genHtml.includes('8. Date of Admission'));
    assert.ok(genHtml.includes('16. Conduct'));

    // Authenticated sample Excel download returns valid XLSX
    const authSampleRes = await fetch(`${baseUrl}/download-sample-excel`, { headers: { Cookie: jar.header() } });
    assert.equal(authSampleRes.status, 200);
    const sampleBuf = Buffer.from(await authSampleRes.arrayBuffer());
    assert.equal(sampleBuf[0], 0x50);
    assert.equal(sampleBuf[1], 0x4b);

    // Oversized student input rejected safely
    const tooLongRes = await fetch(`${baseUrl}/students/add`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        _csrf: csrf,
        register_no: 'L'.repeat(80),
        admission_no: 'ADM-LONG',
        name: 'Too Long',
        dob: '15/08/2003',
        department: 'CSE',
        batch: '2021-2025',
      }),
    });
    assert.equal(tooLongRes.status, 302);
    const longCheck = await fetch(`${baseUrl}/students?q=ADM-LONG`, { headers: { Cookie: jar.header() } });
    assert.ok(!(await longCheck.text()).includes('Too Long'));

    // Generate TC
    const genPost = await fetch(`${baseUrl}/generate-tc`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        _csrf: csrf,
        student_id: studentId,
        tc_number: 'TC/2026/QA01',
        issue_date: '21/12/2026',
        name: "Test Student QA",
        dob: '15/08/2003',
        conduct: 'Exemplary',
        umis_no: 'UMIS-QA-01',
      }),
    });
    assert.equal(genPost.status, 302);
    const previewPath = genPost.headers.get('location');
    assert.ok(previewPath.startsWith('/tc/preview-page/'));
    const tcId = previewPath.split('/').pop();

    // Preview shows dynamic settings, QR code, and Download PDF button
    const prevRes = await fetch(`${baseUrl}${previewPath}`, { headers: { Cookie: jar.header() } });
    const prevHtml = await prevRes.text();
    assert.ok(prevHtml.includes(`/tc/qr/${tcId}`));
    assert.ok(prevHtml.includes(`/tc/download/${tcId}`));
    assert.ok(prevHtml.includes(`/gdrive/upload-tc/${tcId}`), 'Preview toolbar must include Save to Drive action');
    assert.ok(prevHtml.includes('tc-toolbar'), 'Preview toolbar must include tc-toolbar class for print hiding');
    assert.ok(!prevHtml.includes('adithyatech.edu.in'));

    // QR endpoint returns valid PNG
    const qrRes = await fetch(`${baseUrl}/tc/qr/${tcId}`, { headers: { Cookie: jar.header() } });
    assert.equal(qrRes.status, 200);
    assert.ok((qrRes.headers.get('content-type') || '').includes('image/png'));

    // PDF download returns valid PDF
    const pdfRes = await fetch(`${baseUrl}/tc/download/${tcId}`, { headers: { Cookie: jar.header() } });
    assert.equal(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

    // Public verification returns 200 for valid TC and 404 for nonexistent TC
    const verRes = await fetch(`${baseUrl}/verify/TC/2026/QA01`);
    assert.equal(verRes.status, 200);
    assert.ok((await verRes.text()).includes('OFFICIALLY VERIFIED'));

    const missingVerRes = await fetch(`${baseUrl}/verify/TC/2026/NOPE`);
    assert.equal(missingVerRes.status, 404, 'Nonexistent TC verification must return HTTP 404');

    // Stale/tampered hash returns HTTP 409 on /verify, then regen on GET /tc/download/:tc_id restores hash & 200
    const oldTs = new Date('2020-01-01T00:00:00.000Z');
    await updateTcArtifact(tcId, { verification_hash: 'stale_hash_000', pdf_filename: 'missing_stale.pdf' });
    const tamperedVerRes = await fetch(`${baseUrl}/verify/TC/2026/QA01`);
    assert.equal(tamperedVerRes.status, 409, 'Mismatched verification hash must return HTTP 409');

    const beforeDownloadTc = await getTcById(tcId);
    beforeDownloadTc.generated_at = oldTs;
    const regenDownloadRes = await fetch(`${baseUrl}/tc/download/${tcId}`, { headers: { Cookie: jar.header() } });
    assert.equal(regenDownloadRes.status, 200);
    const afterDownloadTc = await getTcById(tcId);
    assert.notEqual(afterDownloadTc.verification_hash, 'stale_hash_000', 'Download regen must update verification_hash');
    assert.ok(new Date(afterDownloadTc.generated_at).getTime() > oldTs.getTime(), 'Download regen must update generated_at');

    const restoredVerRes = await fetch(`${baseUrl}/verify/TC/2026/QA01`);
    assert.equal(restoredVerRes.status, 200, 'Verification must return HTTP 200 again after regen');

    // Stale PDF regen on POST /bulk-generate-tc updates verification_hash and generated_at
    await updateTcArtifact(tcId, { verification_hash: 'stale_bulk_hash_000', pdf_filename: 'missing_bulk_stale.pdf' });
    const beforeBulkTc = await getTcById(tcId);
    beforeBulkTc.generated_at = oldTs;
    const zipRes = await fetch(`${baseUrl}/bulk-generate-tc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({ _csrf: csrf, student_ids: studentId }),
    });
    assert.equal(zipRes.status, 200);
    assert.ok((zipRes.headers.get('content-type') || '').includes('application/zip'));
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf[0], 0x50);
    assert.equal(zipBuf[1], 0x4b);
    const afterBulkTc = await getTcById(tcId);
    assert.notEqual(afterBulkTc.verification_hash, 'stale_bulk_hash_000', 'Bulk regen must update verification_hash');
    assert.ok(new Date(afterBulkTc.generated_at).getTime() > oldTs.getTime(), 'Bulk regen must update generated_at');

    // Atomic concurrent TC number reservation produces 20 unique sequential numbers
    const concurrentNumbers = await Promise.all(Array.from({ length: 20 }, () => reserveNextTcNumber()));
    assert.equal(new Set(concurrentNumbers).size, 20, 'Concurrent TC number reservation must never collide');

    // Settings must reject HTML disguised as PNG logo, seal, and signature uploads
    const form = new FormData();
    form.append('_csrf', csrf);
    form.append('college_name', 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE');
    form.append('logo_file', new Blob(['<html><script>alert(1)</script></html>'], { type: 'image/png' }), 'evil.png');
    const badLogoRes = await fetch(`${baseUrl}/settings?_csrf=${encodeURIComponent(csrf)}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: jar.header() },
      body: form,
    });
    assert.equal(badLogoRes.status, 302);
    const settingsPage = await fetch(`${baseUrl}/settings`, { headers: { Cookie: jar.header() } });
    const settingsHtml = await settingsPage.text();
    assert.ok(settingsHtml.includes('Only valid PNG, JPG, or WEBP images are allowed'));

    const fakeSealForm = new FormData();
    fakeSealForm.append('_csrf', csrf);
    fakeSealForm.append('college_name', 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE');
    fakeSealForm.append('seal_file', new Blob(['not a png'], { type: 'image/png' }), 'seal.png');
    await fetch(`${baseUrl}/settings?_csrf=${encodeURIComponent(csrf)}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: jar.header() },
      body: fakeSealForm,
    });
    const fakeSealPage = await fetch(`${baseUrl}/settings`, { headers: { Cookie: jar.header() } });
    assert.ok((await fakeSealPage.text()).includes('Invalid seal file'));

    // Uploading a second valid logo safely removes the first uploaded logo while preserving bundled AIT_logo.png
    const validPng = fs.readFileSync(path.join(process.cwd(), 'static', 'images', 'default_logo.png'));
    const uploadsDir = path.join(os.tmpdir(), 'tc-generator', 'uploads');
    const logoForm1 = new FormData();
    logoForm1.append('_csrf', csrf);
    logoForm1.append('college_name', 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE');
    logoForm1.append('logo_file', new Blob([validPng], { type: 'image/png' }), 'first.png');
    await fetch(`${baseUrl}/settings?_csrf=${encodeURIComponent(csrf)}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: jar.header() },
      body: logoForm1,
    });
    const firstLogoName = (await getCollegeSettings()).logo_filename;
    assert.ok(firstLogoName.startsWith('logo_'));
    assert.ok(fs.existsSync(path.join(uploadsDir, firstLogoName)));

    const logoForm2 = new FormData();
    logoForm2.append('_csrf', csrf);
    logoForm2.append('college_name', 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE');
    logoForm2.append('logo_file', new Blob([validPng], { type: 'image/png' }), 'second.png');
    await fetch(`${baseUrl}/settings?_csrf=${encodeURIComponent(csrf)}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: jar.header() },
      body: logoForm2,
    });
    const secondLogoName = (await getCollegeSettings()).logo_filename;
    assert.notEqual(secondLogoName, firstLogoName);
    assert.equal(fs.existsSync(path.join(uploadsDir, firstLogoName)), false, 'Replaced uploaded logo must be cleaned up');
    assert.ok(fs.existsSync(path.join(uploadsDir, secondLogoName)), 'New uploaded logo must exist');
    assert.ok(fs.existsSync(path.join(process.cwd(), 'static', 'images', 'AIT_logo.png')), 'Bundled AIT_logo.png must stay intact');

    // Partial valid + invalid upload in POST /settings must leave zero orphaned renamed logo_* files
    const existingLogosBeforePartial = fs.existsSync(uploadsDir)
      ? fs.readdirSync(uploadsDir).filter((f) => f.startsWith('logo_'))
      : [];
    const partialForm = new FormData();
    partialForm.append('_csrf', csrf);
    partialForm.append('college_name', 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE');
    partialForm.append('logo_file', new Blob([validPng], { type: 'image/png' }), 'good_logo.png');
    partialForm.append('seal_file', new Blob(['not a valid image'], { type: 'image/png' }), 'bad_seal.png');
    await fetch(`${baseUrl}/settings?_csrf=${encodeURIComponent(csrf)}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Cookie: jar.header() },
      body: partialForm,
    });
    const existingLogosAfterPartial = fs.existsSync(uploadsDir)
      ? fs.readdirSync(uploadsDir).filter((f) => f.startsWith('logo_'))
      : [];
    assert.deepEqual(
      existingLogosAfterPartial,
      existingLogosBeforePartial,
      'Failed partial upload must clean up previously staged logo file'
    );

    // Clean up test logo file in tmp runtime
    fs.rmSync(path.join(uploadsDir, secondLogoName), { force: true });

    // Settings must encrypt gdrive_access_token at rest and never echo it back
    const tokRes = await fetch(`${baseUrl}/settings?_csrf=${encodeURIComponent(csrf)}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({
        _csrf: csrf,
        college_name: 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE',
        gdrive_access_token: 'SUPER_SECRET_TOKEN_XYZ',
      }),
    });
    assert.equal(tokRes.status, 302);
    const rawStored = getRawEncryptedDriveTokenForTest();
    assert.ok(rawStored.startsWith('enc:v1:'), 'Stored Drive token must be encrypted with AES-256-GCM');
    assert.ok(!rawStored.includes('SUPER_SECRET_TOKEN_XYZ'), 'Raw stored token must not contain plaintext');
    assert.equal((await getCollegeSettings()).gdrive_access_token, 'SUPER_SECRET_TOKEN_XYZ');

    const afterTokPage = await fetch(`${baseUrl}/settings`, { headers: { Cookie: jar.header() } });
    const afterTokHtml = await afterTokPage.text();
    assert.ok(!afterTokHtml.includes('SUPER_SECRET_TOKEN_XYZ'), 'Secret token must never be echoed into HTML');
    assert.ok(afterTokHtml.includes('Token configured'));

    // Logout must be POST
    const logoutRes = await fetch(`${baseUrl}/logout`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({ _csrf: csrf }),
    });
    assert.equal(logoutRes.status, 302);
    assert.equal(logoutRes.headers.get('location'), '/login');
  });

  it('rate-limits repeated failed logins with genuine HTTP 429', async () => {
    const jar = new CookieJar();
    const loginGet = await fetch(`${baseUrl}/login`);
    jar.update(loginGet);
    const csrf = extractCsrf(await loginGet.text());

    let saw429 = false;
    for (let i = 0; i < 18; i++) {
      const res = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          Cookie: jar.header(),
        },
        body: new URLSearchParams({ _csrf: csrf, username: 'qaadmin', password: 'wrong-password' }),
      });
      if (res.status === 429) {
        saw429 = true;
        const body = await res.json();
        assert.ok(String(body.error || '').includes('Too many login attempts'));
        break;
      }
    }
    assert.equal(saw429, true, 'Expected HTTP 429 after repeated failed login attempts');
  });
});
