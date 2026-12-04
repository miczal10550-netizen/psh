/* ---------------------------------------------------------------------------
   One month grid, used twice: staff click it to set days, students just read
   it. A date is either set by hand or predicted from the weekly pattern, and
   the grid never lets those two look the same. 
--------------------------------------------------------------------------- */

const CalendarView = {
  /* opts:
       config   the usual payload
       month    a Date inside the month to draw
       onPick   given a Date -> the cells become buttons; omit for read-only
       onMonth  given a Date -> called when the arrows move                  */
  render(opts) {
    /* extra(day) -> nodes added to that day's square (a student's own items on the Calendar page) */
    const { config, month, onPick, onMonth, extra = null } = opts;
    const S = window.Sched;

    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = S.addDays(first, -first.getDay());
    const today = S.dateKey(new Date());

    const cells = [];
    for (let i = 0; i < 42; i++) {
      const day = S.addDays(start, i);
      const info = S.dayTypeFor(config, day);
      const outside = day.getMonth() !== month.getMonth();

      const kids = [
        el('span.n', { text: String(day.getDate()) }),
        el('span.type', {},
          el('i', { style: { background: info.template ? info.template.color : 'var(--line)' } }),
          el('span', { text: info.template ? info.template.name : 'No school' }),
        ),
        info.set && info.note ? el('span.note', { text: info.note }) : null,
        info.predicted ? el('span.pred', {}, 'predicted') : null,
        extra ? extra(day) : null,
      ];

      // el() reads the first word as the tag name, so the tag has to be there.
      const classes = ['calcell'];
      if (outside) classes.push('out');
      if (S.dateKey(day) === today) classes.push('today');
      classes.push(info.set ? 'is-set' : 'is-pred');
      const spec = `${onPick ? 'button' : 'div'}.${classes.join('.')}`;

      const title = info.set
        ? `Set by hand${info.note ? ` — ${info.note}` : ''}`
        : 'Nobody has set this date. Shown from the usual weekly pattern.';

      cells.push(onPick
        ? el(spec, { onclick: () => onPick(day), title, type: 'button' }, kids)
        : el(spec, { title }, kids));
    }

    const step = (n) => onMonth && onMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

    return el('div', {},
      el('div.calhead', {},
        el('h3', { text: month.toLocaleDateString([], { month: 'long', year: 'numeric' }) }),
        el('span.spacer'),
        el('button.btn-sm', { onclick: () => step(-1), 'aria-label': 'Previous month' }, '←'),
        el('button.btn-sm', { onclick: () => onMonth && onMonth(new Date()) }, 'Today'),
        el('button.btn-sm', { onclick: () => step(1), 'aria-label': 'Next month' }, '→'),
      ),

      el('div.calgrid', {},
        ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => el('div.dow', { text: d })),
        cells,
      ),

      el('div.callegend', {},
        config.templates.map((t) => el('span', {}, el('i', { style: { background: t.color } }), t.name)),
        el('span', {}, el('i', { style: { background: 'var(--line)' } }), 'No school'),
        el('span', { style: { marginLeft: 'auto' } }, el('i', { class: 'hollow' }), 'Hollow = predicted, not set'),
      ),

      this.footnote(),
    );
  },

  /* The line that keeps students honest about what they are looking at. */
  footnote() {
    return el('div.calfoot', {},
      el('span.mark', {}, '!'),
      el('span', {},
        'Days marked ', el('b', {}, 'predicted'),
        ' are a guess from the usual weekly pattern — nobody has confirmed them, and they can be wrong. ',
        'Only the days shown in full color with a dot have actually been set. ',
        'Check with your teacher before relying on a predicted day.',
      ),
    );
  },
};

window.CalendarView = CalendarView;
