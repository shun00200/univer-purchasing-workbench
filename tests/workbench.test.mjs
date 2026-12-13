import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { calculate, applyPreset, supplierCsv, createAnalysis } from '../shared/domain.mjs';
import { createAppServer } from '../server.mjs';

const demo = () => JSON.parse(readFileSync(new URL('../shared/demo.json', import.meta.url), 'utf8'));
test('ロット切り上げと仕入先ごとに1回の送料を計算する', () => {
  const result = calculate(demo());
  assert.equal(result.rows[0].orderQty, 24);
  assert.equal(result.rows[0].surplus, 4);
  assert.equal(result.goods, 59560);
  assert.equal(result.shipping, 3600);
  assert.equal(result.total, 63160);
  assert.equal(result.canConfirm, true);
});
test('送料無料ラインは商品代合計で判定し、0円送料と未確認を区別する', () => {
  const input = demo();
  input.suppliers['瀬戸窯元商会'].freeThreshold = 22740;
  assert.equal(calculate(input).shipping, 2400);
  input.suppliers['瀬戸窯元商会'].shippingFee = 0;
  input.suppliers['瀬戸窯元商会'].freeThreshold = 99999;
  assert.equal(calculate(input).canConfirm, true);
  input.suppliers['瀬戸窯元商会'].shippingFee = null;
  const result = calculate(input);
  assert.equal(result.total, null); assert.equal(result.canConfirm, false);
});
test('単価最安案は納期超過も表示し、最適解とは扱わない', () => {
  const input = applyPreset(demo(), 'cheapest');
  const result = calculate(input);
  assert.equal(input.items[1].selectedSupplier, '大阪ライフ雑貨卸');
  assert.equal(result.canConfirm, false);
  assert.ok(result.issues.some((s) => s.includes('納期')));
});
test('最低注文金額未達・未確認納品日は下書き条件として返す', () => {
  const input = demo();
  input.suppliers['瀬戸窯元商会'].minOrder = 99999;
  input.items[0].quotes['瀬戸窯元商会'].deliveryDate = null;
  const result = calculate(input);
  assert.equal(result.canConfirm, false);
  assert.ok(result.issues.some((s) => s.includes('最低注文金額')));
  assert.ok(result.issues.some((s) => s.includes('未確認')));
});
test('不正な数量・日付・仕入先は計算前に拒否する', () => {
  for (const mutate of [
    (v) => { v.items[0].requiredQty = 0; },
    (v) => { v.items[0].requiredQty = 1.2; },
    (v) => { v.items[0].desiredDate = '2026-02-30'; },
    (v) => { v.items[0].selectedSupplier = '未登録'; },
    (v) => { v.items[0].quotes['瀬戸窯元商会'].lot = 0; },
  ]) { const input = demo(); mutate(input); assert.throws(() => calculate(input)); }
});
test('CSVは仕入先ごとに明細と送料を出し、セル数式を無効化する', () => {
  const input = demo(); input.items[0].name = '=HYPERLINK("example")';
  const csv = supplierCsv(calculate(input), '瀬戸窯元商会');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(csv.includes('"23940"'));
  assert.ok(!csv.includes('カトラリー'));
});

test('自由試算の数式は発注額の計算から独立し、式を結果値に置き換えない', () => {
  const input = demo(); input.analysis = createAnalysis();
  input.analysis.cells.push({ row: 1, column: 11, formula: '=SUM(K2:K7)' });
  assert.equal(calculate(input).total, 63160);
  assert.equal(input.analysis.cells[1].formula, '=SUM(K2:K7)');
  assert.equal(Object.hasOwn(input.analysis.cells[1], 'value'), false);
});
test('試算列の保存は固定列への書き込み・重複・範囲外・不正な数式を拒否する', () => {
  for (const mutate of [
    (v) => { v.cells.push({ row: 1, column: 0, value: '上書き' }); },
    (v) => { v.cells.push({ row: 0, column: 11, value: '重複' }); },
    (v) => { v.columnCount = 62; },
    (v) => { v.cells.push({ row: 300, column: 11, value: 1 }); },
    (v) => { v.cells.push({ row: 1, column: 11, formula: '=' }); },
    (v) => { v.cells.push({ row: 1, column: 11, formula: '=1+1', value: 999 }); },
    (v) => { v.cells.push({ row: 1, column: 11, value: { f: '=1+1' } }); },
  ]) {
    const input = demo(); input.analysis = createAnalysis(); mutate(input.analysis);
    assert.throws(() => calculate(input));
  }
});

test('API: 保存、確定判定、CSV、独立性、発注案削除と再起動後の保持', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'workbench-test-'));
  let server;
  async function start() {
    server = createAppServer({ dataDir }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() { if (server?.listening) { const closed = once(server, 'close'); server.close(); await closed; } }
  let base = await start();
  async function call(path, method = 'GET', data, headers = {}) {
    const response = await fetch(base + path, { method, headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text() };
  }
  try {
    assert.equal((await call('/api/workspace')).data.result.total, 63160);
    assert.equal((await call('/api/plans', 'POST', null)).status, 400);
    const invalid = demo(); invalid.items[0].requiredQty = -2;
    assert.equal((await call('/api/workspace', 'PUT', { workspace: invalid })).status, 400);
    const late = await call('/api/plans', 'POST', { name: '納期超過', reason: '要調整', workspace: applyPreset(demo(), 'cheapest') });
    assert.equal(late.status, 201);
    assert.equal((await call(`/api/plans/${late.data.id}/confirm`, 'POST', {})).status, 409);
    const draft = await call('/api/plans', 'POST', { name: '通常案', reason: '全商品が納期内。余剰と送料を確認済み。', workspace: demo(), total: 1 });
    assert.equal(draft.data.result.total, 63160);
    assert.equal((await call(`/api/plans/${draft.data.id}/csv?supplier=${encodeURIComponent('瀬戸窯元商会')}`)).status, 409);
    const confirmed = await call(`/api/plans/${draft.data.id}/confirm`, 'POST', {});
    assert.equal(confirmed.data.status, 'confirmed');
    const csv = await call(`/api/plans/${draft.data.id}/csv?supplier=${encodeURIComponent('瀬戸窯元商会')}`);
    assert.equal(csv.status, 200); assert.ok(csv.data.includes('"23940"'));
    const changed = demo(); changed.items[0].quotes['瀬戸窯元商会'].unitPrice = 999;
    changed.analysis = createAnalysis();
    changed.analysis.cells.push({ row: 1, column: 11, formula: '=SUM(K2:K7)' });
    await call('/api/workspace', 'PUT', { workspace: changed });
    assert.deepEqual((await call('/api/workspace')).data.workspace.analysis, changed.analysis);
    assert.equal((await call('/api/plans')).data.find((p) => p.id === draft.data.id).result.total, 63160);
    assert.equal((await call('/api/workspace', 'PUT', { workspace: changed }, { Origin: 'https://example.com' })).status, 403);
    assert.equal((await call('/api/plans', 'POST', { name: '空の理由', reason: '', workspace: changed })).status, 201);
    const noReason = (await call('/api/plans')).data[0];
    assert.equal((await call(`/api/plans/${noReason.id}/confirm`, 'POST', {})).status, 409);
    const modifiedAnalysis = structuredClone(changed);
    modifiedAnalysis.analysis.cells[1].formula = '=1+1';
    await call('/api/workspace', 'PUT', { workspace: modifiedAnalysis });
    assert.deepEqual((await call('/api/plans')).data[0].workspace.analysis, changed.analysis);
    await stop(); base = await start();
    assert.equal((await call('/api/workspace')).data.workspace.items[0].quotes['瀬戸窯元商会'].unitPrice, 999);
    assert.deepEqual((await call('/api/workspace')).data.workspace.analysis, modifiedAnalysis.analysis);
    assert.deepEqual((await call('/api/plans')).data[0].workspace.analysis, changed.analysis);
    assert.equal((await call('/api/plans')).data.find((p) => p.id === draft.data.id).status, 'confirmed');
    const beforeDelete = (await call('/api/workspace')).data;
    assert.equal((await call(`/api/plans/${draft.data.id}`, 'DELETE', {}, { Origin: 'https://example.com' })).status, 403);
    assert.equal((await call(`/api/plans/${draft.data.id}`, 'DELETE', null)).status, 400);
    assert.equal((await call('/api/plans/999999999999999999999', 'DELETE', {})).status, 400);
    assert.equal((await call('/api/plans')).data.length, 3);
    const deleted = await call(`/api/plans/${draft.data.id}`, 'DELETE', {});
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.data, { deletedId: draft.data.id });
    assert.equal((await call(`/api/plans/${draft.data.id}`, 'DELETE', {})).status, 404);
    assert.equal((await call(`/api/plans/${draft.data.id}/confirm`, 'POST', {})).status, 404);
    assert.equal((await call(`/api/plans/${draft.data.id}/csv?supplier=${encodeURIComponent('瀬戸窯元商会')}`)).status, 404);
    assert.equal((await call(`/api/plans/${late.data.id}`, 'DELETE', {})).status, 200);
    assert.deepEqual((await call('/api/workspace')).data, beforeDelete);
    await stop(); base = await start();
    assert.deepEqual((await call('/api/plans')).data.map((plan) => plan.id), [noReason.id]);
    assert.deepEqual((await call('/api/workspace')).data, beforeDelete);
  } finally { await stop(); await rm(dataDir, { recursive: true, force: true }); }
});
