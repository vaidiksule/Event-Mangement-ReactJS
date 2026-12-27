import { ImportError } from './util.js';
import { parseCsv, parseTable } from './table.js';
import { pdfLines } from './pdf.js';
import { looksLikePhonePe, parsePhonePe } from './phonepe.js';
import { parseBankLines } from './bankpdf.js';

const MAX_ROWS = 20000;

async function readXlsxRows(buffer) {
  const { readSheet } = await import('read-excel-file/node');
  const rows = await readSheet(buffer); // first sheet
  return rows.map((r) => r.map((c) => (c == null ? '' : c)));
}

/**
 * Read a statement file.
 * @returns {{format: string, txns: object[], warnings: string[]}}
 * @throws ImportError with a `code`: password_required, password_wrong, needs_mapping (with headers/sample),
 *         xls_unsupported, no_transactions, bad_file, too_big
 */
export async function parseStatement({ buffer, filename = '', password, mapping }) {
  if (!buffer?.length) throw new ImportError('bad_file', 'Empty file');
  const head = buffer.subarray(0, 8);
  const isPdf = head.subarray(0, 4).toString() === '%PDF';
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const isOle = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;

  let result;
  let format;
  if (isOle) throw new ImportError('xls_unsupported', 'Old .xls files are not supported');
  if (isPdf) {
    const lines = await pdfLines(buffer, password);
    if (looksLikePhonePe(lines)) { format = 'phonepe-pdf'; result = parsePhonePe(lines); }
    else { format = 'bank-pdf'; result = parseBankLines(lines); }
  } else if (isZip) {
    format = 'xlsx';
    let rows;
    try { rows = await readXlsxRows(buffer); } catch { throw new ImportError('bad_file', 'Could not read this Excel file'); }
    result = parseTable(rows.slice(0, MAX_ROWS), mapping);
  } else {
    const text = buffer.toString('utf8');
    const rows = parseCsv(text);
    format = 'csv';
    try {
      result = parseTable(rows.slice(0, MAX_ROWS), mapping);
    } catch (err) {
      if (err.code !== 'needs_mapping') throw err;
      // maybe pasted text from a PDF
      const lines = text.split(/\r?\n/);
      if (looksLikePhonePe(lines)) { format = 'phonepe-text'; result = parsePhonePe(lines); }
      else { try { format = 'bank-text'; result = parseBankLines(lines); } catch { throw err; } }
    }
  }
  if (result.txns.length > MAX_ROWS) throw new ImportError('too_big', 'Too many rows');
  return { format, filename, ...result };
}

export { ImportError };
