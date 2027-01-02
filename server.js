// FamilyBoard — a Skylight-style family calendar for a wall tablet.
// Zero dependencies: Node built-ins only. Data lives in DATA_DIR (default /data).
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Logic = require('./public/logic.js');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || '/data';
const UPLOADS = path.join(DATA_DIR, 'uploads');
const ACCOUNTS_DIR = path.join(DATA_DIR, 'accounts');
const LEGACY_DB_FILE = path.join(DATA_DIR, 'familyboard.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const VERSION = '1.5.1';
const THEMES = ['light', 'dark', 'auto', 'skyblue', 'sunny', 'sunnysky', 'weather'];
const MAX_USERS_PER_ACCOUNT = 10;
const MAX_PHOTOS_PER_BOARD = 20; // per board/account, to save disk space
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB per uploaded photo
fs.mkdirSync(UPLOADS, { recursive: true });
fs.mkdirSync(ACCOUNTS_DIR, { recursive: true });

// Session signing secret: env, else generated once and kept in the data volume.
let SECRET = process.env.SESSION_SECRET || '';
if (!SECRET) {
  const f = path.join(DATA_DIR, '.session-secret');
  try { SECRET = fs.readFileSync(f, 'utf8').trim(); } catch (_) { /* first boot */ }
  if (!SECRET) { SECRET = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, SECRET, { mode: 0o600 }); }
}

const id = () => crypto.randomBytes(8).toString('hex');
const today = () => Logic.toISODate(new Date());

function blankState() {
  return {
    version: VERSION, demo: false,
    settings: { familyName: 'Our Family', weekStart: 'sunday', theme: 'sunny', idleMinutes: 5, weatherPlace: '', weatherLat: null, weatherLon: null },
    members: [], events: [], chores: [], choreDone: {}, lists: [], meals: {}, photos: [], photoFolders: []
  };
}

function demoState() {
  const s = blankState(); s.demo = true;
  s.settings.familyName = 'The Demo Family';
  s.settings.weatherPlace = 'Frederick, MD (demo)';
  s.settings.weatherLat = 39.4143; s.settings.weatherLon = -77.4105;
  const t = today();
  const [mom, dad, kid, teen] = [
    { id: id(), name: 'Mom', color: '#e4572e' }, { id: id(), name: 'Dad', color: '#2e86ab' },
    { id: id(), name: 'Mia', color: '#7b5ea7' }, { id: id(), name: 'Leo', color: '#2a9d5c' }];
  s.members = [mom, dad, kid, teen];
  const ev = (title, off, start, end, members, extra) => Object.assign({
    id: id(), title, date: Logic.addDays(t, off), start, end, allDay: !start,
    memberIds: members.map(m => m.id), location: '', notes: '', recurrence: { freq: 'none', until: null }
  }, extra || {});
  s.events = [
    ev('School drop-off', 0, '07:45', '08:15', [mom, kid, teen]),
    ev('Dentist appointment', 0, '10:30', '11:15', [kid], { location: 'Bright Smiles Dental' }),
    ev('Soccer practice', 0, '17:30', '18:30', [teen, dad], { location: 'Riverside Field 3', recurrence: { freq: 'weekly', until: Logic.addDays(t, 56) } }),
    ev('Family dinner at Grandma\'s', 1, '18:00', '20:00', [mom, dad, kid, teen]),
    ev('Piano lesson', 2, '16:00', '16:45', [kid], { recurrence: { freq: 'weekly', until: null } }),
    ev('Trash & recycling out', 2, null, null, [dad], { recurrence: { freq: 'weekly', until: null } }),
    ev('Work presentation', 3, '09:00', '10:00', [mom]),
    ev('Book club', 4, '19:00', '20:30', [mom], { recurrence: { freq: 'monthly', until: null } }),
    ev('Leo\'s birthday', 6, null, null, [teen], { recurrence: { freq: 'yearly', until: null }, notes: 'Demo event — edit me!' }),
    ev('Farmers market', 5, '09:00', '11:00', [mom, dad])
  ];
  const chore = (title, member, repeat, off, points) => ({ id: id(), title, memberId: member.id, repeat, date: Logic.addDays(t, off || 0), points });
  s.chores = [
    chore('Make your bed', kid, 'daily', 0, 1), chore('Feed the dog', teen, 'daily', 0, 2),
    chore('Empty the dishwasher', kid, 'daily', 0, 2), chore('Take out recycling', teen, 'weekly', 0, 3),
    chore('Water the plants', mom, 'weekly', 0, 2), chore('Clean bathroom mirror', teen, 'once', 1, 3)
  ];
  s.lists = [
    { id: id(), name: 'Groceries', items: ['Milk', 'Eggs', 'Sourdough bread', 'Chicken thighs', 'Broccoli', 'Coffee'].map((text, i) => ({ id: id(), text, done: i === 0 })) },
    { id: id(), name: 'To-do', items: [{ id: id(), text: 'Book summer camp (demo)', done: false }, { id: id(), text: 'Fix porch light', done: false }] }
  ];
  const dow = new Date().getDay();
  const weekStart = Logic.addDays(t, -dow);
  const menu = [['Oatmeal', 'Sandwiches', 'Spaghetti & meatballs'], ['Eggs & toast', 'Leftovers', 'Chicken tacos'],
    ['Yogurt parfaits', 'Soup & grilled cheese', 'Stir-fry'], ['Pancakes', 'Salad wraps', 'Burgers'],
    ['Smoothies', 'Pasta salad', 'Pizza night'], ['Cereal', 'Quesadillas', 'Salmon & rice'], ['French toast', 'Brunch out', 'Roast chicken']];
  menu.forEach((m, i) => { s.meals[Logic.addDays(weekStart, i)] = { breakfast: m[0], lunch: m[1], dinner: m[2] }; });
  return s;
}

// ---- boards (one per account) ----
// Each account (household) has its own board file accounts/<id>.json and its
// own uploads/<id>/ folder, so accounts never see each other's data.
const boards = new Map();
const boardFile = accountId => path.join(ACCOUNTS_DIR, accountId + '.json');
const uploadsDir = accountId => path.join(UPLOADS, accountId);
function normalizeState(raw) {
  const base = blankState();
  const state = Object.assign(base, raw || {});
  state.settings = Object.assign(base.settings, (raw && raw.settings) || {});
  if (((raw && raw.version) === '1.0.0' || (raw && raw.version) === '1.1.0') && state.settings.theme === 'auto')
    state.settings.theme = 'sunny'; // one-time bright-default migration
  // v1.4.0 photo folders: existing photos start Unfiled, order = array order.
  if (!Array.isArray(state.photoFolders)) state.photoFolders = [];
  state.photoFolders = state.photoFolders.filter(f => f && f.id && f.name)
    .map(f => ({ id: String(f.id), name: String(f.name).slice(0, 60) }));
  if (!Array.isArray(state.photos)) state.photos = [];
  state.photos.forEach((p, i) => {
    if (!state.photoFolders.some(f => f.id === p.folderId)) p.folderId = null;
    if (!Number.isFinite(p.order)) p.order = i;
  });
  state.version = VERSION;
  return state;
}
function loadBoard(account) {
  if (boards.has(account.id)) return boards.get(account.id);
  let state;
  try { state = normalizeState(JSON.parse(fs.readFileSync(boardFile(account.id), 'utf8'))); }
  catch (_) {
    state = demoState();
    state.settings.familyName = account.name;
    console.log('FamilyBoard: seeded demo board for account "' + account.name + '" (Settings can clear it).');
  }
  boards.set(account.id, state);
  saveBoard(account.id);
  return state;
}
function saveBoard(accountId) {
  const file = boardFile(accountId);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(boards.get(accountId), null, 2));
  fs.renameSync(tmp, file); // atomic on same filesystem
}

// ---- accounts & auth ----
// Multi-account: each account is a household board with up to 10 users.
// v1.5.0: registration is first name, last name, email — no passwords.
// New boards wait for site-admin approval (Settings -> Board requests);
// joining a board waits for that board's owner. Approval emails a one-time
// login code; following logins are an emailed code or a personal passcode.
// Accounts/users live in users.json, separate from board state, so board
// backups/exports never contain login secrets.
let accounts = [];
let users = [];
try {
  const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  if (Array.isArray(raw)) users = raw; // v1.2.0 format: bare user list
  else { accounts = raw.accounts || []; users = raw.users || []; }
} catch (_) { accounts = []; users = []; }
if (!Array.isArray(accounts)) accounts = [];
if (!Array.isArray(users)) users = [];
function saveUsers() {
  const tmp = USERS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ accounts, users }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
}
const inviteCode = () => crypto.randomBytes(4).toString('hex').toUpperCase(); // 8 chars
const accountUsers = accountId => users.filter(u => u.accountId === accountId);
const displayName = u => ((u.firstName || '') + ' ' + (u.lastName || '')).trim() || u.username || u.email || 'FamilyBoard user';
// Site admin = owner of the first/oldest account (Derrick's existing account
// on an upgraded install; the bootstrap user on a fresh one). Only the site
// admin approves new-board requests.
const siteAdminId = () => {
  if (!accounts.length) return null;
  const first = accounts.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))[0];
  return first ? first.ownerId : null;
};
const isSiteAdmin = u => !!u && u.id === siteAdminId();
const needsMigration = u => !!(u.passHash && !u.email && !u.passcodeHash);
const publicUser = (u, self) => {
  const out = { id: u.id, username: u.username || u.email || null, firstName: u.firstName || '', lastName: u.lastName || '',
    name: displayName(u), email: u.email || null, accountId: u.accountId, role: u.role, status: u.status,
    createdAt: u.createdAt, theme: u.theme || null, hasPasscode: !!u.passcodeHash,
    needsPasscodeSetup: !!u.needsPasscodeSetup && !u.passcodeHash,
    needsMigration: needsMigration(u), isSiteAdmin: isSiteAdmin(u) };
  if (self) { out.pendingEmail = u.pendingEmail || null; }
  return out;
};
const publicAccount = a => a ? ({ id: a.id, name: a.name, ownerId: a.ownerId, createdAt: a.createdAt }) : null;

// v1.2.0 -> v1.3.0 migration: the single board + its users become the first
// account, owned by the old admin. Board file and photos move into the
// account's own folders; nothing is lost.
(function migrateLegacy() {
  const legacyUsers = users.filter(u => !u.accountId);
  if (!legacyUsers.length) return;
  const admin = legacyUsers.find(u => u.role === 'admin' && u.status === 'approved') || legacyUsers[0];
  let name = 'Our Family';
  try { name = JSON.parse(fs.readFileSync(LEGACY_DB_FILE, 'utf8')).settings.familyName || name; } catch (_) {}
  const account = { id: id(), name, ownerId: admin.id, inviteCode: inviteCode(), createdAt: new Date().toISOString() };
  accounts.push(account);
  for (const u of legacyUsers) {
    u.accountId = account.id;
    u.role = u.id === admin.id ? 'owner' : 'member';
  }
  try { if (fs.existsSync(LEGACY_DB_FILE)) fs.renameSync(LEGACY_DB_FILE, boardFile(account.id)); } catch (e) { console.error('board migration', e); }
  try {
    fs.mkdirSync(uploadsDir(account.id), { recursive: true });
    for (const f of fs.readdirSync(UPLOADS)) {
      const from = path.join(UPLOADS, f);
      if (fs.statSync(from).isFile()) fs.renameSync(from, path.join(uploadsDir(account.id), f));
    }
  } catch (e) { console.error('uploads migration', e); }
  saveUsers();
  console.log('FamilyBoard: migrated existing board into account "' + name + '" (owner: ' + admin.username + ').');
})();

// v1.5.0 migration: names for existing users (first name from username,
// editable in My login), and erase the old password hash for anyone who
// already has a confirmed email or a passcode — from now on they log in
// with an emailed code or their passcode. Password-only users keep a
// legacy login (hidden link) until they add an email or passcode, so
// nobody is locked out by the upgrade.
(function migrateV150() {
  let changed = false;
  for (const u of users) {
    if (!u.firstName && u.username) { u.firstName = u.username; changed = true; }
    if (u.lastName === undefined) { u.lastName = ''; changed = true; }
    if (u.passHash && (u.email || u.passcodeHash)) { delete u.passHash; changed = true; }
  }
  if (changed) saveUsers();
})();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const got = crypto.scryptSync(pw, salt, 64);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
function sign(v) { return crypto.createHmac('sha256', SECRET).update(v).digest('hex'); }
function makeCookie(req, user) {
  const exp = Date.now() + 30 * 86400000;
  const v = user.id + '.' + exp;
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
  return 'fb_session=' + v + '.' + sign(v) + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + 30 * 86400 + secure;
}
// Returns the approved user for this request, or null.
function authed(req) {
  const m = /(?:^|;\s*)fb_session=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const parts = m[1].split('.');
  if (parts.length !== 3) return null;
  const v = parts[0] + '.' + parts[1];
  const good = Buffer.from(sign(v)); const got = Buffer.from(parts[2]);
  if (!(good.length === got.length && crypto.timingSafeEqual(good, got) && Number(parts[1]) > Date.now())) return null;
  const user = users.find(u => u.id === parts[0]);
  return user && user.status === 'approved' ? user : null;
}
// Gentle throttle: repeated failed logins/registrations from one address pause.
const authFails = new Map();
function clientIp(req) {
  return String(req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '').trim();
}
function throttled(req) {
  const rec = authFails.get(clientIp(req));
  return !!(rec && rec.count >= 10 && Date.now() - rec.since < 15 * 60000);
}
function noteAuthFail(req) {
  const ip = clientIp(req);
  const rec = authFails.get(ip);
  if (!rec || Date.now() - rec.since > 15 * 60000) authFails.set(ip, { count: 1, since: Date.now() });
  else rec.count++;
}
// Passcodes are short, so they get a stricter throttle: 5 failures from one
// address pause passcode login for 15 minutes (email-code login still works).
const passcodeFails = new Map();
function passcodeThrottled(req) {
  const rec = passcodeFails.get(clientIp(req));
  return !!(rec && rec.count >= 5 && Date.now() - rec.since < 15 * 60000);
}
function notePasscodeFail(req) {
  const ip = clientIp(req);
  const rec = passcodeFails.get(ip);
  if (!rec || Date.now() - rec.since > 15 * 60000) passcodeFails.set(ip, { count: 1, since: Date.now() });
  else rec.count++;
}
// ---- email passcode login (Resend) ----
// Like BurgerMiester: enter your email, get a 6-digit code by email, log in
// with it. Sending uses the Resend HTTP API with RESEND_API_KEY + EMAIL_FROM
// from the environment (set in the Dockhand stack; never in code). Without
// them, email login reports it is not set up and passcode login carries on.
// Mail is now required for new registrations to receive their login code.
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_FROM = process.env.EMAIL_FROM || '';
const mailConfigured = () => !!(process.env.FB_TEST_MAIL_FILE || (RESEND_API_KEY && EMAIL_FROM));
const EMAIL_CODE_TTL_MS = Number(process.env.FB_EMAIL_CODE_TTL_MS) || 10 * 60000;
const cleanEmail = v => {
  const e = String(v || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254 ? e : null;
};
async function sendMail(to, subject, text, html) {
  // Test stub: capture mail to a file instead of sending. Only active when
  // FB_TEST_MAIL_FILE is set (tests); production sends via Resend below.
  if (process.env.FB_TEST_MAIL_FILE) {
    fs.appendFileSync(process.env.FB_TEST_MAIL_FILE, JSON.stringify({ to, subject, text }) + '\n');
    return true;
  }
  if (!RESEND_API_KEY || !EMAIL_FROM) return false;
  const from = EMAIL_FROM.includes('<') ? EMAIL_FROM : 'FamilyBoard <' + EMAIL_FROM + '>';
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
    signal: AbortSignal.timeout(10000)
  });
  if (!r.ok) throw new Error('mail send failed (' + r.status + ')');
  return true;
}
function codeEmail(code, purpose) {
  if (purpose === 'welcome') return {
    subject: 'Welcome to FamilyBoard — your login code: ' + code,
    text: 'Good news: you have been approved for FamilyBoard.\n\nUse this code to log in for the first time:\n\n' + code +
      '\n\nIt works for 10 minutes and can be used once. After logging in, you will be asked to create your own 4-6 digit passcode. ' +
      'From then on you can log in with an emailed code or your passcode.\n\n— FamilyBoard',
    html: '<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">' +
      '<h2 style="margin:0 0 8px">🗓️ Welcome to FamilyBoard</h2>' +
      '<p>Good news: you have been approved. Use this code to log in for the first time:</p>' +
      '<p style="font-size:36px;font-weight:bold;letter-spacing:6px;margin:16px 0">' + code + '</p>' +
      '<p>It works for 10 minutes and can be used once. After logging in, you will be asked to create your own 4–6 digit passcode. ' +
      'From then on you can log in with an emailed code or your passcode.</p></div>'
  };
  const what = purpose === 'confirm' ? 'confirm your email address for FamilyBoard'
    : purpose === 'passcode' ? 'confirm a passcode change on FamilyBoard'
    : purpose === 'email-change' ? 'confirm an email change on FamilyBoard'
    : 'log in to FamilyBoard';
  return {
    subject: 'Your FamilyBoard code: ' + code,
    text: 'Use this code to ' + what + ':\n\n' + code + '\n\nIt works for 10 minutes and can be used once. ' +
      'If you did not request it, ignore this email — nobody can log in without the code.\n\n— FamilyBoard',
    html: '<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px">' +
      '<h2 style="margin:0 0 8px">🗓️ FamilyBoard</h2>' +
      '<p>Use this code to ' + what + ':</p>' +
      '<p style="font-size:36px;font-weight:bold;letter-spacing:6px;margin:16px 0">' + code + '</p>' +
      '<p>It works for 10 minutes and can be used once. If you did not request it, ignore this email — nobody can log in without the code.</p></div>'
  };
}
// Codes are stored only as an HMAC hash (never plaintext), single-use,
// 10-minute expiry as an epoch-ms number, max 5 verify attempts. Issuing a
// new code replaces the old one, so only the newest code works.
function issueEmailCode(user, purpose, email) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  user.emailCode = {
    hash: sign('emailcode:' + user.id + ':' + purpose + ':' + code),
    purpose, email, expiresAt: Date.now() + EMAIL_CODE_TTL_MS, attempts: 0
  };
  saveUsers();
  return code;
}
// Returns true and consumes the code on success; counts failed attempts and
// kills the code after 5, on expiry, or on purpose/email mismatch.
function verifyEmailCode(user, purpose, email, code) {
  const rec = user && user.emailCode;
  if (!rec || rec.purpose !== purpose || rec.email !== email) return false;
  if (Date.now() >= rec.expiresAt || rec.attempts >= 5) { delete user.emailCode; saveUsers(); return false; }
  const want = Buffer.from(rec.hash);
  const got = Buffer.from(sign('emailcode:' + user.id + ':' + purpose + ':' + String(code || '').trim()));
  if (want.length === got.length && crypto.timingSafeEqual(want, got)) {
    delete user.emailCode; saveUsers(); return true;
  }
  rec.attempts++;
  if (rec.attempts >= 5) delete user.emailCode;
  saveUsers();
  return false;
}
// Request throttle: 3 code requests per 15 minutes per email and per IP.
const emailCodeRequests = new Map();
function emailRequestThrottled(req, email) {
  const now = Date.now();
  for (const key of ['ip:' + clientIp(req), 'email:' + email]) {
    const rec = emailCodeRequests.get(key);
    if (rec && now - rec.since < 15 * 60000 && rec.count >= 3) return true;
  }
  return false;
}
function noteEmailRequest(req, email) {
  const now = Date.now();
  for (const key of ['ip:' + clientIp(req), 'email:' + email]) {
    const rec = emailCodeRequests.get(key);
    if (!rec || now - rec.since > 15 * 60000) emailCodeRequests.set(key, { count: 1, since: now });
    else rec.count++;
  }
}

// Email a one-time login (welcome) code to an approved user. Returns false
// when mail is not configured or sending fails; approval itself still stands
// and the code can be re-sent, or the user can use "Email me a code".
async function sendWelcomeCode(user) {
  if (!mailConfigured() || !user.email) return false;
  const code = issueEmailCode(user, 'login', user.email);
  const mail = codeEmail(code, 'welcome');
  try { await sendMail(user.email, mail.subject, mail.text, mail.html); return true; }
  catch (e) { console.error('welcome code send failed:', e.message); return false; }
}
// Confirm a sensitive My-login change without a password: current passcode,
// a code emailed to the current address, or (legacy users only) old password.
function confirmSensitive(user, b, purpose) {
  if (b.currentPasscode && user.passcodeHash && checkPassword(String(b.currentPasscode), user.passcodeHash)) return true;
  if (b.password && user.passHash && checkPassword(String(b.password), user.passHash)) return true;
  if (b.code && user.email && verifyEmailCode(user, purpose, user.email, b.code)) return true;
  return false;
}

// ---- Google Calendar (secret iCal address) ----
// The owner pastes Google Calendar's "Secret address in iCal format". It is
// stored only on the account record in users.json — never in board state,
// backups or exports — and only ever fetched from calendar.google.com.
function validateGoogleUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (_) { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'calendar.google.com') return null;
  return u.toString();
}
function fetchGoogleICS(url, redirects) {
  // Test stub: when FB_TEST_GOOGLE_ICS_FILE is set, read that file instead of
  // the network. The URL host check above still runs first, so production
  // behavior (calendar.google.com only) is unchanged.
  if (process.env.FB_TEST_GOOGLE_ICS_FILE) {
    try { return Promise.resolve(fs.readFileSync(process.env.FB_TEST_GOOGLE_ICS_FILE, 'utf8')); }
    catch (_) { return Promise.reject(new Error('Could not fetch that Google Calendar address. Check the secret iCal address and try again.')); }
  }
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Could not fetch that Google Calendar address. Check the secret iCal address and try again.'));
    const req = https.get(url, { timeout: 10000, headers: { 'User-Agent': 'FamilyBoard' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const next = validateGoogleUrl(new URL(res.headers.location, url).toString());
        if (!next || (redirects || 0) >= 3) return fail();
        return resolve(fetchGoogleICS(next, (redirects || 0) + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return fail(); }
      const chunks = []; let n = 0;
      res.on('data', c => { n += c.length; if (n > 4 * 1024 * 1024) { req.destroy(); reject(new Error('That Google Calendar feed is too large to import.')); } else chunks.push(c); });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', fail);
    });
    req.on('timeout', () => { req.destroy(); fail(); });
    req.on('error', fail);
  });
}
// Replace google-sourced events with a fresh set. Manual events are never
// touched; member assignments survive by externalId (ICS UID).
async function syncGoogle(account, state) {
  const text = await fetchGoogleICS(account.google.url);
  const parsed = Logic.parseICS(text);
  const byExt = new Map(state.events.filter(e => e.source === 'google' && e.externalId).map(e => [e.externalId, e]));
  const seen = new Set();
  const fresh = [];
  for (const e of parsed) {
    const externalId = e.externalId || ('g-' + crypto.createHash('sha256').update(e.title + '|' + e.date + '|' + (e.start || '')).digest('hex').slice(0, 24));
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    const prev = byExt.get(externalId);
    const ev = cleanEvent(state, e, prev || undefined);
    if (!ev) continue;
    ev.source = 'google'; ev.externalId = externalId;
    ev.memberIds = prev ? prev.memberIds.filter(mid => state.members.some(m => m.id === mid)) : [];
    fresh.push(ev);
  }
  state.events = state.events.filter(e => e.source !== 'google').concat(fresh);
  account.google.lastSync = new Date().toISOString();
  account.google.count = fresh.length;
  return fresh.length;
}
// v1.5.0 registration: first name, last name, email. No username, no
// password — the email address is the login identity.
function cleanRegistration(b) {
  const firstName = str(b.firstName, 60).trim();
  const lastName = str(b.lastName, 60).trim();
  const email = cleanEmail(b.email);
  if (!firstName) return { error: 'Please enter your first name.' };
  if (!lastName) return { error: 'Please enter your last name.' };
  if (!email) return { error: 'That does not look like an email address.' };
  return { firstName, lastName, email };
}

// ---- helpers ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
function send(res, code, body, type, extra) {
  res.writeHead(code, Object.assign({
    'Content-Type': type || 'application/json',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'self'; form-action 'self'"
  }, extra || {}));
  res.end(body);
}
const json = (res, code, obj, extra) => send(res, code, JSON.stringify(obj), 'application/json', extra);
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0, tooLarge = false;
    // Over the limit: stop buffering but keep draining, so the client still
    // gets a clean error response instead of a dropped connection.
    req.on('data', c => {
      n += c.length;
      if (n > (limit || 2 * 1024 * 1024)) { tooLarge = true; chunks.length = 0; }
      else if (!tooLarge) chunks.push(c);
    });
    req.on('end', () => tooLarge ? reject(new Error('too large')) : resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const str = (v, max) => typeof v === 'string' ? v.slice(0, max || 500) : '';
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');

function cleanEvent(state, b, existing) {
  if (!str(b.title, 200).trim() || !isDate(b.date)) return null;
  const freq = ['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(b.recurrence && b.recurrence.freq) ? b.recurrence.freq : 'none';
  return {
    id: existing ? existing.id : id(),
    title: str(b.title, 200).trim(), date: b.date,
    start: b.allDay ? null : (isTime(b.start) ? b.start : null),
    end: b.allDay ? null : (isTime(b.end) ? b.end : null),
    allDay: !!b.allDay || !isTime(b.start),
    memberIds: Array.isArray(b.memberIds) ? b.memberIds.filter(x => state.members.some(m => m.id === x)) : [],
    location: str(b.location, 200), notes: str(b.notes, 2000),
    recurrence: { freq, until: freq !== 'none' && isDate(b.recurrence && b.recurrence.until) ? b.recurrence.until : null },
    ...(existing && existing.source ? { source: existing.source, externalId: existing.externalId } : {})
  };
}
function cleanChore(state, b, existing) {
  if (!str(b.title, 200).trim() || !isDate(b.date)) return null;
  return {
    id: existing ? existing.id : id(), title: str(b.title, 200).trim(),
    memberId: state.members.some(m => m.id === b.memberId) ? b.memberId : null,
    repeat: ['once', 'daily', 'weekly'].includes(b.repeat) ? b.repeat : 'once',
    date: b.date, points: Math.max(0, Math.min(100, Number(b.points) || 1))
  };
}
function photoKind(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return '.webp';
  if (buf.length > 6 && /^GIF8[79]a/.test(buf.slice(0, 6).toString())) return '.gif';
  return null;
}

const PUBLIC = path.join(__dirname, 'public');
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;

    if (p === '/healthz') return json(res, 200, { ok: true, app: 'FamilyBoard', version: VERSION });

    if (p === '/api/register' && req.method === 'POST') {
      if (throttled(req)) return json(res, 429, { error: 'Too many tries — wait a few minutes and try again.' });
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const reg = cleanRegistration(b);
      if (reg.error) { noteAuthFail(req); return json(res, 400, { error: reg.error }); }
      // Duplicate email: answer generically, create nothing, leak nothing.
      const duplicate = users.some(u => u.email === reg.email || u.pendingEmail === reg.email);
      const genericPending = { ok: true, pending: true,
        message: 'Thanks, ' + reg.firstName + '! Your registration is in. Once you are approved, a login code will be emailed to ' + reg.email + '.' };
      if (b.mode === 'join') {
        // Join an existing board with its invite code; owner must approve.
        const code = String(b.inviteCode || '').trim().toUpperCase();
        const account = accounts.find(a => a.inviteCode === code);
        if (!account) { noteAuthFail(req); return json(res, 404, { error: 'That invite code does not match any board. Check it with the board owner.' }); }
        if (accountUsers(account.id).length >= MAX_USERS_PER_ACCOUNT)
          return json(res, 409, { error: 'That board is full (' + MAX_USERS_PER_ACCOUNT + ' users). Ask the owner to remove someone first.' });
        if (duplicate) return json(res, 201, genericPending);
        const user = {
          id: id(), username: reg.email, firstName: reg.firstName, lastName: reg.lastName, email: reg.email,
          accountId: account.id, role: 'member', status: 'pending', needsPasscodeSetup: true,
          createdAt: new Date().toISOString()
        };
        users.push(user); saveUsers();
        return json(res, 201, Object.assign({}, genericPending, { accountName: account.name }));
      }
      // Create a new board. Except for the very first registration on a
      // fresh install (bootstrap site admin), this waits for site-admin
      // approval; the board is only created when approved.
      const accountName = str(b.accountName, 80).trim();
      if (!accountName) { noteAuthFail(req); return json(res, 400, { error: 'Please name your board (e.g. The Johnsons).' }); }
      if (duplicate) return json(res, 201, genericPending);
      if (accounts.length === 0) {
        // Bootstrap: nobody exists to approve the first board, so it is
        // auto-approved and this user becomes site admin + board owner.
        const account = { id: id(), name: accountName, ownerId: null, inviteCode: inviteCode(), createdAt: new Date().toISOString() };
        const user = {
          id: id(), username: reg.email, firstName: reg.firstName, lastName: reg.lastName, email: reg.email,
          accountId: account.id, role: 'owner', status: 'approved', needsPasscodeSetup: true,
          createdAt: new Date().toISOString()
        };
        account.ownerId = user.id;
        accounts.push(account); users.push(user); saveUsers();
        // A pre-accounts board (v1.0-v1.1 data, no users yet) is adopted by
        // the first account instead of seeding demo data over it.
        if (fs.existsSync(LEGACY_DB_FILE)) {
          try { fs.renameSync(LEGACY_DB_FILE, boardFile(account.id)); } catch (e) { console.error('legacy board adopt', e); }
          try {
            fs.mkdirSync(uploadsDir(account.id), { recursive: true });
            for (const f of fs.readdirSync(UPLOADS)) {
              const from = path.join(UPLOADS, f);
              if (fs.statSync(from).isFile()) fs.renameSync(from, path.join(uploadsDir(account.id), f));
            }
          } catch (e) { console.error('legacy uploads adopt', e); }
        }
        loadBoard(account);
        if (mailConfigured()) {
          // Prove the email: first login is with the emailed code.
          const emailed = await sendWelcomeCode(user);
          return json(res, 201, { ok: true, owner: true, bootstrap: true, emailed,
            message: emailed
              ? 'Your board is ready! We emailed a login code to ' + reg.email + ' — use it on the Email code tab, then create your passcode.'
              : 'Your board is ready, but the login code could not be emailed. Use "Email me a code" on the login screen to try again.' });
        }
        // No mail configured yet: sign the bootstrap owner straight in so
        // they can set a passcode and add the mail settings. Fresh install
        // only — this path never exists once an account does.
        return json(res, 201, { ok: true, owner: true, bootstrap: true, emailed: false,
          user: publicUser(user, true), account: publicAccount(account),
          message: 'Your board is ready! Email sending is not set up yet, so we signed you in directly — create your passcode now, then add the mail settings (see README) so approvals can email login codes.' },
          { 'Set-Cookie': makeCookie(req, user) });
      }
      const user = {
        id: id(), username: reg.email, firstName: reg.firstName, lastName: reg.lastName, email: reg.email,
        accountId: null, role: 'member', status: 'pending-board', needsPasscodeSetup: true,
        boardRequest: { name: accountName, requestedAt: new Date().toISOString() },
        createdAt: new Date().toISOString()
      };
      users.push(user); saveUsers();
      return json(res, 201, Object.assign({}, genericPending, { boardRequest: true }));
    }
    // Legacy login: ONLY for pre-v1.5.0 users who still have a password and
    // no confirmed email/passcode yet, so the upgrade locks nobody out.
    // Once they confirm an email or set a passcode the hash is erased and
    // this stops working for them. New registrations never get a password.
    if ((p === '/api/login' || p === '/api/login/legacy') && req.method === 'POST') {
      if (throttled(req)) return json(res, 429, { error: 'Too many tries — wait a few minutes and try again.' });
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const username = String(b.username || '').trim().toLowerCase();
      const user = users.find(u => (u.username || '').toLowerCase() === username);
      if (!user || !user.passHash || !checkPassword(String(b.password || ''), user.passHash)) {
        noteAuthFail(req);
        return json(res, 401, { error: 'That username or password is not right — or this account no longer uses a password. Try Email code or Passcode instead.' });
      }
      if (user.status !== 'approved')
        return json(res, 403, { error: 'You are registered but still waiting for approval. You can log in once you are approved.' });
      authFails.delete(clientIp(req));
      return json(res, 200, { ok: true, user: publicUser(user, true) }, { 'Set-Cookie': makeCookie(req, user) });
    }
    if (p === '/api/login/passcode' && req.method === 'POST') {
      if (passcodeThrottled(req)) return json(res, 429, { error: 'Too many passcode tries — wait a few minutes, or log in with an emailed code.' });
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const ident = String(b.email || b.username || '').trim().toLowerCase();
      const user = users.find(u => u.email === ident || (u.username || '').toLowerCase() === ident);
      // One generic error for unknown user, no passcode set, pending user and
      // wrong passcode, so nothing about the account leaks.
      const ok = user && user.status === 'approved' && user.passcodeHash &&
        checkPassword(String(b.passcode || ''), user.passcodeHash);
      if (!ok) {
        notePasscodeFail(req);
        return json(res, 401, { error: 'Email or passcode is not right — try again, or log in with an emailed code.' });
      }
      passcodeFails.delete(clientIp(req));
      return json(res, 200, { ok: true, user: publicUser(user, true) }, { 'Set-Cookie': makeCookie(req, user) });
    }
    if (p === '/api/login/email/request' && req.method === 'POST') {
      if (!mailConfigured())
        return json(res, 503, { error: 'Email login is not set up yet. Log in with your passcode, or ask the site admin to set up email (RESEND_API_KEY and EMAIL_FROM).' });
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const email = cleanEmail(b.email);
      // Generic response either way: never reveal whether the email exists,
      // is approved, or has email login turned on.
      const generic = { ok: true, message: 'If that email is registered and approved, a code is on its way. It works for 10 minutes.' };
      if (!email) return json(res, 200, generic);
      if (emailRequestThrottled(req, email))
        return json(res, 429, { error: 'Too many code requests — wait a few minutes and try again, or log in with your passcode.' });
      noteEmailRequest(req, email);
      const user = users.find(u => u.email === email);
      if (user && user.status === 'approved') {
        const code = issueEmailCode(user, 'login', email);
        const mail = codeEmail(code, 'login');
        try { await sendMail(email, mail.subject, mail.text, mail.html); }
        catch (e) { console.error('email code send failed:', e.message); }
      }
      return json(res, 200, generic);
    }
    if (p === '/api/login/email/verify' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const email = cleanEmail(b.email);
      const user = email ? users.find(u => u.email === email) : null;
      const ok = user && user.status === 'approved' && verifyEmailCode(user, 'login', email, b.code);
      if (!ok)
        return json(res, 401, { error: 'That code is not right or has expired. Request a new code, or log in with your passcode.' });
      return json(res, 200, { ok: true, user: publicUser(user, true) }, { 'Set-Cookie': makeCookie(req, user) });
    }
    if (p === '/api/logout' && req.method === 'POST')
      return json(res, 200, { ok: true }, { 'Set-Cookie': 'fb_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
    if (p === '/api/me') {
      const user = authed(req);
      const account = user ? accounts.find(a => a.id === user.accountId) : null;
      return json(res, 200, {
        firstBoard: accounts.length === 0,
        user: user ? publicUser(user, true) : null,
        mailConfigured: mailConfigured(),
        account: publicAccount(account),
        pendingCount: (user && user.role === 'owner' ? accountUsers(user.accountId).filter(u => u.status === 'pending').length : 0)
          + (isSiteAdmin(user) ? users.filter(u => u.status === 'pending-board').length : 0),
        boardRequestCount: isSiteAdmin(user) ? users.filter(u => u.status === 'pending-board').length : 0,
        isSiteAdmin: isSiteAdmin(user),
        version: VERSION
      });
    }

    const me = authed(req);
    if (p.startsWith('/api/') || p.startsWith('/uploads/')) {
      if (!me) return json(res, 401, { error: 'Login required' });
    }
    const account = me ? accounts.find(a => a.id === me.accountId) : null;
    if ((p.startsWith('/api/') || p.startsWith('/uploads/')) && !account)
      return json(res, 401, { error: 'Login required' });
    let state = account ? loadBoard(account) : null;
    const save = () => { boards.set(account.id, state); saveBoard(account.id); };
    const myUploads = account ? uploadsDir(account.id) : UPLOADS;
    if (account) fs.mkdirSync(myUploads, { recursive: true });

    // My color scheme (per user login; null = board default)
    if (p === '/api/me/theme' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      if (b.theme === null || b.theme === '') me.theme = null;
      else if (THEMES.includes(b.theme)) me.theme = b.theme;
      else return json(res, 400, { error: 'Unknown color scheme.' });
      saveUsers();
      return json(res, 200, { ok: true, theme: me.theme });
    }
    // My name (first/last, shown in people lists and approvals)
    if (p === '/api/me/name' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const firstName = str(b.firstName, 60).trim();
      const lastName = str(b.lastName, 60).trim();
      if (!firstName) return json(res, 400, { error: 'Please enter your first name.' });
      me.firstName = firstName; me.lastName = lastName; saveUsers();
      return json(res, 200, { ok: true, user: publicUser(me, true) });
    }
    // Email myself a confirmation code for a sensitive change
    // (passcode change/removal, email change/removal).
    if (p === '/api/me/code/request' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const purpose = ['passcode', 'email-change'].includes(b.purpose) ? b.purpose : null;
      if (!purpose) return json(res, 400, { error: 'Unknown code purpose.' });
      if (!me.email) return json(res, 400, { error: 'No confirmed email on this login yet.' });
      if (!mailConfigured()) return json(res, 503, { error: 'Email sending is not set up yet. Confirm with your current passcode instead.' });
      if (emailRequestThrottled(req, me.email))
        return json(res, 429, { error: 'Too many code requests — wait a few minutes and try again.' });
      noteEmailRequest(req, me.email);
      const code = issueEmailCode(me, purpose, me.email);
      const mail = codeEmail(code, purpose);
      try { await sendMail(me.email, mail.subject, mail.text, mail.html); }
      catch (e) { console.error('confirm code send failed:', e.message); return json(res, 502, { error: 'The code could not be sent. Try again in a few minutes.' }); }
      return json(res, 200, { ok: true, message: 'Code sent to ' + me.email + '.' });
    }
    // My passcode. First-time setup needs only this signed-in session (the
    // emailed welcome code / legacy login just proved who you are).
    // Changing or removing an existing passcode needs the current passcode,
    // an emailed code, or a legacy password. Setting one erases any legacy
    // password — from then on it is email code or passcode.
    if (p === '/api/me/passcode' && (req.method === 'POST' || req.method === 'DELETE')) {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      if (req.method === 'DELETE') {
        if (!me.passcodeHash) return json(res, 200, { ok: true, hasPasscode: false });
        if (!me.email && !me.passHash)
          return json(res, 400, { error: 'This passcode is your only way to log in. Add and confirm an email first, then you can remove it.' });
        if (!confirmSensitive(me, b, 'passcode'))
          return json(res, 401, { error: 'Confirm with your current passcode or a code emailed to you — passcode not removed.' });
        delete me.passcodeHash; me.needsPasscodeSetup = true; saveUsers();
        return json(res, 200, { ok: true, hasPasscode: false, user: publicUser(me, true) });
      }
      const passcode = String(b.passcode || '');
      if (!/^\d{4,6}$/.test(passcode)) return json(res, 400, { error: 'Passcode needs 4 to 6 digits.' });
      if (me.passcodeHash && !confirmSensitive(me, b, 'passcode'))
        return json(res, 401, { error: 'Confirm with your current passcode or a code emailed to you — passcode not changed.' });
      me.passcodeHash = hashPassword(passcode);
      me.needsPasscodeSetup = false;
      delete me.passHash; // password era over for this user
      saveUsers();
      return json(res, 200, { ok: true, hasPasscode: true, user: publicUser(me, true) });
    }
    // My email for email-code login (add/change/remove + confirmation code).
    // Adding your first email needs only this signed-in session, then the
    // confirmation code proves the address; confirming erases any legacy
    // password. Changing/removing a confirmed email needs the current
    // passcode, a code sent to the current email, or a legacy password.
    if (p === '/api/me/email' && (req.method === 'POST' || req.method === 'DELETE')) {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      if (req.method === 'DELETE') {
        if (me.email) {
          if (!me.passcodeHash && !me.passHash)
            return json(res, 400, { error: 'This email is your only way to log in. Create a passcode first, then you can remove it.' });
          if (!confirmSensitive(me, b, 'email-change'))
            return json(res, 401, { error: 'Confirm with your passcode or a code emailed to your current address — email not removed.' });
        }
        delete me.email; delete me.pendingEmail; delete me.emailCode; saveUsers();
        return json(res, 200, { ok: true, email: null, pendingEmail: null, user: publicUser(me, true) });
      }
      const email = cleanEmail(b.email);
      if (!email) return json(res, 400, { error: 'That does not look like an email address.' });
      if (users.some(u => u.id !== me.id && (u.email === email || u.pendingEmail === email)))
        return json(res, 409, { error: 'That email is already used by another login on this app.' });
      if (me.email === email) return json(res, 200, { ok: true, email, pendingEmail: null, mailConfigured: mailConfigured() });
      if (me.email && !confirmSensitive(me, b, 'email-change'))
        return json(res, 401, { error: 'Confirm with your passcode or a code emailed to your current address — email not changed.' });
      me.pendingEmail = email;
      if (!mailConfigured()) {
        // Saved as unconfirmed; confirm later once mail is set up (Resend
        // button in Settings). Email-code login stays off until confirmed.
        delete me.emailCode; saveUsers();
        return json(res, 200, { ok: true, email: me.email || null, pendingEmail: email, mailConfigured: false,
          message: 'Email saved, but email sending is not set up yet, so it cannot be confirmed or used for login until the mail settings are added.' });
      }
      const code = issueEmailCode(me, 'confirm', email); // also saves pendingEmail
      const mail = codeEmail(code, 'confirm');
      try { await sendMail(email, mail.subject, mail.text, mail.html); }
      catch (e) {
        console.error('confirm code send failed:', e.message);
        return json(res, 502, { error: 'Saved, but the confirmation code could not be sent. Check the address and use "Resend code", or ask the site admin to check the mail settings.', pendingEmail: email });
      }
      return json(res, 200, { ok: true, email: me.email || null, pendingEmail: email, mailConfigured: true,
        message: 'Confirmation code sent to ' + email + '. Enter it below to turn on email login.' });
    }
    if (p === '/api/me/email/resend' && req.method === 'POST') {
      if (!me.pendingEmail) return json(res, 400, { error: 'No email is waiting for confirmation.' });
      if (!mailConfigured())
        return json(res, 503, { error: 'Email sending is not set up on this board yet. The owner needs to add the mail settings (RESEND_API_KEY and EMAIL_FROM) first.' });
      if (emailRequestThrottled(req, me.pendingEmail))
        return json(res, 429, { error: 'Too many code requests — wait a few minutes and try again.' });
      noteEmailRequest(req, me.pendingEmail);
      const code = issueEmailCode(me, 'confirm', me.pendingEmail);
      const mail = codeEmail(code, 'confirm');
      try { await sendMail(me.pendingEmail, mail.subject, mail.text, mail.html); }
      catch (e) { console.error('confirm code send failed:', e.message); return json(res, 502, { error: 'The confirmation code could not be sent. Try again in a few minutes.' }); }
      return json(res, 200, { ok: true, message: 'Confirmation code sent to ' + me.pendingEmail + '.' });
    }
    if (p === '/api/me/email/confirm' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      if (!me.pendingEmail) return json(res, 400, { error: 'No email is waiting for confirmation.' });
      if (!verifyEmailCode(me, 'confirm', me.pendingEmail, b.code))
        return json(res, 401, { error: 'That code is not right or has expired. Use "Resend code" for a fresh one.' });
      me.email = me.pendingEmail; delete me.pendingEmail;
      delete me.passHash; // confirmed email replaces the old password
      saveUsers();
      return json(res, 200, { ok: true, email: me.email, pendingEmail: null, user: publicUser(me, true) });
    }
    // Board requests: site admin approves new boards. Approving creates the
    // board (demo-seeded, named by the requester), makes them its owner, and
    // emails a one-time login code; first login prompts passcode setup.
    if (p.startsWith('/api/board-requests')) {
      if (!isSiteAdmin(me)) return json(res, 403, { error: 'Site admin only' });
      if (p === '/api/board-requests' && req.method === 'GET') {
        return json(res, 200, {
          mailConfigured: mailConfigured(),
          requests: users.filter(u => u.status === 'pending-board').map(u => ({
            id: u.id, firstName: u.firstName || '', lastName: u.lastName || '', name: displayName(u),
            email: u.email, boardName: (u.boardRequest && u.boardRequest.name) || '',
            createdAt: u.createdAt
          })),
          owners: accounts.map(a => {
            const o = users.find(u => u.id === a.ownerId);
            return o ? { id: o.id, name: displayName(o), email: o.email || null, boardName: a.name } : null;
          }).filter(Boolean)
        });
      }
      const brm = p.match(/^\/api\/board-requests\/([a-f0-9]+)\/approve$/);
      if (brm && req.method === 'POST') {
        const target = users.find(u => u.id === brm[1] && u.status === 'pending-board');
        if (!target) return json(res, 404, { error: 'Not found' });
        const account = { id: id(), name: (target.boardRequest && target.boardRequest.name) || 'Our Family',
          ownerId: target.id, inviteCode: inviteCode(), createdAt: new Date().toISOString() };
        target.accountId = account.id; target.role = 'owner'; target.status = 'approved';
        target.needsPasscodeSetup = true; delete target.boardRequest;
        accounts.push(account); saveUsers();
        loadBoard(account);
        const emailed = await sendWelcomeCode(target);
        return json(res, 200, { ok: true, emailed, mailConfigured: mailConfigured(),
          message: emailed
            ? 'Approved — board "' + account.name + '" created and a login code emailed to ' + target.email + '.'
            : 'Approved — board "' + account.name + '" created, but the login code could not be emailed' +
              (mailConfigured() ? ' (sending failed — use Resend login code).' : ' because email sending is not set up yet (RESEND_API_KEY + EMAIL_FROM). They can use "Email me a code" once mail is on, or you can resend from here.') });
      }
      const brd = p.match(/^\/api\/board-requests\/([a-f0-9]+)$/);
      if (brd && req.method === 'DELETE') {
        const target = users.find(u => u.id === brd[1] && u.status === 'pending-board');
        if (!target) return json(res, 404, { error: 'Not found' });
        users = users.filter(u => u.id !== target.id); saveUsers();
        return json(res, 200, { ok: true });
      }
      const brr = p.match(/^\/api\/board-requests\/owners\/([a-f0-9]+)\/resend-code$/);
      if (brr && req.method === 'POST') {
        const target = users.find(u => u.id === brr[1] && u.role === 'owner' && u.status === 'approved');
        if (!target) return json(res, 404, { error: 'Not found' });
        if (!mailConfigured()) return json(res, 503, { error: 'Email sending is not set up yet (RESEND_API_KEY + EMAIL_FROM).' });
        if (!target.email) return json(res, 400, { error: 'That owner has no email on their login yet.' });
        const emailed = await sendWelcomeCode(target);
        if (!emailed) return json(res, 502, { error: 'The login code could not be sent. Try again in a few minutes.' });
        return json(res, 200, { ok: true, emailed: true, message: 'Login code emailed to ' + target.email + '.' });
      }
      return json(res, 404, { error: 'Not found' });
    }

    // Google Calendar import (board owner only; secret URL never leaves server)
    if (p.startsWith('/api/google/')) {
      if (me.role !== 'owner') return json(res, 403, { error: 'Board owner only' });
      const status = () => ({
        connected: !!(account.google && account.google.url),
        lastSync: (account.google && account.google.lastSync) || null,
        count: (account.google && account.google.count) || 0
      });
      if (p === '/api/google/status' && req.method === 'GET') return json(res, 200, status());
      if (p === '/api/google/connect' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        const url = validateGoogleUrl(b.url);
        if (!url) return json(res, 400, { error: 'That does not look like a Google Calendar secret iCal address. It should start with https://calendar.google.com/ — copy it from Google Calendar Settings, Integrate calendar, "Secret address in iCal format".' });
        const prevGoogle = account.google;
        account.google = { url, lastSync: null, count: 0 };
        try {
          const count = await syncGoogle(account, state);
          saveUsers(); save();
          return json(res, 200, Object.assign({ ok: true, imported: count }, status()));
        } catch (e) {
          account.google = prevGoogle; // keep any previous working connection
          return json(res, 502, { error: e.message });
        }
      }
      if (p === '/api/google/sync' && req.method === 'POST') {
        if (!account.google || !account.google.url) return json(res, 400, { error: 'Google Calendar is not connected yet. Paste the secret iCal address first.' });
        try {
          const count = await syncGoogle(account, state);
          saveUsers(); save();
          return json(res, 200, Object.assign({ ok: true, imported: count }, status()));
        } catch (e) { return json(res, 502, { error: e.message }); }
      }
      if (p === '/api/google/disconnect' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        delete account.google; saveUsers();
        let removed = 0;
        if (b.removeEvents) {
          const before = state.events.length;
          state.events = state.events.filter(e => e.source !== 'google');
          removed = before - state.events.length; save();
        }
        return json(res, 200, { ok: true, removed });
      }
      return json(res, 404, { error: 'Not found' });
    }

    // Owner: people, approvals & invite code for THIS account only
    if (p === '/api/users' && req.method === 'GET') {
      if (me.role !== 'owner') return json(res, 403, { error: 'Board owner only' });
      return json(res, 200, {
        users: accountUsers(account.id).map(publicUser),
        account: publicAccount(account), inviteCode: account.inviteCode,
        limit: MAX_USERS_PER_ACCOUNT
      });
    }
    if (p === '/api/account/invite/regenerate' && req.method === 'POST') {
      if (me.role !== 'owner') return json(res, 403, { error: 'Board owner only' });
      account.inviteCode = inviteCode(); saveUsers();
      return json(res, 200, { ok: true, inviteCode: account.inviteCode });
    }
    const pm2 = p.match(/^\/api\/users\/([a-f0-9]+)\/passcode\/remove$/);
    if (pm2 && req.method === 'POST') {
      if (me.role !== 'owner') return json(res, 403, { error: 'Board owner only' });
      const target = users.find(u => u.id === pm2[1] && u.accountId === account.id);
      if (!target) return json(res, 404, { error: 'Not found' });
      delete target.passcodeHash; target.needsPasscodeSetup = true; saveUsers();
      return json(res, 200, { ok: true });
    }
    const rsm = p.match(/^\/api\/users\/([a-f0-9]+)\/resend-code$/);
    if (rsm && req.method === 'POST') {
      if (me.role !== 'owner') return json(res, 403, { error: 'Board owner only' });
      const target = users.find(u => u.id === rsm[1] && u.accountId === account.id && u.status === 'approved');
      if (!target) return json(res, 404, { error: 'Not found' });
      if (!mailConfigured()) return json(res, 503, { error: 'Email sending is not set up yet (RESEND_API_KEY + EMAIL_FROM).' });
      if (!target.email) return json(res, 400, { error: 'That person has no email on their login yet.' });
      const emailed = await sendWelcomeCode(target);
      if (!emailed) return json(res, 502, { error: 'The login code could not be sent. Try again in a few minutes.' });
      return json(res, 200, { ok: true, emailed: true, message: 'Login code emailed to ' + target.email + '.' });
    }
    const um = p.match(/^\/api\/users\/([a-f0-9]+)(\/approve)?$/);
    if (um && (req.method === 'POST' || req.method === 'DELETE')) {
      if (me.role !== 'owner') return json(res, 403, { error: 'Board owner only' });
      const target = users.find(u => u.id === um[1] && u.accountId === account.id);
      if (!target) return json(res, 404, { error: 'Not found' });
      if (um[2] && req.method === 'POST') {
        if (accountUsers(account.id).filter(u => u.status === 'approved').length >= MAX_USERS_PER_ACCOUNT)
          return json(res, 409, { error: 'This board already has ' + MAX_USERS_PER_ACCOUNT + ' approved users.' });
        target.status = 'approved';
        if (!target.passcodeHash) target.needsPasscodeSetup = true;
        saveUsers();
        const emailed = target.email ? await sendWelcomeCode(target) : false;
        return json(res, 200, { ok: true, user: publicUser(target), emailed, mailConfigured: mailConfigured(),
          message: emailed
            ? 'Approved — a login code was emailed to ' + target.email + '.'
            : 'Approved. ' + (target.email
              ? (mailConfigured() ? 'The login code could not be emailed — use Resend login code.' : 'Email sending is not set up yet, so no code was emailed; they can use "Email me a code" once mail is on.')
              : 'They have no email on their login yet.') });
      }
      if (req.method === 'DELETE') {
        if (target.id === me.id) return json(res, 400, { error: 'You cannot remove your own account.' });
        users = users.filter(u => u.id !== target.id); saveUsers();
        return json(res, 200, { ok: true });
      }
    }

    if (p === '/api/state' && req.method === 'GET') return json(res, 200, state);

    // Generic collection CRUD: members, events, chores, lists
    const coll = { members: 1, events: 1, chores: 1, lists: 1 };
    const m = p.match(/^\/api\/(members|events|chores|lists)(?:\/([a-f0-9]+))?$/);
    if (m && coll[m[1]]) {
      const key = m[1], itemId = m[2];
      if (req.method === 'POST' && !itemId) {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        let item = null;
        if (key === 'members') { if (str(b.name, 60).trim()) item = { id: id(), name: str(b.name, 60).trim(), color: /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#2e86ab' }; }
        else if (key === 'events') item = cleanEvent(state, b);
        else if (key === 'chores') item = cleanChore(state, b);
        else if (key === 'lists') { if (str(b.name, 80).trim()) item = { id: id(), name: str(b.name, 80).trim(), items: [] }; }
        if (!item) return json(res, 400, { error: 'Invalid ' + key.slice(0, -1) });
        state[key].push(item); save(); return json(res, 201, item);
      }
      const idx = state[key].findIndex(x => x.id === itemId);
      if (idx < 0) return json(res, 404, { error: 'Not found' });
      if (req.method === 'PUT') {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        let item = null;
        if (key === 'members') { if (str(b.name, 60).trim()) item = { id: itemId, name: str(b.name, 60).trim(), color: /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : state.members[idx].color }; }
        else if (key === 'events') item = cleanEvent(state, b, state.events[idx]);
        else if (key === 'chores') item = cleanChore(state, b, state.chores[idx]);
        else if (key === 'lists') {
          const items = Array.isArray(b.items) ? b.items.filter(i => str(i.text, 300).trim()).map(i => ({ id: /^[a-f0-9]+$/.test(i.id || '') ? i.id : id(), text: str(i.text, 300).trim(), done: !!i.done })) : state.lists[idx].items;
          item = { id: itemId, name: str(b.name, 80).trim() || state.lists[idx].name, items };
        }
        if (!item) return json(res, 400, { error: 'Invalid' });
        state[key][idx] = item; save(); return json(res, 200, item);
      }
      if (req.method === 'DELETE') {
        state[key].splice(idx, 1);
        if (key === 'members') { // detach from events/chores, keep the records
          state.events.forEach(e => { e.memberIds = e.memberIds.filter(x => x !== itemId); });
          state.chores.forEach(c => { if (c.memberId === itemId) c.memberId = null; });
        }
        if (key === 'chores') Object.keys(state.choreDone).forEach(k => { if (k.startsWith(itemId + '|')) delete state.choreDone[k]; });
        save(); return json(res, 200, { ok: true });
      }
    }

    if (p === '/api/chores/toggle' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      if (!state.chores.some(c => c.id === b.choreId) || !isDate(b.date)) return json(res, 400, { error: 'Invalid' });
      const k = b.choreId + '|' + b.date;
      if (state.choreDone[k]) delete state.choreDone[k]; else state.choreDone[k] = true;
      save(); return json(res, 200, { done: !!state.choreDone[k] });
    }

    if (p === '/api/meals' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      if (!isDate(b.date)) return json(res, 400, { error: 'Invalid date' });
      const meal = { breakfast: str(b.breakfast, 200), lunch: str(b.lunch, 200), dinner: str(b.dinner, 200) };
      if (meal.breakfast || meal.lunch || meal.dinner) state.meals[b.date] = meal; else delete state.meals[b.date];
      save(); return json(res, 200, { ok: true });
    }

    if (p === '/api/settings' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const s = state.settings;
      if (str(b.familyName, 80).trim()) { s.familyName = str(b.familyName, 80).trim(); account.name = s.familyName; saveUsers(); }
      if (['sunday', 'monday'].includes(b.weekStart)) s.weekStart = b.weekStart;
      if (me.role === 'owner' && THEMES.includes(b.theme)) s.theme = b.theme; // board default: owner only
      if (Number.isFinite(b.idleMinutes)) s.idleMinutes = Math.max(0, Math.min(120, Math.round(b.idleMinutes)));
      if (typeof b.weatherPlace === 'string') {
        s.weatherPlace = str(b.weatherPlace, 120);
        s.weatherLat = Number.isFinite(b.weatherLat) ? b.weatherLat : null;
        s.weatherLon = Number.isFinite(b.weatherLon) ? b.weatherLon : null;
      }
      save(); return json(res, 200, s);
    }

    if (p === '/api/photos' && req.method === 'POST') {
      let buf;
      try { buf = await readBody(req, MAX_PHOTO_BYTES); }
      catch (e) {
        if (e.message === 'too large') return json(res, 413, { error: 'That photo is over 5 MB, the biggest size allowed. Try a smaller copy.' });
        throw e;
      }
      // Boards already over the limit keep their photos; new uploads are
      // blocked until enough are deleted to get under it. Nothing is deleted.
      if (state.photos.length >= MAX_PHOTOS_PER_BOARD)
        return json(res, 409, { error: 'This board already has ' + state.photos.length + ' photos (the limit is 20). Delete a photo first, then add this one.' });
      const ext = photoKind(buf);
      if (!ext) return json(res, 400, { error: 'not a JPG, PNG, WebP or GIF photo' });
      const filename = id() + ext;
      fs.writeFileSync(path.join(myUploads, filename), buf);
      const folderId = state.photoFolders.some(f => f.id === url.searchParams.get('folderId'))
        ? url.searchParams.get('folderId') : null;
      const order = state.photos.reduce((mx, p) => Math.max(mx, p.order || 0), -1) + 1;
      const photo = { id: id(), filename, name: str(url.searchParams.get('name') || 'Photo', 120), folderId, order };
      state.photos.push(photo); save(); return json(res, 201, photo);
    }
    // Photo folders
    if (p === '/api/photo-folders' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const name = str(b.name, 60).trim();
      if (!name) return json(res, 400, { error: 'Give the folder a name.' });
      if (state.photoFolders.some(f => f.name.toLowerCase() === name.toLowerCase()))
        return json(res, 409, { error: 'A folder with that name already exists.' });
      const folder = { id: id(), name };
      state.photoFolders.push(folder); save();
      return json(res, 201, folder);
    }
    const fm = p.match(/^\/api\/photo-folders\/([a-f0-9]+)$/);
    if (fm && (req.method === 'PUT' || req.method === 'DELETE')) {
      const folder = state.photoFolders.find(f => f.id === fm[1]);
      if (!folder) return json(res, 404, { error: 'Not found' });
      if (req.method === 'PUT') {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        const name = str(b.name, 60).trim();
        if (!name) return json(res, 400, { error: 'Give the folder a name.' });
        if (state.photoFolders.some(f => f.id !== folder.id && f.name.toLowerCase() === name.toLowerCase()))
          return json(res, 409, { error: 'A folder with that name already exists.' });
        folder.name = name; save();
        return json(res, 200, folder);
      }
      // Deleting a folder never deletes photos: they move to Unfiled.
      state.photos.forEach(ph => { if (ph.folderId === folder.id) ph.folderId = null; });
      state.photoFolders = state.photoFolders.filter(f => f.id !== folder.id);
      save();
      return json(res, 200, { ok: true });
    }
    if (p === '/api/photos/reorder' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const ids = Array.isArray(b.ids) ? b.ids : [];
      if (!ids.length || ids.some(x => !state.photos.some(ph => ph.id === x)))
        return json(res, 400, { error: 'Invalid photo order.' });
      ids.forEach((pid, i) => { state.photos.find(ph => ph.id === pid).order = i; });
      save();
      return json(res, 200, { ok: true });
    }
    const pm = p.match(/^\/api\/photos\/([a-f0-9]+)$/);
    if (pm && req.method === 'PUT') {
      const photo = state.photos.find(x => x.id === pm[1]);
      if (!photo) return json(res, 404, { error: 'Not found' });
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      if (b.folderId !== null && !state.photoFolders.some(f => f.id === b.folderId))
        return json(res, 400, { error: 'That folder does not exist.' });
      photo.folderId = b.folderId;
      photo.order = state.photos.reduce((mx, ph) => Math.max(mx, ph.order || 0), -1) + 1;
      save();
      return json(res, 200, photo);
    }
    if (pm && req.method === 'DELETE') {
      const i = state.photos.findIndex(x => x.id === pm[1]);
      if (i < 0) return json(res, 404, { error: 'Not found' });
      try { fs.unlinkSync(path.join(myUploads, state.photos[i].filename)); } catch (_) { /* already gone */ }
      state.photos.splice(i, 1); save(); return json(res, 200, { ok: true });
    }
    if (p.startsWith('/uploads/')) {
      const name = path.basename(p);
      const file = path.join(myUploads, name);
      if (!state.photos.some(x => x.filename === name) || !fs.existsSync(file)) return json(res, 404, { error: 'Not found' });
      return send(res, 200, fs.readFileSync(file), MIME[path.extname(name)] || 'application/octet-stream', { 'Cache-Control': 'private, max-age=86400' });
    }

    if (p === '/api/export.ics') return send(res, 200, Logic.eventsToICS(state.events), 'text/calendar; charset=utf-8', { 'Content-Disposition': 'attachment; filename="familyboard.ics"' });
    if (p === '/api/import.ics' && req.method === 'POST') {
      const text = (await readBody(req, 4 * 1024 * 1024)).toString('utf8');
      const imported = Logic.parseICS(text).map(e => cleanEvent(state, e)).filter(Boolean);
      state.events.push(...imported); save();
      return json(res, 200, { imported: imported.length });
    }
    if (p === '/api/export.json') return send(res, 200, JSON.stringify(state, null, 2), 'application/json', { 'Content-Disposition': 'attachment; filename="familyboard-backup.json"' });
    if (p === '/api/import.json' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 8 * 1024 * 1024)).toString() || '{}');
      if (!b || !Array.isArray(b.members) || !Array.isArray(b.events)) return json(res, 400, { error: 'Not a FamilyBoard backup' });
      const base = blankState();
      state = Object.assign(base, b);
      state.settings = Object.assign(base.settings, b.settings || {});
      state.demo = !!b.demo; state = normalizeState(state); save();
      return json(res, 200, { ok: true });
    }
    if (p === '/api/demo/clear' && req.method === 'POST') {
      const keep = state.settings;
      state = blankState();
      state.settings = Object.assign(state.settings, { familyName: keep.familyName, weekStart: keep.weekStart, theme: keep.theme, idleMinutes: keep.idleMinutes });
      save(); return json(res, 200, { ok: true });
    }
    if (p === '/api/reset' && req.method === 'POST') {
      state.photos.forEach(ph => { try { fs.unlinkSync(path.join(myUploads, ph.filename)); } catch (_) { /* gone */ } });
      state = blankState(); state.settings.familyName = account.name; save(); return json(res, 200, { ok: true });
    }
    if (p.startsWith('/api/')) return json(res, 404, { error: 'Not found' });

    // Static files (SPA fallback to index.html)
    let file = path.join(PUBLIC, p === '/' ? 'index.html' : p);
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
    const ext = path.extname(file);
    return send(res, 200, fs.readFileSync(file), MIME[ext] || 'application/octet-stream',
      { 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, e.message === 'too large' ? 413 : 500, { error: e.message === 'too large' ? 'File too large' : 'Server error' });
  }
});
server.listen(PORT, () => console.log('FamilyBoard v' + VERSION + ' listening on :' + PORT + ' (data: ' + DATA_DIR + ', boards: ' + accounts.length + ', users: ' + users.length + ')'));
