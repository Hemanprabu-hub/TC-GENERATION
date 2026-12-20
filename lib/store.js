import bcrypt from 'bcryptjs';

// In-memory store (migrated from SQLAlchemy/SQLite per AI Studio Web Migration guidelines)
let nextAdminId = 1;
let nextStudentId = 1;
let nextTcId = 1;
let nextLogId = 1;

export const admins = [];
export const students = [];
export const transferCertificates = [];
export const activityLogs = [];

export const collegeSettings = {
  id: 1,
  college_name: 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE',
  college_code: 'GITS-1042',
  affiliation: 'Affiliated to Anna University | Approved by AICTE, New Delhi',
  address: '123 University Campus Road, Knowledge City, Chennai - 600028',
  phone: '+91 44 2847 9000 / +91 98765 43210',
  email: 'info@gits.edu.in | tc@gits.edu.in',
  website: 'www.gits.edu.in',
  principal_name: 'Dr. R. K. Varma, M.E., Ph.D.',
  tc_prefix: 'TC/2026/',
  tc_counter: 1,
  logo_filename: 'default_logo.png',
  seal_filename: null,
  signature_filename: null,
  gdrive_folder_id: '',
  gdrive_enabled: false,
  gdrive_access_token: '',
};

export function seedInitialData() {
  if (admins.length === 0) {
    admins.push({
      id: nextAdminId++,
      username: 'tcadmin',
      password_hash: bcrypt.hashSync('tcadmin2026', 10),
      full_name: 'System Administrator',
      email: 'admin@gits.edu.in',
      created_at: new Date(),
    });
  }

  if (students.length === 0) {
    const sampleStudents = [
      {
        register_no: '312421104001',
        admission_no: 'ADM-2021-001',
        name: 'ARUN KUMAR R',
        father_mother_name: 'RAMESH KUMAR S',
        gender: 'Male',
        dob: '15/08/2003',
        dob_words: 'Fifteenth August Two Thousand Three',
        nationality: 'Indian',
        religion_community: 'Hindu / BC',
        identification_marks: '1. A mole on right cheek\n2. A scar on left forearm',
        admission_date: '01/08/2021',
        admission_class: 'B.E. Computer Science & Engineering',
        department: 'Computer Science & Engineering',
        batch: '2021-2025',
        medium_of_instruction: 'English',
        qualified_for_promotion: 'Yes, Higher Studies',
        fees_paid: 'Yes, All Dues Cleared',
        fee_concession: 'No',
        tc_application_date: '10/05/2025',
        conduct: 'Good',
        reason_for_leaving: 'Course Completed',
        umis_no: 'UMIS-2021-001',
      },
      {
        register_no: '312421104002',
        admission_no: 'ADM-2021-002',
        name: 'PRIYA SHARMA',
        father_mother_name: 'SURESH SHARMA',
        gender: 'Female',
        dob: '22/11/2002',
        dob_words: 'Twenty-Second November Two Thousand Two',
        nationality: 'Indian',
        religion_community: 'Hindu / OC',
        identification_marks: '1. A scar near right eye\n2. A mole on chin',
        admission_date: '01/08/2021',
        admission_class: 'B.E. Computer Science & Engineering',
        department: 'Computer Science & Engineering',
        batch: '2021-2025',
        medium_of_instruction: 'English',
        qualified_for_promotion: 'Yes, Higher Studies',
        fees_paid: 'Yes, All Dues Cleared',
        fee_concession: 'No',
        tc_application_date: '12/05/2025',
        conduct: 'Exemplary',
        reason_for_leaving: 'Course Completed',
        umis_no: 'UMIS-2021-002',
      },
      {
        register_no: '312421106015',
        admission_no: 'ADM-2021-045',
        name: 'MOHAMMED AFZAL',
        father_mother_name: 'ABDUL RAHIM',
        gender: 'Male',
        dob: '04/03/2003',
        dob_words: 'Fourth March Two Thousand Three',
        nationality: 'Indian',
        religion_community: 'Islam / BCM',
        identification_marks: '1. A birthmark on right neck\n2. A scar on right index finger',
        admission_date: '05/08/2021',
        admission_class: 'B.E. Electronics & Communication',
        department: 'Electronics & Communication',
        batch: '2021-2025',
        medium_of_instruction: 'English',
        qualified_for_promotion: 'Yes, Higher Studies',
        fees_paid: 'Yes, All Dues Cleared',
        fee_concession: 'Yes',
        tc_application_date: '15/05/2025',
        conduct: 'Good',
        reason_for_leaving: 'Course Completed',
        umis_no: 'UMIS-2021-045',
      },
      {
        register_no: '312421114030',
        admission_no: 'ADM-2021-088',
        name: 'SNEHA REDDY',
        father_mother_name: 'VENKAT REDDY',
        gender: 'Female',
        dob: '18/09/2003',
        dob_words: 'Eighteenth September Two Thousand Three',
        nationality: 'Indian',
        religion_community: 'Hindu / OC',
        identification_marks: '1. A mole on left collarbone\n2. A scar on left knee',
        admission_date: '10/08/2021',
        admission_class: 'B.E. Mechanical Engineering',
        department: 'Mechanical Engineering',
        batch: '2021-2025',
        medium_of_instruction: 'English',
        qualified_for_promotion: 'Yes, Higher Studies',
        fees_paid: 'Yes, All Dues Cleared',
        fee_concession: 'No',
        tc_application_date: '18/05/2025',
        conduct: 'Good',
        reason_for_leaving: 'Course Completed',
        umis_no: 'UMIS-2021-088',
      },
      {
        register_no: '312421205012',
        admission_no: 'ADM-2021-120',
        name: 'KAVITHA ANAND',
        father_mother_name: 'ANANDAN K',
        gender: 'Female',
        dob: '30/01/2004',
        dob_words: 'Thirtieth January Two Thousand Four',
        nationality: 'Indian',
        religion_community: 'Hindu / SC',
        identification_marks: '1. A mole on right shoulder\n2. A scar on chin',
        admission_date: '12/08/2021',
        admission_class: 'B.Tech Information Technology',
        department: 'Information Technology',
        batch: '2021-2025',
        medium_of_instruction: 'English',
        qualified_for_promotion: 'Yes, Higher Studies',
        fees_paid: 'Yes, All Dues Cleared',
        fee_concession: 'Yes',
        tc_application_date: '20/05/2025',
        conduct: 'Good',
        reason_for_leaving: 'Course Completed',
        umis_no: 'UMIS-2021-120',
      },
    ];

    for (const s of sampleStudents) {
      createStudent(s);
    }
  }
}

export function findAdminByUsername(username) {
  const normalized = String(username || '').trim().toLowerCase();
  return admins.find((a) => a.username.toLowerCase() === normalized) || null;
}

export function verifyPassword(plain, hash) {
  return bcrypt.compareSync(plain, hash);
}

export function createStudent(data) {
  const now = new Date();
  const student = {
    id: nextStudentId++,
    register_no: String(data.register_no || '').trim(),
    admission_no: String(data.admission_no || '').trim(),
    name: String(data.name || '').trim(),
    father_mother_name: data.father_mother_name || '',
    nationality: data.nationality || 'Indian',
    religion_community: data.religion_community || 'Indian / OBC',
    gender: data.gender || 'Male',
    dob: data.dob || '',
    dob_words: data.dob_words || '',
    identification_marks: data.identification_marks || '',
    admission_date: data.admission_date || '',
    admission_class: data.admission_class || '',
    department: String(data.department || '').trim(),
    batch: String(data.batch || '').trim(),
    medium_of_instruction: data.medium_of_instruction || 'English',
    qualified_for_promotion: data.qualified_for_promotion || 'Yes, Qualified for Promotion',
    fees_paid: data.fees_paid || 'Yes, All Dues Cleared',
    fee_concession: data.fee_concession || 'No',
    tc_application_date: data.tc_application_date || '',
    conduct: data.conduct || 'Good',
    reason_for_leaving: data.reason_for_leaving || 'Course Completed',
    umis_no: data.umis_no || '',
    created_at: now,
    updated_at: now,
  };
  students.push(student);
  return student;
}

export function getStudentById(id) {
  const numId = Number(id);
  return students.find((s) => s.id === numId) || null;
}

export function getStudentByRegisterNo(regNo) {
  return students.find((s) => s.register_no === regNo) || null;
}

export function getStudentTcs(studentId) {
  return transferCertificates.filter((tc) => tc.student_id === Number(studentId));
}

export function studentToDict(student) {
  return {
    id: student.id,
    register_no: student.register_no,
    admission_no: student.admission_no,
    name: student.name,
    father_mother_name: student.father_mother_name || '',
    nationality: student.nationality || 'Indian',
    religion_community: student.religion_community || '',
    gender: student.gender || '',
    dob: student.dob || '',
    dob_words: student.dob_words || '',
    identification_marks: student.identification_marks || '',
    admission_date: student.admission_date || '',
    admission_class: student.admission_class || '',
    department: student.department || '',
    batch: student.batch || '',
    medium_of_instruction: student.medium_of_instruction || 'English',
    qualified_for_promotion: student.qualified_for_promotion || 'Yes, Qualified',
    fees_paid: student.fees_paid || 'Yes, Cleared',
    fee_concession: student.fee_concession || 'No',
    tc_application_date: student.tc_application_date || '',
    conduct: student.conduct || 'Good',
    reason_for_leaving: student.reason_for_leaving || 'Course Completed',
    umis_no: student.umis_no || '',
    tc_generated: getStudentTcs(student.id).length > 0,
  };
}

export function deleteStudentById(id) {
  const numId = Number(id);
  const idx = students.findIndex((s) => s.id === numId);
  if (idx === -1) return null;
  const [removed] = students.splice(idx, 1);
  // Cascade delete TCs belonging to this student
  for (let i = transferCertificates.length - 1; i >= 0; i--) {
    if (transferCertificates[i].student_id === numId) {
      transferCertificates.splice(i, 1);
    }
  }
  return removed;
}

export function createTc(data) {
  const tc = {
    id: nextTcId++,
    tc_number: data.tc_number,
    student_id: Number(data.student_id),
    issue_date: data.issue_date,
    qr_code_filename: data.qr_code_filename || null,
    pdf_filename: data.pdf_filename || null,
    generated_by: data.generated_by || 'Admin',
    generated_at: new Date(),
    status: data.status || 'Active',
    verification_hash: data.verification_hash || null,
  };
  transferCertificates.push(tc);
  return tc;
}

export function getTcById(id) {
  const numId = Number(id);
  return transferCertificates.find((t) => t.id === numId) || null;
}

export function getTcByNumber(tcNumber) {
  return transferCertificates.find((t) => t.tc_number === tcNumber) || null;
}

export function deleteTcById(id) {
  const numId = Number(id);
  const idx = transferCertificates.findIndex((t) => t.id === numId);
  if (idx === -1) return null;
  const [removed] = transferCertificates.splice(idx, 1);
  return removed;
}

export function getNextTcNumber() {
  const prefix = collegeSettings.tc_prefix || 'TC/2026/';
  const counter = collegeSettings.tc_counter || 1;
  return `${prefix}${String(counter).padStart(4, '0')}`;
}

export function logActivity(user, action, details = '') {
  activityLogs.push({
    id: nextLogId++,
    user: user || 'System',
    action,
    details,
    timestamp: new Date(),
  });
}

export function getRecentActivities(limit = 8) {
  return [...activityLogs].sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
}

export function getRecentTcs(limit = 5) {
  return [...transferCertificates]
    .sort((a, b) => b.generated_at - a.generated_at)
    .slice(0, limit)
    .map((tc) => ({ ...tc, student: getStudentById(tc.student_id) }))
    .filter((tc) => tc.student);
}

export function getDepartmentStats() {
  const counts = new Map();
  for (const s of students) {
    const dept = s.department || 'Unassigned';
    counts.set(dept, (counts.get(dept) || 0) + 1);
  }
  return {
    labels: Array.from(counts.keys()),
    counts: Array.from(counts.values()),
  };
}
