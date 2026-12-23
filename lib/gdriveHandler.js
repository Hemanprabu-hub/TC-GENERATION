import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { studentToDict } from './store.js';

const GDRIVE_TIMEOUT_MS = 15000;

export async function uploadFileToGdrive(filePath, folderId = null, accessToken = null) {
  if (!accessToken || !String(accessToken).trim()) {
    return {
      success: false,
      filename: filePath ? path.basename(filePath) : '',
      error: 'Google Drive access token is not configured. Save a valid OAuth access token in Settings before syncing.',
    };
  }

  if (!filePath || !fs.existsSync(filePath)) {
    return { success: false, error: 'File not found for Google Drive upload.' };
  }

  const filename = path.basename(filePath);

  try {
    const metadata = { name: filename };
    if (folderId) {
      metadata.parents = [folderId];
    }

    const fileBuffer = fs.readFileSync(filePath);
    const formData = new FormData();
    formData.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' }));
    formData.append('file', new Blob([fileBuffer]), filename);

    const resp = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: formData,
      signal: AbortSignal.timeout(GDRIVE_TIMEOUT_MS),
    });

    if (resp.ok) {
      const resJson = await resp.json();
      return {
        success: true,
        file_id: resJson.id,
        filename,
        message: `Successfully uploaded '${filename}' to Google Drive!`,
      };
    }

    let reason = `HTTP ${resp.status}`;
    if (resp.status === 401) reason = 'Unauthorized (expired or invalid access token)';
    else if (resp.status === 403) reason = 'Access denied (check token permissions or folder access)';
    else if (resp.status === 404) reason = 'Target Google Drive folder not found';
    return { success: false, error: `Google Drive API error (${resp.status}): ${reason}` };
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return { success: false, error: 'Google Drive upload timed out. Please try again.' };
    }
    return { success: false, error: 'Network error while uploading to Google Drive.' };
  }
}

export async function exportDataAndBackupToGdrive(students, transferCertificates, _uploadFolder, folderId = null, accessToken = null) {
  if (!accessToken || !String(accessToken).trim()) {
    return {
      success: false,
      backup_filename: '',
      error: 'Google Drive access token is not configured. Save a valid OAuth access token in Settings before syncing.',
    };
  }

  const now = new Date();
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const backupFilename = `TC_Database_Backup_${stamp}.json`;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-gdrive-'));
  const backupPath = path.join(tempDir, backupFilename);

  try {
    const dataExport = {
      exported_at: now.toISOString(),
      total_students: students.length,
      total_tcs: transferCertificates.length,
      students: students.map((s) => studentToDict(s)),
      certificates: transferCertificates.map((t) => ({
        id: t.id,
        tc_number: t.tc_number,
        student_id: t.student_id,
        issue_date: t.issue_date,
        pdf_filename: t.pdf_filename,
        verification_hash: t.verification_hash,
      })),
    };

    fs.writeFileSync(backupPath, JSON.stringify(dataExport, null, 2), 'utf-8');
    const res = await uploadFileToGdrive(backupPath, folderId, accessToken);
    return { ...res, backup_filename: backupFilename };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
