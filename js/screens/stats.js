// Reading habit. Every figure here is worked out from the sessions table.
import { getSettings, saveSettings } from '../db.js';
import { html, raw, icon, toast } from '../ui.js';
import { bus } from '../bus.js';
import { habit as loadHabit, wordCounts, bestHour, minutesOn, STREAK_SECONDS } from '../features/stats.js';
import { nudgeLabel } from '../features/banners.js';
import { dayKey, addDays, startOfDay, monthName, fmtMonthYear, fmtHourRange, fmtClock, debounce } from '../util.js';

const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const mem = { view: 'week', monthShift: 0 };

export const hoursLabel = (mins) => (mins < 60 ? { big: String(mins), small: 'min' } : { big: `${Math.floor(mins / 60)} h ${mins % 60}`, small: 'min' });
// Five shades, scaled to the daily goal.
export function shade(mins, goal) {
  if (mins <= 0) return 0;
  if (mins < goal * 2 / 3) return 1;
  if (mins < goal * 7 / 6) return 2;
  if (mins < goal * 5 / 3) return 3;
  return 4;
}
const mondayOf = (d) => { const x = startOfDay(d); return addDays(x, -((x.getDay() + 6) % 7)); };

export async function render(root) {
  let alive = true;

  async function draw() {
    const now = new Date();
    const [hb, wc] = await Promise.all([loadHabit(now), wordCounts(now)]);
    if (!alive) return;
    const { days, goal, minutes, seconds, streak, sessions } = hb;
    const todayKey = dayKey(now);
    const settings = getSettings();

    // this week, Monday to Sunday
    const monday = mondayOf(now);
    const week = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i), key = dayKey(d);
      week.push({ d, key, min: minutesOn(days, key), today: key === todayKey, future: d > now && key !== todayKey });
    }
    const weekMinutes = week.reduce((n, x) => n + x.min, 0);
    const wk = hoursLabel(weekMinutes);

    // the month on show
    const shown = new Date(now.getFullYear(), now.getMonth() + mem.monthShift, 1);
    const inMonth = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
    const isThisMonth = mem.monthShift === 0;
    const month = [];
    for (let n = 1; n <= inMonth; n++) {
      const d = new Date(shown.getFullYear(), shown.getMonth(), n), key = dayKey(d);
      month.push({ n, d, key, min: minutesOn(days, key), today: key === todayKey, future: startOfDay(d) > startOfDay(now) });
    }
    const thisMonthKey = todayKey.slice(0, 7);
    let pagesMonth = 0;
    for (const [key, v] of days) if (key.startsWith(thisMonthKey)) pagesMonth += v.pages || 0;
    const elapsed = month.filter((x) => !x.future);
    const readDays = elapsed.filter((x) => x.min > 0).length;

    // streak card
    const need = Math.max(0, Math.ceil((STREAK_SECONDS - seconds) / 60));
    const streakLine = streak.todayDone ? 'Today is counted. See you tomorrow.'
      : streak.current ? `${need} more ${need === 1 ? 'minute' : 'minutes'} today keeps it going.`
      : `${need} ${need === 1 ? 'minute' : 'minutes'} of reading today starts one.`;

    // chart
    const bars = mem.view === 'week' ? week : month;
    // 2.5 px a minute as in the design, less when a long day or a high goal would not fit
    const scale = Math.min(2.5, 132 / Math.max(goal, ...bars.map((b) => b.min), 1));
    const goalBottom = 22 + Math.round(goal * scale);
    const chartTitle = mem.view === 'week'
      ? `Minutes read, ${week[0].d.getDate()}${week[0].d.getMonth() !== week[6].d.getMonth() ? ' ' + monthName(week[0].d.getMonth()) : ''} to ${week[6].d.getDate()} ${monthName(week[6].d.getMonth())}`
      : `Minutes read, ${monthName(shown.getMonth())}${shown.getFullYear() !== now.getFullYear() ? ' ' + shown.getFullYear() : ''}`;
    const barHtml = (b, k) => {
      const h = b.min > 0 ? Math.max(4, Math.round(b.min * scale)) : 0;
      const cls = b.today ? 'today' : b.future ? 'future' : b.min >= goal ? 'met' : 'low';
      const label = mem.view === 'week' ? (b.today ? 'Today' : DAY[k]) : (b.n === 1 || b.n % 5 === 0 || b.today ? String(b.n) : '');
      return html`<div class="st-bar ${cls}" role="listitem" aria-label="${b.d.getDate()} ${monthName(b.d.getMonth())}, ${b.future ? 'not yet' : b.min + ' min'}">
        <span class="st-bar-num" aria-hidden="true">${b.future || (mem.view === 'month' && !b.today) ? '' : b.min}</span>
        <span class="st-bar-fill" style="height:${h}px"></span>
        <span class="st-bar-day" aria-hidden="true">${label}</span></div>`;
    };

    // calendar
    const lead = (shown.getDay() + 6) % 7;
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(raw('<div class="st-cell blank" aria-hidden="true"></div>'));
    for (const c of month) {
      const title = `${c.n} ${monthName(shown.getMonth())}` + (c.future ? '' : `, ${c.min} min`);
      cells.push(html`<div class="st-cell ${c.future ? 'future' : 's' + shade(c.min, goal)}${c.today ? ' today' : ''}" role="listitem" title="${title}" aria-label="${title}">${c.n}</div>`);
    }

    // best hour and nudge
    const hour = bestHour(sessions, now);
    const suggested = hour === null ? '20:45' : `${String((hour + 23) % 24).padStart(2, '0')}:45`;
    const nudgeOn = !!settings.nudgeTime;
    const nudgeTime = settings.nudgeTime || suggested;

    root.innerHTML = html`<div class="screen stats">
      <header class="lib-head"><div><h1 class="h1">Reading habit</h1><p class="sub">${fmtMonthYear(now)}</p></div>
        <div class="seg" role="group" aria-label="Period">
          <button type="button" data-view="week" aria-pressed="${mem.view === 'week'}">Week</button>
          <button type="button" data-view="month" aria-pressed="${mem.view === 'month'}">Month</button>
          <a href="#/year">Year</a></div></header>

      <div class="st-top">
        <section class="st-streak" aria-label="Streak">${icon('flame', 30, 1.7)}
          <p class="st-streak-num">${streak.current} ${streak.current === 1 ? 'day' : 'days'}</p>
          <p class="st-streak-sub">Current streak. Your best is ${streak.best}.</p>
          <p class="st-streak-foot">${streakLine}</p></section>
        <div class="st-tiles">
          <div class="st-tile"><p>Today</p><p class="st-num">${minutes} <span>of ${goal} min</span></p></div>
          <div class="st-tile"><p>This week</p><p class="st-num">${wk.big} <span>${wk.small}</span></p></div>
          <div class="st-tile"><p>Pages this month</p><p class="st-num">${pagesMonth.toLocaleString('en-GB')}</p></div>
          <a class="st-tile" href="#/words"><p>Words learned</p><p class="st-num">${wc.learned} <span>of ${wc.saved}</span></p></a>
        </div>
      </div>

      <section class="st-chart" aria-label="${mem.view === 'week' ? 'Minutes read this week' : 'Minutes read this month'}">
        <div class="st-chart-head"><h2>${chartTitle}</h2><span>Goal ${goal} min a day</span></div>
        <div class="st-plot ${mem.view}">
          <div class="st-goal" aria-hidden="true" style="bottom:${goalBottom}px"></div>
          <span class="st-goal-label" aria-hidden="true" style="bottom:${goalBottom + 4}px">${goal} min</span>
          <div class="st-bars" role="list">${bars.map(barHtml)}</div>
        </div>
      </section>

      <div class="st-bottom">
        <section class="st-cal" aria-label="${monthName(shown.getMonth())} reading calendar">
          <div class="st-cal-head">
            <h2>${monthName(shown.getMonth())}${shown.getFullYear() !== now.getFullYear() ? ' ' + shown.getFullYear() : ''}</h2>
            <span class="st-cal-count">${readDays} of ${elapsed.length} days</span>
            <span class="st-cal-nav"><button type="button" data-month="-1" aria-label="Earlier month">${icon('left', 18, 2)}</button><button type="button" data-month="1" aria-label="Later month" ${isThisMonth ? 'disabled' : ''}>${icon('right', 18, 2)}</button></span>
          </div>
          <div class="st-cal-days" aria-hidden="true"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
          <div class="st-cal-grid" role="list">${cells}</div>
        </section>
        <section class="st-hour" aria-label="Your best hour">
          <p class="label label-gold">Your best hour</p>
          <p class="st-hour-big">${hour === null ? 'Not known yet' : fmtHourRange(hour)}</p>
          <p class="st-hour-text">${hour === null
            ? `Read on a few days and Margin will find the hour that suits you. A quiet nudge at ${nudgeLabel(nudgeTime)} protects the streak on busy days.`
            : `Most of your pages get read here. A quiet nudge at ${nudgeLabel(nudgeTime)} protects the streak on busy days.`}</p>
          <p class="st-hour-note">iPad web apps cannot send alerts. The nudge is a banner you see when you open Margin after ${nudgeLabel(nudgeTime)} with the goal not yet met.</p>
          <button type="button" class="st-nudge" data-nudge aria-pressed="${nudgeOn}">${nudgeOn ? 'Nudge set for ' + nudgeLabel(nudgeTime) : 'Set a nudge'}</button>
        </section>
      </div>
    </div>`;

    root.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { mem.view = b.dataset.view; draw(); }));
    root.querySelectorAll('[data-month]').forEach((b) => b.addEventListener('click', () => { mem.monthShift = Math.min(0, mem.monthShift + Number(b.dataset.month)); draw().then(() => { const again = root.querySelector(`[data-month="${b.dataset.month}"]`); if (again && !again.disabled) again.focus({ preventScroll: true }); }); }));
    root.querySelector('[data-nudge]').addEventListener('click', async () => {
      if (nudgeOn) { await saveSettings({ nudgeTime: null }); toast('Nudge turned off'); }
      else { await saveSettings({ nudgeTime: suggested }); toast(`Nudge set for ${nudgeLabel(suggested)}`); }
      await draw();
      const btn = root.querySelector('[data-nudge]');
      if (btn) btn.focus({ preventScroll: true });
    });
  }

  const redraw = debounce(() => { if (alive) draw(); }, 200);
  const off = bus.on('change', ({ table }) => { if (table === 'sessions' || table === 'words') redraw(); });
  const off2 = bus.on('session-ended', redraw);
  await draw();
  return () => { alive = false; off(); off2(); redraw.cancel(); };
}
