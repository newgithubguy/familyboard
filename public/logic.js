// FamilyBoard shared logic: dates, recurrence, ICS. Works in browser + Node (tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FBLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
  function fmtDate(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function toISODate(dt) { return fmtDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate()); }
  function fromISODate(s) { const p = parseDate(s); return new Date(p.y, p.m - 1, p.d); }
  function addDays(s, n) { const d = fromISODate(s); d.setDate(d.getDate() + n); return toISODate(d); }
  function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
  function diffDays(a, b) { return Math.round((fromISODate(b) - fromISODate(a)) / 86400000); }

  // Expand one event into occurrence dates within [from, to] inclusive.
  // Monthly/yearly clamp to the last day of short months (Jan 31 -> Feb 28 -> Mar 31).
  function occurrenceDates(ev, from, to) {
    const out = [];
    const start = ev.date;
    const freq = (ev.recurrence && ev.recurrence.freq) || 'none';
    const until = (ev.recurrence && ev.recurrence.until) || null;
    const end = until && until < to ? until : to;
    if (start > end) return out;
    if (freq === 'none') { if (start >= from && start <= end) out.push(start); return out; }
    if (freq === 'daily' || freq === 'weekly') {
      const step = freq === 'daily' ? 1 : 7;
      let cur = start;
      if (cur < from) { const skip = Math.ceil(diffDays(cur, from) / step); cur = addDays(cur, skip * step); }
      while (cur <= end) { out.push(cur); cur = addDays(cur, step); }
      return out;
    }
    if (freq === 'monthly' || freq === 'yearly') {
      const p = parseDate(start);
      let y = p.y, m = p.m;
      for (let i = 0; i < 1200; i++) {
        const d = Math.min(p.d, daysInMonth(y, m));
        const cur = fmtDate(y, m, d);
        if (cur > end) break;
        if (cur >= from && cur >= start) out.push(cur);
        if (freq === 'monthly') { m++; if (m > 12) { m = 1; y++; } } else { y++; }
      }
      return out;
    }
    return out;
  }

  function expandEvents(events, from, to) {
    const out = [];
    for (const ev of events) for (const date of occurrenceDates(ev, from, to))
      out.push(Object.assign({}, ev, { occDate: date }));
    out.sort((a, b) => a.occDate < b.occDate ? -1 : a.occDate > b.occDate ? 1 :
      (a.allDay === b.allDay ? String(a.start || '').localeCompare(String(b.start || '')) : a.allDay ? -1 : 1));
    return out;
  }

  // ---- ICS ----
  function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
  function icsUnescape(s) { return String(s || '').replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\'); }
  function eventsToICS(events) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FamilyBoard//Calendar//EN'];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    for (const ev of events) {
      lines.push('BEGIN:VEVENT', 'UID:' + ev.id + '@familyboard', 'DTSTAMP:' + stamp, 'SUMMARY:' + icsEscape(ev.title));
      const d = ev.date.replace(/-/g, '');
      if (ev.allDay || !ev.start) lines.push('DTSTART;VALUE=DATE:' + d);
      else {
        lines.push('DTSTART:' + d + 'T' + ev.start.replace(':', '') + '00');
        if (ev.end) lines.push('DTEND:' + d + 'T' + ev.end.replace(':', '') + '00');
      }
      const f = ev.recurrence && ev.recurrence.freq;
      if (f && f !== 'none') {
        let r = 'RRULE:FREQ=' + f.toUpperCase();
        if (ev.recurrence.until) r += ';UNTIL=' + ev.recurrence.until.replace(/-/g, '');
        lines.push(r);
      }
      if (ev.location) lines.push('LOCATION:' + icsEscape(ev.location));
      if (ev.notes) lines.push('DESCRIPTION:' + icsEscape(ev.notes));
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  function parseICS(text) {
    const raw = String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
    const events = []; let cur = null;
    for (const line of raw) {
      if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
      if (line === 'END:VEVENT') { if (cur && cur.title && cur.date) events.push(cur); cur = null; continue; }
      if (!cur) continue;
      const idx = line.indexOf(':'); if (idx < 0) continue;
      const name = line.slice(0, idx).split(';')[0].toUpperCase();
      const val = line.slice(idx + 1);
      if (name === 'UID') cur.uid = val.trim();
      else if (name === 'SUMMARY') cur.title = icsUnescape(val);
      else if (name === 'LOCATION') cur.location = icsUnescape(val);
      else if (name === 'DESCRIPTION') cur.notes = icsUnescape(val);
      else if (name === 'DTSTART' || name === 'DTEND') {
        const m = val.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
        if (!m) continue;
        const date = m[1] + '-' + m[2] + '-' + m[3];
        const time = m[4] ? m[4] + ':' + m[5] : null;
        if (name === 'DTSTART') { cur.date = date; cur.start = time; cur.allDay = !time; }
        else if (time && date === cur.date) cur.end = time;
      } else if (name === 'RRULE') {
        const parts = {}; val.split(';').forEach(p => { const [k, v] = p.split('='); parts[k] = v; });
        const map = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' };
        if (map[parts.FREQ]) {
          cur.recurrence = { freq: map[parts.FREQ], until: null };
          if (parts.UNTIL) { const u = parts.UNTIL.match(/(\d{4})(\d{2})(\d{2})/); if (u) cur.recurrence.until = u[1] + '-' + u[2] + '-' + u[3]; }
        }
      }
    }
    return events.map(e => ({
      title: e.title, date: e.date, start: e.start || null, end: e.end || null,
      allDay: !!e.allDay, location: e.location || '', notes: e.notes || '',
      memberIds: [], recurrence: e.recurrence || { freq: 'none', until: null },
      externalId: e.uid || null
    }));
  }

  // Chore due on a given date?
  function choreDueOn(chore, date) {
    if (chore.repeat === 'daily') return date >= chore.date;
    if (chore.repeat === 'weekly') return date >= chore.date && diffDays(chore.date, date) % 7 === 0;
    return chore.date === date;
  }

  // ---- member filter (calendar) ----
  // filterId null/'' = Everyone. An event assigned to a member shows under
  // that member and under Everyone. An event assigned to nobody (memberIds
  // empty — e.g. added before v1.5.1 without tapping a name, or imported
  // from Google/ICS) shows under Everyone only, never vanishes entirely.
  function eventVisibleTo(ev, filterId) {
    if (!filterId) return true;
    return Array.isArray(ev.memberIds) && ev.memberIds.includes(filterId);
  }
  // A chore assigned to a member shows under that member and Everyone.
  // An "Anyone" chore (memberId null) is anybody's job, so it shows in
  // every filter.
  function choreVisibleTo(chore, filterId) {
    if (!filterId) return true;
    return !chore.memberId || chore.memberId === filterId;
  }
  // Chores due on one date, honoring the member filter, with done state.
  function choresOnDate(chores, date, filterId, choreDone) {
    return (chores || [])
      .filter(c => choreDueOn(c, date) && choreVisibleTo(c, filterId))
      .map(c => Object.assign({}, c, { occDate: date, done: !!(choreDone && choreDone[c.id + '|' + date]) }));
  }
  // Who a brand-new event starts assigned to: the member being filtered to,
  // else the member matching the logged-in user's name, else the first
  // member. (Before v1.5.1 new events started assigned to nobody, so they
  // disappeared under every name filter and only showed under Everyone.)
  function defaultEventMemberIds(members, filterId, meUser) {
    const list = members || [];
    if (!list.length) return [];
    if (filterId && list.some(m => m.id === filterId)) return [filterId];
    const names = [meUser && meUser.name, meUser && meUser.firstName, meUser && meUser.username]
      .filter(Boolean).map(s => String(s).trim().toLowerCase());
    const match = list.find(m => {
      const mn = String(m.name || '').trim().toLowerCase();
      return names.some(n => n === mn || n.split(/\s+/)[0] === mn.split(/\s+/)[0]);
    });
    return [match ? match.id : list[0].id];
  }

  // ---- weather schemes ----
  // Map an Open-Meteo WMO weather code to a color scheme. At night the
  // board goes dark whatever the weather, so a wall tablet does not blaze.
  function themeForWeather(code, isDay) {
    if (isDay === 0 || isDay === false) return 'dark';
    if (code === 0 || code === 1) return 'sunny';                    // clear / mostly clear
    if (code === 2) return 'skyblue';                                // partly cloudy
    if (code === 3 || code === 45 || code === 48) return 'cloudy';   // cloudy / fog
    if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rainy';
    if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snowy';
    if (code === 95 || code === 96 || code === 99) return 'storm';   // thunderstorm
    return 'skyblue';
  }

  // Open-Meteo sunrise/sunset arrive as local ISO strings ("2026-12-31T07:24").
  // Format the wall-clock time as-is; never convert time zones.
  function formatSunTime(iso) {
    const m = String(iso || '').match(/T(\d{2}):(\d{2})/);
    if (!m) return '';
    let h = Number(m[1]);
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + m[2] + ' ' + ap;
  }

  return { pad, parseDate, fmtDate, toISODate, fromISODate, addDays, daysInMonth, diffDays, occurrenceDates, expandEvents, eventsToICS, parseICS, choreDueOn, eventVisibleTo, choreVisibleTo, choresOnDate, defaultEventMemberIds, themeForWeather, formatSunTime };
});
