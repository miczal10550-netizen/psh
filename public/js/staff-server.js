/* Staff -> Server (owner only): restart or stop the site's own process. */
(() => {
  const { el, fill, api, toast, confirmBox, whenFull, ago } = window.UI;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* Ask for a restart, then wait until a server with a newer start time
     answers. Resolves true once it is back. Used by Updates as well. */
  Staff.restartServer = async (button) => {
    const yes = await confirmBox({
      title: 'Restart the server?',
      body: 'The site goes away for a few seconds and comes back. Everybody stays signed in. Anything being typed and not yet saved may need sending again.',
      confirmLabel: 'Restart',
    });
    if (!yes) return false;
    return Staff.busy(button, 'Restarting…', async () => {
      let before;
      try { before = (await api.post('/api/admin/server/restart')).startedAt; }
      catch (err) { toast(err.message, 'bad'); return false; }
      for (let i = 0; i < 40; i++) {
        await sleep(1000);
        try {
          const res = await fetch('/api/admin/server', { credentials: 'same-origin' });
          if (res.ok && (await res.json()).startedAt !== before) { toast('The server is back.', 'good'); return true; }
        } catch { /* still down */ }
      }
      toast('The server has not come back yet. Check the host’s console.', 'bad');
      return false;
    });
  };

  /* Bytes as a short "4.8 GB" (two or three significant figures). */
  const fmtBytes = (n) => {
    if (!n || n < 0) return '0 B';
    if (n < 1024) return `${Math.round(n)} B`;
    const u = ['KB', 'MB', 'GB', 'TB']; let i = -1; let v = n;
    do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
    return `${v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${u[i]}`;
  };
  const duration = (ms) => {
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m`;
    return `${s}s`;
  };

  /* A used-out-of-total bar: label, "used / total", percentage, colored by
     how full it is. `extra` is small print under it (e.g. the breakdown). */
  const meter = (label, used, total, extra) => {
    const pct = total > 0 ? Math.round((used / total) * 100) : 0;
    const level = pct >= 90 ? 'hot' : pct >= 75 ? 'warm' : 'ok';
    return el('div.srv-meter', {},
      el('div.srv-mtop', {},
        el('span.srv-mlabel', { text: label }),
        el('span.srv-mval', {}, `${fmtBytes(used)} / ${fmtBytes(total)}`),
        el('span.srv-mpct', { text: `${pct}%` })),
      el('div.srv-mtrack', {}, el(`span.srv-mfill.${level}`, { style: `width:${Math.max(1, Math.min(100, pct))}%` })),
      extra ? el('div.srv-mextra', { text: extra }) : null);
  };

  Staff.register({
    id: 'server', label: 'Server', group: 'Owner', perm: 'open.server',
    async render(host) {
      const body = el('div.view-body');
      let stopped = false, timer = null, paused = false;
      Staff.onLeave(() => clearInterval(timer));

      async function stop() {
        const out = await Staff.dialog({
          title: 'Stop the server?',
          body: 'The whole site goes offline for everybody, including this page. It cannot be started again from here: you have to press Start in your host’s panel. Type your password to go ahead.',
          saveLabel: 'Stop the server', danger: true,
          fields: [el('label.field', {}, el('span', {}, 'Your password'),
            el('input', { type: 'password', name: 'password', autocomplete: 'current-password', maxlength: 200, required: true }))],
          onSave: (form) => api.post('/api/admin/server/stop', { password: form.password.value }),
        });
        if (!out) return;
        stopped = true;
        paint(null);
      }

      /* Standby: the switch and its two percents. Drawn once, so typing in it is not interrupted by the live numbers. */
      const standbyHost = el('div');
      function paintStandby(site) {
        if (!site) return fill(standbyHost);
        const lim = site.limits || { pauseMin: 20, pauseMax: 99, gap: 10, resumeMin: 5 };
        const at = el('input', { type: 'number', name: 'pauseAt', min: lim.pauseMin, max: lim.pauseMax, step: 1, value: site.pauseAt, inputmode: 'numeric', required: true });
        const below = el('input', { type: 'number', name: 'resumeBelow', min: lim.resumeMin, max: lim.pauseMax - lim.gap, step: 1, value: site.resumeBelow, inputmode: 'numeric', required: true });
        const state = el('span.pill', {});
        const say = (x) => { state.textContent = !x.on ? 'Disabled' : x.standby ? 'Paused now' : 'Enabled'; state.className = `pill ${!x.on ? '' : x.standby ? 'bad' : 'good'}`; };
        say(site);
        const send = async (body, btn, done) => {
          btn.disabled = true;
          try { const out = await api.post('/api/admin/server/standby', body); toast(done, 'good'); paintStandby(out.site); }
          catch (err) { toast(err.message, 'bad'); btn.disabled = false; }
        };
        fill(standbyHost, Staff.panel('Standby',
          el('div.upbox', {},
            el('p.uplead', {}, 'When the site gets close to its processor limit it pauses for everybody for a few seconds, shows “Temporary standby mode”, and carries on by itself once the load is down. Nobody is signed out. Disabled, the site never pauses itself.'),
            el('div.uprow.sb-state', {}, el('span.k', {}, 'Standby is'), state,
              site.on
                ? el('button.btn-sm', { type: 'button', onclick: (e) => send({ on: false }, e.currentTarget, 'Standby is disabled.') }, 'Disable standby')
                : el('button.btn-sm.btn-primary', { type: 'button', onclick: (e) => send({ on: true }, e.currentTarget, 'Standby is enabled.') }, 'Enable standby')),
            el('form.sb-form', { onsubmit: (e) => {
              e.preventDefault();
              send({ pauseAt: Number(at.value), resumeBelow: Number(below.value) }, e.currentTarget.querySelector('button'), 'Standby percents saved.');
            } },
              el('label.field', {}, el('span', {}, 'Pause at (%)'), at),
              el('label.field', {}, el('span', {}, 'Carry on under (%)'), below),
              el('button.btn-primary', { type: 'submit' }, 'Save percents')),
            el('p.uplead.sb-hint', {}, `Pause at: ${lim.pauseMin} to ${lim.pauseMax}. Carry on under: at least ${lim.gap} lower, so the site does not flick in and out. From the server’s console: standby=enable, standby=disable, standby=85.`))));
      }

      /* Only the live numbers; redrawn every couple of seconds. */
      const statsHost = el('div.srv-live');
      const paintStats = (s) => {
        const m = s.memory || {}; const cpu = s.cpu || {}; const st = s.storage || {};
        const cpuPct = typeof cpu.busyPct === 'number' ? cpu.busyPct : null;
        const cpuLevel = cpuPct == null ? 'ok' : cpuPct >= 90 ? 'hot' : cpuPct >= 70 ? 'warm' : 'ok';
        fill(statsHost,
          Staff.panel('Memory',
            el('div.srv-pad', {},
              meter('Machine memory', m.machineUsed, m.machineTotal, `This site is using ${fmtBytes(m.rss)} of it`),
              el('div.kv.srv-kv', {},
                [['This site (RSS)', fmtBytes(m.rss)], ['JavaScript heap', `${fmtBytes(m.heapUsed)} of ${fmtBytes(m.heapTotal)}`], ['Off-heap', fmtBytes(m.external)]]
                  .map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v })))))),
          Staff.panel('Processor',
            el('div.srv-pad', {},
              el('div.srv-meter', {},
                el('div.srv-mtop', {}, el('span.srv-mlabel', {}, 'In use now'),
                  el('span.srv-mpct.big', { text: cpuPct == null ? '…' : `${cpuPct}%` })),
                el('div.srv-mtrack', {}, el(`span.srv-mfill.${cpuLevel}`, { style: `width:${cpuPct == null ? 0 : Math.max(1, cpuPct)}%` }))),
              el('div.kv.srv-kv', {},
                [cpu.site ? ['This site', `${cpu.site.pct}% of its share (${cpu.site.ceilingCores < 1 ? `${Math.round(cpu.site.ceilingCores * 100)}% of one core, set by the host` : 'one core'}) · highest ${cpu.site.peak}%`] : null,
                  cpu.site ? ['Standby', !cpu.site.on ? 'Disabled' : cpu.site.standby ? 'ON NOW — the site is paused for everyone' : `Ready · pauses at ${cpu.site.pauseAt}%, carries on under ${cpu.site.resumeBelow}% · ${cpu.site.times ? `used ${cpu.site.times} time${cpu.site.times === 1 ? '' : 's'} since the last restart, last for ${cpu.site.lastFor} s` : 'not needed since the last restart'}`] : null,
                  ['Cores', String(cpu.cores || '—')], ['Load (1 / 5 / 15 min)', (cpu.load || []).map((n) => n.toFixed(2)).join('  /  ') || '—'], cpu.model ? ['Chip', cpu.model] : null]
                  .filter(Boolean).map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v })))))),
          Staff.panel('Storage',
            el('div.srv-pad', {},
              st.total ? meter('Disk', st.used, st.total, `${fmtBytes(st.total - st.used)} free`) : el('p.uplead', {}, 'Disk space is not readable on this host.'),
              el('div.kv.srv-kv', {},
                [['Database', fmtBytes(st.db)], ['Uploaded files', fmtBytes(st.uploads)]]
                  .map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v })))))),
          Staff.panel('Running',
            el('div.kv.srv-kv', {},
              [['Started', `${whenFull(s.startedAt)} (${ago(s.startedAt)})`],
               ['Up for', duration(s.uptimeMs || 0)],
               ['Node', s.node],
               s.platform ? ['System', s.platform] : null]
                .filter(Boolean).map(([k, v]) => el('div.kvrow', {}, el('span.k', { text: k }), el('span.v', { text: v }))))));
      };

      function paint(s) {
        clearInterval(timer);
        if (stopped) {
          return fill(body, el('div.upalert', { role: 'status' },
            el('strong', {}, 'The server is stopped'),
            el('p', {}, 'The site is offline. Start it again from your host’s panel or console, then reload this page.')));
        }
        paintStats(s);
        paintStandby(s.cpu && s.cpu.site);
        fill(body,
          s.updateWaiting ? el('div.upalert', { role: 'status' },
            el('strong', {}, s.updateWaiting === 'install' ? 'An update is waiting for npm install and a restart' : 'An update is waiting for a restart'),
            el('p', {}, s.updateWaiting === 'install'
              ? 'Run “npm install” in the host’s console first, then restart.'
              : 'Press Restart to finish installing it.')) : null,
          statsHost,
          standbyHost,
          Staff.panel('Restart',
            el('div.upbox', {},
              el('p.uplead', {}, s.canRestart
                ? 'Stops the server and starts it again straight away. Takes a few seconds. Use it after an update that asks for a restart.'
                : 'This server was started in a way that cannot restart itself yet. Restart it once from the host’s panel or console; after that this button works.'),
              el('div.uprow', {}, el('button.btn-primary', { type: 'button', disabled: !s.canRestart,
                onclick: async (e) => { paused = true; const ok = await Staff.restartServer(e.target); paused = false; if (ok) load(); } }, 'Restart the server')))),
          Staff.panel('Stop',
            el('div.upbox', {},
              el('p.uplead', {}, 'Takes the whole site offline. It stays off until you start it again from your host’s panel; this page cannot start it.'),
              el('div.uprow', {}, el('button.btn-danger', { type: 'button', onclick: stop }, 'Stop the server')))),
        );
        /* Keep the numbers live without redrawing the buttons. */
        timer = setInterval(async () => {
          if (paused || stopped || document.hidden || Staff.current !== 'server') return;
          try { paintStats(await api.get('/api/admin/server')); } catch { /* transient */ }
        }, 2500);
      }

      async function load() { paint(await api.get('/api/admin/server')); }

      fill(host, Staff.header('Server', 'Live memory, processor and storage, and the buttons to restart or stop the site.'), body);
      await load();
    },
  });
})();
