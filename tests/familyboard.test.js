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

test('v1.5.1 member filter: assigned event shows under member + Everyone; unassigned under Everyone only', () => {
  const mine = { title: 'Dentist', memberIds: ['derrick'] };
  const shared = { title: 'Dinner', memberIds: ['derrick', 'suma'] };
  const unassigned = { title: 'Imported', memberIds: [] };
  const legacy = { title: 'Old backup row' }; // no memberIds field at all
  assert.ok(L.eventVisibleTo(mine, 'derrick'));
  assert.ok(!L.eventVisibleTo(mine, 'suma'));
  assert.ok(L.eventVisibleTo(mine, null));            // Everyone
  assert.ok(L.eventVisibleTo(shared, 'derrick') && L.eventVisibleTo(shared, 'suma'));
  assert.ok(!L.eventVisibleTo(unassigned, 'derrick')); // the reported bug shape
  assert.ok(L.eventVisibleTo(unassigned, null));       // …but never vanishes
  assert.ok(L.eventVisibleTo(legacy, null) && !L.eventVisibleTo(legacy, 'derrick'));
});
test('v1.5.1 new event defaults to filtered member, else logged-in name match, else first member', () => {
  const members = [{ id: 'm1', name: 'Suma' }, { id: 'm2', name: 'Derrick' }];
  assert.deepStrictEqual(L.defaultEventMemberIds(members, 'm1', { firstName: 'Derrick' }), ['m1']);
  assert.deepStrictEqual(L.defaultEventMemberIds(members, null, { firstName: 'Derrick', name: 'Derrick Johnson' }), ['m2']);
  assert.deepStrictEqual(L.defaultEventMemberIds(members, null, { username: 'derrick' }), ['m2']);
  assert.deepStrictEqual(L.defaultEventMemberIds(members, null, { firstName: 'Nobody' }), ['m1']);
  assert.deepStrictEqual(L.defaultEventMemberIds(members, 'gone', null), ['m1']);
  assert.deepStrictEqual(L.defaultEventMemberIds([], null, { firstName: 'Derrick' }), []);
});
test('v1.5.1 chores on calendar: occurrence, filter, anyone, done state', () => {
  const chores = [
    { id: 'c1', title: 'Feed dog', memberId: 'derrick', repeat: 'daily', date: '2027-01-01', points: 1 },
    { id: 'c2', title: 'Trash', memberId: 'suma', repeat: 'weekly', date: '2027-01-02', points: 2 },
    { id: 'c3', title: 'Water plants', memberId: null, repeat: 'once', date: '2027-01-02', points: 1 },
  ];
  const done = { 'c1|2027-01-02': true };
  const all = L.choresOnDate(chores, '2027-01-02', null, done);
  assert.deepStrictEqual(all.map(c => c.id), ['c1', 'c2', 'c3']);
  assert.strictEqual(all[0].done, true);
  assert.strictEqual(all[1].done, false);
  // Derrick's filter: his chore + the Anyone chore, not Suma's.
  assert.deepStrictEqual(L.choresOnDate(chores, '2027-01-02', 'derrick', done).map(c => c.id), ['c1', 'c3']);
  assert.deepStrictEqual(L.choresOnDate(chores, '2027-01-02', 'suma', done).map(c => c.id), ['c2', 'c3']);
  // Weekly chore not due the next day; daily still due; once chore gone.
  assert.deepStrictEqual(L.choresOnDate(chores, '2027-01-03', null, done).map(c => c.id), ['c1']);
  assert.deepStrictEqual(L.choresOnDate(chores, '2027-01-09', 'suma', done).map(c => c.id), ['c2']);
  assert.deepStrictEqual(L.choresOnDate([], '2027-01-02', null, {}), []);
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
let proc, base, dataDir, mailStubFile = '';
const readMails = file => fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const lastMailCode = (to, file) => {
  const m = readMails(file || mailStubFile).filter(x => x.to === to).pop();
  assert.ok(m, 'mail sent to ' + to);
  const code = (m.text.match(/\b(\d{6})\b/) || [])[1];
  assert.ok(code, 'code in mail to ' + to);
  return code;
};
async function startServer(env) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = 'http://127.0.0.1:' + port;
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: dataDir, RESEND_API_KEY: '', EMAIL_FROM: '', FB_TEST_MAIL_FILE: mailStubFile, FB_EMAIL_CODE_TTL_MS: '' }, env || {}),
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
  mailStubFile = path.join(dataDir, 'mail.log');
  await startServer();
  // Bootstrap: first registration (name + email, no password) is auto-approved
  // as site admin; with mail configured, first login uses the emailed code.
  const reg = await post('/api/register', { firstName: 'Admin', lastName: 'Tester', email: 'admin@example.com', mode: 'create', accountName: 'The Test Family' }, null);
  assert.strictEqual(reg.status, 201);
  assert.strictEqual(reg.body.owner, true);
  assert.strictEqual(reg.body.emailed, true);
  assert.strictEqual(cookieOf(reg), ''); // no session until the emailed code is used
  const login = await post('/api/login/email/verify', { email: 'admin@example.com', code: lastMailCode('admin@example.com') }, null);
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.body.user.name, 'Admin Tester');
  assert.strictEqual(login.body.user.isSiteAdmin, true);
  assert.strictEqual(login.body.user.needsPasscodeSetup, true);
  adminCookie = cookieOf(login);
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
  // v1.5.0: name + email registration, no password tab, legacy link only.
  assert.match(html, /First name/);
  assert.match(html, /Last name/);
  assert.match(html, /register with your name and email/i);
  assert.ok(!html.includes('id="login-mode-password"'), 'no password login tab');
  assert.ok(!html.includes('id="reg-password"'), 'no password registration field');
  assert.match(html, /Existing user\? Sign in with your old password/);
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
  // Member joins via invite (name + email) and is approved; welcome code emailed.
  const people0 = await api('/api/users');
  const invite = people0.body.inviteCode;
  assert.strictEqual((await post('/api/register', { firstName: 'Mia', lastName: 'Member', email: 'mia@example.com', mode: 'join', inviteCode: invite }, null)).status, 201);
  assert.strictEqual((await post('/api/register', { firstName: 'Pete', lastName: 'Pending', email: 'pete@example.com', mode: 'join', inviteCode: invite }, null)).status, 201);
  const people = await api('/api/users');
  const member = people.body.users.find(u => u.email === 'mia@example.com');
  const pending = people.body.users.find(u => u.email === 'pete@example.com');
  assert.strictEqual(member.name, 'Mia Member');
  const approve = await post('/api/users/' + member.id + '/approve', {});
  assert.strictEqual(approve.status, 200);
  assert.strictEqual(approve.body.emailed, true);
  const memberLogin = await post('/api/login/email/verify', { email: 'mia@example.com', code: lastMailCode('mia@example.com') }, null);
  assert.strictEqual(memberLogin.status, 200);
  assert.strictEqual(memberLogin.body.user.needsPasscodeSetup, true);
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
  // Name is editable in My login.
  const renamed = await put('/api/me/name', { firstName: 'Adam', lastName: 'Admin' });
  assert.strictEqual(renamed.body.user.name, 'Adam Admin');
  await put('/api/me/name', { firstName: 'Admin', lastName: 'Tester' });
  // Passcode: first setup needs only the signed-in session; format checked;
  // changing it needs the current passcode. Login is email + passcode.
  assert.strictEqual((await post('/api/me/passcode', { passcode: '12ab' })).status, 400);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '2468' })).status, 200);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '9999', currentPasscode: '0000' })).status, 401);
  const pcLogin = await post('/api/login/passcode', { email: 'admin@example.com', passcode: '2468' }, null);
  assert.strictEqual(pcLogin.status, 200);
  assert.ok(cookieOf(pcLogin).startsWith('fb_session='));
  // Generic errors: wrong passcode, pending user, unknown email.
  for (const attempt of [
    { email: 'admin@example.com', passcode: '9999' },
    { email: 'pete@example.com', passcode: '2468' },
    { email: 'nosuch@example.com', passcode: '2468' }
  ]) {
    const r = await post('/api/login/passcode', attempt, null);
    assert.strictEqual(r.status, 401);
    assert.match(r.body.error, /Email or passcode is not right/);
  }
  // Member creates a passcode; owner removes it; member passcode login then fails.
  assert.strictEqual((await post('/api/me/passcode', { passcode: '1357' }, memberCookie)).status, 200);
  assert.strictEqual((await post('/api/login/passcode', { email: 'mia@example.com', passcode: '1357' }, null)).status, 200);
  assert.strictEqual((await post('/api/users/' + member.id + '/passcode/remove', {})).status, 200);
  assert.strictEqual((await post('/api/login/passcode', { email: 'mia@example.com', passcode: '1357' }, null)).status, 401);
  // Owner removes own passcode (confirm with current), sets it again, then
  // throttle: repeated failures pause passcode login even for the right code.
  assert.strictEqual((await api('/api/me/passcode', { method: 'DELETE', body: JSON.stringify({ currentPasscode: '2468' }) })).status, 200);
  assert.strictEqual((await post('/api/login/passcode', { email: 'admin@example.com', passcode: '2468' }, null)).status, 401);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '2468' })).status, 200);
  for (let i = 0; i < 3; i++) await post('/api/login/passcode', { email: 'admin@example.com', passcode: '0000' }, null);
  assert.strictEqual((await post('/api/login/passcode', { email: 'admin@example.com', passcode: '2468' }, null)).status, 429);
  // Cleanup so later tests see the original user count.
  await api('/api/me/passcode', { method: 'DELETE', body: JSON.stringify({ currentPasscode: '2468' }) });
  await api('/api/users/' + pending.id, { method: 'DELETE' });
  await api('/api/users/' + member.id, { method: 'DELETE' });
});
test('multi-account: join needs invite + owner approval; new boards need site-admin approval; isolation; 10-user cap', async () => {
  await stopServer(); await startServer(); // reset login throttles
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
  assert.strictEqual((await post('/api/register', { firstName: 'Fran', lastName: 'Friend', email: 'friend@example.com', mode: 'join', inviteCode: 'DEADBEEF' }, null)).status, 404);
  const reg = await post('/api/register', { firstName: 'Fran', lastName: 'Friend', email: 'Friend@Example.com', mode: 'join', inviteCode: invite.toLowerCase() }, null);
  assert.strictEqual(reg.status, 201);
  assert.strictEqual(reg.body.pending, true);
  const mailBefore = readMails(mailStubFile).length;
  const early = await post('/api/login/email/request', { email: 'friend@example.com' }, null);
  assert.strictEqual(early.status, 200); // generic, but no code for pending users
  assert.strictEqual(readMails(mailStubFile).length, mailBefore);
  assert.strictEqual((await post('/api/login/passcode', { email: 'friend@example.com', passcode: '1234' }, null)).status, 401);
  // Duplicate email registers generically (nothing created, nothing leaked);
  // bad email / missing name rejected.
  const dup = await post('/api/register', { firstName: 'Fran', lastName: 'Copy', email: 'FRIEND@example.com', mode: 'create', accountName: 'Copycats' }, null);
  assert.strictEqual(dup.status, 201);
  assert.strictEqual(dup.body.pending, true);
  assert.strictEqual((await api('/api/board-requests')).body.requests.length, 0);
  assert.strictEqual((await post('/api/register', { firstName: 'Shorty', lastName: '', email: 'shorty@example.com', mode: 'create', accountName: 'Short' }, null)).status, 400);
  assert.strictEqual((await post('/api/register', { firstName: 'Shorty', lastName: 'S', email: 'not-an-email', mode: 'create', accountName: 'Short' }, null)).status, 400);
  // Owner approves; welcome code emailed; friend logs in to the SAME board.
  const people = await api('/api/users');
  const friend = people.body.users.find(u => u.email === 'friend@example.com');
  assert.strictEqual(friend.name, 'Fran Friend');
  assert.strictEqual(friend.status, 'pending');
  assert.ok(!JSON.stringify(people.body).includes('passHash'));
  assert.strictEqual((await api('/api/me')).body.pendingCount, 1);
  const approve = await post('/api/users/' + friend.id + '/approve', {});
  assert.strictEqual(approve.status, 200);
  assert.strictEqual(approve.body.emailed, true);
  const login = await post('/api/login/email/verify', { email: 'friend@example.com', code: lastMailCode('friend@example.com') }, null);
  assert.strictEqual(login.status, 200);
  const friendCookie = cookieOf(login);
  assert.strictEqual((await api('/api/state', {}, friendCookie)).body.settings.familyName, 'The Test Family');
  assert.strictEqual((await api('/api/users', {}, friendCookie)).status, 403);
  assert.strictEqual((await api('/api/board-requests', {}, friendCookie)).status, 403); // site admin only
  // A second board request waits for the site admin: no board, no login yet.
  const reg2 = await post('/api/register', { firstName: 'Ned', lastName: 'Neighbor', email: 'neighbor@example.com', mode: 'create', accountName: 'The Neighbors' }, null);
  assert.strictEqual(reg2.status, 201);
  assert.strictEqual(reg2.body.pending, true);
  assert.strictEqual(cookieOf(reg2), '');
  const mailBefore2 = readMails(mailStubFile).length;
  await post('/api/login/email/request', { email: 'neighbor@example.com' }, null);
  assert.strictEqual(readMails(mailStubFile).length, mailBefore2); // pending-board: no code
  const requests = await api('/api/board-requests');
  assert.strictEqual(requests.body.requests.length, 1);
  assert.strictEqual(requests.body.requests[0].name, 'Ned Neighbor');
  assert.strictEqual(requests.body.requests[0].boardName, 'The Neighbors');
  assert.strictEqual((await api('/api/me')).body.boardRequestCount, 1);
  // Site admin approves: board created, welcome code emailed, own isolated board.
  const approveBoard = await post('/api/board-requests/' + requests.body.requests[0].id + '/approve', {});
  assert.strictEqual(approveBoard.status, 200);
  assert.strictEqual(approveBoard.body.emailed, true);
  const nLogin = await post('/api/login/email/verify', { email: 'neighbor@example.com', code: lastMailCode('neighbor@example.com') }, null);
  assert.strictEqual(nLogin.status, 200);
  assert.strictEqual(nLogin.body.user.needsPasscodeSetup, true);
  const neighborCookie = cookieOf(nLogin);
  const nState = await api('/api/state', {}, neighborCookie);
  assert.strictEqual(nState.body.settings.familyName, 'The Neighbors');
  assert.strictEqual(nState.body.demo, true);
  const ev = await post('/api/events', { title: 'Neighbor only event', date: '2027-01-05', allDay: true, memberIds: [] }, neighborCookie);
  assert.strictEqual(ev.status, 201);
  const aState = await api('/api/state');
  assert.ok(!aState.body.events.some(e => e.title === 'Neighbor only event'));
  assert.strictEqual((await api('/api/users/' + friend.id, { method: 'DELETE' }, neighborCookie)).status, 404);
  const nPeople = await api('/api/users', {}, neighborCookie);
  assert.deepStrictEqual(nPeople.body.users.map(u => u.email), ['neighbor@example.com']);
  assert.deepStrictEqual(nPeople.body.users.map(u => u.name), ['Ned Neighbor']);
  // Invite regeneration: old code stops working, new code works.
  const regen = await post('/api/account/invite/regenerate', {});
  assert.strictEqual(regen.status, 200);
  assert.notStrictEqual(regen.body.inviteCode, invite);
  assert.strictEqual((await post('/api/register', { firstName: 'Late', lastName: 'Comer', email: 'late@example.com', mode: 'join', inviteCode: invite }, null)).status, 404);
  // Fill the board to 10 users total (owner + friend + 8 pending), then full.
  for (let i = 1; i <= 8; i++) {
    const r = await post('/api/register', { firstName: 'Joiner', lastName: 'Num' + i, email: 'joiner' + i + '@example.com', mode: 'join', inviteCode: regen.body.inviteCode }, null);
    assert.strictEqual(r.status, 201, 'joiner' + i);
  }
  const full = await post('/api/register', { firstName: 'One', lastName: 'More', email: 'onemore@example.com', mode: 'join', inviteCode: regen.body.inviteCode }, null);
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
  const login = await post('/api/login/legacy', { username: 'derrick', password: 'legacy-pass-1' }, null);
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.body.user.role, 'owner');
  assert.strictEqual(login.body.user.firstName, 'derrick'); // name from username
  assert.strictEqual(login.body.user.isSiteAdmin, true); // oldest account owner
  assert.strictEqual(login.body.user.needsMigration, true); // banner state
  const cookie = cookieOf(login);
  const st = await api('/api/state', {}, cookie);
  assert.strictEqual(st.body.settings.familyName, 'The Johnsons');
  assert.strictEqual(st.body.members[0].name, 'Derrick');
  const photo = await fetch(base + '/uploads/legacyphoto.jpg', { headers: { Cookie: cookie } });
  assert.strictEqual(photo.status, 200);
  const people = await api('/api/users', {}, cookie);
  assert.ok(/^[0-9A-F]{8}$/.test(people.body.inviteCode));
  assert.strictEqual(people.body.account.name, 'The Johnsons');
  // Creating a passcode erases the legacy password: old login stops working,
  // passcode login (by old username, no email yet) works, banner clears.
  assert.strictEqual((await post('/api/me/passcode', { passcode: '4321' }, cookie)).status, 200);
  const storedLegacy = JSON.parse(fs.readFileSync(path.join(legacyDir, 'users.json'), 'utf8'));
  assert.ok(!storedLegacy.users[0].passHash, 'legacy password hash erased');
  assert.strictEqual((await post('/api/login/legacy', { username: 'derrick', password: 'legacy-pass-1' }, null)).status, 401);
  assert.strictEqual((await post('/api/login/passcode', { email: 'derrick', passcode: '4321' }, null)).status, 200);
  assert.strictEqual((await api('/api/me', {}, cookie)).body.user.needsMigration, false);
  fs.rmSync(oldDir, { recursive: true, force: true });
});

test('email passcode login: confirm email, emailed code logs in, codes are single-use and hashed', async () => {
  await stopServer();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-email-'));
  const mailFile = path.join(dataDir, 'mail.log');
  const mails = () => readMails(mailFile);
  const lastCodeFor = to => lastMailCode(to, mailFile);
  // Mail not configured: bootstrap owner is signed in directly (fresh install
  // only) so they can set a passcode and add mail settings; email-code login
  // reports it is not set up.
  mailStubFile = '';
  await startServer();
  const noMail = await post('/api/login/email/request', { email: 'derrick@example.com' }, null);
  assert.strictEqual(noMail.status, 503);
  assert.match(noMail.body.error, /not set up/);
  const reg = await post('/api/register', { firstName: 'Derrick', lastName: 'Example', email: 'derrick@example.com', mode: 'create', accountName: 'Mail Family' }, null);
  assert.strictEqual(reg.status, 201);
  assert.strictEqual(reg.body.owner, true);
  assert.strictEqual(reg.body.emailed, false);
  const owner = cookieOf(reg);
  assert.ok(owner.startsWith('fb_session='), 'bootstrap direct sign-in without mail');
  assert.strictEqual((await api('/api/me', {}, owner)).body.mailConfigured, false);
  assert.strictEqual((await api('/api/me', {}, owner)).body.user.needsPasscodeSetup, true);
  // Changing the confirmed email needs confirmation (passcode first).
  assert.strictEqual((await post('/api/me/email', { email: 'derrick2@example.com' }, owner)).status, 401);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '1234' }, owner)).status, 200);
  const saved = await post('/api/me/email', { email: 'Derrick2@Example.com', currentPasscode: '1234' }, owner);
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(saved.body.pendingEmail, 'derrick2@example.com'); // lowercased
  assert.strictEqual(saved.body.mailConfigured, false);
  assert.strictEqual((await post('/api/me/email', { email: 'not-an-email', currentPasscode: '1234' }, owner)).status, 400);
  // Restart with mail stub: resend confirmation, wrong code fails, right confirms.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile });
  assert.strictEqual((await api('/api/me', {}, owner)).body.mailConfigured, true);
  assert.strictEqual((await post('/api/me/email/resend', {}, owner)).status, 200);
  const confirmCode = lastCodeFor('derrick2@example.com');
  const usersRaw = fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8');
  assert.ok(!usersRaw.includes('"' + confirmCode + '"'), 'code not stored plaintext');
  assert.strictEqual((await post('/api/me/email/confirm', { code: '000000' === confirmCode ? '111111' : '000000' }, owner)).status, 401);
  const confirmed = await post('/api/me/email/confirm', { code: confirmCode }, owner);
  assert.strictEqual(confirmed.status, 200);
  assert.strictEqual(confirmed.body.email, 'derrick2@example.com');
  // Duplicate email (any case) rejected for another user (approved board owner).
  const reg2 = await post('/api/register', { firstName: 'Other', lastName: 'User', email: 'other@example.com', mode: 'create', accountName: 'Other Family' }, null);
  assert.strictEqual(reg2.body.pending, true);
  const reqs = await api('/api/board-requests', {}, owner);
  assert.strictEqual((await post('/api/board-requests/' + reqs.body.requests[0].id + '/approve', {}, owner)).body.emailed, true);
  const otherLogin = await post('/api/login/email/verify', { email: 'other@example.com', code: lastCodeFor('other@example.com') }, null);
  const other = cookieOf(otherLogin);
  assert.strictEqual((await post('/api/me/email', { email: 'DERRICK2@example.COM' }, other)).status, 409);
  // Unknown email: same generic response, no mail sent.
  const beforeUnknown = mails().length;
  const unknown = await post('/api/login/email/request', { email: 'nobody@example.com' }, null);
  assert.strictEqual(unknown.status, 200);
  assert.match(unknown.body.message, /If that email is registered/);
  assert.strictEqual(mails().length, beforeUnknown);
  // Known email, mixed case: code arrives, logs in, reuse fails.
  const req1 = await post('/api/login/email/request', { email: 'Derrick2@EXAMPLE.com' }, null);
  assert.strictEqual(req1.status, 200);
  assert.strictEqual(req1.body.message, unknown.body.message);
  const loginCode = lastCodeFor('derrick2@example.com');
  const login = await post('/api/login/email/verify', { email: 'derrick2@example.com', code: loginCode }, null);
  assert.strictEqual(login.status, 200);
  assert.strictEqual(login.body.user.name, 'Derrick Example');
  assert.strictEqual((await api('/api/state', {}, cookieOf(login))).status, 200);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick2@example.com', code: loginCode }, null)).status, 401); // single-use
  // Newer code invalidates older.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile }); // reset request throttle
  await post('/api/login/email/request', { email: 'derrick2@example.com' }, null);
  const oldCode = lastCodeFor('derrick2@example.com');
  await post('/api/login/email/request', { email: 'derrick2@example.com' }, null);
  const newCode = lastCodeFor('derrick2@example.com');
  if (oldCode !== newCode)
    assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick2@example.com', code: oldCode }, null)).status, 401);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick2@example.com', code: newCode }, null)).status, 200);
  // Five wrong attempts kill the code, even for the right code after.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile });
  await post('/api/login/email/request', { email: 'derrick2@example.com' }, null);
  const capped = lastCodeFor('derrick2@example.com');
  const wrong = capped === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++)
    assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick2@example.com', code: wrong }, null)).status, 401);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick2@example.com', code: capped }, null)).status, 401);
  // Request throttle: 3 requests ok, 4th paused.
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile });
  for (let i = 0; i < 3; i++)
    assert.strictEqual((await post('/api/login/email/request', { email: 'derrick2@example.com' }, null)).status, 200);
  assert.strictEqual((await post('/api/login/email/request', { email: 'derrick2@example.com' }, null)).status, 429);
  // Expired code fails (short TTL via test env; real epoch-ms comparison).
  await stopServer(); await startServer({ FB_TEST_MAIL_FILE: mailFile, FB_EMAIL_CODE_TTL_MS: '50' });
  await post('/api/login/email/request', { email: 'derrick2@example.com' }, null);
  const expired = lastCodeFor('derrick2@example.com');
  await new Promise(r => setTimeout(r, 90));
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick2@example.com', code: expired }, null)).status, 401);
  // Pending (unapproved) user gets no usable code.
  await stopServer();
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  stored.users.find(u => u.email === 'derrick2@example.com').status = 'pending';
  fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify(stored));
  await startServer({ FB_TEST_MAIL_FILE: mailFile });
  const beforePending = mails().length;
  const pend = await post('/api/login/email/request', { email: 'derrick2@example.com' }, null);
  assert.strictEqual(pend.status, 200);
  assert.match(pend.body.message, /If that email is registered/);
  assert.strictEqual(mails().length, beforePending);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'derrick2@example.com', code: expired }, null)).status, 401);
});

test('v1.5.0: board-request approval, welcome code, passcode setup, reject + re-register, legacy email migration', async () => {
  await stopServer();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-v150-'));
  const mailFile = path.join(dataDir, 'mail.log');
  mailStubFile = mailFile;
  await startServer();
  // Bootstrap site admin via emailed code, then passcode setup + passcode login.
  const boot = await post('/api/register', { firstName: 'Site', lastName: 'Admin', email: 'admin@v150.example', mode: 'create', accountName: 'Admin Family' }, null);
  assert.strictEqual(boot.body.emailed, true);
  const adminLogin = await post('/api/login/email/verify', { email: 'admin@v150.example', code: lastMailCode('admin@v150.example', mailFile) }, null);
  const admin = cookieOf(adminLogin);
  assert.strictEqual(adminLogin.body.user.needsPasscodeSetup, true);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '1111' }, admin)).status, 200);
  assert.strictEqual((await post('/api/login/passcode', { email: 'admin@v150.example', passcode: '1111' }, null)).status, 200);
  // Jane requests a board: pending, no login code, duplicate is generic + single request.
  const jane = await post('/api/register', { firstName: 'Jane', lastName: 'Doe', email: 'jane@v150.example', mode: 'create', accountName: 'The Does' }, null);
  assert.strictEqual(jane.body.pending, true);
  assert.strictEqual(cookieOf(jane), '');
  const dupJane = await post('/api/register', { firstName: 'Jane', lastName: 'Doe', email: 'JANE@v150.example', mode: 'create', accountName: 'The Does' }, null);
  assert.strictEqual(dupJane.status, 201);
  let reqs = await api('/api/board-requests', {}, admin);
  assert.strictEqual(reqs.body.requests.length, 1);
  const mailCount = readMails(mailFile).length;
  await post('/api/login/email/request', { email: 'jane@v150.example' }, null);
  assert.strictEqual(readMails(mailFile).length, mailCount, 'no code while pending-board');
  // Approve: board created + welcome code; first login prompts passcode setup;
  // following logins work by passcode and by emailed code.
  const approved = await post('/api/board-requests/' + reqs.body.requests[0].id + '/approve', {}, admin);
  assert.strictEqual(approved.body.emailed, true);
  assert.match(approved.body.message, /login code emailed to jane@v150\.example/);
  const janeLogin = await post('/api/login/email/verify', { email: 'jane@v150.example', code: lastMailCode('jane@v150.example', mailFile) }, null);
  assert.strictEqual(janeLogin.status, 200);
  assert.strictEqual(janeLogin.body.user.needsPasscodeSetup, true);
  assert.strictEqual(janeLogin.body.user.isSiteAdmin, false);
  const janeCookie = cookieOf(janeLogin);
  assert.strictEqual((await api('/api/state', {}, janeCookie)).body.settings.familyName, 'The Does');
  assert.strictEqual((await api('/api/board-requests', {}, janeCookie)).status, 403);
  assert.strictEqual((await post('/api/me/passcode', { passcode: '2468' }, janeCookie)).status, 200);
  assert.strictEqual((await api('/api/me', {}, janeCookie)).body.user.needsPasscodeSetup, false);
  assert.strictEqual((await post('/api/login/passcode', { email: 'jane@v150.example', passcode: '2468' }, null)).status, 200);
  await post('/api/login/email/request', { email: 'jane@v150.example' }, null);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'jane@v150.example', code: lastMailCode('jane@v150.example', mailFile) }, null)).status, 200);
  // Site admin can resend a board owner's login code.
  const owners = (await api('/api/board-requests', {}, admin)).body.owners;
  const janeOwner = owners.find(o => o.email === 'jane@v150.example');
  assert.ok(janeOwner);
  assert.strictEqual((await post('/api/board-requests/owners/' + janeOwner.id + '/resend-code', {}, admin)).status, 200);
  // Reject flow: Bob is rejected, can register again, then is approved.
  await post('/api/register', { firstName: 'Bob', lastName: 'Brown', email: 'bob@v150.example', mode: 'create', accountName: 'The Browns' }, null);
  reqs = await api('/api/board-requests', {}, admin);
  assert.strictEqual(reqs.body.requests.length, 1);
  assert.strictEqual((await api('/api/board-requests/' + reqs.body.requests[0].id, { method: 'DELETE' }, admin)).status, 200);
  const bobAgain = await post('/api/register', { firstName: 'Bob', lastName: 'Brown', email: 'bob@v150.example', mode: 'create', accountName: 'The Browns' }, null);
  assert.strictEqual(bobAgain.status, 201);
  reqs = await api('/api/board-requests', {}, admin);
  assert.strictEqual(reqs.body.requests.length, 1);
  assert.strictEqual((await post('/api/board-requests/' + reqs.body.requests[0].id + '/approve', {}, admin)).body.emailed, true);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'bob@v150.example', code: lastMailCode('bob@v150.example', mailFile) }, null)).status, 200);
  // Approval without mail configured: board still created, admin told plainly.
  await post('/api/register', { firstName: 'No', lastName: 'Mail', email: 'nomail@v150.example', mode: 'create', accountName: 'No Mail Family' }, null);
  await stopServer(); mailStubFile = ''; await startServer();
  reqs = await api('/api/board-requests', {}, admin);
  const noMailApprove = await post('/api/board-requests/' + reqs.body.requests[0].id + '/approve', {}, admin);
  assert.strictEqual(noMailApprove.status, 200);
  assert.strictEqual(noMailApprove.body.emailed, false);
  assert.match(noMailApprove.body.message, /email sending is not set up/);
  await stopServer(); mailStubFile = mailFile; await startServer();
  // Legacy password-only member: banner state, legacy login, add + confirm
  // email erases the password, email-code login takes over.
  await stopServer();
  const crypto = require('node:crypto');
  const salt = crypto.randomBytes(16).toString('hex');
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  const adminAccount = stored.accounts[0];
  stored.users.push({ id: 'bbbb2222cccc3333', username: 'oldtimer', passHash: salt + ':' + crypto.scryptSync('old-pass-123', salt, 64).toString('hex'),
    accountId: adminAccount.id, role: 'member', status: 'approved', createdAt: '2027-01-01T00:00:00Z' });
  fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify(stored));
  await startServer();
  const legacyLogin = await post('/api/login/legacy', { username: 'oldtimer', password: 'old-pass-123' }, null);
  assert.strictEqual(legacyLogin.status, 200);
  assert.strictEqual(legacyLogin.body.user.needsMigration, true);
  assert.strictEqual(legacyLogin.body.user.firstName, 'oldtimer');
  const legacyCookie = cookieOf(legacyLogin);
  assert.strictEqual((await post('/api/me/email', { email: 'oldtimer@v150.example' }, legacyCookie)).status, 200);
  assert.strictEqual((await post('/api/me/email/confirm', { code: lastMailCode('oldtimer@v150.example', mailFile) }, legacyCookie)).status, 200);
  const after = JSON.parse(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  assert.ok(!after.users.find(u => u.username === 'oldtimer').passHash, 'password erased after email confirm');
  assert.strictEqual((await api('/api/me', {}, legacyCookie)).body.user.needsMigration, false);
  assert.strictEqual((await post('/api/login/legacy', { username: 'oldtimer', password: 'old-pass-123' }, null)).status, 401);
  await post('/api/login/email/request', { email: 'oldtimer@v150.example' }, null);
  assert.strictEqual((await post('/api/login/email/verify', { email: 'oldtimer@v150.example', code: lastMailCode('oldtimer@v150.example', mailFile) }, null)).status, 200);
});
