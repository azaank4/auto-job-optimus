'use strict';
// The shared form filler for multi-step application forms (LinkedIn Easy Apply, Indeed Apply, company forms). fillStep runs in the
// page: it fills the visible step from your answers and reports what it filled, which required questions it could not answer
// (unknown / asked), validation errors, and which button moves on. It never presses that button itself: the caller does, so a dry
// run can stop before "Submit".
const { inject } = require('./session');

const fillStep = inject(async function fillStep(arg) {
  const A = (arg && arg.A) || {}, ROOT = arg && arg.root, BTN = (arg && arg.buttons) || {};
  const t = s => (s || '').replace(/\s+/g, ' ').trim();
  const R = () => { const out = [document], walk = r => { for (const e of r.querySelectorAll('*')) if (e.shadowRoot) { out.push(e.shadowRoot); walk(e.shadowRoot); } }; walk(document); for (const f of document.querySelectorAll('iframe')) { try { if (f.contentDocument) { out.push(f.contentDocument); walk(f.contentDocument); } } catch { } } return out; };
  const QA = sel => R().flatMap(r => [...r.querySelectorAll(sel)]), vis = d => d.getClientRects().length > 0;
  const SUBMIT = new RegExp(BTN.submit || 'submit application|submit your application', 'i'), REVIEW = new RegExp(BTN.review || '^review', 'i'), NEXT = new RegExp(BTN.next || 'continue to next step|^next\\b| next$|^continue$', 'i');
  const dlg = (ROOT && QA(ROOT).filter(vis).pop()) || QA('.jobs-easy-apply-modal, [role="dialog"], dialog').find(vis) || QA('form').find(vis)
    || (/\/apply(\/|$)/.test(location.pathname) ? QA('main, [role="main"]').find(vis) : null);   // LinkedIn's newer apply page: a form with no <form> or dialog
  if (!dlg) return { error: `no application form on the page (${location.pathname.slice(0, 40)})` };
  // a real test or CAPTCHA, not the word "assessment" in a job description
  { const m = (dlg.innerText || '').match(/.{0,60}(captcha|are you a robot|(complete|take|attempt) (an? |the |this )?(online |technical |coding )?(assessment|test)|coding (test|challenge)|video interview|record (a|your) video).{0,60}/i);
    if (m) return { error: 'test, assessment or CAPTCHA in the form: "' + t(m[0]) + '"' }; }
  const setVal = (el, v) => { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); for (const ev of ['input', 'change', 'blur']) el.dispatchEvent(new Event(ev, { bubbles: true })); };
  const root = dlg.getRootNode();
  const byIds = ids => String(ids || '').split(/\s+/).filter(Boolean).map(i => { const e = root.getElementById ? root.getElementById(i) : document.getElementById(i); return e ? e.innerText || e.textContent : ''; }).join(' ').trim();
  const near = el => { const own = el.tagName === 'SELECT' ? [...el.options].map(o => t(o.text)).filter(Boolean) : [];
    for (let p = el.parentElement, k = 0; p && p !== dlg && k < 6; p = p.parentElement, k++) {
      let x = ' ' + t(p.innerText) + ' '; for (const o of own) x = x.split(' ' + o + ' ').join(' ');
      x = t(x.replace(/\b(this field is required|please (enter|make) a (valid )?(answer|selection)|enter a (whole|decimal) number[^.]*|required)\b\.?/gi, ' '));
      if (x.length >= 3 && x.length <= 300) return x; if (x.length > 300) break;
    } return ''; };
  const labelOf = el => { const id = el.id && root.querySelector(`label[for="${CSS.escape(el.id)}"]`), fs = el.closest('fieldset'), lg = fs && fs.querySelector('legend');
    return t((id && id.innerText) || el.getAttribute('aria-label') || (lg && lg.innerText) || byIds(el.getAttribute('aria-labelledby')) || near(el) || el.placeholder || ''); };
  const answer0 = __ANSWERS__(A), answer = (q, k) => { const v = answer0(q, k); return v == null || /^(undefined|null|NaN)$/.test(String(v).trim()) ? null : v; };
  const ACK = /\b(i )?(agree|accept|consent|acknowledged?|understood|understand)\b|\bi have read\b/i, NACK = /\b(dis(agree)?|not|don.?t|decline|do not|reject)\b/i;
  const YN = /\byes\s*(?:\/|or)\s*no\b|\(y\/n\)|(?:^|[.!:]\s+)(?:do|does|are|is|can|will|would|have|has)\b[^?]*\?|(?:^|[.!:?]\s+)(?:do|are|have|can|will|would)\s+you\b/i;
  const filled = [], unknown = [], asked = [];
  const miss = (q, kind) => { unknown.push(q.slice(0, 140)); asked.push({ q: q.slice(0, 300), kind }); };
  // text, number, textarea
  for (const el of dlg.querySelectorAll('input[type="text"], input[type="tel"], input[type="number"], input[type="email"], input[type="url"], input:not([type]), textarea')) {
    if (!vis(el) || el.disabled || el.readOnly) continue;
    const q = labelOf(el); if (t(el.value)) continue;                      // prefilled by the portal: kept
    const req = el.required || el.getAttribute('aria-required') === 'true' || /\*|required/i.test(q);
    let a = answer(q, el.tagName === 'TEXTAREA' ? 'text' : 'field');
    if (a == null) { const y = answer(q, 'yesno'); if ((y === 'YES' || y === 'NO') && YN.test(q.replace(/^[^a-z]*/i, '').replace(/\s*\*\s*$/, ''))) a = y === 'YES' ? 'Yes' : 'No'; }
    if (a === 'YES' || a === 'NO' || a === 'FLUENT') a = null;
    if (a == null) { if (req) miss(q, el.tagName === 'TEXTAREA' ? 'text' : 'field'); continue; }
    if (el.type === 'number' || /numeric|decimal/i.test(el.getAttribute('inputmode') || '')) { const n = String(a).replace(/[^\d.]/g, ''); if (!n) { if (req) miss(q, 'field'); continue; } a = n; }
    const max = +el.getAttribute('maxlength'); if (max > 0) a = String(a).slice(0, max);
    el.focus(); setVal(el, String(a)); filled.push({ q: q.slice(0, 100), a: String(a).slice(0, 60) });
    if (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete')) {   // a city typeahead: the first suggestion
      await new Promise(r => setTimeout(r, 1500)); const opt = QA('[role="listbox"] [role="option"], .basic-typeahead__selectable').find(vis); if (opt) opt.click();
    }
  }
  // dropdowns
  for (const el of dlg.querySelectorAll('select')) {
    if (!vis(el) || el.disabled) continue;
    const q = labelOf(el), cur = el.options[el.selectedIndex]; if (cur && cur.value && !/select an option|^select$|choose/i.test(cur.text)) continue;
    const opts = [...el.options].filter(o => o.value && !/select an option|^select$|^choose/i.test(o.text));
    const pickL = answer0.choose(q, opts.map(o => t(o.text)))[0], pick = pickL ? opts.find(o => t(o.text) === pickL) : null;
    if (!pick) { const req = el.required || el.getAttribute('aria-required') === 'true' || /\*|required/i.test(q); if (req) miss(q, 'select'); continue; }
    setVal(el, pick.value); filled.push({ q: q.slice(0, 100), a: t(pick.text).slice(0, 60) });
  }
  // radio groups (in a fieldset, or any group sharing a name)
  const groups = new Map();
  for (const r of dlg.querySelectorAll('input[type="radio"]')) { if (/resume/i.test(r.id || '')) continue; const k = r.name || (r.closest('fieldset') && 'fs') || r.id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  for (const radios of groups.values()) {
    if (radios.some(r => r.checked) || !radios.some(r => vis(r) || vis(r.closest('label') || r))) continue;
    const lab = r => t(((r.id && root.querySelector(`label[for="${CSS.escape(r.id)}"]`)) || r.closest('label') || {}).innerText || r.getAttribute('aria-label') || r.value || '');
    const opts = radios.map(lab), fs = radios[0].closest('fieldset'), lg = fs && fs.querySelector('legend');
    // labels that are all the same are the question repeated (LinkedIn, 25 Dec 2026), not options: they are not taken out of it
    const optsDiffer = new Set(opts).size > 1;
    const clean = x => { let v = ' ' + t(x) + ' '; if (optsDiffer) for (const o of opts) if (o) v = v.split(' ' + o + ' ').join(' '); return t(v.replace(/\bRequired\b/g, '')); };
    let box = fs || radios[0].parentElement; for (let i = 0; i < 4 && box && box.parentElement && box !== dlg && clean(box.innerText).replace(/[^a-z]/gi, '').length < 8; i++) box = box.parentElement;
    const q = [lg && lg.textContent, fs && byIds(fs.getAttribute('aria-labelledby')), fs && fs.getAttribute('aria-label'), box && box.innerText].map(x => clean(x || '')).find(x => (x.match(/[a-z]/gi) || []).length >= 8) || '';
    const pickL = optsDiffer ? answer0.choose(q, opts)[0] : null;   // identical labels say nothing about which option is which
    let pick = pickL ? radios[opts.indexOf(pickL)] : null;
    if (!pick && answer(q, 'yesno') === 'YES') pick = radios.find(r => ACK.test(lab(r)) && !NACK.test(lab(r)));
    // a Yes/No pair whose labels are not tied to the inputs (LinkedIn's newer form, real test on Windows 25 Dec 2026): read "Yes"/"No"
    // from the radio's own label, its value, or the text right next to it
    if (!pick) { const yn = answer(q.replace(/\s*\*?\s*yes\s+no\s*$/i, ''), 'yesno');
      if (yn === 'YES' || yn === 'NO') { const want = yn === 'YES' ? /^(yes|true|y)$/i : /^(no|false|n)$/i;
        // LinkedIn (25 Dec 2026): each radio's label holds the whole question and then the option ("This is a contractual position ... Yes")
        const word = r => [lab(r), (t(lab(r)).match(/([a-z]+)\W*$/i) || [])[1], r.value, r.getAttribute('aria-label'), t((r.nextSibling && r.nextSibling.textContent) || ''), t((r.parentElement && r.parentElement.innerText) || '')].map(x => t(x || '').replace(/\s*\*$/, ''));
        // the text of the nearest element around this radio alone (not its sibling's), without its label: "Yes" or "No" standing apart
        const apart = r => { for (let p = r.parentElement, k = 0; p && k < 4 && p !== dlg; p = p.parentElement, k++) {
          if (radios.filter(x => p.contains(x)).length > 1) break;
          let x = t(p.innerText || p.textContent || ''); const L = lab(r); if (L) x = t(x.split(L).join(' ')); if (x) return x.replace(/\s*\*$/, ''); } return ''; };
        pick = radios.find(r => word(r).some(x => want.test(x))) || radios.find(r => want.test(apart(r))) || null;
        // LinkedIn (25 Dec 2026, read on the real page): both radios are labelled with the question itself, and the words "Yes" and "No"
        // stand apart from them, in the radios' order; the question text then ends in those words: map them by position
        const ord = !pick && radios.length === 2 && q.match(/\b(yes|no)\s+(yes|no)\s*$/i);
        if (ord && ord[1].toLowerCase() !== ord[2].toLowerCase()) pick = radios[want.test(ord[1]) ? 0 : 1]; } }
    if (!pick) { miss(q || opts.join(' / '), 'yesno');   // what the options looked like, so an unread kind of Yes/No can be fixed without a guess
      asked[asked.length - 1].options = radios.slice(0, 4).map(r => ({ label: lab(r).slice(0, 30), labelEnd: lab(r).slice(-20), value: String(r.value || '').slice(0, 30), next: t((r.nextSibling && r.nextSibling.textContent) || '').slice(0, 30),
        parent: t((r.parentElement && r.parentElement.innerText) || '').slice(0, 40), id: !!r.id, labelled: r.getAttribute('aria-labelledby') ? t(byIds(r.getAttribute('aria-labelledby'))).slice(0, 30) : '' }));
      continue; }
    ((pick.id && root.querySelector(`label[for="${CSS.escape(pick.id)}"]`)) || pick).click(); filled.push({ q: q.slice(0, 100), a: lab(pick).slice(0, 30) });
  }
  // a required checkbox: ticked only when your answers say yes to it (e.g. accept_privacy_policies); any other is reported
  for (const cb of dlg.querySelectorAll('input[type="checkbox"]')) {
    if (cb.checked || !(vis(cb) || vis(cb.closest('label') || cb)) || !(cb.required || cb.getAttribute('aria-required') === 'true')) continue;
    const lbl = (cb.id && root.querySelector(`label[for="${CSS.escape(cb.id)}"]`)) || cb.closest('label');
    const q = t((lbl || {}).innerText || cb.getAttribute('aria-label') || (cb.parentElement || {}).innerText || '');
    if (answer(q, 'yesno') === 'YES') { (lbl || cb).click(); filled.push({ q: q.slice(0, 100), a: 'ticked' }); } else miss(q, 'yesno');
  }
  // LinkedIn's saved resumes: the one named in the questionnaire, else the preselected / first one
  const resumes = [...dlg.querySelectorAll('input[type="radio"][id*="resume" i], [aria-label*="resume" i][role="radio"]')];
  if (resumes.length) {
    const lab = r => t((r.id && (document.querySelector(`label[for="${CSS.escape(r.id)}"]`) || {}).innerText) || r.getAttribute('aria-label') || (r.closest('div') || {}).innerText);
    const mine = A.linkedinResumeName ? resumes.find(r => lab(r).toLowerCase().includes(String(A.linkedinResumeName).toLowerCase())) : null;
    if (mine && !(mine.checked || mine.getAttribute('aria-checked') === 'true')) { mine.click(); filled.push({ q: 'resume', a: A.linkedinResumeName }); }
    else if (!mine && !resumes.some(r => r.checked || r.getAttribute('aria-checked') === 'true')) { resumes[0].click(); filled.push({ q: 'resume', a: 'first saved resume' }); }
  }
  const files = [...dlg.querySelectorAll('input[type="file"]')].filter(f => !f.files || !f.files.length).map(f => ({ name: f.name || f.id || '', label: labelOf(f).slice(0, 80), required: f.required || f.getAttribute('aria-required') === 'true' }));
  const errors = [...dlg.querySelectorAll('.artdeco-inline-feedback--error, [role="alert"], [class*="error" i]')].filter(vis).map(e => t(e.innerText)).filter(x => x && x.length < 200).slice(0, 3);
  const btn = re => [...dlg.querySelectorAll('button, [role="button"], input[type="submit"]')].filter(vis).find(b => re.test(t(b.getAttribute('aria-label') || '') + ' ' + t(b.innerText || b.value)) || re.test(t(b.innerText || b.value)));
  const next = btn(SUBMIT) ? 'submit' : btn(REVIEW) ? 'review' : btn(NEXT) ? 'next' : 'none';
  const head = t((dlg.querySelector('h1, h2, h3') || {}).innerText || '').slice(0, 60);
  return { filled, unknown, asked, errors, next, head, files };
});

// presses the step's button ('submit' | 'review' | 'next'); false when it is missing or disabled
const clickStep = function clickStep(arg) {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), ROOT = arg && arg.root, BTN = (arg && arg.buttons) || {}, which = arg && arg.which;
  const vis = d => d.getClientRects().length > 0;
  const dlg = (ROOT && [...document.querySelectorAll(ROOT)].filter(vis).pop()) || [...document.querySelectorAll('.jobs-easy-apply-modal, [role="dialog"], dialog')].find(vis) || [...document.querySelectorAll('form')].find(vis);
  if (!dlg) return false;
  const re = new RegExp(which === 'submit' ? (BTN.submit || 'submit application|submit your application') : which === 'review' ? (BTN.review || '^review') : (BTN.next || 'continue to next step|^next\\b| next$|^continue$'), 'i');
  const b = [...dlg.querySelectorAll('button, [role="button"], input[type="submit"]')].filter(vis).find(x => re.test(t(x.getAttribute('aria-label') || '') + ' ' + t(x.innerText || x.value)) || re.test(t(x.innerText || x.value)));
  if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
  b.scrollIntoView({ block: 'center' }); b.click(); return true;
};

// in the page: numbers the empty file boxes that ask for a resume / CV (data-autoapply-upload="0", "1", ...)
function pageMarkUploads(arg) {
  let n = 0;
  for (const f of document.querySelectorAll((arg && arg.root ? arg.root + ' ' : '') + 'input[type="file"]')) {
    f.removeAttribute('data-autoapply-upload');
    if (f.tagName !== 'INPUT') continue;
    const empty = !f.files || !f.files.length, text = ((f.closest('label, div, section') || {}).innerText || '') + ' ' + (f.name || '') + ' ' + (f.id || '') + ' ' + (f.accept || '');
    if (!empty || !/resume|cv|curriculum/i.test(text) || /cover/i.test(text)) continue;
    f.setAttribute('data-autoapply-upload', String(n++));
  }
  return n;
}
// In Node: a file box that asks for a resume / CV gets the active resume file (set from outside the page, on either backend)
async function uploadResume(page, resumePath, root) {
  if (!resumePath) return 0;
  const n = await page.evaluate(pageMarkUploads, { root: root || '' });
  for (let i = 0; i < n; i++) await page.setInputFiles(`input[data-autoapply-upload="${i}"]`, resumePath);
  return n;
}
module.exports = { fillStep, clickStep, uploadResume, pageMarkUploads };
