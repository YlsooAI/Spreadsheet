'use strict';

// Converts between the app document model and an Excel .xlsx workbook.

let ExcelJS = null;
try {
  ExcelJS = require('exceljs');
} catch (error) {
  ExcelJS = null;
}

const MIN_COL = 40;
const MAX_COL = 600;
const MIN_ROW = 18;
const MAX_ROW = 240;
const DEFAULT_COL = 110;
const DEFAULT_ROW = 24;
const GRID_ROWS = 300;
const GRID_COLS = 52;

function colName(index) {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function parseRef(ref) {
  const match = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$/.exec(String(ref).trim());
  if (!match) return null;
  let column = 0;
  for (const ch of match[1].toUpperCase()) column = column * 26 + (ch.charCodeAt(0) - 64);
  return { r: parseInt(match[2], 10) - 1, c: column - 1 };
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function hexColor(argb) {
  if (!argb || typeof argb !== 'string') return null;
  const hex = argb.length >= 6 ? argb.slice(-6) : argb;
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return '#' + hex.toLowerCase();
}

function argbFor(hex) {
  return 'FF' + String(hex).replace('#', '').toUpperCase();
}

function pxToChars(px) {
  return Math.max(4, (px - 5) / 7);
}

function charsToPx(width) {
  return Math.round(width * 7 + 5);
}

function formatToNumFmt(fmt) {
  if (fmt === 'currency') return '$#,##0.00';
  if (fmt === 'percent') return '0.00%';
  if (fmt === 'number') return '#,##0.00';
  if (fmt === 'int') return '#,##0';
  return null;
}

function numFmtToFormat(numFmt) {
  if (!numFmt) return null;
  const text = String(numFmt);
  if (text.includes('%')) return 'percent';
  if (text.includes('$') || text.includes('\u00a3') || text.includes('\u20ac')) return 'currency';
  if (text.includes('.')) return 'number';
  if (text.includes(',')) return 'int';
  return null;
}

function isDateValue(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function dateText(value) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

function rawFromValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  if (isDateValue(value)) return dateText(value);
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text || '').join('');
    if (typeof value.text === 'string') return value.text;
    if (typeof value.error === 'string') return value.error;
    if (value.result !== undefined && value.result !== null) return rawFromValue(value.result);
  }
  return '';
}

function rawFromCell(cell) {
  if (cell.formula) return '=' + String(cell.formula);
  // A shared formula keeps only a link to the first cell. Keep its result
  // instead, so the sheet shows the correct number.
  if (cell.sharedFormula) return rawFromValue(cell.result);
  if (cell.value && typeof cell.value === 'object' && typeof cell.value.formula === 'string') {
    return '=' + cell.value.formula;
  }
  return rawFromValue(cell.value);
}

function styleFromCell(cell) {
  const style = {};
  const font = cell.font || {};
  if (font.bold) style.b = true;
  if (font.italic) style.i = true;
  if (font.underline) style.u = true;
  const color = font.color && hexColor(font.color.argb);
  if (color) style.color = color;
  if (font.size) style.size = clamp(Math.round(Number(font.size)), 6, 72);

  const alignment = cell.alignment || {};
  if (alignment.horizontal && ['left', 'center', 'right'].includes(alignment.horizontal)) {
    style.al = alignment.horizontal;
  }
  if (alignment.wrapText) style.wrap = true;

  const fill = cell.fill;
  if (fill && fill.type === 'pattern' && fill.fgColor) {
    const fillColor = hexColor(fill.fgColor.argb);
    if (fillColor) style.fill = fillColor;
  }

  const fmt = numFmtToFormat(cell.numFmt);
  if (fmt) style.fmt = fmt;

  const border = cell.border || {};
  const has = (side) => side && side.style && side.style !== 'none';
  if (has(border.top)) style.bt = true;
  if (has(border.bottom)) style.bb = true;
  if (has(border.left)) style.bl = true;
  if (has(border.right)) style.br = true;
  if (style.bt || style.bb || style.bl || style.br) {
    const thick = ['medium', 'thick'].includes(border.top && border.top.style) ||
      ['medium', 'thick'].includes(border.bottom && border.bottom.style) ||
      ['medium', 'thick'].includes(border.left && border.left.style) ||
      ['medium', 'thick'].includes(border.right && border.right.style);
    if (thick) style.bw = 'thick';
  }

  return style;
}

function modelToWorkbook(model) {
  if (!ExcelJS) throw new Error('The Excel library is not installed');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Yavqo Spreadsheet';
  workbook.created = new Date();

  const sheets = Array.isArray(model && model.sheets) && model.sheets.length
    ? model.sheets
    : [{ name: 'Sheet1', cells: {} }];

  const usedNames = new Set();
  for (const source of sheets) {
    let safeName = String(source.name || 'Sheet1').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1';
    const baseName = safeName;
    let suffix = 2;
    while (usedNames.has(safeName.toLowerCase())) {
      safeName = (baseName.slice(0, 27) + ' (' + suffix + ')').slice(0, 31);
      suffix++;
    }
    usedNames.add(safeName.toLowerCase());
    const freeze = source.freeze && (source.freeze.r || source.freeze.c)
      ? [{ state: 'frozen', xSplit: source.freeze.c || 0, ySplit: source.freeze.r || 0, topLeftCell: colName(source.freeze.c || 0) + ((source.freeze.r || 0) + 1) }]
      : [];
    const worksheet = workbook.addWorksheet(safeName, { views: freeze });
    if (source.color && /^#[0-9a-f]{6}$/i.test(source.color)) {
      try {
        worksheet.properties.tabColor = { argb: argbFor(source.color) };
      } catch (error) {
        // Tab colors are optional.
      }
    }

    const widths = Array.isArray(source.widths) ? source.widths : [];
    const heights = Array.isArray(source.heights) ? source.heights : [];

    widths.forEach((width, index) => {
      const px = typeof width === 'number' && width > 0 ? clamp(width, MIN_COL, MAX_COL) : DEFAULT_COL;
      worksheet.getColumn(index + 1).width = pxToChars(px);
    });
    heights.forEach((height, index) => {
      if (typeof height !== 'number' || height <= 0) return;
      const px = clamp(height, MIN_ROW, MAX_ROW);
      worksheet.getRow(index + 1).height = px * 0.75;
    });

    const cells = source.cells && typeof source.cells === 'object' ? source.cells : {};
    for (const [ref, entry] of Object.entries(cells)) {
      const pos = parseRef(ref);
      if (!pos || !entry) continue;
      const target = worksheet.getCell(pos.r + 1, pos.c + 1);
      const raw = entry.raw === undefined || entry.raw === null ? '' : String(entry.raw);
      if (raw !== '') {
        if (raw[0] === '=') target.value = { formula: raw.slice(1) };
        else if (raw === 'TRUE' || raw === 'FALSE') target.value = raw === 'TRUE';
        else if (raw.trim() !== '' && Number.isFinite(Number(raw)) && /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(raw.trim())) {
          target.value = Number(raw.trim());
        } else target.value = raw;
      }

      const style = entry.style || {};
      const font = { name: 'Calibri', size: clamp(Number(style.size) || 11, 6, 72) };
      if (style.b) font.bold = true;
      if (style.i) font.italic = true;
      if (style.u) font.underline = true;
      if (style.color) font.color = { argb: argbFor(style.color) };
      target.font = font;

      const alignment = { vertical: 'middle', horizontal: style.al || 'general' };
      if (style.wrap) alignment.wrapText = true;
      target.alignment = alignment;

      if (style.fill) target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argbFor(style.fill) } };
      const numFmt = formatToNumFmt(style.fmt);
      if (numFmt) target.numFmt = numFmt;

      const border = {};
      const weight = style.bw === 'thick' ? 'medium' : 'thin';
      if (style.bt) border.top = { style: weight };
      if (style.bb) border.bottom = { style: weight };
      if (style.bl) border.left = { style: weight };
      if (style.br) border.right = { style: weight };
      if (Object.keys(border).length) target.border = border;
    }

    const merges = Array.isArray(source.merges) ? source.merges : [];
    for (const merge of merges) {
      if (!merge) continue;
      const r1 = Number(merge.r1);
      const c1 = Number(merge.c1);
      const r2 = Number(merge.r2);
      const c2 = Number(merge.c2);
      if (![r1, c1, r2, c2].every(Number.isInteger)) continue;
      if (r1 === r2 && c1 === c2) continue;
      worksheet.mergeCells(r1 + 1, c1 + 1, r2 + 1, c2 + 1);
    }
  }

  return workbook;
}

function workbookToModel(workbook) {
  let truncated = false;

  const sheets = workbook.worksheets.map((worksheet) => {
    const cells = {};
    let maxC = -1;

    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
        if (rowNumber > GRID_ROWS || columnNumber > GRID_COLS) {
          truncated = true;
          return;
        }
        const raw = rawFromCell(cell);
        const style = styleFromCell(cell);
        if (raw === '' && Object.keys(style).length === 0) return;
        cells[colName(columnNumber - 1) + rowNumber] = { raw, style };
        if (columnNumber - 1 > maxC) maxC = columnNumber - 1;
      });
    });

    const widths = [];
    for (let c = 0; c <= maxC; c++) {
      const column = worksheet.getColumn(c + 1);
      const chars = Number(column && column.width);
      if (Number.isFinite(chars) && chars > 0) widths[c] = clamp(charsToPx(chars), MIN_COL, MAX_COL);
    }

    const heights = [];
    const rowCount = Math.min(worksheet.rowCount || 0, 1000);
    for (let r = 0; r < rowCount; r++) {
      const row = worksheet.getRow(r + 1);
      const points = Number(row && row.height);
      if (Number.isFinite(points) && points > 0) heights[r] = clamp(Math.round(points / 0.75), MIN_ROW, MAX_ROW);
    }

    const merges = [];
    const model = worksheet.model;
    const mergeList = model && Array.isArray(model.merges) ? model.merges : [];
    for (const range of mergeList) {
      const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(String(range));
      if (!match) continue;
      const merge = {
        r1: parseInt(match[2], 10) - 1,
        c1: parseRef(match[1] + '1').c,
        r2: parseInt(match[4], 10) - 1,
        c2: parseRef(match[3] + '1').c
      };
      if (merge.r2 >= GRID_ROWS || merge.c2 >= GRID_COLS) truncated = true;
      merges.push(merge);
    }

    const view = worksheet.views && worksheet.views[0];
    const freeze = view && view.state === 'frozen'
      ? { r: Math.max(0, Number(view.ySplit) || 0), c: Math.max(0, Number(view.xSplit) || 0) }
      : { r: 0, c: 0 };

    const sheet = { name: worksheet.name, cells };
    const tabColor = worksheet.properties && worksheet.properties.tabColor;
    if (tabColor) {
      const parsed = hexColor(tabColor.argb || tabColor);
      if (parsed) sheet.color = parsed;
    }
    if (widths.some((w) => typeof w === 'number')) {
      const filled = [];
      for (let i = 0; i < widths.length; i++) filled.push(typeof widths[i] === 'number' ? widths[i] : null);
      sheet.widths = filled;
    }
    if (heights.some((h) => typeof h === 'number')) {
      const filled = [];
      for (let i = 0; i < heights.length; i++) filled.push(typeof heights[i] === 'number' ? heights[i] : null);
      sheet.heights = filled;
    }
    if (merges.length) sheet.merges = merges;
    if (freeze.r || freeze.c) sheet.freeze = freeze;
    return sheet;
  });

  const model = {
    app: 'Yavqo Spreadsheet',
    version: 5,
    active: 0,
    sheets: sheets.length ? sheets : [{ name: 'Sheet1', cells: {} }]
  };
  if (truncated) model.truncated = true;
  return model;
}

async function readWorkbook(filePath) {
  if (!ExcelJS) throw new Error('The Excel library is not installed');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  return workbookToModel(workbook);
}

async function writeWorkbook(filePath, model) {
  const workbook = modelToWorkbook(model);
  await workbook.xlsx.writeFile(filePath);
}

module.exports = {
  modelToWorkbook,
  workbookToModel,
  readWorkbook,
  writeWorkbook,
  available: () => !!ExcelJS
};
