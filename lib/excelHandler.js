import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { convertDateToWords, formatDateFigures, parseDate } from './dateUtils.js';
import { isValidXlsxMagicBytes, validateStudentFields } from './security.js';

const COLUMN_MAPPING = {
  register_number: 'register_no',
  register_no: 'register_no',
  reg_no: 'register_no',
  reg_num: 'register_no',
  admission_number: 'admission_no',
  admission_no: 'admission_no',
  adm_no: 'admission_no',
  student_name: 'name',
  name: 'name',
  'father/mother_name': 'father_mother_name',
  father_name: 'father_mother_name',
  parent_name: 'father_mother_name',
  gender: 'gender',
  sex: 'gender',
  date_of_birth: 'dob',
  dob: 'dob',
  birth_date: 'dob',
  nationality: 'nationality',
  'religion_&_community': 'religion_community',
  religion: 'religion_community',
  community: 'religion_community',
  identification_marks: 'identification_marks',
  admission_date: 'admission_date',
  date_of_admission: 'admission_date',
  admission_class: 'admission_class',
  department: 'department',
  dept: 'department',
  batch: 'batch',
  medium_of_instruction: 'medium_of_instruction',
  medium: 'medium_of_instruction',
  qualified_for_promotion: 'qualified_for_promotion',
  fees_paid: 'fees_paid',
  fee_concession: 'fee_concession',
  tc_application_date: 'tc_application_date',
  date_of_tc_application: 'tc_application_date',
  conduct: 'conduct',
  reason_for_leaving: 'reason_for_leaving',
  reason: 'reason_for_leaving',
  umis_no: 'umis_no',
  umis: 'umis_no',
  umis_number: 'umis_no',
  umis_num: 'umis_no',
};

function normalizeColName(col) {
  const clean = String(col || '').trim().toLowerCase().replace(/\s+/g, '_');
  return COLUMN_MAPPING[clean] || clean;
}

function unwrapCellValue(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val;
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('');
    }
    if ('result' in val && val.result !== undefined) {
      return val.result;
    }
    if ('text' in val && val.text !== undefined) {
      return val.text;
    }
    if ('error' in val) {
      return '';
    }
  }
  return val;
}

function cleanStr(val, fallback = '') {
  const unwrapped = unwrapCellValue(val);
  if (unwrapped === null || unwrapped === undefined) return fallback;
  const s = String(unwrapped).trim();
  if (!s || s.toLowerCase() === 'nan') return fallback;
  return s;
}

function isRowCompletelyBlank(rowValues) {
  return rowValues.every((v) => cleanStr(v) === '');
}

export async function parseAndValidateExcel(filePath, existingRegNumbers = new Set()) {
  if (!fs.existsSync(filePath)) {
    return { validRecords: null, invalidRecords: null, stats: { error: 'Uploaded Excel file could not be found.' } };
  }

  if (!isValidXlsxMagicBytes(filePath)) {
    return {
      validRecords: null,
      invalidRecords: null,
      stats: { error: 'Invalid or corrupted Excel file. Please upload a valid .xlsx workbook.' },
    };
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(filePath);
  } catch (err) {
    return {
      validRecords: null,
      invalidRecords: null,
      stats: { error: `Failed to read Excel file (corrupt or unsupported .xlsx): ${err.message}` },
    };
  }

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 1) {
    return { validRecords: null, invalidRecords: null, stats: { error: 'Excel file contains no sheets or rows.' } };
  }

  // Read header row (row 1)
  const headerRow = sheet.getRow(1);
  const headers = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const rawHeader = cleanStr(cell.value);
    if (rawHeader) {
      headers.push({ colNumber, key: normalizeColName(rawHeader) });
    }
  });

  if (headers.length === 0) {
    return { validRecords: null, invalidRecords: null, stats: { error: 'Excel file is missing header column names in row 1.' } };
  }

  const requiredCols = ['register_no', 'admission_no', 'name', 'dob', 'department', 'batch'];
  const presentKeys = new Set(headers.map((h) => h.key));
  const missingCols = requiredCols.filter((k) => !presentKeys.has(k));
  if (missingCols.length > 0) {
    const colLabels = {
      register_no: 'Register Number',
      admission_no: 'Admission Number',
      name: 'Student Name',
      dob: 'Date of Birth',
      department: 'Department',
      batch: 'Batch',
    };
    const missingNames = missingCols.map((k) => colLabels[k] || k).join(', ');
    return {
      validRecords: null,
      invalidRecords: null,
      stats: { error: `Excel template mismatch: missing required column(s): ${missingNames}.` },
    };
  }

  const validRecords = [];
  const invalidRecords = [];
  const seenExcelRegs = new Set();
  let totalNonBlank = 0;

  for (let r = 2; r <= sheet.rowCount; r++) {
    const wsRow = sheet.getRow(r);
    const cellValues = headers.map((h) => unwrapCellValue(wsRow.getCell(h.colNumber).value));
    if (isRowCompletelyBlank(cellValues)) {
      continue;
    }

    totalNonBlank += 1;
    const row = {};
    headers.forEach((h, idx) => {
      row[h.key] = cellValues[idx];
    });

    const errors = [];
    const regNo = cleanStr(row.register_no);
    const admNo = cleanStr(row.admission_no);
    const name = cleanStr(row.name);
    const dobRaw = unwrapCellValue(row.dob);
    const department = cleanStr(row.department);
    const batch = cleanStr(row.batch);

    if (!regNo) {
      errors.push('Missing Register Number');
    } else {
      if (seenExcelRegs.has(regNo)) {
        errors.push(`Duplicate Register No '${regNo}' inside Excel sheet`);
      } else if (existingRegNumbers.has(regNo)) {
        errors.push(`Register No '${regNo}' already exists in Database`);
      }
      seenExcelRegs.add(regNo);
    }

    if (!admNo) errors.push('Missing Admission Number');
    if (!name) errors.push('Missing Student Name');
    if (!department) errors.push('Missing Department');
    if (!batch) errors.push('Missing Batch');

    const parsedDob = parseDate(dobRaw);
    let dobFormatted;
    let dobInWords;
    if (!parsedDob) {
      const displayDob = cleanStr(dobRaw);
      errors.push(`Invalid Date of Birth format: '${displayDob}' (Expected DD/MM/YYYY or YYYY-MM-DD)`);
      dobFormatted = displayDob;
      dobInWords = '';
    } else {
      dobFormatted = formatDateFigures(parsedDob);
      dobInWords = convertDateToWords(parsedDob);
    }

    const rawAdmDate = cleanStr(row.admission_date);
    const admDateParsed = rawAdmDate ? parseDate(row.admission_date) : null;
    if (rawAdmDate && !admDateParsed) {
      errors.push(`Invalid Admission Date format: '${rawAdmDate}' (Expected DD/MM/YYYY or YYYY-MM-DD)`);
    }
    const admDateFmt = admDateParsed ? formatDateFigures(admDateParsed) : rawAdmDate;

    const rawAppDate = cleanStr(row.tc_application_date);
    const appDateParsed = rawAppDate ? parseDate(row.tc_application_date) : null;
    if (rawAppDate && !appDateParsed) {
      errors.push(`Invalid TC Application Date format: '${rawAppDate}' (Expected DD/MM/YYYY or YYYY-MM-DD)`);
    }
    const appDateFmt = appDateParsed ? formatDateFigures(appDateParsed) : rawAppDate;

    const rec = {
      excel_row: r,
      register_no: regNo,
      admission_no: admNo,
      name,
      father_mother_name: cleanStr(row.father_mother_name),
      gender: cleanStr(row.gender, 'Male'),
      dob: dobFormatted,
      dob_words: dobInWords,
      nationality: cleanStr(row.nationality, 'Indian'),
      religion_community: cleanStr(row.religion_community, 'Indian / OBC'),
      identification_marks: cleanStr(row.identification_marks),
      admission_date: admDateFmt,
      admission_class: cleanStr(row.admission_class, department ? `${department} - Year 1` : ''),
      department,
      batch,
      medium_of_instruction: cleanStr(row.medium_of_instruction, 'English'),
      qualified_for_promotion: cleanStr(row.qualified_for_promotion, 'Yes, Qualified for Promotion'),
      fees_paid: cleanStr(row.fees_paid, 'Yes, All Dues Cleared'),
      fee_concession: cleanStr(row.fee_concession, 'No'),
      tc_application_date: appDateFmt,
      conduct: cleanStr(row.conduct, 'Good'),
      reason_for_leaving: cleanStr(row.reason_for_leaving, 'Course Completed'),
      umis_no: cleanStr(row.umis_no),
      errors,
    };

    const lengthErrors = validateStudentFields(rec);
    if (lengthErrors.length > 0) {
      errors.push(...lengthErrors);
    }

    if (errors.length > 0) {
      invalidRecords.push(rec);
    } else {
      validRecords.push(rec);
    }
  }

  return {
    validRecords,
    invalidRecords,
    stats: {
      total: totalNonBlank,
      valid_count: validRecords.length,
      invalid_count: invalidRecords.length,
    },
  };
}

export async function createSampleExcelTemplate(outputPath) {
  const columns = [
    'Register Number',
    'Admission Number',
    'Student Name',
    'Father/Mother Name',
    'Gender',
    'Date of Birth',
    'Nationality',
    'Religion & Community',
    'Identification Marks',
    'Admission Date',
    'Admission Class',
    'Department',
    'Batch',
    'Medium of Instruction',
    'Qualified for Promotion',
    'Fees Paid',
    'Fee Concession',
    'TC Application Date',
    'Conduct',
    'Reason for Leaving',
    'UMIS No',
  ];

  const sampleRows = [
    [
      '312421104001', 'ADM-2021-001', 'ARUN KUMAR R', 'RAMESH KUMAR S', 'Male', '15/08/2003',
      'Indian', 'Hindu / BC', '1. A mole on the right cheek\n2. A scar on left forearm', '01/08/2021',
      'B.E. Computer Science & Engineering', 'Computer Science & Engineering', '2021-2025',
      'English', 'Yes, Higher Studies', 'Yes, All Dues Cleared', 'No', '10/05/2025',
      'Good', 'Course Completed', 'UMIS-2021-001',
    ],
    [
      '312421104002', 'ADM-2021-002', 'PRIYA SHARMA', 'SURESH SHARMA', 'Female', '22/11/2002',
      'Indian', 'Hindu / OC', '1. A scar near right eye\n2. A mole on chin', '01/08/2021',
      'B.E. Computer Science & Engineering', 'Computer Science & Engineering', '2021-2025',
      'English', 'Yes, Higher Studies', 'Yes, All Dues Cleared', 'No', '12/05/2025',
      'Exemplary', 'Course Completed', 'UMIS-2021-002',
    ],
    [
      '312421106015', 'ADM-2021-045', 'MOHAMMED AFZAL', 'ABDUL RAHIM', 'Male', '04/03/2003',
      'Indian', 'Islam / BCM', '1. A birthmark on right neck\n2. A scar on right index finger', '05/08/2021',
      'B.E. Electronics & Communication', 'Electronics & Communication', '2021-2025',
      'English', 'Yes, Higher Studies', 'Yes, All Dues Cleared', 'Yes', '15/05/2025',
      'Good', 'Course Completed', 'UMIS-2021-045',
    ],
    [
      '312421114030', 'ADM-2021-088', 'SNEHA REDDY', 'VENKAT REDDY', 'Female', '18/09/2003',
      'Indian', 'Hindu / OC', '1. A mole on left collarbone\n2. A scar on left knee', '10/08/2021',
      'B.E. Mechanical Engineering', 'Mechanical Engineering', '2021-2025',
      'English', 'Yes, Higher Studies', 'Yes, All Dues Cleared', 'No', '18/05/2025',
      'Good', 'Course Completed', 'UMIS-2021-088',
    ],
    [
      '312421205012', 'ADM-2021-120', 'KAVITHA ANAND', 'ANANDAN K', 'Female', '30/01/2004',
      'Indian', 'Hindu / SC', '1. A mole on right shoulder\n2. A scar on chin', '12/08/2021',
      'B.Tech Information Technology', 'Information Technology', '2021-2025',
      'English', 'Yes, Higher Studies', 'Yes, All Dues Cleared', 'Yes', '20/05/2025',
      'Good', 'Course Completed', 'UMIS-2021-120',
    ],
  ];

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Students');
  ws.addRow(columns);
  ws.getRow(1).font = { bold: true };
  for (const row of sampleRows) {
    ws.addRow(row);
  }
  columns.forEach((col, i) => {
    ws.getColumn(i + 1).width = Math.max(16, col.length + 4);
  });
  await wb.xlsx.writeFile(outputPath);
  return outputPath;
}
