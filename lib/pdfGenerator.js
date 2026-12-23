import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TAMIL_REGEX = /[\u0B80-\u0BFF]/;
const TAMIL_REGULAR_PATH = path.join(__dirname, '..', 'static', 'fonts', 'NotoSansTamil-Regular.ttf');
const TAMIL_BOLD_PATH = path.join(__dirname, '..', 'static', 'fonts', 'NotoSansTamil-Bold.ttf');
const HAS_TAMIL_REGULAR = fs.existsSync(TAMIL_REGULAR_PATH);
const HAS_TAMIL_BOLD = fs.existsSync(TAMIL_BOLD_PATH);

function splitByScript(text) {
  const str = String(text ?? '');
  if (!str) return [];
  const runs = [];
  let current = '';
  let currentIsTamil = TAMIL_REGEX.test(str[0]);
  for (const ch of str) {
    const isTamil = TAMIL_REGEX.test(ch);
    if (isTamil !== currentIsTamil) {
      runs.push({ text: current, isTamil: currentIsTamil });
      current = ch;
      currentIsTamil = isTamil;
    } else {
      current += ch;
    }
  }
  if (current) runs.push({ text: current, isTamil: currentIsTamil });
  return runs;
}

function getFontName(baseFont, isTamil) {
  if (!isTamil) return baseFont;
  if (baseFont === 'Helvetica-Bold' && HAS_TAMIL_BOLD) return 'Tamil-Bold';
  if (HAS_TAMIL_REGULAR) return 'Tamil-Regular';
  return baseFont;
}

function measureTextHeight(doc, text, baseFont, fontSize, options) {
  const str = String(text ?? '');
  if (!TAMIL_REGEX.test(str) || !HAS_TAMIL_REGULAR) {
    return doc.font(baseFont).fontSize(fontSize).heightOfString(str, options);
  }
  const primaryTamil = getFontName(baseFont, true);
  return doc.font(primaryTamil).fontSize(fontSize).heightOfString(str, options);
}

function drawText(doc, text, x, y, baseFont, fontSize, color, options = {}) {
  const str = String(text ?? '');
  if (!TAMIL_REGEX.test(str) || !HAS_TAMIL_REGULAR) {
    doc.font(baseFont).fontSize(fontSize).fillColor(color).text(str, x, y, options);
    return;
  }

  const runs = splitByScript(str);
  doc.fillColor(color).fontSize(fontSize);
  runs.forEach((run, idx) => {
    const fontName = getFontName(baseFont, run.isTamil);
    const isLast = idx === runs.length - 1;
    if (idx === 0) {
      doc.font(fontName).text(run.text, x, y, { ...options, continued: !isLast });
    } else {
      doc.font(fontName).text(run.text, { continued: !isLast });
    }
  });
}

function drawPageBorder(doc) {
  const width = doc.page.width;
  const height = doc.page.height;

  doc.save();
  // Outer thick border
  doc.strokeColor('#0f2b5c').lineWidth(2).rect(20, 20, width - 40, height - 40).stroke();
  // Inner thin border
  doc.strokeColor('#1e40af').lineWidth(0.75).rect(24, 24, width - 48, height - 48).stroke();

  // Corner accent flourishes
  doc.strokeColor('#0f2b5c').lineWidth(1.5);
  // Top-left
  doc.moveTo(16, 16).lineTo(35, 16).stroke();
  doc.moveTo(16, 16).lineTo(16, 35).stroke();
  // Top-right
  doc.moveTo(width - 16, 16).lineTo(width - 35, 16).stroke();
  doc.moveTo(width - 16, 16).lineTo(width - 16, 35).stroke();
  // Bottom-left
  doc.moveTo(16, height - 16).lineTo(35, height - 16).stroke();
  doc.moveTo(16, height - 16).lineTo(16, height - 35).stroke();
  // Bottom-right
  doc.moveTo(width - 16, height - 16).lineTo(width - 35, height - 16).stroke();
  doc.moveTo(width - 16, height - 16).lineTo(width - 16, height - 35).stroke();
  doc.restore();
}

export function generateTcPdf(studentData, tcData, collegeSettings, qrImagePath, outputPdfPath) {
  return new Promise((resolve, reject) => {
    try {
      fs.mkdirSync(path.dirname(outputPdfPath), { recursive: true });
      const doc = new PDFDocument({ size: 'A4', margin: 35, autoFirstPage: true });
      const stream = fs.createWriteStream(outputPdfPath);

      if (HAS_TAMIL_REGULAR) {
        doc.registerFont('Tamil-Regular', TAMIL_REGULAR_PATH);
      }
      if (HAS_TAMIL_BOLD) {
        doc.registerFont('Tamil-Bold', TAMIL_BOLD_PATH);
      }

      stream.on('finish', () => resolve(outputPdfPath));
      stream.on('error', reject);
      doc.on('error', reject);
      doc.pipe(stream);

      const pageWidth = doc.page.width;
      const contentLeft = 37;
      const contentWidth = pageWidth - 74; // ~521pt on A4

      drawPageBorder(doc);

      // HEADER SECTION
      let y = 40;
      const logoPath = collegeSettings.logo_path;
      let textX = contentLeft;
      let textWidth = contentWidth;
      let usedBannerLogo = false;

      if (logoPath && fs.existsSync(logoPath)) {
        try {
          const openedImg = doc.openImage(logoPath);
          const aspectRatio = openedImg.width / Math.max(1, openedImg.height);
          if (aspectRatio >= 1.8) {
            // Wide official banner logo (e.g. AIT_logo.png 1536x607) — match tc_preview.ejs header
            usedBannerLogo = true;
            const logoBoxW = Math.round(contentWidth * 0.56);
            doc.image(openedImg, contentLeft + 2, y + 2, { fit: [logoBoxW, 88], valign: 'center' });

            const infoX = contentLeft + logoBoxW + 14;
            const infoW = contentWidth - logoBoxW - 16;
            const addrLines = [
              collegeSettings.address || '123 University Road, Knowledge City, Chennai - 600028',
              `Phone    : ${collegeSettings.phone || '+91 44 2847 9000'}`,
              `Website  : ${collegeSettings.website || 'www.gits.edu.in'}`,
              `Email    : ${collegeSettings.email || 'tc@gits.edu.in'}`,
            ];
            let infoY = y + 8;
            doc.font('Helvetica-Bold').fontSize(7.8).fillColor('#0f172a');
            for (const line of addrLines) {
              drawText(doc, line, infoX, infoY, 'Helvetica-Bold', 7.8, '#0f172a', { width: infoW, align: 'left' });
              infoY = doc.y + 2;
            }
            y = Math.max(infoY + 6, y + 96);
          } else {
            doc.image(openedImg, contentLeft + 4, y + 2, { fit: [62, 62], align: 'center', valign: 'center' });
            textX = contentLeft + 74;
            textWidth = contentWidth - 74;
          }
        } catch {
          // Skip invalid logo image gracefully
        }
      }

      if (!usedBannerLogo) {
        const collegeName = (collegeSettings.college_name || 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE').toUpperCase();
        drawText(doc, collegeName, textX, y, 'Helvetica-Bold', 15, '#0f2b5c', { width: textWidth, align: 'center' });
        y = doc.y + 2;

        drawText(
          doc,
          collegeSettings.affiliation || 'Affiliated to Anna University | Approved by AICTE',
          textX,
          y,
          'Helvetica-Bold',
          8.5,
          '#334155',
          { width: textWidth, align: 'center' }
        );
        y = doc.y + 2;

        drawText(
          doc,
          collegeSettings.address || '123 University Road, Knowledge City, Chennai - 600028',
          textX,
          y,
          'Helvetica',
          8,
          '#475569',
          { width: textWidth, align: 'center' }
        );
        y = doc.y + 1;

        drawText(
          doc,
          `Ph: ${collegeSettings.phone || '+91 44 2847 9000'} | Email: ${collegeSettings.email || 'tc@gits.edu.in'} | Web: ${collegeSettings.website || 'www.gits.edu.in'}`,
          textX,
          y,
          'Helvetica',
          8,
          '#475569',
          { width: textWidth, align: 'center' }
        );

        y = Math.max(doc.y + 10, 112);
      }

      // Horizontal divider
      doc.strokeColor('#0f2b5c').lineWidth(1.5).moveTo(contentLeft, y).lineTo(contentLeft + contentWidth, y).stroke();
      y += 10;

      // TITLE BAR
      doc.rect(contentLeft, y, contentWidth, 26).fill('#0f2b5c');
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#ffffff').text('TRANSFER CERTIFICATE', contentLeft, y + 6, {
        width: contentWidth,
        align: 'center',
      });
      y += 34;

      // META BAR
      const tcNoStr = tcData.tc_number || 'TC/2026/0001';
      const regNoStr = studentData.register_no || '';
      const admNoStr = studentData.admission_no || '';
      const colW = [170, 175, contentWidth - 345];

      doc.rect(contentLeft, y, contentWidth, 24).fillAndStroke('#f1f5f9', '#cbd5e1');
      doc.strokeColor('#cbd5e1').lineWidth(0.5);
      doc.moveTo(contentLeft + colW[0], y).lineTo(contentLeft + colW[0], y + 24).stroke();
      doc.moveTo(contentLeft + colW[0] + colW[1], y).lineTo(contentLeft + colW[0] + colW[1], y + 24).stroke();

      drawText(doc, `TC No.: ${tcNoStr}`, contentLeft + 6, y + 7, 'Helvetica-Bold', 9, '#0f2b5c', { width: colW[0] - 12 });
      drawText(doc, `Register No.: ${regNoStr}`, contentLeft + colW[0] + 6, y + 7, 'Helvetica-Bold', 9, '#0f2b5c', { width: colW[1] - 12 });
      drawText(doc, `Admission No.: ${admNoStr}`, contentLeft + colW[0] + colW[1] + 6, y + 7, 'Helvetica-Bold', 9, '#0f2b5c', { width: colW[2] - 12 });
      y += 32;

      // 16 FIELDS TABLE
      const relComm = studentData.religion_community || '';
      const relParts = relComm.includes('/') ? relComm.split('/').map((p) => p.trim()) : [relComm];
      const religion = relParts[0] || 'N/A';
      const community = relParts[1] || 'N/A';

      const tcFields = [
        ['1.', 'Name of the Student', (studentData.name || '').toUpperCase()],
        ['2.', 'Gender', studentData.gender || 'Male'],
        ['3.', 'Name of the Parent / Guardian', studentData.father_mother_name || ''],
        ['4.', 'Nationality & Religion', `${studentData.nationality || 'Indian'} & ${religion}`],
        ['5.', 'Community & Caste', community],
        ['6.', 'Date of Birth', studentData.dob || ''],
        ['7.', 'Date of Birth in words', studentData.dob_words || ''],
        ['8.', 'Date of Admission', studentData.admission_date || ''],
        ['9.', 'Class in which the student was admitted (in words)', studentData.admission_class || studentData.department || ''],
        ['10.', 'Date on which the student actually left the College', tcData.issue_date || ''],
        ['11.', 'Class in which the student was studying at the time of leaving (in words)', `${studentData.department || ''} (${studentData.batch || ''})`],
        ['12.', 'Whether qualified for promotion to higher class', studentData.qualified_for_promotion || 'Yes, Qualified for Promotion'],
        ['13.', 'Medium of Instruction', studentData.medium_of_instruction || 'English'],
        ['14.', 'Reason for Leaving', studentData.reason_for_leaving || 'Course Completed'],
        ['15.', 'Date on which application for transfer certificate was made', studentData.tc_application_date || tcData.issue_date || ''],
        ['16.', 'Conduct & Character', studentData.conduct || 'Good'],
      ];

      const fCol = [28, 235, contentWidth - 263];
      const tableTop = y;

      tcFields.forEach(([num, label, val], idx) => {
        const labelHeight = measureTextHeight(doc, label, 'Helvetica-Bold', 9, { width: fCol[1] - 12 });
        const valText = String(val || 'N/A');
        const valBaseFont = idx === 6 ? 'Helvetica-Oblique' : 'Helvetica';
        const valHeight = measureTextHeight(doc, valText, valBaseFont, 9, { width: fCol[2] - 12 });
        const rowH = Math.max(24, Math.max(labelHeight, valHeight) + 11);

        const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
        doc.rect(contentLeft, y, contentWidth, rowH).fill(bg);
        doc.strokeColor('#cbd5e1').lineWidth(0.5).rect(contentLeft, y, contentWidth, rowH).stroke();
        doc.moveTo(contentLeft + fCol[0], y).lineTo(contentLeft + fCol[0], y + rowH).stroke();
        doc.moveTo(contentLeft + fCol[0] + fCol[1], y).lineTo(contentLeft + fCol[0] + fCol[1], y + rowH).stroke();

        doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f2b5c').text(num, contentLeft, y + (rowH - 9) / 2, {
          width: fCol[0],
          align: 'center',
        });
        drawText(doc, label, contentLeft + fCol[0] + 6, y + (rowH - labelHeight) / 2, 'Helvetica-Bold', 9, '#1e293b', {
          width: fCol[1] - 12,
        });

        drawText(
          doc,
          valText,
          contentLeft + fCol[0] + fCol[1] + 6,
          y + (rowH - valHeight) / 2,
          valBaseFont,
          9,
          idx === 6 ? '#475569' : '#0f172a',
          { width: fCol[2] - 12 }
        );

        y += rowH;
      });

      // Outer border for the fields table
      doc.strokeColor('#0f2b5c').lineWidth(1).rect(contentLeft, tableTop, contentWidth, y - tableTop).stroke();

      // FOOTER SECTION
      const footerY = Math.max(y + 30, doc.page.height - 140);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f2b5c').text(
        `Date: ${tcData.issue_date || ''}`,
        contentLeft + 4,
        footerY + 58,
        { width: 160 }
      );

      // QR Code (+ optional College Seal) centered
      const qrCenterX = contentLeft + contentWidth / 2;
      const sealPath = collegeSettings.seal_path;
      const hasSeal = Boolean(sealPath && fs.existsSync(sealPath));
      const qrX = hasSeal ? qrCenterX - 74 : qrCenterX - 35;
      const qrLabelX = hasSeal ? qrCenterX - 89 : qrCenterX - 50;

      if (qrImagePath && fs.existsSync(qrImagePath)) {
        try {
          doc.image(qrImagePath, qrX, footerY - 8, { width: 70, height: 70 });
          doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#0f2b5c').text('Scan to Verify', qrLabelX, footerY + 64, {
            width: 100,
            align: 'center',
          });
        } catch {
          doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f2b5c').text('[QR CODE]', qrLabelX, footerY + 30, {
            width: 100,
            align: 'center',
          });
        }
      }

      if (hasSeal) {
        try {
          doc.image(sealPath, qrCenterX + 8, footerY - 8, { fit: [72, 72], align: 'center', valign: 'center' });
        } catch {
          // Skip invalid seal image gracefully
        }
      }

      // Principal block (+ optional uploaded signature)
      const sigPath = collegeSettings.signature_path;
      const principalBlockX = contentLeft + contentWidth - 180;
      if (sigPath && fs.existsSync(sigPath)) {
        try {
          doc.image(sigPath, principalBlockX + 20, footerY + 14, { fit: [130, 40], align: 'center', valign: 'bottom' });
        } catch {
          // Skip invalid signature image gracefully
        }
      }
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f2b5c').text(
        'PRINCIPAL',
        principalBlockX,
        footerY + 58,
        { width: 170, align: 'center' }
      );

      // PAGE 2: UMIS No & Verified By table
      doc.addPage({ size: 'A4', margin: 35 });
      drawPageBorder(doc);

      const boxW = 270;
      const rowH2 = 45;
      const boxX = (pageWidth - boxW) / 2;
      const boxY = (doc.page.height - rowH2 * 2) / 2;

      doc.strokeColor('#0f2b5c').lineWidth(2).rect(boxX, boxY, boxW, rowH2 * 2).stroke();
      doc.strokeColor('#0f2b5c').lineWidth(1.5);
      doc.moveTo(boxX, boxY + rowH2).lineTo(boxX + boxW, boxY + rowH2).stroke();
      doc.moveTo(boxX + 130, boxY).lineTo(boxX + 130, boxY + rowH2 * 2).stroke();

      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f2b5c');
      doc.text('UMIS No:', boxX + 12, boxY + 17, { width: 110 });
      drawText(doc, studentData.umis_no || 'N/A', boxX + 138, boxY + 17, 'Helvetica-Bold', 10, '#2563eb', { width: 120, align: 'right' });

      doc.fillColor('#0f2b5c').text('Verified By:', boxX + 12, boxY + rowH2 + 17, { width: 110 });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
