import fs from 'node:fs';
import QRCode from 'qrcode';
import { resolveInsideDir, safeFilenameToken } from './security.js';

export async function generateTcQrCode(tcNumber, studentName, registerNo, baseUrl, outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });
  const encodedTc = String(tcNumber)
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  const verifyUrl = `${baseUrl.replace(/\/+$/, '')}/verify/${encodedTc}`;
  const filename = `qr_${safeFilenameToken(tcNumber, 'tc')}.png`;
  const filePath = resolveInsideDir(outputDir, filename);

  await QRCode.toFile(filePath, verifyUrl, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 240,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });

  return { filename, filePath };
}
