import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculate, ValidationError, supplierCsv } from './shared/domain.mjs';

const root = dirname(fileURLToPath(import.meta.url));
export function createAppServer({ dataDir = resolve(root, 'data'), distDir = resolve(root, 'dist') } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(resolve(dataDir, 'workbench.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id = 1), snapshot TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plans (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, reason TEXT NOT NULL,
      snapshot TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL, confirmed_at TEXT);`);
  const demo = JSON.parse(readFileSync(resolve(root, 'shared/demo.json'), 'utf8'));
  db.prepare('INSERT OR IGNORE INTO workspace (id, snapshot) VALUES (1, ?)').run(JSON.stringify(demo));
  const saveWorkspace = (workspace) => db.prepare('UPDATE workspace SET snapshot = ? WHERE id = 1').run(JSON.stringify(workspace));
  const planView = (row) => ({ id: row.id, name: row.name, reason: row.reason, status: row.status, createdAt: row.created_at,
    confirmedAt: row.confirmed_at, workspace: JSON.parse(row.snapshot), result: calculate(JSON.parse(row.snapshot)) });
  const getPlan = (id) => db.prepare('SELECT * FROM plans WHERE id = ?').get(id);
  const send = (res, status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  async function body(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) throw new ValidationError('JSON形式で送信してください。');
    let bytes = 0, chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 1_048_576) throw new ValidationError('送信データが大きすぎます。');
      chunks.push(chunk);
    }
    try {
      const value = JSON.parse(Buffer.concat(chunks).toString());
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
      return value;
    }
    catch { throw new ValidationError('JSONの形式が不正です。'); }
  }
  const server = http.createServer(async (req, res) => {
    try {
      const port = server.address().port;
      const expected = `127.0.0.1:${port}`;
      if (req.headers.host !== expected || (req.headers.origin && req.headers.origin !== `http://${expected}`)) return send(res, 403, { error: 'ローカルアプリから操作してください。' });
      const url = new URL(req.url, `http://${expected}`);
      if (url.pathname === '/api/workspace' && req.method === 'GET') {
        const workspace = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id = 1').get().snapshot);
        return send(res, 200, { workspace, result: calculate(workspace) });
      }
      if (url.pathname === '/api/workspace' && req.method === 'PUT') {
        const { workspace } = await body(req), result = calculate(workspace);
        saveWorkspace(workspace);
        return send(res, 200, { workspace, result });
      }
      if (url.pathname === '/api/plans' && req.method === 'GET') return send(res, 200, db.prepare('SELECT * FROM plans ORDER BY id DESC').all().map(planView));
      if (url.pathname === '/api/plans' && req.method === 'POST') {
        const input = await body(req);
        if (!input || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100 || typeof input.reason !== 'string' || input.reason.length > 2000) throw new ValidationError('案の名前（100文字以内）と選定理由（2000文字以内）を確認してください。');
        calculate(input.workspace);
        db.exec('BEGIN');
        let record;
        try {
          record = db.prepare('INSERT INTO plans (name, reason, snapshot, created_at) VALUES (?, ?, ?, ?)').run(input.name.trim(), input.reason, JSON.stringify(input.workspace), new Date().toISOString());
          saveWorkspace(input.workspace);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return send(res, 201, planView(getPlan(Number(record.lastInsertRowid))));
      }
      const deleteMatch = url.pathname.match(/^\/api\/plans\/(\d+)$/);
      if (deleteMatch && req.method === 'DELETE') {
        await body(req);
        const id = Number(deleteMatch[1]);
        if (!Number.isSafeInteger(id)) return send(res, 400, { error: '発注案のIDが不正です。' });
        const deleted = db.prepare('DELETE FROM plans WHERE id = ?').run(id);
        if (!deleted.changes) return send(res, 404, { error: '発注案が見つかりません。' });
        return send(res, 200, { deletedId: id });
      }
      const match = url.pathname.match(/^\/api\/plans\/(\d+)\/(confirm|csv)$/);
      if (match) {
        const row = getPlan(Number(match[1]));
        if (!row) return send(res, 404, { error: '発注案が見つかりません。' });
        const plan = planView(row);
        if (match[2] === 'confirm' && req.method === 'POST') {
          await body(req);
          if (!plan.reason.trim()) return send(res, 409, { error: '選定理由を記入した案を保存してください。' });
          if (!plan.result.canConfirm) return send(res, 409, { error: plan.result.issues.join('\n') });
          if (plan.status !== 'confirmed') db.prepare("UPDATE plans SET status = 'confirmed', confirmed_at = ? WHERE id = ?").run(new Date().toISOString(), plan.id);
          return send(res, 200, planView(getPlan(plan.id)));
        }
        if (match[2] === 'csv' && req.method === 'GET') {
          if (plan.status !== 'confirmed') return send(res, 409, { error: '確定済みの案からCSVを出力してください。' });
          const csv = supplierCsv(plan.result, url.searchParams.get('supplier'));
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="order-${plan.id}.csv"`, 'Cache-Control': 'no-store' });
          return res.end(csv);
        }
      }
      if (url.pathname.startsWith('/api/')) return send(res, 404, { error: '操作が見つかりません。' });
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: '未対応の操作です。' });
      const path = resolve(distDir, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      if (!path.startsWith(resolve(distDir) + sep)) return send(res, 404, { error: 'ファイルが見つかりません。' });
      const content = await readFile(path).catch(() => null);
      if (!content) return send(res, 404, { error: 'ファイルが見つかりません。' });
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
      res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (!(error instanceof ValidationError)) console.error(error);
      if (!res.headersSent) send(res, error instanceof ValidationError ? 400 : 500, { error: error instanceof ValidationError ? error.message : '保存・読み込みに失敗しました。' });
      else res.end();
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(resolve(root, 'dist/index.html'))) throw new Error('npm run build を実行してください。');
  const port = Number(process.env.PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORTは1〜65535の整数にしてください。');
  const server = createAppServer({ dataDir: process.env.WORKBENCH_DATA_DIR || resolve(root, 'data') });
  server.on('error', (error) => { console.error(error.code === 'EADDRINUSE' ? `ポート${port}は使用中です。PORTを変更して起動してください。` : error.message); process.exitCode = 1; server.close(); });
  server.listen(port, '127.0.0.1', () => console.log(`仕入れ比較ワークベンチ: http://127.0.0.1:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
}
