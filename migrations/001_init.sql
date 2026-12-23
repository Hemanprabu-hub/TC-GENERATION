-- Safe, idempotent PostgreSQL schema migration for Smart TC Generator (Neon / PostgreSQL)
-- Never drops tables or deletes existing student records.

CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  username VARCHAR(80) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(120) NOT NULL DEFAULT 'Admin Staff',
  email VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY,
  register_no VARCHAR(50) UNIQUE NOT NULL,
  admission_no VARCHAR(50) NOT NULL,
  name VARCHAR(150) NOT NULL,
  father_mother_name VARCHAR(150),
  nationality VARCHAR(50) DEFAULT 'Indian',
  religion_community VARCHAR(100) DEFAULT 'Indian / OBC',
  gender VARCHAR(20) DEFAULT 'Male',
  dob VARCHAR(20) NOT NULL,
  dob_words VARCHAR(200),
  identification_marks TEXT,
  admission_date VARCHAR(20),
  admission_class VARCHAR(100),
  department VARCHAR(100) NOT NULL,
  batch VARCHAR(50) NOT NULL,
  medium_of_instruction VARCHAR(50) DEFAULT 'English',
  qualified_for_promotion VARCHAR(100) DEFAULT 'Yes, Qualified for Promotion',
  fees_paid VARCHAR(100) DEFAULT 'Yes, All Dues Cleared',
  fee_concession VARCHAR(50) DEFAULT 'No',
  tc_application_date VARCHAR(20),
  conduct VARCHAR(100) DEFAULT 'Good',
  reason_for_leaving VARCHAR(200) DEFAULT 'Course Completed',
  umis_no VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_students_register_no ON students (register_no);
CREATE INDEX IF NOT EXISTS idx_students_admission_no ON students (admission_no);
CREATE INDEX IF NOT EXISTS idx_students_department ON students (department);
CREATE INDEX IF NOT EXISTS idx_students_batch ON students (batch);

CREATE TABLE IF NOT EXISTS transfer_certificates (
  id SERIAL PRIMARY KEY,
  tc_number VARCHAR(50) UNIQUE NOT NULL,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  issue_date VARCHAR(20) NOT NULL,
  qr_code_filename VARCHAR(150),
  pdf_filename VARCHAR(150),
  generated_by VARCHAR(100) DEFAULT 'Admin',
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(20) DEFAULT 'Active',
  verification_hash VARCHAR(64)
);

CREATE INDEX IF NOT EXISTS idx_tcs_tc_number ON transfer_certificates (tc_number);
CREATE INDEX IF NOT EXISTS idx_tcs_student_id ON transfer_certificates (student_id);

CREATE TABLE IF NOT EXISTS college_settings (
  id SERIAL PRIMARY KEY,
  college_name VARCHAR(200) NOT NULL DEFAULT 'GLOBAL INSTITUTE OF TECHNOLOGY & SCIENCE',
  college_code VARCHAR(50) DEFAULT 'GITS-1042',
  affiliation VARCHAR(200) DEFAULT 'Affiliated to Anna University | Approved by AICTE, New Delhi',
  address TEXT DEFAULT '123 University Campus Road, Knowledge City, Chennai - 600028',
  phone VARCHAR(50) DEFAULT '+91 44 2847 9000 / +91 98765 43210',
  email VARCHAR(100) DEFAULT 'info@gits.edu.in | tc@gits.edu.in',
  website VARCHAR(100) DEFAULT 'www.gits.edu.in',
  principal_name VARCHAR(100) DEFAULT 'Dr. R. K. Varma, M.E., Ph.D.',
  tc_prefix VARCHAR(20) DEFAULT 'TC/2026/',
  tc_counter INTEGER DEFAULT 1,
  logo_filename VARCHAR(150),
  seal_filename VARCHAR(150),
  signature_filename VARCHAR(150),
  gdrive_folder_id VARCHAR(150),
  gdrive_enabled BOOLEAN DEFAULT FALSE,
  gdrive_access_token TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id SERIAL PRIMARY KEY,
  "user" VARCHAR(100) NOT NULL,
  action VARCHAR(100) NOT NULL,
  details TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Persistent Express session store table (compatible with connect-pg-simple)
CREATE TABLE IF NOT EXISTS "session" (
  "sid" VARCHAR NOT NULL COLLATE "default" PRIMARY KEY,
  "sess" JSON NOT NULL,
  "expire" TIMESTAMP(6) NOT NULL
);

CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");

-- Additive column safety checks for pre-existing deployments created by Flask SQLAlchemy
ALTER TABLE college_settings ADD COLUMN IF NOT EXISTS gdrive_folder_id VARCHAR(150);
ALTER TABLE college_settings ADD COLUMN IF NOT EXISTS gdrive_enabled BOOLEAN DEFAULT FALSE;
ALTER TABLE college_settings ADD COLUMN IF NOT EXISTS gdrive_access_token TEXT;
ALTER TABLE college_settings ADD COLUMN IF NOT EXISTS seal_filename VARCHAR(150);
ALTER TABLE college_settings ADD COLUMN IF NOT EXISTS signature_filename VARCHAR(150);
ALTER TABLE college_settings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE students ADD COLUMN IF NOT EXISTS umis_no VARCHAR(50);
ALTER TABLE transfer_certificates ALTER COLUMN qr_code_filename TYPE VARCHAR(150);
ALTER TABLE transfer_certificates ALTER COLUMN pdf_filename TYPE VARCHAR(150);
ALTER TABLE college_settings ALTER COLUMN logo_filename TYPE VARCHAR(150);
