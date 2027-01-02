'use strict';
const L = window.FBLogic;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let state = null, meUser = null, meAccount = null, pendingCount = 0, mailConfigured = false;
let view = 'calendar', calMode = 'month';
let cursor = L.toISODate(new Date());       // calendar anchor date
let choreDate = L.toISODate(new Date());
let mealWeek = L.toISODate(new Date());
let memberFilter = null;                     // null = everyone
let weatherText = '', ssWeatherText = '';
let currentWeather = null;                  // { code, isDay } from Open-Meteo

const params = new URLSearchParams(location.search);
if (['calendar', 'chores', 'lists', 'meals', 'photos', 'settings'].includes(params.get('view'))) view = params.get('view');
if (['month', 'week', 'day'].includes(params.get('cal'))) calMode = params.get('cal');

async function api(path, opts) {
  const r = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}));
  if (r.status === 401) { showLogin(); throw new Error('login'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('Request failed (' + r.status + ')'));
  return data;
}
function toast(msg, ms) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms || 3200);
}
const memberById = id => state.members.find(m => m.id === id);
const initials = name => name.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const avatar = m => m ? `<span class="avatar" style="background:${esc(m.color)}" title="${esc(m.name)}">${esc(initials(m.name))}</span>` : '';
const fmtTime = t => { if (!t) return ''; let [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + L.pad(m) + ' ' + ap; };
const niceDate = s => L.fromISODate(s).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const shortDate = s => L.fromISODate(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
function weekStartOf(s) {
  const d = L.fromISODate(s); let dow = d.getDay();
  if (state.settings.weekStart === 'monday') dow = (dow + 6) % 7;
  return L.addDays(s, -dow);
}
const dowNames = () => state.settings.weekStart === 'monday'
  ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ---------- clock & weather ----------
function tickClock() {
  const now = new Date();
  let h = now.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  const t = h + ':' + L.pad(now.getMinutes()) + ' ' + ap;
  $('#clock').textContent = t;
  $('#today-label').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  $('#ss-clock').textContent = t;
  $('#ss-date').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}
const WMO = { 0: '☀️ Clear', 1: '🌤️ Mostly clear', 2: '⛅ Partly cloudy', 3: '☁️ Cloudy', 45: '🌫️ Foggy', 48: '🌫️ Foggy', 51: '🌦️ Light drizzle', 53: '🌦️ Drizzle', 55: '🌦️ Drizzle', 61: '🌧️ Light rain', 63: '🌧️ Rain', 65: '🌧️ Heavy rain', 71: '🌨️ Light snow', 73: '🌨️ Snow', 75: '❄️ Heavy snow', 80: '🌦️ Showers', 81: '🌧️ Showers', 82: '⛈️ Heavy showers', 95: '⛈️ Thunderstorm', 96: '⛈️ Thunderstorm', 99: '⛈️ Thunderstorm' };
// Sunrise = sun rising over the horizon with an up arrow; sunset = the same
// sun with a down arrow. Drawn icons + words, clearer than 🌅/🌇 at pill size.
const sunIcon = up => '<svg class="sun-icon" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path d="M6.5 17a5.5 5.5 0 0 1 11 0"/>' +
  '<path d="M2.5 17h19M5 20.5h14"/>' +
  (up ? '<path d="M12 13.5v-6M8.8 10.3L12 7l3.2 3.3"/>' : '<path d="M12 7.5v6M8.8 10.7L12 14l3.2-3.3"/>') +
  '</svg>';
async function loadWeather() {
  const s = state.settings;
  if (s.weatherLat == null || s.weatherLon == null) {
    weatherText = ''; ssWeatherText = ''; currentWeather = null;
    $('#weather').textContent = ''; $('#ss-weather').textContent = '';
    try { localStorage.removeItem('fb-resolved-theme'); } catch (_) {}
    applyTheme();
    return;
  }
  try {
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + s.weatherLat + '&longitude=' + s.weatherLon +
      '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset&temperature_unit=fahrenheit&timezone=auto&forecast_days=1';
    const r = await fetch(u); if (!r.ok) throw new Error('weather');
    const d = await r.json();
    currentWeather = { code: d.current.weather_code, isDay: d.current.is_day };
    weatherText = (WMO[d.current.weather_code] || '🌡️') + ' ' + Math.round(d.current.temperature_2m) + '°F · H ' +
      Math.round(d.daily.temperature_2m_max[0]) + '° / L ' + Math.round(d.daily.temperature_2m_min[0]) + '°';
    const sunrise = L.formatSunTime(d.daily.sunrise && d.daily.sunrise[0]);
    const sunset = L.formatSunTime(d.daily.sunset && d.daily.sunset[0]);
    const sunText = (sunrise && sunset) ? 'Sunrise ' + sunrise + ' · Sunset ' + sunset : '';
    $('#weather').innerHTML = esc(weatherText) + (sunText
      ? '<span class="sun">' + sunIcon(true) + 'Sunrise ' + esc(sunrise) +
        '<span class="sun-sep">·</span>' + sunIcon(false) + 'Sunset ' + esc(sunset) + '</span>'
      : '');
    ssWeatherText = weatherText + (sunText ? ' · ' + sunText : '') +
      (s.weatherPlace ? ' · ' + s.weatherPlace.replace(' (demo)', '') : '');
    $('#ss-weather').textContent = ssWeatherText;
    applyTheme();
  } catch (_) { /* offline: keep last text and scheme, never break the board */ }
}

// ---------- render: shared ----------
const FIXED_THEMES = ['light', 'dark', 'skyblue', 'sunny', 'sunnysky', 'cloudy', 'rainy', 'snowy', 'storm'];
const THEME_BG = { light: '#fdf6ec', dark: '#171310', skyblue: '#e8f4fc', sunny: '#fff7d6', sunnysky: '#dff1fb', cloudy: '#eef1f4', rainy: '#dfeaf2', snowy: '#f4f9fc', storm: '#1c2430' };
function effectiveTheme() {
  return (meUser && meUser.theme) || state.settings.theme;
}
function applyTheme() {
  const t = params.get('theme') || effectiveTheme();
  let resolved;
  if (FIXED_THEMES.includes(t)) resolved = t;
  else if (t === 'weather') {
    if (currentWeather) resolved = L.themeForWeather(currentWeather.code, currentWeather.isDay);
    else {
      // Weather not loaded yet (or off): keep the last weather scheme, else Sunny Day.
      let cached = null;
      try { cached = localStorage.getItem('fb-resolved-theme'); } catch (_) {}
      resolved = FIXED_THEMES.includes(cached) ? cached : 'sunny';
    }
  } else resolved = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && THEME_BG[resolved]) meta.setAttribute('content', THEME_BG[resolved]);
  try {
    localStorage.setItem('fb-theme', effectiveTheme());
    if (meUser) {
      const key = meUser.email || meUser.username;
      localStorage.setItem('fb-last-user', key);
      localStorage.setItem('fb-theme-' + key, effectiveTheme());
    }
    localStorage.setItem('fb-resolved-theme', resolved);
  } catch (_) {}
}
function renderAll() {
  $('#family-name').textContent = state.settings.familyName || 'FamilyBoard';
  $('#demo-badge').classList.toggle('hidden', !state.demo);
  document.querySelectorAll('.navbtn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  ['calendar', 'chores', 'lists', 'meals', 'photos', 'settings'].forEach(v =>
    $('#view-' + v).classList.toggle('hidden', v !== view));
  applyTheme();
  renderMigrationBanner();
  if (view === 'calendar') renderCalendar();
  if (view === 'chores') renderChores();
  if (view === 'lists') renderLists();
  if (view === 'meals') renderMeals();
  if (view === 'photos') renderPhotos();
  if (view === 'settings') renderSettings();
}
async function refresh() {
  try {
    state = await api('/api/state'); renderAll();
    // Keep the approvals badge current for the admin.
    if (meUser && (meUser.role === 'owner' || meUser.isSiteAdmin)) {
      const me = await (await fetch('/api/me')).json().catch(() => ({}));
      pendingCount = me.pendingCount || 0; renderPendingBadge();
      if (view === 'settings') { renderPeople(); renderBoardRequests(); }
    }
  } catch (_) { /* login screen handles 401 */ }
}
function renderPendingBadge() {
  const b = $('#pending-badge');
  b.textContent = pendingCount || '';
  b.classList.toggle('hidden', !pendingCount);
}

// ---------- calendar ----------
function eventColor(ev) { const m = (ev.memberIds || []).map(memberById).find(Boolean); return m ? m.color : '#999'; }
function visibleEvents(from, to) {
  return L.expandEvents(state.events.filter(e => L.eventVisibleTo(e, memberFilter)), from, to);
}
function visibleChores(from, to) {
  const out = [];
  for (let d = from; d <= to; d = L.addDays(d, 1))
    out.push(...L.choresOnDate(state.chores, d, memberFilter, state.choreDone));
  return out;
}
// Events + chores for a range, grouped by date (events first, then chores).
function calendarByDay(from, to) {
  const byDay = {};
  visibleEvents(from, to).forEach(e => (byDay[e.occDate] = byDay[e.occDate] || []).push({ kind: 'event', item: e }));
  visibleChores(from, to).forEach(c => (byDay[c.occDate] = byDay[c.occDate] || []).push({ kind: 'chore', item: c }));
  return byDay;
}
function evtChip(ev) {
  const time = ev.allDay ? '' : `<span class="t">${esc(fmtTime(ev.start))}</span>`;
  const who = (ev.memberIds || []).map(id => memberById(id)?.name).filter(Boolean).join(', ') || 'Everyone (not assigned)';
  return `<button class="evt" data-event="${ev.id}" style="--c:${esc(eventColor(ev))}" title="${esc(ev.title)} — ${esc(who)}">${time}${esc(ev.title)}</button>`;
}
function choreChip(c) {
  const m = c.memberId ? memberById(c.memberId) : null;
  const who = m ? m.name : 'Anyone';
  return `<button class="evt chore-chip ${c.done ? 'done' : ''}" data-chore="${c.id}" data-chore-date="${c.occDate}" style="--c:${esc(m ? m.color : '#999')}" title="Chore: ${esc(c.title)} — ${esc(who)}${c.done ? ' (done)' : ''}">${c.done ? '✓' : '⭐'} ${esc(c.title)}</button>`;
}
const calChip = x => x.kind === 'chore' ? choreChip(x.item) : evtChip(x.item);
function renderCalendar() {
  document.querySelectorAll('[data-cal]').forEach(b => b.classList.toggle('active', b.dataset.cal === calMode));
  const mf = $('#member-filter');
  mf.innerHTML = `<button class="chip ${memberFilter ? '' : 'on'}" data-filter="">👨‍👩‍👧‍👦 Everyone</button>` +
    state.members.map(m => `<button class="chip ${memberFilter === m.id ? 'on' : ''}" data-filter="${m.id}" style="color:${esc(m.color)}">${avatar(m)} ${esc(m.name)}</button>`).join('');
  mf.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { memberFilter = b.dataset.filter || null; renderCalendar(); });

  const body = $('#calendar-body'); const todayS = L.toISODate(new Date());
  let rangeFrom, rangeTo;
  if (calMode === 'month') {
    const p = L.parseDate(cursor);
    $('#cal-title').textContent = L.fromISODate(cursor).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const gridStart = weekStartOf(L.fmtDate(p.y, p.m, 1));
    rangeFrom = gridStart; rangeTo = L.addDays(gridStart, 41);
    const byDay = calendarByDay(rangeFrom, rangeTo);
    let html = '<div class="month-grid">' + dowNames().map(d => `<div class="dow">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const date = L.addDays(gridStart, i); const dp = L.parseDate(date);
      const list = byDay[date] || [];
      html += `<div class="daycell ${dp.m !== p.m ? 'other' : ''} ${date === todayS ? 'today' : ''}" data-day="${date}">
        <div class="daynum">${dp.d}</div>${list.slice(0, list.length > 2 ? 1 : 2).map(calChip).join('')}
        ${list.length > 2 ? `<div class="more">+${list.length - 1} more</div>` : ''}</div>`;
    }
    body.innerHTML = html + '</div>';
  } else if (calMode === 'week') {
    const start = weekStartOf(cursor); const end = L.addDays(start, 6);
    rangeFrom = start; rangeTo = end;
    $('#cal-title').textContent = shortDate(start) + ' – ' + shortDate(end);
    const byDay = calendarByDay(start, end);
    body.innerHTML = '<div class="week-grid">' + Array.from({ length: 7 }, (_, i) => {
      const date = L.addDays(start, i);
      return `<div class="week-col ${date === todayS ? 'today' : ''}" data-day="${date}">
        <h3>${dowNames()[i]}<br>${L.parseDate(date).d}</h3>${(byDay[date] || []).map(calChip).join('') || '<p class="muted">—</p>'}</div>`;
    }).join('') + '</div>';
  } else {
    rangeFrom = rangeTo = cursor;
    $('#cal-title').textContent = niceDate(cursor);
    const occ = visibleEvents(cursor, cursor);
    const dayChores = L.choresOnDate(state.chores, cursor, memberFilter, state.choreDone);
    const evHtml = occ.map(ev => `
      <button class="agenda-item" data-event="${ev.id}" style="--c:${esc(eventColor(ev))}">
        <span class="agenda-time">${ev.allDay ? 'All day' : esc(fmtTime(ev.start)) + (ev.end ? '<br>' + esc(fmtTime(ev.end)) : '')}</span>
        <span><span class="ttl">${esc(ev.title)}</span>
        ${ev.location ? `<br>📍 ${esc(ev.location)}` : ''}${ev.notes ? `<br><span class="muted">${esc(ev.notes)}</span>` : ''}
        <br>${(ev.memberIds || []).length ? ev.memberIds.map(id => avatar(memberById(id))).join(' ') : '<span class="muted">👨‍👩‍👧‍👦 Everyone (not assigned — tap to assign)</span>'}
        ${ev.recurrence.freq !== 'none' ? `<span class="muted">↻ ${esc(ev.recurrence.freq)}</span>` : ''}</span>
      </button>`).join('');
    const choreHtml = dayChores.map(c => { const m = c.memberId ? memberById(c.memberId) : null; return `
      <button class="agenda-item chore-agenda ${c.done ? 'done' : ''}" data-chore="${c.id}" data-chore-date="${c.occDate}" style="--c:${esc(m ? m.color : '#999')}" title="Open Chores for this day">
        <span class="agenda-time">${c.done ? '✓ Done' : '⭐ Chore'}</span>
        <span><span class="ttl">${esc(c.title)}</span>
        <br>${m ? avatar(m) + ' ' + esc(m.name) : '<span class="muted">🧺 Anyone</span>'} <span class="muted">· ⭐ ${c.points}${c.repeat !== 'once' ? ' · ↻ ' + esc(c.repeat) : ''}</span></span>
      </button>`; }).join('');
    body.innerHTML = (occ.length || dayChores.length)
      ? '<div class="agenda">' + evHtml + choreHtml + '</div>'
      : '<div class="empty">Nothing scheduled this day. Tap ＋ Event to add something.</div>';
  }
  // Unassigned entries only show under Everyone — say so instead of looking empty.
  const note = $('#filter-note');
  if (note) {
    const unassigned = memberFilter
      ? L.expandEvents(state.events.filter(e => !(e.memberIds || []).length), rangeFrom, rangeTo).length : 0;
    note.textContent = unassigned
      ? `👨‍👩‍👧‍👦 ${unassigned} ${unassigned === 1 ? 'entry here isn’t' : 'entries here aren’t'} assigned to anyone, so ${unassigned === 1 ? 'it only shows' : 'they only show'} under Everyone. Open ${unassigned === 1 ? 'it' : 'one'} under Everyone and tap a name under “Who” to assign it.`
      : '';
    note.classList.toggle('hidden', !unassigned);
    $('#view-calendar').classList.toggle('has-filter-note', !!unassigned);
  }
  body.querySelectorAll('[data-event]').forEach(b => b.onclick = e => { e.stopPropagation(); openEvent(state.events.find(x => x.id === b.dataset.event)); });
  body.querySelectorAll('[data-chore]').forEach(b => b.onclick = e => {
    e.stopPropagation(); choreDate = b.dataset.choreDate; view = 'chores'; renderAll();
  });
  body.querySelectorAll('[data-day]').forEach(c => c.onclick = () => { cursor = c.dataset.day; calMode = 'day'; renderCalendar(); });
}
function moveCursor(dir) {
  if (calMode === 'month') { const p = L.parseDate(cursor); let m = p.m + dir, y = p.y; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } cursor = L.fmtDate(y, m, Math.min(p.d, L.daysInMonth(y, m))); }
  else cursor = L.addDays(cursor, dir * (calMode === 'week' ? 7 : 1));
  renderCalendar();
}

// ---------- modal helper ----------
let modalSave = null, modalDelete = null;
function openModal(title, bodyHtml, onSave, onDelete) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHtml;
  $('#modal-delete').classList.toggle('hidden', !onDelete);
  modalSave = onSave; modalDelete = onDelete;
  const d = $('#modal'); if (!d.open) d.showModal();
  const first = $('#modal-body input, #modal-body select, #modal-body textarea');
  if (first && matchMedia('(pointer:fine)').matches) first.focus();
}
$('#modal-cancel').onclick = () => $('#modal').close();
$('#modal-delete').onclick = async () => { if (modalDelete && await modalDelete()) $('#modal').close(); };
$('#modal-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (modalSave && await modalSave(new FormData(e.target))) $('#modal').close();
});
const val = id => document.getElementById(id).value;

function openEvent(ev, presetDate) {
  const e = ev || { title: '', date: presetDate || cursor, start: '09:00', end: '10:00', allDay: false, memberIds: L.defaultEventMemberIds(state.members, memberFilter, meUser), location: '', notes: '', recurrence: { freq: 'none', until: null } };
  openModal(ev ? 'Edit event' : 'New event', `
    <label>Title <input id="f-title" type="text" maxlength="200" value="${esc(e.title)}" required placeholder="e.g. Soccer practice"></label>
    <label>Who <span class="muted">(tap names — nobody picked shows under Everyone only)</span> <span class="member-pick">${state.members.map(m =>
      `<button type="button" class="chip ${e.memberIds.includes(m.id) ? 'on' : ''}" data-pick="${m.id}" style="color:${esc(m.color)}">${avatar(m)} ${esc(m.name)}</button>`).join('') || '<span class="muted">Add family members in Settings</span>'}</span></label>
    <label>Date <input id="f-date" type="date" value="${esc(e.date)}" required></label>
    <label class="check"><input id="f-allday" type="checkbox" ${e.allDay ? 'checked' : ''}> All day</label>
    <div class="row">
      <label style="flex:1">Starts <input id="f-start" type="time" value="${esc(e.start || '09:00')}"></label>
      <label style="flex:1">Ends <input id="f-end" type="time" value="${esc(e.end || '10:00')}"></label>
    </div>
    <label>Repeats
      <select id="f-freq">${['none', 'daily', 'weekly', 'monthly', 'yearly'].map(f =>
        `<option value="${f}" ${e.recurrence.freq === f ? 'selected' : ''}>${f === 'none' ? 'Does not repeat' : f[0].toUpperCase() + f.slice(1)}</option>`).join('')}</select></label>
    <label>Repeat until (optional) <input id="f-until" type="date" value="${esc(e.recurrence.until || '')}"></label>
    ${ev && e.recurrence.freq !== 'none' ? '<p class="muted">Editing or deleting changes the whole repeating series.</p>' : ''}
    <label>Location <input id="f-location" type="text" maxlength="200" value="${esc(e.location)}"></label>
    <label>Notes <textarea id="f-notes" maxlength="2000">${esc(e.notes)}</textarea></label>`,
    async () => {
      const memberIds = [...document.querySelectorAll('[data-pick].on')].map(b => b.dataset.pick);
      const payload = { title: val('f-title'), date: val('f-date'), allDay: $('#f-allday').checked,
        start: val('f-start'), end: val('f-end'), memberIds, location: val('f-location'), notes: val('f-notes'),
        recurrence: { freq: val('f-freq'), until: val('f-until') || null } };
      try {
        if (ev) await api('/api/events/' + ev.id, { method: 'PUT', body: JSON.stringify(payload) });
        else await api('/api/events', { method: 'POST', body: JSON.stringify(payload) });
        toast('Event saved'); await refresh(); return true;
      } catch (err) { toast(err.message); return false; }
    },
    ev ? async () => {
      if (!confirm('Delete "' + ev.title + '"' + (ev.recurrence.freq !== 'none' ? ' and all its repeats' : '') + '?')) return false;
      await api('/api/events/' + ev.id, { method: 'DELETE' }); toast('Event deleted'); await refresh(); return true;
    } : null);
  document.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => b.classList.toggle('on'));
}

// ---------- chores ----------
function starsFor(memberId) {
  let n = 0;
  for (const c of state.chores) if (c.memberId === memberId)
    for (const k of Object.keys(state.choreDone)) if (k.startsWith(c.id + '|')) n += c.points;
  return n;
}
function renderChores() {
  $('#chore-date-label').textContent = niceDate(choreDate);
  $('#stars-tally').innerHTML = state.members.map(m =>
    `<span class="star-card">${avatar(m)} ${esc(m.name)} · ⭐ ${starsFor(m.id)}</span>`).join('') ||
    '<span class="muted">Add family members in Settings to assign chores.</span>';
  const due = state.chores.filter(c => L.choreDueOn(c, choreDate));
  const groups = [...state.members.map(m => ({ m, list: due.filter(c => c.memberId === m.id) })),
    { m: null, list: due.filter(c => !c.memberId) }].filter(g => g.list.length);
  $('#chores-body').innerHTML = groups.length ? groups.map(g => `
    <div class="chore-group"><h3>${g.m ? avatar(g.m) + ' ' + esc(g.m.name) : '🧺 Anyone'}</h3>
    ${g.list.map(c => { const done = !!state.choreDone[c.id + '|' + choreDate]; return `
      <div class="chore ${done ? 'done' : ''}" style="--c:${esc(g.m ? g.m.color : '#999')}">
        <button class="chore-check" data-toggle="${c.id}" aria-label="Mark ${esc(c.title)} ${done ? 'not done' : 'done'}">${done ? '✓' : ''}</button>
        <span class="ttl">${esc(c.title)}${c.repeat !== 'once' ? ` <span class="muted">↻ ${c.repeat}</span>` : ''}</span>
        <span class="pts">⭐ ${c.points}</span>
        <button class="icon-btn" data-edit-chore="${c.id}" aria-label="Edit chore">✏️</button>
      </div>`; }).join('')}</div>`).join('')
    : '<div class="empty">No chores due this day. 🎉</div>';
  document.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
    await api('/api/chores/toggle', { method: 'POST', body: JSON.stringify({ choreId: b.dataset.toggle, date: choreDate }) });
    await refresh();
  });
  document.querySelectorAll('[data-edit-chore]').forEach(b => b.onclick = () =>
    openChore(state.chores.find(c => c.id === b.dataset.editChore)));
}
function openChore(ch) {
  const c = ch || { title: '', memberId: state.members[0]?.id || null, repeat: 'daily', date: choreDate, points: 1 };
  openModal(ch ? 'Edit chore' : 'New chore', `
    <label>Chore <input id="f-title" type="text" maxlength="200" value="${esc(c.title)}" required placeholder="e.g. Feed the dog"></label>
    <label>Who <select id="f-member"><option value="">Anyone</option>${state.members.map(m =>
      `<option value="${m.id}" ${c.memberId === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
    <label>Repeats <select id="f-repeat">
      <option value="once" ${c.repeat === 'once' ? 'selected' : ''}>Just once</option>
      <option value="daily" ${c.repeat === 'daily' ? 'selected' : ''}>Every day</option>
      <option value="weekly" ${c.repeat === 'weekly' ? 'selected' : ''}>Every week</option></select></label>
    <label>${c.repeat === 'once' ? 'Due date' : 'Starts'} <input id="f-date" type="date" value="${esc(c.date)}" required></label>
    <label>Stars when done <input id="f-points" type="number" min="0" max="100" value="${c.points}"></label>`,
    async () => {
      const payload = { title: val('f-title'), memberId: val('f-member') || null, repeat: val('f-repeat'), date: val('f-date'), points: Number(val('f-points')) };
      try {
        if (ch) await api('/api/chores/' + ch.id, { method: 'PUT', body: JSON.stringify(payload) });
        else await api('/api/chores', { method: 'POST', body: JSON.stringify(payload) });
        toast('Chore saved'); await refresh(); return true;
      } catch (err) { toast(err.message); return false; }
    },
    ch ? async () => {
      if (!confirm('Delete chore "' + ch.title + '"? Its stars go too.')) return false;
      await api('/api/chores/' + ch.id, { method: 'DELETE' }); await refresh(); return true;
    } : null);
}

// ---------- lists ----------
function renderLists() {
  $('#lists-body').innerHTML = state.lists.length ? state.lists.map(list => `
    <div class="card list-card">
      <h3>${esc(list.name)} <span class="spacer"></span>
        <button class="icon-btn" data-del-list="${list.id}" aria-label="Delete list">🗑️</button></h3>
      ${list.items.map(i => `<div class="list-item ${i.done ? 'done' : ''}">
        <input type="checkbox" data-item="${list.id}|${i.id}" ${i.done ? 'checked' : ''} aria-label="${esc(i.text)}">
        <span class="txt">${esc(i.text)}</span>
        <button class="icon-btn" data-del-item="${list.id}|${i.id}" aria-label="Remove item">✕</button></div>`).join('') || '<p class="muted">Nothing here yet.</p>'}
      <form class="add-row" data-add-item="${list.id}">
        <input type="text" maxlength="300" placeholder="Add an item…" aria-label="New item">
        <button class="btn primary" type="submit">Add</button>
      </form>
    </div>`).join('') : '<div class="empty">No lists yet — add Groceries, To-do, anything.</div>';
  const saveList = async list => { await api('/api/lists/' + list.id, { method: 'PUT', body: JSON.stringify(list) }); await refresh(); };
  document.querySelectorAll('[data-item]').forEach(cb => cb.onchange = () => {
    const [lid, iid] = cb.dataset.item.split('|');
    const list = state.lists.find(l => l.id === lid);
    list.items.find(i => i.id === iid).done = cb.checked; saveList(list);
  });
  document.querySelectorAll('[data-del-item]').forEach(b => b.onclick = () => {
    const [lid, iid] = b.dataset.delItem.split('|');
    const list = state.lists.find(l => l.id === lid);
    list.items = list.items.filter(i => i.id !== iid); saveList(list);
  });
  document.querySelectorAll('[data-add-item]').forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const list = state.lists.find(l => l.id === f.dataset.addItem);
    const text = f.querySelector('input').value.trim(); if (!text) return;
    list.items.push({ id: Math.random().toString(16).slice(2, 10), text, done: false }); saveList(list);
  });
  document.querySelectorAll('[data-del-list]').forEach(b => b.onclick = async () => {
    const list = state.lists.find(l => l.id === b.dataset.delList);
    if (!confirm('Delete the "' + list.name + '" list?')) return;
    await api('/api/lists/' + list.id, { method: 'DELETE' }); await refresh();
  });
}

// ---------- meals ----------
function renderMeals() {
  const start = weekStartOf(mealWeek); const todayS = L.toISODate(new Date());
  $('#meal-week-label').textContent = shortDate(start) + ' – ' + shortDate(L.addDays(start, 6));
  $('#meals-body').innerHTML = '<div class="meals-grid">' + Array.from({ length: 7 }, (_, i) => {
    const date = L.addDays(start, i); const meal = state.meals[date] || {};
    return `<div class="meal-day ${date === todayS ? 'today' : ''}"><h3>${dowNames()[i]} ${L.parseDate(date).d}</h3>` +
      ['breakfast', 'lunch', 'dinner'].map(slot => `
        <div class="meal-slot"><div class="lbl">${slot}</div>
        <button data-meal="${date}|${slot}">${esc(meal[slot] || '＋ Add')}</button></div>`).join('') + '</div>';
  }).join('') + '</div>';
  document.querySelectorAll('[data-meal]').forEach(b => b.onclick = () => {
    const [date, slot] = b.dataset.meal.split('|');
    const meal = Object.assign({ breakfast: '', lunch: '', dinner: '' }, state.meals[date]);
    openModal(shortDate(date) + ' — ' + slot, `
      <label>${slot[0].toUpperCase() + slot.slice(1)} <input id="f-meal" type="text" maxlength="200" value="${esc(meal[slot])}" placeholder="e.g. Chicken tacos"></label>`,
      async () => {
        meal[slot] = val('f-meal');
        await api('/api/meals', { method: 'PUT', body: JSON.stringify(Object.assign({ date }, meal)) });
        toast('Meal saved'); await refresh(); return true;
      }, null);
  });
}

// ---------- photos & screensaver ----------
let photoFolderFilter = 'all'; // 'all' | 'unfiled' | folder id
let lightboxId = null;
const sortedPhotos = () => [...state.photos].sort((x, y) => (x.order || 0) - (y.order || 0));
function visiblePhotos() {
  const all = sortedPhotos();
  if (photoFolderFilter === 'all') return all;
  if (photoFolderFilter === 'unfiled') return all.filter(p => !p.folderId);
  return all.filter(p => p.folderId === photoFolderFilter);
}
const folderName = fid => fid ? (state.photoFolders.find(f => f.id === fid) || {}).name || 'Unfiled' : 'Unfiled';
// Rearrange: reorder the visible subset, keeping every other photo's place
// in the overall (slideshow) order.
async function savePhotoOrder(visibleIdsInNewOrder) {
  const globalIds = sortedPhotos().map(p => p.id);
  const visibleSet = new Set(visibleIdsInNewOrder);
  let i = 0;
  const merged = globalIds.map(gid => visibleSet.has(gid) ? visibleIdsInNewOrder[i++] : gid);
  await api('/api/photos/reorder', { method: 'POST', body: JSON.stringify({ ids: merged }) });
  await refresh();
}
async function movePhoto(photoId, dir) {
  const vis = visiblePhotos().map(p => p.id);
  const i = vis.indexOf(photoId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= vis.length) return;
  [vis[i], vis[j]] = [vis[j], vis[i]];
  await savePhotoOrder(vis);
  if (lightboxId) openLightbox(photoId);
}
function renderPhotos() {
  const folders = state.photoFolders || [];
  if (photoFolderFilter !== 'all' && photoFolderFilter !== 'unfiled' &&
      !folders.some(f => f.id === photoFolderFilter)) photoFolderFilter = 'all';
  const count = fid => fid === 'all' ? state.photos.length
    : state.photos.filter(p => (p.folderId || null) === (fid === 'unfiled' ? null : fid)).length;
  const chip = (fid, label) => `<button class="chip ${photoFolderFilter === fid ? 'on' : ''}" data-folder-filter="${fid}">${esc(label)} (${count(fid)})</button>`;
  $('#photo-folders').innerHTML =
    chip('all', '🖼️ All photos') + chip('unfiled', '📥 Unfiled') +
    folders.map(f => chip(f.id, '📁 ' + f.name)).join('') +
    '<button class="btn" id="folder-add">＋ New folder</button>' +
    (folders.some(f => f.id === photoFolderFilter)
      ? '<button class="btn" id="folder-rename">✏️ Rename folder</button><button class="btn danger-ghost" id="folder-delete">🗑️ Delete folder</button>' : '');
  document.querySelectorAll('[data-folder-filter]').forEach(b => b.onclick = () => {
    photoFolderFilter = b.dataset.folderFilter; renderPhotos();
  });
  $('#folder-add').onclick = () => openModal('New photo folder',
    '<label>Folder name <input id="f-folder" type="text" maxlength="60" placeholder="e.g. Vacation" required></label>',
    async () => {
      try {
        const f = await api('/api/photo-folders', { method: 'POST', body: JSON.stringify({ name: val('f-folder') }) });
        photoFolderFilter = f.id; toast('Folder created'); await refresh(); return true;
      } catch (err) { toast(err.message); return false; }
    }, null);
  const renameBtn = $('#folder-rename');
  if (renameBtn) renameBtn.onclick = () => {
    const f = folders.find(x => x.id === photoFolderFilter);
    openModal('Rename folder',
      `<label>Folder name <input id="f-folder" type="text" maxlength="60" value="${esc(f.name)}" required></label>`,
      async () => {
        try {
          await api('/api/photo-folders/' + f.id, { method: 'PUT', body: JSON.stringify({ name: val('f-folder') }) });
          toast('Folder renamed'); await refresh(); return true;
        } catch (err) { toast(err.message); return false; }
      }, null);
  };
  const deleteBtn = $('#folder-delete');
  if (deleteBtn) deleteBtn.onclick = async () => {
    const f = folders.find(x => x.id === photoFolderFilter);
    if (!confirm('Delete the "' + f.name + '" folder? Its photos move to Unfiled — no photos are deleted.')) return;
    await api('/api/photo-folders/' + f.id, { method: 'DELETE' });
    photoFolderFilter = 'all'; toast('Folder deleted — photos are in Unfiled'); await refresh();
  };

  const vis = visiblePhotos();
  $('#photos-body').innerHTML = vis.length ? vis.map((p, i) => `
    <div class="photo-card" draggable="true" data-photo-card="${p.id}">
      <img src="/uploads/${esc(p.filename)}" alt="${esc(p.name)}" loading="lazy" data-preview="${p.id}" title="Tap to preview">
      <div class="bar"><span>${esc(p.name)}<br><span class="muted">📁 ${esc(folderName(p.folderId))}</span></span>
      <button class="icon-btn" data-move-photo="${p.id}|-1" ${i === 0 ? 'disabled' : ''} aria-label="Move photo earlier">◀</button>
      <button class="icon-btn" data-move-photo="${p.id}|1" ${i === vis.length - 1 ? 'disabled' : ''} aria-label="Move photo later">▶</button>
      <button class="icon-btn" data-del-photo="${p.id}" aria-label="Delete photo">🗑️</button></div></div>`).join('')
    : '<div class="empty">' + (state.photos.length ? 'No photos in this folder yet.' : 'No photos yet. Add some family photos and they will play as the idle screensaver.') + '</div>';
  document.querySelectorAll('[data-preview]').forEach(img => img.onclick = () => openLightbox(img.dataset.preview));
  document.querySelectorAll('[data-move-photo]').forEach(b => b.onclick = () => {
    const [pid, dir] = b.dataset.movePhoto.split('|');
    movePhoto(pid, Number(dir));
  });
  document.querySelectorAll('[data-del-photo]').forEach(b => b.onclick = async () => {
    if (!confirm('Remove this photo from the board?')) return;
    await api('/api/photos/' + b.dataset.delPhoto, { method: 'DELETE' }); await refresh();
  });
  // Drag-and-drop rearrange (desktop); ◀ ▶ buttons cover tablet/phone.
  let dragId = null;
  document.querySelectorAll('[data-photo-card]').forEach(card => {
    card.ondragstart = e => { dragId = card.dataset.photoCard; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; };
    card.ondragend = () => card.classList.remove('dragging');
    card.ondragover = e => { e.preventDefault(); card.classList.add('drag-over'); };
    card.ondragleave = () => card.classList.remove('drag-over');
    card.ondrop = async e => {
      e.preventDefault(); card.classList.remove('drag-over');
      const targetId = card.dataset.photoCard;
      if (!dragId || dragId === targetId) return;
      const visIds = visiblePhotos().map(p => p.id).filter(x => x !== dragId);
      visIds.splice(visIds.indexOf(targetId), 0, dragId);
      dragId = null;
      await savePhotoOrder(visIds);
    };
  });
}
function openLightbox(photoId) {
  const vis = visiblePhotos();
  const idx = vis.findIndex(p => p.id === photoId);
  if (idx < 0) { closeLightbox(); return; }
  const p = vis[idx];
  lightboxId = p.id;
  $('#lb-img').src = '/uploads/' + p.filename;
  $('#lb-img').alt = p.name;
  $('#lb-name').textContent = p.name + '  (' + (idx + 1) + ' of ' + vis.length + ')';
  $('#lb-folder').textContent = '📁 ' + folderName(p.folderId);
  $('#lb-prev').disabled = idx === 0;
  $('#lb-next').disabled = idx === vis.length - 1;
  $('#lb-move-left').disabled = idx === 0;
  $('#lb-move-right').disabled = idx === vis.length - 1;
  $('#lb-folder-select').innerHTML =
    '<option value="">Unfiled</option>' +
    (state.photoFolders || []).map(f => `<option value="${f.id}" ${p.folderId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('');
  $('#lightbox').classList.remove('hidden');
}
function closeLightbox() { lightboxId = null; $('#lightbox').classList.add('hidden'); }
function lightboxStep(dir) {
  const vis = visiblePhotos();
  const idx = vis.findIndex(p => p.id === lightboxId);
  const next = vis[idx + dir];
  if (next) openLightbox(next.id);
}
$('#lb-close').onclick = closeLightbox;
$('#lb-prev').onclick = () => lightboxStep(-1);
$('#lb-next').onclick = () => lightboxStep(1);
$('#lb-move-left').onclick = () => movePhoto(lightboxId, -1);
$('#lb-move-right').onclick = () => movePhoto(lightboxId, 1);
$('#lb-folder-select').onchange = async e => {
  const pid = lightboxId;
  await api('/api/photos/' + pid, { method: 'PUT', body: JSON.stringify({ folderId: e.target.value || null }) });
  toast('Photo moved'); await refresh();
  // If it left the current folder view, close; otherwise keep previewing it.
  if (visiblePhotos().some(p => p.id === pid)) openLightbox(pid); else closeLightbox();
};
$('#lb-delete').onclick = async () => {
  if (!confirm('Remove this photo from the board?')) return;
  await api('/api/photos/' + lightboxId, { method: 'DELETE' });
  closeLightbox(); toast('Photo removed'); await refresh();
};
document.addEventListener('keydown', e => {
  if (!lightboxId) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft') lightboxStep(-1);
  else if (e.key === 'ArrowRight') lightboxStep(1);
});
let ssTimer = null, ssIndex = 0, idleTimer = null;
function startScreensaver() {
  const ss = $('#screensaver'); ss.classList.remove('hidden');
  const img = $('#ss-img');
  const todayS = L.toISODate(new Date());
  const next = L.expandEvents(state.events, todayS, L.addDays(todayS, 7))[0];
  $('#ss-next').textContent = next ? 'Next up: ' + next.title + (next.occDate === todayS
    ? (next.allDay ? ' (today)' : ' today at ' + fmtTime(next.start)) : ' · ' + shortDate(next.occDate)) : '';
  $('#ss-weather').textContent = ssWeatherText;
  const show = () => {
    if (state.photos.length) {
      ss.classList.remove('no-photo'); img.classList.remove('hidden');
      const ordered = sortedPhotos(); img.src = '/uploads/' + ordered[ssIndex % ordered.length].filename; ssIndex++;
    } else { ss.classList.add('no-photo'); img.classList.add('hidden'); }
    tickClock();
  };
  show(); clearInterval(ssTimer); ssTimer = setInterval(show, 12000);
}
function stopScreensaver() {
  $('#screensaver').classList.add('hidden'); clearInterval(ssTimer); armIdle();
}
function armIdle() {
  clearTimeout(idleTimer);
  const mins = state ? state.settings.idleMinutes : 0;
  if (mins > 0) idleTimer = setTimeout(startScreensaver, mins * 60000);
}
['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => {
  if (!$('#screensaver').classList.contains('hidden')) stopScreensaver(); else armIdle();
}, { passive: true }));

// ---------- settings ----------
function renderSettings() {
  $('#members-body').innerHTML = state.members.map(m => `
    <div class="member-row">${avatar(m)}<span class="nm">${esc(m.name)}</span>
      <button class="icon-btn" data-edit-member="${m.id}" aria-label="Edit ${esc(m.name)}">✏️</button>
      <button class="icon-btn" data-del-member="${m.id}" aria-label="Delete ${esc(m.name)}">🗑️</button></div>`).join('')
    || '<p class="muted">No members yet.</p>';
  document.querySelectorAll('[data-edit-member]').forEach(b => b.onclick = () => openMember(memberById(b.dataset.editMember)));
  document.querySelectorAll('[data-del-member]').forEach(b => b.onclick = async () => {
    const m = memberById(b.dataset.delMember);
    if (!confirm('Remove ' + m.name + '? Their events and chores stay, unassigned.')) return;
    await api('/api/members/' + m.id, { method: 'DELETE' }); await refresh();
  });
  $('#set-family').value = state.settings.familyName;
  $('#set-weekstart').value = state.settings.weekStart;
  $('#set-theme').value = state.settings.theme;
  $('#set-idle').value = state.settings.idleMinutes;
  $('#weather-current').textContent = state.settings.weatherPlace
    ? 'Showing weather for: ' + state.settings.weatherPlace : 'Weather is off.';
  $('#my-theme').value = (meUser && meUser.theme) || '';
  const isOwner = meUser && meUser.role === 'owner';
  $('#set-theme').disabled = !isOwner;
  $('#board-theme-note').textContent = (isOwner
    ? 'This is the board default for anyone who has not picked their own scheme in My login. '
    : 'Only the board owner can change the board default. Pick your own scheme in My login. ') +
    'Sunny Day is the bright, cheery default. Sunny Sky mixes a soft powder-blue sky with buttery pastel yellows. Weather scheme: clear → Sunny Day, partly cloudy → Sky Blue, cloudy/foggy → soft gray, rain → Rainy, snow → Snowy, thunderstorm → Storm, and Dark at night. It needs a weather place set in the Weather card; without one it stays Sunny Day.';
  $('#my-first').value = (meUser && meUser.firstName) || '';
  $('#my-last').value = (meUser && meUser.lastName) || '';
  $('#passcode-status').textContent = meUser && meUser.hasPasscode
    ? 'Passcode login is on. Set a new one below to change it (confirm with your current passcode or an emailed code).'
    : 'No passcode set yet. Create one to log in quickly with your email + passcode.';
  $('#passcode-remove').classList.toggle('hidden', !(meUser && meUser.hasPasscode));
  $('#passcode-confirm-label').classList.toggle('hidden', !(meUser && meUser.hasPasscode));
  $('#passcode-code-request').classList.toggle('hidden', !(meUser && meUser.hasPasscode && meUser.email && mailConfigured));
  $('#email-status').textContent = !mailConfigured
    ? 'Email sending is not set up yet (the site admin adds RESEND_API_KEY + EMAIL_FROM). New registrations need it to receive their login code. You can still save your email below; it can be confirmed once email is set up.'
    : meUser && meUser.email
      ? 'Email login is on for ' + meUser.email + '. On the login screen, choose Email code and we will email you a 6-digit code.'
      : meUser && meUser.pendingEmail
        ? meUser.pendingEmail + ' is waiting for confirmation — enter the code from your email below.'
        : 'Add your email to log in with a code we email you.';
  if (meUser && (meUser.pendingEmail || meUser.email)) $('#my-email').value = meUser.pendingEmail || meUser.email;
  $('#email-confirm-box').classList.toggle('hidden', !(meUser && meUser.pendingEmail));
  $('#email-remove').classList.toggle('hidden', !(meUser && (meUser.email || meUser.pendingEmail)));
  $('#email-confirm-passcode-label').classList.toggle('hidden', !(meUser && meUser.email));
  $('#email-change-code-request').classList.toggle('hidden', !(meUser && meUser.email && mailConfigured));
  renderPeople();
  renderBoardRequests();
  renderGoogle();
}
async function renderPeople() {
  $('#account-line').textContent = meUser
    ? 'Logged in as ' + (meUser.name || meUser.email || meUser.username) + (meAccount ? ' · board: ' + meAccount.name : '') + (meUser.role === 'owner' ? ' — owner' : '') + (meUser.isSiteAdmin ? ' · site admin' : '')
    : '';
  const body = $('#people-body');
  if (!meUser || meUser.role !== 'owner') {
    body.innerHTML = '<p class="muted">The board owner controls who can log in. New people join with the owner\'s invite code and wait for approval.</p>';
    return;
  }
  let data;
  try { data = await api('/api/users'); } catch (_) { return; }
  const people = data.users;
  pendingCount = people.filter(u => u.status === 'pending').length;
  renderPendingBadge();
  const row = u => `
    <div class="person-row">
      <div class="who"><div class="nm">${esc(u.name || u.username)} ${u.role === 'owner' ? '<span class="person-tag">OWNER</span>' : ''}${u.status === 'pending' ? '<span class="person-tag waiting">WAITING</span>' : ''}</div>
      <div class="em">${esc(u.email || 'no email yet')} · registered ${esc((u.createdAt || '').slice(0, 10))}</div></div>
      ${u.status === 'pending' ? `<button class="btn primary" data-approve="${u.id}">Approve</button>` : ''}
      ${u.status === 'approved' && u.email && u.id !== meUser.id ? `<button class="btn" data-resend-code="${u.id}" title="Email them a fresh login code">Resend login code</button>` : ''}
      ${u.hasPasscode && u.id !== meUser.id ? `<button class="btn" data-remove-passcode="${u.id}" title="Remove their passcode login">Remove passcode</button>` : ''}
      ${u.id !== meUser.id ? `<button class="btn danger-ghost" data-remove-user="${u.id}">${u.status === 'pending' ? 'Reject' : 'Remove'}</button>` : ''}
    </div>`;
  const pending = people.filter(u => u.status === 'pending');
  const approved = people.filter(u => u.status === 'approved');
  body.innerHTML =
    `<p>Invite code for your board: <strong class="invite-code">${esc(data.inviteCode)}</strong>
     <button class="btn" id="invite-regen" title="Old code stops working">New code</button></p>
     <p class="muted">${people.length} of ${data.limit} user spots used. Share the link + this code; people register under "Join a board", then you approve them here.</p>` +
    (pending.length ? '<p><strong>Waiting for your approval:</strong></p>' + pending.map(row).join('') : '<p class="muted">Nobody is waiting for approval.</p>') +
    '<p style="margin-top:.8rem"><strong>Can log in:</strong></p>' + approved.map(row).join('');
  $('#invite-regen').onclick = async () => {
    if (!confirm('Make a new invite code? The old code will stop working.')) return;
    await api('/api/account/invite/regenerate', { method: 'POST' });
    toast('New invite code ready'); renderPeople();
  };
  body.querySelectorAll('[data-approve]').forEach(b => b.onclick = async () => {
    try { const r = await api('/api/users/' + b.dataset.approve + '/approve', { method: 'POST' }); toast(r.message || 'Approved — they can log in now', 8000); }
    catch (err) { toast(err.message); }
    renderPeople();
  });
  body.querySelectorAll('[data-resend-code]').forEach(b => b.onclick = async () => {
    try { const r = await api('/api/users/' + b.dataset.resendCode + '/resend-code', { method: 'POST' }); toast(r.message || 'Login code emailed', 8000); }
    catch (err) { toast(err.message, 8000); }
  });
  body.querySelectorAll('[data-remove-passcode]').forEach(b => b.onclick = async () => {
    const u = people.find(x => x.id === b.dataset.removePasscode);
    if (!confirm('Remove ' + (u.name || u.username) + '\'s passcode? They will log in with an emailed code and be asked to create a new passcode.')) return;
    await api('/api/users/' + u.id + '/passcode/remove', { method: 'POST' });
    toast('Passcode removed for ' + (u.name || u.username)); renderPeople();
  });
  body.querySelectorAll('[data-remove-user]').forEach(b => b.onclick = async () => {
    const u = people.find(x => x.id === b.dataset.removeUser);
    if (!confirm((u.status === 'pending' ? 'Reject ' : 'Remove ') + (u.name || u.username) + '?' + (u.status === 'approved' ? ' They will no longer be able to log in.' : ''))) return;
    await api('/api/users/' + u.id, { method: 'DELETE' });
    toast(u.status === 'pending' ? 'Rejected' : 'Removed'); renderPeople();
  });
}
async function renderBoardRequests() {
  const card = $('#board-requests-card');
  if (!meUser || !meUser.isSiteAdmin) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const body = $('#board-requests-body');
  let data;
  try { data = await api('/api/board-requests'); } catch (_) { return; }
  const reqRow = r => `
    <div class="person-row">
      <div class="who"><div class="nm">${esc(r.name)} <span class="person-tag waiting">WAITING</span></div>
      <div class="em">${esc(r.email)} · board: “${esc(r.boardName)}” · requested ${esc((r.createdAt || '').slice(0, 10))}</div></div>
      <button class="btn primary" data-approve-board="${r.id}">Approve board</button>
      <button class="btn danger-ghost" data-reject-board="${r.id}">Reject</button>
    </div>`;
  const ownerRow = o => `
    <div class="person-row">
      <div class="who"><div class="nm">${esc(o.name)}</div>
      <div class="em">${esc(o.email || 'no email yet')} · board: “${esc(o.boardName)}”</div></div>
      ${o.email ? `<button class="btn" data-resend-owner="${o.id}">Resend login code</button>` : ''}
    </div>`;
  body.innerHTML =
    '<p class="muted">You are the site admin. New boards wait here for your approval; approving creates the board and emails the owner a one-time login code.</p>' +
    (data.mailConfigured ? '' : '<p class="error">Email sending is not set up yet (RESEND_API_KEY + EMAIL_FROM in the stack), so approval codes cannot be emailed until it is.</p>') +
    (data.requests.length ? '<p><strong>Waiting for your approval:</strong></p>' + data.requests.map(reqRow).join('')
      : '<p class="muted">No board requests waiting.</p>') +
    '<p style="margin-top:.8rem"><strong>Board owners:</strong></p>' + data.owners.map(ownerRow).join('');
  body.querySelectorAll('[data-approve-board]').forEach(b => b.onclick = async () => {
    try { const r = await api('/api/board-requests/' + b.dataset.approveBoard + '/approve', { method: 'POST' }); toast(r.message || 'Board approved', 9000); }
    catch (err) { toast(err.message, 8000); }
    renderBoardRequests(); refresh();
  });
  body.querySelectorAll('[data-reject-board]').forEach(b => b.onclick = async () => {
    if (!confirm('Reject this board request? They can register again later.')) return;
    try { await api('/api/board-requests/' + b.dataset.rejectBoard, { method: 'DELETE' }); toast('Board request rejected'); }
    catch (err) { toast(err.message, 8000); }
    renderBoardRequests(); refresh();
  });
  body.querySelectorAll('[data-resend-owner]').forEach(b => b.onclick = async () => {
    try { const r = await api('/api/board-requests/owners/' + b.dataset.resendOwner + '/resend-code', { method: 'POST' }); toast(r.message || 'Login code emailed', 8000); }
    catch (err) { toast(err.message, 8000); }
  });
}
function renderMigrationBanner() {
  const b = $('#migration-banner');
  if (meUser && meUser.needsMigration) {
    b.innerHTML = '⚠️ <strong>One-time login update:</strong> passwords are going away. ' +
      'Please add and confirm your email and create a passcode in <button type="button" class="linklike" id="banner-settings">Settings → My login</button> ' +
      'so you can keep logging in with an emailed code or your passcode.';
    b.classList.remove('hidden');
    const btn = $('#banner-settings');
    if (btn) btn.onclick = () => { view = 'settings'; renderAll(); };
  } else b.classList.add('hidden');
}
function maybePromptPasscodeSetup() {
  if (meUser && meUser.needsPasscodeSetup && !meUser.hasPasscode)
    $('#passcode-setup').classList.remove('hidden');
}
async function renderGoogle() {
  const body = $('#google-body');
  if (!meUser || meUser.role !== 'owner') {
    body.innerHTML = '<p class="muted">The board owner can import events from Google Calendar here. Imported events show on everyone\'s board.</p>';
    return;
  }
  let st;
  try { st = await api('/api/google/status'); } catch (_) { return; }
  if (!st.connected) {
    body.innerHTML = `
      <p class="muted">Pull events from Google Calendar into this board. In Google Calendar, open
      <strong>Settings → Integrate calendar</strong> and copy the <strong>"Secret address in iCal format"</strong>,
      then paste it here. Treat it like a password — anyone with it can read that calendar.
      It is stored only on this server and never shown again.</p>
      <label>Secret iCal address <input id="google-url" type="url" placeholder="https://calendar.google.com/calendar/ical/…" autocomplete="off"></label>
      <button id="google-connect" class="btn primary">Connect &amp; import</button>`;
    $('#google-connect').onclick = async () => {
      toast('Importing from Google Calendar…', 30000);
      try {
        const r = await api('/api/google/connect', { method: 'POST', body: JSON.stringify({ url: val('google-url') }) });
        toast('Imported ' + r.imported + ' event' + (r.imported === 1 ? '' : 's') + ' from Google Calendar');
        await refresh();
      } catch (err) { toast(err.message, 9000); }
    };
    return;
  }
  body.innerHTML = `
    <p>✅ Connected${st.lastSync ? ' · last sync ' + esc(new Date(st.lastSync).toLocaleString()) : ''} · ${st.count} imported event${st.count === 1 ? '' : 's'}</p>
    <p class="muted">Sync replaces the Google events with a fresh copy. Events you created here are never touched, and family-member assignments on Google events are kept.</p>
    <div class="row">
      <button id="google-sync" class="btn primary">🔁 Sync now</button>
      <button id="google-disconnect-keep" class="btn">Disconnect, keep events</button>
      <button id="google-disconnect-remove" class="btn danger-ghost">Disconnect &amp; remove Google events</button>
    </div>`;
  $('#google-sync').onclick = async () => {
    toast('Syncing Google Calendar…', 30000);
    try {
      const r = await api('/api/google/sync', { method: 'POST' });
      toast('Synced — ' + r.imported + ' Google event' + (r.imported === 1 ? '' : 's') + ' on the board');
      await refresh();
    } catch (err) { toast(err.message, 9000); }
  };
  const disconnect = async removeEvents => {
    if (!confirm(removeEvents
      ? 'Disconnect Google Calendar and remove its imported events from the board?'
      : 'Disconnect Google Calendar? Imported events stay on the board.')) return;
    const r = await api('/api/google/disconnect', { method: 'POST', body: JSON.stringify({ removeEvents }) });
    toast(removeEvents ? 'Disconnected — removed ' + r.removed + ' Google events' : 'Disconnected — events kept');
    await refresh();
  };
  $('#google-disconnect-keep').onclick = () => disconnect(false);
  $('#google-disconnect-remove').onclick = () => disconnect(true);
}
$('#my-theme').onchange = async e => {
  try {
    const r = await api('/api/me/theme', { method: 'PUT', body: JSON.stringify({ theme: e.target.value || null }) });
    meUser.theme = r.theme;
    applyTheme();
    toast(r.theme ? 'Your color scheme is saved' : 'Using the board default scheme');
  } catch (err) { toast(err.message); }
};
$('#name-save').onclick = async () => {
  try {
    const r = await api('/api/me/name', { method: 'PUT', body: JSON.stringify({
      firstName: val('my-first'), lastName: val('my-last') }) });
    meUser = r.user; toast('Name saved'); renderSettings();
  } catch (err) { toast(err.message, 7000); }
};
const confirmPayload = (currentId, codeId) => {
  const out = {};
  if (val(currentId)) out.currentPasscode = val(currentId);
  if (codeId && val(codeId)) out.code = val(codeId);
  return out;
};
$('#passcode-code-request').onclick = async () => {
  try {
    const r = await api('/api/me/code/request', { method: 'POST', body: JSON.stringify({ purpose: 'passcode' }) });
    $('#passcode-code-box').classList.remove('hidden');
    toast(r.message || 'Code sent', 7000);
  } catch (err) { toast(err.message, 7000); }
};
$('#email-change-code-request').onclick = async () => {
  try {
    const r = await api('/api/me/code/request', { method: 'POST', body: JSON.stringify({ purpose: 'email-change' }) });
    $('#email-change-code-box').classList.remove('hidden');
    toast(r.message || 'Code sent', 7000);
  } catch (err) { toast(err.message, 7000); }
};
$('#passcode-set').onclick = async () => {
  try {
    const r = await api('/api/me/passcode', { method: 'POST', body: JSON.stringify(Object.assign(
      { passcode: val('my-passcode') }, confirmPayload('my-passcode-current', 'my-passcode-code'))) });
    if (r.user) meUser = r.user; else meUser.hasPasscode = true;
    $('#my-passcode').value = ''; $('#my-passcode-current').value = ''; $('#my-passcode-code').value = '';
    toast('Passcode set — log in with your email + passcode next time');
    renderSettings(); renderMigrationBanner();
  } catch (err) { toast(err.message, 7000); }
};
$('#passcode-remove').onclick = async () => {
  if (!confirm('Remove your passcode? You will log in with an emailed code.')) return;
  try {
    const r = await api('/api/me/passcode', { method: 'DELETE',
      body: JSON.stringify(confirmPayload('my-passcode-current', 'my-passcode-code')) });
    if (r.user) meUser = r.user; else meUser.hasPasscode = false;
    $('#my-passcode-current').value = ''; $('#my-passcode-code').value = '';
    toast('Passcode removed');
    renderSettings();
  } catch (err) { toast(err.message, 7000); }
};
$('#email-save').onclick = async () => {
  try {
    const payload = Object.assign({ email: val('my-email') },
      confirmPayload('my-email-passcode', 'my-email-change-code'));
    const r = await api('/api/me/email', { method: 'POST', body: JSON.stringify(payload) });
    meUser.email = r.email; meUser.pendingEmail = r.pendingEmail;
    if (typeof r.mailConfigured === 'boolean') mailConfigured = r.mailConfigured;
    $('#my-email-passcode').value = ''; $('#my-email-change-code').value = '';
    toast(r.message || 'Email saved', 7000);
    renderSettings();
  } catch (err) { toast(err.message, 7000); }
};
$('#email-confirm').onclick = async () => {
  try {
    const r = await api('/api/me/email/confirm', { method: 'POST', body: JSON.stringify({ code: val('my-email-code') }) });
    if (r.user) meUser = r.user; else { meUser.email = r.email; meUser.pendingEmail = null; }
    $('#my-email-code').value = '';
    toast('Email confirmed — email-code login is on');
    renderSettings(); renderMigrationBanner();
  } catch (err) { toast(err.message, 7000); }
};
$('#email-resend').onclick = async () => {
  try {
    const r = await api('/api/me/email/resend', { method: 'POST', body: '{}' });
    toast(r.message || 'Code sent', 7000);
  } catch (err) { toast(err.message, 7000); }
};
$('#email-remove').onclick = async () => {
  if (!confirm('Remove your email? Email-code login will turn off.')) return;
  try {
    const r = await api('/api/me/email', { method: 'DELETE',
      body: JSON.stringify(confirmPayload('my-email-passcode', 'my-email-change-code')) });
    if (r.user) meUser = r.user; else { meUser.email = null; meUser.pendingEmail = null; }
    $('#my-email').value = ''; $('#my-email-passcode').value = ''; $('#my-email-change-code').value = '';
    toast('Email removed');
    renderSettings();
  } catch (err) { toast(err.message, 7000); }
};
// First-login passcode setup prompt
$('#setup-skip').onclick = () => $('#passcode-setup').classList.add('hidden');
$('#setup-save').onclick = async () => {
  const a = val('setup-passcode'), b2 = val('setup-passcode2');
  if (!/^\d{4,6}$/.test(a)) { $('#setup-error').textContent = 'Passcode needs 4 to 6 digits.'; return; }
  if (a !== b2) { $('#setup-error').textContent = 'Those passcodes do not match — try again.'; return; }
  try {
    const r = await api('/api/me/passcode', { method: 'POST', body: JSON.stringify({ passcode: a }) });
    if (r.user) meUser = r.user; else { meUser.hasPasscode = true; meUser.needsPasscodeSetup = false; }
    $('#setup-passcode').value = ''; $('#setup-passcode2').value = ''; $('#setup-error').textContent = '';
    $('#passcode-setup').classList.add('hidden');
    toast('Passcode created — next time, log in with an emailed code or your passcode');
    renderMigrationBanner();
    if (view === 'settings') renderSettings();
  } catch (err) { $('#setup-error').textContent = err.message; }
};
const PALETTE = ['#e4572e', '#2e86ab', '#7b5ea7', '#2a9d5c', '#d9930d', '#c94f7c', '#3a7ca5', '#6a994e'];
function openMember(m) {
  const color = m ? m.color : PALETTE[state.members.length % PALETTE.length];
  openModal(m ? 'Edit member' : 'Add family member', `
    <label>Name <input id="f-name" type="text" maxlength="60" value="${esc(m ? m.name : '')}" required placeholder="e.g. Mia"></label>
    <label>Color <span class="row" style="align-items:center">
      <input id="f-color" type="color" value="${esc(color)}">
      ${PALETTE.map(c => `<button type="button" class="avatar" data-color="${c}" style="background:${c};width:44px;height:44px;border:0;cursor:pointer" aria-label="Pick color ${c}"></button>`).join('')}
    </span></label>`,
    async () => {
      const payload = { name: val('f-name'), color: val('f-color') };
      try {
        if (m) await api('/api/members/' + m.id, { method: 'PUT', body: JSON.stringify(payload) });
        else await api('/api/members', { method: 'POST', body: JSON.stringify(payload) });
        toast('Member saved'); await refresh(); return true;
      } catch (err) { toast(err.message); return false; }
    }, null);
  document.querySelectorAll('[data-color]').forEach(b => b.onclick = () => { $('#f-color').value = b.dataset.color; });
}

// ---------- wiring ----------
// Full screen toggle on the main screen (wall-tablet friendly). Hidden where
// the browser does not support element full screen (e.g. iPhone Safari —
// there, Add to Home Screen gives a full-screen app instead).
(function initFullscreen() {
  const btn = $('#fullscreen-toggle');
  if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) {
    btn.classList.add('hidden');
    return;
  }
  const sync = () => {
    const on = !!document.fullscreenElement;
    $('#fullscreen-label').textContent = on ? 'Exit full screen' : 'Full screen';
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Exit full screen' : 'Toggle full screen';
  };
  btn.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (_) { toast('Full screen is not available in this browser'); }
    sync();
  };
  document.addEventListener('fullscreenchange', sync);
  sync();
})();
document.querySelectorAll('.navbtn').forEach(b => b.onclick = () => { view = b.dataset.view; renderAll(); });
document.querySelectorAll('[data-cal]').forEach(b => b.onclick = () => { calMode = b.dataset.cal; renderCalendar(); });
$('#cal-prev').onclick = () => moveCursor(-1);
$('#cal-next').onclick = () => moveCursor(1);
$('#cal-today').onclick = () => { cursor = L.toISODate(new Date()); renderCalendar(); };
$('#event-add').onclick = () => openEvent(null, calMode === 'day' ? cursor : L.toISODate(new Date()));
$('#chore-prev').onclick = () => { choreDate = L.addDays(choreDate, -1); renderChores(); };
$('#chore-next').onclick = () => { choreDate = L.addDays(choreDate, 1); renderChores(); };
$('#chore-today').onclick = () => { choreDate = L.toISODate(new Date()); renderChores(); };
$('#chore-add').onclick = () => openChore(null);
$('#list-add').onclick = () => openModal('New list',
  '<label>List name <input id="f-name" type="text" maxlength="80" placeholder="e.g. Groceries" required></label>',
  async () => { await api('/api/lists', { method: 'POST', body: JSON.stringify({ name: val('f-name') }) }); await refresh(); return true; }, null);
$('#meal-prev').onclick = () => { mealWeek = L.addDays(mealWeek, -7); renderMeals(); };
$('#meal-next').onclick = () => { mealWeek = L.addDays(mealWeek, 7); renderMeals(); };
$('#meal-today').onclick = () => { mealWeek = L.toISODate(new Date()); renderMeals(); };
$('#member-add').onclick = () => openMember(null);
$('#slideshow-now').onclick = startScreensaver;
// Phone photos are often over the server's 5 MB cap (and iPhones shoot HEIC),
// so shrink big pictures in the browser before uploading: max 1920px, JPEG.
// This also strips location metadata. Small JPG/PNG/WebP/GIF go up as-is.
async function preparePhoto(file) {
  const supported = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type);
  if (supported && file.size <= 2 * 1024 * 1024) return { blob: file, name: file.name };
  let bmp = null;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (_) {
    try { bmp = await createImageBitmap(file); } catch (_) { bmp = null; }
  }
  if (!bmp) {
    if (supported && file.size <= 5 * 1024 * 1024) return { blob: file, name: file.name };
    throw new Error(file.size > 5 * 1024 * 1024
      ? 'over 5 MB and this browser could not shrink it'
      : 'this browser cannot read that format (try JPG)');
  }
  const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  if (bmp.close) bmp.close();
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('could not prepare this picture');
  if (blob.size > 5 * 1024 * 1024) throw new Error('over 5 MB even after shrinking');
  return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
}
$('#photo-input').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  toast(files.length === 1 ? 'Adding photo…' : 'Adding ' + files.length + ' photos…', 60000);
  let added = 0;
  const failed = [];
  for (const file of files) {
    // Client-side heads-up for the 20-photo board limit (server enforces it too).
    if (state.photos.length + added >= 20) {
      failed.push(file.name + ' (board already has 20 photos, the limit — delete one first)');
      continue;
    }
    try {
      const prepared = await preparePhoto(file);
      const folderQ = (photoFolderFilter !== 'all' && photoFolderFilter !== 'unfiled') ? '&folderId=' + encodeURIComponent(photoFolderFilter) : '';
      const r = await fetch('/api/photos?name=' + encodeURIComponent(prepared.name) + folderQ, { method: 'POST', body: prepared.blob });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Upload failed');
      added++;
    } catch (err) { failed.push(file.name + ' (' + err.message + ')'); }
  }
  await refresh();
  // Honest summary: never say "added" for pictures that did not make it.
  if (added && !failed.length) toast(added === 1 ? 'Photo added' : added + ' photos added');
  else if (added) toast(added + (added === 1 ? ' photo' : ' photos') + ' added. Could not add: ' + failed.join('; '), 9000);
  else toast('No photos added. Could not add: ' + failed.join('; '), 9000);
};
$('#settings-save').onclick = async () => {
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({
    familyName: val('set-family'), weekStart: val('set-weekstart'), theme: val('set-theme'),
    idleMinutes: Number(val('set-idle')) }) });
  toast('Settings saved'); await refresh(); armIdle(); loadWeather();
};
$('#weather-search').onclick = async () => {
  const q = val('set-weather').trim(); if (!q) return;
  const box = $('#weather-results'); box.innerHTML = '<p class="muted">Searching…</p>';
  try {
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name=' + encodeURIComponent(q));
    const d = await r.json();
    if (!d.results || !d.results.length) { box.innerHTML = '<p class="muted">No place found — try a city name or ZIP.</p>'; return; }
    box.innerHTML = d.results.map((p, i) => `<button class="btn" data-place="${i}" style="margin:.25rem .25rem 0 0">📍 ${esc(p.name)}${p.admin1 ? ', ' + esc(p.admin1) : ''}${p.country_code ? ' (' + esc(p.country_code) + ')' : ''}</button>`).join('');
    box.querySelectorAll('[data-place]').forEach(b => b.onclick = async () => {
      const p = d.results[Number(b.dataset.place)];
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({
        weatherPlace: p.name + (p.admin1 ? ', ' + p.admin1 : ''), weatherLat: p.latitude, weatherLon: p.longitude }) });
      toast('Weather set'); box.innerHTML = ''; await refresh(); loadWeather();
    });
  } catch (_) { box.innerHTML = '<p class="muted">Could not reach the weather service. Check the internet connection and try again.</p>'; }
};
$('#weather-clear').onclick = async () => {
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ weatherPlace: '', weatherLat: null, weatherLon: null }) });
  weatherText = ''; ssWeatherText = ''; currentWeather = null; $('#weather').textContent = ''; $('#ss-weather').textContent = '';
  await refresh(); loadWeather();
};
$('#ics-input').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const r = await fetch('/api/import.ics', { method: 'POST', body: await file.text() });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Import failed');
    toast('Imported ' + d.imported + ' event' + (d.imported === 1 ? '' : 's')); await refresh();
  } catch (err) { toast(err.message); }
  e.target.value = '';
};
$('#json-input').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  if (!confirm('Restore this backup? It replaces the current board data.')) { e.target.value = ''; return; }
  try {
    const r = await fetch('/api/import.json', { method: 'POST', body: await file.text(), headers: { 'Content-Type': 'application/json' } });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Restore failed');
    toast('Backup restored'); await refresh(); loadWeather();
  } catch (err) { toast(err.message); }
  e.target.value = '';
};
$('#demo-clear').onclick = async () => {
  if (!confirm('Clear all demo data? Members, events, chores, lists and meals are removed so you can add your real family.')) return;
  await api('/api/demo/clear', { method: 'POST' }); memberFilter = null;
  toast('Demo cleared — add your family members to begin'); await refresh(); loadWeather();
};
$('#reset-all').onclick = async () => {
  if (!confirm('Delete EVERYTHING (members, events, chores, lists, meals, photos) and start fresh?')) return;
  if (!confirm('Really sure? This cannot be undone. Download a backup first if in doubt.')) return;
  await api('/api/reset', { method: 'POST' }); memberFilter = null;
  toast('Fresh start'); await refresh(); loadWeather();
};
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); location.reload(); };

// ---------- login & boot ----------
let regMode = 'create';
let loginMode = 'email';
function showLogin(firstBoard) {
  $('#login').classList.remove('hidden'); $('#app').classList.add('hidden');
  if (firstBoard) {
    $('#login-intro').textContent = 'Welcome! Register with your name and email to create the first board — you will be its owner and the site admin who approves new boards.';
    showAuthTab('register');
  }
}
function showAuthTab(which) {
  $('#tab-login').classList.toggle('active', which === 'login');
  $('#tab-register').classList.toggle('active', which === 'register');
  $('#email-login-form').classList.toggle('hidden', which !== 'login' || loginMode !== 'email');
  $('#login-form').classList.toggle('hidden', which !== 'login' || loginMode !== 'passcode');
  $('#register-form').classList.toggle('hidden', which !== 'register');
  $('#login-mode-tabs').classList.toggle('hidden', which !== 'login');
  $('#legacy-login-line').classList.toggle('hidden', which !== 'login');
  if (which !== 'login') $('#legacy-login-form').classList.add('hidden');
  $('#login-error').textContent = ''; $('#login-ok').textContent = '';
}
function showRegMode(mode) {
  regMode = mode;
  $('#reg-mode-create').classList.toggle('active', mode === 'create');
  $('#reg-mode-join').classList.toggle('active', mode === 'join');
  $('#reg-account').classList.toggle('hidden', mode !== 'create');
  $('#reg-invite').classList.toggle('hidden', mode !== 'join');
  $('#reg-submit').textContent = mode === 'create' ? 'Request my board' : 'Request to join';
  $('#reg-note').textContent = mode === 'create'
    ? 'Register with your name and email — no password to create. Once your board is approved, a login code is emailed to you; then you create your own passcode.'
    : 'Register with your name and email plus the invite code. Once the board owner approves you, a login code is emailed to you; then you create your own passcode.';
}
$('#tab-login').onclick = () => showAuthTab('login');
$('#tab-register').onclick = () => showAuthTab('register');
$('#reg-mode-create').onclick = () => showRegMode('create');
$('#reg-mode-join').onclick = () => showRegMode('join');
async function enterBoard(user, account) {
  meUser = user; meAccount = account || meAccount;
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  await refresh(); loadWeather(); armIdle();
  maybePromptPasscodeSetup();
  if (params.get('screensaver') === '1') startScreensaver();
}
function showLoginMode(mode) {
  loginMode = mode;
  $('#login-mode-email').classList.toggle('active', mode === 'email');
  $('#login-mode-passcode').classList.toggle('active', mode === 'passcode');
  $('#email-login-form').classList.toggle('hidden', mode !== 'email');
  $('#login-form').classList.toggle('hidden', mode !== 'passcode');
  $('#login-error').textContent = '';
}
$('#login-mode-email').onclick = () => showLoginMode('email');
$('#login-mode-passcode').onclick = () => showLoginMode('passcode');
$('#legacy-toggle').onclick = () => $('#legacy-login-form').classList.toggle('hidden');
$('#email-code-request').onclick = async () => {
  $('#login-error').textContent = ''; $('#login-ok').textContent = '';
  const r = await fetch('/api/login/email/request', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: $('#login-email').value }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok) {
    $('#login-ok').textContent = d.message || 'If that email is registered and approved, a code is on its way.';
    $('#login-email-code').classList.remove('hidden');
    $('#email-code-verify').classList.remove('hidden');
    $('#login-email-code').focus();
  } else $('#login-error').textContent = d.error || 'Could not request a code — try again.';
};
async function finishLogin(d) {
  const me = await (await fetch('/api/me')).json().catch(() => ({}));
  mailConfigured = !!me.mailConfigured;
  pendingCount = me.pendingCount || 0; renderPendingBadge();
  enterBoard(d.user, me.account);
}
$('#email-login-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#login-error').textContent = ''; $('#login-ok').textContent = '';
  const r = await fetch('/api/login/email/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: $('#login-email').value, code: $('#login-email-code').value }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok) finishLogin(d);
  else $('#login-error').textContent = d.error || 'That code did not work — try again.';
});
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#login-error').textContent = ''; $('#login-ok').textContent = '';
  const r = await fetch('/api/login/passcode', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: $('#login-username').value, passcode: $('#login-passcode').value }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok) finishLogin(d);
  else $('#login-error').textContent = d.error || 'Login failed — try again.';
});
$('#legacy-login-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#login-error').textContent = ''; $('#login-ok').textContent = '';
  const r = await fetch('/api/login/legacy', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: $('#legacy-username').value, password: $('#legacy-password').value }) });
  const d = await r.json().catch(() => ({}));
  if (r.ok) finishLogin(d);
  else $('#login-error').textContent = d.error || 'Login failed — try again.';
});
$('#register-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#login-error').textContent = ''; $('#login-ok').textContent = '';
  const payload = { firstName: $('#reg-first').value, lastName: $('#reg-last').value,
    email: $('#reg-email').value, mode: regMode };
  if (regMode === 'create') payload.accountName = $('#reg-account').value;
  else payload.inviteCode = $('#reg-invite').value;
  const r = await fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload) });
  const d = await r.json().catch(() => ({}));
  if (r.ok && d.owner && d.user) { toast(d.message || 'Your board is ready — welcome!', 9000); enterBoard(d.user, d.account); }
  else if (r.ok) {
    showAuthTab('login');
    showLoginMode('email');
    $('#login-email').value = payload.email;
    $('#login-ok').textContent = d.message || 'Registration received. Once approved, a login code will be emailed to you.';
  } else $('#login-error').textContent = d.error || 'Registration failed — try again.';
});
(async function boot() {
  tickClock(); setInterval(tickClock, 1000);
  const me = await (await fetch('/api/me')).json().catch(() => ({}));
  meUser = me.user || null; meAccount = me.account || null; mailConfigured = !!me.mailConfigured;
  pendingCount = me.pendingCount || 0; renderPendingBadge();
  setInterval(() => { if (meUser && $('#screensaver').classList.contains('hidden') && !$('#modal').open) refresh(); }, 60000);
  setInterval(() => { if (meUser) loadWeather(); }, 30 * 60000);
  if (!meUser) { showLogin(me.firstBoard); return; }
  $('#app').classList.remove('hidden');
  await refresh(); loadWeather(); armIdle();
  maybePromptPasscodeSetup();
  if (params.get('screensaver') === '1') startScreensaver();
})();
