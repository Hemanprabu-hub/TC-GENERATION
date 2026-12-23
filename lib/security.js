import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const EPHEMERAL_DEV_KEY = crypto.randomBytes(32);
let warnedMissingEncKey = false;

/**
 * Sanitizes a string for safe use inside generated filenames (blocks .., /, \, null bytes, control chars).
 */
export function safeFilenameToken(value, fallback = 'item') {
  const cleaned = String(value || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

/**
 * Verifies a target file path resolves strictly inside baseDir (prevents path traversal).
 */
export function resolveInsideDir(baseDir, filename) {
  const safeBase = path.resolve(baseDir);
  const name = path.basename(String(filename || ''));
  if (!name || name === '.' || name === '..') {
    throw new Error('Invalid filename');
  }
  const resolved = path.resolve(safeBase, name);
  if (!resolved.startsWith(safeBase + path.sep)) {
    throw new Error('Path traversal blocked');
  }
  return resolved;
}

/**
 * Safely deletes a file inside baseDir if it exists.
 */
export function safeUnlinkInside(baseDir, filename) {
  if (!filename) return;
  try {
    const target = resolveInsideDir(baseDir, filename);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  } catch {
    // Ignore invalid path or already deleted file
  }
}

/**
 * Verifies uploaded image magic bytes match an allowed image format (.png, .jpg, .jpeg, .webp).
 */
export function detectAllowedImageType(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return null;

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytesRead >= 8 &&
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) {
      return '.png';
    }
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return '.jpg';
    }
    // WEBP: RIFF....WEBP
    if (
      bytesRead >= 12 &&
      buf.slice(0, 4).toString('ascii') === 'RIFF' &&
      buf.slice(8, 12).toString('ascii') === 'WEBP'
    ) {
      return '.webp';
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Verifies uploaded file magic bytes match an Excel .xlsx (ZIP) archive.
 */
export function isValidXlsxMagicBytes(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;
    // ZIP archive header: PK\x03\x04 or PK\x05\x06 or PK\x07\x08
    return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
  } catch {
    return false;
  }
}

/**
 * Generates or validates a session CSRF token using timing-safe comparison.
 */
export function ensureCsrfToken(session) {
  if (!session.csrfToken) {
    session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  return session.csrfToken;
}

export function isValidCsrfToken(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Timing-safe string equality using SHA-256 digests (avoids per-request bcrypt hashing for env passwords).
 */
export function safeCompareStrings(actual, expected) {
  const hashA = crypto.createHash('sha256').update(String(actual ?? ''), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(expected ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

const TRUSTED_PRODUCTION_ORIGINS = [
  'https://tc-generation-iuu7k4e87-hemanprabu-hubs-projects.vercel.app',
  'https://ais-dev-45esjqzotzpecn2j4dvej3-143837192986.asia-southeast1.run.app',
  'https://ais-pre-45esjqzotzpecn2j4dvej3-143837192986.asia-southeast1.run.app',
];

function normalizeOriginValue(raw, defaultProtocol = 'https:') {
  const value = String(raw || '').trim().toLowerCase();
  if (!value || value === 'null' || value.includes('*')) return '';
  try {
    const withScheme = /^https?:\/\//.test(value) ? value : `${defaultProtocol}//${value}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin.toLowerCase();
  } catch {
    return '';
  }
}

function getEffectiveProtocol(req) {
  const forwarded = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (forwarded === 'https' || forwarded === 'http') return `${forwarded}:`;
  if (req?.secure) return 'https:';
  const reqProto = String(req?.protocol || '').toLowerCase();
  if (reqProto === 'https' || reqProto === 'http') return `${reqProto}:`;
  return 'http:';
}

export function getAllowedRequestOrigins(req) {
  const allowed = new Set();
  const proto = getEffectiveProtocol(req);

  const addOrigin = (raw, fallbackProto = proto) => {
    for (const part of String(raw || '').split(',')) {
      const normalized = normalizeOriginValue(part, fallbackProto);
      if (normalized) allowed.add(normalized);
    }
  };

  for (const origin of TRUSTED_PRODUCTION_ORIGINS) {
    addOrigin(origin, 'https:');
  }
  addOrigin(process.env.ALLOWED_ORIGINS, 'https:');
  addOrigin(process.env.APP_URL, 'https:');
  addOrigin(process.env.SHARED_APP_URL, 'https:');
  addOrigin(process.env.VERCEL_URL, 'https:');
  addOrigin(process.env.VERCEL_BRANCH_URL, 'https:');
  addOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL, 'https:');

  addOrigin(req?.headers?.['x-forwarded-host'], proto);
  addOrigin(req?.headers?.host, proto);

  return allowed;
}

export function getAllowedRequestHosts(req) {
  const hosts = new Set();
  for (const origin of getAllowedRequestOrigins(req)) {
    try {
      hosts.add(new URL(origin).host.toLowerCase());
    } catch {
      // ignore invalid origin entries
    }
  }
  return hosts;
}

/**
 * Checks whether the request Origin (or Referer fallback) matches an exact allowed origin.
 * Strictly compares both scheme (http/https) and host with no wildcards.
 */
export function isSameOriginRequest(req) {
  const origin = String(req?.headers?.origin || '').trim();
  const referer = String(req?.headers?.referer || '').trim();
  const allowedOrigins = getAllowedRequestOrigins(req);

  if (allowedOrigins.size === 0) return false;

  // Non-browser / direct requests without Origin or Referer continue to timing-safe CSRF token verification
  if (!origin && !referer) return true;

  // Safari / privacy contexts may send Origin: null on form submits; validate Referer origin strictly
  if (!origin || origin.toLowerCase() === 'null') {
    if (!referer) return false;
    const refOrigin = normalizeOriginValue(referer);
    return Boolean(refOrigin && allowedOrigins.has(refOrigin));
  }

  const normalizedOrigin = normalizeOriginValue(origin);
  return Boolean(normalizedOrigin && allowedOrigins.has(normalizedOrigin));
}

/**
 * AES-256-GCM encryption at rest for external secrets (e.g., Google Drive access token).
 */
export function isTokenEncryptionConfigured() {
  return Boolean(String(process.env.TOKEN_ENCRYPTION_KEY || '').trim());
}

function getTokenEncryptionKey({ requireConfigured = false } = {}) {
  const raw = String(process.env.TOKEN_ENCRYPTION_KEY || '').trim();
  if (raw) {
    if (/^[a-fA-F0-9]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    return crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  if (requireConfigured && process.env.NODE_ENV === 'production') {
    throw new Error('TOKEN_ENCRYPTION_KEY must be configured in production to store Google Drive tokens securely.');
  }
  if (!warnedMissingEncKey) {
    warnedMissingEncKey = true;
    console.warn('[SECURITY] TOKEN_ENCRYPTION_KEY is not set — using ephemeral in-process encryption key for Drive tokens.');
  }
  return EPHEMERAL_DEV_KEY;
}

export function encryptSecret(plaintext) {
  const clean = String(plaintext ?? '').trim();
  if (!clean) return '';
  if (clean.startsWith('enc:v1:')) return clean;

  const key = getTokenEncryptionKey({ requireConfigured: true });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(stored) {
  const clean = String(stored ?? '').trim();
  if (!clean) return '';
  if (!clean.startsWith('enc:v1:')) {
    // Backward-compatible read for pre-existing legacy plaintext rows in DB
    return clean;
  }
  const parts = clean.split(':');
  if (parts.length !== 5) return '';
  try {
    const key = getTokenEncryptionKey({ requireConfigured: false });
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const ciphertext = Buffer.from(parts[4], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

/**
 * Input length validation matching migrations/001_init.sql VARCHAR limits.
 */
export const STUDENT_FIELD_LIMITS = {
  register_no: 50,
  admission_no: 50,
  name: 150,
  father_mother_name: 150,
  nationality: 50,
  religion_community: 100,
  gender: 20,
  dob: 20,
  dob_words: 200,
  identification_marks: 1000,
  admission_date: 20,
  admission_class: 100,
  department: 100,
  batch: 50,
  medium_of_instruction: 50,
  qualified_for_promotion: 100,
  fees_paid: 100,
  fee_concession: 50,
  tc_application_date: 20,
  conduct: 100,
  reason_for_leaving: 200,
  umis_no: 50,
};

export const SETTINGS_FIELD_LIMITS = {
  college_name: 200,
  college_code: 50,
  affiliation: 200,
  address: 1000,
  phone: 50,
  email: 100,
  website: 100,
  principal_name: 100,
  tc_prefix: 20,
  gdrive_folder_id: 150,
};

const FIELD_LABELS = {
  register_no: 'Register Number',
  admission_no: 'Admission Number',
  name: 'Student Name',
  father_mother_name: 'Parent / Guardian Name',
  nationality: 'Nationality',
  religion_community: 'Religion & Community',
  gender: 'Gender',
  dob: 'Date of Birth',
  dob_words: 'Date of Birth (in words)',
  identification_marks: 'Identification Marks',
  admission_date: 'Date of Admission',
  admission_class: 'Admission Class',
  department: 'Department',
  batch: 'Batch',
  medium_of_instruction: 'Medium of Instruction',
  qualified_for_promotion: 'Qualified for Promotion',
  fees_paid: 'Fees Paid Status',
  fee_concession: 'Fee Concession',
  tc_application_date: 'TC Application Date',
  conduct: 'Conduct & Character',
  reason_for_leaving: 'Reason for Leaving',
  umis_no: 'UMIS No',
  college_name: 'College Name',
  college_code: 'College Code',
  affiliation: 'Affiliation Line',
  address: 'Address',
  phone: 'Phone Numbers',
  email: 'Email Address',
  website: 'Website URL',
  principal_name: 'Principal Name',
  tc_prefix: 'TC Prefix',
  gdrive_folder_id: 'Google Drive Folder ID',
};

export function validateFieldLengths(data, limits) {
  const errors = [];
  for (const [field, maxLen] of Object.entries(limits)) {
    if (data[field] === undefined || data[field] === null) continue;
    const str = String(data[field]);
    if (str.length > maxLen) {
      errors.push(`${FIELD_LABELS[field] || field} exceeds maximum length of ${maxLen} characters.`);
    }
  }
  return errors;
}

export function validateStudentFields(data) {
  return validateFieldLengths(data, STUDENT_FIELD_LIMITS);
}

export function validateSettingsFields(data) {
  return validateFieldLengths(data, SETTINGS_FIELD_LIMITS);
}
