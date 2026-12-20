import fs from 'node:fs';
import path from 'node:path';
import { studentToDict } from './store.js';

export async function uploadFileToGdrive(filePath, folderId = null, accessToken = null) {
  if (!fs.existsSync(filePath)) {
    return { success: false, error: `File not found: ${filePath}` };
  }

  const filename = path.basename(filePath);

  if (!accessToken) {
    return {
      success: true,
      simulated: true,
      filename,
      message: `File '${filename}' prepared for Google Drive sync. Connect Google Drive Access Token to push live.`,
    };
  }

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

    const errText = await resp.text();
    return { success: false, error: `Google Drive API error (${resp.status}): ${errText}` };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

export async function exportDataAndBackupToGdrive(students, transferCertificates, uploadFolder, folderId = null, accessToken = null) {
  const backupDir = path.join(uploadFolder, 'gdrive_backups');
  fs.mkdirSync(backupDir, { recursive: true });

  const now = new Date();
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const backupFilename = `TC_Database_Backup_${stamp}.json`;
  const backupPath = path.join(backupDir, backupFilename);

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
  return { ...res, backup_path: backupPath, backup_filename: backupFilename };
}
