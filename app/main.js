// Traffic Flow Dashboard — macOS app shell.
// Watches a local folder for daily traffic reports, keeps the parsed data in the app's data folder,
// and shows the same dashboard page as the Claude version (ui/index.html).
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { parseReport, guessDate, buildTF } = require('./parser');

const SHELL_VERSION = app.getVersion();
const DATA = () => app.getPath('userData');
const PERIODS = () => path.join(DATA(), 'periods');
const STATE = () => path.join(DATA(), 'state.json');
const UI_OVERRIDE = () => path.join(DATA(), 'ui');           // UI downloaded from GitHub
const BUNDLED_UI = path.join(__dirname, 'ui', 'index.html');

let win = null, watcher = null, scanTimer = null, busy = false;

// ---------- state ----------
function defaultState() {
  return {
    folder: path.join(app.getPath('documents'), 'Traffic Reports'),
    imports: {},                     // fileName -> {sig, id, from, to, status, message, check, at}
    github: { repo: '', branch: 'main' },
    uiVersion: null,
  };
}
function loadState() {
  try { return Object.assign(defaultState(), JSON.parse(fs.readFileSync(STATE(), 'utf8'))); }
  catch { return defaultState(); }
}
function saveState(s) { fs.writeFileSync(STATE(), JSON.stringify(s, null, 2)); }
let state;

// ---------- periods store ----------
function readPeriods() {
  if (!fs.existsSync(PERIODS())) return [];
  return fs.readdirSync(PERIODS()).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(PERIODS(), f), 'utf8')));
}
function seedIfEmpty() {
  fs.mkdirSync(PERIODS(), { recursive: true });
  if (fs.readdirSync(PERIODS()).some(f => f.endsWith('.json'))) return;
  const seed = path.join(__dirname, 'seed');
  if (!fs.existsSync(seed)) return;
  for (const f of fs.readdirSync(seed)) fs.copyFileSync(path.join(seed, f), path.join(PERIODS(), f));
}
const iso = d => d.toISOString().slice(0, 10);
function overlaps(from, to, exceptId) {
  for (const p of readPeriods()) {
    if (p.meta.id === exceptId) continue;
    if (!(to < p.meta.from || from > p.meta.to)) return p.meta;
  }
  return null;
}

// ---------- importing ----------
function sigOf(st) { return `${st.size}:${Math.round(st.mtimeMs)}`; }

function importFile(fileName, from, to, { replaceId } = {}) {
  const full = path.join(state.folder, fileName);
  const rec = { sig: sigOf(fs.statSync(full)), from, to, at: new Date().toISOString() };
  try {
    if (!from) { Object.assign(rec, { status: 'needs-date', message: 'Could not read the date from the file name — set the date.' }); return rec; }
    if (from.slice(0, 7) !== to.slice(0, 7) || from > to) throw new Error('A file must cover days inside one month.');
    const clash = overlaps(from, to, replaceId);
    if (clash) { Object.assign(rec, { status: 'overlap', message: `Days already loaded (${clash.from === clash.to ? clash.from : clash.from + ' → ' + clash.to}, from ${clash.source || clash.id}).` }); return rec; }
    const { rows, check, ok } = parseReport(full);
    const id = from === to ? from : `${from}_${to}`;
    if (replaceId && replaceId !== id) { try { fs.unlinkSync(path.join(PERIODS(), replaceId + '.json')); } catch {} }
    fs.writeFileSync(path.join(PERIODS(), id + '.json'), JSON.stringify({ meta: { id, from, to, month: from.slice(0, 7), source: fileName }, rows }));
    Object.assign(rec, { id, status: ok ? 'ok' : 'warning', check, message: ok ? 'Totals match the report' : 'Loaded, but totals differ from the report’s own grand totals' });
  } catch (e) {
    Object.assign(rec, { status: 'error', message: String(e.message || e) });
  }
  return rec;
}

function scanFolder() {
  if (busy) return false;
  busy = true;
  let changed = false;
  try {
    fs.mkdirSync(state.folder, { recursive: true });
    const files = fs.readdirSync(state.folder).filter(f => /\.xlsx$/i.test(f) && !f.startsWith('~$') && !f.startsWith('.'));
    for (const f of files) {
      const st = fs.statSync(path.join(state.folder, f));
      if (Date.now() - st.mtimeMs < 3000) continue;              // still being copied
      const prev = state.imports[f];
      if (prev && prev.sig === sigOf(st)) continue;               // already handled
      let from, to, replaceId;
      if (prev && prev.id) { from = prev.from; to = prev.to; replaceId = prev.id; }   // file was updated → re-read same days
      else { from = to = guessDate(f); }
      state.imports[f] = importFile(f, from, to, { replaceId });
      changed = true;
    }
    if (changed) saveState(state);
  } catch (e) { console.error(e); }
  busy = false;
  if (changed && win) win.webContents.send('data-changed');
  return changed;
}

function startWatching() {
  if (watcher) { try { watcher.close(); } catch {} watcher = null; }
  clearInterval(scanTimer);
  try {
    fs.mkdirSync(state.folder, { recursive: true });
    let t = null;
    watcher = fs.watch(state.folder, () => { clearTimeout(t); t = setTimeout(scanFolder, 4000); });
  } catch (e) { console.error('watch failed', e); }
  scanTimer = setInterval(scanFolder, 60000);        // safety net
  scanFolder();
}

// ---------- UI (bundled or downloaded from GitHub) ----------
function uiPath() {
  const p = path.join(UI_OVERRIDE(), 'index.html');
  if (state.uiVersion && fs.existsSync(p)) return p;
  return BUNDLED_UI;
}
function bundledUiVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'ui', 'version.json'), 'utf8')).ui; } catch { return '0'; }
}
const vnum = v => String(v || '0').split('.').map(n => parseInt(n, 10) || 0);
const newer = (a, b) => { const x = vnum(a), y = vnum(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

function get(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'TrafficFlowDashboard', 'Cache-Control': 'no-cache' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return resolve(get(res.headers.location));
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`GitHub answered ${res.statusCode} for ${url.split('/').slice(3).join('/')}`)); }
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

async function checkUpdates(manual) {
  const repo = (state.github.repo || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { status: 'not-configured' };
  const base = `https://raw.githubusercontent.com/${repo}/${state.github.branch || 'main'}`;
  try {
    const v = JSON.parse((await get(`${base}/ui/version.json?t=${Date.now()}`)).toString('utf8'));
    const current = state.uiVersion || bundledUiVersion();
    const out = { status: 'up-to-date', current, latest: v.ui, shell: SHELL_VERSION, latestShell: v.shell, notes: v.notes || '' };
    if (v.shell && newer(v.shell, SHELL_VERSION)) {
      out.shellUpdate = { version: v.shell, url: v.shellUrl || `https://github.com/${repo}/releases/latest` };
    }
    if (v.ui && newer(v.ui, current) && !(v.minShell && newer(v.minShell, SHELL_VERSION))) {
      const html = await get(`${base}/ui/index.html?t=${Date.now()}`);
      if (!/^\s*<!DOCTYPE html>/i.test(html.toString('utf8', 0, 200))) throw new Error('Downloaded page is not HTML');
      fs.mkdirSync(UI_OVERRIDE(), { recursive: true });
      fs.writeFileSync(path.join(UI_OVERRIDE(), 'index.html'), html);
      state.uiVersion = v.ui; saveState(state);
      out.status = 'updated';
      if (win) win.loadFile(uiPath());
    }
    return out;
  } catch (e) {
    return { status: 'error', message: String(e.message || e) };
  }
}

// ---------- IPC ----------
ipcMain.on('get-data', e => { e.returnValue = buildTF(readPeriods()); });
ipcMain.handle('get-info', () => ({
  folder: state.folder, imports: state.imports, github: state.github,
  shellVersion: SHELL_VERSION, uiVersion: state.uiVersion || bundledUiVersion(),
  periods: readPeriods().map(p => p.meta).sort((a, b) => a.from < b.from ? -1 : 1),
}));
ipcMain.handle('choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Folder with daily traffic reports', defaultPath: state.folder, properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  state.folder = r.filePaths[0]; state.imports = {}; saveState(state);   // files in the new folder are checked again (days already loaded are skipped)
  startWatching();
  return state.folder;
});
ipcMain.handle('open-folder', () => shell.openPath(state.folder));
ipcMain.handle('rescan', () => { scanFolder(); return true; });
ipcMain.handle('set-dates', (e, fileName, from, to) => {
  const prev = state.imports[fileName]; if (!prev) return null;
  const rec = importFile(fileName, from, to || from, { replaceId: prev.id });
  state.imports[fileName] = rec; saveState(state);
  if (win) win.webContents.send('data-changed');
  return rec;
});
ipcMain.handle('remove-period', (e, id) => {
  if (!/^[\w-]+$/.test(id)) return false;
  try { fs.unlinkSync(path.join(PERIODS(), id + '.json')); } catch { return false; }
  for (const [f, r] of Object.entries(state.imports)) if (r.id === id) { r.status = 'removed'; r.message = 'Removed from the dashboard'; delete r.id; }
  saveState(state);
  if (win) win.webContents.send('data-changed');
  return true;
});
ipcMain.handle('set-github', (e, repo, branch) => {
  state.github = { repo: String(repo || '').trim(), branch: String(branch || 'main').trim() || 'main' }; saveState(state);
  return state.github;
});
ipcMain.handle('check-updates', () => checkUpdates(true));
ipcMain.handle('open-url', (e, url) => { if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url); });
ipcMain.handle('reset-ui', () => { state.uiVersion = null; saveState(state); if (win) win.loadFile(uiPath()); return true; });

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 960, minWidth: 900, minHeight: 600, title: 'Traffic Flow Dashboard',
    backgroundColor: '#f7f7f5',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(uiPath());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  win.on('focus', () => scanFolder());
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  state = loadState();
  seedIfEmpty();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }] },
    { role: 'windowMenu' },
  ]));
  createWindow();
  startWatching();
  setTimeout(() => checkUpdates(false).then(r => { if (win && r && (r.status === 'updated' || r.shellUpdate)) win.webContents.send('update-status', r); }), 5000);
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
