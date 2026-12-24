'use strict';
// The setup and status page in the browser (served by src/web/server.js). Text from job sites and files is always put in the page
// as text (textContent), never as HTML. Every request carries the one-time key from the address bar.
(() => {
  const KEY = new URLSearchParams(location.search).get('key') || '';
  const $ = id => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (['value', 'checked', 'type', 'name', 'placeholder', 'href', 'target', 'rel', 'accept', 'min', 'max', 'disabled'].includes(k)) e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
  }
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  const doc = (name, text) => link(`docs/${name}?key=${encodeURIComponent(KEY)}`, text || 'Open the guide');

  // ---- talking to the page server ----
  async function call(path, body) {
    let r;
    try {
      r = await fetch(path, body === undefined ? { headers: { 'X-Key': KEY } } : { method: 'POST', headers: { 'X-Key': KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw { message: 'The setup page stopped answering.', next: 'The Start window may have been closed. Double-click the Start file again; it opens a new page.' };
    }
    let j = null; try { j = await r.json(); } catch { }
    if (!r.ok) throw { message: (j && j.error) || 'The setup page refused that.', next: (j && j.next) || 'Reload the page. If that does not help, close it and double-click the Start file again.' };
    return j;
  }
  const save = (step, body) => call('api/save', { step, ...body });

  function clearMsg() { const m = $('msg'); m.className = ''; m.replaceChildren(); }
  function showError(e) {
    const m = $('msg'); m.className = 'card error';
    m.replaceChildren(h('strong', {}, (e && e.message) || 'Something went wrong.'), e && e.next ? h('div', {}, 'What to do: ' + e.next) : null,
      h('div', { class: 'muted' }, link(`log?key=${encodeURIComponent(KEY)}`, 'Open the log (details for helpers)')));
    window.scrollTo(0, 0);
  }
  function showOk(text) { const m = $('msg'); m.className = 'card ok'; m.replaceChildren(text); }
  const run = p => Promise.resolve(p).catch(showError);
  function button(label, cls, fn) {
    const b = h('button', { type: 'button', class: cls }, label);
    b.addEventListener('click', async () => { clearMsg(); b.disabled = true; try { await fn(); } catch (e) { showError(e); } finally { b.disabled = false; } });
    return b;
  }
  function radios(name, options, current) {
    const els = options.map(([value, label, note]) => h('label', { class: 'choice' }, h('input', { type: 'radio', name, value, checked: value === current }), h('strong', {}, label), note ? h('div', { class: 'muted' }, note) : null));
    return { els, get: () => { const c = els.map(l => l.querySelector('input')).find(i => i.checked); return c ? c.value : null; }, inputs: els.map(l => l.querySelector('input')) };
  }
  const field = (label, input, note) => [h('label', { class: 'field' }, label), input, note ? h('div', { class: 'muted' }, note) : null];

  // ---- set up: one step at a time ----
  let S = null, step = 0, qi = 0;
  const STEPS = [['about', 'About you'], ['resume', 'Your resume'], ['llm', 'AI service'], ['email', 'Email'], ['browser', 'Browser'], ['sites', 'Job sites'], ['mode', 'Practice or live']];
  const go = n => { step = Math.max(0, Math.min(STEPS.length - 1, n)); qi = 0; renderSetup(); window.scrollTo(0, 0); };
  const backBtn = () => step > 0 ? button('Back', 'plain', () => go(step - 1)) : null;
  const skipBtn = () => button('Skip for now', 'plain', () => go(step + 1));

  const VIEWS = {
    about() {
      const qs = S.about, q = qs[qi];
      let get, first;
      const parts = [];
      if (q.kind === 'bool') {
        const r = radios('b', [['yes', 'Yes'], ['no', 'No'], ['', 'Ask me each time']], q.value);
        parts.push(...r.els); get = () => r.get() || '';
      } else {
        const inp = h('input', { type: 'text', value: q.value, placeholder: q.example ? 'For example: ' + q.example : '' });
        if (q.kind === 'num') inp.setAttribute('inputmode', 'decimal');
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') saveBtn.click(); });
        parts.push(inp); if (q.kind === 'list') parts.push(h('div', { class: 'muted' }, 'Separate several with commas.'));
        get = () => inp.value; first = inp;
      }
      const saveBtn = button('Save and next', 'main', async () => {
        const v = get(); await save('about', { field: q.key, value: v }); q.value = v;
        if (qi < qs.length - 1) { qi++; renderSetup(); } else go(step + 1);
      });
      if (first) setTimeout(() => first.focus(), 0);
      return [h('h2', {}, 'About you'),
        qi === 0 ? h('p', { class: 'muted' }, 'Your answers are typed into job applications for you. Nothing is ever invented: leave a question empty and you are asked whenever a job needs it.') : null,
        h('p', { class: 'muted' }, `Question ${qi + 1} of ${qs.length}`), h('label', { class: 'field' }, q.label), ...parts,
        h('div', {}, qi > 0 ? button('Back', 'plain', () => { qi--; renderSetup(); }) : null, saveBtn,
          button('Skip this question', 'plain', () => { if (qi < qs.length - 1) { qi++; renderSetup(); } else go(step + 1); }))];
    },
    resume() {
      const r = S.resume;
      const file = h('input', { type: 'file', accept: '.pdf,.docx,.tex,.txt' });
      async function upload(f) {
        if (!f) return;
        clearMsg();
        if (f.size > 10 * 1024 * 1024) throw { message: 'That file is larger than 10 MB, which is too big for a resume.', next: 'Save a smaller PDF and choose it again.' };
        const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej({ message: 'The file could not be read.', next: 'Choose it again, or copy it to your Desktop first.' }); fr.readAsDataURL(f); });
        const out = await save('resume', { name: f.name, data });
        r.current_path = out.current_path; renderSetup(); showOk('Resume saved.');
      }
      file.addEventListener('change', () => run(upload(file.files[0])));
      const drop = h('div', { class: 'drop' }, h('div', {}, 'Drag your resume file here'), h('div', { class: 'muted' }, 'or'), file);
      drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); run(upload(e.dataTransfer.files[0])); });
      const upd = h('input', { type: 'text', value: r.updated_path, placeholder: S.platform === 'win32' ? '%USERPROFILE%\\Downloads\\resume.pdf' : '~/Downloads/resume.pdf' });
      return [h('h2', {}, 'Your resume'),
        h('p', {}, r.current_path ? ['Your resume now: ', h('strong', {}, r.current_path)] : 'No resume chosen yet.'),
        h('p', { class: 'muted' }, 'A PDF, Word (.docx), TeX or text file. A copy is kept in the tool\'s own folder and uploaded to applications.'), drop,
        ...field('Where will a NEWER resume appear? (optional)', upd, 'For example the file in your Downloads folder. When that file is newer than the one above, it is used instead.'),
        h('div', {}, backBtn(), button('Save and next', 'main', async () => { await save('resume', { updated_path: upd.value }); r.updated_path = upd.value; go(step + 1); }), skipBtn())];
    },
    llm() {
      const L = S.llm;
      const base = h('input', { type: 'text', value: L.base_url, placeholder: 'http://localhost:3001/v1' });
      const key = h('input', { type: 'password', placeholder: L.key_set ? 'A key is saved. Leave empty to keep it.' : 'Paste your key here', autocomplete: 'off' });
      const model = h('input', { type: 'text', value: L.model || 'auto' });
      return [h('h2', {}, 'AI service (FreeLLMAPI)'),
        h('p', {}, 'The tool uses a free AI service to read your resume and to answer open questions about your own work. FreeLLMAPI gives you an address and a key. ', doc('FREELLMAPI.md', 'How to get them')),
        ...field('Address', base), ...field('Key', key, 'Saved only on this computer, in the .env file of your settings folder. It is never shown again.'),
        ...field('Model', model, 'Keep "auto" unless the guide says otherwise.'),
        h('div', {}, backBtn(), button('Save and next', 'main', async () => { await save('llm', { base_url: base.value, key: key.value, model: model.value }); L.base_url = base.value; if (key.value.trim()) L.key_set = true; go(step + 1); }), skipBtn())];
    },
    email() {
      const E = S.email;
      const r = radios('email', [['none', 'No email', 'Recommended to start. The tool sends nothing by email.'],
        ['smtp', 'Send from my email with an app password', 'Gmail or another provider. Emails wait for your approval before they are sent.'],
        ['gmail-api', 'Gmail API (advanced)', 'Needs a Google Cloud project of your own; see docs/GMAIL.md.']], E.method);
      const host = h('input', { type: 'text', value: E.smtp_host }), port = h('input', { type: 'text', value: E.smtp_port }), user = h('input', { type: 'text', value: E.smtp_user, placeholder: 'you@example.com' });
      const pass = h('input', { type: 'password', placeholder: E.pass_set ? 'An app password is saved. Leave empty to keep it.' : 'Paste the app password', autocomplete: 'off' });
      const smtp = h('div', {}, ...field('Your email address', user), ...field('App password', pass, ['Not your normal password: an app password. ', doc('GMAIL.md', 'How to create one')]), ...field('Server', host), ...field('Port', port));
      const sync = () => { smtp.style.display = r.get() === 'smtp' ? '' : 'none'; };
      r.inputs.forEach(i => i.addEventListener('change', sync)); sync();
      return [h('h2', {}, 'Email'), ...r.els, smtp,
        h('div', {}, backBtn(), button('Save and next', 'main', async () => {
          const out = await save('email', { method: r.get(), smtp_host: host.value, smtp_port: port.value, smtp_user: user.value, smtp_pass: pass.value });
          E.method = r.get(); if (pass.value.trim()) E.pass_set = true; go(step + 1); if (out.note) showOk(out.note);
        }), skipBtn())];
    },
    browser() {
      const B = S.browser;
      const r = radios('be', [['mcp', 'My own Chrome (recommended)', 'You stay logged in to the job sites. Chrome must be open while the tool works.'],
        ['chromium', 'A separate browser of the tool', 'For people who know the command line: you log in to each site once with "autoapply login".']], B.backend);
      const prof = h('input', { type: 'text', value: B.profile }), udd = h('input', { type: 'text', value: B.user_data_dir });
      const tok = h('input', { type: 'password', placeholder: B.token_set ? 'A token is saved. Leave empty to keep it.' : 'Paste the token here', autocomplete: 'off' });
      const mcp = h('div', {},
        h('ol', { class: 'help' },
          h('li', {}, 'Open Chrome in the profile where you are logged in to LinkedIn, Naukri and the other sites. Do the next steps in that window.'),
          h('li', {}, 'Install the Playwright Extension: ', link('https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm', 'open it in the Chrome Web Store'), ', click "Add to Chrome", then "Add extension".'),
          h('li', {}, 'Click the Playwright Extension icon at the top right of Chrome (in the puzzle-piece menu). Copy the value named PLAYWRIGHT_MCP_EXTENSION_TOKEN and paste it in "Token" below.'),
          h('li', {}, 'Type chrome://version in the address bar and press Enter. Find "Profile Path". Its last part (for example Default or Profile 2) goes in "Profile folder name".'),
          h('li', {}, 'Optional: copy the whole Profile Path without its last part into "Chrome user data folder". Then the tool also checks the folder.')),
        h('p', { class: 'muted' }, doc('BROWSER.md', 'The full browser guide')),
        ...field('Token', tok, 'Saved only in the .env file on this computer, never shown again.'), ...field('Profile folder name', prof), ...field('Chrome user data folder (optional)', udd));
      const sync = () => { mcp.style.display = r.get() === 'mcp' ? '' : 'none'; };
      r.inputs.forEach(i => i.addEventListener('change', sync)); sync();
      return [h('h2', {}, 'Browser'), ...r.els, mcp,
        h('div', {}, backBtn(), button('Save and next', 'main', async () => {
          const out = await save('browser', { backend: r.get(), profile: prof.value, user_data_dir: udd.value, token: tok.value });
          B.backend = r.get(); B.profile = prof.value; B.user_data_dir = udd.value; if (tok.value.trim()) B.token_set = true; go(step + 1); if (out.note) showOk(out.note);
        }), skipBtn())];
    },
    sites() {
      const rows = S.sites.map(x => ({ x, on: h('input', { type: 'checkbox', checked: x.enabled }), cap: h('input', { type: 'number', value: String(x.daily_cap), min: '0', max: '500' }) }));
      const total = h('input', { type: 'number', value: String(S.daily_total_cap), min: '0', max: '500' });
      return [h('h2', {}, 'Job sites'), h('p', { class: 'muted' }, 'Tick the sites to use, and how many applications each may make per day. Log in to them in your Chrome as usual.'),
        h('table', {}, h('tr', {}, h('th', {}, 'Use'), h('th', {}, 'Site'), h('th', {}, 'Per day')),
          rows.map(({ x, on, cap }) => h('tr', {}, h('td', {}, on), h('td', {}, x.name, !x.applies ? h('div', { class: 'muted' }, 'only lists jobs, never applies') : x.experimental ? h('div', { class: 'muted' }, 'experimental') : null), h('td', {}, cap)))),
        ...field('All sites together, per day', total),
        h('div', {}, backBtn(), button('Save and next', 'main', async () => {
          const sites = {}; for (const { x, on, cap } of rows) sites[x.name] = { enabled: on.checked, daily_cap: cap.value === '' ? 0 : +cap.value };
          await save('sites', { sites, daily_total_cap: +total.value });
          for (const { x, on, cap } of rows) { x.enabled = on.checked; x.daily_cap = +cap.value; } S.daily_total_cap = +total.value; go(step + 1);
        }), skipBtn())];
    },
    mode() {
      const r = radios('mode', [['dry-run', 'Practice (dry run)', 'Recommended. The tool fills the forms and stops before Submit. Nothing is sent.'],
        ['live', 'Live', 'The tool really submits applications for you, within the daily limits.']], 'dry-run');
      const conf = h('input', { type: 'text', placeholder: S.livePhrase, autocomplete: 'off' });
      const live = h('div', { class: 'warn' }, h('p', {}, 'Live mode sends real applications in your name. Check several practice runs on the Status page first.'),
        ...field(`To turn it on, type: ${S.livePhrase}`, conf));
      const sync = () => { live.style.display = r.get() === 'live' ? '' : 'none'; };
      r.inputs.forEach(i => i.addEventListener('change', sync)); sync();
      return [h('h2', {}, 'Practice or live'), h('p', {}, 'Now: ', h('strong', {}, S.mode === 'live' ? 'Live' : 'Practice (dry run)')), ...r.els, live,
        h('div', {}, backBtn(), button('Save and finish', 'main', async () => {
          const out = await save('mode', { mode: r.get(), confirm: conf.value }); S.mode = out.mode;
          tab('status'); showOk('Setup is saved. Next: click "Run the check" below. Then turn on the background run.');
        }))];
    },
  };
  function renderSetup() {
    $('view').replaceChildren(h('div', { class: 'card' },
      h('div', { class: 'steps' }, STEPS.map(([, t], i) => { const s = h('span', { class: i === step ? 'on' : '' }, `${i + 1}. ${t}`); return s; })),
      ...VIEWS[STEPS[step][0]]()));
  }

  // ---- status ----
  async function renderStatus() {
    const st = await call('api/status'), v = $('view');
    const doctorOut = h('div', {});
    const cards = [
      h('div', { class: 'card' }, h('h2', {}, 'Overview'),
        h('p', {}, 'Mode: ', st.mode === 'live' ? h('strong', { class: 'bad' }, 'LIVE: applications are submitted') : h('strong', {}, 'Practice (dry run): nothing is submitted')),
        h('p', {}, 'Last activity: ', st.last ? `${st.last.day} ${st.last.time}, ${st.last.what}${st.last.site ? ' on ' + st.last.site : ''}: ${st.last.text}` : 'nothing has run yet.'),
        h('p', {}, `Applied today: ${st.applied_today}. Applied in the last 7 days: ${st.applied_week}. Practice runs today: ${st.practice_today}.`),
        button('Refresh', 'plain', renderStatus)),
      h('div', { class: 'card' }, h('h2', {}, 'Background run'),
        st.background.unsupported ? h('p', {}, 'Not available on this system.') :
          h('p', {}, st.background.on ? 'ON: the tool runs by itself every few minutes while you are logged in. Keep Chrome open.' : 'OFF: the tool only runs when you start it.'),
        st.background.unsupported ? null : button(st.background.on ? 'Turn off' : 'Turn on', 'main', async () => { await call('api/background', { on: !st.background.on }); await renderStatus(); showOk(`The background run is now ${st.background.on ? 'off' : 'on'}.`); })),
      h('div', { class: 'card' }, h('h2', {}, 'Questions waiting for you'),
        st.questions.length ? null : h('p', {}, 'No questions are waiting for you.'),
        st.questions.map(q => {
          const inp = h('input', { type: 'text', placeholder: 'Your answer' });
          return h('div', { class: 'item' }, h('div', {}, h('strong', {}, q.q)),
            h('div', { class: 'muted' }, q.from_resume ? 'From your resume' : q.jobs.length ? 'Stopped: ' + q.jobs.join('; ') : ''), inp,
            button('Save answer', 'main', async () => { await call('api/answer', { key: q.key, text: inp.value }); await renderStatus(); showOk('Saved. Jobs that stopped on this question are tried again in the next run.'); }),
            button('Never ask', 'plain', async () => { await call('api/answer', { key: q.key, skip: true }); await renderStatus(); }));
        })),
      h('div', { class: 'card' }, h('h2', {}, 'Apply later (needs you)'),
        st.needs.length ? h('p', { class: 'muted' }, 'The tool stopped on these jobs. Open one to apply yourself, then click Done.') : h('p', {}, 'Nothing needs you.'),
        st.needs.map(x => h('div', { class: 'item' }, h('strong', {}, `${x.site}: ${x.company} ${x.title}`), h('div', { class: 'muted' }, x.why),
          /^https?:\/\//.test(x.url) ? link(x.url, 'Open the job') : null, ' ',
          button('Done', 'plain', async () => { await call('api/needs-done', { url: x.url }); await renderStatus(); })))),
      h('div', { class: 'card' }, h('h2', {}, 'Check everything'), h('p', { class: 'muted' }, 'Checks your answers, resume, AI service, browser and email. Takes up to a minute.'),
        button('Run the check (doctor)', 'main', async () => {
          doctorOut.replaceChildren(h('p', {}, 'Checking…'));
          try {
            const r = await call('api/doctor', {});
            doctorOut.replaceChildren(...r.items.map(i => h('div', { class: 'item' }, h('span', { class: i.ok ? 'good' : 'bad' }, i.ok ? 'OK' : 'Needs attention'), ' ', i.text, i.next ? h('div', { class: 'muted' }, 'What to do: ' + i.next) : null)));
          } catch (e) { doctorOut.replaceChildren(); throw e; }
        }), doctorOut),
      h('p', { class: 'muted' }, link(`log?key=${encodeURIComponent(KEY)}`, 'Open the log'), ' · ', doc('START-HERE.md', 'Start-here guide')),
    ];
    v.replaceChildren(...cards);
  }

  function tab(which) {
    $('tab-setup').className = which === 'setup' ? 'on' : ''; $('tab-status').className = which === 'status' ? 'on' : '';
    if (which === 'setup') renderSetup(); else run(renderStatus());
  }
  $('tab-setup').addEventListener('click', () => { clearMsg(); tab('setup'); });
  $('tab-status').addEventListener('click', () => { clearMsg(); tab('status'); });
  run(call('api/state').then(s => { S = s; tab(S.resume.current_path && S.llm.base_url ? 'status' : 'setup'); }));
})();
