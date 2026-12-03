// Parses a "traffic flow report" .xlsx into the dashboard's period format.
// Mirrors the Python ingest used for the Claude version, so both give identical numbers.
const XLSX = require('xlsx');

const num = v => (v === '-' || v === null || v === undefined || v === '') ? null : Number(v);

function parseReport(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: false });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const data = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const rows = []; const gt = {};
  let payee = null, typ = null;
  for (const full of data) {
    const r = full.slice(0, 11); while (r.length < 11) r.push(null);
    if (r[0] === 'Payee') { payee = typ = null; continue; }
    if (r[0] === 'Total:') { gt[r[1] === 'Originated' ? 'Originated' : 'x'] = [r[4], r[5], r[6]]; continue; }
    if (r[1] === 'Total:') continue;
    if (r[2] === null) {
      if (r[1] === 'Terminated' && r[0] === null && r[4] !== null) gt.Terminated = [r[4], r[5], r[6]];
      continue;
    }
    if (r[0] !== null && String(r[0]).trim()) payee = String(r[0]).trim();
    if (r[1]) typ = r[1];
    rows.push([payee, typ, String(r[2]).trim(), num(r[3]), parseInt(r[4] || 0, 10), parseInt(r[5] || 0, 10), Number(r[6] || 0), num(r[9]), num(r[10])]);
  }
  // reconcile with the report's own grand totals
  const check = {};
  let ok = true;
  for (const t of ['Originated', 'Terminated']) {
    const s = rows.filter(x => x[1] === t);
    const calc = [s.reduce((a, x) => a + x[4], 0), s.reduce((a, x) => a + x[5], 0), s.reduce((a, x) => a + x[6], 0)];
    const rep = gt[t] ? gt[t].map(Number) : null;
    const match = rep ? (calc[0] === rep[0] && calc[1] === rep[1] && Math.abs(calc[2] - rep[2]) < 1) : null;
    if (match === false) ok = false;
    check[t] = { rows: s.length, attempts: calc[0], connected: calc[1], minutes: Math.round(calc[2] * 100) / 100, report: rep, match };
  }
  if (!rows.length) throw new Error('No traffic rows found — is this a traffic flow report?');
  return { rows, check, ok };
}

// Export date in the file name (…_report_20261203-124620.xlsx) → traffic day = previous day
function guessDate(fileName) {
  const m = /(20\d{2})(\d{2})(\d{2})-\d{4,}/.exec(fileName);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Same packing as the Python build: one period per file, rows tagged with the period index.
function buildTF(periods) {
  periods = periods.slice().sort((a, b) => a.meta.from < b.meta.from ? -1 : 1);
  const lc = s => s.toLowerCase();
  const cmp = (a, b) => lc(a) < lc(b) ? -1 : lc(a) > lc(b) ? 1 : (a < b ? -1 : a > b ? 1 : 0);
  const P = [...new Set(periods.flatMap(p => p.rows.map(r => r[0])))].sort(cmp);
  const D = [...new Set(periods.flatMap(p => p.rows.map(r => r[2])))].sort(cmp);
  const pi = new Map(P.map((x, i) => [x, i])), di = new Map(D.map((x, i) => [x, i]));
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dt = s => new Date(s + 'T00:00:00Z');
  const fmt = (a, b) => {
    if (+a === +b) return `${a.getUTCDate()} ${mon[a.getUTCMonth()]} ${a.getUTCFullYear()}`;
    if (a.getUTCMonth() === b.getUTCMonth()) return `${a.getUTCDate()}–${b.getUTCDate()} ${mon[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
    return `${a.getUTCDate()} ${mon[a.getUTCMonth()]}–${b.getUTCDate()} ${mon[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  };
  const PER = [], R = [];
  periods.forEach((p, i) => {
    const m = p.meta, a = dt(m.from), b = dt(m.to);
    PER.push({ from: m.from, to: m.to, days: Math.round((b - a) / 864e5) + 1, month: m.month, label: fmt(a, b), dow: +a === +b ? dow[a.getUTCDay()] : '' });
    for (const [pa, ty, de, pr, att, conn, mins, rev, pp] of p.rows)
      R.push([i, pi.get(pa), di.get(de), ty === 'Originated' ? 1 : 0, pr, att, conn, Math.round(mins * 100) / 100, rev, pp]);
  });
  return { p: P, d: D, per: PER, r: R };
}

module.exports = { parseReport, guessDate, buildTF };
