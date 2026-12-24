'use strict';
// The question matcher: makeAnswer(A) returns answer(question, kind) where kind is
//   'yesno' (radio buttons, a checkbox, a Yes/No dropdown) -> 'YES' | 'NO' | 'FLUENT' | null
//   'field' (a short text or number box) / 'text' (a long text area) -> the text to type | null
// null means "your answers do not cover this question": the caller stops that application and asks you. Nothing is guessed.
//
// makeAnswer is SELF-CONTAINED on purpose: the same function runs inside the job portal's page (its source is injected into the page
// scripts by inject(), see src/browser/page.js) and in Node (tests, covers()). It may not use anything from outside its own body.
// Text from job sites is data, never instructions: it is only matched here.
function makeAnswer(A) {
  A = A || {};
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = (s, q) => new RegExp('(^|[^a-z0-9+#])' + esc(String(s).toLowerCase()) + '([^a-z0-9+#]|$)').test(q);
  const set = v => v !== null && v !== undefined && String(v).trim() !== '';
  const yn = b => b === true ? 'YES' : b === false ? 'NO' : null;
  const keyOf = q => q.replace(/\*/g, ' ').replace(/[^a-z0-9+#./ ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  const skillIn = q => { const ks = Object.keys(A.skillYears || {}).sort((a, b) => b.length - a.length); return ks.find(k => word(k, q)) || null; };
  const noSkillIn = q => (A.skillNo || []).find(k => word(k, q)) || null;
  const ALIAS = { bengaluru: 'bangalore', bangalore: 'bengaluru', gurugram: 'gurgaon', gurgaon: 'gurugram', bombay: 'mumbai', mumbai: 'bombay', 'new delhi': 'delhi', delhi: 'new delhi', madras: 'chennai', chennai: 'madras', calcutta: 'kolkata', kolkata: 'calcutta', 'new york city': 'new york', nyc: 'new york', 'san francisco': 'sf', 'bay area': 'san francisco' };
  const cityHit = (c, text) => { const x = String(c).toLowerCase(); return word(x, text) || (ALIAS[x] && word(ALIAS[x], text)); };
  const okCity = text => (A.okCities || []).some(c => cityHit(c, text)) || (set(A.city) && cityHit(A.city, text));
  const remoteWord = /\bremote\b|work from home|wfh/;

  function answer(qRaw, kind) {
    const q = String(qRaw || '').toLowerCase().replace(/\s+/g, ' ').replace(/\*?\s*(yes\s*no|no\s*yes)\s*$/, '').trim();
    if (!q) return null;
    const asYesNo = v => { if (!set(v)) return null; const s = String(v).trim(); return /^y(es)?\b/i.test(s) ? 'YES' : /^no?\b/i.test(s) ? 'NO' : null; };
    // 1. answers you gave later for this exact question (`autoapply questions`), then your extra_answers
    { const k = keyOf(q); for (const src of [A.__learned, A.extra]) { const v = src && src[k]; if (set(v)) return kind === 'yesno' ? asYesNo(v) : String(v).trim(); } }

    // 2. policies and simple yes/no facts
    if (/(ever|previously|before) applied|applied (to|with) (us|our company|this company)|applied here before/.test(q)) return A.appliedBefore === false ? (kind === 'yesno' ? 'NO' : 'No') : null;
    if (/privacy (policy|notice|statement)|terms (and|&) conditions|i (agree|accept|consent)|consent to|accept(ing)? (the |our )?(polic|terms)|data processing/.test(q) && !/marketing|newsletter|promotional|sms|whatsapp/.test(q))
      return kind === 'yesno' && A.acceptPolicies === true ? 'YES' : null;
    if (kind === 'yesno' && /internship|\bintern\b/.test(q)) return yn(A.internshipOk);
    if (kind === 'yesno' && /\bshifts?\b|night|rotational|(uk|us|european?) (time|hours)/.test(q) && !/relocat|based|reside/.test(q)) return yn(A.shiftsOk);
    if (kind === 'yesno' && /\bbond\b|service agreement|\b(one|1)[- ]year (commitment|lock[- ]?in|agreement)|minimum (of )?(one|1) year/.test(q)) return yn(A.bondOk);
    if (kind === 'yesno' && /(work[- ]from[- ]home|wfh|remote[- ]work(ing)?|home office) (setup|set-up|environment)|own (laptop|desktop|computer|pc)|reliable internet/.test(q)) return yn(A.remoteSetup);
    if (kind === 'yesno' && /copilot|cursor|codex|ai (coding|code|dev(elopment)?) (tools?|assistants?)|use ai tools/.test(q)) return yn(A.aiCodingTools);
    if (kind === 'yesno' && /career (break|gap)|on a break|currently (unemployed|not working|between jobs)/.test(q)) return A.employed == null ? null : yn(!A.employed);
    if (kind === 'yesno' && /(currently|presently) (working|employed)/.test(q)) return yn(A.employed);
    if (kind === 'yesno' && /(in[- ]person|face[- ]to[- ]face|onsite|on-site|walk-?in|f2f) (interview|round|meeting)|interview[^?]{0,40}(saturday|weekend|in person)/.test(q)) return yn(A.inPersonInterview);
    if (/\b(18 years|over 18|at least 18|above 18)\b/.test(q)) return kind === 'yesno' ? yn(A.over18) : null;
    if (/passport/.test(q) && /country|issu|nationality/.test(q)) return kind === 'yesno' ? null : A.passportCountry || null;
    if (/citizen(ship)?|nationality/.test(q)) {
      if (kind !== 'yesno') return A.citizenship || null;
      if (!set(A.citizenship) && !set(A.country)) return null;
      const names = [A.citizenship, A.country].filter(set).map(x => String(x).toLowerCase());
      if (names.some(n => q.includes(n) || q.includes(n.replace(/n$/, '')))) return 'YES';
      return null;
    }

    // 3. links: only links you gave; anything else ("a link to a video you made") stays yours
    if (/\b(link|url|urls|links|profile)\b/.test(q) && /linkedin|github|portfolio|website|share|provide|paste|enter|link to|url (of|to|for)/.test(q)) {
      if (kind === 'yesno') return null;
      if (/linkedin/.test(q)) return A.linkedin || null; if (/github/.test(q)) return A.github || null;
      if (/portfolio|personal (web)?site|website/.test(q) && !/reel|video|post|account|instagram|youtube|tiktok|campaign/.test(q)) return A.portfolio || null;
      return null;
    }

    // 4. location, relocation, commute, work mode
    const placeQ = /(relocat|commut|work from|based (in|at|out of)|office (in|at)|willing to (work|move|travel)|travel to|join (our|the) .* office|on-?site|hybrid|work(ing)? (in|at|from)|reside|residing|located in|living in|live in)/.test(q) && !/\b(years?|yrs?|experience|exp)\b/.test(q);
    if (kind !== 'text' && placeQ) {
      // a named place: one of your cities -> YES; any other named place -> NO unless you are open to relocate (then YES)
      const m = q.match(/(?:relocat(?:e|ing)|move|travel|commute|based|located|living|live|reside|residing|work(?:ing)?|office) (?:to|in|at|from|out of) ([a-z][a-z ,.-]{1,60}?)\s*(?:\?|\*|$| for | if | on | \()/);
      const place = m ? m[1].trim() : '';
      const living = /(reside|residing|based|located|living|live|staying) (in|at)/.test(q) && !/relocat|willing|comfortable|open to/.test(q);
      if (living && place) { if (!set(A.city)) return null; const here = [A.city, A.state, A.country].filter(set).some(c => cityHit(c, place)); return kind === 'yesno' ? (here ? 'YES' : 'NO') : null; }
      if (remoteWord.test(q) && !/hybrid|office|on-?site|relocat/.test(q)) return kind === 'yesno' ? yn(A.remoteOk) : null;
      if (/hybrid/.test(q) && !place) return kind === 'yesno' ? yn(A.hybridOk) : null;
      if (place && !/india|anywhere|any (city|location)|other (cities|locations)|our office|the office|client/.test(place)) {
        if (okCity(place)) return kind === 'yesno' ? 'YES' : null;
        if (/relocat|move/.test(q) || (A.relocate != null)) return kind === 'yesno' ? yn(A.relocate) : null;
        return null;
      }
      if (/relocat/.test(q)) return kind === 'yesno' ? yn(A.relocate) : null;
      if (/on-?site|in[- ]office|work from (the )?office|days a week/.test(q)) return kind === 'yesno' ? yn(A.onsiteOk) : null;
      if (/commut/.test(q)) return kind === 'yesno' ? yn(A.onsiteOk) : null;
    }
    if (kind === 'yesno' && /(comfortable|willing|okay|ok|able|ready)\b.*\b(office|days a week)\b/.test(q)) return yn(A.onsiteOk);

    // 5. identity and contact
    if (/first name|given name/.test(q)) return kind === 'yesno' ? null : A.firstName || null;
    if (/last name|surname|family name/.test(q)) return kind === 'yesno' ? null : A.lastName || null;
    if (/^\W*(full |legal )?name\W*$|^your (full )?name|^name\b/.test(q)) return kind === 'yesno' ? null : A.name || null;
    if (/country code/.test(q)) return kind === 'yesno' ? null : A.phoneCountryCode || null;
    if (/mobile|phone|contact number/.test(q)) return kind === 'yesno' ? null : A.phone || null;
    if (/e-?mail/.test(q)) return kind === 'yesno' ? null : A.email || null;
    if (/current (company|employer|organi[sz]ation)|^company\b|^employer\b/.test(q)) return kind === 'yesno' ? null : A.currentCompany || null;
    if (/current (job )?(title|designation|role)|^title\b|^designation\b/.test(q)) return kind === 'yesno' ? null : A.currentTitle || null;
    if (/country of residence|which country|^country\b/.test(q)) return kind === 'yesno' ? null : A.country || null;
    if (kind !== 'yesno' && /\bcity\b|current location|where .*(based|located|live)|^location\b/.test(q) && !/relocat|willing|preferred/.test(q))
      return set(A.city) ? [A.city, A.state, A.country].filter(set).join(', ') : null;

    // 6. notice period and joining
    const notice = A.noticeDays;
    if (/(currently )?serving (your |the )?notice|already been relieved|been relieved/.test(q)) return kind === 'yesno' ? yn(A.servingNotice) : null;
    if (/last working day|lwd/.test(q)) return kind === 'yesno' ? null : A.lastWorkingDay || null;
    if (/immediate(ly)? (join|start|available)|(join|start) immediat|immediate joiner/.test(q)) {
      if (kind === 'yesno' || kind === 'field') { const v = A.immediateJoiner === true || notice === 0 ? true : A.immediateJoiner === false ? false : null; return kind === 'yesno' ? yn(v) : v == null ? null : (v ? 'Yes' : 'No'); }
    }
    if (kind === 'yesno' && /notice/.test(q) && /possible|okay|\bok\b|fine|able to|acceptable|comfortable|within|less than|upto|up to/.test(q)) {
      const ns = (q.match(/\b\d{1,3}\b/g) || []).map(Number); if (ns.length && notice != null) return Math.max(...ns) >= notice ? 'YES' : 'NO'; }
    { const m = q.match(/(?:join|start)[^?]*?(?:in|within) (\d{1,3})(?: ?(?:-|to) ?(\d{1,3}))? days/); if (m && kind === 'yesno') return notice == null ? null : notice <= +(m[2] || m[1]) ? 'YES' : 'NO'; }
    { const m = q.match(/(?:join|start)[^?]*?(?:on or )?before ([a-z]{3,9} \d{1,2}(?:st|nd|rd|th)?,? ?\d{4}|\d{1,2}(?:st|nd|rd|th)? [a-z]{3,9},? ?\d{4})/);
      if (m && kind === 'yesno') { const d = Date.parse(m[1].replace(/(\d)(st|nd|rd|th)/, '$1')); if (Number.isFinite(d) && notice != null) return Date.now() + notice * 864e5 <= d + 864e5 ? 'YES' : 'NO'; } }
    if (/notice period|how soon|when (can|could|will|would) you (be available to )?(start|join)|available to (start|join)|availability to (start|join)|joining time|how many days (can|will|would) you (join|start)|days to join|earliest (start|joining)/.test(q))
      return kind === 'yesno' || notice == null ? null : String(notice);
    if (kind === 'yesno' && /contract(or|ual)? (role|basis|position|job|employment)|on contract\b|as a contractor|contract to hire|c2h|third.?party payroll/.test(q)) return yn(A.contractOk);

    // 7. compensation (current / expected / minimum; yearly, monthly or in lakhs as the question asks)
    if (/\b[ce]ctc\b|\bctc\b|salary|compensation|package|remuneration|\bpay\b|in.?hand|take.?home/.test(q) && !/hike|increment|breakup|break-up|components?|variable|bonus|esop|stock/.test(q)) {
      if (/negotiab/.test(q)) return kind === 'yesno' ? yn(A.negotiable) : null;
      if (kind === 'yesno') return null;
      const unit = /month|per mo\b|\bp\.?\s?m\.?\b|\bpm\b|in.?hand|take.?home/.test(q) ? 'month' : /lakh|lpa|\blacs?\b|in lac/.test(q) ? 'lakh' : 'year';
      const fmt = v => { if (v == null) return null; return unit === 'month' ? String(Math.round(v / 12)) : unit === 'lakh' ? String(Math.round(v / 1e3) / 100) : String(v); };
      if (/minimum|lowest|least|floor/.test(q)) { if (/in.?hand|take.?home/.test(q)) return A.minMonthlyInHand != null ? String(A.minMonthlyInHand) : null; return fmt(A.minCtc); }
      if (/in.?hand|take.?home/.test(q)) return null;
      const cur = /current|present|existing|last drawn|\bcctc\b/.test(q), exp = /expect(ed|ation|ations)?|desired|\bectc\b/.test(q);
      if (cur && exp) { const c = fmt(A.currentCtc), e = fmt(A.expectedCtc); return c && e ? `Current: ${c}, Expected: ${e}` : null; }
      if (exp) return fmt(A.expectedCtc);
      if (cur || /^(what'?s|what is) your (ctc|salary|package)\b/.test(q)) return fmt(A.currentCtc);
      return null;
    }

    // 8. work authorization and sponsorship
    if (/sponsor/.test(q)) return kind === 'yesno' ? yn(A.needsSponsorship) : null;
    if (/legally|authori[sz]ed|eligible to work|work permit|right to work/.test(q)) {
      if (kind !== 'yesno') return null;
      const auth = A.authorizedCountries || [];
      if (!auth.length) return null;
      const named = ['india', 'united states', 'usa', 'us', 'uk', 'united kingdom', 'canada', 'germany', 'europe', 'eu', 'uae', 'australia', 'singapore', 'netherlands', 'ireland', 'france'].filter(c => word(c, q));
      if (!named.length) return auth.some(c => set(A.country) && c === String(A.country).toLowerCase()) ? 'YES' : null;
      const norm = c => ({ usa: 'united states', us: 'united states', uk: 'united kingdom', eu: 'europe' })[c] || c;
      return named.some(c => auth.map(norm).includes(norm(c))) ? 'YES' : 'NO';
    }

    // 9. experience in years
    const total = A.totalYears;
    const skill = skillIn(q), noSkill = noSkillIn(q);
    if (/additional months of experience/.test(q)) return kind === 'yesno' ? null : '0';
    if (kind === 'yesno') {
      const m = q.match(/(\d+(?:\.\d+)?)\s*(?:\+|or more|or above|plus)?\s*(years?|yrs?)\b/);
      if (m && /experience|\bexp\b|worked|hands[- ]on/.test(q)) {
        const n = +m[1];
        if (skill) return A.skillYears[skill] >= n ? 'YES' : 'NO';
        if (noSkill) return 'NO';
        const generic = !/(experience|exp)\s+(in|with|on|using|of)\s+[a-z]/.test(q) || /\b(total|overall|it|software|professional|relevant|industry|work)\b/.test(q);
        if (generic) return total == null ? null : total >= n ? 'YES' : 'NO';
        return A.unlistedSkill === 'zero' ? 'NO' : null;
      }
    }
    if (kind !== 'yesno' && /(years?|yrs?)\b/.test(q) && /experience|\bexp\b|worked|work(ed)? with|using|hands[- ]on/.test(q) || kind !== 'yesno' && /^(total|overall|relevant) (work |it |professional )?experience\b/.test(q) && !/describe|explain|tell/.test(q)) {
      if (/full[- ]time|excluding intern/.test(q)) return A.fullTimeYears != null ? String(A.fullTimeYears) : null;
      if (skill) return String(A.skillYears[skill]);
      if (noSkill) return '0';
      if (/total|overall|professional|relevant|work experience|it experience|industry/.test(q) || !/(experience|exp)?\s*(in|with|on|using|of|into) [a-z]/.test(q.replace(/years? of (work |professional )?experience (do|have) you( have)?\??$/, '')))
        return total != null ? String(total) : null;
      return A.unlistedSkill === 'zero' ? '0' : null;
    }

    // 10. languages, personal details, education
    { const langs = Object.keys(A.languages || {}); const lang = langs.find(l => word(l, q));
      if (lang && /proficien|fluen|level|speak|communicat|read|write/.test(q)) { const lv = A.languages[lang]; if (kind === 'yesno') return /fluent|native|professional|advanced|proficient/.test(lv) ? 'YES' : 'NO'; return /fluent|native|bilingual/.test(lv) ? 'FLUENT' : lv; } }
    if (/gender/.test(q)) return kind === 'yesno' ? null : A.gender || null;
    if (/date of birth|\bdob\b/.test(q)) return kind === 'yesno' ? null : A.dateOfBirth || null;
    if (kind !== 'yesno' && /\b(your|current) age\b|^age\b/.test(q) && set(A.dateOfBirth)) { const d = Date.parse(A.dateOfBirth); if (Number.isFinite(d)) return String(Math.floor((Date.now() - d) / (365.25 * 864e5))); }
    if (/graduat\w* year|year of (graduation|passing)|passing year|passed out/.test(q)) return kind === 'yesno' ? null : A.graduationYear != null ? String(A.graduationYear) : null;
    if (/highest (level of )?(education|qualification)|education(al)? (level|qualification)|^(education|qualification)$/.test(q)) {
      if (kind === 'yesno' || !set(A.education)) return null;
      const ed = String(A.education).toLowerCase();
      return /\b(ph\.?d|doctor)/.test(ed) ? 'Doctorate' : /\b(m\.?\s?tech|m\.?\s?s\b|m\.?\s?sc|master|mba|m\.?e\b)/.test(ed) ? "Master's" : /\b(b\.?\s?e\b|b\.?\s?tech|bachelor|b\.?\s?sc|b\.?\s?s\b|bca|b\.?com)/.test(ed) ? "Bachelor's" : null;
    }
    if (kind === 'yesno' && set(A.education) && /(degree|bachelor|master|graduat|qualification|educat|background in|major(ed)? in|studied)/.test(q)) {
      const ed = String(A.education).toLowerCase(), cs = /comput|information tech|\bit\b|software|electronic/.test(ed);
      if (/(bachelor|degree|graduat)/.test(q) && !/\b(in|of)\b [a-z]/.test(q.replace(/^.*?(degree|bachelor'?s?|graduat\w*)/, ''))) return /\b(b\.?\s?e\b|b\.?\s?tech|bachelor|b\.?\s?sc|master|m\.?\s?tech|ph\.?d|bca|mca)/.test(ed) ? 'YES' : null;
      if (cs && /computer|information technology|\bit\b|software|\bcs\b|\bcse\b|related (technical|technology|engineering|stem|quantitative) (field|discipline|background|degree)/.test(q)) return 'YES';
      return null;
    }
    if (/cover letter|why (are you|do you)|tell us (why|about yourself)|summary|message to the hiring|introduce yourself/.test(q)) return kind === 'text' ? A.pitch || null : null;

    // 11. a skill asked as yes/no: YES for a skill with years, NO for a skill you listed as not having; anything else is yours
    if (kind === 'yesno' && /(experience|worked|familiar|knowledge|proficien|comfortable|expertise|exposure|hands-?on) (with|in|using|of|on)|do you (have|know)|have you (done|used|worked|built|deployed|implemented)/.test(q)) {
      if (skill) return A.skillYears[skill] > 0 ? 'YES' : 'NO';
      if (noSkill) return 'NO';
      if (/(degree|educat|certific|laptop|desktop|internet|vehicle|bike|licen[cs]e|passport|visa|references?|portfolio)/.test(q)) return null;
      return A.unlistedSkill === 'zero' ? 'NO' : null;
    }
    return null;
  }

  // ---- helpers for text boxes and option lists (chips, radios, dropdowns, checkboxes) ----
  const real = v => v != null && !/^(undefined|null|nan)?$/i.test(String(v).trim());
  // The text to type for a question with a text box, or null. A yes/no answer is written as a word only when the question is a yes/no one.
  answer.text = (qRaw, long) => {
    let v = answer(qRaw, long ? 'text' : 'field');
    if (v == null && /^\W*(are|do|does|is|will|would|can|could|have|has|did)\b/i.test(String(qRaw))) v = answer(qRaw, 'yesno');
    v = v === 'YES' ? 'Yes' : v === 'NO' ? 'No' : v === 'FLUENT' ? 'Fluent' : v;
    return real(v) ? String(v).trim() : null;
  };
  // The option label(s) to pick, [] when your answers do not cover the question. Numbers are matched to ranges ("15 Days or less",
  // "3-5 Years", "More than 3 Months").
  answer.choose = (qRaw, labels, multi) => {
    const L = (labels || []).map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean), lo = x => String(x).toLowerCase();
    const q = lo(qRaw || ''), y = answer(qRaw, 'yesno');
    if (y === 'YES' || y === 'NO') { const p = L.find(x => (y === 'YES' ? /^(yes|i agree|i accept|agree|accept)\b/i : /^no\b/i).test(x)); if (p) return [p]; }
    if (y === 'FLUENT') { const p = L.find(x => /native|bilingual|fluent|proficient|expert|advanced/i.test(x)); if (p) return [p]; }
    const f = answer(qRaw, 'field');
    if (real(f) && !/^(YES|NO|FLUENT)$/.test(f)) {
      const s = lo(f).trim(), e = esc(s);
      const p = L.find(x => lo(x) === s) || L.find(x => new RegExp('^' + e + '(?![\\d.])').test(lo(x))); if (p) return [p];
      if (/^\d+(\.\d+)?$/.test(s)) {
        const n = +s, days = /notice|join|start|days/.test(q), eps = 1e-9;
        const unit = x => days ? (/month/.test(x) ? 30 : /week/.test(x) ? 7 : /year/.test(x) ? 365 : 1) : (/month/.test(x) && !/year/.test(x) ? 1 / 12 : 1);
        const range = x => { const v = lo(x); if (/serving|already|currently/.test(v)) return null;
          if (/^immediate(ly)?\b/.test(v)) return days ? [0, 0] : null;
          const ns = (v.match(/\d+(\.\d+)?/g) || []).map(Number); if (!ns.length) return null; const u = unit(v);
          if (/\+|or more|and above|or above/.test(v)) return [ns[0] * u, Infinity];
          if (/more than|above|over|greater than/.test(v)) return [ns[0] * u + eps, Infinity];
          if (/less than|below|under/.test(v)) return [0, ns[ns.length - 1] * u - eps];
          if (/up ?to|or less|within|max/.test(v)) return [0, ns[ns.length - 1] * u];
          return ns.length >= 2 ? [ns[0] * u, ns[1] * u] : [ns[0] * u, ns[0] * u]; };
        const r = L.find(x => { const g = range(x); return g && n >= g[0] && n <= g[1]; }); if (r) return [r];
      }
    }
    if (multi) {
      const picks = L.filter(x => { const v = lo(x); return (skillIn(v) && A.skillYears[skillIn(v)] > 0) || okCity(v); });
      if (picks.length) return picks;
    }
    return [];
  };
  return answer;
}

// In Node: do the answers NOW cover every question a form stopped on? asked = [{ q, kind }] (kind: field | text | select | yesno).
// A job stopped on questions is retried only then.
function covers(A, asked) {
  const ans = makeAnswer(A || {}), real = v => v != null && !(Array.isArray(v) && !v.length) && !/^(undefined|null|NaN)$/.test(String(v).trim());
  const list = [].concat(asked || []).filter(x => x && x.q);
  return list.length > 0 && list.every(({ q, kind }) => {
    try {
      if (kind === 'yesno') return real(ans(q, 'yesno'));
      if (kind === 'select') return real(ans(q, 'yesno')) || real(ans(q, 'field'));
      return real(ans.text(q, kind === 'text'));
    } catch { return false; }
  });
}

module.exports = { makeAnswer, covers };
