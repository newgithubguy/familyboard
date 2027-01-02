'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('../public/logic.js');

// ---------- pure logic ----------
test('monthly recurrence clamps month-end (Jan 31 -> Feb 28 -> Mar 31)', () => {
  const ev = { date: '2026-01-31', recurrence: { freq: 'monthly', until: null } };
  assert.deepStrictEqual(L.occurrenceDates(ev, '2026-01-01', '2026-04-30'),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
});
test('yearly recurrence handles leap day', () => {
  const ev = { date: '2024-02-29', recurrence: { freq: 'yearly', until: null } };
  assert.deepStrictEqual(L.occurrenceDates(ev, '2024-01-01', '2028-12-31'),
    ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
});
test('weekly recurrence respects until and window start', () => {
  const ev = { date: '2026-12-01', recurrence: { freq: 'weekly', until: '2026-12-22' } };
  assert.deepStrictEqual(L.occurrenceDates(ev, '2026-12-10', '2027-02-01'),
    ['2026-12-15', '2026-12-22']);
});
test('daily recurrence crosses month boundary', () => {
  const ev = { date: '2026-01-30', recurrence: { freq: 'daily', until: '2026-02-02' } };
  assert.deepStrictEqual(L.occurrenceDates(ev, '2026-01-01', '2026-03-01'),
    ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
});
test('ICS round-trip: timed, all-day, recurring', () => {
  const events = [
    { id: 'a1', title: 'Soccer, practice', date: '2026-12-30', start: '17:30', end: '18:30', allDay: false, location: 'Field 3', notes: '', recurrence: { freq: 'weekly', until: '2027-02-01' } },
    { id: 'b2', title: 'Birthday', date: '2026-12-31', start: null, end: null, allDay: true, location: '', notes: 'Cake', recurrence: { freq: 'yearly', until: null } }
  ];
  const back = L.parseICS(L.eventsToICS(events));
  assert.strictEqual(back.length, 2);
  assert.strictEqual(back[0].title, 'Soccer, practice');
  assert.strictEqual(back[0].start, '17:30');
  assert.strictEqual(back[0].recurrence.freq, 'weekly');
  assert.strictEqual(back[0].recurrence.until, '2027-02-01');
  assert.strictEqual(back[1].allDay, true);
  assert.strictEqual(back[1].recurrence.freq, 'yearly');
});
test('chore due rules: daily/weekly/once', () => {
  assert.ok(L.choreDueOn({ repeat: 'daily', date: '2026-12-01' }, '2026-12-30'));
  assert.ok(!L.choreDueOn({ repeat: 'daily', date: '2026-12-01' }, '2026-11-30'));
  assert.ok(L.choreDueOn({ repeat: 'weekly', date: '2026-12-02' }, '2026-12-30'));
  assert.ok(!L.choreDueOn({ repeat: 'weekly', date: '2026-12-02' }, '2026-12-31'));
  assert.ok(L.choreDueOn({ repeat: 'once', date: '2026-12-30' }, '2026-12-30'));
  assert.ok(!L.choreDueOn({ repeat: 'once', date: '2026-12-30' }, '2026-12-31'));
});

test('weather scheme mapping by WMO code, dark at night', () => {
  assert.strictEqual(L.themeForWeather(0, 1), 'sunny');
  assert.strictEqual(L.themeForWeather(1, 1), 'sunny');
  assert.strictEqual(L.themeForWeather(2, 1), 'skyblue');
  assert.strictEqual(L.themeForWeather(3, 1), 'cloudy');
  assert.strictEqual(L.themeForWeather(45, 1), 'cloudy');
  assert.strictEqual(L.themeForWeather(61, 1), 'rainy');
  assert.strictEqual(L.themeForWeather(80, 1), 'rainy');
  assert.strictEqual(L.themeForWeather(73, 1), 'snowy');
  assert.strictEqual(L.themeForWeather(95, 1), 'storm');
  assert.strictEqual(L.themeForWeather(0, 0), 'dark');   // clear night still dark
  assert.strictEqual(L.themeForWeather(61, 0), 'dark');
  assert.strictEqual(L.themeForWeather(999, 1), 'skyblue');
});
test('sunrise/sunset formatting keeps local wall-clock time', () => {
  assert.strictEqual(L.formatSunTime('2026-12-31T07:24'), '7:24 AM');
  assert.strictEqual(L.formatSunTime('2026-12-31T16:52'), '4:52 PM');
  assert.strictEqual(L.formatSunTime('2026-06-21T05:42:00'), '5:42 AM');
  assert.strictEqual(L.formatSunTime('2026-06-21T12:00'), '12:00 PM');
  assert.strictEqual(L.formatSunTime('2026-06-21T00:05'), '12:05 AM');
  assert.strictEqual(L.formatSunTime(''), '');
  assert.strictEqual(L.formatSunTime(null), '');
});

// ---------- server ----------
let proc, base, dataDir;
async function startServer(env) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = 'http://127.0.0.1:' + port;
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: dataDir, RESEND_API_KEY: '', EMAIL_FROM: '', FB_TEST_MAIL_FILE: '', FB_EMAIL_CODE_TTL_MS: '' }, env || {}),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(base + '/healthz'); if (r.ok) return; } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('server did not start');
}
function stopServer() { return new Promise(r => { if (!proc) return r(); proc.once('exit', r); proc.kill(); }); }
let adminCookie = '';
const api = async (p, opts, cookie) => {
  const useCookie = cookie === undefined ? adminCookie : cookie; // null = logged out
  const r = await fetch(base + p, Object.assign({ headers: { 'Content-Type': 'application/json', ...(useCookie ? { Cookie: useCookie } : {}) } }, opts || {}));
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => ({})) };
};
const post = (p, body, cookie) => api(p, { method: 'POST', body: JSON.stringify(body || {}) }, cookie);
const put = (p, body, cookie) => api(p, { method: 'PUT', body: JSON.stringify(body || {}) }, cookie);
const cookieOf = r => (r.headers.get('set-cookie') || '').split(';')[0];

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-test-'));
  await startServer();
  // Suite runs logged in as the owner of the first board.
  const reg = await post('/api/register', { username: 'admin', password: 'admin-pass-1', mode: 'create', accountName: 'The Test Family' }, null);
  assert.strictEqual(reg.status, 201);
  assert.strictEqual(reg.body.owner, true);
  adminCookie = cookieOf(reg);
  assert.ok(adminCookie.startsWith('fb_session='));
});
after(async () => { await stopServer(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('first boot seeds labeled demo data', async () => {
  const { body } = await api('/api/state');
  assert.strictEqual(body.demo, true);
  assert.strictEqual(body.members.length, 4);
  assert.ok(body.events.length >= 8 && body.chores.length >= 5 && body.lists.length >= 2);
  assert.strictEqual(body.settings.weatherPlace, 'Frederick, MD (demo)');
  assert.strictEqual(body.settings.theme, 'sunny'); // bright and cheery default
});
test('pre-login page shows board screenshot and feature showcase', async () => {
  const home = await fetch(base + '/'); // no cookie: logged out
  assert.strictEqual(home.status, 200);
  const html = await home.text();
  assert.match(html, /id="login-form"/);
  assert.match(html, /Create my board/);
  assert.match(html, /Join a board/);
  assert.match(html, /board-preview\.svg/);
  assert.match(html, /alt="Screenshot of the FamilyBoard calendar/);
  for (const feature of ['Family calendar', 'Chores &amp; stars', 'Shared lists',
    'Meal planner', 'Photo frame', 'Weather at a glance', 'Your own board',
    'Google Calendar import', 'Runs at home']) {
    assert.ok(html.includes(feature), 'login page should showcase: ' + feature);
  }
  // Screenshot sits above the feature grid, and the asset is served pre-login.
  assert.ok(html.indexOf('board-preview.svg') < html.indexOf('feature-grid'));
  const img = await fetch(base + '/board-preview.svg');
  assert.strictEqual(img.status, 200);
  assert.match(img.headers.get('content-type'), /image\/svg\+xml/);
  const svg = await img.text();
  assert.match(svg, /data:image\/webp;base64,/); // optimized screenshot embedded in the SVG asset
});
test('event CRUD', async () => {
  const created = await post('/api/events', { title: 'Test event', date: '2026-12-30', start: '09:00', end: '10:00', memberIds: [] });
  assert.strictEqual(created.status, 201);
  const id = created.body.id;
  const edited = await put('/api/events/' + id, { title: 'Renamed', date: '2026-12-31', allDay: true, memberIds: [] });
  assert.strictEqual(edited.body.title, 'Renamed');
  assert.strictEqual(edited.body.allDay, true);
  const bad = await post('/api/events', { title: '', date: 'nope' });
  assert.strictEqual(bad.status, 400);
  const del = await api('/api/events/' + id, { method: 'DELETE' });
  assert.strictEqual(del.status, 200);
  const gone = await api('/api/events/' + id, { method: 'DELETE' });
  assert.strictEqual(gone.status, 404);
});
test('member CRUD + detach on delete', async () => {
  const m = await post('/api/members', { name: 'Testy', color: '#123456' });
  assert.strictEqual(m.status, 201);
  const ev = await post('/api/events', { title: 'With Testy', date: '2026-12-30', allDay: true, memberIds: [m.body.id] });
  assert.deepStrictEqual(ev.body.memberIds, [m.body.id]);
  await api('/api/members/' + m.body.id, { method: 'DELETE' });
  const { body } = await api('/api/state');
  assert.deepStrictEqual(body.events.find(e => e.id === ev.body.id).memberIds, []);
  await api('/api/events/' + ev.body.id, { method: 'DELETE' });
});
test('chore per-day completion: today done does not complete tomorrow', async () => {
  const { body: s } = await api('/api/state');
  const daily = s.chores.find(c => c.repeat === 'daily');
  const t = L.toISODate(new Date()); const tom = L.addDays(t, 1);
  const on = await post('/api/chores/toggle', { choreId: daily.id, date: t });
  assert.strictEqual(on.body.done, true);
  const { body: s2 } = await api('/api/state');
  assert.strictEqual(s2.choreDone[daily.id + '|' + t], true);
  assert.strictEqual(s2.choreDone[daily.id + '|' + tom], undefined);
  const off = await post('/api/chores/toggle', { choreId: daily.id, date: t });
  assert.strictEqual(off.body.done, false);
});
test('list items add/check/delete via list update', async () => {
  const list = await post('/api/lists', { name: 'Test list' });
  const id = list.body.id;
  await put('/api/lists/' + id, { name: 'Test list', items: [{ id: 'aaaa1111', text: 'Milk', done: false }] });
  let { body } = await api('/api/state');
  assert.strictEqual(body.lists.find(l => l.id === id).items[0].text, 'Milk');
  await put('/api/lists/' + id, { name: 'Test list', items: [{ id: 'aaaa1111', text: 'Milk', done: true }] });
  ({ body } = await api('/api/state'));
  assert.strictEqual(body.lists.find(l => l.id === id).items[0].done, true);
  await api('/api/lists/' + id, { method: 'DELETE' });
});
test('meal save and clear', async () => {
  await put('/api/meals', { date: '2026-12-30', breakfast: 'Eggs', lunch: '', dinner: 'Tacos' });
  let { body } = await api('/api/state');
  assert.strictEqual(body.meals['2026-12-30'].dinner, 'Tacos');
  await put('/api/meals', { date: '2026-12-30', breakfast: '', lunch: '', dinner: '' });
  ({ body } = await api('/api/state'));
  assert.strictEqual(body.meals['2026-12-30'], undefined);
});
test('ICS import/export over HTTP', async () => {
  const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x@x\r\nSUMMARY:Imported thing\r\nDTSTART:20270105T140000\r\nDTEND:20270105T150000\r\nRRULE:FREQ=MONTHLY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  const r = await fetch(base + '/api/import.ics', { method: 'POST', body: ics, headers: { Cookie: adminCookie } });
  assert.strictEqual((await r.json()).imported, 1);
  const out = await (await fetch(base + '/api/export.ics', { headers: { Cookie: adminCookie } })).text();
  assert.ok(out.includes('Imported thing') && out.includes('RRULE:FREQ=MONTHLY'));
});
test('photo upload validates magic bytes', async () => {
  const bad = await fetch(base + '/api/photos?name=x.jpg', { method: 'POST', body: Buffer.from('not an image'), headers: { Cookie: adminCookie } });
  assert.strictEqual(bad.status, 400);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const good = await fetch(base + '/api/photos?name=pic.png', { method: 'POST', body: png, headers: { Cookie: adminCookie } });
  assert.strictEqual(good.status, 201);
  const photo = await good.json();
  const served = await fetch(base + '/uploads/' + photo.filename, { headers: { Cookie: adminCookie } });
  assert.strictEqual(served.status, 200);
  await api('/api/photos/' + photo.id, { method: 'DELETE' });
});
test('multiple photos upload and all show; oversize gets a clear 413', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const ids = [];
  for (const name of ['one.png', 'two.png', 'three.png']) {
    const r = await fetch(base + '/api/photos?name=' + name, { method: 'POST', body: png, headers: { Cookie: adminCookie } });
    assert.strictEqual(r.status, 201);
    ids.push((await r.json()).id);
  }
  const { body } = await api('/api/state');
  assert.strictEqual(body.photos.length, 3);
  assert.deepStrictEqual(body.photos.map(p => p.name), ['one.png', 'two.png', 'three.png']);
  const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(5 * 1024 * 1024)]);
  const tooBig = await fetch(base + '/api/photos?name=big.jpg', { method: 'POST', body: big, headers: { Cookie: adminCookie } });
  assert.strictEqual(tooBig.status, 413);
  assert.match((await tooBig.json()).error, /over 5 MB/);
  for (const id of ids) await api('/api/photos/' + id, { method: 'DELETE' });
});
test('photo size boundary: exactly 5 MB ok, 5 MB + 1 byte rejected', async () => {
  const header = Buffer.from([0xff, 0xd8, 0xff]);
  const exact = Buffer.concat([header, Buffer.alloc(5 * 1024 * 1024 - header.length)]);
  const ok = await fetch(base + '/api/photos?name=exact.jpg', { method: 'POST', body: exact, headers: { Cookie: adminCookie } });
  assert.strictEqual(ok.status, 201);
  const photo = await ok.json();
  await api('/api/photos/' + photo.id, { method: 'DELETE' });
  const over = Buffer.concat([exact, Buffer.alloc(1)]);
  const tooBig = await fetch(base + '/api/photos?name=over.jpg', { method: 'POST', body: over, headers: { Cookie: adminCookie } });
  assert.strictEqual(tooBig.status, 413);
  assert.match((await tooBig.json()).error, /over 5 MB/);
});
test('photo count limit: 20th photo ok, 21st rejected until one is deleted', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const ids = [];
  for (let i = 1; i <= 20; i++) {
    const r = await fetch(base + '/api/photos?name=p' + i + '.png', { method: 'POST', body: png, headers: { Cookie: adminCookie } });
    assert.strictEqual(r.status, 201, 'photo ' + i + ' of 20 should be accepted');
    ids.push((await r.json()).id);
  }
  const extra = await fetch(base + '/api/photos?name=p21.png', { method: 'POST', body: png, headers: { Cookie: adminCookie } });
  assert.strictEqual(extra.status, 409);
  assert.match((await extra.json()).error, /already has 20 photos \(the limit is 20\)/);
  const { body } = await api('/api/state');
  assert.strictEqual(body.photos.length, 20); // nothing deleted, nothing added
  // Deleting one frees a slot.
  await api('/api/photos/' + ids.pop(), { method: 'DELETE' });
  const again = await fetch(base + '/api/photos?name=p21.png', { method: 'POST', body: png, headers: { Cookie: adminCookie } });
  assert.strictEqual(again.status, 201);
  ids.push((await again.json()).id);
  for (const id of ids) await api('/api/photos/' + id, { method: 'DELETE' });
});
test('color scheme settings: new schemes save, bogus scheme ignored', async () => {
  for (const theme of ['light', 'skyblue', 'sunny', 'sunnysky', 'weather', 'dark', 'auto']) {
    const r = await put('/api/settings', { theme });
    assert.strictEqual(r.body.theme, theme);
  }
  const bogus = await put('/api/settings', { theme: 'rainbow' });
  assert.strictEqual(bogus.body.theme, 'auto');
  const { body } = await api('/api/state');
  assert.strictEqual(body.settings.theme, 'auto');
});
test('Sunny Sky scheme persists across restart; bogus value falls back safely', async () => {
  const r = await put('/api/settings', { theme: 'sunnysky' });
  assert.strictEqual(r.body.theme, 'sunnysky');
  await stopServer(); await startServer();
  let { body } = await api('/api/state');
  assert.strictEqual(body.settings.theme, 'sunnysky'); // survives reload/restart
  const bogus = await put('/api/settings', { theme: 'sunnysky2' });
  assert.strictEqual(bogus.body.theme, 'sunnysky'); // invalid ignored, keeps last good
  ({ body } = await api('/api/state'));
  assert.strictEqual(body.settings.theme, 'sunnysky');
});
test('demo clear empties the board', async () => {
  await post('/api/demo/clear');
  const { body } = await api('/api/state');
  assert.strictEqual(body.demo, false);
  assert.strictEqual(body.members.length, 0);
  assert.strictEqual(body.events.length, 0);
});
test('persistence across server restart', async () => {
  await post('/api/members', { name: 'Persisted', color: '#2a9d5c' });
  await stopServer(); await startServer();
  const { body } = await api('/api/state');
  assert.ok(body.members.some(m => m.name === 'Persisted'));
  assert.strictEqual(body.demo, false); // no re-seed over real data
});
test('old Auto default migrates to Sunny Day once; re-picking Auto sticks', async () => {
  await put('/api/settings', { theme: 'auto' });
  await stopServer();
  const dbFile = path.join(dataDir, 'accounts', fs.readdirSync(path.join(dataDir, 'accounts'))[0]);
  const saved = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  saved.version = '1.1.0'; saved.settings.theme = 'auto';
  fs.writeFileSync(dbFile, JSON.stringify(saved));
  await startServer();
  let { body } = await api('/api/state');
  assert.strictEqual(body.settings.theme, 'sunny');
  await put('/api/settings', { theme: 'auto' });
  await stopServer(); await startServer();
  ({ body } = await api('/api/state'));
  assert.strictEqual(body.settings.theme, 'auto'); // deliberate choice, no re-migration
});
test('photo folders: create, upload into folder, move, reorder persists, delete folder unfiles', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const folder = await post('/api/photo-folders', { name: 'Vacation' });
  assert.strictEqual(folder.status, 201);
  assert.strictEqual((await post('/api/photo-folders', { name: 'vacation' })).status, 409);
  const up = async (name, fid) => {
    const r = await fetch(base + '/api/photos?name=' + name + (fid ? '&folderId=' + fid : ''),
      { method: 'POST', body: png, headers: { Cookie: adminCookie } });
    assert.strictEqual(r.status, 201);
    return r.json();
  };
  const p1 = await up('beach.png', folder.body.id);
  const p2 = await up('dog.png', null);
  const p3 = await up('sunset.png', folder.body.id);
  assert.strictEqual(p1.folderId, folder.body.id);
  assert.strictEqual(p2.folderId, null);
  // Move dog into Vacation; rename folder.
  const moved = await put('/api/photos/' + p2.id, { folderId: folder.body.id });
  assert.strictEqual(moved.body.folderId, folder.body.id);
  assert.strictEqual((await put('/api/photos/' + p2.id, { folderId: 'deadbeefdeadbeef' })).status, 400);
  assert.strictEqual((await put('/api/photo-folders/' + folder.body.id, { name: 'Trips' })).body.name, 'Trips');
  // Reorder: sunset first; persists across restart (slideshow order).
  const order = [p3.id, p1.id, p2.id];
  assert.strictEqual((await post('/api/photos/reorder', { ids: order })).status, 200);
  assert.strictEqual((await post('/api/photos/reorder', { ids: ['deadbeefdeadbeef'] })).status, 400);
  await stopServer(); await startServer();
  let { body } = await api('/api/state');
  assert.deepStrictEqual([...body.photos].sort((x, y) => x.order - y.order).map(p => p.id), order);
  assert.strictEqual(body.photoFolders[0].name, 'Trips');
  // Deleting the folder unfiles its photos, deletes nothing.
  assert.strictEqual((await api('/api/photo-folders/' + folder.body.id, { method: 'DELETE' })).status, 200);
  ({ body } = await api('/api/state'));
  assert.strictEqual(body.photos.length, 3);
  assert.ok(body.photos.every(p => p.folderId === null));
  for (const p of body.photos) await api('/api/photos/' + p.id, { method: 'DELETE' });
});
test('google calendar: owner sync via secret iCal, resync keeps members, manual events untouched', async () => {
  const stub = path.join(os.tmpdir(), 'fb-google-stub-' + Date.now() + '.ics');
  const ics = (summary2) => [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:evt-1@google.com', 'SUMMARY:Dentist', 'DTSTART:20270110T150000', 'DTEND:20270110T160000', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:evt-2@google.com', 'SUMMARY:' + summary2, 'DTSTART;VALUE=DATE:20270112', 'END:VEVENT',
    'END:VCALENDAR', ''
  ].join('\r\n');
  fs.writeFileSync(stub, ics('School play'));
  await stopServer(); await startServer({ FB_TEST_GOOGLE_ICS_FILE: stub });
  // Manual event that must survive every sync.
  const manual = await post('/api/events', { title: 'Manual keep me', date: '2027-01-11', allDay: true, memberIds: [] });
  assert.strictEqual(manual.status, 201);
  // Bad hosts / non-https rejected before any fetch.
  for (const bad of ['https://evil.example.com/cal.ics', 'http://calendar.google.com/calendar/ical/x/basic.ics', 'not a url']) {
    assert.strictEqual((await post('/api/google/connect', { url: bad })).status, 400, bad);
  }
  const secret = 'https://calendar.google.com/calendar/ical/family%40group.calendar.google.com/private-SECRETTOKEN/basic.ics';
  const conn = await post('/api/google/connect', { url: secret });
  assert.strictEqual(conn.status, 200);
  assert.strictEqual(conn.body.imported, 2);
  assert.ok(!JSON.stringify(conn.body).includes('SECRETTOKEN'));
  let { body } = await api('/api/state');
  const g1 = body.events.find(e => e.externalId === 'evt-1@google.com');
  assert.strictEqual(g1.source, 'google');
  assert.strictEqual(g1.title, 'Dentist');
  // Secret URL must not appear in board state or JSON export.
  assert.ok(!JSON.stringify(body).includes('SECRETTOKEN'));
  const exp = await (await fetch(base + '/api/export.json', { headers: { Cookie: adminCookie } })).text();
  assert.ok(!exp.includes('SECRETTOKEN'));
  // Assign a member to the Google event, then resync with changed feed:
  // evt-2 renamed, evt-1 unchanged. No duplicates, assignment kept.
  const member = body.members[0];
  assert.ok(member, 'a member exists to assign');
  await put('/api/events/' + g1.id, { title: g1.title, date: g1.date, start: g1.start, end: g1.end, allDay: false, memberIds: [member.id], location: '', notes: '', recurrence: { freq: 'none', until: null } });
  fs.writeFileSync(stub, ics('School play (moved)'));
  const sync = await post('/api/google/sync', {});
  assert.strictEqual(sync.status, 200);
  assert.strictEqual(sync.body.imported, 2);
  ({ body } = await api('/api/state'));
  assert.strictEqual(body.events.filter(e => e.source === 'google').length, 2);
  assert.strictEqual(body.events.find(e => e.externalId === 'evt-2@google.com').title, 'School play (moved)');
  assert.deepStrictEqual(body.events.find(e => e.externalId === 'evt-1@google.com').memberIds, [member.id]);
  assert.ok(body.events.some(e => e.title === 'Manual keep me'));
  // Status shows connected without the secret.
  const st = await api('/api/google/status');
  assert.strictEqual(st.body.connected, true);
  assert.strictEqual(st.body.count, 2);
  assert.ok(!JSON.stringify(st.body).includes('SECRETTOKEN'));
  // Disconnect + remove Google events; manual event stays.
  const disc = await post('/api/google/disconnect', { removeEvents: true });
  assert.strictEqual(disc.body.removed, 2);
  ({ body } = await api('/api/state'));
  assert.ok(!body.events.some(e => e.source === 'google'));
  assert.ok(body.events.some(e => e.title === 'Manual keep me'));
  await api('/api/events/' + manual.body.id, { method: 'DELETE' });
  fs.rmSync(stub, { force: true });
  await stopServer(); await startServer();
});
test('per-user theme isolation + passcode login lifecycle', async () => {
  // Member joins via invite and is approved.
  const people0 = await api('/api/users');
  const invite = people0.body.inviteCode;
  assert.strictEqual((await post('/api/register', { username: 'member1', password: 'member-pass-1', mode: 'join', inviteCode: invite }, null)).status, 201);
  assert.strictEqual((await post('/api/register', { username: 'pendingpete', password: 'pending-pass-1', mode: 'join', inviteCode: invite }, null)).status, 201);
  const people = await api('/api/users');
  const member = people.body.users.find(u => u.username === 'member1');
  const pending = people.body.users.find(u => u.username === 'pendingpete');
  await post('/api/users/' + member.id + '/approve', {});
  const memberLogin = await post('/api/login', { username: 'member1', password: 'member-pass-1' }, null);
  const memberCookie = cookieOf(memberLogin);
  // Non-owner cannot use Google endpoints or change the board default theme.
  assert.strictEqual((await api('/api/google/status', {}, memberCookie)).status, 403);
  assert.strictEqual((await post('/api/google/connect', { url: 'https://calendar.google.com/x.ics' }, memberCookie)).status, 403);
  await put('/api/settings', { theme: 'sunnysky' }); // owner sets board default
  await put('/api/settings', { theme: 'dark' }, memberCookie); // ignored for non-owner
  assert.strictEqual((await api('/api/state', {}, memberCookie)).body.settings.theme, 'sunnysky');
  // Each user picks their own scheme; board default unchanged.
  assert.strictEqual((await put('/api/me/theme', { theme: 'dark' })).body.theme, 'dark');
  assert.strictEqual((await put('/api/me/theme', { theme: 'light' }, memberCookie)).body.theme, 'light');
  assert.strictEqual((await put('/api/me/theme', { theme: 'rainbow' })).status, 400);
  assert.strictEqual((await api('/api/me')).body.user.theme, 'dark');
  assert.strictEqual((await api('/api/me', {}, memberCookie)).body.user.theme, 'light');
  assert.strictEqual((await api('/api/state')).body.settings.theme, 'sunnysky');
  await put('/api/me/theme', { theme: null }); // back to board default
  assert.strictEqual((await api('/api/me')).body.user.theme, null);
  // Passcode: password confirm + format, then login with it.
  assert.strictEqual((await post('/api/me/passcode', { passcode: '2468', password: 'wrong-pass' })).status, 401);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '12ab', password: 'admin-pass-1' })).status, 400);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '2468', password: 'admin-pass-1' })).status, 200);
  const pcLogin = await post('/api/login/passcode', { username: 'admin', passcode: '2468' }, null);
  assert.strictEqual(pcLogin.status, 200);
  assert.ok(cookieOf(pcLogin).startsWith('fb_session='));
  // Generic errors: wrong passcode, pending user, unknown user.
  for (const attempt of [
    { username: 'admin', passcode: '9999' },
    { username: 'pendingpete', passcode: '2468' },
    { username: 'nosuchuser', passcode: '2468' }
  ]) {
    const r = await post('/api/login/passcode', attempt, null);
    assert.strictEqual(r.status, 401);
    assert.match(r.body.error, /Username or passcode is not right/);
  }
  // Member sets a passcode; owner removes it; member passcode login then fails.
  assert.strictEqual((await post('/api/me/passcode', { passcode: '1357', password: 'member-pass-1' }, memberCookie)).status, 200);
  assert.strictEqual((await post('/api/login/passcode', { username: 'member1', passcode: '1357' }, null)).status, 200);
  assert.strictEqual((await post('/api/users/' + member.id + '/passcode/remove', {})).status, 200);
  assert.strictEqual((await post('/api/login/passcode', { username: 'member1', passcode: '1357' }, null)).status, 401);
  // Owner removes own passcode, sets it again, then throttle: repeated
  // failures pause passcode login even for the right code.
  assert.strictEqual((await api('/api/me/passcode', { method: 'DELETE', body: JSON.stringify({ password: 'admin-pass-1' }) })).status, 200);
  assert.strictEqual((await post('/api/login/passcode', { username: 'admin', passcode: '2468' }, null)).status, 401);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '2468', password: 'admin-pass-1' })).status, 200);
  for (let i = 0; i < 3; i++) await post('/api/login/passcode', { username: 'admin', passcode: '0000' }, null);
  assert.strictEqual((await post('/api/login/passcode', { username: 'admin', passcode: '2468' }, null)).status, 429);
  // Cleanup so later tests see the original user count.
  await api('/api/me/passcode', { method: 'DELETE', body: JSON.stringify({ password: 'admin-pass-1' }) });
  await api('/api/users/' + pending.id, { method: 'DELETE' });
  await api('/api/users/' + member.id, { method: 'DELETE' });
});
test('multi-account: join needs invite + owner approval; boards are isolated; 10-user cap', async () => {
  // Logged out: board API is closed, but the login page itself loads.
  assert.strictEqual((await api('/api/state', {}, null)).status, 401);
  const home = await fetch(base + '/');
  assert.strictEqual(home.status, 200);
  assert.match(await home.text(), /FamilyBoard/);
  const meOut = await api('/api/me', {}, null);
  assert.strictEqual(meOut.body.user, null);
  assert.strictEqual(meOut.body.firstBoard, false);
  // Owner sees invite code and limit.
  const people0 = await api('/api/users');
  assert.strictEqual(people0.body.limit, 10);
  assert.ok(/^[0-9A-F]{8}$/.test(people0.body.inviteCode));
  const invite = people0.body.inviteCode;
  // Wrong invite code rejected; right code -> pending, cannot log in yet.
  assert.strictEqual((await post('/api/register', { username: 'friend', password: 'friend-pass-1', mode: 'join', inviteCode: 'DEADBEEF' }, null)).status, 404);
  const reg = await post('/api/register', { username: 'friend', password: 'friend-pass-1', mode: 'join', inviteCode: invite.toLowerCase() }, null);
  assert.strictEqual(reg.status, 201);
  assert.strictEqual(reg.body.pending, true);
  const early = await post('/api/login', { username: 'friend', password: 'friend-pass-1' }, null);
  assert.strictEqual(early.status, 403);
  assert.match(early.body.error, /waiting for the board owner/);
  // Duplicate username (any board) and short password rejected.
  assert.strictEqual((await post('/api/register', { username: 'FRIEND', password: 'friend-pass-1', mode: 'create', accountName: 'Copycats' }, null)).status, 409);
  assert.strictEqual((await post('/api/register', { username: 'shorty', password: 'short', mode: 'create', accountName: 'Short' }, null)).status, 400);
  // Owner approves; friend logs in to the SAME board; friend is not owner.
  const people = await api('/api/users');
  const friend = people.body.users.find(u => u.username === 'friend');
  assert.strictEqual(friend.status, 'pending');
  assert.ok(!JSON.stringify(people.body).includes('passHash'));
  assert.strictEqual((await api('/api/me')).body.pendingCount, 1);
  assert.strictEqual((await post('/api/login', { username: 'admin', password: 'nope-nope' }, null)).status, 401);
  assert.strictEqual((await post('/api/users/' + friend.id + '/approve', {})).status, 200);
  const login = await post('/api/login', { username: 'friend', password: 'friend-pass-1' }, null);
  assert.strictEqual(login.status, 200);
  const friendCookie = cookieOf(login);
  assert.strictEqual((await api('/api/state', {}, friendCookie)).body.settings.familyName, 'The Test Family');
  assert.strictEqual((await api('/api/users', {}, friendCookie)).status, 403);
  // A second account gets its OWN board: its events/members are separate,
  // and its owner cannot see or remove the first board's people.
  const reg2 = await post('/api/register', { username: 'neighbor', password: 'neighbor-pass-1', mode: 'create', accountName: 'The Neighbors' }, null);
  assert.strictEqual(reg2.status, 201);
  const neighborCookie = cookieOf(reg2);
  const nState = await api('/api/state', {}, neighborCookie);
  assert.strictEqual(nState.body.settings.familyName, 'The Neighbors');
  const ev = await post('/api/events', { title: 'Neighbor only event', date: '2027-01-05', allDay: true, memberIds: [] }, neighborCookie);
  assert.strictEqual(ev.status, 201);
  const aState = await api('/api/state');
  assert.ok(!aState.body.events.some(e => e.title === 'Neighbor only event'));
  assert.strictEqual((await api('/api/users/' + friend.id, { method: 'DELETE' }, neighborCookie)).status, 404);
  const nPeople = await api('/api/users', {}, neighborCookie);
  assert.deepStrictEqual(nPeople.body.users.map(u => u.username), ['neighbor']);
  // Invite regeneration: old code stops working, new code works.
  const regen = await post('/api/account/invite/regenerate', {});
  assert.strictEqual(regen.status, 200);
  assert.notStrictEqual(regen.body.inviteCode, invite);
  assert.strictEqual((await post('/api/register', { username: 'latecomer', password: 'late-pass-123', mode: 'join', inviteCode: invite }, null)).status, 404);
  // Fill the board to 10 users total (owner + friend + 8 pending), then full.
  for (let i = 1; i <= 8; i++) {
    const r = await post('/api/register', { username: 'joiner' + i, password: 'joiner-pass-1', mode: 'join', inviteCode: regen.body.inviteCode }, null);
    assert.strictEqual(r.status, 201, 'joiner' + i);
  }
  const full = await post('/api/register', { username: 'onemore', password: 'onemore-pass-1', mode: 'join', inviteCode: regen.body.inviteCode }, null);
  assert.strictEqual(full.status, 409);
  assert.match(full.body.error, /full \(10 users\)/);
  // Forged cookie rejected; owner cannot remove self; removing friend revokes login.
  assert.strictEqual((await api('/api/state', {}, 'fb_session=abc.9999999999999.deadbeef')).status, 401);
  const me = await api('/api/me');
  assert.strictEqual((await api('/api/users/' + me.body.user.id, { method: 'DELETE' })).status, 400);
  assert.strictEqual((await api('/api/users/' + friend.id, { method: 'DELETE' })).status, 200);
  assert.strictEqual((await api('/api/state', {}, friendCookie)).status, 401);
});
test('v1.2.0 single-board data migrates into the first account untouched', async () => {
  await stopServer();
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-legacy-'));
  const crypto = require('node:crypto');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = salt + ':' + crypto.scryptSync('legacy-pass-1', salt, 64).toString('hex');
  fs.writeFileSync(path.join(legacyDir, 'users.json'), JSON.stringify([
    { id: 'aaaa1111bbbb2222', username: 'derrick', passHash: hash, role: 'admin', status: 'approved', createdAt: '2026-12-31T00:00:00Z' }
  ]));
  fs.writeFileSync(path.join(legacyDir, 'familyboard.json'), JSON.stringify({
    version: '1.2.0', demo: false,
    settings: { familyName: 'The Johnsons', weekStart: 'sunday', theme: 'sunnysky', idleMinutes: 5, weatherPlace: '', weatherLat: null, weatherLon: null },
    members: [{ id: 'm1', name: 'Derrick', color: '#123456' }], events: [], chores: [], choreDone: {}, lists: [], meals: {},
    photos: [{ id: 'p1', filename: 'legacyphoto.jpg', name: 'Legacy' }]
  }));
  fs.mkdirSync(path.join(legacyDir, 'uploads'));
  fs.writeFileSync(path.join(legacyDir, 'uploads', 'legacyphoto.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0x00]));
  const oldDir = dataDir; dataDir = legacyDir;
  await startServer();
  const login = await post('/api/login', { username: 'derrick', password: 'legacy-pass-1' }, null);
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.body.user.role, 'owner');
  const cookie = cookieOf(login);
  const st = await api('/api/state', {}, cookie);
  assert.strictEqual(st.body.settings.familyName, 'The Johnsons');
  assert.strictEqual(st.body.members[0].name, 'Derrick');
  const photo = await fetch(base + '/uploads/legacyphoto.jpg', { headers: { Cookie: cookie } });
  assert.strictEqual(photo.status, 200);
  const people = await api('/api/users', {}, cookie);
  assert.ok(/^[0-9A-F]{8}$/.test(people.body.inviteCode));
  assert.strictEqual(people.body.account.name, 'The Johnsons');
  fs.rmSync(oldDir, { recursive: true, force: true });
});

test('email passcode login: confirm email, emailed code logs in, codes are single-use and hashed', async () => {
  await stopServer();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-email-'));
  const mailFile = path.join(dataDir, 'mail.log');
  const mails = () => fs.existsSync(mailFile)
    ? fs.readFileSync(mailFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const lastCodeFor = to => {
    const m = mails().filter(x => x.to === to).pop();
    assert.ok(m, 'mail sent to ' + to);
    const code = (m.text.match(/\b(\d{6})\b/) || [])[1];
    assert.ok(code, 'code in mail');
    return code;
  };
  // Mail not configured: clear message, email saves as unconfirmed.
  await startServer();
  const noMail = await post('/api/login/email/request', { email: 'derrick@example.com' }, null);
  assert.strictEqual(noMail.status, 503);
  assert.match(noMail.body.error, /not set up/);
  const reg = await post('/api/register', { username: 'mailowner', password: 'mail-pass-123', mode: 'create', accountName: 'Mail Family' }, null);
  assert.strictEqual(reg.status, 201);
  const owner = cookieOf(reg);
  assert.strictEqual((await api('/api/me', {}, owner)).body.mailConfigured, false);
  const saved = await post('/api/me/email', { email: 'Derrick@Example.com', password: 'mail-pass-123' }, owner);
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(saved.body.pendingEmail, 'derrick@example.com'); // lowercased
  assert.strictEqual(saved.body.mailConfigured, false);
  assert.strictEqual((await post('/api/me/email', { email: 'x@example.com', password: 'wrong-pass' }, owner)).status, 401);
  assert.strictEqual((await post('/api/me/email', { email: 'not-an-email', password: 'mail-pass-123' }, owner)).status, 400);
  // Restart with mail stub: resend confirmation, wrong code fails, right confirms.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile });
  assert.strictEqual((await api('/api/me', {}, owner)).body.mailConfigured, true);
  assert.strictEqual((await post('/api/me/email/resend', {}, owner)).status, 200);
  const confirmCode = lastCodeFor('derrick@example.com');
  const usersRaw = fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8');
  assert.ok(!usersRaw.includes('"' + confirmCode + '"'), 'code not stored plaintext');
  assert.strictEqual((await post('/api/me/email/confirm', { code: '000000' === confirmCode ? '111111' : '000000' }, owner)).status, 401);
  const confirmed = await post('/api/me/email/confirm', { code: confirmCode }, owner);
  assert.strictEqual(confirmed.status, 200);
  assert.strictEqual(confirmed.body.email, 'derrick@example.com');
  // Duplicate email (any case) rejected for another user.
  const reg2 = await post('/api/register', { username: 'otheruser', password: 'other-pass-123', mode: 'create', accountName: 'Other Family' }, null);
  const other = cookieOf(reg2);
  assert.strictEqual((await post('/api/me/email', { email: 'DERRICK@example.COM', password: 'other-pass-123' }, other)).status, 409);
  // Unknown email: same generic response, no mail sent.
  const beforeUnknown = mails().length;
  const unknown = await post('/api/login/email/request', { email: 'nobody@example.com' }, null);
  assert.strictEqual(unknown.status, 200);
  assert.match(unknown.body.message, /If that email is registered/);
  assert.strictEqual(mails().length, beforeUnknown);
  // Known email, mixed case: code arrives, logs in, reuse fails.
  const req1 = await post('/api/login/email/request', { email: 'Derrick@EXAMPLE.com' }, null);
  assert.strictEqual(req1.status, 200);
  assert.strictEqual(req1.body.message, unknown.body.message);
  const loginCode = lastCodeFor('derrick@example.com');
  const login = await post('/api/login/email/verify', { email: 'derrick@example.com', code: loginCode }, null);
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.body.user.username, 'mailowner');
  assert.strictEqual((await api('/api/state', {}, cookieOf(login))).status, 200);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick@example.com', code: loginCode }, null)).status, 401); // single-use
  // Newer code invalidates older.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile }); // reset request throttle
  await post('/api/login/email/request', { email: 'derrick@example.com' }, null);
  const oldCode = lastCodeFor('derrick@example.com');
  await post('/api/login/email/request', { email: 'derrick@example.com' }, null);
  const newCode = lastCodeFor('derrick@example.com');
  if (oldCode !== newCode)
    assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick@example.com', code: oldCode }, null)).status, 401);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick@example.com', code: newCode }, null)).status, 200);
  // Five wrong attempts kill the code, even for the right code after.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile });
  await post('/api/login/email/request', { email: 'derrick@example.com' }, null);
  const capped = lastCodeFor('derrick@example.com');
  const wrong = capped === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++)
    assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick@example.com', code: wrong }, null)).status, 401);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick@example.com', code: capped }, null)).status, 401);
  // Request throttle: 3 requests ok, 4th paused.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile });
  for (let i = 0; i < 3; i++)
    assert.strictEqual((await post('/api/login/email/request', { email: 'derrick@example.com' }, null)).status, 200);
  assert.strictEqual((await post('/api/login/email/request', { email: 'derrick@example.com' }, null)).status, 429);
  // Expired code fails (short TTL via test env; real epoch-ms comparison).
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile, FB_EMAIL_CODE_TTL_MS: '50' });
  await post('/api/login/email/request', { email: 'derrick@example.com' }, null);
  const expired = lastCodeFor('derrick@example.com');
  await new Promise(r => setTimeout(r, 90));
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick@example.com', code: expired }, null)).status, 401);
  // Pending (unapproved) user with a confirmed email gets no usable code.
  await stopServer();
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  stored.users.find(u => u.username === 'mailowner').status = 'pending';
  fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify(stored));
  await startServer({ FB_TEST_MAIL_FILE: mailFile });
  const beforePending = mails().length;
  const pend = await post('/api/login/email/request', { email: 'derrick@example.com' }, null);
  assert.strictEqual(pend.status, 200);
  assert.match(pend.body.message, /If that email is registered/);
  assert.strictEqual(mails().length, beforePending);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick@example.com', code: expired }, null)).status, 401);
});
