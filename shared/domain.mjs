export class ValidationError extends Error {}
const fail = (message) => { throw new ValidationError(message); };
const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
const text = (v, label, max = 200) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) fail(`${label}を入力してください（${max}文字以内）。`);
};
const integer = (v, label, min = 0, max = 100_000_000) => {
  if (!Number.isSafeInteger(v) || v < min || v > max) fail(`${label}は${min}〜${max}の整数にしてください。`);
};
const date = (v, label, nullable = false) => {
  if (nullable && v === null) return;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) fail(`${label}に有効な日付を入力してください。`);
};

export const BASE_COLUMNS = 11;
export const MAX_ANALYSIS_COLUMNS = 50;
export const MAX_ANALYSIS_ROWS = 300;
export function createAnalysis(itemCount = 6) {
  return { version: 1, rowCount: Math.max(60, itemCount + 12), columnCount: 12,
    cells: [{ row: 0, column: 11, value: '自由試算' }], widths: { 11: 160 } };
}
export function validateAnalysis(analysis, itemCount) {
  if (analysis === undefined) return; // Existing workspaces and saved plans remain readable.
  if (!object(analysis) || analysis.version !== 1 || !Array.isArray(analysis.cells) || !object(analysis.widths)) fail('試算列の保存形式が不正です。');
  integer(analysis.rowCount, '試算表の行数', itemCount + 1, MAX_ANALYSIS_ROWS);
  integer(analysis.columnCount, '試算表の列数', BASE_COLUMNS, BASE_COLUMNS + MAX_ANALYSIS_COLUMNS);
  if (analysis.cells.length > analysis.rowCount * (analysis.columnCount - BASE_COLUMNS)) fail('試算セルの件数が不正です。');
  const positions = new Set();
  for (const cell of analysis.cells) {
    if (!object(cell)) fail('試算セルの形式が不正です。');
    integer(cell.row, '試算セルの行', 0, analysis.rowCount - 1);
    integer(cell.column, '試算セルの列', BASE_COLUMNS, analysis.columnCount - 1);
    const position = `${cell.row}:${cell.column}`;
    if (positions.has(position)) fail('試算セルが重複しています。');
    positions.add(position);
    if (Object.hasOwn(cell, 'formula')) {
      if (typeof cell.formula !== 'string' || !cell.formula.startsWith('=') || cell.formula.length < 2 || cell.formula.length > 2000 || Object.hasOwn(cell, 'value')) fail('試算の数式が不正です（2000文字以内）。');
    } else {
      const value = cell.value;
      if (!(value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= 2000))) fail('試算セルは数値・文字列・真偽値にしてください（2000文字以内）。');
    }
    if (Object.keys(cell).some((key) => !['row', 'column', 'formula', 'value'].includes(key))) fail('試算セルに未対応の属性が含まれています。');
  }
  for (const [column, width] of Object.entries(analysis.widths)) {
    if (!/^\d+$/.test(column)) fail('試算列の幅が不正です。');
    integer(Number(column), '幅を保存する列', BASE_COLUMNS, analysis.columnCount - 1);
    integer(width, '列幅', 40, 600);
  }
}

export function validate(workspace) {
  if (!object(workspace) || !object(workspace.suppliers) || !Array.isArray(workspace.items)) fail('入力データの形式が不正です。');
  const suppliers = Object.entries(workspace.suppliers);
  if (!suppliers.length || suppliers.length > 50 || !workspace.items.length || workspace.items.length > 200) fail('商品は1〜200件、仕入先は1〜50社にしてください。');
  validateAnalysis(workspace.analysis, workspace.items.length);
  for (const [name, rule] of suppliers) {
    text(name, '仕入先名', 80);
    if (!object(rule)) fail('送料条件の形式が不正です。');
    for (const key of ['shippingFee', 'freeThreshold', 'minOrder']) if (rule[key] !== null) integer(rule[key], `${name}の送料・注文条件`);
  }
  const codes = new Set();
  for (const item of workspace.items) {
    if (!object(item)) fail('商品の形式が不正です。');
    text(item.code, '商品コード', 50); text(item.name, '商品名');
    if (codes.has(item.code)) fail('商品コードが重複しています。');
    codes.add(item.code);
    integer(item.requiredQty, `${item.code}の必要数`, 1, 1_000_000);
    date(item.desiredDate, `${item.code}の希望納期`);
    if (!object(item.quotes) || !Object.keys(item.quotes).length) fail('見積条件を登録してください。');
    if (!Object.hasOwn(item.quotes, item.selectedSupplier)) fail(`${item.code}の選択仕入先が見積にありません。`);
    for (const [name, quote] of Object.entries(item.quotes)) {
      if (!Object.hasOwn(workspace.suppliers, name) || !object(quote)) fail('見積の仕入先が不正です。');
      integer(quote.unitPrice, `${item.code}の単価`);
      integer(quote.lot, `${item.code}の発注単位`, 1, 1_000_000);
      date(quote.deliveryDate, `${item.code}の納品可能日`, true);
    }
  }
  return workspace;
}

export function calculate(workspace) {
  validate(workspace);
  const issues = [], groups = new Map();
  const rows = workspace.items.map((item) => {
    const supplier = item.selectedSupplier, quote = item.quotes[supplier];
    const orderQty = Math.ceil(item.requiredQty / quote.lot) * quote.lot;
    const goods = orderQty * quote.unitPrice;
    if (!Number.isSafeInteger(goods)) fail('商品代が計算上限を超えています。');
    const late = quote.deliveryDate !== null && quote.deliveryDate > item.desiredDate;
    if (late) issues.push(`${item.code}：納品可能日が希望納期を超えています。`);
    if (quote.deliveryDate === null) issues.push(`${item.code}：納品可能日が未確認です。`);
    const group = groups.get(supplier) ?? { name: supplier, count: 0, goods: 0, lateCount: 0 };
    group.count++; group.goods += goods; group.lateCount += Number(late); groups.set(supplier, group);
    return { code: item.code, name: item.name, requiredQty: item.requiredQty, desiredDate: item.desiredDate, supplier, ...quote, orderQty, surplus: orderQty - item.requiredQty, goods, late };
  });
  const suppliers = [...groups.values()].map((group) => {
    const rule = workspace.suppliers[group.name];
    const unknown = Object.values(rule).some((v) => v === null);
    if (unknown) issues.push(`${group.name}：送料・注文条件が未確認です。`);
    const belowMin = rule.minOrder !== null && group.goods < rule.minOrder;
    if (belowMin) issues.push(`${group.name}：最低注文金額まで${rule.minOrder - group.goods}円不足しています。`);
    const shipping = rule.freeThreshold !== null && group.goods >= rule.freeThreshold ? 0 : rule.shippingFee;
    return { ...group, ...rule, shipping, total: shipping === null ? null : group.goods + shipping, belowMin, unknown };
  });
  const goods = rows.reduce((sum, row) => sum + row.goods, 0);
  const shipping = suppliers.some((g) => g.shipping === null) ? null : suppliers.reduce((sum, g) => sum + g.shipping, 0);
  const total = shipping === null ? null : goods + shipping;
  if (!Number.isSafeInteger(goods) || (total !== null && !Number.isSafeInteger(total))) fail('合計が計算上限を超えています。');
  return { rows, suppliers, goods, shipping, total, surplus: rows.reduce((sum, row) => sum + row.surplus, 0), issues, canConfirm: issues.length === 0 };
}

export function applyPreset(workspace, preset) {
  const next = structuredClone(workspace);
  for (const item of next.items) {
    const entries = Object.entries(item.quotes);
    item.selectedSupplier = preset === 'cheapest'
      ? entries.reduce((best, entry) => entry[1].unitPrice < best[1].unitPrice ? entry : best)[0]
      : Object.hasOwn(item.quotes, preset) ? preset : item.selectedSupplier;
  }
  return next;
}

const csvCell = (v) => {
  let value = String(v ?? '');
  if (/^[\s]*[=+@-]/.test(value) || /^[\t\r\n]/.test(value)) value = `'${value}`;
  return `"${value.replaceAll('"', '""')}"`;
};
export function supplierCsv(result, supplier) {
  const group = result.suppliers.find((g) => g.name === supplier);
  if (!group) fail('仕入先が見つかりません。');
  const lines = [['仕入先', '商品コード', '商品名', '発注数', '単価（税抜）', '商品代（税抜）']];
  for (const row of result.rows.filter((r) => r.supplier === supplier)) lines.push([supplier, row.code, row.name, row.orderQty, row.unitPrice, row.goods]);
  lines.push([supplier, '', '商品代合計', '', '', group.goods], [supplier, '', '送料', '', '', group.shipping], [supplier, '', '総額（税抜）', '', '', group.total]);
  return '\uFEFF' + lines.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
