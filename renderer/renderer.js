(function () {
  'use strict';

  const Formula = window.Formula;
  const CellError = Formula.CellError;

  const COLS = 52;
  const ROWS = 300;
  const DEFAULT_SIZE = 13;
  const COL_WIDTH = 110;
  const MIN_COL_WIDTH = 40;
  const MAX_COL_WIDTH = 600;
  const ROW_HEIGHT = 24;
  const MIN_ROW_HEIGHT = 18;
  const MAX_ROW_HEIGHT = 240;
  const HEAD_H = 26;
  const HEAD_W = 46;
  const CHART_COLORS = ['#185abd', '#2b7cd3', '#77b0e6', '#a9ccf1', '#0f6b5c', '#f2a900'];
  const ZOOM_STEPS = [50, 75, 100, 125, 150, 200];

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

  function colIndex(letters) {
    let n = 0;
    for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  const keyOf = (r, c) => colName(c) + (r + 1);

  function refToRC(ref) {
    const match = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$/.exec(String(ref).trim());
    if (!match) throw new CellError('#REF!');
    const c = colIndex(match[1]);
    const r = parseInt(match[2], 10) - 1;
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) throw new CellError('#REF!');
    return { r, c };
  }

  // ---------- state ----------

  let sheets = [makeSheet('Sheet1')];
  let activeSheet = 0;
  let filePath = null;
  let dirty = false;
  let undoStack = [];
  let redoStack = [];
  let valueCache = new Map();
  let computing = new Set();
  let sel = { r: 0, c: 0, r2: 0, c2: 0 };
  let painted = [];
  let editing = false;
  let dragging = false;
  let resizing = null;
  let filling = null;
  let previewCells = [];
  let filterRange = null;
  let chartSeq = 0;
  let loadTruncated = false;
  let freezeDirty = true;
  let zoom = 1;
  let painter = null;
  let internalClip = null;
  let printAllSheets = false;
  let dvPickFor = null;
  let tabMenuSheet = -1;
  let renderedVisible = { r1: -1, r2: -1 };
  let scrollFrame = null;

  function defaultPrint() {
    return { orientation: 'landscape', fitWidth: true, area: null };
  }

  function makeSheet(name, cells, widths, heights, merges, freeze, charts, rules, validations, print, color) {
    return {
      name: name,
      cells: cells instanceof Map ? cells : new Map(),
      widths: Array.isArray(widths) ? widths : [],
      heights: Array.isArray(heights) ? heights : [],
      merges: Array.isArray(merges) ? merges : [],
      freeze: freeze && typeof freeze === 'object'
        ? { r: Math.max(0, Math.min(ROWS, Number(freeze.r) || 0)), c: Math.max(0, Math.min(COLS, Number(freeze.c) || 0)) }
        : { r: 0, c: 0 },
      charts: Array.isArray(charts) ? charts : [],
      rules: Array.isArray(rules) ? rules : [],
      validations: Array.isArray(validations) ? validations : [],
      print: print && typeof print === 'object'
        ? {
            orientation: print.orientation === 'portrait' ? 'portrait' : 'landscape',
            fitWidth: print.fitWidth !== false,
            area: print.area && typeof print.area === 'object' ? print.area : null
          }
        : defaultPrint(),
      color: /^#[0-9a-f]{6}$/i.test(String(color || '')) ? color : null,
      hidden: new Set()
    };
  }

  function sheet() {
    return sheets[activeSheet];
  }

  function baseColWidth(c) {
    const width = sheet().widths[c];
    return typeof width === 'number' && width > 0 ? width : COL_WIDTH;
  }

  function baseRowHeight(r) {
    const height = sheet().heights[r];
    return typeof height === 'number' && height > 0 ? height : ROW_HEIGHT;
  }

  function colWidth(c) {
    return baseColWidth(c) * zoom;
  }

  function rowHeight(r) {
    return baseRowHeight(r) * zoom;
  }

  function headHeight() {
    return HEAD_H * zoom;
  }

  function headWidth() {
    return HEAD_W * zoom;
  }

  // ---------- DOM ----------

  const scroller = document.getElementById('scroller');
  const grid = document.getElementById('grid');
  const editor = document.getElementById('cell-editor');
  const formulaInput = document.getElementById('formula-input');
  const nameBox = document.getElementById('name-box');
  const statusLeft = document.getElementById('status-left');
  const statusRight = document.getElementById('status-right');
  const toolbar = document.getElementById('toolbar');
  const docNameEl = document.getElementById('doc-name');
  const ribbonTabs = document.getElementById('ribbon-tabs');
  const fileMenu = document.getElementById('file-menu');
  const fontSizeSelect = document.getElementById('font-size');
  const numFormatSelect = document.getElementById('num-format');
  const textColorInput = document.getElementById('text-color');
  const fillColorInput = document.getElementById('fill-color');
  const tabsEl = document.getElementById('tabs');
  const addTabBtn = document.getElementById('tab-add');
  const fillHandle = document.getElementById('fill-handle');
  const findBar = document.getElementById('find-bar');
  const findText = document.getElementById('find-text');
  const replaceText = document.getElementById('replace-text');
  const findCase = document.getElementById('find-case');
  const home = document.getElementById('home');
  const homeGreeting = document.getElementById('home-greeting');
  const homeClose = document.getElementById('home-close');
  const newToggle = document.getElementById('new-toggle');
  const cardRow = document.getElementById('card-row');
  const moreTemplates = document.getElementById('more-templates');
  const homeTabs = document.getElementById('home-tabs');
  const recentHead = document.getElementById('recent-head');
  const recentList = document.getElementById('recent-list');
  const favoritesList = document.getElementById('favorites-list');
  const sideHome = document.getElementById('side-home');
  const sideNew = document.getElementById('side-new');
  const sideOpen = document.getElementById('side-open');
  const updateBar = document.getElementById('update-bar');
  const updateText = document.getElementById('update-text');
  const updateRestart = document.getElementById('update-restart');
  const updateDismiss = document.getElementById('update-dismiss');
  const filterBar = document.getElementById('filter-bar');
  const filterCol = document.getElementById('filter-col');
  const filterOp = document.getElementById('filter-op');
  const filterValue = document.getElementById('filter-value');
  const borderSelect = document.getElementById('border-select');
  const chartLayer = document.getElementById('chart-layer');
  const zoomSelect = document.getElementById('zoom-select');
  const zoomIn = document.getElementById('zoom-in');
  const zoomOut = document.getElementById('zoom-out');
  const pasteMenu = document.getElementById('paste-menu');
  const pasteMenuBtn = document.getElementById('paste-menu-btn');
  const cfBar = document.getElementById('cf-bar');
  const cfOp = document.getElementById('cf-op');
  const cfValue = document.getElementById('cf-value');
  const cfColor = document.getElementById('cf-color');
  const dvBar = document.getElementById('dv-bar');
  const dvValues = document.getElementById('dv-values');
  const dvArrow = document.getElementById('dv-arrow');
  const dvMenu = document.getElementById('dv-menu');
  const tabMenu = document.getElementById('tab-menu');
  const fnHelp = document.getElementById('fn-help');
  const fnList = document.getElementById('fn-list');
  const fnSearch = document.getElementById('fn-search');
  const printOrientation = document.getElementById('print-orientation');

  const cellEls = [];
  const colEls = [];
  const rowEls = [];
  const colHeadEls = [];
  const rowHeadEls = [];
  let headPainted = [];

  function buildGrid() {
    const colgroup = grid.querySelector('colgroup');
    colgroup.innerHTML = '';
    const cornerCol = document.createElement('col');
    cornerCol.style.width = '46px';
    colgroup.appendChild(cornerCol);
    for (let c = 0; c < COLS; c++) {
      const col = document.createElement('col');
      col.style.width = COL_WIDTH + 'px';
      colgroup.appendChild(col);
      colEls.push(col);
    }

    const headRow = document.createElement('tr');
    const corner = document.createElement('th');
    corner.className = 'corner';
    headRow.appendChild(corner);
    for (let c = 0; c < COLS; c++) {
      const th = document.createElement('th');
      th.textContent = colName(c);
      const grip = document.createElement('span');
      grip.className = 'col-grip';
      grip.dataset.c = String(c);
      grip.title = 'Drag to change the width of column ' + colName(c) + '. Double-click to fit the content.';
      th.appendChild(grip);
      headRow.appendChild(th);
      colHeadEls.push(th);
    }
    grid.tHead.appendChild(headRow);

    const body = grid.tBodies[0];
    for (let r = 0; r < ROWS; r++) {
      const tr = document.createElement('tr');
      const rowHead = document.createElement('th');
      rowHead.className = 'rowhead';
      rowHead.textContent = String(r + 1);
      const rowGrip = document.createElement('span');
      rowGrip.className = 'row-grip';
      rowGrip.dataset.r = String(r);
      rowGrip.title = 'Drag to change the height of row ' + (r + 1);
      rowHead.appendChild(rowGrip);
      rowHeadEls.push(rowHead);
      tr.appendChild(rowHead);
      const rowCells = [];
      for (let c = 0; c < COLS; c++) {
        const td = document.createElement('td');
        td.className = 'cell';
        td.dataset.r = String(r);
        td.dataset.c = String(c);
        tr.appendChild(td);
        rowCells.push(td);
      }
      cellEls.push(rowCells);
      body.appendChild(tr);
      rowEls.push(tr);
    }
  }

  // ---------- sheets ----------

  function renderTabs() {
    tabsEl.textContent = '';
    sheets.forEach((s, index) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'tab' + (index === activeSheet ? ' active' : '');
      tab.dataset.index = String(index);
      tab.title = s.name + ' (double-click to rename)';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', index === activeSheet ? 'true' : 'false');

      tab.draggable = true;
      if (s.color) {
        const strip = document.createElement('span');
        strip.className = 'tab-color';
        strip.style.background = s.color;
        tab.appendChild(strip);
      }

      const label = document.createElement('span');
      label.className = 'tab-name';
      label.textContent = s.name;
      tab.appendChild(label);

      const close = document.createElement('span');
      close.className = 'tab-close';
      close.dataset.close = String(index);
      close.title = 'Delete ' + s.name;
      close.textContent = '\u00d7';
      tab.appendChild(close);

      tabsEl.appendChild(tab);
    });
  }

  // ---------- insert and delete rows and columns ----------

  function adjustFormulaRefs(formula, targetName, ownName, change) {
    const target = targetName.toLowerCase();
    const own = ownName.toLowerCase();
    let out = '';
    let i = 0;
    const n = formula.length;

    const shift = (ref, applies) => {
      if (!applies) return ref.text;
      let row = ref.row;
      let col = ref.col;
      if (change.axis === 'row') {
        if (change.mode === 'insert') {
          if (row >= change.index) row += change.count;
        } else if (row >= change.index + change.count) {
          row -= change.count;
        } else if (row >= change.index) {
          return null;
        }
      } else if (change.mode === 'insert') {
        if (col >= change.index) col += change.count;
      } else if (col >= change.index + change.count) {
        col -= change.count;
      } else if (col >= change.index) {
        return null;
      }
      if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return null;
      return (ref.colAbs ? '$' : '') + colName(col) + (ref.rowAbs ? '$' : '') + (row + 1);
    };

    const readRef = (pos) => {
      const match = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]+)/.exec(formula.slice(pos));
      if (!match) return null;
      const after = formula[pos + match[0].length];
      if (after && /[A-Za-z0-9_]/.test(after)) return null;
      return {
        text: match[0],
        colAbs: !!match[1],
        col: colIndex(match[2]),
        rowAbs: !!match[3],
        row: parseInt(match[4], 10) - 1,
        end: pos + match[0].length
      };
    };

    while (i < n) {
      const ch = formula[i];

      if (ch === '"') {
        out += ch;
        i++;
        while (i < n) {
          if (formula[i] === '"') {
            if (formula[i + 1] === '"') {
              out += '""';
              i += 2;
              continue;
            }
            out += '"';
            i++;
            break;
          }
          out += formula[i++];
        }
        continue;
      }

      let prefix = null;
      let prefixEnd = i;
      if (ch === "'") {
        let j = i + 1;
        let name = '';
        let closed = false;
        while (j < n) {
          if (formula[j] === "'") {
            if (formula[j + 1] === "'") {
              name += "'";
              j += 2;
              continue;
            }
            j++;
            closed = true;
            break;
          }
          name += formula[j++];
        }
        if (closed && formula[j] === '!') {
          prefix = name;
          prefixEnd = j + 1;
        }
      } else if (/[A-Za-z_]/.test(ch)) {
        const match = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(formula.slice(i));
        if (match && formula[i + match[0].length] === '!') {
          prefix = match[0];
          prefixEnd = i + match[0].length + 1;
        }
      }

      if (prefix !== null) {
        const ref = readRef(prefixEnd);
        if (ref) {
          const next = shift(ref, prefix.toLowerCase() === target);
          out += next === null ? '#REF!' : formula.slice(i, prefixEnd) + next;
          i = ref.end;
        } else {
          out += formula.slice(i, prefixEnd);
          i = prefixEnd;
        }
        continue;
      }

      if (ch === '$' || /[A-Za-z_]/.test(ch)) {
        const nameMatch = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(formula.slice(i));
        const isCall = !!(nameMatch && formula[i + nameMatch[0].length] === '(');
        if (!isCall) {
          const ref = readRef(i);
          if (ref) {
            const next = shift(ref, own === target);
            out += next === null ? '#REF!' : next;
            i = ref.end;
            continue;
          }
        }
      }

      out += ch;
      i++;
    }

    return out;
  }

  function moveCellKeys(map, change) {
    const next = new Map();
    for (const [key, cell] of map) {
      let pos;
      try {
        pos = refToRC(key);
      } catch (error) {
        continue;
      }
      let r = pos.r;
      let c = pos.c;
      let gone = false;

      if (change.axis === 'row') {
        if (change.mode === 'insert') {
          if (r >= change.index) r += change.count;
        } else if (r >= change.index + change.count) {
          r -= change.count;
        } else if (r >= change.index) {
          gone = true;
        }
      } else if (change.mode === 'insert') {
        if (c >= change.index) c += change.count;
      } else if (c >= change.index + change.count) {
        c -= change.count;
      } else if (c >= change.index) {
        gone = true;
      }

      if (gone || r < 0 || r >= ROWS || c < 0 || c >= COLS) continue;
      next.set(keyOf(r, c), cell);
    }
    return next;
  }

  function shiftMerges(merges, change) {
    const out = [];
    for (const merge of merges) {
      let { r1, c1, r2, c2 } = merge;
      if (change.axis === 'row') {
        if (change.mode === 'insert') {
          if (r1 >= change.index) { r1 += 1; r2 += 1; }
          else if (r2 >= change.index) r2 += 1;
        } else if (r1 > change.index) {
          r1 -= 1;
          r2 -= 1;
        } else if (r2 >= change.index) {
          r2 -= 1;
        }
      } else if (change.mode === 'insert') {
        if (c1 >= change.index) { c1 += 1; c2 += 1; }
        else if (c2 >= change.index) c2 += 1;
      } else if (c1 > change.index) {
        c1 -= 1;
        c2 -= 1;
      } else if (c2 >= change.index) {
        c2 -= 1;
      }

      if (r1 < 0 || c1 < 0 || r2 >= ROWS || c2 >= COLS) continue;
      if (r1 === r2 && c1 === c2) continue;
      out.push({ r1, c1, r2, c2 });
    }
    return out;
  }

  function shiftCharts(charts, change) {
    return charts.map((chart) => {
      let r = chart.r;
      let c = chart.c;
      const range = Object.assign({}, chart.range);

      if (change.axis === 'row') {
        if (change.mode === 'insert' && r >= change.index) r += 1;
        else if (change.mode === 'delete' && r > change.index) r -= 1;
        if (change.mode === 'insert') {
          if (range.r1 >= change.index) { range.r1 += 1; range.r2 += 1; }
          else if (range.r2 >= change.index) range.r2 += 1;
        } else if (range.r1 > change.index) {
          range.r1 -= 1;
          range.r2 -= 1;
        } else if (range.r2 >= change.index) {
          range.r2 -= 1;
        }
        if (range.r2 < range.r1) range.r2 = range.r1;
      } else {
        if (change.mode === 'insert' && c >= change.index) c += 1;
        else if (change.mode === 'delete' && c > change.index) c -= 1;
        if (change.mode === 'insert') {
          if (range.c1 >= change.index) { range.c1 += 1; range.c2 += 1; }
          else if (range.c2 >= change.index) range.c2 += 1;
        } else if (range.c1 > change.index) {
          range.c1 -= 1;
          range.c2 -= 1;
        } else if (range.c2 >= change.index) {
          range.c2 -= 1;
        }
        if (range.c2 < range.c1) range.c2 = range.c1;
      }

      range.r1 = Math.max(0, Math.min(ROWS - 1, range.r1));
      range.r2 = Math.max(0, Math.min(ROWS - 1, range.r2));
      range.c1 = Math.max(0, Math.min(COLS - 1, range.c1));
      range.c2 = Math.max(0, Math.min(COLS - 1, range.c2));

      return Object.assign({}, chart, {
        r: Math.max(0, Math.min(ROWS - 1, r)),
        c: Math.max(0, Math.min(COLS - 1, c)),
        range
      });
    });
  }

  function applyStructureChange(axis, mode, index) {
    const target = sheet();
    const change = { axis, mode, index, count: 1 };
    pushHistory();

    for (const s of sheets) {
      for (const cell of s.cells.values()) {
        if (typeof cell.raw !== 'string' || cell.raw[0] !== '=') continue;
        cell.raw = adjustFormulaRefs(cell.raw, target.name, s.name, change);
      }
    }

    target.cells = moveCellKeys(target.cells, change);
    target.merges = shiftMerges(target.merges, change);
    target.charts = shiftCharts(target.charts, change);

    const shiftArea = (area) => {
      let { r1, c1, r2, c2 } = area;
      if (change.axis === 'row') {
        if (change.mode === 'insert') {
          if (r1 >= change.index) { r1 += 1; r2 += 1; }
          else if (r2 >= change.index) r2 += 1;
        } else if (r1 > change.index) {
          r1 -= 1;
          r2 -= 1;
        } else if (r2 >= change.index) {
          r2 -= 1;
        }
      } else if (change.mode === 'insert') {
        if (c1 >= change.index) { c1 += 1; c2 += 1; }
        else if (c2 >= change.index) c2 += 1;
      } else if (c1 > change.index) {
        c1 -= 1;
        c2 -= 1;
      } else if (c2 >= change.index) {
        c2 -= 1;
      }
      if (r1 < 0 || c1 < 0 || r2 >= ROWS || c2 >= COLS || r2 < r1 || c2 < c1) return null;
      return { r1, c1, r2, c2 };
    };
    const shiftRangeList = (list) => list.map((item) => {
      const range = shiftArea(item.range);
      return range ? Object.assign({}, item, { range }) : null;
    }).filter(Boolean);
    target.rules = shiftRangeList(target.rules);
    target.validations = shiftRangeList(target.validations);
    if (target.print.area) target.print.area = shiftArea(target.print.area);
    resetFilters();

    if (axis === 'row') {
      if (mode === 'insert') target.heights.splice(index, 0, ROW_HEIGHT);
      else target.heights.splice(index, 1);
    } else if (mode === 'insert') {
      target.widths.splice(index, 0, COL_WIDTH);
    } else {
      target.widths.splice(index, 1);
    }

    sel = {
      r: Math.max(0, Math.min(sel.r, ROWS - 1)),
      c: Math.max(0, Math.min(sel.c, COLS - 1)),
      r2: Math.max(0, Math.min(sel.r2, ROWS - 1)),
      c2: Math.max(0, Math.min(sel.c2, COLS - 1))
    };
    markDirty();
    recalc();
    syncEditors();

    const where = axis === 'row' ? 'row ' + (index + 1) : 'column ' + colName(index);
    status((mode === 'insert' ? 'Inserted ' : 'Deleted ') + where + ' in ' + target.name);
  }

  function uniqueSheetName() {
    const used = new Set(sheets.map((s) => s.name.toLowerCase()));
    let n = sheets.length + 1;
    while (used.has('sheet' + n)) n++;
    return 'Sheet' + n;
  }

  function switchSheet(index) {
    if (index === activeSheet || index < 0 || index >= sheets.length) return;
    if (editing) commitEdit(null);
    activeSheet = index;
    sel = { r: 0, c: 0, r2: 0, c2: 0 };
    filterRange = null;
    if (filterBar) filterBar.hidden = true;
    if (cfBar) cfBar.hidden = true;
    if (dvBar) dvBar.hidden = true;
    renderTabs();
    recalc();
    syncEditors();
    scroller.focus();
    status('Sheet ' + sheet().name);
  }

  function addSheet() {
    if (editing) commitEdit(null);
    pushHistory();
    filterRange = null;
    if (filterBar) filterBar.hidden = true;
    sheets.push(makeSheet(uniqueSheetName()));
    activeSheet = sheets.length - 1;
    if (cfBar) cfBar.hidden = true;
    if (dvBar) dvBar.hidden = true;
    sel = { r: 0, c: 0, r2: 0, c2: 0 };
    markDirty();
    renderTabs();
    recalc();
    syncEditors();
    scroller.focus();
    status('Added ' + sheet().name);
  }

  function deleteSheet(index) {
    if (index < 0 || index >= sheets.length) return;
    if (sheets.length === 1) {
      status('A file needs at least one sheet');
      return;
    }
    const target = sheets[index];
    if (target.cells.size > 0 && !window.confirm('Delete sheet "' + target.name + '" and its cells?')) return;
    if (editing) commitEdit(null);
    pushHistory();
    filterRange = null;
    if (filterBar) filterBar.hidden = true;
    sheets.splice(index, 1);
    if (activeSheet >= sheets.length) activeSheet = sheets.length - 1;
    else if (index < activeSheet) activeSheet -= 1;
    sel = { r: 0, c: 0, r2: 0, c2: 0 };
    markDirty();
    renderTabs();
    recalc();
    syncEditors();
    scroller.focus();
    status('Deleted ' + target.name);
  }

  function quotedSheetName(name) {
    return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : "'" + name.replace(/'/g, "''") + "'";
  }

  // Changes only the sheet name in front of "!". Text in quotes stays as it is.
  function rewriteSheetRefs(formula, oldName, newName) {
    if (formula.indexOf('!') < 0) return formula;
    const wanted = oldName.toLowerCase();
    const target = quotedSheetName(newName);
    let out = '';
    let i = 0;
    const n = formula.length;

    while (i < n) {
      const ch = formula[i];

      if (ch === '"') {
        out += ch;
        i++;
        while (i < n) {
          if (formula[i] === '"') {
            if (formula[i + 1] === '"') {
              out += '""';
              i += 2;
              continue;
            }
            out += '"';
            i++;
            break;
          }
          out += formula[i++];
        }
        continue;
      }

      if (ch === "'") {
        let j = i + 1;
        let name = '';
        let closed = false;
        while (j < n) {
          if (formula[j] === "'") {
            if (formula[j + 1] === "'") {
              name += "'";
              j += 2;
              continue;
            }
            j++;
            closed = true;
            break;
          }
          name += formula[j++];
        }
        if (closed && formula[j] === '!' && name.trim().toLowerCase() === wanted) {
          out += target + '!';
          i = j + 1;
          continue;
        }
        out += formula.slice(i, closed ? j : n);
        i = closed ? j : n;
        continue;
      }

      const match = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(formula.slice(i));
      if (match && formula[i + match[0].length] === '!' && match[0].toLowerCase() === wanted) {
        out += target + '!';
        i += match[0].length + 1;
        continue;
      }

      out += ch;
      i++;
    }

    return out;
  }

  function rewriteAllSheetRefs(oldName, newName) {
    let changed = 0;
    for (const s of sheets) {
      for (const cell of s.cells.values()) {
        if (typeof cell.raw !== 'string' || cell.raw[0] !== '=') continue;
        const next = rewriteSheetRefs(cell.raw, oldName, newName);
        if (next !== cell.raw) {
          cell.raw = next;
          changed++;
        }
      }
    }
    return changed;
  }

  function beginRename(index) {
    const tab = tabsEl.querySelector('[data-index="' + index + '"]');
    const label = tab && tab.querySelector('.tab-name');
    if (!label) return;

    const input = document.createElement('input');
    input.className = 'tab-rename';
    input.value = sheets[index].name;
    input.spellcheck = false;
    tab.replaceChild(input, label);
    input.focus();
    input.select();

    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const value = input.value.trim().slice(0, 31);
      const target = sheets[index];
      if (keep && value && value !== target.name) {
        const clash = sheets.some((s, i) => i !== index && s.name.toLowerCase() === value.toLowerCase());
        if (clash) status('That sheet name is already used');
        else {
          pushHistory();
          const oldName = target.name;
          target.name = value;
          const changed = rewriteAllSheetRefs(oldName, value);
          markDirty();
          recalc();
          syncEditors();
          status(changed
            ? 'Renamed to ' + value + ' (' + changed + ' formulas updated)'
            : 'Renamed to ' + value);
        }
      }
      renderTabs();
    };

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
  }

  // ---------- values ----------

  function storeFor(sheetIndex) {
    return (sheetIndex === undefined ? sheet() : sheets[sheetIndex]).cells;
  }

  function rawOf(r, c, sheetIndex) {
    const cell = storeFor(sheetIndex).get(keyOf(r, c));
    return cell ? cell.raw : '';
  }

  function styleOf(r, c, sheetIndex) {
    const cell = storeFor(sheetIndex).get(keyOf(r, c));
    return (cell && cell.style) || {};
  }

  function literalValue(raw) {
    const text = raw.trim();
    if (text === '') return '';
    if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(text)) return Number(text);
    return raw;
  }

  function sheetIndexByName(name) {
    const wanted = String(name || '').trim().toLowerCase();
    if (wanted === '') return activeSheet;
    const index = sheets.findIndex((s) => s.name.toLowerCase() === wanted);
    if (index < 0) throw new CellError('#REF!');
    return index;
  }

  // Formulas run with the sheet that holds them, so Sheet2!A1 works while Sheet1 is open.
  function envFor(contextIndex) {
    return {
      getRef(ref) {
        const index = ref.sheet ? sheetIndexByName(ref.sheet) : contextIndex;
        const pos = refToRC(ref.col + ref.row);
        return valueOf(pos.r, pos.c, index);
      },
      getRange(a, b) {
        const name = a.sheet || b.sheet;
        const index = name ? sheetIndexByName(name) : contextIndex;
        const p = refToRC(a.col + a.row);
        const q = refToRC(b.col + b.row);
        const r1 = Math.min(p.r, q.r);
        const r2 = Math.max(p.r, q.r);
        const c1 = Math.min(p.c, q.c);
        const c2 = Math.max(p.c, q.c);
        const rows = [];
        for (let r = r1; r <= r2; r++) {
          const line = [];
          for (let c = c1; c <= c2; c++) line.push(valueOf(r, c, index));
          rows.push(line);
        }
        return { __range: true, grid: rows };
      }
    };
  }

  function valueOf(r, c, sheetIndex) {
    const index = sheetIndex === undefined ? activeSheet : sheetIndex;
    const key = index + '!' + keyOf(r, c);
    if (valueCache.has(key)) return valueCache.get(key);

    const raw = rawOf(r, c, index);
    if (raw === '') return '';
    if (raw[0] !== '=') return literalValue(raw);

    if (computing.has(key)) return new CellError('#CIRC!');

    computing.add(key);
    let value;
    try {
      const ast = Formula.parse(raw.slice(1));
      value = Formula.evaluate(ast, envFor(index));
      if (value && value.__range) value = new CellError('#VALUE!');
    } catch (error) {
      value = error instanceof CellError ? error : new CellError('#ERROR!');
    }
    computing.delete(key);
    valueCache.set(key, value);
    return value;
  }

  function formatNumber(n, fmt) {
    if (!Number.isFinite(n)) return String(n);
    switch (fmt) {
      case 'number':
        return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      case 'currency': {
        const sign = n < 0 ? '-' : '';
        return sign + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }
      case 'percent':
        return n.toLocaleString('en-US', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
      case 'int':
        return Math.round(n).toLocaleString('en-US');
      default: {
        if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
        const rounded = Number(n.toPrecision(11));
        if (rounded !== 0 && (Math.abs(rounded) >= 1e15 || Math.abs(rounded) < 1e-9)) {
          return rounded.toExponential(6);
        }
        return String(rounded);
      }
    }
  }

  function displayOf(r, c, sheetIndex) {
    const value = valueOf(r, c, sheetIndex);
    if (value instanceof CellError) return value.code;
    if (value === '') return '';
    if (typeof value === 'number') return formatNumber(value, styleOf(r, c, sheetIndex).fmt);
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  }

  // ---------- conditional formatting ----------

  function scaleColor(t) {
    const stops = [[248, 105, 107], [255, 235, 132], [99, 190, 123]];
    const x = Math.max(0, Math.min(1, t));
    const low = x <= 0.5 ? stops[0] : stops[1];
    const high = x <= 0.5 ? stops[1] : stops[2];
    const f = x <= 0.5 ? x * 2 : (x - 0.5) * 2;
    const parts = low.map((v, i) => Math.round(v + (high[i] - v) * f));
    return '#' + parts.map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function ruleMatches(rule, value, text) {
    if (rule.op === 'contains') {
      return String(text).toLowerCase().includes(String(rule.value || '').toLowerCase());
    }
    const cellNumber = typeof value === 'number' && Number.isFinite(value) ? value : null;
    const want = Number(String(rule.value === '' || rule.value === undefined ? '0' : rule.value).replace(/[$,\s]/g, ''));
    if (cellNumber !== null && Number.isFinite(want)) {
      if (rule.op === 'greater') return cellNumber > want;
      if (rule.op === 'less') return cellNumber < want;
      if (rule.op === 'equal') return cellNumber === want;
    }
    if (rule.op === 'equal') return String(text).toLowerCase() === String(rule.value || '').toLowerCase();
    return false;
  }

  function ruleOverlay(targetSheet, sheetIndex) {
    const map = new Map();
    const rules = (targetSheet && targetSheet.rules) || [];
    if (!rules.length) return map;
    for (const rule of rules) {
      const range = rule && rule.range;
      if (!range || rule.op === undefined) continue;
      const area = (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1);
      if (area <= 0 || area > ROWS * COLS) continue;

      if (rule.op === 'scale') {
        const numbers = [];
        for (let r = range.r1; r <= range.r2; r++) {
          for (let c = range.c1; c <= range.c2; c++) {
            const value = valueOf(r, c, sheetIndex);
            if (typeof value === 'number' && Number.isFinite(value)) numbers.push(value);
          }
        }
        if (!numbers.length) continue;
        const min = Math.min.apply(null, numbers);
        const max = Math.max.apply(null, numbers);
        for (let r = range.r1; r <= range.r2; r++) {
          for (let c = range.c1; c <= range.c2; c++) {
            const key = r + ':' + c;
            if (map.has(key)) continue;
            const value = valueOf(r, c, sheetIndex);
            if (typeof value !== 'number' || !Number.isFinite(value)) continue;
            const t = max === min ? 0.5 : (value - min) / (max - min);
            map.set(key, { fill: scaleColor(t) });
          }
        }
        continue;
      }

      for (let r = range.r1; r <= range.r2; r++) {
        for (let c = range.c1; c <= range.c2; c++) {
          const key = r + ':' + c;
          if (map.has(key)) continue;
          const value = valueOf(r, c, sheetIndex);
          if (ruleMatches(rule, value, displayOf(r, c, sheetIndex))) {
            map.set(key, { fill: /^#[0-9a-f]{6}$/i.test(rule.fill || '') ? rule.fill : '#ffc7ce' });
          }
        }
      }
    }
    return map;
  }

  // ---------- rendering ----------

  // The rows that the viewport shows, plus a little above and below.
  function visibleBounds() {
    const host = scroller.getBoundingClientRect();
    const top = host.top + headHeight() - 80;
    const bottom = host.bottom + 160;
    let r1 = ROWS;
    let r2 = -1;
    for (let r = 0; r < ROWS; r++) {
      if (sheet().hidden.has(r)) continue;
      const rect = rowEls[r].getBoundingClientRect();
      if (!rect.height) continue;
      if (rect.bottom >= top && rect.top <= bottom) {
        if (r < r1) r1 = r;
        if (r > r2) r2 = r;
      }
      if (rect.top > bottom && r2 >= 0) break;
    }
    if (r2 < r1) {
      r1 = 0;
      r2 = Math.min(ROWS - 1, 30);
    }
    return { r1: Math.max(0, r1), r2: Math.min(ROWS - 1, r2) };
  }

  function rowsToRender(vis) {
    const rows = new Set();
    for (let r = vis.r1; r <= vis.r2; r++) rows.add(r);
    const frozen = (sheet().freeze && sheet().freeze.r) || 0;
    for (let r = 0; r < frozen && r < ROWS; r++) rows.add(r);
    for (const r of wrapRows()) rows.add(r);
    for (const merge of sheet().merges) {
      if (merge.r2 < vis.r1 || merge.r1 > vis.r2) continue;
      for (let r = merge.r1; r <= merge.r2; r++) rows.add(r);
    }
    return [...rows].sort((a, b) => a - b);
  }

  function renderCells() {
    const vis = visibleBounds();
    const rows = rowsToRender(vis);
    const merges = sheet().merges;
    const spans = new Map();
    const hiddenCells = new Set();
    for (const merge of merges) {
      spans.set(merge.r1 + ':' + merge.c1, { rowSpan: merge.r2 - merge.r1 + 1, colSpan: merge.c2 - merge.c1 + 1 });
      for (let r = merge.r1; r <= merge.r2; r++) {
        for (let c = merge.c1; c <= merge.c2; c++) {
          if (r === merge.r1 && c === merge.c1) continue;
          hiddenCells.add(r + ':' + c);
        }
      }
    }

    const overlay = (sheet().rules.length ? ruleOverlay(sheet(), activeSheet) : new Map());
    const b = bounds();

    for (const r of rows) {
      if (r < 0 || r >= ROWS) continue;
      const rowHidden = sheet().hidden.has(r);
      rowEls[r].style.display = rowHidden ? 'none' : '';
      if (rowHidden) continue;
      for (let c = 0; c < COLS; c++) {
        const td = cellEls[r][c];
        const key = r + ':' + c;
        if (hiddenCells.has(key)) {
          td.style.display = 'none';
          continue;
        }
        td.style.display = '';
        const text = displayOf(r, c);
        if (td.textContent !== text) td.textContent = text;
        td.rowSpan = 1;
        td.colSpan = 1;

        const value = valueOf(r, c);
        const span = spans.get(key);
        let cls = 'cell' + (typeof value === 'number' ? ' num' : '') + (value instanceof CellError ? ' err' : '');
        if (span) {
          td.rowSpan = span.rowSpan;
          td.colSpan = span.colSpan;
          if (span.rowSpan > 1 || span.colSpan > 1) cls += ' merged';
        }
        const freeze = sheet().freeze || { r: 0, c: 0 };
        if (r < freeze.r) cls += ' frozen-row';
        if (c < freeze.c) cls += ' frozen-col';
        if (r >= b.r1 && r <= b.r2 && c >= b.c1 && c <= b.c2) cls += ' selected';
        if (r === sel.r && c === sel.c) cls += ' active';

        const st = styleOf(r, c);
        if (st.bt) cls += ' bd-t';
        if (st.bb) cls += ' bd-b';
        if (st.bl) cls += ' bd-l';
        if (st.br) cls += ' bd-r';
        if (st.bw === 'thick' && (st.bt || st.bb || st.bl || st.br)) cls += ' bd-thick';
        td.className = cls;

        const over = overlay.get(key);
        td.style.fontWeight = st.b ? '600' : '';
        td.style.fontStyle = st.i ? 'italic' : '';
        td.style.textDecoration = st.u ? 'underline' : '';
        td.style.textAlign = st.al || '';
        td.style.color = st.color || '';
        td.style.backgroundColor = over ? over.fill : (st.fill || '');
        td.style.fontSize = st.size ? (st.size * zoom) + 'px' : '';
        td.style.whiteSpace = st.wrap ? 'normal' : '';
        td.style.overflowWrap = st.wrap ? 'break-word' : '';
      }
    }

    renderedVisible = { r1: vis.r1, r2: vis.r2 };
    applyFreeze();
  }

  function ensureRendered() {
    const vis = visibleBounds();
    if (vis.r1 !== renderedVisible.r1 || vis.r2 !== renderedVisible.r2) {
      renderCells();
      return true;
    }
    return false;
  }

  let appliedFreeze = { r: -1, c: -1 };

  function applyFreeze(force) {
    const freeze = sheet().freeze || { r: 0, c: 0 };
    if (!force && !freezeDirty && appliedFreeze.r === freeze.r && appliedFreeze.c === freeze.c) return;
    const prev = appliedFreeze;

    for (let r = 0; r < prev.r && r < ROWS; r++) {
      rowHeadEls[r].classList.remove('frozen-row');
      rowHeadEls[r].style.top = '';
      for (let c = 0; c < COLS; c++) {
        cellEls[r][c].classList.remove('frozen-row');
        cellEls[r][c].style.top = '';
      }
    }
    for (let c = 0; c < prev.c && c < COLS; c++) {
      colHeadEls[c].classList.remove('frozen-col');
      colHeadEls[c].style.left = '';
      for (let r = 0; r < ROWS; r++) {
        cellEls[r][c].classList.remove('frozen-col');
        cellEls[r][c].style.left = '';
      }
    }

    freezeDirty = false;
    appliedFreeze = { r: freeze.r, c: freeze.c };
    if (!freeze.r && !freeze.c) return;

    let top = headHeight();
    for (let r = 0; r < freeze.r && r < ROWS; r++) {
      rowHeadEls[r].classList.add('frozen-row');
      rowHeadEls[r].style.top = top + 'px';
      for (let c = 0; c < COLS; c++) {
        const td = cellEls[r][c];
        td.classList.add('frozen-row');
        td.style.top = top + 'px';
      }
      top += rowHeight(r);
    }

    let left = headWidth();
    for (let c = 0; c < freeze.c && c < COLS; c++) {
      colHeadEls[c].classList.add('frozen-col');
      colHeadEls[c].style.left = left + 'px';
      for (let r = 0; r < ROWS; r++) {
        const td = cellEls[r][c];
        td.classList.add('frozen-col');
        td.style.left = left + 'px';
      }
      left += colWidth(c);
    }
  }

  function bounds() {
    return {
      r1: Math.min(sel.r, sel.r2),
      r2: Math.max(sel.r, sel.r2),
      c1: Math.min(sel.c, sel.c2),
      c2: Math.max(sel.c, sel.c2)
    };
  }

  function paintSelection() {
    hideDvMenu();
    for (const td of painted) td.classList.remove('selected', 'active');
    painted = [];
    const b = bounds();
    for (const th of headPainted) th.classList.remove('sel-head', 'sel-head-active');
    headPainted = [];
    for (let c = b.c1; c <= b.c2; c++) {
      colHeadEls[c].classList.add('sel-head');
      headPainted.push(colHeadEls[c]);
    }
    for (let r = b.r1; r <= b.r2; r++) {
      rowHeadEls[r].classList.add('sel-head');
      headPainted.push(rowHeadEls[r]);
    }
    colHeadEls[sel.c].classList.add('sel-head-active');
    rowHeadEls[sel.r].classList.add('sel-head-active');
    headPainted.push(colHeadEls[sel.c], rowHeadEls[sel.r]);
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        const td = cellEls[r][c];
        td.classList.add('selected');
        painted.push(td);
      }
    }
    const active = cellEls[sel.r][sel.c];
    active.classList.add('active');
    painted.push(active);
    positionFillHandle();
    positionDvArrow();
  }

  function updateToolbar() {
    const st = styleOf(sel.r, sel.c);
    setPressed('bold', !!st.b);
    setPressed('italic', !!st.i);
    setPressed('underline', !!st.u);
    setPressed('wrap', !!st.wrap);
    setPressed('align-left', st.al === 'left');
    setPressed('align-center', st.al === 'center');
    setPressed('align-right', st.al === 'right');
    setPressed('merge', !!mergeAnchorAt(sel.r, sel.c));
    setPressed('freeze-row', (sheet().freeze.r || 0) > 0);
    setPressed('freeze-col', (sheet().freeze.c || 0) > 0);
    fontSizeSelect.value = String(st.size || DEFAULT_SIZE);
    numFormatSelect.value = st.fmt || 'general';
    if (/^#[0-9a-f]{6}$/i.test(st.color || '')) textColorInput.value = st.color;
    if (/^#[0-9a-f]{6}$/i.test(st.fill || '')) fillColorInput.value = st.fill;
  }

  function setPressed(action, on) {
    const btn = toolbar.querySelector('[data-action="' + action + '"]');
    if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function updateStatus() {
    statusRight.textContent = '';
    const b = bounds();
    const count = (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1);
    const numbers = [];
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        const v = valueOf(r, c);
        if (typeof v === 'number' && Number.isFinite(v)) numbers.push(v);
      }
    }
    let text = 'Cell ' + keyOf(sel.r, sel.c);
    if (count > 1) text += '  ·  ' + count + ' cells';
    if (sheet().hidden.size) text += '  ·  Filter on';
    if (numbers.length) {
      const sum = numbers.reduce((s, x) => s + x, 0);
      text += '  ·  Sum ' + formatNumber(sum, 'number') +
        '  ·  Average ' + formatNumber(sum / numbers.length, 'number') +
        '  ·  Count ' + numbers.length;
    }
    statusRight.textContent = text;
  }

  function wrapRows() {
    const rows = new Set();
    for (const [key, cell] of sheet().cells) {
      if (!cell.style || !cell.style.wrap) continue;
      try {
        rows.add(refToRC(key).r);
      } catch (error) {
        // A broken key must not stop the render.
      }
    }
    return rows;
  }

  function applySizes() {
    freezeDirty = true;
    grid.style.setProperty('--cell-font', (13.5 * zoom).toFixed(2) + 'px');
    grid.style.setProperty('--head-font', (12 * zoom).toFixed(2) + 'px');
    grid.style.setProperty('--head-h', headHeight().toFixed(2) + 'px');
    const cornerCol = grid.querySelector('colgroup col');
    if (cornerCol) cornerCol.style.width = headWidth() + 'px';
    const headRow = grid.tHead.rows[0];
    if (headRow) {
      headRow.style.height = headHeight() + 'px';
      if (headRow.cells[0]) headRow.cells[0].style.width = headWidth() + 'px';
    }

    let total = headWidth();
    for (let c = 0; c < COLS; c++) {
      const width = colWidth(c);
      colEls[c].style.width = width + 'px';
      total += width;
    }
    const wrapped = wrapRows();
    for (let r = 0; r < ROWS; r++) {
      rowEls[r].style.height = wrapped.has(r) ? 'auto' : rowHeight(r) + 'px';
      rowEls[r].style.display = sheet().hidden.has(r) ? 'none' : '';
    }
    grid.style.width = total + 'px';
    if (chartLayer) {
      chartLayer.style.width = total + 'px';
      chartLayer.style.height = grid.offsetHeight + 'px';
    }
  }

  function updateZoomUI() {
    if (!zoomSelect) return;
    const value = String(Math.round(zoom * 100));
    if (!Array.from(zoomSelect.options).some((option) => option.value === value)) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value + '%';
      zoomSelect.appendChild(option);
    }
    zoomSelect.value = value;
  }

  function setZoom(next) {
    const value = Math.max(0.5, Math.min(2, Number(next) || 1));
    if (Math.abs(value - zoom) < 0.001) return;
    zoom = value;
    freezeDirty = true;
    recalc();
    scrollIntoView(sel.r, sel.c);
    ensureRendered();
    paintSelection();
    updateZoomUI();
    status('Zoom ' + Math.round(zoom * 100) + '%');
  }

  function stepZoom(direction) {
    const pct = Math.round(zoom * 100);
    let best = 0;
    ZOOM_STEPS.forEach((step, index) => {
      if (Math.abs(step - pct) < Math.abs(ZOOM_STEPS[best] - pct)) best = index;
    });
    const index = Math.max(0, Math.min(ZOOM_STEPS.length - 1, best + direction));
    setZoom(ZOOM_STEPS[index] / 100);
  }

  function autofitColumn(c) {
    if (!Number.isInteger(c) || c < 0 || c >= COLS) return;
    if (editing) commitEdit(null);
    if (!autofitColumn.ctx) autofitColumn.ctx = document.createElement('canvas').getContext('2d');
    const ctx = autofitColumn.ctx;
    let widest = 0;
    for (let r = 0; r < ROWS; r++) {
      if (sheet().hidden.has(r)) continue;
      const text = displayOf(r, c);
      if (!text) continue;
      const st = styleOf(r, c);
      ctx.font = (st.i ? 'italic ' : '') + (st.b ? '600 ' : '400 ') +
        (st.size || DEFAULT_SIZE) + 'px Calibri, "Segoe UI", sans-serif';
      const width = ctx.measureText(text).width;
      if (width > widest) widest = width;
    }
    const next = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.ceil(widest) + 18));
    if (Math.abs(next - baseColWidth(c)) < 1) {
      status('Column ' + colName(c) + ' already fits its content');
      return;
    }
    pushHistory();
    sheet().widths[c] = next;
    markDirty();
    applySizes();
    renderCells();
    paintSelection();
    renderCharts();
    status('Column ' + colName(c) + ' is ' + next + ' px');
  }

  function recalc() {
    valueCache = new Map();
    computing = new Set();
    applySizes();
    renderCells();
    paintSelection();
    updateToolbar();
    updateStatus();
    updatePrintPageUI();
    renderCharts();
  }

  function syncEditors() {
    formulaInput.value = rawOf(sel.r, sel.c);
    nameBox.value = keyOf(sel.r, sel.c);
  }

  // ---------- selection ----------

  function setSelection(r, c, extend) {
    r = Math.max(0, Math.min(ROWS - 1, r));
    c = Math.max(0, Math.min(COLS - 1, c));
    if (!extend) {
      const anchor = mergeAnchorAt(r, c);
      if (anchor) {
        r = anchor.r1;
        c = anchor.c1;
      }
    }
    if (extend) {
      sel.r2 = r;
      sel.c2 = c;
    } else {
      sel = { r, c, r2: r, c2: c };
    }
    scrollIntoView(r, c);
    ensureRendered();
    paintSelection();
    updateToolbar();
    updateStatus();
    syncEditors();
  }

  function move(dr, dc, extend) {
    const base = extend ? { r: sel.r2, c: sel.c2 } : { r: sel.r, c: sel.c };
    let r = base.r + dr;
    const c = base.c + dc;
    if (dr !== 0) {
      const step = dr > 0 ? 1 : -1;
      let guard = 0;
      while (r >= 0 && r < ROWS && sheet().hidden.has(r) && guard++ < ROWS) r += step;
    }
    setSelection(r, c, extend);
  }

  function scrollIntoView(r, c) {
    const td = cellEls[r][c];
    const rect = td.getBoundingClientRect();
    const host = scroller.getBoundingClientRect();
    const hh = headHeight();
    const hw = headWidth();
    if (rect.top < host.top + hh) scroller.scrollTop -= (host.top + hh) - rect.top;
    else if (rect.bottom > host.bottom) scroller.scrollTop += rect.bottom - host.bottom;
    if (rect.left < host.left + hw) scroller.scrollLeft -= (host.left + hw) - rect.left;
    else if (rect.right > host.right) scroller.scrollLeft += rect.right - host.right;
  }

  // ---------- editing ----------

  function beginEdit(seed) {
    if (editing) return;
    const td = cellEls[sel.r][sel.c];
    const rect = td.getBoundingClientRect();
    const host = scroller.getBoundingClientRect();
    const st = styleOf(sel.r, sel.c);

    editor.style.left = (rect.left - host.left + scroller.scrollLeft) + 'px';
    editor.style.top = (rect.top - host.top + scroller.scrollTop) + 'px';
    editor.style.width = Math.max(rect.width, 90) + 'px';
    editor.style.height = rect.height + 'px';
    editor.style.fontSize = ((st.size || DEFAULT_SIZE) * zoom) + 'px';
    editor.style.fontWeight = st.b ? '600' : '400';
    editor.style.fontStyle = st.i ? 'italic' : 'normal';
    editor.style.textAlign = st.al || 'left';
    editor.style.display = 'block';

    editing = true;
    fillHandle.classList.remove('visible');
    if (dvArrow) dvArrow.hidden = true;
    editor.value = seed === undefined ? rawOf(sel.r, sel.c) : seed;
    editor.focus();
    const end = editor.value.length;
    editor.setSelectionRange(end, end);
  }

  function closeEditor() {
    editing = false;
    editor.style.display = 'none';
    editor.value = '';
    positionFillHandle();
    positionDvArrow();
  }

  function commitFormulaBar(keepGridFocus) {
    const value = formulaInput.value;
    if (value !== rawOf(sel.r, sel.c)) {
      if (value !== '' && value[0] !== '=' && !listAllows(sel.r, sel.c, value)) {
        status('Use one of the list values for this cell');
        formulaInput.value = rawOf(sel.r, sel.c);
        return false;
      }
      pushHistory();
      setRaw(sel.r, sel.c, value);
      markDirty();
      recalc();
    }
    if (keepGridFocus !== false) scroller.focus();
    return true;
  }

  function commitEdit(moveTo) {
    if (!editing) return;
    const value = editor.value;
    const r = sel.r;
    const c = sel.c;
    if (value !== '' && value[0] !== '=' && !listAllows(r, c, value)) {
      status('Use one of the list values for this cell');
      editor.focus();
      return;
    }
    closeEditor();

    if (value !== rawOf(r, c)) {
      pushHistory();
      setRaw(r, c, value);
      markDirty();
      recalc();
    }
    scroller.focus();
    if (moveTo) move(moveTo[0], moveTo[1], false);
    syncEditors();
  }

  function cancelEdit() {
    closeEditor();
    scroller.focus();
    syncEditors();
  }

  function setRaw(r, c, raw) {
    const key = keyOf(r, c);
    const store = sheet().cells;
    const cell = store.get(key);
    if (raw === '' && (!cell || Object.keys(cell.style || {}).length === 0)) {
      store.delete(key);
      return;
    }
    const target = cell || { raw: '', style: {} };
    target.raw = raw;
    if (!target.style) target.style = {};
    store.set(key, target);
  }

  function ensureCell(r, c) {
    const key = keyOf(r, c);
    const store = sheet().cells;
    let cell = store.get(key);
    if (!cell) {
      cell = { raw: '', style: {} };
      store.set(key, cell);
    }
    if (!cell.style) cell.style = {};
    return cell;
  }

  // ---------- history ----------

  function snapshot() {
    return JSON.stringify({
      active: activeSheet,
      sheets: sheets.map((s) => ({
        name: s.name,
        widths: s.widths.slice(),
        heights: s.heights.slice(),
        cells: [...s.cells].map(([key, cell]) => [key, { raw: cell.raw, style: Object.assign({}, cell.style) }]),
        merges: s.merges.map((merge) => Object.assign({}, merge)),
        freeze: Object.assign({}, s.freeze),
        charts: s.charts.map((chart) => ({ id: chart.id, type: chart.type, range: Object.assign({}, chart.range), r: chart.r, c: chart.c, w: chart.w, h: chart.h })),
        rules: s.rules.map((rule) => Object.assign({}, rule, { range: Object.assign({}, rule.range) })),
        validations: s.validations.map((item) => ({ values: item.values.slice(), range: Object.assign({}, item.range) })),
        print: { orientation: s.print.orientation, fitWidth: s.print.fitWidth, area: s.print.area ? Object.assign({}, s.print.area) : null },
        color: s.color
      }))
    });
  }

  function pushHistory() {
    undoStack.push(snapshot());
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function restore(json) {
    const data = JSON.parse(json);
    sheets = data.sheets.map((s) => makeSheet(
      s.name,
      new Map(s.cells.map(([key, cell]) => [key, { raw: cell.raw, style: cell.style || {} }])),
      Array.isArray(s.widths) ? s.widths.map((w) => (typeof w === 'number' ? w : undefined)) : [],
      Array.isArray(s.heights) ? s.heights.map((h) => (typeof h === 'number' ? h : undefined)) : [],
      Array.isArray(s.merges) ? s.merges.map((merge) => Object.assign({}, merge)) : [],
      s.freeze,
      Array.isArray(s.charts) ? s.charts.map((chart) => Object.assign({}, chart, { range: Object.assign({}, chart.range) })) : [],
      Array.isArray(s.rules) ? s.rules : [],
      Array.isArray(s.validations) ? s.validations : [],
      s.print,
      s.color
    ));
    if (!sheets.length) sheets = [makeSheet('Sheet1')];
    activeSheet = Math.min(Math.max(0, data.active || 0), sheets.length - 1);
    resetFilters();
    dirty = true;
    syncDirty();
    renderTabs();
    recalc();
    syncEditors();
    updateTitle();
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    restore(undoStack.pop());
    status('Undo');
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    restore(redoStack.pop());
    status('Redo');
  }

  // ---------- formatting ----------

  function applyStyle(patch) {
    pushHistory();
    const b = bounds();
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        const cell = ensureCell(r, c);
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === undefined) delete cell.style[key];
          else cell.style[key] = value;
        }
      }
    }
    markDirty();
    recalc();
  }

  function toggleStyle(key) {
    const current = !!styleOf(sel.r, sel.c)[key];
    applyStyle({ [key]: !current });
  }

  function clearFormat() {
    pushHistory();
    const b = bounds();
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        const key = keyOf(r, c);
        const store = sheet().cells;
        const cell = store.get(key);
        if (!cell) continue;
        cell.style = {};
        if (cell.raw === '') store.delete(key);
      }
    }
    markDirty();
    recalc();
  }

  function clearContent() {
    pushHistory();
    const b = bounds();
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        const key = keyOf(r, c);
        const store = sheet().cells;
        const cell = store.get(key);
        if (!cell) continue;
        cell.raw = '';
        if (Object.keys(cell.style || {}).length === 0) store.delete(key);
      }
    }
    markDirty();
    recalc();
    syncEditors();
  }

  // ---------- merged cells ----------

  function mergeAnchorAt(r, c) {
    for (const merge of sheet().merges) {
      if (r >= merge.r1 && r <= merge.r2 && c >= merge.c1 && c <= merge.c2) return merge;
    }
    return null;
  }

  function rangesOverlap(a, b) {
    return a.r1 <= b.r2 && a.r2 >= b.r1 && a.c1 <= b.c2 && a.c2 >= b.c1;
  }

  function rangeLabel(b) {
    return keyOf(b.r1, b.c1) + (b.r1 === b.r2 && b.c1 === b.c2 ? '' : ':' + keyOf(b.r2, b.c2));
  }

  function mergeSelection() {
    if (editing) commitEdit(null);
    const b = bounds();
    if (b.r1 === b.r2 && b.c1 === b.c2) {
      status('Select two or more cells to merge');
      return;
    }
    if (sheet().merges.some((merge) => rangesOverlap(merge, b))) {
      status('Unmerge the cells in this range first');
      return;
    }

    let lost = 0;
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        if (r === b.r1 && c === b.c1) continue;
        if (rawOf(r, c) !== '') lost++;
      }
    }

    pushHistory();
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        if (r === b.r1 && c === b.c1) continue;
        sheet().cells.delete(keyOf(r, c));
      }
    }
    const anchor = ensureCell(b.r1, b.c1);
    anchor.style.al = 'center';
    anchor.style.wrap = true;
    sheet().merges.push({ r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 });
    markDirty();
    recalc();
    syncEditors();
    status('Merged ' + rangeLabel(b) + (lost ? ' (kept the top-left value)' : ''));
  }

  function unmergeSelection() {
    if (editing) commitEdit(null);
    const b = bounds();
    const keep = sheet().merges.filter((merge) => !rangesOverlap(merge, b));
    if (keep.length === sheet().merges.length) {
      status('No merged cells in this range');
      return;
    }
    pushHistory();
    sheet().merges = keep;
    markDirty();
    recalc();
    status('Unmerged ' + rangeLabel(b));
  }

  // ---------- cell borders ----------

  function applyBorders(kind) {
    if (!kind) return;
    const thick = kind === 'thick-all' || kind === 'thick-outside';
    const base = kind.replace(/^thick-/, '');
    const b = bounds();
    const sides = ['bt', 'bb', 'bl', 'br'];

    // A merged cell is one visible box. Put its border on the top-left cell
    // and leave the hidden cells alone.
    const covered = new Set();
    const anchors = new Map();
    for (const merge of sheet().merges) {
      if (!rangesOverlap(merge, b)) continue;
      anchors.set(merge.r1 + ':' + merge.c1, merge);
      for (let r = merge.r1; r <= merge.r2; r++) {
        for (let c = merge.c1; c <= merge.c2; c++) covered.add(r + ':' + c);
      }
    }

    pushHistory();
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        const key = r + ':' + c;
        if (covered.has(key) && !anchors.has(key)) continue;
        const cell = ensureCell(r, c);
        if (base === 'none') {
          for (const side of sides) delete cell.style[side];
          delete cell.style.bw;
          continue;
        }

        const merge = anchors.get(key);
        const top = merge ? merge.r1 : r;
        const bottom = merge ? merge.r2 : r;
        const left = merge ? merge.c1 : c;
        const right = merge ? merge.c2 : c;
        const list = [];
        if (base === 'all') {
          list.push('bt', 'bb', 'bl', 'br');
        } else if (base === 'outside') {
          if (top === b.r1) list.push('bt');
          if (bottom === b.r2) list.push('bb');
          if (left === b.c1) list.push('bl');
          if (right === b.c2) list.push('br');
        } else if (base === 'top' && top === b.r1) {
          list.push('bt');
        } else if (base === 'bottom' && bottom === b.r2) {
          list.push('bb');
        } else if (base === 'left' && left === b.c1) {
          list.push('bl');
        } else if (base === 'right' && right === b.c2) {
          list.push('br');
        }
        if (!list.length) continue;
        for (const side of list) cell.style[side] = true;
        if (thick) cell.style.bw = 'thick';
        else delete cell.style.bw;
      }
    }
    markDirty();
    recalc();
    const names = {
      all: 'All borders', outside: 'Outside borders', top: 'Top border', bottom: 'Bottom border',
      left: 'Left border', right: 'Right border', none: 'No border',
      'thick-all': 'Thick borders', 'thick-outside': 'Thick outside border'
    };
    status((names[kind] || 'Borders') + ' on ' + rangeLabel(b));
  }

  // ---------- sort ----------

  // The block of cells that touch the start cell from every side, like the
  // current region that Excel finds around a cell.
  function currentRegion(r, c) {
    const start = sheet().cells.get(keyOf(r, c));
    if (!start) return { r1: r, c1: c, r2: r, c2: c };
    const seen = new Set([keyOf(r, c)]);
    const queue = [[r, c]];
    let r1 = r;
    let r2 = r;
    let c1 = c;
    let c2 = c;

    while (queue.length) {
      const [cr, cc] = queue.pop();
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = cr + dr;
        const nc = cc + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        const key = keyOf(nr, nc);
        if (seen.has(key)) continue;
        const cell = sheet().cells.get(key);
        if (!cell) continue;
        if (cell.raw === '' && Object.keys(cell.style || {}).length === 0) continue;
        seen.add(key);
        queue.push([nr, nc]);
        if (nr < r1) r1 = nr;
        if (nr > r2) r2 = nr;
        if (nc < c1) c1 = nc;
        if (nc > c2) c2 = nc;
      }
    }
    return { r1, c1, r2, c2 };
  }

  function sortExtent() {
    const selected = bounds();
    const single = selected.r1 === selected.r2 && selected.c1 === selected.c2;
    if (!single) return { range: selected, expanded: false };
    return { range: currentRegion(selected.r1, selected.c1), expanded: true };
  }

  // true: keep the first row. false: sort every row. null: the user must choose.
  function headerCue(b) {
    if (b.r2 <= b.r1) return false;
    let hasText = false;
    let allText = true;
    let styled = false;
    for (let c = b.c1; c <= b.c2; c++) {
      const raw = rawOf(b.r1, c);
      if (raw === '') continue;
      hasText = true;
      const value = valueOf(b.r1, c);
      if (typeof value !== 'string' || value.trim() === '') allText = false;
      const st = styleOf(b.r1, c);
      if (st.b || st.fill) styled = true;
    }
    if (!hasText || !allText) return false;
    if (styled) return true;

    const keyColumn = Math.min(Math.max(sel.c, b.c1), b.c2);
    for (let r = b.r1 + 1; r <= b.r2; r++) {
      if (typeof valueOf(r, keyColumn) === 'number') return true;
    }
    return null;
  }

  function compareSortValues(a, b) {
    const aEmpty = a === '' || a === null || a === undefined;
    const bEmpty = b === '' || b === null || b === undefined;
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    const aNumber = typeof a === 'number' && Number.isFinite(a);
    const bNumber = typeof b === 'number' && Number.isFinite(b);
    if (aNumber && bNumber) return a - b;
    if (aNumber) return -1;
    if (bNumber) return 1;
    const x = String(a).toLowerCase();
    const y = String(b).toLowerCase();
    if (x === y) return 0;
    return x < y ? -1 : 1;
  }

  // Rewrites relative rows that live inside the sorted block. Other rows and
  // other sheets keep their references.
  function shiftFormulaRows(formula, delta, r1, r2) {
    const own = sheet().name.toLowerCase();
    let out = '';
    let i = 0;
    const n = formula.length;

    const readRef = (pos) => {
      const match = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]+)/.exec(formula.slice(pos));
      if (!match) return null;
      const after = formula[pos + match[0].length];
      if (after && /[A-Za-z0-9_]/.test(after)) return null;
      return {
        text: match[0],
        colAbs: !!match[1],
        col: colIndex(match[2]),
        rowAbs: !!match[3],
        row: parseInt(match[4], 10) - 1,
        end: pos + match[0].length
      };
    };

    const shifted = (ref) => {
      if (ref.rowAbs || ref.row < r1 || ref.row > r2) return ref.text;
      const row = ref.row + delta;
      if (row < 0 || row >= ROWS) return '#REF!';
      return (ref.colAbs ? '$' : '') + colName(ref.col) + (ref.rowAbs ? '$' : '') + (row + 1);
    };

    while (i < n) {
      const ch = formula[i];

      if (ch === '"') {
        out += ch;
        i++;
        while (i < n) {
          if (formula[i] === '"') {
            if (formula[i + 1] === '"') {
              out += '""';
              i += 2;
              continue;
            }
            out += '"';
            i++;
            break;
          }
          out += formula[i++];
        }
        continue;
      }

      if (ch === "'") {
        let j = i + 1;
        let name = '';
        let closed = false;
        while (j < n) {
          if (formula[j] === "'") {
            if (formula[j + 1] === "'") {
              name += "'";
              j += 2;
              continue;
            }
            j++;
            closed = true;
            break;
          }
          name += formula[j++];
        }
        if (closed && formula[j] === '!') {
          const ref = readRef(j + 1);
          out += formula.slice(i, j + 1);
          if (ref) {
            out += name.trim().toLowerCase() === own ? shifted(ref) : ref.text;
            i = ref.end;
          } else {
            out += '!';
            i = j + 1;
          }
          continue;
        }
        out += formula.slice(i, closed ? j : n);
        i = closed ? j : n;
        continue;
      }

      const nameMatch = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(formula.slice(i));
      if (nameMatch && formula[i + nameMatch[0].length] === '(') {
        out += nameMatch[0];
        i += nameMatch[0].length;
        continue;
      }
      if (nameMatch && formula[i + nameMatch[0].length] === '!') {
        const ref = readRef(i + nameMatch[0].length + 1);
        out += nameMatch[0] + '!';
        if (ref) {
          out += nameMatch[0].toLowerCase() === own ? shifted(ref) : ref.text;
          i = ref.end;
        } else {
          i += nameMatch[0].length + 1;
        }
        continue;
      }

      if (ch === '$' || /[A-Za-z_]/.test(ch)) {
        const ref = readRef(i);
        if (ref) {
          out += shifted(ref);
          i = ref.end;
          continue;
        }
      }

      out += ch;
      i++;
    }

    return out;
  }

  function sortRange(direction) {
    if (editing) commitEdit(null);
    const found = sortExtent();
    const b = found.range;
    if (!found.expanded && b.c1 === b.c2 && b.r2 > b.r1) {
      status('Select the columns to the right too, so each row stays together');
      return;
    }
    if (b.r2 <= b.r1) {
      status('Select two or more rows to sort');
      return;
    }
    if (sheet().merges.some((merge) => rangesOverlap(merge, b))) {
      status('Unmerge the cells in this range before you sort');
      return;
    }

    let header = headerCue(b);
    if (header === null) {
      header = window.confirm('Keep the first row as the header?\n\nOK keeps it on top. Cancel sorts it with the data.');
    }
    const first = b.r1 + (header ? 1 : 0);
    if (first >= b.r2) {
      status('There is nothing to sort');
      return;
    }

    const keyColumn = Math.min(Math.max(sel.c, b.c1), b.c2);
    const order = [];
    for (let r = first; r <= b.r2; r++) order.push(r);
    const keyValues = new Map(order.map((r) => [r, valueOf(r, keyColumn)]));

    order.sort((ra, rb) => {
      const a = keyValues.get(ra);
      const b = keyValues.get(rb);
      const aEmpty = a === '' || a === null || a === undefined;
      const bEmpty = b === '' || b === null || b === undefined;
      // Empty cells stay at the bottom in both directions.
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
      if (aEmpty && bEmpty) return ra - rb;
      const result = compareSortValues(a, b);
      if (result !== 0) return result * direction;
      return ra - rb;
    });

    const matrix = order.map((sourceRow) => {
      const line = [];
      for (let c = b.c1; c <= b.c2; c++) {
        const cell = sheet().cells.get(keyOf(sourceRow, c));
        line.push(cell ? { raw: cell.raw, style: Object.assign({}, cell.style) } : { raw: '', style: {} });
      }
      return line;
    });

    pushHistory();
    for (let r = first; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) sheet().cells.delete(keyOf(r, c));
    }

    order.forEach((sourceRow, index) => {
      const targetRow = first + index;
      const delta = targetRow - sourceRow;
      matrix[index].forEach((cell, offset) => {
        const c = b.c1 + offset;
        let raw = cell.raw;
        if (raw[0] === '=' && delta !== 0) raw = shiftFormulaRows(raw, delta, b.r1, b.r2);
        const target = ensureCell(targetRow, c);
        target.style = Object.assign({}, cell.style);
        setRaw(targetRow, c, raw);
      });
    });

    resetFilters();
    markDirty();
    recalc();
    syncEditors();
    status('Sorted ' + colName(keyColumn) + (direction === 1 ? ' from A to Z' : ' from Z to A') + (header ? ' (header row kept)' : ''));
  }

  // ---------- filter ----------

  function populateFilterColumns() {
    const region = currentRegion(sel.r, sel.c);
    if (region.r1 === region.r2 && region.c1 === region.c2) {
      status('Click a cell inside the table before you filter');
      return false;
    }
    if (region.r1 === region.r2) {
      status('The table needs a header row and data below it');
      return false;
    }
    filterRange = { top: region.r1, bottom: region.r2, left: region.c1, right: region.c2 };
    filterCol.textContent = '';
    for (let c = region.c1; c <= region.c2; c++) {
      const option = document.createElement('option');
      option.value = colName(c);
      const label = rawOf(region.r1, c);
      option.textContent = colName(c) + (label ? ' — ' + String(label).slice(0, 16) : '');
      filterCol.appendChild(option);
    }
    filterCol.value = colName(Math.min(Math.max(sel.c, region.c1), region.c2));
    filterBar.hidden = false;
    return true;
  }

  function openFilter() {
    if (!populateFilterColumns()) return;
    if (cfBar) cfBar.hidden = true;
    if (dvBar) dvBar.hidden = true;
    status('The first row of the table is the header. Click a cell in a different table to change it.');
    filterValue.focus();
  }

  function filterTextAt(r, c) {
    const value = valueOf(r, c);
    if (value instanceof CellError) return value.code;
    if (value === '' || value === null || value === undefined) return '';
    if (typeof value === 'number') return formatNumber(value, styleOf(r, c).fmt);
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  }

  function parseFilterNumber(text) {
    let value = String(text === null || text === undefined ? '' : text).trim();
    if (value === '') return null;
    let percent = false;
    if (value.endsWith('%')) {
      percent = true;
      value = value.slice(0, -1);
    }
    value = value.replace(/[$,\s]/g, '');
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return percent ? number / 100 : number;
  }

  function matchesFilter(value, text, op, query) {
    const shown = String(text).trim();
    if (op === 'empty') return shown === '';
    if (op === 'notempty') return shown !== '';
    const needle = String(query).trim();
    if (op === 'contains') return needle === '' ? true : shown.toLowerCase().includes(needle.toLowerCase());

    // Compare the real value, so $1,200.00 and 12.00% still act like numbers.
    const cellNumber = typeof value === 'number' && Number.isFinite(value) ? value : parseFilterNumber(shown);
    const wantNumber = parseFilterNumber(needle);

    if (op === 'equals') {
      if (cellNumber !== null && wantNumber !== null) return cellNumber === wantNumber;
      return shown.toLowerCase() === needle.toLowerCase();
    }
    if (cellNumber !== null && wantNumber !== null) {
      return op === 'greater' ? cellNumber > wantNumber : cellNumber < wantNumber;
    }
    return false;
  }

  function applyFilter() {
    if (!filterRange) {
      if (!populateFilterColumns()) return;
    }
    const op = filterOp.value;
    const query = filterValue.value;
    if (op !== 'empty' && op !== 'notempty' && query.trim() === '') {
      status('Type a value to filter by');
      filterValue.focus();
      return;
    }

    const column = colIndex(filterCol.value);
    const hidden = new Set();
    let shown = 0;
    for (let r = filterRange.top + 1; r <= filterRange.bottom; r++) {
      if (matchesFilter(valueOf(r, column), filterTextAt(r, column), op, query)) shown++;
      else hidden.add(r);
    }
    sheet().hidden = hidden;

    if (hidden.has(sel.r)) {
      for (let r = filterRange.top + 1; r <= filterRange.bottom; r++) {
        if (!hidden.has(r)) {
          setSelection(r, sel.c, false);
          break;
        }
      }
    }

    applySizes();
    renderCells();
    paintSelection();
    updateStatus();
    status('Filter shows ' + shown + ' of ' + (filterRange.bottom - filterRange.top) + ' rows');
  }

  function clearFilter() {
    sheet().hidden = new Set();
    applySizes();
    renderCells();
    paintSelection();
    updateStatus();
    status('Filter cleared');
  }

  function resetFilters() {
    for (const item of sheets) item.hidden = new Set();
    filterRange = null;
    if (filterBar) filterBar.hidden = true;
  }

  // ---------- freeze panes ----------

  function freezeMessage(r, c) {
    if (!r && !c) return 'Panes unfrozen';
    if (r === 1 && !c) return 'Top row is frozen';
    if (!r && c === 1) return 'First column is frozen';
    return 'Frozen above and left of ' + keyOf(r, c);
  }

  function setFreeze(r, c) {
    const next = { r: Math.max(0, Math.min(ROWS, r)), c: Math.max(0, Math.min(COLS, c)) };
    if (next.r === sheet().freeze.r && next.c === sheet().freeze.c) {
      status(freezeMessage(next.r, next.c));
      return;
    }
    pushHistory();
    sheet().freeze = next;
    markDirty();
    recalc();
    status(freezeMessage(next.r, next.c));
  }

  function toggleFreezeRow() {
    setFreeze(sheet().freeze.r ? 0 : 1, sheet().freeze.c);
  }

  function toggleFreezeCol() {
    setFreeze(sheet().freeze.r, sheet().freeze.c ? 0 : 1);
  }

  function freezeAtSelection() {
    if (sel.r === 0 && sel.c === 0) {
      status('Select a cell below row 1 or right of column A');
      return;
    }
    setFreeze(sel.r, sel.c);
  }

  // ---------- clipboard ----------

  function rangeAsText() {
    const b = bounds();
    const lines = [];
    for (let r = b.r1; r <= b.r2; r++) {
      const line = [];
      for (let c = b.c1; c <= b.c2; c++) line.push(rawOf(r, c));
      lines.push(line.join('\t'));
    }
    return lines.join('\n');
  }

  function writeClipboard(text) {
    if (window.api && window.api.writeClipboard) window.api.writeClipboard(text);
    else if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
  }

  function readClipboard() {
    if (window.api && window.api.readClipboard) return Promise.resolve(window.api.readClipboard());
    if (navigator.clipboard) return navigator.clipboard.readText();
    return Promise.resolve('');
  }

  function parseClipboardGrid(text) {
    return text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((line) => line.split('\t'));
  }

  function captureClip() {
    const b = bounds();
    const rows = [];
    for (let r = b.r1; r <= b.r2; r++) {
      const line = [];
      for (let c = b.c1; c <= b.c2; c++) {
        line.push({
          raw: rawOf(r, c),
          style: Object.assign({}, styleOf(r, c)),
          value: plainValue(r, c)
        });
      }
      rows.push(line);
    }
    internalClip = { r1: b.r1, c1: b.c1, rows, text: rangeAsText() };
  }

  function copySelection() {
    captureClip();
    writeClipboard(rangeAsText());
    status('Copied');
  }

  function cutSelection() {
    captureClip();
    writeClipboard(rangeAsText());
    clearContent();
    status('Cut');
  }

  function pasteClip(mode) {
    if (!internalClip) return false;
    const clip = internalClip;
    pushHistory();
    let pasted = 0;
    for (let r = 0; r < clip.rows.length; r++) {
      for (let c = 0; c < clip.rows[r].length; c++) {
        const rr = sel.r + r;
        const cc = sel.c + c;
        if (rr >= ROWS || cc >= COLS) continue;
        const source = clip.rows[r][c];
        if (mode === 'formats') {
          ensureCell(rr, cc).style = Object.assign({}, source.style);
        } else if (mode === 'values') {
          setRaw(rr, cc, source.value);
        } else {
          setRaw(rr, cc, source.raw);
          ensureCell(rr, cc).style = Object.assign({}, source.style);
        }
        pasted++;
      }
    }
    markDirty();
    recalc();
    syncEditors();
    const label = mode === 'values' ? 'Pasted values' : mode === 'formats' ? 'Pasted formats' : 'Pasted';
    status(label + (pasted ? ' into ' + keyOf(sel.r, sel.c) : ''));
    return true;
  }

  async function pasteSelection(special) {
    if (special === 'values' || special === 'formats') {
      if (!pasteClip(special)) status('Copy cells in the app first');
      return;
    }

    let text = '';
    try {
      text = await readClipboard();
    } catch (error) {
      text = '';
    }
    if (internalClip && (!text || text === internalClip.text)) {
      pasteClip('all');
      return;
    }
    if (!text) return;
    const rows = parseClipboardGrid(text);
    pushHistory();
    const start = sel;
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const rr = start.r + r;
        const cc = start.c + c;
        if (rr >= ROWS || cc >= COLS) continue;
        setRaw(rr, cc, rows[r][c]);
      }
    }
    markDirty();
    recalc();
    syncEditors();
    status('Pasted');
  }

  function stopFormatPainter() {
    painter = null;
    document.body.classList.remove('painting');
  }

  function startFormatPainter() {
    painter = { style: Object.assign({}, styleOf(sel.r, sel.c)) };
    document.body.classList.add('painting');
    status('Format painter: click a cell to apply the format');
  }

  function applyFormatPainter(r, c) {
    if (!painter) return;
    const style = Object.assign({}, painter.style);
    painter = null;
    document.body.classList.remove('painting');
    pushHistory();
    ensureCell(r, c).style = style;
    markDirty();
    recalc();
    syncEditors();
    status('Format applied to ' + keyOf(r, c));
  }

  function hidePasteMenu() {
    if (pasteMenu) pasteMenu.hidden = true;
  }

  // ---------- fill handle ----------

  function positionFillHandle() {
    if (editing) {
      fillHandle.classList.remove('visible');
      return;
    }
    const td = cellEls[sel.r2] && cellEls[sel.r2][sel.c2];
    if (!td) {
      fillHandle.classList.remove('visible');
      return;
    }
    const rect = td.getBoundingClientRect();
    const host = scroller.getBoundingClientRect();
    fillHandle.style.left = (rect.right - host.left + scroller.scrollLeft - 4) + 'px';
    fillHandle.style.top = (rect.bottom - host.top + scroller.scrollTop - 4) + 'px';
    fillHandle.classList.add('visible');
  }

  // ---------- drop-down lists ----------

  function validationAt(r, c) {
    for (const item of sheet().validations) {
      if (r >= item.range.r1 && r <= item.range.r2 && c >= item.range.c1 && c <= item.range.c2) return item;
    }
    return null;
  }

  function listAllows(r, c, value) {
    const item = validationAt(r, c);
    if (!item) return true;
    const text = String(value === null || value === undefined ? '' : value).trim();
    if (text === '') return true;
    const wanted = text.toLowerCase();
    return item.values.some((entry) => String(entry).toLowerCase() === wanted);
  }

  function positionDvArrow() {
    if (!dvArrow) return;
    if (editing || !home.hidden) {
      dvArrow.hidden = true;
      return;
    }
    if (!validationAt(sel.r, sel.c)) {
      dvArrow.hidden = true;
      return;
    }
    const td = cellEls[sel.r] && cellEls[sel.r][sel.c];
    if (!td) {
      dvArrow.hidden = true;
      return;
    }
    const rect = td.getBoundingClientRect();
    const host = scroller.getBoundingClientRect();
    if (rect.bottom < host.top || rect.top > host.bottom) {
      dvArrow.hidden = true;
      return;
    }
    dvArrow.style.left = (rect.right - host.left + scroller.scrollLeft - 21) + 'px';
    dvArrow.style.top = (rect.top - host.top + scroller.scrollTop + Math.max(0, (rect.height - 17) / 2)) + 'px';
    dvArrow.hidden = false;
  }

  function hideDvMenu() {
    if (dvMenu) dvMenu.hidden = true;
    dvPickFor = null;
  }

  function openDvMenu() {
    if (!dvMenu) return;
    const item = validationAt(sel.r, sel.c);
    if (!item) return;
    dvPickFor = { r: sel.r, c: sel.c };
    dvMenu.textContent = '';
    const current = rawOf(sel.r, sel.c);
    for (const value of item.values) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fm-item' + (value === current ? ' on' : '');
      button.dataset.dv = value;
      button.textContent = value;
      dvMenu.appendChild(button);
    }
    const rect = cellEls[sel.r][sel.c].getBoundingClientRect();
    dvMenu.hidden = false;
    const menuHeight = Math.min(220, item.values.length * 31 + 10);
    dvMenu.style.left = Math.max(4, Math.min(window.innerWidth - 180, rect.left)) + 'px';
    dvMenu.style.top = Math.max(4, Math.min(window.innerHeight - menuHeight - 8, rect.bottom + 2)) + 'px';
  }

  function pickDvValue(value) {
    if (!dvPickFor) return;
    const target = dvPickFor;
    hideDvMenu();
    pushHistory();
    setRaw(target.r, target.c, value);
    markDirty();
    recalc();
    syncEditors();
    status('Set ' + keyOf(target.r, target.c) + ' to ' + value);
  }

  function openValidationBar() {
    if (!dvBar) return;
    if (filterBar) filterBar.hidden = true;
    cfBar.hidden = true;
    const item = validationAt(sel.r, sel.c);
    dvValues.value = item ? item.values.join(', ') : '';
    dvBar.hidden = false;
    dvValues.focus();
    dvValues.select();
  }

  function applyValidationBar() {
    const seen = new Set();
    const values = [];
    for (const part of String(dvValues.value).split(',')) {
      const value = part.trim().slice(0, 40);
      const key = value.toLowerCase();
      if (!value || seen.has(key)) continue;
      seen.add(key);
      values.push(value);
      if (values.length >= 50) break;
    }
    if (!values.length) {
      status('Type one or more values, separated by commas');
      dvValues.focus();
      return;
    }
    const b = bounds();
    pushHistory();
    sheet().validations = sheet().validations.filter((item) => !rangesOverlap(item.range, b));
    sheet().validations.push({ range: { r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 }, values });
    markDirty();
    recalc();
    status('List added to ' + rangeLabel(b));
  }

  function clearValidationBar() {
    const b = bounds();
    const before = sheet().validations.length;
    const left = sheet().validations.filter((item) => !rangesOverlap(item.range, b));
    if (left.length === before) {
      status('No lists in this range');
      return;
    }
    pushHistory();
    sheet().validations = left;
    markDirty();
    recalc();
    status('List removed from ' + rangeLabel(b));
  }

  // ---------- color rules ----------

  function syncCfBar() {
    if (!cfOp) return;
    const scale = cfOp.value === 'scale';
    cfValue.disabled = scale;
    if (scale) cfValue.value = '';
    cfColor.disabled = scale;
  }

  function openCfBar() {
    if (!cfBar) return;
    if (filterBar) filterBar.hidden = true;
    dvBar.hidden = true;
    cfBar.hidden = false;
    cfOp.value = 'greater';
    cfValue.value = '';
    cfValue.disabled = false;
    cfColor.disabled = false;
    status('The color rule uses the selected cells');
    cfValue.focus();
  }

  function applyCfRule() {
    const op = cfOp.value;
    if (op !== 'scale' && String(cfValue.value).trim() === '') {
      status('Type a value for the color rule');
      cfValue.focus();
      return;
    }
    const b = bounds();
    pushHistory();
    sheet().rules.push({
      op,
      value: op === 'scale' ? '' : String(cfValue.value).trim().slice(0, 80),
      fill: /^#[0-9a-f]{6}$/i.test(cfColor.value) ? cfColor.value : '#ffc7ce',
      range: { r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 }
    });
    if (sheet().rules.length > 50) sheet().rules.shift();
    markDirty();
    recalc();
    status('Color rule added to ' + rangeLabel(b));
  }

  function clearCfRules() {
    const b = bounds();
    const before = sheet().rules.length;
    const left = sheet().rules.filter((rule) => !rangesOverlap(rule.range, b));
    if (left.length === before) {
      status('No color rules in this range');
      return;
    }
    pushHistory();
    sheet().rules = left;
    markDirty();
    recalc();
    status('Removed ' + (before - left.length) + ' color rule' + (before - left.length === 1 ? '' : 's'));
  }

  // ---------- function help ----------

  const FUNCTION_HELP = (Formula && Formula.HELP) || {};

  function renderFunctionHelp(query) {
    if (!fnList) return;
    const needle = String(query || '').trim().toLowerCase();
    fnList.textContent = '';
    const names = Object.keys(FUNCTION_HELP).sort();
    let shown = 0;
    for (const name of names) {
      const info = FUNCTION_HELP[name] || [];
      const syntax = String(info[0] || name + '()');
      const text = String(info[1] || '');
      if (needle && !(name.toLowerCase().includes(needle) || syntax.toLowerCase().includes(needle) || text.toLowerCase().includes(needle))) continue;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'fn-row';
      row.dataset.fn = name;
      const left = document.createElement('span');
      left.className = 'fn-name';
      left.textContent = name;
      const right = document.createElement('span');
      const code = document.createElement('span');
      code.className = 'fn-syntax';
      code.textContent = syntax;
      const desc = document.createElement('div');
      desc.className = 'fn-desc';
      desc.textContent = text;
      right.appendChild(code);
      right.appendChild(desc);
      row.appendChild(left);
      row.appendChild(right);
      fnList.appendChild(row);
      shown++;
    }
    if (!shown) {
      const empty = document.createElement('div');
      empty.className = 'fn-empty';
      empty.textContent = 'No function matches that search.';
      fnList.appendChild(empty);
    }
  }

  function openFunctionHelp() {
    if (!fnHelp) return;
    if (editing) commitEdit(null);
    fnHelp.hidden = false;
    fnSearch.value = '';
    renderFunctionHelp('');
    fnSearch.focus();
  }

  function closeFunctionHelp() {
    if (!fnHelp) return;
    fnHelp.hidden = true;
    scroller.focus();
  }

  function insertFunction(name) {
    formulaInput.value = '=' + name + '(';
    closeFunctionHelp();
    formulaInput.focus();
    const end = formulaInput.value.length;
    formulaInput.setSelectionRange(end, end);
  }

  // ---------- sheet tools ----------

  function copyName(name) {
    const base = String(name).replace(/\s*\(\d+\)$/, '').slice(0, 25);
    let n = 2;
    const used = new Set(sheets.map((s) => s.name.toLowerCase()));
    while (used.has((base + ' (' + n + ')').toLowerCase())) n++;
    return base + ' (' + n + ')';
  }

  function duplicateSheet(index) {
    const source = sheets[index];
    if (!source) return;
    if (editing) commitEdit(null);
    pushHistory();
    const cells = new Map();
    for (const [key, cell] of source.cells) {
      cells.set(key, { raw: cell.raw, style: Object.assign({}, cell.style) });
    }
    const copied = makeSheet(
      copyName(source.name),
      cells,
      source.widths.slice(),
      source.heights.slice(),
      source.merges.map((merge) => Object.assign({}, merge)),
      Object.assign({}, source.freeze),
      source.charts.map((chart) => Object.assign({}, chart, { id: ++chartSeq, range: Object.assign({}, chart.range) })),
      source.rules.map((rule) => Object.assign({}, rule, { range: Object.assign({}, rule.range) })),
      source.validations.map((item) => ({ values: item.values.slice(), range: Object.assign({}, item.range) })),
      { orientation: source.print.orientation, fitWidth: source.print.fitWidth, area: source.print.area ? Object.assign({}, source.print.area) : null },
      source.color
    );
    sheets.splice(index + 1, 0, copied);
    activeSheet = index + 1;
    sel = { r: 0, c: 0, r2: 0, c2: 0 };
    filterRange = null;
    markDirty();
    renderTabs();
    recalc();
    syncEditors();
    updatePrintPageUI();
    scroller.focus();
    status('Copied ' + source.name + ' to ' + copied.name);
  }

  function moveSheet(from, insert) {
    if (from < 0 || from >= sheets.length) return;
    insert = Math.max(0, Math.min(sheets.length, insert));
    if (from < insert) insert -= 1;
    if (insert === from) return;
    pushHistory();
    const activeItem = sheets[activeSheet];
    const [item] = sheets.splice(from, 1);
    sheets.splice(insert, 0, item);
    activeSheet = sheets.indexOf(activeItem);
    markDirty();
    renderTabs();
    recalc();
    syncEditors();
    status('Moved ' + item.name);
  }

  function setTabColor(index, color) {
    const target = sheets[index];
    if (!target) return;
    if (target.color === (color || null)) return;
    pushHistory();
    target.color = /^#[0-9a-f]{6}$/i.test(color || '') ? color : null;
    markDirty();
    renderTabs();
    status(target.color ? 'Tab color set for ' + target.name : 'Tab color removed for ' + target.name);
  }

  function openTabMenu(index, x, y) {
    if (!tabMenu) return;
    tabMenuSheet = index;
    tabMenu.hidden = false;
    const width = tabMenu.offsetWidth || 180;
    const height = tabMenu.offsetHeight || 200;
    tabMenu.style.left = Math.max(4, Math.min(window.innerWidth - width - 8, x)) + 'px';
    tabMenu.style.top = Math.max(4, Math.min(window.innerHeight - height - 8, y)) + 'px';
  }

  function offsetFormulaRefs(formula, dr, dc) {
    let out = '';
    let i = 0;
    const n = formula.length;

    const readRef = (pos) => {
      const match = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]+)/.exec(formula.slice(pos));
      if (!match) return null;
      const after = formula[pos + match[0].length];
      if (after && /[A-Za-z0-9_]/.test(after)) return null;
      return {
        colAbs: !!match[1],
        col: colIndex(match[2]),
        rowAbs: !!match[3],
        row: parseInt(match[4], 10) - 1,
        end: pos + match[0].length
      };
    };

    const move = (ref) => {
      const row = ref.row + (ref.rowAbs ? 0 : dr);
      const col = ref.col + (ref.colAbs ? 0 : dc);
      if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return null;
      return (ref.colAbs ? '$' : '') + colName(col) + (ref.rowAbs ? '$' : '') + (row + 1);
    };

    const emitRef = (ref) => {
      const next = move(ref);
      return next === null ? '#REF!' : next;
    };

    while (i < n) {
      const ch = formula[i];

      if (ch === '"') {
        out += ch;
        i++;
        while (i < n) {
          if (formula[i] === '"') {
            if (formula[i + 1] === '"') {
              out += '""';
              i += 2;
              continue;
            }
            out += '"';
            i++;
            break;
          }
          out += formula[i++];
        }
        continue;
      }

      if (ch === "'") {
        let j = i + 1;
        let closed = false;
        while (j < n) {
          if (formula[j] === "'") {
            if (formula[j + 1] === "'") {
              j += 2;
              continue;
            }
            j++;
            closed = true;
            break;
          }
          j++;
        }
        const ref = closed && formula[j] === '!' ? readRef(j + 1) : null;
        if (ref) {
          out += formula.slice(i, j + 1) + emitRef(ref);
          i = ref.end;
        } else {
          out += formula.slice(i, closed ? j : n);
          i = closed ? j : n;
        }
        continue;
      }

      if (ch === '$' || /[A-Za-z_]/.test(ch)) {
        const nameMatch = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(formula.slice(i));
        const isCall = !!(nameMatch && formula[i + nameMatch[0].length] === '(');
        if (!isCall && nameMatch && formula[i + nameMatch[0].length] === '!') {
          const ref = readRef(i + nameMatch[0].length + 1);
          if (ref) {
            out += nameMatch[0] + '!' + emitRef(ref);
            i = ref.end;
            continue;
          }
        }
        if (!isCall) {
          const ref = readRef(i);
          if (ref) {
            out += emitRef(ref);
            i = ref.end;
            continue;
          }
        }
      }

      out += ch;
      i++;
    }

    return out;
  }

  function numericRaw(raw) {
    if (raw === '' || raw[0] === '=') return null;
    const value = Number(raw.trim());
    return Number.isFinite(value) ? value : null;
  }

  function fillSourceValue(r, c, source) {
    const height = source.r2 - source.r1 + 1;
    const width = source.c2 - source.c1 + 1;
    const withinCols = c >= source.c1 && c <= source.c2;
    const withinRows = r >= source.r1 && r <= source.r2;
    const vertical = withinCols && width === 1;
    const horizontal = !vertical && withinRows && height === 1;

    if (vertical || horizontal) {
      const numbers = [];
      if (vertical) {
        for (let row = source.r1; row <= source.r2; row++) numbers.push(numericRaw(rawOf(row, source.c1)));
      } else {
        for (let col = source.c1; col <= source.c2; col++) numbers.push(numericRaw(rawOf(source.r1, col)));
      }
      if (numbers.every((value) => value !== null)) {
        const first = numbers[0];
        const last = numbers[numbers.length - 1];
        const step = numbers.length > 1 ? (last - first) / (numbers.length - 1) : 1;
        if (vertical) {
          if (r > source.r2) return { raw: String(last + step * (r - source.r2)), style: styleOf(source.r2, source.c1) };
          if (r < source.r1) return { raw: String(first - step * (source.r1 - r)), style: styleOf(source.r1, source.c1) };
        } else {
          if (c > source.c2) return { raw: String(last + step * (c - source.c2)), style: styleOf(source.r1, source.c2) };
          if (c < source.c1) return { raw: String(first - step * (source.c1 - c)), style: styleOf(source.r1, source.c1) };
        }
      }
    }

    const sr = source.r1 + ((((r - source.r1) % height) + height) % height);
    const sc = source.c1 + ((((c - source.c1) % width) + width) % width);
    const raw = rawOf(sr, sc);
    const style = styleOf(sr, sc);
    if (raw[0] === '=') {
      const next = offsetFormulaRefs(raw, r - sr, c - sc);
      return { raw: next === null ? '#REF!' : next, style };
    }
    return { raw, style };
  }

  function clearFillPreview() {
    for (const td of previewCells) td.classList.remove('fill-preview');
    previewCells = [];
  }

  function drawFillPreview() {
    clearFillPreview();
    if (!filling || !filling.target) return;
    const target = filling.target;
    const source = filling.start;
    for (let r = target.r1; r <= target.r2; r++) {
      for (let c = target.c1; c <= target.c2; c++) {
        if (r >= source.r1 && r <= source.r2 && c >= source.c1 && c <= source.c2) continue;
        const td = cellEls[r][c];
        td.classList.add('fill-preview');
        previewCells.push(td);
      }
    }
  }

  function applyFill(source, target) {
    const items = [];
    for (let r = target.r1; r <= target.r2; r++) {
      for (let c = target.c1; c <= target.c2; c++) {
        if (r >= source.r1 && r <= source.r2 && c >= source.c1 && c <= source.c2) continue;
        items.push({ r, c, value: fillSourceValue(r, c, source) });
      }
    }
    if (!items.length) return;

    pushHistory();
    for (const item of items) {
      const cell = ensureCell(item.r, item.c);
      cell.style = Object.assign({}, item.value.style);
      setRaw(item.r, item.c, item.value.raw);
    }
    markDirty();
    recalc();
    syncEditors();
    status('Filled ' + items.length + (items.length === 1 ? ' cell' : ' cells'));
  }

  function onFillMove(event) {
    if (!filling) return;
    const fromEvent = event.target && event.target.closest ? event.target.closest('td.cell') : null;
    const element = fromEvent || document.elementFromPoint(event.clientX, event.clientY);
    const td = element && element.closest('td.cell');
    if (!td) return;
    const r = Number(td.dataset.r);
    const c = Number(td.dataset.c);
    const source = filling.start;
    let target = { r1: source.r1, r2: source.r2, c1: source.c1, c2: source.c2 };

    if (r > source.r2) target.r2 = r;
    else if (r < source.r1) target.r1 = r;
    else if (c > source.c2) target.c2 = c;
    else if (c < source.c1) target.c1 = c;
    else target = null;

    if (target && target.r1 === source.r1 && target.r2 === source.r2 && target.c1 === source.c1 && target.c2 === source.c2) {
      target = null;
    }
    filling.target = target;
    drawFillPreview();
  }

  function endFill() {
    if (!filling) return;
    const source = filling.start;
    const target = filling.target;
    filling = null;
    clearFillPreview();
    document.body.classList.remove('filling');
    if (target) applyFill(source, target);
  }

  // ---------- charts ----------

  function chartLabel(value) {
    if (value instanceof CellError) return value.code;
    if (value === '' || value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  }

  function chartDataOf(chart) {
    const b = chart.range;
    if (!b) return null;
    const rows = b.r2 - b.r1 + 1;
    const cols = b.c2 - b.c1 + 1;
    if (rows < 1 || cols < 1) return null;

    const grid = [];
    for (let r = b.r1; r <= b.r2; r++) {
      const line = [];
      for (let c = b.c1; c <= b.c2; c++) line.push(valueOf(r, c));
      grid.push(line);
    }

    const isText = (value) => typeof value === 'string' && value.trim() !== '';
    const isEmpty = (value) => value === '' || value === null || value === undefined;

    let headerRow = false;
    if (rows > 1 && grid[0].some((value) => !isEmpty(value)) && grid[0].every((value) => isText(value) || isEmpty(value))) {
      headerRow = true;
    }

    let labelColumn = false;
    if (cols > 1 && grid.every((line) => isText(line[0]) || isEmpty(line[0])) && grid.some((line) => isText(line[0]))) {
      labelColumn = true;
    }

    const firstRow = headerRow ? 1 : 0;
    const firstCol = labelColumn ? 1 : 0;
    const labels = [];
    for (let r = firstRow; r < rows; r++) {
      labels.push(labelColumn ? chartLabel(grid[r][0]) : String(r - firstRow + 1));
    }

    const series = [];
    for (let c = firstCol; c < cols; c++) {
      const name = headerRow && isText(grid[0][c]) ? String(grid[0][c]) : 'Series ' + (series.length + 1);
      const values = [];
      for (let r = firstRow; r < rows; r++) {
        const value = grid[r][c];
        values.push(typeof value === 'number' && Number.isFinite(value) ? value : null);
      }
      series.push({ name, values });
    }

    if (!labels.length || !series.length) return null;
    if (series.every((item) => item.values.every((value) => value === null))) return null;
    return { labels, series, headerRow, labelColumn };
  }

  function shortNumber(value) {
    const abs = Math.abs(value);
    if (abs >= 1e9) return (value / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
    if (abs >= 1e6) return (value / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (abs >= 1e4) return (value / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    if (Number.isInteger(value)) return String(value);
    const rounded = Number(value.toFixed(2));
    return String(rounded);
  }

  function escapeMarkup(text) {
    return String(text === null || text === undefined ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function chartSVG(chart) {
    const data = chartDataOf(chart);
    if (!data) return '<div class="chart-empty">No numbers in the selected cells.</div>';

    const width = 460;
    const height = 240;
    const labels = data.labels;
    const series = data.series;
    const none = (chart.type === 'bar') ? 'bar' : (chart.type === 'line' ? 'line' : 'column');
    const legendH = (series.length > 1 || data.headerRow) ? 18 : 0;
    const catH = 16;
    const padT = 14;
    const padL = none === 'bar' ? 88 : 48;
    const padR = 14;
    const padB = catH + legendH + 8;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    let min = 0;
    let max = 0;
    for (const item of series) {
      for (const value of item.values) {
        if (value === null) continue;
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
    if (min === 0 && max === 0) max = 1;
    if (min === max) max = min + 1;
    const span = max - min;

    const yAt = (value) => padT + plotH - ((value - min) / span) * plotH;
    const xAt = (value) => padL + ((value - min) / span) * plotW;
    const ticks = [];
    for (let i = 0; i <= 4; i++) ticks.push(min + (span * i) / 4);

    let svg = '<svg viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + escapeMarkup(none) + ' chart">';
    svg += '<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="#ffffff"/>';

    for (const tick of ticks) {
      if (none === 'bar') {
        const x = xAt(tick);
        svg += '<line x1="' + x.toFixed(1) + '" y1="' + padT + '" x2="' + x.toFixed(1) + '" y2="' + (padT + plotH).toFixed(1) + '" stroke="#e6e6e6" stroke-width="1"/>';
        svg += '<text x="' + x.toFixed(1) + '" y="' + (padT + plotH + 12) + '" font-size="8.5" fill="#666" text-anchor="middle">' + escapeMarkup(shortNumber(tick)) + '</text>';
      } else {
        const y = yAt(tick);
        svg += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (padL + plotW) + '" y2="' + y.toFixed(1) + '" stroke="#e6e6e6" stroke-width="1"/>';
        svg += '<text x="' + (padL - 6) + '" y="' + (y + 3).toFixed(1) + '" font-size="8.5" fill="#666" text-anchor="end">' + escapeMarkup(shortNumber(tick)) + '</text>';
      }
    }

    if (min < 0 || max < 0) {
      if (none === 'bar') {
        svg += '<line x1="' + xAt(0).toFixed(1) + '" y1="' + padT + '" x2="' + xAt(0).toFixed(1) + '" y2="' + (padT + plotH).toFixed(1) + '" stroke="#9a9a9a" stroke-width="1"/>';
      } else {
        svg += '<line x1="' + padL + '" y1="' + yAt(0).toFixed(1) + '" x2="' + (padL + plotW) + '" y2="' + yAt(0).toFixed(1) + '" stroke="#9a9a9a" stroke-width="1"/>';
      }
    }

    if (none === 'bar') {
      const groupH = plotH / labels.length;
      const bandH = Math.max(4, Math.min(groupH * 0.68, 44));
      const barH = Math.max(2, bandH / series.length - 1);
      labels.forEach((label, index) => {
        const middle = padT + index * groupH + groupH / 2;
        const text = label.length > 14 ? label.slice(0, 13) + '…' : label;
        if (index % Math.max(1, Math.ceil(labels.length / 12)) === 0) {
          svg += '<text x="' + (padL - 8) + '" y="' + (middle + 3).toFixed(1) + '" font-size="8.5" fill="#444" text-anchor="end">' + escapeMarkup(text) + '</text>';
        }
      });
      series.forEach((item, si) => {
        const color = CHART_COLORS[si % CHART_COLORS.length];
        item.values.forEach((value, index) => {
          if (value === null) return;
          const y = padT + index * groupH + (groupH - bandH) / 2 + si * (bandH / series.length);
          const x0 = xAt(0);
          const x1 = xAt(value);
          const left = Math.min(x0, x1);
          const wide = Math.max(Math.abs(x1 - x0), 1);
          svg += '<rect x="' + left.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + wide.toFixed(1) + '" height="' + barH.toFixed(1) + '" fill="' + color + '"/>';
        });
      });
    } else {
      const groupW = plotW / labels.length;
      const bandW = Math.max(5, Math.min(groupW * 0.7, 64));
      const barW = Math.max(2, bandW / series.length - 1);

      labels.forEach((label, index) => {
        if (index % Math.max(1, Math.ceil(labels.length / 12)) !== 0) return;
        const text = label.length > 12 ? label.slice(0, 11) + '…' : label;
        const x = padL + index * groupW + groupW / 2;
        svg += '<text x="' + x.toFixed(1) + '" y="' + (padT + plotH + 13) + '" font-size="8.5" fill="#444" text-anchor="middle">' + escapeMarkup(text) + '</text>';
      });

      if (none === 'line') {
        series.forEach((item, si) => {
          const color = CHART_COLORS[si % CHART_COLORS.length];
          const points = [];
          item.values.forEach((value, index) => {
            if (value === null) return;
            const x = padL + index * groupW + groupW / 2;
            points.push([x, yAt(value)]);
          });
          if (points.length > 1) {
            svg += '<polyline points="' + points.map((point) => point[0].toFixed(1) + ',' + point[1].toFixed(1)).join(' ') + '" fill="none" stroke="' + color + '" stroke-width="2"/>';
          }
          for (const point of points) {
            svg += '<circle cx="' + point[0].toFixed(1) + '" cy="' + point[1].toFixed(1) + '" r="2.6" fill="' + color + '"/>';
          }
        });
      } else {
        series.forEach((item, si) => {
          const color = CHART_COLORS[si % CHART_COLORS.length];
          item.values.forEach((value, index) => {
            if (value === null) return;
            const x = padL + index * groupW + (groupW - bandW) / 2 + si * (bandW / series.length);
            const top = yAt(Math.max(value, 0));
            const bottom = yAt(Math.min(value, 0));
            const high = Math.min(top, bottom);
            const tall = Math.max(Math.abs(bottom - top), 1);
            svg += '<rect x="' + x.toFixed(1) + '" y="' + high.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + tall.toFixed(1) + '" fill="' + color + '"/>';
          });
        });
      }
    }

    if (legendH) {
      let x = padL;
      const legendY = height - 8;
      svg += '<line x1="' + padL + '" y1="' + (height - 18) + '" x2="' + (padL + plotW) + '" y2="' + (height - 18) + '" stroke="#ededed" stroke-width="1"/>';
      series.forEach((item, si) => {
        const color = CHART_COLORS[si % CHART_COLORS.length];
        const name = item.name.length > 14 ? item.name.slice(0, 13) + '…' : item.name;
        if (x > padL + plotW - 30) return;
        svg += '<rect x="' + x.toFixed(1) + '" y="' + (legendY - 7) + '" width="8" height="8" fill="' + color + '"/>';
        svg += '<text x="' + (x + 12) + '" y="' + legendY + '" font-size="8.5" fill="#444">' + escapeMarkup(name) + '</text>';
        x += 12 + name.length * 5.1 + 14;
      });
    }

    svg += '</svg>';
    return svg;
  }

  function cellOffset(r, c) {
    let top = headHeight();
    for (let i = 0; i < r; i++) top += rowEls[i].offsetHeight || rowHeight(i);
    let left = headWidth();
    for (let i = 0; i < c; i++) left += colEls[i].offsetWidth || colWidth(i);
    return { top, left };
  }

  function renderCharts() {
    if (!chartLayer) return;
    if (!sheet().charts.length) {
      if (chartLayer.childElementCount) chartLayer.textContent = '';
      return;
    }
    chartLayer.textContent = '';
    const names = { column: 'Column chart', bar: 'Bar chart', line: 'Line chart' };
    for (const chart of sheet().charts) {
      if (!chart || !chart.range) continue;
      const pos = cellOffset(Math.min(chart.r, ROWS - 1), Math.min(chart.c, COLS - 1));
      const box = document.createElement('div');
      box.className = 'chart';
      box.dataset.chart = String(chart.id);
      box.style.left = pos.left + 'px';
      box.style.top = pos.top + 'px';
      box.style.width = ((chart.w || 460) * zoom) + 'px';
      box.style.height = ((chart.h || 286) * zoom) + 'px';

      const head = document.createElement('div');
      head.className = 'chart-head';
      const title = document.createElement('span');
      title.className = 'chart-title';
      title.textContent = (names[chart.type] || 'Chart') + ' — ' + rangeLabel(chart.range);
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'chart-close';
      close.dataset.chartClose = String(chart.id);
      close.title = 'Delete this chart';
      close.textContent = '\u00d7';
      head.appendChild(title);
      head.appendChild(close);

      const body = document.createElement('div');
      body.className = 'chart-body';
      body.innerHTML = chartSVG(chart);

      box.appendChild(head);
      box.appendChild(body);
      chartLayer.appendChild(box);
    }
  }

  function insertChart(type) {
    if (editing) commitEdit(null);
    const b = bounds();
    let hasNumber = false;
    for (let r = b.r1; r <= b.r2 && !hasNumber; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        if (typeof valueOf(r, c) === 'number') {
          hasNumber = true;
          break;
        }
      }
    }
    if (!hasNumber) {
      status('Select cells with numbers for the chart');
      return;
    }

    pushHistory();
    chartSeq += 1;
    const chart = {
      id: chartSeq,
      type: type === 'bar' || type === 'line' ? type : 'column',
      range: { r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 },
      r: Math.min(ROWS - 1, b.r1 + sheet().charts.length * 13),
      c: Math.min(COLS - 1, b.c2 + 2),
      w: 460,
      h: 286
    };
    chart.r = Math.max(b.r1 + sheet().charts.length * 13, sheet().freeze.r || 0);
    chart.c = Math.max(b.c2 + 2, (sheet().freeze.c || 0) + 2);
    sheet().charts.push(chart);
    markDirty();
    recalc();
    const pos = cellOffset(chart.r, chart.c);
    scroller.scrollTo({ left: Math.max(0, pos.left - 100), top: Math.max(0, pos.top - 60) });
    status('Added a ' + chart.type + ' chart from ' + rangeLabel(chart.range));
  }

  // ---------- find and replace ----------

  let findCursor = null;

  function containsText(text, find, matchCase) {
    if (!find) return false;
    if (matchCase) return text.includes(find);
    return text.toLowerCase().includes(find.toLowerCase());
  }

  function replaceTextIn(text, find, replacement, matchCase) {
    if (!find) return text;
    if (matchCase) return text.split(find).join(replacement);
    const lowerText = text.toLowerCase();
    const lowerFind = find.toLowerCase();
    let out = '';
    let i = 0;
    while (i < text.length) {
      const at = lowerText.indexOf(lowerFind, i);
      if (at < 0) {
        out += text.slice(i);
        break;
      }
      out += text.slice(i, at) + replacement;
      i = at + find.length;
    }
    return out;
  }

  function openFind(focusReplace) {
    findBar.hidden = false;
    if (findText.value === '') {
      const selected = rawOf(sel.r, sel.c);
      if (selected && selected[0] !== '=') findText.value = selected;
    }
    if (focusReplace) replaceText.focus();
    else {
      findText.focus();
      findText.select();
    }
  }

  function closeFind() {
    findBar.hidden = true;
    scroller.focus();
  }

  function findNext() {
    const query = findText.value;
    if (query === '') {
      status('Type the text to find');
      findText.focus();
      return;
    }
    const matchCase = findCase.checked;
    const total = ROWS * COLS;
    const startCell = findCursor || { r: sel.r, c: sel.c };
    const start = startCell.r * COLS + startCell.c + 1;
    for (let step = 0; step < total; step++) {
      const index = (start + step) % total;
      const r = Math.floor(index / COLS);
      const c = index % COLS;
      if (containsText(rawOf(r, c), query, matchCase)) {
        findCursor = { r, c };
        setSelection(r, c, false);
        status('Found in ' + keyOf(r, c));
        return;
      }
    }
    findCursor = null;
    status('No match for ' + query);
  }

  function replaceCurrent() {
    const query = findText.value;
    if (query === '') {
      status('Type the text to find');
      findText.focus();
      return;
    }
    const matchCase = findCase.checked;
    if (containsText(rawOf(sel.r, sel.c), query, matchCase)) {
      pushHistory();
      setRaw(sel.r, sel.c, replaceTextIn(rawOf(sel.r, sel.c), query, replaceText.value, matchCase));
      findCursor = { r: sel.r, c: sel.c };
      markDirty();
      recalc();
      syncEditors();
      status('Replaced in ' + keyOf(sel.r, sel.c));
    }
    findNext();
  }

  function replaceAllMatches() {
    const query = findText.value;
    if (query === '') {
      status('Type the text to find');
      findText.focus();
      return;
    }
    const matchCase = findCase.checked;
    const replacement = replaceText.value;
    const hits = [];
    for (const [key, cell] of sheet().cells) {
      if (typeof cell.raw !== 'string' || cell.raw === '') continue;
      if (!containsText(cell.raw, query, matchCase)) continue;
      hits.push(key);
    }
    if (!hits.length) {
      status('No match for ' + query);
      return;
    }
    pushHistory();
    for (const key of hits) {
      const cell = sheet().cells.get(key);
      if (!cell) continue;
      cell.raw = replaceTextIn(cell.raw, query, replacement, matchCase);
    }
    markDirty();
    recalc();
    syncEditors();
    findCursor = null;
    status('Replaced ' + hits.length + (hits.length === 1 ? ' cell' : ' cells') + ' in ' + sheet().name);
  }

  // ---------- updates ----------

  function showUpdateBar(text, canRestart) {
    updateText.textContent = text;
    updateRestart.hidden = !canRestart;
    updateBar.hidden = false;
  }

  function hideUpdateBar() {
    updateBar.hidden = true;
  }

  function applyUpdateState(state) {
    if (!state) return;
    if (state.status === 'available') {
      showUpdateBar('Update ' + (state.version || '') + ' is downloading…', false);
    } else if (state.status === 'downloading') {
      showUpdateBar('Downloading the update… ' + (state.percent || 0) + '%', false);
    } else if (state.status === 'ready') {
      showUpdateBar('Update ' + (state.version || '') + ' is ready. Restart to use it.', true);
    } else if (state.status === 'none' || state.status === 'error' || state.status === 'dev') {
      hideUpdateBar();
    }
  }

  async function manualCheckForUpdates() {
    if (!window.api || !window.api.checkForUpdates) {
      status('Updates work only in the installed app');
      return;
    }
    status('Checking for updates…');
    const state = await window.api.checkForUpdates();
    if (!state) return;
    if (state.status === 'dev') status('Updates work only in the installed app');
    else if (state.status === 'none') status('You have the latest version');
    else if (state.status === 'error') status('Cannot check for updates');
    else applyUpdateState(state);
  }

  // ---------- start page ----------

  function showHome() {
    if (editing) commitEdit(null);
    if (dvArrow) dvArrow.hidden = true;
    hideDvMenu();
    hidePasteMenu();
    if (tabMenu) tabMenu.hidden = true;
    homeGreeting.textContent = greetingText();
    renderRecent();
    renderTemplates();
    showHomeTab('recent');
    home.hidden = false;
  }

  function greetingText() {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }

  function showHomeTab(which) {
    for (const tab of homeTabs.querySelectorAll('.home-tab')) {
      tab.classList.toggle('active', tab.dataset.tab === which);
    }
    recentHead.hidden = which !== 'recent';
    recentList.hidden = which !== 'recent';
    favoritesList.hidden = which !== 'favorites';
  }

  function hideHome() {
    home.hidden = true;
    positionFillHandle();
    positionDvArrow();
    scroller.focus();
  }

  function renderTemplates() {
    cardRow.textContent = '';

    const blank = document.createElement('button');
    blank.type = 'button';
    blank.className = 'tpl-card is-blank';
    blank.dataset.blank = 'true';
    blank.title = 'Start with an empty sheet';
    const blankThumb = document.createElement('span');
    blankThumb.className = 'tpl-thumb grid';
    const blankLabel = document.createElement('span');
    blankLabel.className = 'tpl-label';
    blankLabel.textContent = 'Blank workbook';
    blank.appendChild(blankThumb);
    blank.appendChild(blankLabel);
    cardRow.appendChild(blank);

    for (const template of window.Templates || []) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'tpl-card';
      card.dataset.id = template.id;
      card.title = template.description;

      const thumb = document.createElement('span');
      thumb.className = 'tpl-thumb';
      const band = document.createElement('span');
      band.className = 'band';
      const lines = document.createElement('span');
      lines.className = 'lines';
      thumb.appendChild(band);
      thumb.appendChild(lines);

      const label = document.createElement('span');
      label.className = 'tpl-label';
      label.textContent = template.name;

      card.appendChild(thumb);
      card.appendChild(label);
      cardRow.appendChild(card);
    }
  }

  function formatRecentDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  async function renderRecent() {
    if (!window.api || !window.api.listRecent) {
      recentList.textContent = '';
      return;
    }
    let list = [];
    try {
      list = await window.api.listRecent();
    } catch (error) {
      list = [];
    }

    recentList.textContent = '';
    if (!list || !list.length) {
      const empty = document.createElement('div');
      empty.className = 'home-empty';
      empty.textContent = 'No files yet. Files that you open or save show up here.';
      recentList.appendChild(empty);
      return;
    }

    for (const item of list) {
      const row = document.createElement('div');
      row.className = 'recent-row';

      const icon = document.createElement('span');
      icon.className = 'file-icon';
      icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="2" width="18" height="20" rx="3" fill="#185abd"/><path d="M7 8h4M7 12h10M7 16h10" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>';

      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'recent-open';
      open.dataset.path = item.path;
      open.title = 'Open ' + item.path;

      const name = document.createElement('span');
      name.className = 'recent-name';
      name.textContent = item.name || String(item.path).split(/[\\/]/).pop();

      const where = document.createElement('span');
      where.className = 'recent-folder';
      where.textContent = item.folder || item.path;

      open.appendChild(name);
      open.appendChild(where);

      const date = document.createElement('span');
      date.className = 'recent-date';
      date.textContent = formatRecentDate(item.modified);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'recent-remove';
      remove.dataset.remove = item.path;
      remove.title = 'Remove from this list';
      remove.textContent = '\u00d7';

      row.appendChild(icon);
      row.appendChild(open);
      row.appendChild(date);
      row.appendChild(remove);
      recentList.appendChild(row);
    }
  }

  function recordRecent(target) {
    if (!target || !window.api || !window.api.addRecent) return;
    const done = window.api.addRecent(target);
    if (done && done.catch) done.catch(() => {});
  }

  function applyTemplate(template) {
    if (dirty && !window.confirm('Discard the unsaved changes?')) return;
    stopFormatPainter();
    loadTruncated = false;
    resetFilters();

    const built = template.sheets.map((item) => {
      const map = new Map();
      for (const [ref, cell] of Object.entries(item.cells || {})) {
        let pos;
        try {
          pos = refToRC(ref);
        } catch (error) {
          continue;
        }
        const raw = cell && cell.raw !== undefined ? String(cell.raw) : '';
        map.set(keyOf(pos.r, pos.c), { raw, style: sanitizeStyle(cell && cell.style) });
      }
      return makeSheet(item.name || 'Sheet1', map, item.widths || [], item.heights || []);
    });

    sheets = built.length ? built : [makeSheet('Sheet1')];
    activeSheet = 0;
    filePath = null;
    dirty = true;
    syncDirty();
    undoStack = [];
    redoStack = [];
    sel = { r: 0, c: 0, r2: 0, c2: 0 };
    renderTabs();
    recalc();
    syncEditors();
    updateTitle();
    hideHome();
    status('Started from the ' + template.name + ' template');
  }

  async function openRecent(target) {
    if (!window.api || !window.api.openPath) return;
    if (dirty && !window.confirm('Discard the unsaved changes?')) return;
    const result = await window.api.openPath(target);
    if (!result || result.canceled) return;
    if (result.error) {
      status('Cannot open that file');
      renderRecent();
      return;
    }
    if (loadDocument(result)) hideHome();
  }

  // ---------- print ----------

  function printExtentFor(target) {
    if (target.print.area) {
      const area = target.print.area;
      return { minR: area.r1, minC: area.c1, maxR: area.r2, maxC: area.c2, empty: false };
    }
    return usedExtentFor(target);
  }

  function printModelFor(target, sheetIndex) {
    const ext = printExtentFor(target);
    const model = {
      appName: 'Yavqo Spreadsheet',
      title: fileName(),
      sheetName: target.name,
      dateText: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      footer: 'Made with Yavqo Spreadsheet',
      columns: [],
      rows: [],
      empty: ext.empty,
      fitWidth: target.print.fitWidth
    };
    if (ext.empty) return model;

    const spans = new Map();
    const covered = new Set();
    for (const merge of target.merges) {
      if (merge.r2 < ext.minR || merge.r1 > ext.maxR || merge.c2 < ext.minC || merge.c1 > ext.maxC) continue;
      spans.set(merge.r1 + ':' + merge.c1, {
        rowSpan: Math.min(merge.r2, ext.maxR) - merge.r1 + 1,
        colSpan: Math.min(merge.c2, ext.maxC) - merge.c1 + 1
      });
      for (let r = merge.r1; r <= merge.r2; r++) {
        for (let c = merge.c1; c <= merge.c2; c++) covered.add(r + ':' + c);
      }
    }

    for (let c = ext.minC; c <= ext.maxC; c++) model.columns.push(colName(c));
    const overlay = target.rules.length ? ruleOverlay(target, sheetIndex) : new Map();

    const rowNumbers = [];
    for (let r = ext.minR; r <= ext.maxR; r++) {
      if (target.hidden.has(r)) continue;
      rowNumbers.push(r + 1);
      const line = [];
      for (let c = ext.minC; c <= ext.maxC; c++) {
        const key = r + ':' + c;
        if (covered.has(key) && !spans.has(key)) {
          line.push(null);
          continue;
        }
        const value = valueOf(r, c, sheetIndex);
        const st = styleOf(r, c, sheetIndex);
        const style = {};
        for (const name of ['b', 'i', 'u', 'al', 'color', 'fill', 'size', 'wrap', 'bt', 'bb', 'bl', 'br', 'bw']) {
          if (st[name] !== undefined && st[name] !== null && st[name] !== '') style[name] = st[name];
        }
        const over = overlay.get(key);
        if (over) style.fill = over.fill;
        if (!style.al) style.al = typeof value === 'number' ? 'right' : 'left';
        const span = spans.get(key);
        line.push({
          text: displayOf(r, c, sheetIndex),
          style,
          rowSpan: span ? span.rowSpan : 1,
          colSpan: span ? span.colSpan : 1
        });
      }
      model.rows.push(line);
    }
    model.rowNumbers = rowNumbers;

    return model;
  }

  function buildPrintHTML() {
    if (!window.PrintLayout) return '';
    const current = sheet();
    const targets = printAllSheets
      ? sheets.map((item, index) => printModelFor(item, index))
      : [printModelFor(current, activeSheet)];
    return window.PrintLayout.build({
      appName: 'Yavqo Spreadsheet',
      title: fileName(),
      dateText: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
      footer: 'Made with Yavqo Spreadsheet',
      sheetName: printAllSheets ? sheets.map((item) => item.name).join(', ') : current.name,
      orientation: current.print.orientation,
      fitWidth: current.print.fitWidth,
      sheets: targets
    });
  }

  function updatePrintPageUI() {
    if (printOrientation) printOrientation.value = sheet().print.orientation;
    setPressed('print-fit', sheet().print.fitWidth);
    setPressed('print-all', printAllSheets);
  }

  function setPrintOrientation(value) {
    const next = value === 'portrait' ? 'portrait' : 'landscape';
    if (sheet().print.orientation === next) return;
    pushHistory();
    sheet().print.orientation = next;
    markDirty();
    updatePrintPageUI();
    status('Page orientation: ' + next);
  }

  function togglePrintFit() {
    pushHistory();
    sheet().print.fitWidth = !sheet().print.fitWidth;
    markDirty();
    updatePrintPageUI();
    status('Fit width ' + (sheet().print.fitWidth ? 'on' : 'off'));
  }

  function setPrintArea() {
    const b = bounds();
    if (b.r1 === 0 && b.c1 === 0 && b.r2 === ROWS - 1 && b.c2 === COLS - 1) {
      status('Select the cells to print first');
      return;
    }
    pushHistory();
    sheet().print.area = { r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 };
    markDirty();
    updatePrintPageUI();
    status('Print area: ' + rangeLabel(b));
  }

  function clearPrintArea() {
    if (!sheet().print.area) {
      status('There is no print area');
      return;
    }
    pushHistory();
    sheet().print.area = null;
    markDirty();
    updatePrintPageUI();
    status('Print area cleared');
  }

  function togglePrintAll() {
    printAllSheets = !printAllSheets;
    updatePrintPageUI();
    status(printAllSheets ? 'Printing all ' + sheets.length + ' sheets' : 'Printing the active sheet');
  }

  async function printDocument(mode) {
    if (!window.api || !window.api.printDocument) {
      status('Printing works only in the app');
      return;
    }
    if (editing) commitEdit(null);
    const html = buildPrintHTML();
    if (!html) {
      status('Cannot make the print page');
      return;
    }
    const base = fileName() === 'Untitled' ? 'Spreadsheet' : fileName().replace(/\.[^.]+$/, '');
    status(mode === 'printer' ? 'Opening the print dialog…' : 'Making the PDF…');
    const result = await window.api.printDocument({
      html,
      mode: mode === 'printer' ? 'printer' : 'pdf',
      suggestedName: base + '.pdf',
      orientation: sheet().print.orientation
    });
    if (!result) return;
    if (result.canceled) {
      status(mode === 'printer' ? 'Print canceled' : 'PDF export canceled');
      return;
    }
    if (result.error) {
      status('Print failed: ' + result.error);
      return;
    }
    if (result.filePath) {
      status('Saved ' + String(result.filePath).split(/[\\/]/).pop());
    } else if (result.printed) {
      status('Sent to the printer');
    }
  }

  // ---------- files ----------

  function syncDirty() {
    if (window.api && window.api.setDirty) window.api.setDirty(dirty);
  }

  function markDirty() {
    if (!dirty) {
      dirty = true;
      syncDirty();
      updateTitle();
    }
  }

  function fileName() {
    if (!filePath) return 'Untitled';
    return filePath.split('/').pop().split('\\').pop();
  }

  function updateTitle() {
    const title = 'Yavqo Spreadsheet — ' + fileName() + (dirty ? ' *' : '');
    if (docNameEl) docNameEl.textContent = fileName() + (dirty ? ' *' : '');
    document.title = title;
    if (window.api && window.api.setTitle) window.api.setTitle(title);
  }

  function status(message) {
    statusLeft.textContent = message;
    window.clearTimeout(status.timer);
    status.timer = window.setTimeout(() => {
      statusLeft.textContent = 'Ready';
    }, 2600);
  }

  function usedBounds() {
    let maxR = -1;
    let maxC = -1;
    for (const [key, cell] of sheet().cells) {
      if (cell.raw === '' && Object.keys(cell.style || {}).length === 0) continue;
      const pos = refToRC(key);
      if (pos.r > maxR) maxR = pos.r;
      if (pos.c > maxC) maxC = pos.c;
    }
    return { maxR, maxC };
  }

  function usedExtentFor(target) {
    let minR = ROWS;
    let minC = COLS;
    let maxR = -1;
    let maxC = -1;
    for (const [key, cell] of target.cells) {
      if (cell.raw === '' && Object.keys(cell.style || {}).length === 0) continue;
      const pos = refToRC(key);
      if (pos.r < minR) minR = pos.r;
      if (pos.c < minC) minC = pos.c;
      if (pos.r > maxR) maxR = pos.r;
      if (pos.c > maxC) maxC = pos.c;
    }
    if (maxR < 0) return { minR: 0, minC: 0, maxR: -1, maxC: -1, empty: true };
    return { minR, minC, maxR, maxC, empty: false };
  }

  function usedExtent() {
    return usedExtentFor(sheet());
  }

  function plainValue(r, c) {
    const value = valueOf(r, c);
    if (value instanceof CellError) return value.code;
    if (value === '') return '';
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  }

  function csvEscape(text) {
    if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function toCSV() {
    const { maxR, maxC } = usedBounds();
    if (maxR < 0) return '';
    const lines = [];
    for (let r = 0; r <= maxR; r++) {
      const line = [];
      for (let c = 0; c <= maxC; c++) line.push(csvEscape(plainValue(r, c)));
      lines.push(line.join(','));
    }
    return lines.join('\r\n');
  }

  function sheetAsJSON(s) {
    const out = {};
    for (const [key, cell] of s.cells) {
      if (cell.raw === '' && Object.keys(cell.style || {}).length === 0) continue;
      out[key] = { raw: cell.raw, style: cell.style || {} };
    }
    return out;
  }

  function sizeList(list, count) {
    if (!list.some((value) => typeof value === 'number')) return null;
    const out = [];
    for (let i = 0; i < count; i++) out.push(typeof list[i] === 'number' ? list[i] : null);
    return out;
  }

  function documentModel() {
    return {
      app: 'Yavqo Spreadsheet',
      version: 6,
      active: activeSheet,
      sheets: sheets.map((s) => {
        const item = { name: s.name, cells: sheetAsJSON(s) };
        const widths = sizeList(s.widths, COLS);
        const heights = sizeList(s.heights, ROWS);
        if (widths) item.widths = widths;
        if (heights) item.heights = heights;
        if (s.merges.length) item.merges = s.merges.map((merge) => Object.assign({}, merge));
        if (s.freeze.r || s.freeze.c) item.freeze = { r: s.freeze.r, c: s.freeze.c };
        if (s.charts.length) {
          item.charts = s.charts.map((chart) => ({
            id: chart.id,
            type: chart.type,
            range: Object.assign({}, chart.range),
            r: chart.r,
            c: chart.c,
            w: chart.w,
            h: chart.h
          }));
        }
        if (s.rules.length) {
          item.rules = s.rules.map((rule) => ({
            op: rule.op,
            value: rule.value,
            fill: rule.fill,
            range: Object.assign({}, rule.range)
          }));
        }
        if (s.validations.length) {
          item.validations = s.validations.map((entry) => ({
            range: Object.assign({}, entry.range),
            values: entry.values.slice()
          }));
        }
        if (s.print.orientation !== 'landscape' || s.print.fitWidth !== true || s.print.area) {
          item.print = {
            orientation: s.print.orientation,
            fitWidth: s.print.fitWidth,
            area: s.print.area ? Object.assign({}, s.print.area) : null
          };
        }
        if (s.color) item.color = s.color;
        return item;
      })
    };
  }

  function toJSON() {
    return JSON.stringify(documentModel(), null, 2);
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let i = 0;
    const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

    while (i < src.length) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          quoted = false;
          i++;
          continue;
        }
        field += ch;
        i++;
        continue;
      }
      if (ch === '"') {
        quoted = true;
        i++;
        continue;
      }
      if (ch === ',') {
        row.push(field);
        field = '';
        i++;
        continue;
      }
      if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
        continue;
      }
      field += ch;
      i++;
    }
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    return rows;
  }

  function sanitizeStyle(style) {
    const allowed = ['b', 'i', 'u', 'wrap', 'bt', 'bb', 'bl', 'br', 'bw', 'al', 'color', 'fill', 'size', 'fmt'];
    const flags = ['b', 'i', 'u', 'wrap', 'bt', 'bb', 'bl', 'br'];
    const out = {};
    if (!style || typeof style !== 'object') return out;
    for (const key of allowed) {
      const value = style[key];
      if (value === undefined || value === null) continue;
      if (flags.includes(key)) out[key] = !!value;
      else if (key === 'bw' && value === 'thick') out.bw = 'thick';
      else if (key === 'al' && ['left', 'center', 'right'].includes(value)) out[key] = value;
      else if ((key === 'color' || key === 'fill') && /^#[0-9a-f]{6}$/i.test(value)) out[key] = value;
      else if (key === 'size' && Number(value) >= 6 && Number(value) <= 72) out[key] = Number(value);
      else if (key === 'fmt' && ['general', 'number', 'currency', 'percent', 'int'].includes(value)) out[key] = value;
    }
    return out;
  }

  function sanitizeArea(value) {
    if (!value || typeof value !== 'object') return null;
    const numbers = ['r1', 'c1', 'r2', 'c2'].map((key) => Number(value[key]));
    if (!numbers.every(Number.isInteger)) return null;
    const r1 = Math.min(Math.max(0, Math.min(numbers[0], numbers[2])), ROWS - 1);
    const c1 = Math.min(Math.max(0, Math.min(numbers[1], numbers[3])), COLS - 1);
    const r2 = Math.min(Math.max(0, Math.max(numbers[0], numbers[2])), ROWS - 1);
    const c2 = Math.min(Math.max(0, Math.max(numbers[1], numbers[3])), COLS - 1);
    return { r1, c1, r2, c2 };
  }

  function sanitizeMerge(value) {
    const area = sanitizeArea(value);
    if (!area) return null;
    if (area.r1 === area.r2 && area.c1 === area.c2) return null;
    return area;
  }

  function sanitizeRule(value) {
    if (!value || typeof value !== 'object') return null;
    const range = sanitizeArea(value.range);
    if (!range) return null;
    const op = ['greater', 'less', 'equal', 'contains', 'scale'].includes(value.op) ? value.op : 'greater';
    return {
      op,
      value: op === 'scale' ? '' : String(value.value === undefined ? '' : value.value).slice(0, 80),
      fill: /^#[0-9a-f]{6}$/i.test(value.fill || '') ? value.fill : '#ffc7ce',
      range
    };
  }

  function sanitizeValidation(value) {
    if (!value || typeof value !== 'object') return null;
    const range = sanitizeArea(value.range);
    if (!range || !Array.isArray(value.values)) return null;
    const seen = new Set();
    const values = [];
    for (const part of value.values) {
      const text = String(part === null || part === undefined ? '' : part).trim().slice(0, 40);
      if (!text || seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      values.push(text);
      if (values.length >= 50) break;
    }
    if (!values.length) return null;
    return { range, values };
  }

  function sanitizePrint(value) {
    if (!value || typeof value !== 'object') return defaultPrint();
    return {
      orientation: value.orientation === 'portrait' ? 'portrait' : 'landscape',
      fitWidth: value.fitWidth !== false,
      area: sanitizeArea(value.area)
    };
  }

  function sanitizeFreeze(value) {
    if (!value || typeof value !== 'object') return { r: 0, c: 0 };
    const r = Number(value.r);
    const c = Number(value.c);
    return {
      r: Number.isInteger(r) ? Math.max(0, Math.min(ROWS, r)) : 0,
      c: Number.isInteger(c) ? Math.max(0, Math.min(COLS, c)) : 0
    };
  }

  function sanitizeChart(value) {
    if (!value || typeof value !== 'object' || !value.range) return null;
    const type = ['column', 'bar', 'line'].includes(value.type) ? value.type : 'column';
    const range = sanitizeMerge({ r1: value.range.r1, c1: value.range.c1, r2: value.range.r2, c2: value.range.c2 });
    if (!range) return null;
    const r = Number(value.r);
    const c = Number(value.c);
    return {
      id: Number.isFinite(Number(value.id)) ? Number(value.id) : ++chartSeq,
      type,
      range,
      r: Number.isInteger(r) ? Math.max(0, Math.min(ROWS - 1, r)) : 0,
      c: Number.isInteger(c) ? Math.max(0, Math.min(COLS - 1, c)) : 0,
      w: Math.max(260, Math.min(900, Number(value.w) || 460)),
      h: Math.max(180, Math.min(700, Number(value.h) || 286))
    };
  }

  function loadCSV(text) {
    const rows = parseCSV(text);
    const map = new Map();
    for (let r = 0; r < rows.length && r < ROWS; r++) {
      for (let c = 0; c < rows[r].length && c < COLS; c++) {
        const raw = rows[r][c];
        if (raw !== '') map.set(keyOf(r, c), { raw, style: {} });
      }
    }
    sheets = [makeSheet('Sheet1', map)];
    activeSheet = 0;
    loadTruncated = false;
  }

  function cellsFromJSON(source) {
    const map = new Map();
    if (!source || typeof source !== 'object') return map;
    for (const [key, cell] of Object.entries(source)) {
      let pos;
      try {
        pos = refToRC(key);
      } catch (error) {
        continue;
      }
      if (!cell || typeof cell !== 'object') continue;
      const raw = typeof cell.raw === 'string' ? cell.raw : '';
      const style = sanitizeStyle(cell.style);
      if (raw === '' && Object.keys(style).length === 0) continue;
      map.set(keyOf(pos.r, pos.c), { raw, style });
    }
    return map;
  }

  function loadJSON(text) {
    const data = JSON.parse(text);
    loadTruncated = !!data && data.truncated === true;
    let loaded = [];
    if (data && Array.isArray(data.sheets)) {
      loaded = data.sheets.map((s, index) => {
        const rawName = s && typeof s.name === 'string' ? s.name.trim().slice(0, 31) : '';
        const widths = Array.isArray(s && s.widths)
          ? s.widths.map((w) => (typeof w === 'number' ? Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.round(w))) : undefined))
          : [];
        const heights = Array.isArray(s && s.heights)
          ? s.heights.map((h) => (typeof h === 'number' ? Math.max(MIN_ROW_HEIGHT, Math.min(MAX_ROW_HEIGHT, Math.round(h))) : undefined))
          : [];
        const merges = Array.isArray(s && s.merges)
          ? s.merges.map(sanitizeMerge).filter(Boolean).slice(0, 500)
          : [];
        const charts = Array.isArray(s && s.charts)
          ? s.charts.map(sanitizeChart).filter(Boolean).slice(0, 40)
          : [];
        const rules = Array.isArray(s && s.rules)
          ? s.rules.map(sanitizeRule).filter(Boolean).slice(0, 50)
          : [];
        const validations = Array.isArray(s && s.validations)
          ? s.validations.map(sanitizeValidation).filter(Boolean).slice(0, 50)
          : [];
        return makeSheet(
          rawName || 'Sheet' + (index + 1),
          cellsFromJSON(s && s.cells),
          widths,
          heights,
          merges,
          sanitizeFreeze(s && s.freeze),
          charts,
          rules,
          validations,
          sanitizePrint(s && s.print),
          s && s.color
        );
      });
    } else if (data && data.cells) {
      loaded = [makeSheet('Sheet1', cellsFromJSON(data.cells))];
    }
    if (!loaded.length) loaded = [makeSheet('Sheet1')];
    sheets = loaded;
    const active = Number(data && data.active);
    activeSheet = Math.max(0, Math.min(Number.isInteger(active) ? active : 0, sheets.length - 1));
    chartSeq = Math.max(0, ...sheets.flatMap((item) => item.charts.map((chart) => chart.id || 0)));
    printAllSheets = false;
    resetFilters();
  }

  function notifySave(ok) {
    if (window.api && window.api.saveResult) window.api.saveResult(ok);
  }

  async function saveFile(forceDialog) {
    if (!window.api || !window.api.saveFile) {
      status('Saving is only available in the app');
      notifySave(false);
      return;
    }
    const suggested = fileName() === 'Untitled' ? 'Untitled.xlsx' : fileName();
    const result = await window.api.saveFile({
      filePath: forceDialog ? null : filePath,
      suggestedName: suggested,
      csv: toCSV(),
      json: toJSON(),
      model: documentModel()
    });
    if (!result || result.canceled) {
      notifySave(false);
      return;
    }
    if (result.error) {
      status('Save failed: ' + result.error);
      notifySave(false);
      return;
    }
    filePath = result.filePath;
    dirty = false;
    syncDirty();
    updateTitle();
    const extra = sheets.some((s) => s.charts.length || s.rules.length || s.validations.length);
    const note = /\.xlsx$/i.test(filePath) && extra
      ? ' (charts, color rules and lists are not in the Excel file)'
      : '';
    const printNote = /\.xlsx$/i.test(filePath) && sheets.some((s) => s.print.orientation === 'portrait' || !s.print.fitWidth || s.print.area)
      ? ' (print setup is not in the Excel file)'
      : '';
    status('Saved ' + fileName() + note + printNote);
    recordRecent(filePath);
    notifySave(true);
  }

  function loadDocument(result) {
    try {
      if (/\.(json|xlsx)$/i.test(result.filePath)) loadJSON(result.content);
      else loadCSV(result.content);
    } catch (error) {
      status('Cannot read this file');
      return false;
    }
    filePath = result.filePath;
    dirty = false;
    syncDirty();
    stopFormatPainter();
    undoStack = [];
    redoStack = [];
    sel = { r: 0, c: 0, r2: 0, c2: 0 };
    renderTabs();
    recalc();
    syncEditors();
    updateTitle();
    scroller.focus();
    if (loadTruncated) {
      window.alert('This file has cells outside the 52 by 300 grid. Only the first part was loaded.');
    }
    status('Opened ' + fileName());
    recordRecent(filePath);
    return true;
  }

  async function openFile() {
    if (!window.api || !window.api.openFile) return;
    if (dirty && !window.confirm('Discard the unsaved changes?')) return;
    const result = await window.api.openFile();
    if (!result || result.canceled) return;
    if (result.error) {
      status('Open failed: ' + result.error);
      return;
    }
    if (loadDocument(result)) hideHome();
  }

  function newDocument() {
    if (dirty && !window.confirm('Discard the unsaved changes?')) return;
    stopFormatPainter();
    resetFilters();
    loadTruncated = false;
    sheets = [makeSheet('Sheet1')];
    activeSheet = 0;
    filePath = null;
    printAllSheets = false;
    dirty = false;
    syncDirty();
    undoStack = [];
    redoStack = [];
    sel = { r: 0, c: 0, r2: 0, c2: 0 };
    renderTabs();
    recalc();
    syncEditors();
    updateTitle();
    scroller.focus();
    status('New spreadsheet');
    hideHome();
  }

  // ---------- events ----------

  function onGridKeyDown(event) {
    if (!home.hidden) {
      if (event.key === 'Escape') {
        event.preventDefault();
        hideHome();
      }
      return;
    }
    if (event.target === editor || event.target === formulaInput || event.target === nameBox) return;

    const mod = event.metaKey || event.ctrlKey;
    const key = event.key;

    if (mod) {
      const lower = key.toLowerCase();
      if (lower === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (lower === 'y') { event.preventDefault(); redo(); return; }
      if (lower === 'b') { event.preventDefault(); toggleStyle('b'); return; }
      if (lower === 'i') { event.preventDefault(); toggleStyle('i'); return; }
      if (lower === 'u') { event.preventDefault(); toggleStyle('u'); return; }
      if (lower === 'f') { event.preventDefault(); openFind(false); return; }
      if (lower === 'h') { event.preventDefault(); openFind(true); return; }
      if (lower === 'p') { event.preventDefault(); printDocument('printer'); return; }
      if (lower === 'a') {
        event.preventDefault();
        sel = { r: 0, c: 0, r2: ROWS - 1, c2: COLS - 1 };
        paintSelection();
        updateStatus();
        syncEditors();
        return;
      }
      if (lower === 'c') { event.preventDefault(); copySelection(); return; }
      if (lower === 'x') { event.preventDefault(); cutSelection(); return; }
      if (lower === 'v') {
        event.preventDefault();
        pasteSelection(event.shiftKey ? 'values' : 'all');
        return;
      }
      return;
    }

    if (key === 'Escape' && painter) {
      painter = null;
      document.body.classList.remove('painting');
      status('Format painter off');
      return;
    }

    const extend = event.shiftKey;

    switch (key) {
      case 'ArrowUp': event.preventDefault(); move(-1, 0, extend); return;
      case 'ArrowDown': event.preventDefault(); move(1, 0, extend); return;
      case 'ArrowLeft': event.preventDefault(); move(0, -1, extend); return;
      case 'ArrowRight': event.preventDefault(); move(0, 1, extend); return;
      case 'Tab': event.preventDefault(); move(0, extend ? -1 : 1, false); return;
      case 'Enter': event.preventDefault(); move(extend ? -1 : 1, 0, false); return;
      case 'F2': event.preventDefault(); beginEdit(); return;
      case 'Escape': event.preventDefault(); setSelection(sel.r, sel.c, false); return;
      case 'Delete':
      case 'Backspace':
        event.preventDefault();
        clearContent();
        return;
      case 'Home': event.preventDefault(); setSelection(sel.r, 0, extend); return;
      case 'End': event.preventDefault(); setSelection(sel.r, Math.max(0, usedBounds().maxC), extend); return;
      default: break;
    }

    if (key.length === 1 && key !== ' ') {
      event.preventDefault();
      beginEdit(key);
    }
  }

  function onEditorKeyDown(event) {
    const key = event.key;
    if (key === 'Enter') {
      event.preventDefault();
      commitEdit(event.shiftKey ? [-1, 0] : [1, 0]);
      return;
    }
    if (key === 'Tab') {
      event.preventDefault();
      commitEdit([0, event.shiftKey ? -1 : 1]);
      return;
    }
    if (key === 'Escape') {
      event.preventDefault();
      cancelEdit();
    }
  }

  function cellFromEvent(event) {
    const td = event.target.closest('td.cell');
    if (!td) return null;
    return { r: Number(td.dataset.r), c: Number(td.dataset.c) };
  }

  function bindEvents() {
    scroller.addEventListener('keydown', onGridKeyDown);
    editor.addEventListener('keydown', onEditorKeyDown);
    editor.addEventListener('blur', () => {
      if (editing) commitEdit(null);
    });

    grid.tBodies[0].addEventListener('mousedown', (event) => {
      const rowGrip = event.target.closest('.row-grip');
      if (rowGrip) {
        event.preventDefault();
        const r = Number(rowGrip.dataset.r);
        if (!Number.isInteger(r) || r < 0 || r >= ROWS) return;
        if (editing) commitEdit(null);
        const height = baseRowHeight(r);
        resizing = { axis: 'row', index: r, startPos: event.clientY, startSize: height, size: height, started: false };
        document.body.classList.add('size-resizing', 'resizing-row');
        return;
      }
      const pos = cellFromEvent(event);
      if (!pos) return;
      if (editing) commitEdit(null);
      setSelection(pos.r, pos.c, event.shiftKey);
      if (painter) {
        applyFormatPainter(pos.r, pos.c);
        return;
      }
      dragging = true;
      scroller.focus();
      event.preventDefault();
    });

    grid.tBodies[0].addEventListener('mousemove', (event) => {
      if (!dragging) return;
      const pos = cellFromEvent(event);
      if (!pos) return;
      if (pos.r === sel.r2 && pos.c === sel.c2) return;
      sel.r2 = pos.r;
      sel.c2 = pos.c;
      paintSelection();
      updateStatus();
    });

    grid.tHead.addEventListener('dblclick', (event) => {
      const grip = event.target.closest('.col-grip');
      if (!grip) return;
      event.preventDefault();
      event.stopPropagation();
      autofitColumn(Number(grip.dataset.c));
    });

    window.addEventListener('mouseup', () => { dragging = false; });

    fillHandle.addEventListener('mousedown', (event) => {
      if (editing) return;
      event.preventDefault();
      event.stopPropagation();
      filling = { start: bounds(), target: null };
      document.body.classList.add('filling');
    });

    window.addEventListener('mousemove', onFillMove);
    window.addEventListener('mouseup', endFill);
    scroller.addEventListener('scroll', () => {
      positionFillHandle();
      positionDvArrow();
      hideDvMenu();
      hidePasteMenu();
      if (tabMenu) tabMenu.hidden = true;
      if (scrollFrame) return;
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = null;
        if (ensureRendered()) paintSelection();
      });
    });

    let viewportFrame = null;
    const syncViewport = () => {
      positionFillHandle();
      positionDvArrow();
      if (ensureRendered()) paintSelection();
    };
    const scheduleViewportSync = () => {
      if (viewportFrame) return;
      viewportFrame = window.requestAnimationFrame(() => {
        viewportFrame = null;
        syncViewport();
      });
    };
    if (window.ResizeObserver) new ResizeObserver(scheduleViewportSync).observe(scroller);
    window.addEventListener('resize', scheduleViewportSync);

    grid.tBodies[0].addEventListener('dblclick', (event) => {
      const pos = cellFromEvent(event);
      if (!pos) return;
      setSelection(pos.r, pos.c, false);
      beginEdit();
    });

    grid.tHead.addEventListener('mousedown', (event) => {
      const grip = event.target.closest('.col-grip');
      if (!grip) return;
      event.preventDefault();
      event.stopPropagation();
      const c = Number(grip.dataset.c);
      if (!Number.isInteger(c) || c < 0 || c >= COLS) return;
      if (editing) commitEdit(null);
      const width = baseColWidth(c);
      resizing = { axis: 'col', index: c, startPos: event.clientX, startSize: width, size: width, started: false };
      document.body.classList.add('size-resizing', 'resizing-col');
    });

    window.addEventListener('mousemove', (event) => {
      if (!resizing) return;
      const pos = resizing.axis === 'col' ? event.clientX : event.clientY;
      const low = resizing.axis === 'col' ? MIN_COL_WIDTH : MIN_ROW_HEIGHT;
      const high = resizing.axis === 'col' ? MAX_COL_WIDTH : MAX_ROW_HEIGHT;
      const next = Math.max(low, Math.min(high, Math.round(resizing.startSize + (pos - resizing.startPos) / zoom)));
      if (next === resizing.size) return;
      if (!resizing.started) {
        if (next === resizing.startSize) return;
        resizing.started = true;
        pushHistory();
      }
      resizing.size = next;
      if (resizing.axis === 'col') {
        sheet().widths[resizing.index] = next;
        colEls[resizing.index].style.width = (next * zoom) + 'px';
      } else {
        sheet().heights[resizing.index] = next;
        rowEls[resizing.index].style.height = (next * zoom) + 'px';
      }
      markDirty();
    });

    window.addEventListener('mouseup', () => {
      if (!resizing) return;
      const changed = resizing.size !== resizing.startSize;
      const kind = resizing.axis === 'col' ? 'Column ' + colName(resizing.index) + ' is ' : 'Row ' + (resizing.index + 1) + ' is ';
      const size = resizing.size;
      resizing = null;
      document.body.classList.remove('size-resizing', 'resizing-col', 'resizing-row');
      if (changed) {
        applyFreeze(true);
        positionFillHandle();
        scroller.focus();
        status(kind + size + ' px');
      }
    });

    formulaInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (!commitFormulaBar()) formulaInput.focus();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        formulaInput.value = rawOf(sel.r, sel.c);
        scroller.focus();
      }
    });
    formulaInput.addEventListener('blur', () => {
      commitFormulaBar(false);
    });

    nameBox.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      try {
        const pos = refToRC(nameBox.value);
        setSelection(pos.r, pos.c, false);
        scroller.focus();
      } catch (error) {
        nameBox.value = keyOf(sel.r, sel.c);
      }
    });
    nameBox.addEventListener('blur', () => { nameBox.value = keyOf(sel.r, sel.c); });

    toolbar.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      if (action === 'home') showHome();
      else if (action === 'new') newDocument();
      else if (action === 'open') openFile();
      else if (action === 'save') saveFile(false);
      else if (action === 'find') openFind(false);
      else if (action === 'undo') undo();
      else if (action === 'redo') redo();
      else if (action === 'paste') pasteSelection('all');
      else if (action === 'format-painter') startFormatPainter();
      else if (action === 'cut') cutSelection();
      else if (action === 'copy') copySelection();
      else if (action === 'cf') openCfBar();
      else if (action === 'validation') openValidationBar();
      else if (action === 'functions') openFunctionHelp();
      else if (action === 'set-print-area') setPrintArea();
      else if (action === 'clear-print-area') clearPrintArea();
      else if (action === 'print-fit') togglePrintFit();
      else if (action === 'print-all') togglePrintAll();
      else if (action === 'print-pdf') printDocument('pdf');
      else if (action === 'bold') toggleStyle('b');
      else if (action === 'italic') toggleStyle('i');
      else if (action === 'underline') toggleStyle('u');
      else if (action === 'align-left') applyStyle({ al: 'left' });
      else if (action === 'align-center') applyStyle({ al: 'center' });
      else if (action === 'align-right') applyStyle({ al: 'right' });
      else if (action === 'check-updates') manualCheckForUpdates();
      else if (action === 'clear-format') clearFormat();
      else if (action === 'merge') mergeSelection();
      else if (action === 'unmerge') unmergeSelection();
      else if (action === 'wrap') toggleStyle('wrap');
      else if (action === 'sort-asc') sortRange(1);
      else if (action === 'sort-desc') sortRange(-1);
      else if (action === 'filter') openFilter();
      else if (action === 'chart-column') insertChart('column');
      else if (action === 'chart-bar') insertChart('bar');
      else if (action === 'chart-line') insertChart('line');
      else if (action === 'freeze-row') toggleFreezeRow();
      else if (action === 'freeze-col') toggleFreezeCol();
      else if (action === 'freeze-cell') freezeAtSelection();
      else if (action === 'unfreeze') setFreeze(0, 0);
      else if (action === 'insert-row') applyStructureChange('row', 'insert', sel.r);
      else if (action === 'delete-row') applyStructureChange('row', 'delete', sel.r);
      else if (action === 'insert-col') applyStructureChange('col', 'insert', sel.c);
      else if (action === 'delete-col') applyStructureChange('col', 'delete', sel.c);
      scroller.focus();
    });

    const ribbonPages = Array.from(toolbar.querySelectorAll('.ribbon-page'));

    function closeFileMenu() {
      fileMenu.hidden = true;
    }

    ribbonTabs.addEventListener('click', (event) => {
      const tab = event.target.closest('.rtab');
      if (!tab) return;
      const name = tab.dataset.tab;
      if (name === 'file') {
        fileMenu.hidden = !fileMenu.hidden;
        return;
      }
      closeFileMenu();
      const pages = {
        home: 'home', insert: 'insert', data: 'data', view: 'view', help: 'help',
        'page-layout': 'page-layout', formulas: 'formulas'
      };
      const page = pages[name] || 'other';
      ribbonPages.forEach((item) => { item.hidden = item.dataset.page !== page; });
      ribbonTabs.querySelectorAll('.rtab').forEach((item) => {
        const on = item === tab;
        item.classList.toggle('active', on);
        item.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    });

    document.addEventListener('mousedown', (event) => {
      const target = event.target;
      if (!fileMenu.hidden && !fileMenu.contains(target) && !target.closest('.rtab[data-tab="file"]')) {
        closeFileMenu();
      }
      if (pasteMenu && !pasteMenu.hidden && !pasteMenu.contains(target) && !target.closest('#paste-menu-btn')) {
        hidePasteMenu();
      }
      if (tabMenu && !tabMenu.hidden && !tabMenu.contains(target) && !target.closest('.tab')) {
        tabMenu.hidden = true;
      }
      if (dvMenu && !dvMenu.hidden && !dvMenu.contains(target) && !target.closest('#dv-arrow')) {
        hideDvMenu();
      }
    });

    fileMenu.addEventListener('click', (event) => {
      const item = event.target.closest('[data-menu]');
      if (!item) return;
      closeFileMenu();
      const choice = item.dataset.menu;
      if (choice === 'new') newDocument();
      else if (choice === 'open') openFile();
      else if (choice === 'save') saveFile(false);
      else if (choice === 'save-as') saveFile(true);
      else if (choice === 'find') openFind(false);
      else if (choice === 'print') printDocument('printer');
      else if (choice === 'print-pdf') printDocument('pdf');
      else if (choice === 'home') showHome();
      else if (choice === 'check-updates') manualCheckForUpdates();
    });

    const appHome = document.getElementById('app-home');
    if (appHome) appHome.addEventListener('click', showHome);

    const docSave = document.getElementById('doc-save');
    if (docSave) docSave.addEventListener('click', () => saveFile(false));

    const fbCancel = document.getElementById('fb-cancel');
    const fbEnter = document.getElementById('fb-enter');

    if (fbCancel) {
      fbCancel.addEventListener('click', () => {
        formulaInput.value = rawOf(sel.r, sel.c);
        scroller.focus();
        status('Canceled');
      });
    }

    if (fbEnter) {
      fbEnter.addEventListener('click', () => {
        if (!commitFormulaBar()) formulaInput.focus();
      });
    }

    fontSizeSelect.addEventListener('change', () => {
      applyStyle({ size: Number(fontSizeSelect.value) });
      scroller.focus();
    });

    numFormatSelect.addEventListener('change', () => {
      const value = numFormatSelect.value;
      applyStyle({ fmt: value === 'general' ? null : value });
      scroller.focus();
    });

    textColorInput.addEventListener('change', () => {
      applyStyle({ color: textColorInput.value });
      scroller.focus();
    });

    fillColorInput.addEventListener('change', () => {
      applyStyle({ fill: fillColorInput.value });
      scroller.focus();
    });

    if (borderSelect) {
      borderSelect.addEventListener('change', () => {
        const kind = borderSelect.value;
        borderSelect.value = '';
        if (kind) applyBorders(kind);
        scroller.focus();
      });
    }

    if (zoomSelect) {
      zoomSelect.addEventListener('change', () => {
        setZoom(Number(zoomSelect.value) / 100);
        scroller.focus();
      });
    }
    if (zoomIn) zoomIn.addEventListener('click', () => { stepZoom(1); scroller.focus(); });
    if (zoomOut) zoomOut.addEventListener('click', () => { stepZoom(-1); scroller.focus(); });
    scroller.addEventListener('wheel', (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      stepZoom(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    if (pasteMenuBtn && pasteMenu) {
      pasteMenuBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!pasteMenu.hidden) {
          hidePasteMenu();
          return;
        }
        const rect = pasteMenuBtn.getBoundingClientRect();
        pasteMenu.hidden = false;
        const width = pasteMenu.offsetWidth || 180;
        const height = pasteMenu.offsetHeight || 160;
        pasteMenu.style.left = Math.max(4, Math.min(window.innerWidth - width - 8, rect.left)) + 'px';
        pasteMenu.style.top = Math.max(4, Math.min(window.innerHeight - height - 8, rect.bottom + 2)) + 'px';
      });
      pasteMenu.addEventListener('click', (event) => {
        const item = event.target.closest('[data-paste]');
        if (!item) return;
        hidePasteMenu();
        const choice = item.dataset.paste;
        if (choice === 'painter') startFormatPainter();
        else pasteSelection(choice);
        scroller.focus();
      });
    }

    if (cfBar) {
      cfOp.addEventListener('change', syncCfBar);
      document.getElementById('cf-apply').addEventListener('click', applyCfRule);
      document.getElementById('cf-clear').addEventListener('click', clearCfRules);
      document.getElementById('cf-close').addEventListener('click', () => {
        cfBar.hidden = true;
        scroller.focus();
      });
      cfBar.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          applyCfRule();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          cfBar.hidden = true;
          scroller.focus();
        }
      });
      syncCfBar();
    }

    if (dvBar) {
      document.getElementById('dv-apply').addEventListener('click', applyValidationBar);
      document.getElementById('dv-clear').addEventListener('click', clearValidationBar);
      document.getElementById('dv-close').addEventListener('click', () => {
        dvBar.hidden = true;
        scroller.focus();
      });
      dvBar.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          applyValidationBar();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          dvBar.hidden = true;
          scroller.focus();
        }
      });
    }

    if (dvArrow) {
      dvArrow.addEventListener('click', (event) => {
        event.stopPropagation();
        if (dvMenu && dvMenu.hidden) openDvMenu();
        else hideDvMenu();
      });
    }

    if (dvMenu) {
      dvMenu.addEventListener('click', (event) => {
        const item = event.target.closest('[data-dv]');
        if (!item) return;
        pickDvValue(item.dataset.dv);
      });
    }

    if (printOrientation) {
      printOrientation.addEventListener('change', () => setPrintOrientation(printOrientation.value));
    }

    const fnHelpClose = document.getElementById('fn-help-close');
    if (fnHelpClose) fnHelpClose.addEventListener('click', closeFunctionHelp);
    if (fnSearch) fnSearch.addEventListener('input', () => renderFunctionHelp(fnSearch.value));
    if (fnList) {
      fnList.addEventListener('click', (event) => {
        const row = event.target.closest('[data-fn]');
        if (row) insertFunction(row.dataset.fn);
      });
    }
    if (fnHelp) {
      fnHelp.addEventListener('mousedown', (event) => {
        if (event.target === fnHelp) closeFunctionHelp();
      });
    }
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && fnHelp && !fnHelp.hidden) {
        event.preventDefault();
        closeFunctionHelp();
      }
    });

    if (chartLayer) {
      chartLayer.addEventListener('click', (event) => {
        const close = event.target.closest('[data-chart-close]');
        if (!close) return;
        const id = Number(close.dataset.chartClose);
        const index = sheet().charts.findIndex((chart) => chart.id === id);
        if (index < 0) return;
        pushHistory();
        const removed = sheet().charts.splice(index, 1)[0];
        markDirty();
        recalc();
        status('Deleted the ' + removed.type + ' chart');
      });
    }

    if (filterBar) {
      const syncFilterOp = () => {
        const needsValue = filterOp.value !== 'empty' && filterOp.value !== 'notempty';
        filterValue.disabled = !needsValue;
        if (!needsValue) filterValue.value = '';
      };
      filterOp.addEventListener('change', syncFilterOp);
      syncFilterOp();

      filterBar.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          applyFilter();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          filterBar.hidden = true;
          scroller.focus();
        }
      });

      document.getElementById('filter-apply').addEventListener('click', () => applyFilter());
      document.getElementById('filter-clear').addEventListener('click', () => clearFilter());
      document.getElementById('filter-close').addEventListener('click', () => {
        filterBar.hidden = true;
        scroller.focus();
      });
    }

    if (window.api && window.api.onMenu) {
      window.api.onMenu((action) => {
        if (action === 'new') newDocument();
        else if (action === 'open') openFile();
        else if (action === 'save') saveFile(false);
        else if (action === 'saveAs') saveFile(true);
        else if (action === 'print') printDocument('printer');
        else if (action === 'print-pdf') printDocument('pdf');
        else if (action === 'check-updates') manualCheckForUpdates();
      });
    }

    if (window.api && window.api.onUpdateState) {
      window.api.onUpdateState((state) => applyUpdateState(state));
    }

    updateRestart.addEventListener('click', () => {
      if (dirty && !window.confirm('Restart now and lose the unsaved changes?')) return;
      if (window.api && window.api.installUpdate) window.api.installUpdate();
    });

    updateDismiss.addEventListener('click', hideUpdateBar);

    if (window.api && window.api.updateState) {
      window.api.updateState().then((state) => applyUpdateState(state)).catch(() => {});
    }

    homeClose.addEventListener('click', hideHome);

    sideHome.addEventListener('click', () => {
      renderRecent();
      showHomeTab('recent');
    });

    sideNew.addEventListener('click', () => {
      hideHome();
      newDocument();
    });

    sideOpen.addEventListener('click', () => {
      hideHome();
      openFile();
    });

    newToggle.addEventListener('click', () => {
      const open = newToggle.getAttribute('aria-expanded') === 'true';
      newToggle.setAttribute('aria-expanded', open ? 'false' : 'true');
      cardRow.hidden = open;
    });

    moreTemplates.addEventListener('click', () => {
      newToggle.setAttribute('aria-expanded', 'true');
      cardRow.hidden = false;
      cardRow.scrollLeft = cardRow.scrollWidth;
    });

    homeTabs.addEventListener('click', (event) => {
      const tab = event.target.closest('.home-tab');
      if (tab) showHomeTab(tab.dataset.tab);
    });

    cardRow.addEventListener('click', (event) => {
      const card = event.target.closest('.tpl-card');
      if (!card) return;
      if (card.dataset.blank === 'true') {
        hideHome();
        newDocument();
        return;
      }
      const template = (window.Templates || []).find((item) => item.id === card.dataset.id);
      if (template) applyTemplate(template);
    });

    recentList.addEventListener('click', (event) => {
      const remove = event.target.closest('.recent-remove');
      if (remove) {
        if (window.api && window.api.removeRecent) {
          window.api.removeRecent(remove.dataset.remove).then(() => renderRecent());
        }
        return;
      }
      const open = event.target.closest('.recent-open');
      if (!open) return;
      openRecent(open.dataset.path);
    });

    tabsEl.addEventListener('click', (event) => {
      if (tabMenu) tabMenu.hidden = true;
      const close = event.target.closest('.tab-close');
      if (close) {
        deleteSheet(Number(close.dataset.close));
        return;
      }
      const tab = event.target.closest('.tab');
      if (!tab) return;
      switchSheet(Number(tab.dataset.index));
    });

    tabsEl.addEventListener('contextmenu', (event) => {
      const tab = event.target.closest('.tab');
      if (!tab || !tabMenu) return;
      event.preventDefault();
      openTabMenu(Number(tab.dataset.index), event.clientX, event.clientY);
    });

    if (tabMenu) {
      tabMenu.addEventListener('click', (event) => {
        const swatch = event.target.closest('[data-tabcolor]');
        if (swatch) {
          setTabColor(tabMenuSheet, swatch.dataset.tabcolor);
          tabMenu.hidden = true;
          return;
        }
        const action = event.target.closest('[data-tabmenu]');
        if (!action) return;
        const index = tabMenuSheet;
        tabMenu.hidden = true;
        if (action.dataset.tabmenu === 'rename') beginRename(index);
        else if (action.dataset.tabmenu === 'duplicate') duplicateSheet(index);
        else if (action.dataset.tabmenu === 'delete') deleteSheet(index);
      });
    }

    let dragTabIndex = -1;

    tabsEl.addEventListener('dragstart', (event) => {
      if (event.target.closest('.tab-rename')) return;
      const tab = event.target.closest('.tab');
      if (!tab) return;
      dragTabIndex = Number(tab.dataset.index);
      tab.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        try { event.dataTransfer.setData('text/plain', String(dragTabIndex)); } catch (error) { /* Some systems block this. */ }
      }
    });

    tabsEl.addEventListener('dragover', (event) => {
      if (dragTabIndex < 0) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const over = event.target.closest('.tab');
      tabsEl.querySelectorAll('.tab.drop-target').forEach((tab) => tab.classList.remove('drop-target'));
      if (over) over.classList.add('drop-target');
    });

    tabsEl.addEventListener('drop', (event) => {
      if (dragTabIndex < 0) return;
      event.preventDefault();
      const over = event.target.closest('.tab');
      let insert = sheets.length;
      if (over) {
        const index = Number(over.dataset.index);
        const rect = over.getBoundingClientRect();
        insert = event.clientX > rect.left + rect.width / 2 ? index + 1 : index;
      }
      const from = dragTabIndex;
      dragTabIndex = -1;
      tabsEl.querySelectorAll('.tab').forEach((tab) => tab.classList.remove('dragging', 'drop-target'));
      moveSheet(from, insert);
    });

    tabsEl.addEventListener('dragend', () => {
      dragTabIndex = -1;
      tabsEl.querySelectorAll('.tab').forEach((tab) => tab.classList.remove('dragging', 'drop-target'));
    });

    tabsEl.addEventListener('dblclick', (event) => {
      const tab = event.target.closest('.tab');
      if (!tab) return;
      beginRename(Number(tab.dataset.index));
    });

    addTabBtn.addEventListener('click', () => addSheet());

    findBar.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeFind();
        return;
      }
      if (event.key === 'Enter' && event.target === findText) {
        event.preventDefault();
        findNext();
        return;
      }
      if (event.key === 'Enter' && event.target === replaceText) {
        event.preventDefault();
        replaceCurrent();
      }
    });

    document.getElementById('find-next').addEventListener('click', findNext);
    document.getElementById('replace-one').addEventListener('click', replaceCurrent);
    document.getElementById('replace-all').addEventListener('click', replaceAllMatches);
    document.getElementById('find-close').addEventListener('click', closeFind);
  }

  // ---------- start ----------

  buildGrid();
  bindEvents();
  renderTabs();
  recalc();
  syncEditors();
  updateTitle();
  updateZoomUI();
  showHome();
  scroller.focus();
})();
