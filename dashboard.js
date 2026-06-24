'use strict';
const http  = require('http');
const https = require('https');
const { execFile, spawn } = require('child_process');
const fs   = require('fs');
const path = require('path');

// ── CONFIG ───────────────────────────────────────────────────────
const PORT        = 3456;
// Load from env if set so this file can be gitignored or the token rotated without editing source.
const CF_TOKEN    = process.env.CF_TOKEN;
const CF_ACCOUNT  = process.env.CF_ACCOUNT;
const KV_LICENSES = process.env.KV_LICENSES;
const KV_TCAP     = process.env.KV_TCAP     || '085abffcf5364fe9ae115cc544da70d0';
const SCRIPTS_DIR = path.join(process.env.HOME, 'Projects/torn-scripts');
const WORKER_DIR  = '/tmp/foid-scripts-worker';

const FOID_SCRIPTS = [
  { id: 'torn-daily',  name: 'Daily Checklist',          url: 'https://foid.mom/u/torn-daily.user.js'  },
  { id: 'torn-nerve',  name: 'Nerve Optimizer',           url: 'https://foid.mom/u/torn-nerve.user.js'  },
  { id: 'torn-stats',  name: 'Stat Build Tracker',        url: 'https://foid.mom/u/torn-stats.user.js'  },
  { id: 'torn-travel', name: 'Travel Profit Calculator',  url: 'https://foid.mom/u/torn-travel.user.js' },
  { id: 'torn-sniper', name: 'Market Sniper',             url: 'https://foid.mom/u/torn-sniper.user.js' },
];

const TCAP = {
  id: 'tcap', name: 'Trade Chat Autoposter',
  url:  'https://mich.lol/u/tcap.user.js',
  file: path.join(process.env.HOME, 'Documents/torn-trade-chat.user.js'),
};

// ── CF HELPERS ───────────────────────────────────────────────────
function cfFetch(method, apiPath, bodyObj) {
  return new Promise((resolve, reject) => {
    const body = bodyObj ? JSON.stringify(bodyObj) : null;
    const opts = {
      hostname: 'api.cloudflare.com',
      path: '/client/v4' + apiPath,
      method,
      headers: {
        'Authorization': 'Bearer ' + CF_TOKEN,
        'Content-Type': 'application/json',
        ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
      },
    };
    const req = https.request(opts, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve({ _raw: d }); } });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function kvGet(ns, key) {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: 'api.cloudflare.com',
      path: '/client/v4/accounts/' + CF_ACCOUNT + '/storage/kv/namespaces/' + ns + '/values/' + encodeURIComponent(key),
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + CF_TOKEN },
    };
    const req = https.request(opts, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    });
    req.on('error', reject);
    req.end();
  });
}

function kvPut(ns, key, value) {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: 'api.cloudflare.com',
      path: '/client/v4/accounts/' + CF_ACCOUNT + '/storage/kv/namespaces/' + ns + '/values/' + encodeURIComponent(key),
      method: 'PUT',
      headers: {
        'Authorization': 'Bearer ' + CF_TOKEN,
        'Content-Type': 'text/plain',
        'Content-Length': Buffer.byteLength(value),
      },
    };
    const req = https.request(opts, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    });
    req.on('error', reject);
    req.write(value);
    req.end();
  });
}

function headCheck(url) {
  return new Promise(resolve => {
    const mod = url.startsWith('https') ? https : http;
    try {
      const req = mod.request(url, { method: 'HEAD' }, res => {
        resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300 });
      });
      req.setTimeout(6000, () => { req.destroy(); resolve({ status: 0, ok: false }); });
      req.on('error', () => resolve({ status: 0, ok: false }));
      req.end();
    } catch { resolve({ status: 0, ok: false }); }
  });
}

function parseVersion(filePath) {
  try {
    const m = fs.readFileSync(filePath, 'utf8').match(/\/\/ @version\s+(.+)/);
    return m ? m[1].trim() : 'unknown';
  } catch { return 'n/a'; }
}

function generateKey() {
  const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const seg = () => Array.from({ length: 4 }, () => c[Math.floor(Math.random() * c.length)]).join('');
  return 'SNPR-' + seg() + '-' + seg() + '-' + seg();
}

// ── API HANDLERS ─────────────────────────────────────────────────
async function apiHealth(res) {
  const all = [...FOID_SCRIPTS, TCAP];
  const results = await Promise.all(all.map(async s => {
    const file = s.file || path.join(SCRIPTS_DIR, s.id + '.user.js');
    const version = parseVersion(file);
    const { status, ok } = await headCheck(s.url);
    return { id: s.id, name: s.name, url: s.url, version, status, ok };
  }));
  send(res, { scripts: results });
}

async function apiLicenses(res) {
  const d = await cfFetch('GET', '/accounts/' + CF_ACCOUNT + '/storage/kv/namespaces/' + KV_LICENSES + '/keys');
  const keys = (d.result || []).map(k => k.name);
  const entries = await Promise.all(keys.map(async k => ({
    key: k,
    status: (await kvGet(KV_LICENSES, k)).trim(),
  })));
  send(res, { licenses: entries });
}

async function apiCreateLicense(res) {
  const key = generateKey();
  await kvPut(KV_LICENSES, key, 'active');
  send(res, { key });
}

async function apiDeleteLicense(res, key) {
  await cfFetch('DELETE', '/accounts/' + CF_ACCOUNT + '/storage/kv/namespaces/' + KV_LICENSES + '/values/' + encodeURIComponent(key));
  send(res, { ok: true });
}

async function apiTcapStats(res) {
  const now = new Date();
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const date = d.toISOString().slice(0, 10);
    const [posts, clicks] = await Promise.all([
      kvGet(KV_TCAP, 'posts:'  + date).then(v => parseInt(v) || 0).catch(() => 0),
      kvGet(KV_TCAP, 'clicks:' + date).then(v => parseInt(v) || 0).catch(() => 0),
    ]);
    days.push({ date, posts, clicks });
  }
  send(res, { days });
}

async function apiSiteStatus(res) {
  const targets = [
    { name: 'torn.foid.mom',                  url: 'https://torn.foid.mom'                              },
    { name: 'foid.mom/u/torn-daily.user.js',  url: 'https://foid.mom/u/torn-daily.user.js'              },
    { name: 'foid.mom/u/sniper-license',      url: 'https://foid.mom/u/sniper-license?key=SNPR-TEST-0000-0000' },
    { name: 'mich.lol/u/tcap.user.js',        url: 'https://mich.lol/u/tcap.user.js'                    },
  ];
  const results = await Promise.all(targets.map(async t => ({ ...t, ...(await headCheck(t.url)) })));
  send(res, { checks: results });
}

async function apiDeploy(res) {
  // Write build script to temp file
  const py = `
import json, os

SCRIPTS_DIR = '${SCRIPTS_DIR}'
WORKER_DIR  = '${WORKER_DIR}'
KV_LICENSE_ID = '${KV_LICENSES}'

scripts = {}
for name in ['torn-daily','torn-nerve','torn-stats','torn-travel','torn-sniper']:
    with open(os.path.join(SCRIPTS_DIR, name + '.user.js')) as f:
        scripts[name] = f.read()

consts = '\\n'.join(
    'const ' + n.replace('-','_').upper() + ' = ' + json.dumps(c) + ';'
    for n, c in scripts.items()
)

routes = {
    '/u/torn-daily.user.js':  'TORN_DAILY',
    '/u/torn-nerve.user.js':  'TORN_NERVE',
    '/u/torn-stats.user.js':  'TORN_STATS',
    '/u/torn-travel.user.js': 'TORN_TRAVEL',
    '/u/torn-sniper.user.js': 'TORN_SNIPER',
}

routes_js = 'const ROUTES = {\\n' + '\\n'.join(
    '  ' + json.dumps(k) + ': ' + v + ','
    for k, v in routes.items()
) + '\\n};'

worker = """addEventListener('fetch', e => e.respondWith(handle(e.request)));

""" + consts + """

""" + routes_js + """

async function handle(req) {
  const url = new URL(req.url);
  if (ROUTES[url.pathname]) {
    return new Response(ROUTES[url.pathname], { headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*',
    }});
  }
  if (url.pathname === '/u/sniper-license') {
    const key = url.searchParams.get('key') || '';
    if (!/^SNPR-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key)) return jr({ valid: false });
    return jr({ valid: (await LICENSES.get(key)) === 'active' });
  }
  return new Response('not found', { status: 404 });
}

function jr(obj) {
  return new Response(JSON.stringify(obj), { headers: {
    'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'
  }});
}
"""

os.makedirs(WORKER_DIR, exist_ok=True)
with open(os.path.join(WORKER_DIR, 'worker.js'), 'w') as f:
    f.write(worker)

print("worker.js built OK")
`;

  fs.writeFileSync('/tmp/_foid_build.py', py);

  // Write wrangler.toml from Node.js — avoids Python string escape hell inside template literals
  const tomlContent = [
    'name = "foid-scripts"',
    'main = "worker.js"',
    'compatibility_date = "2024-01-01"',
    '',
    '[[kv_namespaces]]',
    'binding = "LICENSES"',
    `id = "${KV_LICENSES}"`,
    '',
  ].join('\n');
  fs.mkdirSync(WORKER_DIR, { recursive: true });
  fs.writeFileSync(path.join(WORKER_DIR, 'wrangler.toml'), tomlContent);

  // Stream output line by line so the UI shows live progress
  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
  });

  return new Promise(resolve => {
    res.write('[build] Compiling worker bundle...\n');
    execFile('python3', ['/tmp/_foid_build.py'], (err, stdout, stderr) => {
      if (err) {
        res.write('[build error]\n' + (stderr || err.message) + '\n[exit:1]\n');
        res.end(); return resolve();
      }
      res.write((stdout || '').trim() + '\n');
      res.write('[deploy] Uploading to Cloudflare Workers...\n');

      const proc = spawn('npx', ['wrangler@latest', 'deploy', '--no-bundle'], {
        cwd: WORKER_DIR,
        env: { ...process.env, CLOUDFLARE_API_TOKEN: CF_TOKEN },
      });
      proc.stdout.on('data', d => res.write(d.toString()));
      proc.stderr.on('data', d => res.write(d.toString()));
      proc.on('close', code => {
        res.write('\n[exit:' + code + ']\n');
        res.end(); resolve();
      });
    });
  });
}

// ── HTTP HELPERS ─────────────────────────────────────────────────
function send(res, data, status) {
  res.writeHead(status || 200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise(resolve => {
    let d = '';
    req.on('data', c => d += c);
    req.on('end', () => resolve(d));
  });
}

// ── HTML (String.raw prevents Node from interpolating ${...} inside the JSX) ─
const HTML = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Torn Dashboard</title>
  <script crossorigin src="https://unpkg.com/react@18.3.1/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/@mui/material@5.15.0/umd/material-ui.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/@babel/standalone@7.26.4/babel.min.js"></script>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #root { height: 100%; }
    a { text-decoration: none; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/babel">
    const {
      Box, AppBar, Toolbar, Drawer, List, ListItem, ListItemButton,
      ListItemIcon, ListItemText, Typography, Divider, Card, CardContent,
      Button, IconButton, Chip, Table, TableBody, TableCell, TableContainer,
      TableHead, TableRow, Paper, LinearProgress, Alert, Snackbar,
      CircularProgress, Tooltip, ThemeProvider, createTheme, CssBaseline,
    } = MaterialUI;

    const theme = createTheme({
      palette: {
        mode: 'dark',
        primary:    { main: '#9ECAFF', contrastText: '#003258' },
        secondary:  { main: '#69D98C' },
        background: { default: '#1C1B1F', paper: '#211F26' },
      },
      shape:      { borderRadius: 12 },
      typography: { fontFamily: 'system-ui, sans-serif' },
    });

    const DRAWER_W = 208;

    const NAV = [
      { id: 'scripts',  label: 'Scripts',     icon: 'code'          },
      { id: 'licenses', label: 'Licenses',    icon: 'key'           },
      { id: 'stats',    label: 'TCAP Stats',  icon: 'bar_chart'     },
      { id: 'health',   label: 'Site Health', icon: 'monitor_heart' },
    ];

    // ── SHARED ──────────────────────────────────────────────────
    const ICON_PATHS = {
      code:          'M9.4 16.6 4.8 12l4.6-4.6L8 6l-6 6 6 6zm5.2 0 4.6-4.6-4.6-4.6L16 6l6 6-6 6z',
      key:           'M12.65 10C11.83 7.67 9.61 6 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6c2.61 0 4.83-1.67 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
      bar_chart:     'M5 9.2h3V19H5zm5.6-4.2h2.8V19h-2.8zm5.6 8h2.8V19h-2.8z',
      monitor_heart: 'M21 3H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H3V5h18v14zm-9.5-3.5 1.5-2.8 1.5 2.8h1l-2-3.7L15 8h-1l-1.5 2.8L11 8h-1l1.5 4.3-2 3.7h1z',
      refresh:       'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
      rocket_launch: 'M9.19 6.35c-2.04 2.29-3.44 5.58-3.19 9.65 3.03.68 8.18-.07 11.46-3.35 2.29-2.29 3.5-5.48 3.23-9.67-4.2-.24-7.4.97-9.5 3.37zM14 10c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-5 9.17c1.5-1 2.5.5 2.5.5.5-1-.5-3.5-.5-3.5-1 .64-2 .64-3 0 0 0-1 2.5-.5 3.5 0 0 1-1.5 2.5-.5z',
      add:           'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
      content_copy:  'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
      delete:        'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
      warning:       'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
      info:          'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
    };

    function MIcon({ name, size, color }) {
      const d = ICON_PATHS[name] || ICON_PATHS.info;
      return (
        <svg viewBox="0 0 24 24" width={size || 20} height={size || 20}
          fill={color || 'currentColor'}
          style={{ display: 'inline-block', flexShrink: 0, verticalAlign: 'middle' }}>
          <path d={d} />
        </svg>
      );
    }

    function StatusChip({ ok, label }) {
      return (
        <Chip
          size="small"
          label={label || (ok ? 'Live' : 'Error')}
          sx={{
            background: ok ? 'rgba(105,217,140,0.14)' : 'rgba(207,66,66,0.14)',
            color:      ok ? '#69D98C'                 : '#ff8a80',
            fontFamily: 'ui-monospace, monospace',
            fontSize:   '0.7rem',
            fontWeight: 600,
            height:     22,
          }}
        />
      );
    }

    function SectionHeader({ title, children }) {
      return (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
          <Typography variant="h6" sx={{ fontWeight: 500 }}>{title}</Typography>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>{children}</Box>
        </Box>
      );
    }

    // ── SCRIPTS ─────────────────────────────────────────────────
    function ScriptsSection() {
      const [scripts, setScripts]     = React.useState([]);
      const [loading, setLoading]     = React.useState(true);
      const [error, setError]         = React.useState(null);
      const [deploying, setDeploying] = React.useState(false);
      const [deployLog, setDeployLog] = React.useState('');
      const [deployOk, setDeployOk]  = React.useState(null);
      const [toast, setToast]         = React.useState(null);
      const logRef                    = React.useRef(null);

      const refresh = React.useCallback(() => {
        setLoading(true); setError(null);
        fetch('/api/health')
          .then(r => { if (!r.ok) throw new Error('Server returned ' + r.status); return r.json(); })
          .then(d => { setScripts(d.scripts || []); setLoading(false); })
          .catch(e => { setError('Health check failed: ' + e.message); setLoading(false); });
      }, []);

      React.useEffect(refresh, []);

      // Auto-scroll deploy log
      React.useEffect(() => {
        if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
      }, [deployLog]);

      const deploy = () => {
        setDeploying(true); setDeployLog(''); setDeployOk(null);
        fetch('/api/deploy', { method: 'POST' })
          .then(res => {
            if (!res.ok) throw new Error('Server returned ' + res.status);
            if (!res.body) throw new Error('No response body — browser does not support streaming');
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            const pump = () => reader.read().then(({ done, value }) => {
              if (done) { setDeploying(false); return; }
              const chunk = decoder.decode(value, { stream: true });
              setDeployLog(prev => prev + chunk);
              if (chunk.includes('[exit:0]')) { setDeployOk(true); setToast({ msg: 'Deployed successfully', sev: 'success' }); }
              else if (chunk.includes('[exit:')) { setDeployOk(false); setToast({ msg: 'Deploy failed — check log below', sev: 'error' }); }
              return pump();
            });
            return pump();
          })
          .catch(e => {
            setDeploying(false);
            setDeployLog('Connection error: ' + e.message + '\n\nMake sure the dashboard server is running and try again.');
            setDeployOk(false);
            setToast({ msg: 'Deploy request failed: ' + e.message, sev: 'error' });
          });
      };

      const logColor = deployOk === true ? '#69D98C' : deployOk === false ? '#ff8a80' : '#aaa';

      return (
        <Box>
          <SectionHeader title="Scripts">
            <Button size="small" variant="outlined" startIcon={<MIcon name="refresh" />} onClick={refresh} disabled={loading}>
              Refresh
            </Button>
            <Button size="small" variant="contained" startIcon={<MIcon name="rocket_launch" />} onClick={deploy} disabled={deploying}>
              {deploying ? 'Deploying...' : 'Deploy all'}
            </Button>
          </SectionHeader>

          {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}

          {loading ? <LinearProgress sx={{ mb: 2 }} /> : scripts.length === 0 ? (
            <Alert severity="warning" sx={{ mb: 2 }}>
              No scripts found. Check that <code>{'/home/pc-linux/Projects/torn-scripts/'}</code> contains the .user.js files.
            </Alert>
          ) : (
            <TableContainer component={Paper} sx={{ mb: 3 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {['Script', 'Version', 'Live status', 'URL'].map(h => (
                      <TableCell key={h} sx={{ fontWeight: 600, color: 'text.secondary', fontSize: '0.75rem' }}>{h}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {scripts.map(s => (
                    <TableRow key={s.id} hover>
                      <TableCell sx={{ fontWeight: 500 }}>{s.name}</TableCell>
                      <TableCell sx={{ fontFamily: 'ui-monospace, monospace', fontSize: '0.8rem', color: 'text.secondary' }}>
                        v{s.version}
                      </TableCell>
                      <TableCell>
                        <StatusChip ok={s.ok}
                          label={s.ok ? '200 OK' : s.status === 0 ? 'Timeout / no response' : 'HTTP ' + s.status + ' error'} />
                      </TableCell>
                      <TableCell>
                        <a href={s.url} target="_blank" rel="noreferrer"
                           style={{ color: '#9ECAFF', fontFamily: 'ui-monospace, monospace', fontSize: '0.78rem' }}>
                          {s.url}
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {(deployLog || deploying) && (
            <Paper sx={{ p: 2, background: '#0A0A0A', borderRadius: 2, border: '1px solid rgba(73,69,78,0.4)' }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mb: 1 }}>
                {deploying ? 'Deploy in progress...' : deployOk ? 'Deploy complete' : 'Deploy output'}
              </Typography>
              <Box ref={logRef} sx={{
                fontFamily: 'ui-monospace, monospace', fontSize: '0.78rem',
                whiteSpace: 'pre-wrap', color: logColor, maxHeight: 240, overflow: 'auto',
                lineHeight: 1.6,
              }}>
                {deployLog || ' '}
                {deploying && <Box component="span" sx={{ display: 'inline-block', animation: 'none', opacity: 0.5 }}>_</Box>}
              </Box>
            </Paper>
          )}

          <Snackbar open={!!toast} autoHideDuration={5000} onClose={() => setToast(null)}>
            <Alert severity={toast ? toast.sev : 'info'} onClose={() => setToast(null)}>
              {toast ? toast.msg : ''}
            </Alert>
          </Snackbar>
        </Box>
      );
    }

    // ── LICENSES ────────────────────────────────────────────────
    function LicensesSection() {
      const [licenses, setLicenses]     = React.useState([]);
      const [loading, setLoading]       = React.useState(true);
      const [error, setError]           = React.useState(null);
      const [generating, setGenerating] = React.useState(false);
      const [genError, setGenError]     = React.useState(null);
      const [newKey, setNewKey]         = React.useState(null);
      const [toast, setToast]           = React.useState(null);

      const refresh = React.useCallback(() => {
        setLoading(true); setError(null);
        fetch('/api/licenses')
          .then(r => { if (!r.ok) throw new Error('Server returned ' + r.status); return r.json(); })
          .then(d => { setLicenses(d.licenses || []); setLoading(false); })
          .catch(e => {
            setError('Could not load license keys: ' + e.message + '. Check that the Cloudflare API token is valid and the KV namespace ID is correct.');
            setLoading(false);
          });
      }, []);

      React.useEffect(refresh, []);

      const generate = () => {
        setGenerating(true); setGenError(null);
        fetch('/api/licenses', { method: 'POST' })
          .then(r => { if (!r.ok) throw new Error('Server returned ' + r.status); return r.json(); })
          .then(d => {
            setGenerating(false);
            if (!d.key) throw new Error('No key in response');
            setNewKey(d.key);
            refresh();
            navigator.clipboard.writeText(d.key).catch(() => {});
            setToast({ msg: 'Key generated and copied to clipboard', sev: 'success' });
          })
          .catch(e => {
            setGenerating(false);
            setGenError('Key generation failed: ' + e.message + '. The Cloudflare KV write may have failed — check the token permissions (needs Workers KV Storage:Edit).');
          });
      };

      const revoke = key => {
        fetch('/api/licenses/' + encodeURIComponent(key), { method: 'DELETE' })
          .then(r => { if (!r.ok) throw new Error('Server returned ' + r.status); return r.json(); })
          .then(() => { refresh(); setToast({ msg: 'Key revoked', sev: 'info' }); })
          .catch(e => setToast({ msg: 'Revoke failed: ' + e.message, sev: 'error' }));
      };

      return (
        <Box>
          <SectionHeader title="Market Sniper Licenses">
            <Button variant="contained" startIcon={<MIcon name="add" />} onClick={generate} disabled={generating || !!error}>
              {generating ? 'Generating...' : 'Generate key'}
            </Button>
          </SectionHeader>

          <Paper sx={{ p: 2, mb: 2, background: 'rgba(158,202,255,0.05)', border: '1px solid rgba(158,202,255,0.12)', borderRadius: 2 }}>
            <Typography variant="body2" color="text.secondary">
              Price: 500k in-game cash via Torn trade to <strong style={{ color: '#9ECAFF' }}>chuje [2886081]</strong>.
              PM after paying to receive the key. Format: <code>SNPR-XXXX-XXXX-XXXX</code>
            </Typography>
          </Paper>

          {error    && <Alert severity="error"   sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
          {genError && <Alert severity="error"   sx={{ mb: 2 }} onClose={() => setGenError(null)}>{genError}</Alert>}
          {newKey   && (
            <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNewKey(null)}>
              New key: <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 700 }}>{newKey}</span>
              {' '}— copied to clipboard. Send via Torn PM after confirming payment.
            </Alert>
          )}

          {loading ? <LinearProgress /> : error ? null : (
            <TableContainer component={Paper}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {['Key', 'Status', ''].map((h, i) => (
                      <TableCell key={i} align={i === 2 ? 'right' : 'left'}
                        sx={{ fontWeight: 600, color: 'text.secondary', fontSize: '0.75rem' }}>{h}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {licenses.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={3} sx={{ py: 5, textAlign: 'center' }}>
                        <Typography color="text.secondary" variant="body2">No license keys yet.</Typography>
                        <Typography color="text.secondary" variant="caption">
                          When someone pays in-game, click Generate key and PM them the result.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : licenses.map(l => (
                    <TableRow key={l.key} hover>
                      <TableCell sx={{ fontFamily: 'ui-monospace, monospace', fontSize: '0.85rem', letterSpacing: 0.5 }}>
                        {l.key}
                      </TableCell>
                      <TableCell>
                        <StatusChip ok={l.status === 'active'}
                          label={l.status === 'active' ? 'Active' : 'Unknown — expected "active", got "' + l.status + '"'} />
                      </TableCell>
                      <TableCell align="right">
                        <Tooltip title="Copy key to clipboard">
                          <IconButton size="small" onClick={() => { navigator.clipboard.writeText(l.key); setToast({ msg: 'Copied', sev: 'success' }); }}>
                            <MIcon name="content_copy" size={16} />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Revoke — this immediately invalidates the key for the buyer">
                          <IconButton size="small" sx={{ color: '#ff8a80' }} onClick={() => revoke(l.key)}>
                            <MIcon name="delete" size={16} color="#ff8a80" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          <Snackbar open={!!toast} autoHideDuration={3000} onClose={() => setToast(null)}>
            <Alert severity={toast ? toast.sev : 'info'} onClose={() => setToast(null)}>
              {toast ? toast.msg : ''}
            </Alert>
          </Snackbar>
        </Box>
      );
    }

    // ── TCAP STATS ───────────────────────────────────────────────
    function StatsSection() {
      const [days, setDays]       = React.useState(null);
      const [loading, setLoading] = React.useState(true);
      const [error, setError]     = React.useState(null);
      const canvasRef             = React.useRef(null);

      React.useEffect(() => {
        fetch('/api/tcap-stats')
          .then(r => { if (!r.ok) throw new Error('Server returned ' + r.status); return r.json(); })
          .then(d => { setDays(d.days || []); setLoading(false); })
          .catch(e => {
            setError('Could not load TCAP stats: ' + e.message + '. Check that the KV namespace TCAP_STATS (' + '085abffcf5364fe9ae115cc544da70d0' + ') is accessible with the current token.');
            setLoading(false);
          });
      }, []);

      React.useEffect(() => {
        if (!days || !canvasRef.current) return;
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        const W = canvas.width, H = canvas.height;
        ctx.clearRect(0, 0, W, H);
        const maxVal = Math.max(1, ...days.flatMap(d => [d.posts, d.clicks]));
        const grpW = W / days.length;
        const bW = Math.max(1, Math.floor(grpW * 0.38));
        const pH = H - 6;
        days.forEach((day, i) => {
          const x = i * grpW;
          const postH = Math.round((day.posts  / maxVal) * pH);
          const clkH  = Math.round((day.clicks / maxVal) * pH);
          ctx.globalAlpha = 0.82;
          ctx.fillStyle = '#9ECAFF';
          if (postH > 0) ctx.fillRect(x + 1, H - postH, bW, postH);
          ctx.fillStyle = '#69D98C';
          if (clkH > 0) ctx.fillRect(x + bW + 2, H - clkH, bW, clkH);
        });
        ctx.globalAlpha = 1;
      }, [days]);

      if (loading) return <LinearProgress />;
      if (error)   return <Alert severity="error">{error}</Alert>;

      const total     = days || [];
      const totPosts  = total.reduce((s, d) => s + d.posts, 0);
      const totClicks = total.reduce((s, d) => s + d.clicks, 0);
      const hasData   = totPosts > 0 || totClicks > 0;
      const ctr       = totPosts > 0 ? ((totClicks / totPosts) * 100).toFixed(1) + '%' : '0%';

      return (
        <Box>
          <SectionHeader title="TCAP Stats (last 30 days)" />

          <Box sx={{ display: 'flex', gap: 2, mb: 3 }}>
            {[
              { label: 'Posts sent',    val: totPosts,  color: '#9ECAFF' },
              { label: 'Link clicks',   val: totClicks, color: '#69D98C' },
              { label: 'Click-through', val: ctr,       color: '#FAB72E' },
            ].map(m => (
              <Card key={m.label} sx={{ flex: 1 }}>
                <CardContent sx={{ pb: '12px !important' }}>
                  <Typography sx={{ fontFamily: 'ui-monospace, monospace', fontSize: '2rem', fontWeight: 300, color: m.color, lineHeight: 1 }}>
                    {m.val}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{m.label}</Typography>
                </CardContent>
              </Card>
            ))}
          </Box>

          <Paper sx={{ p: 2 }}>
            {!hasData ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <Typography color="text.secondary" variant="body2" gutterBottom>No data yet for the last 30 days.</Typography>
                <Typography color="text.secondary" variant="caption">
                  TCAP needs to be running on torn.com and posting to trade chat. Posts are tracked via the ping endpoint at mich.lol/u/ping.
                </Typography>
              </Box>
            ) : (
              <>
                <Box sx={{ display: 'flex', gap: 2, mb: 1.5 }}>
                  {[['#9ECAFF','Posts'],['#69D98C','Clicks']].map(([c,l]) => (
                    <Box key={l} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Box sx={{ width: 10, height: 10, borderRadius: '50%', background: c }} />
                      <Typography variant="caption" color="text.secondary">{l}</Typography>
                    </Box>
                  ))}
                </Box>
                <canvas ref={canvasRef} width={800} height={120} style={{ width: '100%', height: 120, display: 'block' }} />
              </>
            )}
          </Paper>
        </Box>
      );
    }

    // ── SITE HEALTH ──────────────────────────────────────────────
    function HealthSection() {
      const [checks, setChecks]   = React.useState([]);
      const [loading, setLoading] = React.useState(true);
      const [error, setError]     = React.useState(null);
      const [checkedAt, setAt]    = React.useState(null);

      const refresh = React.useCallback(() => {
        setLoading(true); setError(null);
        fetch('/api/site-status')
          .then(r => { if (!r.ok) throw new Error('Server returned ' + r.status); return r.json(); })
          .then(d => {
            setChecks(d.checks || []);
            setLoading(false);
            setAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          })
          .catch(e => {
            setError('Health check request failed: ' + e.message + '. The dashboard server may have crashed — try restarting with: node ~/Projects/torn-scripts/dashboard.js');
            setLoading(false);
          });
      }, []);

      React.useEffect(refresh, []);

      const allOk   = checks.length > 0 && checks.every(c => c.ok);
      const anyFail = checks.some(c => !c.ok);

      return (
        <Box>
          <SectionHeader title="Site Health">
            {checkedAt && <Typography variant="body2" color="text.secondary">{'Checked ' + checkedAt}</Typography>}
            <Button size="small" variant="outlined" startIcon={<MIcon name="refresh" />} onClick={refresh} disabled={loading}>
              Refresh
            </Button>
          </SectionHeader>

          {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
          {!loading && !error && allOk && (
            <Alert severity="success" sx={{ mb: 2 }}>All endpoints are up and responding correctly.</Alert>
          )}
          {!loading && !error && anyFail && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              One or more endpoints are down. Red rows show the exact HTTP status. A timeout (0) means the server did not respond within 6 seconds — could be a DNS issue, Cloudflare outage, or the Worker crashed.
            </Alert>
          )}

          {loading ? <LinearProgress /> : error ? null : (
            <TableContainer component={Paper}>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600, color: 'text.secondary', fontSize: '0.75rem' }}>Endpoint</TableCell>
                    <TableCell sx={{ fontWeight: 600, color: 'text.secondary', fontSize: '0.75rem' }}>URL</TableCell>
                    <TableCell sx={{ fontWeight: 600, color: 'text.secondary', fontSize: '0.75rem' }}>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {checks.map(c => (
                    <TableRow key={c.name} hover sx={!c.ok ? { background: 'rgba(255,138,128,0.05)' } : {}}>
                      <TableCell sx={{ fontWeight: 500 }}>{c.name}</TableCell>
                      <TableCell>
                        <a href={c.url} target="_blank" rel="noreferrer"
                           style={{ color: '#9ECAFF', fontFamily: 'ui-monospace, monospace', fontSize: '0.78rem' }}>
                          {c.url}
                        </a>
                      </TableCell>
                      <TableCell>
                        <StatusChip ok={c.ok}
                          label={c.ok ? 'OK ' + c.status
                            : c.status === 0 ? 'Timeout (no response in 6s)'
                            : 'HTTP ' + c.status + (c.status === 404 ? ' — not found, route may be wrong' : c.status >= 500 ? ' — server error' : '')} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Box>
      );
    }

    // ── APP ──────────────────────────────────────────────────────
    function App() {
      const [section, setSection] = React.useState('scripts');
      const sections = { scripts: ScriptsSection, licenses: LicensesSection, stats: StatsSection, health: HealthSection };
      const ActiveSection = sections[section];

      return (
        <ThemeProvider theme={theme}>
          <CssBaseline />
          <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>

            {/* Left nav */}
            <Drawer
              variant="permanent"
              sx={{
                width: DRAWER_W,
                flexShrink: 0,
                '& .MuiDrawer-paper': {
                  width: DRAWER_W,
                  boxSizing: 'border-box',
                  background: '#1C1B1F',
                  borderRight: '1px solid rgba(73,69,78,0.4)',
                },
              }}
            >
              <Box sx={{ px: 2, pt: 3, pb: 2 }}>
                <Typography variant="subtitle2" sx={{ color: '#9ECAFF', fontWeight: 600 }}>
                  chuje [2886081]
                </Typography>
                <Typography variant="caption" color="text.secondary">Torn Scripts</Typography>
              </Box>
              <Divider sx={{ borderColor: 'rgba(73,69,78,0.4)' }} />
              <List sx={{ pt: 1, px: 1 }}>
                {NAV.map(n => (
                  <ListItemButton
                    key={n.id}
                    selected={section === n.id}
                    onClick={() => setSection(n.id)}
                    sx={{
                      borderRadius: 2,
                      mb: 0.5,
                      '&.Mui-selected': { background: 'rgba(158,202,255,0.12)', color: '#9ECAFF' },
                      '&.Mui-selected .MuiListItemIcon-root': { color: '#9ECAFF' },
                    }}
                  >
                    <ListItemIcon sx={{ minWidth: 36, color: 'text.secondary' }}>
                      <MIcon name={n.icon} />
                    </ListItemIcon>
                    <ListItemText primary={n.label} primaryTypographyProps={{ fontSize: '0.875rem' }} />
                  </ListItemButton>
                ))}
              </List>
            </Drawer>

            {/* Main */}
            <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: '#1C1B1F' }}>
              <AppBar position="static" elevation={0}
                sx={{ background: '#211F26', borderBottom: '1px solid rgba(73,69,78,0.4)' }}>
                <Toolbar variant="dense" sx={{ minHeight: 52 }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 500 }}>
                    {(NAV.find(n => n.id === section) || {}).label}
                  </Typography>
                </Toolbar>
              </AppBar>
              <Box sx={{ flex: 1, overflow: 'auto', p: 3 }}>
                <ActiveSection />
              </Box>
            </Box>

          </Box>
        </ThemeProvider>
      );
    }

    ReactDOM.createRoot(document.getElementById('root')).render(<App />);
  </script>
</body>
</html>`;

// ── SERVER ───────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost:' + PORT);
  const p = u.pathname;

  try {
    if (req.method === 'GET' && p === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(HTML);
    }
    if (req.method === 'GET'    && p === '/api/health')      return apiHealth(res);
    if (req.method === 'GET'    && p === '/api/licenses')    return apiLicenses(res);
    if (req.method === 'POST'   && p === '/api/licenses')    return apiCreateLicense(res);
    if (req.method === 'DELETE' && p.startsWith('/api/licenses/')) {
      return apiDeleteLicense(res, decodeURIComponent(p.slice('/api/licenses/'.length)));
    }
    if (req.method === 'GET'  && p === '/api/tcap-stats')   return apiTcapStats(res);
    if (req.method === 'GET'  && p === '/api/site-status')  return apiSiteStatus(res);
    if (req.method === 'POST' && p === '/api/deploy')        return apiDeploy(res);

    res.writeHead(404); res.end('not found');
  } catch (e) {
    console.error(e);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Dashboard: http://localhost:' + PORT);
  spawn('xdg-open', ['http://localhost:' + PORT], { detached: true, stdio: 'ignore' }).unref();
});
