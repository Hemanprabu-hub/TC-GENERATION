const DAY_WORDS = {
  1: 'First', 2: 'Second', 3: 'Third', 4: 'Fourth', 5: 'Fifth',
  6: 'Sixth', 7: 'Seventh', 8: 'Eighth', 9: 'Ninth', 10: 'Tenth',
  11: 'Eleventh', 12: 'Twelfth', 13: 'Thirteenth', 14: 'Fourteenth', 15: 'Fifteenth',
  16: 'Sixteenth', 17: 'Seventeenth', 18: 'Eighteenth', 19: 'Nineteenth', 20: 'Twentieth',
  21: 'Twenty-First', 22: 'Twenty-Second', 23: 'Twenty-Third', 24: 'Twenty-Fourth', 25: 'Twenty-Fifth',
  26: 'Twenty-Sixth', 27: 'Twenty-Seventh', 28: 'Twenty-Eighth', 29: 'Twenty-Ninth', 30: 'Thirtieth',
  31: 'Thirty-First',
};

const MONTH_NAMES = {
  1: 'January', 2: 'February', 3: 'March', 4: 'April',
  5: 'May', 6: 'June', 7: 'July', 8: 'August',
  9: 'September', 10: 'October', 11: 'November', 12: 'December',
};

const MONTH_ABBR = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

export function numToWords(n) {
  if (n === 0) return 'Zero';
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + ONES[n % 10] : '');
  if (n < 1000) {
    return ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 !== 0 ? ' and ' + numToWords(n % 100) : '');
  }
  if (n < 10000) {
    const thousands = Math.floor(n / 1000);
    const remainder = n % 1000;
    if (remainder === 0) return ONES[thousands] + ' Thousand';
    if (remainder < 100) return ONES[thousands] + ' Thousand and ' + numToWords(remainder);
    return ONES[thousands] + ' Thousand ' + numToWords(remainder);
  }
  return String(n);
}

export function convertYearToWords(year) {
  if (year >= 2000 && year <= 2099) {
    const rem = year - 2000;
    if (rem === 0) return 'Two Thousand';
    return `Two Thousand ${numToWords(rem)}`;
  }
  if (year >= 1900 && year <= 1999) {
    const rem = year - 1900;
    if (rem === 0) return 'Nineteen Hundred';
    return `Nineteen ${numToWords(rem)}`;
  }
  return numToWords(year);
}

function makeValidDate(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1000 || y > 9999) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
    return dt;
  }
  return null;
}

export function parseDate(dateVal) {
  if (dateVal === null || dateVal === undefined) return null;
  if (dateVal instanceof Date && !Number.isNaN(dateVal.getTime())) {
    return new Date(Date.UTC(dateVal.getFullYear(), dateVal.getMonth(), dateVal.getDate()));
  }
  if (typeof dateVal === 'number' && Number.isFinite(dateVal)) {
    // Handle Excel serial dates
    const excelEpoch = Date.UTC(1899, 11, 30);
    const dt = new Date(excelEpoch + Math.round(dateVal) * 86400000);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  const dateStr = String(dateVal).trim();
  if (!dateStr || ['nat', 'nan', 'none', 'null'].includes(dateStr.toLowerCase())) {
    return null;
  }

  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY
  let m = dateStr.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (m) {
    const [, d, mo, y] = m.map(Number);
    return makeValidDate(y, mo, d);
  }

  // YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
  m = dateStr.match(/^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/);
  if (m) {
    const [, y, mo, d] = m.map(Number);
    return makeValidDate(y, mo, d);
  }

  // DD Mon YYYY or DD Month YYYY
  m = dateStr.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_ABBR[m[2].toLowerCase()];
    const y = Number(m[3]);
    if (mo) return makeValidDate(y, mo, d);
  }

  return null;
}

export function formatDateFigures(dateVal) {
  const parsed = parseDate(dateVal);
  if (parsed) {
    const dd = String(parsed.getUTCDate()).padStart(2, '0');
    const mm = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = parsed.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return String(dateVal ?? '');
}

export function convertDateToWords(dateVal) {
  const parsed = parseDate(dateVal);
  if (!parsed) return String(dateVal ?? '');
  const dayWord = DAY_WORDS[parsed.getUTCDate()] || String(parsed.getUTCDate());
  const monthWord = MONTH_NAMES[parsed.getUTCMonth() + 1] || '';
  const yearWord = convertYearToWords(parsed.getUTCFullYear());
  return `${dayWord} ${monthWord} ${yearWord}`;
}

export function todayDDMMYYYY() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatTimestamp(date) {
  const dt = date instanceof Date ? date : new Date(date);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mi = String(dt.getMinutes()).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${hh}:${mi} | ${dd} ${months[dt.getMonth()]}`;
}
