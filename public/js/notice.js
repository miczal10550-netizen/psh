/* ---------------------------------------------------------------------------
   The notice. Shown once, the first time somebody opens the site on a device,
   with a Continue button that will not work until it has counted down. The
   same panel is re-openable any time from the Notice button in the top bar,
   without the wait.
--------------------------------------------------------------------------- */

const Notice = {
  KEY: 'psh.notice.seen',

  seen() {
    return !!Store.get(this.KEY);
  },

  markSeen() {
    Store.set(this.KEY, new Date().toISOString());
  },

  /* notice: { title, body, seconds, linkUrl, linkLabel }
     wait:   true on a first visit, false when somebody asks to re-read it. */
  show(notice, { wait = false } = {}) {
    return new Promise((resolve) => {
      const seconds = wait ? Math.max(0, Number(notice.seconds) || 0) : 0;
      let left = seconds;

      const count = el('span.count');
      const button = el('button.notice-go', { type: 'button', disabled: left > 0 });
      const drain = el('i', { style: { width: '100%' } });
      const bar = el('div.notice-wait', { hidden: left === 0 }, drain);

      const label = wait ? 'Continue' : 'Close';
      const paint = () => {
        if (left > 0) {
          fill(button, label, ' ', count);
          count.textContent = `(${left})`;
          drain.style.width = `${(left / seconds) * 100}%`;
        } else {
          button.disabled = false;
          button.textContent = label;
          bar.hidden = true;
        }
      };
      paint();

      const timer = left > 0 ? setInterval(() => { left -= 1; paint(); if (left <= 0) clearInterval(timer); }, 1000) : null;

      const close = () => {
        if (button.disabled) return;
        if (timer) clearInterval(timer);
        this.markSeen();
        document.removeEventListener('keydown', onKey);
        back.remove();
        document.body.classList.remove('has-notice');
        resolve();
      };

      // Escape only helps once the wait is over -- otherwise it is a way around it.
      const onKey = (e) => { if (e.key === 'Escape' && !button.disabled) close(); };

      button.addEventListener('click', close);

      const panel = el('div.notice', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Notice' },
        el('div.notice-head', {},
          el('span.tag', {}, wait ? 'Please read before you go in' : 'Notice'),
          notice.title ? el('h2', { text: notice.title }) : null,
        ),
        el('div.notice-body', {},
          el('p', { text: notice.body || '' }),
        ),
        el('div.notice-foot', {},
          button,
          bar,
          notice.docUrl && /^https?:\/\//i.test(notice.docUrl)
            ? el('a.doclink', { href: notice.docUrl, target: '_blank', rel: 'noopener noreferrer' },
                el('span', { text: notice.docLabel || 'Open the document' }),
                el('span.arrow', {}, '↗'))
            : null,
        ),
      );

      const back = el('div.notice-back', {}, panel);
      document.body.append(back);
      document.body.classList.add('has-notice');
      button.focus({ preventScroll: true });
    });
  },

  /* Wire up the top bar's Notice button. Safe to call on every page. */
  attach(config) {
    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-notice]');
      if (!trigger) return;
      e.preventDefault();
      Notice.show(config.notice || {}, { wait: false });
    });
  },
};

window.Notice = Notice;
