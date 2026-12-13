import { createUniver, LocaleType } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import jaJP from '@univerjs/preset-sheets-core/locales/ja-JP';
import '@univerjs/preset-sheets-core/lib/index.css';
import './style.css';
import { calculate, applyPreset, createAnalysis, BASE_COLUMNS, MAX_ANALYSIS_COLUMNS } from '../shared/domain.mjs';

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const yen = (value) => value === null ? '未確認' : `¥${value.toLocaleString('ja-JP')}`;
const options = (values, selected) => values.map(([value, label]) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');
let workspace, result, api, sheet, plans = [], revision = 0, syncing = false, syncTimer, changingColumns = false;
let selectedPlanId = null, plansFilter = 'all';
let pendingDeletePlan = null, deletingPlan = false;
let noticeTimer, shippingDirty = false;
const comparisonHint = 'C〜E列は仕入条件、L列以降は自由試算。追加列には数式・関数も入力できます。';

function refreshSheet() {
  requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); sheet?.refreshCanvas(); });
}
function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  const button = $('#sidebar-toggle'), label = collapsed ? 'メニューを開く' : 'メニューを閉じる';
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', label); button.title = label;
  refreshSheet();
}
try { setSidebarCollapsed(localStorage.getItem('kurashi-sidebar-collapsed') !== 'false'); } catch { setSidebarCollapsed(true); }
$('#sidebar-toggle').addEventListener('click', () => {
  const collapsed = !document.body.classList.contains('sidebar-collapsed');
  setSidebarCollapsed(collapsed);
  try { localStorage.setItem('kurashi-sidebar-collapsed', String(collapsed)); } catch { /* Navigation remains usable without local storage. */ }
});

async function request(path, method = 'GET', data) {
  const res = await fetch(path, { method, headers: data === undefined ? {} : { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || '処理に失敗しました。');
  return payload;
}
function notify(message, error = false) {
  clearTimeout(noticeTimer);
  $('#notice').textContent = message;
  $('#notice').classList.toggle('error', error);
  $('#notice').hidden = false;
  if (!error) noticeTimer = setTimeout(() => {
    $('#notice').hidden = true;
    $('#notice').textContent = '';
  }, 5000);
}
function safely(fn) { return async (event) => { try { await fn(event); } catch (error) { notify(error.message, true); } }; }
function markSaved(atRevision) {
  if (atRevision !== revision) return;
  $('#save-status').className = 'save-status success';
  $('#save-status').textContent = 'PCに保存済み';
}
function change(next, restore = false) {
  next.analysis ??= createAnalysis(next.items.length);
  const calculated = calculate(next);
  workspace = next; result = calculated; revision++;
  if (restore) shippingDirty = false;
  $('#save-status').className = 'save-status warning'; $('#save-status').textContent = '変更あり（未保存）';
  document.querySelectorAll('[data-preset]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.preset === 'manual')));
  if (restore) restoreAnalysis(next.analysis);
  render();
}
function issuesMarkup(issues) { return `<ul>${issues.map((issue) => `<li>${esc(issue)}</li>`).join('')}</ul>`; }
function render() {
  $('#kpis').innerHTML = [['送料込み総額', yen(result.total)], ['商品代', yen(result.goods)], ['送料', yen(result.shipping)], ['発注先', `${result.suppliers.length}社`], ['余剰', `${result.surplus}個`]].map(([label, value]) => `<div class="kpi"><span>${label}</span><strong>${value}</strong></div>`).join('');
  $('#product-count').textContent = `${workspace.items.length}商品`;
  $('#issues').hidden = !result.issues.length;
  $('#issues').innerHTML = `<strong>下書き保存はできますが、確定するには以下の確認が必要です。</strong>${issuesMarkup(result.issues)}`;
  $('#summary-panel').innerHTML = `<table><thead><tr>${['仕入先名', '発注品目数', '商品代', '送料', '小計（送料込）', '最低注文金額', '送料無料ライン', '条件判定'].map((v) => `<th>${v}</th>`).join('')}</tr></thead><tbody>${result.suppliers.map((g) => `<tr><td>${esc(g.name)}</td><td class="number">${g.count}品目</td><td class="number">${yen(g.goods)}</td><td class="number">${yen(g.shipping)}</td><td class="number">${yen(g.total)}</td><td class="number">${yen(g.minOrder)}</td><td class="number">${yen(g.freeThreshold)}</td><td><span class="badge ${g.unknown || g.belowMin || g.lateCount ? 'danger' : g.shipping === 0 ? 'success' : 'warning'}">${g.unknown ? '条件未確認' : g.belowMin ? '最低注文未達' : g.lateCount ? '納期超過あり' : g.shipping === 0 ? '送料無料' : `無料まで ${yen(g.freeThreshold - g.goods)}`}</span></td></tr>`).join('')}</tbody><tfoot><tr><td>合計（${result.suppliers.length}社）</td><td class="number">${result.rows.length}品目</td><td class="number">${yen(result.goods)}</td><td class="number">${yen(result.shipping)}</td><td class="number">${yen(result.total)}</td><td colspan="3">余剰計：+${result.surplus}個</td></tr></tfoot></table>`;
  if (!shippingDirty) $('#shipping-fields').innerHTML = supplierFields();
  const selected = $('#edit-item').value || '0';
  $('#edit-item').innerHTML = options(workspace.items.map((item, index) => [index, `${item.code} ${item.name}`]), selected);
  const preset = $('#supplier-preset').value;
  $('#supplier-preset').innerHTML = options(Object.keys(workspace.suppliers).map((name) => [name, name]), preset);
  fillQuickEdit(); syncSheet();
}
function fillQuickEdit() {
  const item = workspace.items[Number($('#edit-item').value)];
  $('#edit-quantity').value = item.requiredQty;
  $('#edit-date').value = item.desiredDate;
  $('#edit-supplier').innerHTML = options(Object.entries(item.quotes).map(([name, quote]) => [name, `${name}（${yen(quote.unitPrice)} / ${quote.lot}個単位）`]), item.selectedSupplier);
}
const headers = ['商品コード', '商品名・規格', '必要数', '希望納期', '選択仕入先', '単価', '発注単位', '発注数', '余剰数', '納品可能日', '商品代'];
function sheetMatrix() {
  return [headers, ...result.rows.map((r) => [r.code, r.name, r.requiredQty, r.desiredDate, r.supplier, r.unitPrice, r.lot, r.orderQty, r.surplus, r.deliveryDate ?? '未確認', r.goods])];
}
function syncSheet() {
  if (!sheet) return;
  const base = sheet.getRange(0, 0, result.rows.length + 1, BASE_COLUMNS);
  if (!base.getFormulas().some((row) => row.some(Boolean)) && JSON.stringify(base.getValues()) === JSON.stringify(sheetMatrix())) return;
  syncing = true;
  try {
    const values = sheetMatrix().map((row) => row.map((v) => ({ v, t: typeof v === 'number' ? 2 : 1, f: null, p: null })));
    sheet.getRange(0, 0, values.length, 11).setValues(values);
  } finally { syncing = false; }
}
function captureAnalysis() {
  const rowCount = sheet.getMaxRows(), columnCount = sheet.getMaxColumns();
  const cells = [], widths = {};
  if (columnCount > BASE_COLUMNS) {
    const range = sheet.getRange(0, BASE_COLUMNS, rowCount, columnCount - BASE_COLUMNS);
    const values = range.getValues(), formulas = range.getFormulas();
    const columns = sheet.getSheet().getSnapshot().columnData ?? {};
    for (let row = 0; row < rowCount; row++) for (let column = BASE_COLUMNS; column < columnCount; column++) {
      const offset = column - BASE_COLUMNS, formula = formulas[row][offset], value = values[row][offset];
      if (formula) cells.push({ row, column, formula });
      else if (value !== null && value !== undefined && value !== '') cells.push({ row, column, value });
    }
    for (let column = BASE_COLUMNS; column < columnCount; column++) widths[column] = Math.max(40, Math.min(600, Math.round(columns[column]?.w ?? 160)));
  }
  return { version: 1, rowCount, columnCount, cells, widths };
}
function analysisCell(cell) {
  return Object.hasOwn(cell, 'formula') ? { f: cell.formula, v: null, p: null } : { v: cell.value, f: null, p: null, t: typeof cell.value === 'number' ? 2 : typeof cell.value === 'boolean' ? 3 : 1 };
}
function restoreAnalysis(analysis) {
  if (!sheet) return;
  clearTimeout(syncTimer); syncing = true;
  try {
    const oldColumns = sheet.getMaxColumns();
    if (oldColumns > BASE_COLUMNS) sheet.getRange(0, BASE_COLUMNS, sheet.getMaxRows(), oldColumns - BASE_COLUMNS).clearContent();
    sheet.setColumnCount(analysis.columnCount); sheet.setRowCount(analysis.rowCount);
    if (analysis.columnCount > BASE_COLUMNS) {
      const values = Array.from({ length: analysis.rowCount }, () => Array.from({ length: analysis.columnCount - BASE_COLUMNS }, () => null));
      for (const cell of analysis.cells) values[cell.row][cell.column - BASE_COLUMNS] = analysisCell(cell);
      sheet.getRange(0, BASE_COLUMNS, analysis.rowCount, analysis.columnCount - BASE_COLUMNS).setValues(values);
      sheet.getRange(0, BASE_COLUMNS, 1, analysis.columnCount - BASE_COLUMNS).setBackgroundColor('#FFF0D6').setFontWeight('bold');
      for (const [column, width] of Object.entries(analysis.widths)) sheet.setColumnWidth(Number(column), width);
    }
  } finally { syncing = false; }
  refreshCellEditor();
}
function readSheet() {
  const range = sheet.getRange(1, 2, workspace.items.length, 3);
  if (range.getFormulas().some((row) => row.some(Boolean))) throw new Error('数式は自由試算のL列以降に入力してください。必要数・納期・仕入先には値を入力します。');
  const grid = range.getValues();
  const next = structuredClone(workspace);
  next.analysis = captureAnalysis();
  grid.forEach(([quantity, desiredDate, supplier], index) => {
    // Univer may represent an edited date as an Excel serial number.
    if (typeof desiredDate === 'number' && Number.isInteger(desiredDate) && desiredDate > 0 && desiredDate < 2958466) desiredDate = new Date(Date.UTC(1899, 11, 30) + desiredDate * 86400000).toISOString().slice(0, 10);
    next.items[index].requiredQty = typeof quantity === 'string' && quantity.trim() ? Number(quantity) : quantity;
    next.items[index].desiredDate = desiredDate;
    next.items[index].selectedSupplier = supplier;
  });
  if (JSON.stringify(next) !== JSON.stringify(workspace)) change(next);
  else syncSheet();
  updateCellResult();
}
function flushSheet() {
  if (!sheet) return;
  clearTimeout(syncTimer);
  try { readSheet(); } catch (error) { syncSheet(); throw error; }
}
function flushWorkspace() {
  let suppliers;
  if (shippingDirty) {
    const edited = structuredClone(workspace);
    readSupplierFields(edited, $('#shipping-fields'));
    suppliers = edited.suppliers;
  }
  flushSheet();
  if (suppliers) {
    const next = structuredClone(workspace);
    next.suppliers = suppliers;
    calculate(next);
    shippingDirty = false;
    change(next);
  }
}
function columnName(index) {
  let name = '';
  for (let number = index + 1; number > 0; number = Math.floor((number - 1) / 26)) name = String.fromCharCode(65 + (number - 1) % 26) + name;
  return name;
}
function cellPosition(address) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,2})$/.exec(address.toUpperCase().trim());
  if (!match) throw new Error('セル番地はL2のように入力してください。');
  const column = [...match[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, row = Number(match[2]) - 1;
  if (column < BASE_COLUMNS || column >= sheet.getMaxColumns() || row >= sheet.getMaxRows()) throw new Error('追加済みの試算列（L列以降）のセルを指定してください。');
  return { row, column };
}
function selectedAnalysisColumn() {
  const current = sheet.getSelection()?.getCurrentCell();
  if (!current || current.actualColumn < BASE_COLUMNS || current.actualColumn >= sheet.getMaxColumns()) throw new Error('操作する試算列（L列以降）のセルを選んでください。');
  return current.actualColumn;
}
function updateCellResult() {
  if (!sheet) return;
  try {
    const { row, column } = cellPosition($('#cell-address').value), value = sheet.getRange(row, column).getValue();
    $('#cell-result').textContent = `計算結果：${value === null || value === undefined || value === '' ? '（空欄）' : String(value)}`;
  } catch { $('#cell-result').textContent = '追加列（L列以降）のセルを指定してください。'; }
}
function refreshCellEditor() {
  try {
    const { row, column } = cellPosition($('#cell-address').value);
    const range = sheet.getRange(row, column);
    $('#cell-value').value = range.getFormula() || (range.getValue() ?? '');
  } catch {
    $('#cell-value').value = '';
  }
  updateCellResult();
}
function selectAnalysisCell(row, column) {
  const range = sheet.getRange(row, column);
  range.activate(); sheet.scrollToCell(row, column);
  $('#cell-address').value = `${columnName(column)}${row + 1}`;
  $('#cell-value').value = range.getFormula() || (range.getValue() ?? '');
  updateCellResult();
}
async function initSheet() {
  const { univer, univerAPI } = createUniver({ locale: LocaleType.JA_JP, locales: { [LocaleType.JA_JP]: jaJP }, presets: [UniverSheetsCorePreset({ container: 'univer', header: true, toolbar: false, footer: false, contextMenu: false, formulaBar: true, disableAutoFocus: true })] });
  api = univerAPI;
  const matrix = sheetMatrix();
  const cellData = Object.fromEntries(matrix.map((row, r) => [r, Object.fromEntries(row.map((v, c) => [c, { v, t: typeof v === 'number' ? 2 : 1, s: { bg: { rgb: r === 0 ? '#EFEEEB' : c >= 2 && c <= 4 ? '#F0F8FA' : '#FFFFFF' }, cl: { rgb: c >= 2 && c <= 4 ? '#004352' : '#1B1C1A' }, bl: r === 0 ? 1 : 0, fs: 11 } }]))]));
  const analysis = workspace.analysis;
  for (const cell of analysis.cells) {
    cellData[cell.row] ??= {};
    cellData[cell.row][cell.column] = { ...analysisCell(cell), s: { fs: 11, ...(cell.row === 0 ? { bg: { rgb: '#FFF0D6' }, bl: 1 } : {}) } };
  }
  const widths = [95, 300, 75, 110, 170, 80, 75, 75, 75, 110, 100];
  const columnData = Object.fromEntries(widths.map((w, index) => [index, { w }]));
  for (let column = BASE_COLUMNS; column < analysis.columnCount; column++) columnData[column] = { w: analysis.widths[column] ?? 160 };
  const workbook = api.createWorkbook({ id: 'purchasing-workbook', name: '仕入比較', sheetOrder: ['comparison'], sheets: { comparison: { id: 'comparison', name: '仕入比較シート', rowCount: analysis.rowCount, columnCount: analysis.columnCount, defaultRowHeight: 32, cellData, columnData } } });
  sheet = workbook.getActiveSheet();
  sheet.setFrozenRows(1); sheet.setFrozenColumns(2);
  api.addEvent(api.Event.BeforeSheetEditStart, (params) => {
    if (params.column < BASE_COLUMNS && (params.row < 1 || params.row > workspace.items.length || params.column < 2 || params.column > 4)) params.cancel = true;
  });
  api.addEvent(api.Event.SheetValueChanged, () => {
    if (syncing) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { try { readSheet(); } catch (error) { notify(error.message, true); syncSheet(); } }, 100);
  });
  api.addEvent(api.Event.BeforeCommandExecute, (event) => {
    // Keep the application-owned columns and product rows in stable positions.
    if (!changingColumns && /^sheet\.command\.(insert|remove|move)-(row|col)/.test(event.id)) event.cancel = true;
  });
  api.addEvent(api.Event.CommandExecuted, (event) => {
    if (!syncing && event.id === 'sheet.mutation.set-worksheet-col-width') {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => { try { readSheet(); } catch (error) { notify(error.message, true); } }, 100);
    }
  });
  api.addEvent(api.Event.SelectionChanged, () => {
    const current = sheet.getSelection()?.getCurrentCell();
    if (!current || current.actualColumn < BASE_COLUMNS) return;
    $('#cell-address').value = `${columnName(current.actualColumn)}${current.actualRow + 1}`;
    const range = sheet.getRange(current.actualRow, current.actualColumn);
    $('#cell-value').value = range.getFormula() || (range.getValue() ?? '');
    updateCellResult();
  });
  api.getFormula().calculationResultApplied(updateCellResult);
  refreshCellEditor();
  window.addEventListener('pagehide', () => univer.dispose(), { once: true });
  // Canvas existence alone does not mean scroll/edit controllers are registered.
  await new Promise((resolve) => {
    if (api.getCurrentLifecycleStage() >= api.Enum.LifecycleStages.Rendered) return resolve();
    const subscription = api.addEvent(api.Event.LifeCycleChanged, ({ stage }) => {
      if (stage >= api.Enum.LifecycleStages.Rendered) { subscription.dispose(); resolve(); }
    });
  });
  await new Promise(requestAnimationFrame);
  document.querySelectorAll('[data-boot-disabled]').forEach((element) => { element.disabled = false; element.removeAttribute('data-boot-disabled'); });
  $('#main-content').setAttribute('aria-busy', 'false');
  document.documentElement.dataset.appReady = 'true';
}
async function showPage(page) {
  if (!['workspace', 'plans', 'master'].includes(page)) return;
  if (!$('#workspace-page').hidden) flushWorkspace();
  // Fetch before switching so a failed request leaves the current screen usable.
  if (page === 'plans') plans = await request('/api/plans');
  for (const name of ['workspace', 'plans', 'master']) $(`#${name}-page`).hidden = name !== page;
  document.querySelectorAll('nav [data-page]').forEach((b) => b.toggleAttribute('aria-current', false));
  $(`nav [data-page="${page}"]`).setAttribute('aria-current', 'page');
  if (page === 'plans') renderPlans();
  if (page === 'master') renderMaster();
  if (page === 'workspace') refreshSheet();
  document.querySelector('.tools-menu').open = false;
  if (window.matchMedia('(max-width: 600px)').matches) setSidebarCollapsed(true);
  document.title = `Kurashi Ledger — ${{ workspace: '仕入れ比較', plans: '保存した発注案', master: '商品・仕入先' }[page]}`;
}
const planDate = (value) => new Intl.DateTimeFormat('ja-JP', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
const planBadge = (plan) => `<span class="badge ${plan.status === 'confirmed' ? 'neutral' : 'warning'}">${plan.status === 'confirmed' ? '確定済み' : '下書き'}</span>`;
function renderPlans() {
  for (const status of ['all', 'draft', 'confirmed']) $('#plans-count-' + status).textContent = String(plans.filter((plan) => status === 'all' || plan.status === status).length);
  document.querySelectorAll('[data-plan-filter]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.planFilter === plansFilter)));
  const query = $('#plan-search').value.trim().normalize('NFKC').toLocaleLowerCase('ja-JP');
  const visible = plans.filter((plan) => (plansFilter === 'all' || plan.status === plansFilter) && plan.name.normalize('NFKC').toLocaleLowerCase('ja-JP').includes(query));
  if (!visible.some((plan) => plan.id === selectedPlanId)) selectedPlanId = visible[0]?.id ?? null;
  if (!visible.length) {
    $('#plans-list').innerHTML = plans.length
      ? '<div class="empty-state"><h2>該当する発注案はありません</h2><p>検索語や状態の絞り込みを変更してください。</p><button id="clear-plan-filters">絞り込みを解除</button></div>'
      : '<div class="empty-state"><h2>発注案はまだありません</h2><p>仕入れ比較で条件を調整し、「発注案を保存」から追加してください。</p><button data-page="workspace">仕入れ比較へ</button></div>';
  } else {
    $('#plans-list').innerHTML = `<div class="plans-table-wrap"><table class="plans-table" aria-label="保存した発注案の比較"><thead><tr>${['発注案名', '状態', '送料込み総額', '送料', '発注先', '余剰', '仕入条件', '保存日時'].map((label, i) => `<th scope="col"${i >= 2 && i <= 5 ? ' class="number"' : ''}>${label}</th>`).join('')}</tr></thead><tbody>${visible.map((plan) => `<tr data-plan-row="${plan.id}" aria-selected="${plan.id === selectedPlanId}"><td><button class="plan-select" data-select-plan="${plan.id}" aria-pressed="${plan.id === selectedPlanId}" aria-controls="plan-detail">${esc(plan.name)}</button></td><td>${planBadge(plan)}</td><td class="number plan-total">${yen(plan.result.total)}</td><td class="number">${yen(plan.result.shipping)}</td><td class="number">${plan.result.suppliers.length}社</td><td class="number">${plan.result.surplus}個</td><td><span class="badge ${plan.result.canConfirm ? 'success' : 'warning'}">${plan.result.canConfirm ? '条件OK' : '要確認'}</span></td><td><time datetime="${esc(plan.createdAt)}">${esc(planDate(plan.createdAt))}</time></td></tr>`).join('')}</tbody></table></div>`;
  }
  renderPlanDetail();
}
function renderPlanDetail() {
  const plan = plans.find((plan) => plan.id === selectedPlanId), detail = $('#plan-detail');
  detail.hidden = !plan;
  if (!plan) { detail.innerHTML = ''; return; }
  const confirmed = plan.status === 'confirmed', ready = plan.result.canConfirm && plan.reason.trim();
  const analysis = plan.workspace.analysis;
  const hasAnalysis = analysis && analysis.cells.some((cell) => cell.column >= BASE_COLUMNS && (cell.row > 0 || cell.value !== '自由試算'));
  detail.innerHTML = `<div class="plan-detail-header"><div class="plan-title"><h2>${esc(plan.name)}</h2>${planBadge(plan)}</div><div class="plan-actions"><button class="delete-plan-button" data-delete-plan="${plan.id}" aria-label="この発注案を削除">削除</button><button data-load-plan="${plan.id}">読み込んで調整</button>${confirmed ? '' : `<button class="primary" data-confirm-plan="${plan.id}" ${ready ? '' : 'disabled'}>この案を確定</button>`}</div></div>
    <div class="plan-condition">${plan.result.canConfirm ? '<span class="condition-ok">すべての仕入条件を満たしています</span>' : '<span class="badge warning">仕入条件の確認が必要です</span>'}<span>${confirmed ? '確定した内容を仕入先別CSVに出力できます' : '確定後に仕入先別CSVを出力できます'}</span></div>
    ${plan.result.issues.length ? `<div class="issues">${issuesMarkup(plan.result.issues)}</div>` : ''}
    ${!confirmed && !plan.reason.trim() ? '<div class="issues">確定するには選定理由が必要です。「読み込んで調整」から理由を付けて新しい案を保存してください。</div>' : ''}
    <div class="plan-detail-body"><div><h3>選定理由</h3><p class="plan-reason">${esc(plan.reason || '選定理由は未記入です。')}</p><div class="analysis-note"><svg class="icon" aria-hidden="true"><use href="#icon-grid"/></svg><div><strong>${hasAnalysis ? '追加した列・数式も保存済み' : '保存時点の仕入条件を保持'}</strong><p>読み込んで、続きから編集できます</p></div></div></div>
    <div class="plan-suppliers"><h3>仕入先別の内訳</h3><div class="table-scroll"><table aria-label="選択した発注案の仕入先別内訳"><thead><tr><th scope="col">仕入先</th><th scope="col" class="number">商品代</th><th scope="col" class="number">送料</th><th scope="col" class="number">合計</th></tr></thead><tbody>${plan.result.suppliers.map((group) => `<tr><td>${esc(group.name)}</td><td class="number">${yen(group.goods)}</td><td class="number">${yen(group.shipping)}</td><td class="number">${yen(group.total)}</td></tr>`).join('')}</tbody><tfoot><tr><td>合計</td><td class="number">${yen(plan.result.goods)}</td><td class="number">${yen(plan.result.shipping)}</td><td class="number">${yen(plan.result.total)}</td></tr></tfoot></table></div>${confirmed ? `<div class="csv-links">${plan.result.suppliers.map((group) => `<a class="csv-link" href="/api/plans/${plan.id}/csv?supplier=${encodeURIComponent(group.name)}">${esc(group.name)} CSV ↓</a>`).join('')}</div>` : ''}</div></div>
    <p class="plan-timestamp">保存：${esc(new Date(plan.createdAt).toLocaleString('ja-JP'))}${confirmed ? ` ／ 確定：${esc(new Date(plan.confirmedAt).toLocaleString('ja-JP'))}` : ''} ／ 金額は税抜</p>`;
}
$('#plan-search').addEventListener('input', renderPlans);
$('#cancel-delete-plan').addEventListener('click', () => { if (!deletingPlan) $('#delete-plan-dialog').close(); });
$('#delete-plan-dialog').addEventListener('cancel', (event) => { if (deletingPlan) event.preventDefault(); });
$('#delete-plan-dialog').addEventListener('close', () => { pendingDeletePlan = null; });
$('#delete-plan-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pendingDeletePlan || deletingPlan) return;
  const plan = pendingDeletePlan;
  deletingPlan = true;
  $('#confirm-delete-plan').disabled = true; $('#cancel-delete-plan').disabled = true;
  $('#delete-plan-error').hidden = true;
  try {
    await request(`/api/plans/${plan.id}`, 'DELETE', {});
    plans = plans.filter((entry) => entry.id !== plan.id);
    $('#delete-plan-dialog').close();
    renderPlans();
    notify(`「${plan.name}」を削除しました。`);
    $('#plans-list button')?.focus();
  } catch (error) {
    $('#delete-plan-error').textContent = error.message; $('#delete-plan-error').hidden = false;
  } finally {
    deletingPlan = false;
    $('#confirm-delete-plan').disabled = false; $('#cancel-delete-plan').disabled = false;
  }
});
function supplierFields() {
  return `<table><thead><tr><th>仕入先</th><th>通常送料</th><th>送料無料ライン</th><th>最低注文金額</th></tr></thead><tbody>${Object.entries(workspace.suppliers).map(([name, rule], index) => `<tr><td>${esc(name)}</td>${['shippingFee', 'freeThreshold', 'minOrder'].map((key) => `<td><input type="number" min="0" max="100000000" step="1" value="${rule[key] ?? ''}" data-supplier-index="${index}" data-key="${key}" aria-label="${esc(name)} ${key === 'shippingFee' ? '通常送料' : key === 'freeThreshold' ? '送料無料ライン' : '最低注文金額'}"></td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function readSupplierFields(next, container) {
  const names = Object.keys(next.suppliers);
  container.querySelectorAll('[data-supplier-index]').forEach((input) => {
    if (!input.checkValidity()) throw new Error('送料・注文条件は0〜100000000の整数、または未確認の場合は空欄にしてください。');
    next.suppliers[names[Number(input.dataset.supplierIndex)]][input.dataset.key] = input.value === '' ? null : Number(input.value);
  });
}
function renderMaster() {
  $('#supplier-fields').innerHTML = supplierFields();
  $('#quote-fields').innerHTML = `<table><thead><tr><th>商品</th><th>仕入先</th><th>単価</th><th>発注単位</th><th>納品可能日</th></tr></thead><tbody>${workspace.items.flatMap((item, index) => Object.entries(item.quotes).map(([name, quote], qi) => `<tr><td>${esc(item.code)} ${esc(item.name)}</td><td>${esc(name)}</td>${['unitPrice', 'lot', 'deliveryDate'].map((key) => `<td><input type="${key === 'deliveryDate' ? 'date' : 'number'}" ${key !== 'deliveryDate' ? `min="${key === 'lot' ? 1 : 0}" max="${key === 'lot' ? 1000000 : 100000000}" step="1" required` : ''} value="${quote[key] ?? ''}" data-item-index="${index}" data-quote-index="${qi}" data-key="${key}" aria-label="${esc(item.code)} ${esc(name)} ${key === 'unitPrice' ? '単価' : key === 'lot' ? '発注単位' : '納品可能日'}"></td>`).join('')}</tr>`)).join('')}</tbody></table>`;
}
document.addEventListener('click', safely(async (event) => {
  const row = event.target.closest('[data-plan-row]');
  if (row) {
    selectedPlanId = Number(row.dataset.planRow);
    document.querySelectorAll('[data-plan-row]').forEach((entry) => entry.setAttribute('aria-selected', String(Number(entry.dataset.planRow) === selectedPlanId)));
    document.querySelectorAll('[data-select-plan]').forEach((entry) => entry.setAttribute('aria-pressed', String(Number(entry.dataset.selectPlan) === selectedPlanId)));
    renderPlanDetail();
  }
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.dataset.page) await showPage(button.dataset.page);
  if (button.dataset.sheet) {
    flushWorkspace();
    document.querySelectorAll('[data-sheet]').forEach((b) => b.setAttribute('aria-selected', String(b === button)));
    for (const name of ['comparison', 'summary', 'shipping']) $(`#${name}-panel`).hidden = name !== button.dataset.sheet;
    $('.sheet-actions').hidden = button.dataset.sheet !== 'comparison';
    $('#sheet-hint').textContent = button.dataset.sheet === 'comparison' ? comparisonHint : button.dataset.sheet === 'shipping' ? '通常送料・送料無料ライン・最低注文金額を編集して保存できます。' : '仕入比較シートと送料・注文条件から自動集計しています。条件の変更は「送料・注文条件」で行います。';
    if (button.dataset.sheet === 'comparison') { window.dispatchEvent(new Event('resize')); sheet.refreshCanvas(); }
  }
  if (button.dataset.preset) {
    if (button.dataset.preset === 'cheapest') change(applyPreset(workspace, 'cheapest'));
    document.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
  }
  if (button.dataset.planFilter) { plansFilter = button.dataset.planFilter; renderPlans(); }
  if (button.id === 'clear-plan-filters') { plansFilter = 'all'; $('#plan-search').value = ''; renderPlans(); }
  if (button.dataset.deletePlan) {
    pendingDeletePlan = plans.find((plan) => plan.id === Number(button.dataset.deletePlan));
    if (!pendingDeletePlan) return;
    $('#delete-plan-name').textContent = `「${pendingDeletePlan.name}」を削除しますか？`;
    $('#delete-confirmed-warning').hidden = pendingDeletePlan.status !== 'confirmed';
    $('#delete-plan-error').hidden = true;
    $('#delete-plan-dialog').showModal(); $('#cancel-delete-plan').focus();
  }
  if (button.dataset.loadPlan) {
    const plan = plans.find((p) => p.id === Number(button.dataset.loadPlan));
    change(structuredClone(plan.workspace), true); await showPage('workspace'); notify(`「${plan.name}」を読み込みました。変更後は新しい案として保存できます。`);
  }
  if (button.dataset.confirmPlan) {
    button.disabled = true;
    try { await request(`/api/plans/${button.dataset.confirmPlan}/confirm`, 'POST', {}); await showPage('plans'); notify('発注案を確定しました。仕入先別CSVを出力できます。'); }
    finally { button.disabled = false; }
  }
}));
$('#apply-single').addEventListener('click', safely(() => {
  const name = $('#supplier-preset').value;
  const missing = workspace.items.filter((item) => !Object.hasOwn(item.quotes, name));
  change(applyPreset(workspace, name));
  document.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  if (missing.length) notify(`${name}の見積がない${missing.length}品目は、現在の仕入先を維持しました。`);
}));
$('#edit-item').addEventListener('change', fillQuickEdit);
function addAnalysisColumn(insertBeforeSelection = false) {
  flushSheet();
  const count = sheet.getMaxColumns();
  if (count >= BASE_COLUMNS + MAX_ANALYSIS_COLUMNS) throw new Error(`試算列は最大${MAX_ANALYSIS_COLUMNS}列です。`);
  const column = insertBeforeSelection ? selectedAnalysisColumn() : count;
  syncing = true; changingColumns = true;
  try {
    if (column === count) sheet.insertColumnsAfter(count - 1, 1);
    else sheet.insertColumns(column, 1);
    sheet.setColumnWidth(column, 160);
    sheet.getRange(0, column).setValue({ v: $('#column-name').value.trim() || '自由試算', t: 1 });
    sheet.getRange(0, column).setBackgroundColor('#FFF0D6').setFontWeight('bold');
  } finally { syncing = false; changingColumns = false; }
  readSheet(); selectAnalysisCell(1, column); $('#column-name').value = '';
}
$('#open-column').addEventListener('click', () => { $('#column-error').hidden = true; $('#column-dialog').showModal(); $('#column-name').focus(); });
$('#cancel-column').addEventListener('click', () => $('#column-dialog').close());
$('#column-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try { addAnalysisColumn(); $('#column-dialog').close(); }
  catch (error) { $('#column-error').textContent = error.message; $('#column-error').hidden = false; }
});
$('#insert-column').addEventListener('click', safely(() => addAnalysisColumn(true)));
$('#delete-column').addEventListener('click', safely(() => {
  flushSheet();
  const column = selectedAnalysisColumn();
  syncing = true; changingColumns = true;
  try { sheet.deleteColumns(column, 1); }
  finally { syncing = false; changingColumns = false; }
  readSheet();
  if (sheet.getMaxColumns() > BASE_COLUMNS) selectAnalysisCell(1, Math.min(column, sheet.getMaxColumns() - 1));
  notify('試算列を削除しました。参照先がなくなった数式は表内で確認してください。');
}));
$('#add-example').addEventListener('click', safely(() => {
  flushSheet();
  const column = sheet.getMaxColumns();
  if (column + 3 > BASE_COLUMNS + MAX_ANALYSIS_COLUMNS) throw new Error('試算例には3列分の空きが必要です。');
  const price = columnName(column), profit = columnName(column + 1), last = workspace.items.length + 1;
  const values = [['販売予定単価', '粗利額（送料除外）', '粗利率（%）'], ...result.rows.map((r, i) => [Math.ceil(r.unitPrice * 1.5), { f: `=ROUND((${price}${i + 2}-F${i + 2})*H${i + 2},0)` }, { f: `=IFERROR(ROUND(${profit}${i + 2}/(${price}${i + 2}*H${i + 2})*100,1),0)` }]), ['合計', { f: `=SUM(${profit}2:${profit}${last})` }, { f: `=IFERROR(ROUND(SUM(${profit}2:${profit}${last})/SUMPRODUCT(${price}2:${price}${last},H2:H${last})*100,1),0)` }]];
  syncing = true; changingColumns = true;
  try {
    sheet.insertColumnsAfter(column - 1, 3);
    sheet.setColumnWidths(column, 3, 170);
    sheet.getRange(0, column, values.length, 3).setValues(values);
    sheet.getRange(0, column, 1, 3).setBackgroundColor('#FFF0D6').setFontWeight('bold');
  } finally { syncing = false; changingColumns = false; }
  readSheet(); selectAnalysisCell(1, column + 1);
  notify('販売予定単価・粗利額・粗利率の試算例を追加しました。販売単価を変えると再計算されます（粗利は送料を含まず、発注数分を販売する想定）。');
}));
$('#cell-address').addEventListener('change', () => {
  try {
    const { row, column } = cellPosition($('#cell-address').value);
    selectAnalysisCell(row, column);
  } catch { updateCellResult(); }
});
$('#cell-tools > summary').addEventListener('click', () => { if (!$('#cell-tools').open && sheet) refreshCellEditor(); });
$('#cell-form').addEventListener('submit', safely((event) => {
  event.preventDefault(); flushSheet();
  const { row, column } = cellPosition($('#cell-address').value), input = $('#cell-value').value;
  let value;
  if (input.startsWith('=')) value = { f: input, v: null, p: null };
  else {
    const number = input.trim() !== '' && !input.startsWith("'") ? Number(input) : NaN;
    const literal = input.startsWith("'") ? input.slice(1) : Number.isFinite(number) ? number : input;
    value = { v: literal, f: null, p: null, t: typeof literal === 'number' ? 2 : 1 };
  }
  sheet.getRange(row, column).setValue(value);
  readSheet(); selectAnalysisCell(row, column);
}));
$('#item-form').addEventListener('submit', safely((event) => {
  event.preventDefault();
  const next = structuredClone(workspace), item = next.items[Number($('#edit-item').value)];
  item.requiredQty = Number($('#edit-quantity').value); item.desiredDate = $('#edit-date').value; item.selectedSupplier = $('#edit-supplier').value;
  change(next);
}));
$('#save-workspace').addEventListener('click', safely(async () => {
  flushWorkspace();
  const atRevision = revision;
  await request('/api/workspace', 'PUT', { workspace: structuredClone(workspace) });
  markSaved(atRevision); notify('作業内容をPC内に保存しました。');
}));
$('#open-save').addEventListener('click', safely(() => { flushWorkspace(); $('#save-dialog').showModal(); $('#plan-name').focus(); }));
$('#cancel-save').addEventListener('click', () => $('#save-dialog').close());
$('#plan-form').addEventListener('submit', safely(async (event) => {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try {
    const atRevision = revision;
    const savedPlan = await request('/api/plans', 'POST', { workspace: structuredClone(workspace), name: $('#plan-name').value, reason: $('#plan-reason').value });
    selectedPlanId = savedPlan.id; plansFilter = 'all'; $('#plan-search').value = '';
    markSaved(atRevision); $('#save-dialog').close(); event.target.reset(); await showPage('plans'); notify('発注案を下書き保存しました。');
  } finally { button.disabled = false; }
}));
$('#master-form').addEventListener('submit', safely(async (event) => {
  event.preventDefault();
  const next = structuredClone(workspace);
  readSupplierFields(next, $('#supplier-fields'));
  $('#quote-fields').querySelectorAll('[data-quote-index]').forEach((input) => {
    const quotes = next.items[Number(input.dataset.itemIndex)].quotes, name = Object.keys(quotes)[Number(input.dataset.quoteIndex)];
    quotes[name][input.dataset.key] = input.dataset.key === 'deliveryDate' ? input.value || null : Number(input.value);
  });
  calculate(next);
  await request('/api/workspace', 'PUT', { workspace: next });
  change(next); markSaved(revision); notify('見積条件を保存しました。保存済みの発注案は変更していません。');
}));
$('#shipping-fields').addEventListener('input', () => {
  shippingDirty = true; revision++;
  $('#save-status').className = 'save-status warning'; $('#save-status').textContent = '変更あり（未保存）';
});
$('#shipping-form').addEventListener('submit', safely(async (event) => {
  event.preventDefault();
  flushWorkspace();
  const atRevision = revision;
  const button = event.submitter; button.disabled = true;
  try {
    await request('/api/workspace', 'PUT', { workspace: structuredClone(workspace) });
    markSaved(atRevision);
    notify('送料・注文条件を保存しました。仕入先別集計に反映しました。');
  } finally { button.disabled = false; }
}));
window.addEventListener('beforeunload', (event) => {
  if ($('#save-status').textContent.includes('未保存')) { event.preventDefault(); event.returnValue = ''; }
});
try {
  // Do not make the editor's ancestor inert: it prevents the native editor from
  // establishing its DOM selection, even after inert is removed.
  document.querySelectorAll('main button, main input, main select, main textarea, nav button').forEach((element) => {
    if (!element.disabled) { element.disabled = true; element.setAttribute('data-boot-disabled', ''); }
  });
  $('#main-content').setAttribute('aria-busy', 'true');
  ({ workspace, result } = await request('/api/workspace'));
  workspace.analysis ??= createAnalysis(workspace.items.length);
  render(); await initSheet(); markSaved(revision);
} catch (error) { notify(`起動できませんでした：${error.message}`, true); }
