import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';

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

      if (logoPath && fs.existsSync(logoPath)) {
        try {
          doc.image(logoPath, contentLeft + 4, y + 2, { fit: [62, 62], align: 'center', valign: 'center' });
          textX = contentLeft + 74;
          textWidth = contentWidth - 74;
        } catch {
          // Skip invalid logo image gracefully
        }
      }

      const collegeName = (collegeSettings.college_name || 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE').toUpperCase();
      doc.font('Helvetica-Bold').fontSize(15).fillColor('#0f2b5c').text(collegeName, textX, y, { width: textWidth, align: 'center' });
      y = doc.y + 2;

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#334155').text(
        collegeSettings.affiliation || 'Affiliated to Anna University | Approved by AICTE',
        textX,
        y,
        { width: textWidth, align: 'center' }
      );
      y = doc.y + 2;

      doc.font('Helvetica').fontSize(8).fillColor('#475569').text(
        collegeSettings.address || '123 University Road, Knowledge City, Chennai - 600028',
        textX,
        y,
        { width: textWidth, align: 'center' }
      );
      y = doc.y + 1;

      doc.text(
        `Ph: ${collegeSettings.phone || '+91 44 2847 9000'} | Email: ${collegeSettings.email || 'tc@gits.edu.in'} | Web: ${collegeSettings.website || 'www.gits.edu.in'}`,
        textX,
        y,
        { width: textWidth, align: 'center' }
      );

      y = Math.max(doc.y + 10, 112);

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

      doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f2b5c');
      doc.text(`TC No.: ${tcNoStr}`, contentLeft + 6, y + 7, { width: colW[0] - 12 });
      doc.text(`Register No.: ${regNoStr}`, contentLeft + colW[0] + 6, y + 7, { width: colW[1] - 12 });
      doc.text(`Admission No.: ${admNoStr}`, contentLeft + colW[0] + colW[1] + 6, y + 7, { width: colW[2] - 12 });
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
        const labelHeight = doc.font('Helvetica-Bold').fontSize(9).heightOfString(label, { width: fCol[1] - 10 });
        const valText = String(val || 'N/A');
        const valHeight = doc.font('Helvetica').fontSize(9).heightOfString(valText, { width: fCol[2] - 10 });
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
        doc.font('Helvetica-Bold').fontSize(9).fillColor('#1e293b').text(label, contentLeft + fCol[0] + 6, y + (rowH - labelHeight) / 2, {
          width: fCol[1] - 12,
        });

        if (idx === 6) {
          doc.font('Helvetica-Oblique').fontSize(9).fillColor('#475569').text(valText, contentLeft + fCol[0] + fCol[1] + 6, y + (rowH - valHeight) / 2, {
            width: fCol[2] - 12,
          });
        } else {
          doc.font('Helvetica').fontSize(9).fillColor('#0f172a').text(valText, contentLeft + fCol[0] + fCol[1] + 6, y + (rowH - valHeight) / 2, {
            width: fCol[2] - 12,
          });
        }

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

      // QR Code centered
      const qrCenterX = contentLeft + contentWidth / 2;
      if (qrImagePath && fs.existsSync(qrImagePath)) {
        try {
          doc.image(qrImagePath, qrCenterX - 35, footerY - 8, { width: 70, height: 70 });
          doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#0f2b5c').text('Scan to Verify', qrCenterX - 50, footerY + 64, {
            width: 100,
            align: 'center',
          });
        } catch {
          doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f2b5c').text('[QR CODE]', qrCenterX - 50, footerY + 30, {
            width: 100,
            align: 'center',
          });
        }
      }

      // Principal block
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f2b5c').text(
        'PRINCIPAL',
        contentLeft + contentWidth - 180,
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
      doc.fillColor('#2563eb').text(studentData.umis_no || 'N/A', boxX + 138, boxY + 17, { width: 120, align: 'right' });

      doc.fillColor('#0f2b5c').text('Verified By:', boxX + 12, boxY + rowH2 + 17, { width: 110 });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
