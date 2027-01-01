// FamilyBoard — a Skylight-style family calendar for a wall tablet.
// Zero dependencies: Node built-ins only. Data lives in DATA_DIR (default /data).
'use strict';
const http = require('http');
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
const VERSION = '1.3.2';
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
    members: [], events: [], chores: [], choreDone: {}, lists: [], meals: {}, photos: []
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
// Multi-account: each account is a household board with up to 10 users. The
// person who creates an account is its owner and controls access: others
// register with the account's invite code and cannot log in until the owner
// approves them (Settings -> People & approvals). Usernames are unique
// across the whole app so login stays a simple username + password.
// Accounts/users live in users.json, separate from board state, so board
// backups/exports never contain password hashes.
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
const publicUser = u => ({ id: u.id, username: u.username, accountId: u.accountId, role: u.role, status: u.status, createdAt: u.createdAt });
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
function cleanAccount(b) {
  const username = typeof b.username === 'string' ? b.username.trim().slice(0, 30) : '';
  const password = typeof b.password === 'string' ? b.password : '';
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(username)) return { error: 'Username needs 3-30 letters, numbers, dots, dashes or underscores.' };
  if (password.length < 8) return { error: 'Password needs at least 8 characters.' };
  return { username, password };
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
    recurrence: { freq, until: freq !== 'none' && isDate(b.recurrence && b.recurrence.until) ? b.recurrence.until : null }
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
      const acct = cleanAccount(b);
      if (acct.error) { noteAuthFail(req); return json(res, 400, { error: acct.error }); }
      if (users.some(u => u.username.toLowerCase() === acct.username.toLowerCase())) { noteAuthFail(req); return json(res, 409, { error: 'That username is taken. Try logging in, or pick another.' }); }
      if (b.mode === 'join') {
        // Join an existing board with its invite code; owner must approve.
        const code = String(b.inviteCode || '').trim().toUpperCase();
        const account = accounts.find(a => a.inviteCode === code);
        if (!account) { noteAuthFail(req); return json(res, 404, { error: 'That invite code does not match any board. Check it with the board owner.' }); }
        if (accountUsers(account.id).length >= MAX_USERS_PER_ACCOUNT)
          return json(res, 409, { error: 'That board is full (' + MAX_USERS_PER_ACCOUNT + ' users). Ask the owner to remove someone first.' });
        const user = {
          id: id(), username: acct.username, passHash: hashPassword(acct.password),
          accountId: account.id, role: 'member', status: 'pending',
          createdAt: new Date().toISOString()
        };
        users.push(user); saveUsers();
        return json(res, 201, { ok: true, pending: true, accountName: account.name });
      }
      // Create a new account/board; the creator is its owner.
      const accountName = str(b.accountName, 80).trim();
      if (!accountName) { noteAuthFail(req); return json(res, 400, { error: 'Please name your board (e.g. The Johnsons).' }); }
      const account = { id: id(), name: accountName, ownerId: null, inviteCode: inviteCode(), createdAt: new Date().toISOString() };
      const user = {
        id: id(), username: acct.username, passHash: hashPassword(acct.password),
        accountId: account.id, role: 'owner', status: 'approved',
        createdAt: new Date().toISOString()
      };
      account.ownerId = user.id;
      accounts.push(account); users.push(user); saveUsers();
      // A pre-accounts board (v1.0-v1.1 data, no users yet) is adopted by the
      // first account created instead of seeding demo data over it.
      if (accounts.length === 1 && fs.existsSync(LEGACY_DB_FILE)) {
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
      return json(res, 201, { ok: true, owner: true, user: publicUser(user), account: publicAccount(account) }, { 'Set-Cookie': makeCookie(req, user) });
    }
    if (p === '/api/login' && req.method === 'POST') {
      if (throttled(req)) return json(res, 429, { error: 'Too many tries — wait a few minutes and try again.' });
      const b = JSON.parse((await readBody(req)).toString() || '{}');
      const username = String(b.username || '').trim().toLowerCase();
      const user = users.find(u => u.username.toLowerCase() === username);
      if (!user || !checkPassword(String(b.password || ''), user.passHash)) {
        noteAuthFail(req);
        return json(res, 401, { error: 'Username or password is not right — try again.' });
      }
      if (user.status !== 'approved')
        return json(res, 403, { error: 'You are registered but still waiting for the board owner to approve you. You can log in once they do.' });
      authFails.delete(clientIp(req));
      return json(res, 200, { ok: true, user: publicUser(user) }, { 'Set-Cookie': makeCookie(req, user) });
    }
    if (p === '/api/logout' && req.method === 'POST')
      return json(res, 200, { ok: true }, { 'Set-Cookie': 'fb_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
    if (p === '/api/me') {
      const user = authed(req);
      const account = user ? accounts.find(a => a.id === user.accountId) : null;
      return json(res, 200, {
        firstBoard: accounts.length === 0,
        user: user ? publicUser(user) : null,
        account: publicAccount(account),
        pendingCount: user && user.role === 'owner' ? accountUsers(user.accountId).filter(u => u.status === 'pending').length : 0,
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
    const um = p.match(/^\/api\/users\/([a-f0-9]+)(\/approve)?$/);
    if (um && (req.method === 'POST' || req.method === 'DELETE')) {
      if (me.role !== 'owner') return json(res, 403, { error: 'Board owner only' });
      const target = users.find(u => u.id === um[1] && u.accountId === account.id);
      if (!target) return json(res, 404, { error: 'Not found' });
      if (um[2] && req.method === 'POST') {
        if (accountUsers(account.id).filter(u => u.status === 'approved').length >= MAX_USERS_PER_ACCOUNT)
          return json(res, 409, { error: 'This board already has ' + MAX_USERS_PER_ACCOUNT + ' approved users.' });
        target.status = 'approved'; saveUsers();
        return json(res, 200, { ok: true, user: publicUser(target) });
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
      if (['light', 'dark', 'auto', 'skyblue', 'sunny', 'sunnysky', 'weather'].includes(b.theme)) s.theme = b.theme;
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
      const photo = { id: id(), filename, name: str(url.searchParams.get('name') || 'Photo', 120) };
      state.photos.push(photo); save(); return json(res, 201, photo);
    }
    const pm = p.match(/^\/api\/photos\/([a-f0-9]+)$/);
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
      state.demo = !!b.demo; state.version = VERSION; save();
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
