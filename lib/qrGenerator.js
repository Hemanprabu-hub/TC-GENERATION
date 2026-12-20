import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

export async function generateTcQrCode(tcNumber, studentName, registerNo, baseUrl, outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });
  const verifyUrl = `${baseUrl.replace(/\/+$/, '')}/verify/${tcNumber}`;
  const filename = `qr_${tcNumber.replaceAll('/', '_')}.png`;
  const filePath = path.join(outputDir, filename);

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
