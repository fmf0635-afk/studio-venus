#!/usr/bin/env node
'use strict';
/*
 * استوديو التصوير — خادم محلي على جهاز الاستوديو.
 * لا يحتاج أي تثبيت: node.exe مرفق معه. لا يتصل بالإنترنت.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PUB = fs.existsSync(path.join(ROOT, 'public')) ? path.join(ROOT, 'public') : ROOT;
const DATA = path.join(ROOT, 'data');
const SUBDIRS = ['photos', 'masks', 'sheets'];
const APP_NAME = 'Studio Venus';
const VERSION = '1.0.0';
const MAX_BODY = 80 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8'
};

function ensureDirs() {
  if (!fs.existsSync(DATA)) fs.mkdirSync(DATA, { recursive: true });
  for (const d of SUBDIRS) {
    const p = path.join(DATA, d);
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  }
}

const STATE_FILE = path.join(DATA, 'state.json');
let state = { settings: {}, logo: null, photos: [], sheets: [] };
function loadState() {
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const j = JSON.parse(raw);
    state = {
      settings: j.settings || {},
      logo: j.logo || null,
      photos: Array.isArray(j.photos) ? j.photos : [],
      sheets: Array.isArray(j.sheets) ? j.sheets : []
    };
  } catch (e) { state = { settings: {}, logo: null, photos: [], sheets: [] }; }
}
let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const tmp = STATE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
      fs.renameSync(tmp, STATE_FILE);
    } catch (e) { console.error('state save failed', e.message); }
  }, 120);
}

function sniffExt(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return '.jpg';
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return '.png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  return null;
}
function json(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store' });
  res.end(b);
}
function readJson(req) {
  return new Promise((resolve) => {
    let chunks = [], len = 0;
    req.on('data', c => { len += c.length; if (len > 2 * 1024 * 1024) { req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
function saveStream(req, dest) {
  return new Promise((resolve, reject) => {
    const tmp = dest + '.part';
    const out = fs.createWriteStream(tmp);
    let len = 0;
    req.on('data', c => { len += c.length; if (len > MAX_BODY) { req.destroy(); reject(new Error('too large')); } });
    req.pipe(out);
    out.on('finish', () => { try { fs.renameSync(tmp, dest); resolve(len); } catch (e) { reject(e); } });
    out.on('error', reject);
    req.on('error', reject);
  });
}
function saveBuffer(buf, dest) {
  const tmp = dest + '.part';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, dest);
}

function lanAddresses() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const a of ifs[name] || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ iface: name, ip: a.address });
    }
  }
  return out;
}

function photoUrl(p) { return '/media/photos/' + p.id + p.ext; }
function stateForClient() {
  return {
    app: APP_NAME, version: VERSION,
    settings: state.settings || {},
    logo: state.logo ? { url: '/media/logo' + state.logo.ext } : null,
    photos: state.photos.map(p => ({
      id: p.id, name: p.name || '', url: photoUrl(p), addedAt: p.addedAt,
      edit: p.edit || null, hasMask: !!p.hasMask
    })),
    sheets: (state.sheets || []).slice().reverse().map(s => ({
      id: s.id, name: s.name, kind: s.kind, at: s.at, size: s.size, url: '/media/sheets/' + s.file
    }))
  };
}

function sendFile(res, filePath, cache) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const etag = '"' + st.size.toString(16) + '-' + st.mtimeMs.toString(16) + '"';
    if (res.req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return; }
    res.writeHead(200, {
      'Content-Type': type, 'Content-Length': st.size,
      'Cache-Control': cache || 'no-cache', 'ETag': etag
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // api, ...
  const method = req.method;
  const p1 = parts[1], p2 = parts[2], p3 = parts[3];

  if (p1 === 'info' && method === 'GET') {
    const port = server.address().port;
    const addrs = lanAddresses();
    return json(res, 200, {
      app: APP_NAME, version: VERSION, port,
      addresses: addrs.map(a => ({ iface: a.iface, ip: a.ip, url: 'http://' + a.ip + ':' + port + '/' })),
      local: 'http://localhost:' + port + '/',
      hostname: os.hostname(),
      platform: process.platform
    });
  }
  if (p1 === 'state' && method === 'GET') return json(res, 200, stateForClient());

  if (p1 === 'settings' && (method === 'PUT' || method === 'POST')) {
    const body = await readJson(req);
    state.settings = Object.assign({}, state.settings, body || {});
    saveState();
    return json(res, 200, { ok: true });
  }

  if (p1 === 'photos' && method === 'POST') {
    const name = url.searchParams.get('name') || 'photo';
    const id = crypto.randomBytes(8).toString('hex');
    const tmp = path.join(DATA, 'photos', id + '.upload');
    await saveStream(req, tmp);
    const fd = fs.openSync(tmp, 'r');
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);
    const ext = sniffExt(head);
    if (!ext) { try { fs.unlinkSync(tmp); } catch (e) {} return json(res, 400, { error: 'unsupported image type' }); }
    const final = path.join(DATA, 'photos', id + ext);
    fs.renameSync(tmp, final);
    const rec = { id, ext, name, addedAt: Date.now(), edit: null, hasMask: false };
    state.photos.push(rec);
    saveState();
    return json(res, 200, { id, url: photoUrl(rec) });
  }

  if (p1 === 'photos' && p2 && !p3 && method === 'DELETE') {
    const i = state.photos.findIndex(x => x.id === p2);
    if (i >= 0) {
      const rec = state.photos[i];
      try { fs.unlinkSync(path.join(DATA, 'photos', rec.id + rec.ext)); } catch (e) {}
      try { fs.unlinkSync(path.join(DATA, 'masks', rec.id + '.png')); } catch (e) {}
      state.photos.splice(i, 1);
      saveState();
    }
    return json(res, 200, { ok: true });
  }

  if (p1 === 'photos' && p3 === 'edit' && method === 'PUT') {
    const rec = state.photos.find(x => x.id === p2);
    if (!rec) return json(res, 404, { error: 'no photo' });
    const body = await readJson(req);
    rec.edit = body && typeof body === 'object' ? body : null;
    saveState();
    return json(res, 200, { ok: true });
  }

  if (p1 === 'photos' && p3 === 'mask' && method === 'PUT') {
    const rec = state.photos.find(x => x.id === p2);
    if (!rec) return json(res, 404, { error: 'no photo' });
    const dest = path.join(DATA, 'masks', rec.id + '.png');
    await saveStream(req, dest);
    rec.hasMask = true;
    saveState();
    return json(res, 200, { ok: true });
  }
  if (p1 === 'photos' && p3 === 'mask' && method === 'DELETE') {
    const rec = state.photos.find(x => x.id === p2);
    if (rec) {
      rec.hasMask = false;
      try { fs.unlinkSync(path.join(DATA, 'masks', rec.id + '.png')); } catch (e) {}
      saveState();
    }
    return json(res, 200, { ok: true });
  }

  if (p1 === 'logo' && method === 'POST') {
    const tmp = path.join(DATA, 'logo.upload');
    await saveStream(req, tmp);
    const fd = fs.openSync(tmp, 'r');
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);
    const ext = sniffExt(head);
    if (!ext) { try { fs.unlinkSync(tmp); } catch (e) {} return json(res, 400, { error: 'unsupported image type' }); }
    for (const old of ['.png', '.jpg', '.webp']) { try { fs.unlinkSync(path.join(DATA, 'logo' + old)); } catch (e) {} }
    fs.renameSync(tmp, path.join(DATA, 'logo' + ext));
    state.logo = { ext, at: Date.now() };
    saveState();
    return json(res, 200, { url: '/media/logo' + ext });
  }
  if (p1 === 'logo' && method === 'DELETE') {
    for (const old of ['.png', '.jpg', '.webp']) { try { fs.unlinkSync(path.join(DATA, 'logo' + old)); } catch (e) {} }
    state.logo = null; saveState();
    return json(res, 200, { ok: true });
  }

  if (p1 === 'sheets' && method === 'POST') {
    const kind = (url.searchParams.get('kind') || 'png').toLowerCase() === 'pdf' ? 'pdf' : 'png';
    const name = (url.searchParams.get('name') || 'sheet').replace(/[^\w\u0600-\u06FF.-]+/g, '-').slice(0, 60);
    const id = crypto.randomBytes(6).toString('hex');
    const file = name + '-' + id + '.' + kind;
    const dest = path.join(DATA, 'sheets', file);
    await saveStream(req, dest);
    const st = fs.statSync(dest);
    state.sheets.push({ id, file, name, kind, at: Date.now(), size: st.size });
    if (state.sheets.length > 200) {
      const drop = state.sheets.splice(0, state.sheets.length - 200);
      for (const d of drop) { try { fs.unlinkSync(path.join(DATA, 'sheets', d.file)); } catch (e) {} }
    }
    saveState();
    return json(res, 200, { id, url: '/media/sheets/' + file });
  }
  if (p1 === 'sheets' && p2 && method === 'DELETE') {
    const i = state.sheets.findIndex(x => x.id === p2);
    if (i >= 0) {
      try { fs.unlinkSync(path.join(DATA, 'sheets', state.sheets[i].file)); } catch (e) {}
      state.sheets.splice(i, 1); saveState();
    }
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: 'unknown api' });
}

function handleMedia(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // media, kind, file
  const kind = parts[1], file = parts[2];
  if (kind && /^logo\.(png|jpg|webp)$/.test(kind)) return sendFile(res, path.join(DATA, kind), 'no-cache');
  if (!file || file.indexOf('..') >= 0) { res.writeHead(400); res.end('bad'); return; }
  if (kind === 'photos' || kind === 'sheets' || kind === 'masks') {
    return sendFile(res, path.join(DATA, kind, file), 'private, max-age=300');
  }
  if (kind === 'logo') return sendFile(res, path.join(DATA, file), 'no-cache');
  res.writeHead(404); res.end('not found');
}

function handleStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  if (rel.indexOf('..') >= 0) { res.writeHead(400); res.end('bad'); return; }
  const file = path.join(PUB, rel);
  if (!file.startsWith(PUB)) { res.writeHead(400); res.end('bad'); return; }
  sendFile(res, file, /index\.html$/.test(file) ? 'no-cache' : 'public, max-age=3600');
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); res.end(); return; }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (process.env.LOG) console.log('[req]', req.method, url.pathname + (url.search||''));
  try {
    if (url.pathname.startsWith('/api/')) { handleApi(req, res, url).catch(e => json(res, 500, { error: e.message })); return; }
    if (url.pathname.startsWith('/media/')) { handleMedia(req, res, url); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    handleStatic(req, res, url);
  } catch (e) {
    try { json(res, 500, { error: e.message }); } catch (x) {}
  }
});

/* ---------- تشغيل ---------- */
function qrText(text) {
  try {
    const qrcode = require('./public/qrcode.js');
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const pad = 2;
    let out = [];
    for (let r = -pad; r < n + pad; r++) {
      let line = '';
      for (let c = -pad; c < n + pad; c++) {
        const dark = (r >= 0 && c >= 0 && r < n && c < n) && qr.isDark(r, c);
        line += dark ? '██' : '  ';
      }
      out.push(line);
    }
    return out.join('\n');
  } catch (e) { return ''; }
}

function primaryUrl(port) {
  const addrs = lanAddresses();
  const pref = addrs.find(a => /^192\.168\./.test(a.ip)) || addrs.find(a => /^10\./.test(a.ip)) ||
               addrs.find(a => /^172\.(1[6-9]|2\d|3[01])\./.test(a.ip)) || addrs[0];
  return pref ? 'http://' + pref.ip + ':' + port + '/' : null;
}

function banner(port) {
  const lan = primaryUrl(port);
  const lines = [];
  lines.push('');
  lines.push('  ==================================================');
  lines.push('   Studio Venus  -  استوديو التصوير');
  lines.push('   Server is running / البرنامج يعمل الآن');
  lines.push('  ==================================================');
  lines.push('');
  if (lan) {
    lines.push('   From the phone (same Wi-Fi) / من الهاتف على نفس الواي فاي:');
    lines.push('');
    lines.push('        ' + lan);
    lines.push('');
    lines.push(qrText(lan));
    lines.push('');
  } else {
    lines.push('   !! No network connection found.');
    lines.push('   !! لا يوجد اتصال شبكة. وصّل الجهاز بالواي فاي ثم أعد التشغيل.');
    lines.push('');
  }
  lines.push('   On this PC / على هذا الجهاز: http://localhost:' + port + '/');
  lines.push('');
  lines.push('   Photos are saved in the "data" folder next to this program.');
  lines.push('   الصور تُحفظ في مجلد data ولا تخرج من شبكتك.');
  lines.push('');
  lines.push('   Phone cannot open it? Allow the app in Windows Firewall once:');
  lines.push('   اسمح للبرنامج في جدار الحماية (Windows Defender Firewall > Allow an app).');
  lines.push('');
  lines.push('   To stop: close this window. / للإيقاف: أغلق هذه النافذة.');
  lines.push('');
  return lines.join('\n');
}

function openBrowser(url) {
  try {
    if (process.env.NO_OPEN) return;
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch (e) {}
}

/* إعداد لمرة واحدة على ويندوز: السماح للجوال بالاتصال + التشغيل التلقائي بعد إعادة التشغيل */
function windowsSetup() {
  if (process.platform !== 'win32') return;
  const marker = path.join(DATA, '.setup-done');
  if (fs.existsSync(marker)) return;
  const ps = [
    '$ErrorActionPreference="SilentlyContinue";',
    'try {',
    '  $r = Get-NetFirewallRule -DisplayName "Studio Venus" -ErrorAction SilentlyContinue;',
    '  if (-not $r) { New-NetFirewallRule -DisplayName "Studio Venus" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8787-8800 -Profile Private,Public | Out-Null }',
    '} catch {};',
    'try {',
    '  $startup = [Environment]::GetFolderPath("Startup");',
    '  $lnk = Join-Path $startup "Studio Venus.lnk";',
    '  if (-not (Test-Path $lnk)) {',
    '    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk);',
    '    $s.TargetPath = Join-Path $env:STUDIO_DIR "تشغيل الاستوديو.bat";',
    '    $s.WorkingDirectory = $env:STUDIO_DIR;',
    '    $s.WindowStyle = 7;',
    '    $s.Save();',
    '  }',
    '} catch {}'
  ].join(' ');
  try {
    const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', ps], {
      detached: true, stdio: 'ignore', env: Object.assign({}, process.env, { STUDIO_DIR: ROOT })
    });
    p.on('error', () => {});
    p.unref();
    try { fs.writeFileSync(marker, new Date().toISOString()); } catch (e) {}
  } catch (e) {}
}

function listen(port, attempt) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && attempt < 10) { setTimeout(() => listen(port + 1, attempt + 1), 120); }
    else { console.error('تعذّر بدء الخادم:', e.message); process.exit(1); }
  });
  server.listen(port, '0.0.0.0', () => {
    const p = server.address().port;
    process.stdout.write(banner(p));
    const lan = primaryUrl(p);
    if (lan) openBrowser(lan);
  });
}

ensureDirs();
loadState();
windowsSetup();
listen(Number(process.env.PORT) || 8787, 0);

process.on('SIGINT', () => { try { saveState(); } catch (e) {} process.exit(0); });
