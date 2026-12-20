import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { convertDateToWords, formatDateFigures, parseDate } from './dateUtils.js';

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
  conduct: 'conduct',
  reason_for_leaving: 'reason_for_leaving',
  reason: 'reason_for_leaving',
  umis_no: 'umis_no',
  umis: 'umis_no',
  umis_number: 'umis_no',
  umis_num: 'umis_no',
};

function normalizeColName(col) {
  const clean = String(col).trim().toLowerCase().replace(/\s+/g, '_');
  return COLUMN_MAPPING[clean] || clean;
}

function cleanStr(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'nan') return fallback;
  return s;
}

export function parseAndValidateExcel(filePath, existingRegNumbers = new Set()) {
  let workbook;
  try {
    const buffer = fs.readFileSync(filePath);
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  } catch (err) {
    return { validRecords: null, invalidRecords: null, stats: { error: `Failed to read Excel file: ${err.message}` } };
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return { validRecords: null, invalidRecords: null, stats: { error: 'Excel file contains no sheets.' } };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  const validRecords = [];
  const invalidRecords = [];
  const seenExcelRegs = new Set();

  rawRows.forEach((rawRow, index) => {
    const excelRow = index + 2; // Row 2 after header
    const row = {};
    for (const [k, v] of Object.entries(rawRow)) {
      row[normalizeColName(k)] = v;
    }

    const errors = [];
    const regNo = cleanStr(row.register_no);
    const admNo = cleanStr(row.admission_no);
    const name = cleanStr(row.name);
    const dobRaw = row.dob ?? '';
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
      errors.push(`Invalid Date of Birth format: '${dobRaw}' (Expected DD/MM/YYYY or YYYY-MM-DD)`);
      dobFormatted = String(dobRaw ?? '');
      dobInWords = '';
    } else {
      dobFormatted = formatDateFigures(parsedDob);
      dobInWords = convertDateToWords(parsedDob);
    }

    const admDateParsed = parseDate(row.admission_date);
    const admDateFmt = admDateParsed ? formatDateFigures(admDateParsed) : cleanStr(row.admission_date);

    const appDateParsed = parseDate(row.tc_application_date);
    const appDateFmt = appDateParsed ? formatDateFigures(appDateParsed) : cleanStr(row.tc_application_date);

    const rec = {
      excel_row: excelRow,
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
      admission_class: cleanStr(row.admission_class, `${department} - Year 1`),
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

    if (errors.length > 0) {
      invalidRecords.push(rec);
    } else {
      validRecords.push(rec);
    }
  });

  const stats = {
    total: rawRows.length,
    valid_count: validRecords.length,
    invalid_count: invalidRecords.length,
  };

  return { validRecords, invalidRecords, stats };
}

export function createSampleExcelTemplate(outputPath) {
  const sampleData = [
    {
      'Register Number': '312421104001',
      'Admission Number': 'ADM-2021-001',
      'Student Name': 'ARUN KUMAR R',
      'Father/Mother Name': 'RAMESH KUMAR S',
      Gender: 'Male',
      'Date of Birth': '15/08/2003',
      Nationality: 'Indian',
      'Religion & Community': 'Hindu / BC',
      'Identification Marks': '1. A mole on the right cheek\n2. A scar on left forearm',
      'Admission Date': '01/08/2021',
      'Admission Class': 'B.E. Computer Science & Engineering',
      Department: 'Computer Science & Engineering',
      Batch: '2021-2025',
      'Medium of Instruction': 'English',
      'Qualified for Promotion': 'Yes, Higher Studies',
      'Fees Paid': 'Yes, All Dues Cleared',
      'Fee Concession': 'No',
      'TC Application Date': '10/05/2025',
      Conduct: 'Good',
      'Reason for Leaving': 'Course Completed',
      'UMIS No': 'UMIS-2021-001',
    },
    {
      'Register Number': '312421104002',
      'Admission Number': 'ADM-2021-002',
      'Student Name': 'PRIYA SHARMA',
      'Father/Mother Name': 'SURESH SHARMA',
      Gender: 'Female',
      'Date of Birth': '22/11/2002',
      Nationality: 'Indian',
      'Religion & Community': 'Hindu / OC',
      'Identification Marks': '1. A scar near right eye\n2. A mole on chin',
      'Admission Date': '01/08/2021',
      'Admission Class': 'B.E. Computer Science & Engineering',
      Department: 'Computer Science & Engineering',
      Batch: '2021-2025',
      'Medium of Instruction': 'English',
      'Qualified for Promotion': 'Yes, Higher Studies',
      'Fees Paid': 'Yes, All Dues Cleared',
      'Fee Concession': 'No',
      'TC Application Date': '12/05/2025',
      Conduct: 'Exemplary',
      'Reason for Leaving': 'Course Completed',
      'UMIS No': 'UMIS-2021-002',
    },
    {
      'Register Number': '312421106015',
      'Admission Number': 'ADM-2021-045',
      'Student Name': 'MOHAMMED AFZAL',
      'Father/Mother Name': 'ABDUL RAHIM',
      Gender: 'Male',
      'Date of Birth': '04/03/2003',
      Nationality: 'Indian',
      'Religion & Community': 'Islam / BCM',
      'Identification Marks': '1. A birthmark on right neck\n2. A scar on right index finger',
      'Admission Date': '05/08/2021',
      'Admission Class': 'B.E. Electronics & Communication',
      Department: 'Electronics & Communication',
      Batch: '2021-2025',
      'Medium of Instruction': 'English',
      'Qualified for Promotion': 'Yes, Higher Studies',
      'Fees Paid': 'Yes, All Dues Cleared',
      'Fee Concession': 'Yes',
      'TC Application Date': '15/05/2025',
      Conduct: 'Good',
      'Reason for Leaving': 'Course Completed',
      'UMIS No': 'UMIS-2021-045',
    },
    {
      'Register Number': '312421114030',
      'Admission Number': 'ADM-2021-088',
      'Student Name': 'SNEHA REDDY',
      'Father/Mother Name': 'VENKAT REDDY',
      Gender: 'Female',
      'Date of Birth': '18/09/2003',
      Nationality: 'Indian',
      'Religion & Community': 'Hindu / OC',
      'Identification Marks': '1. A mole on left collarbone\n2. A scar on left knee',
      'Admission Date': '10/08/2021',
      'Admission Class': 'B.E. Mechanical Engineering',
      Department: 'Mechanical Engineering',
      Batch: '2021-2025',
      'Medium of Instruction': 'English',
      'Qualified for Promotion': 'Yes, Higher Studies',
      'Fees Paid': 'Yes, All Dues Cleared',
      'Fee Concession': 'No',
      'TC Application Date': '18/05/2025',
      Conduct: 'Good',
      'Reason for Leaving': 'Course Completed',
      'UMIS No': 'UMIS-2021-088',
    },
    {
      'Register Number': '312421205012',
      'Admission Number': 'ADM-2021-120',
      'Student Name': 'KAVITHA ANAND',
      'Father/Mother Name': 'ANANDAN K',
      Gender: 'Female',
      'Date of Birth': '30/01/2004',
      Nationality: 'Indian',
      'Religion & Community': 'Hindu / SC',
      'Identification Marks': '1. A mole on right shoulder\n2. A scar on chin',
      'Admission Date': '12/08/2021',
      'Admission Class': 'B.Tech Information Technology',
      Department: 'Information Technology',
      Batch: '2021-2025',
      'Medium of Instruction': 'English',
      'Qualified for Promotion': 'Yes, Higher Studies',
      'Fees Paid': 'Yes, All Dues Cleared',
      'Fee Concession': 'Yes',
      'TC Application Date': '20/05/2025',
      Conduct: 'Good',
      'Reason for Leaving': 'Course Completed',
      'UMIS No': 'UMIS-2021-120',
    },
  ];

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleData);
  XLSX.utils.book_append_sheet(wb, ws, 'Students');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  fs.writeFileSync(outputPath, buf);
  return outputPath;
}
