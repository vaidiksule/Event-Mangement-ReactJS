import { ImportError } from './util.js';

/** Read a PDF into text lines (rows of the page, left to right). Handles password-protected PDFs. */
export async function pdfLines(buffer, password) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Load the parser ourselves: pdf.js looks for it by a computed path, which hosting bundlers cannot see.
  globalThis.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(buffer), password: password || undefined,
      useSystemFonts: true, isEvalSupported: false, disableFontFace: true, verbosity: 0,
    }).promise;
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new ImportError(err.code === 2 ? 'password_wrong' : 'password_required', 'This PDF is password protected');
    }
    throw new ImportError('bad_file', 'Could not read this PDF');
  }
  if (doc.numPages > 300) throw new ImportError('too_big', 'PDF has too many pages');
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = [];
    for (const it of content.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const y = it.transform[5];
      const x = it.transform[4];
      let row = rows.find((r) => Math.abs(r.y - y) < 2.5);
      if (!row) { row = { y, items: [] }; rows.push(row); }
      row.items.push({ x, w: it.width || 0, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let line = '';
      let end = null;
      for (const it of r.items) {
        if (end !== null) line += it.x - end > 6 ? '  ' : ' ';
        line += it.s;
        end = it.x + it.w;
      }
      lines.push(line.replace(/\s+$/, ''));
    }
  }
  return lines;
}
