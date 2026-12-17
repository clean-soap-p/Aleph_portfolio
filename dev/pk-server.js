// 로컬 검사용 서버: 저장소 정적 파일 + api/passkey, api/private (DB는 로컬 Postgres). 실행: PK_DB=pk_t node dev/pk-server.js 5190
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const pk = require('../api/_lib/pk');

pk.db.callRpc = async (fn, args) => {
  const r = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-v', `p=${JSON.stringify(args || {})}`], {
    input: `set role service_role;\nselect public.${fn}(:'p'::jsonb);\n`, encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: 'x', PGHOST: 'localhost', PGUSER: 'claude', PGDATABASE: process.env.PK_DB || 'pk_t' },
  });
  if (r.status !== 0) throw new Error((r.stderr || '').replace(/^psql:.*?ERROR:\s*/m, '').split('\n')[0]);
  return JSON.parse(r.stdout.trim());
};

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
const handlers = { '/api/passkey': require('../api/passkey'), '/api/private': require('../api/private') };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const handler = handlers[url.pathname];
  if (handler) {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      if (raw) { try { req.body = JSON.parse(raw); } catch { req.body = raw; } }
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (o) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); };
      await handler(req, res);
    });
    return;
  }
  let file = path.join(ROOT, path.normalize(url.pathname));
  if (!file.startsWith(ROOT)) { res.statusCode = 404; res.end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.statusCode = 404; res.end('not found'); return; }
  res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(Number(process.argv[2]) || 5190, () => console.log('ready'));
