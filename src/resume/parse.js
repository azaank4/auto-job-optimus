'use strict';
// Resume -> plain text. PDF (the `pdftotext` tool from poppler when installed, else a small built-in reader for ordinary text PDFs),
// DOCX (built-in zip reader), LaTeX (.tex, converted to lines), and plain text / Markdown. No network, no dependency.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), cp = require('child_process');

// ---- DOCX: a zip with word/document.xml ----
function unzipEntry(buf, name) {
  // end of central directory
  let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const n = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (n === name) {
      const lnlen = buf.readUInt16LE(off + 26), lxlen = buf.readUInt16LE(off + 28), start = off + 30 + lnlen + lxlen, data = buf.subarray(start, start + csize);
      return method === 0 ? data : method === 8 ? zlib.inflateRawSync(data) : (() => { throw Error('unsupported zip method ' + method); })();
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}
const xmlText = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function fromDocx(buf) {
  const xml = unzipEntry(buf, 'word/document.xml'); if (!xml) throw Error('no word/document.xml in the file');
  return xmlText(xml.toString('utf8').replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, ''))
    .split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}

// ---- PDF ----
function pdftotext(file) {
  try { return cp.execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000, maxBuffer: 20e6 }); }
  catch { return null; }
}
// Built-in reader: inflates FlateDecode streams and reads the text operators (Tj, TJ, ', "). Enough for most resumes exported from
// Word, Docs or LaTeX with standard fonts; PDFs with custom font encodings need pdftotext.
function pdfBuiltin(buf) {
  const s = buf.toString('latin1'), out = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g; let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length, end = s.indexOf('endstream', start); if (end < 0) break;
    let data = buf.subarray(start, end);
    if (/FlateDecode/.test(m[1])) { try { data = zlib.inflateSync(data); } catch { try { data = zlib.inflateRawSync(data); } catch { continue; } } }
    else if (/Filter/.test(m[1])) continue;
    const c = data.toString('latin1'); if (!/T[Jj]|'/.test(c) || !/BT/.test(c)) continue;
    const unesc = x => x.replace(/\\([nrtbf()\\]|\d{1,3})/g, (_, e) => ({ n: '\n', r: '', t: ' ', b: '', f: '', '(': '(', ')': ')', '\\': '\\' })[e] ?? String.fromCharCode(parseInt(e, 8)));
    for (const bt of c.split(/\bBT\b/).slice(1)) {
      const body = bt.split(/\bET\b/)[0]; let line = '';
      for (const op of body.matchAll(/\[((?:\\.|[^\]])*)\]\s*TJ|\(((?:\\.|[^)\\])*)\)\s*(?:Tj|'|")|(T\*|Td|TD|Tm)/g)) {
        if (op[3]) { if (/T\*|Td|TD/.test(op[3]) && line.trim()) { out.push(line); line = ''; } continue; }
        if (op[1] != null) { for (const p of op[1].matchAll(/\(((?:\\.|[^)\\])*)\)|(-?\d+(?:\.\d+)?)/g)) { if (p[1] != null) line += unesc(p[1]); else if (+p[2] < -200) line += ' '; } }
        else line += unesc(op[2]);
      }
      if (line.trim()) out.push(line);
    }
  }
  return out.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

// ---- LaTeX ----
function fromLatex(tex) {
  let t = String(tex || '').replace(/(^|[^\\])%.*$/gm, '$1');
  const body = (t.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/) || [, t])[1];
  t = body.replace(/\\section\*?\{([^}]*)\}/g, '\n## $1\n').replace(/\\href\{[^}]*\}\{([^}]*)\}/g, '$1').replace(/\\url\{([^}]*)\}/g, '$1')
    .replace(/\\item\s*/g, '\n- ').replace(/\\(?:par|newline|\\)(?:\[[^\]]*\])?/g, '\n')
    .replace(/\\(?:textbf|textit|emph|underline|small|large|textsc|mbox)\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g, '\n').replace(/\\(?:hfill|vspace\*?\{[^}]*\}|hspace\*?\{[^}]*\}|color\{[^}]*\}|noindent|centering)/g, ' ')
    .replace(/\$\\sim\$|\\textasciitilde\{?\}?/g, '~').replace(/\\([%&$#_])/g, '$1').replace(/\\[a-zA-Z]+\*?/g, ' ').replace(/[{}]/g, ' ');
  return t.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/** file -> { text, kind } */
function parseFile(file) {
  const ext = path.extname(file).toLowerCase(), buf = fs.readFileSync(file);
  if (ext === '.pdf') { const t = pdftotext(file); return { text: (t && t.trim()) ? t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : pdfBuiltin(buf), kind: 'pdf' }; }
  if (ext === '.docx') return { text: fromDocx(buf), kind: 'docx' };
  if (ext === '.tex') return { text: fromLatex(buf.toString('utf8')), kind: 'tex' };
  if (['.txt', '.md', '.markdown', ''].includes(ext)) return { text: buf.toString('utf8').trim(), kind: 'text' };
  throw Error(`unsupported resume format ${ext} (use PDF, DOCX, TeX, TXT or MD)`);
}
module.exports = { parseFile, fromDocx, pdfBuiltin, fromLatex, unzipEntry };
