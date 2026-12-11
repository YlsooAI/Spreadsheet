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

  function makeSheet(name, cells, widths, heights) {
    return {
      name: name,
      cells: cells instanceof Map ? cells : new Map(),
      widths: Array.isArray(widths) ? widths : [],
      heights: Array.isArray(heights) ? heights : []
    };
  }

  function sheet() {
    return sheets[activeSheet];
  }

  function colWidth(c) {
    const width = sheet().widths[c];
    return typeof width === 'number' && width > 0 ? width : COL_WIDTH;
  }

  function rowHeight(r) {
    const height = sheet().heights[r];
    return typeof height === 'number' && height > 0 ? height : ROW_HEIGHT;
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

  const cellEls = [];
  const colEls = [];
  const rowEls = [];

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
      grip.title = 'Drag to change the width of column ' + colName(c);
      th.appendChild(grip);
      headRow.appendChild(th);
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
    renderTabs();
    recalc();
    syncEditors();
    scroller.focus();
    status('Sheet ' + sheet().name);
  }

  function addSheet() {
    if (editing) commitEdit(null);
    pushHistory();
    sheets.push(makeSheet(uniqueSheetName()));
    activeSheet = sheets.length - 1;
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

  function displayOf(r, c) {
    const value = valueOf(r, c);
    if (value instanceof CellError) return value.code;
    if (value === '') return '';
    if (typeof value === 'number') return formatNumber(value, styleOf(r, c).fmt);
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
  }

  // ---------- rendering ----------

  function renderCells() {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const td = cellEls[r][c];
        const text = displayOf(r, c);
        if (td.textContent !== text) td.textContent = text;

        const value = valueOf(r, c);
        td.className = 'cell' + (typeof value === 'number' ? ' num' : '') + (value instanceof CellError ? ' err' : '');

        const st = styleOf(r, c);
        if (st.b) td.style.fontWeight = '600';
        if (st.i) td.style.fontStyle = 'italic';
        if (st.u) td.style.textDecoration = 'underline';
        if (st.al) td.style.textAlign = st.al;
        if (st.color) td.style.color = st.color;
        if (st.fill) td.style.backgroundColor = st.fill;
        if (st.size) td.style.fontSize = st.size + 'px';
      }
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
    for (const td of painted) td.classList.remove('selected', 'active');
    painted = [];
    const b = bounds();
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
  }

  function updateToolbar() {
    const st = styleOf(sel.r, sel.c);
    setPressed('bold', !!st.b);
    setPressed('italic', !!st.i);
    setPressed('underline', !!st.u);
    setPressed('align-left', st.al === 'left');
    setPressed('align-center', st.al === 'center');
    setPressed('align-right', st.al === 'right');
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
    if (numbers.length) {
      const sum = numbers.reduce((s, x) => s + x, 0);
      text += '  ·  Sum ' + formatNumber(sum, 'number') +
        '  ·  Average ' + formatNumber(sum / numbers.length, 'number') +
        '  ·  Count ' + numbers.length;
    }
    statusRight.textContent = text;
  }

  function applySizes() {
    let total = 46;
    for (let c = 0; c < COLS; c++) {
      const width = colWidth(c);
      colEls[c].style.width = width + 'px';
      total += width;
    }
    for (let r = 0; r < ROWS; r++) rowEls[r].style.height = rowHeight(r) + 'px';
    grid.style.width = total + 'px';
  }

  function recalc() {
    valueCache = new Map();
    computing = new Set();
    applySizes();
    renderCells();
    paintSelection();
    updateToolbar();
    updateStatus();
  }

  function syncEditors() {
    formulaInput.value = rawOf(sel.r, sel.c);
    nameBox.value = keyOf(sel.r, sel.c);
  }

  // ---------- selection ----------

  function setSelection(r, c, extend) {
    r = Math.max(0, Math.min(ROWS - 1, r));
    c = Math.max(0, Math.min(COLS - 1, c));
    if (extend) {
      sel.r2 = r;
      sel.c2 = c;
    } else {
      sel = { r, c, r2: r, c2: c };
    }
    paintSelection();
    updateToolbar();
    updateStatus();
    syncEditors();
    scrollIntoView(r, c);
  }

  function move(dr, dc, extend) {
    const base = extend ? { r: sel.r2, c: sel.c2 } : { r: sel.r, c: sel.c };
    setSelection(base.r + dr, base.c + dc, extend);
  }

  function scrollIntoView(r, c) {
    const td = cellEls[r][c];
    const rect = td.getBoundingClientRect();
    const host = scroller.getBoundingClientRect();
    const headHeight = 24;
    const headWidth = 46;
    if (rect.top < host.top + headHeight) scroller.scrollTop -= (host.top + headHeight) - rect.top;
    else if (rect.bottom > host.bottom) scroller.scrollTop += rect.bottom - host.bottom;
    if (rect.left < host.left + headWidth) scroller.scrollLeft -= (host.left + headWidth) - rect.left;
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
    editor.style.fontSize = (st.size || DEFAULT_SIZE) + 'px';
    editor.style.fontWeight = st.b ? '600' : '400';
    editor.style.fontStyle = st.i ? 'italic' : 'normal';
    editor.style.textAlign = st.al || 'left';
    editor.style.display = 'block';

    editing = true;
    fillHandle.classList.remove('visible');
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
  }

  function commitEdit(moveTo) {
    if (!editing) return;
    const value = editor.value;
    const r = sel.r;
    const c = sel.c;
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
        cells: [...s.cells].map(([key, cell]) => [key, { raw: cell.raw, style: Object.assign({}, cell.style) }])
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
      Array.isArray(s.heights) ? s.heights.map((h) => (typeof h === 'number' ? h : undefined)) : []
    ));
    if (!sheets.length) sheets = [makeSheet('Sheet1')];
    activeSheet = Math.min(Math.max(0, data.active || 0), sheets.length - 1);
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

  function copySelection() {
    writeClipboard(rangeAsText());
    status('Copied');
  }

  function cutSelection() {
    writeClipboard(rangeAsText());
    clearContent();
    status('Cut');
  }

  async function pasteSelection() {
    let text = '';
    try {
      text = await readClipboard();
    } catch (error) {
      status('Cannot read the clipboard');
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
      icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="2" width="18" height="20" rx="3" fill="#1a73e8"/><path d="M7 8h4M7 12h10M7 16h10" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>';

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

  function toJSON() {
    const data = {
      app: 'Yavqo Spreadsheet',
      version: 4,
      active: activeSheet,
      sheets: sheets.map((s) => {
        const item = { name: s.name, cells: sheetAsJSON(s) };
        const widths = sizeList(s.widths, COLS);
        const heights = sizeList(s.heights, ROWS);
        if (widths) item.widths = widths;
        if (heights) item.heights = heights;
        return item;
      })
    };
    return JSON.stringify(data, null, 2);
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
    const allowed = ['b', 'i', 'u', 'al', 'color', 'fill', 'size', 'fmt'];
    const out = {};
    if (!style || typeof style !== 'object') return out;
    for (const key of allowed) {
      const value = style[key];
      if (value === undefined || value === null) continue;
      if (key === 'b' || key === 'i' || key === 'u') out[key] = !!value;
      else if (key === 'al' && ['left', 'center', 'right'].includes(value)) out[key] = value;
      else if ((key === 'color' || key === 'fill') && /^#[0-9a-f]{6}$/i.test(value)) out[key] = value;
      else if (key === 'size' && Number(value) >= 6 && Number(value) <= 72) out[key] = Number(value);
      else if (key === 'fmt' && ['general', 'number', 'currency', 'percent', 'int'].includes(value)) out[key] = value;
    }
    return out;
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
        return makeSheet(rawName || 'Sheet' + (index + 1), cellsFromJSON(s && s.cells), widths, heights);
      });
    } else if (data && data.cells) {
      loaded = [makeSheet('Sheet1', cellsFromJSON(data.cells))];
    }
    if (!loaded.length) loaded = [makeSheet('Sheet1')];
    sheets = loaded;
    const active = Number(data && data.active);
    activeSheet = Math.max(0, Math.min(Number.isInteger(active) ? active : 0, sheets.length - 1));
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
    const suggested = fileName() === 'Untitled' ? 'Untitled.csv' : fileName();
    const result = await window.api.saveFile({
      filePath: forceDialog ? null : filePath,
      suggestedName: suggested,
      csv: toCSV(),
      json: toJSON()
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
    status('Saved ' + fileName());
    recordRecent(filePath);
    notifySave(true);
  }

  function loadDocument(result) {
    try {
      if (/\.json$/i.test(result.filePath)) loadJSON(result.content);
      else loadCSV(result.content);
    } catch (error) {
      status('Cannot read this file');
      return false;
    }
    filePath = result.filePath;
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
    sheets = [makeSheet('Sheet1')];
    activeSheet = 0;
    filePath = null;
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
      if (lower === 'v') { event.preventDefault(); pasteSelection(); return; }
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
        const height = rowHeight(r);
        resizing = { axis: 'row', index: r, startPos: event.clientY, startSize: height, size: height, started: false };
        document.body.classList.add('size-resizing', 'resizing-row');
        return;
      }
      const pos = cellFromEvent(event);
      if (!pos) return;
      if (editing) commitEdit(null);
      setSelection(pos.r, pos.c, event.shiftKey);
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
    scroller.addEventListener('scroll', () => positionFillHandle());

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
      const width = colWidth(c);
      resizing = { axis: 'col', index: c, startPos: event.clientX, startSize: width, size: width, started: false };
      document.body.classList.add('size-resizing', 'resizing-col');
    });

    window.addEventListener('mousemove', (event) => {
      if (!resizing) return;
      const pos = resizing.axis === 'col' ? event.clientX : event.clientY;
      const low = resizing.axis === 'col' ? MIN_COL_WIDTH : MIN_ROW_HEIGHT;
      const high = resizing.axis === 'col' ? MAX_COL_WIDTH : MAX_ROW_HEIGHT;
      const next = Math.max(low, Math.min(high, Math.round(resizing.startSize + (pos - resizing.startPos))));
      if (next === resizing.size) return;
      if (!resizing.started) {
        if (next === resizing.startSize) return;
        resizing.started = true;
        pushHistory();
      }
      resizing.size = next;
      if (resizing.axis === 'col') {
        sheet().widths[resizing.index] = next;
        colEls[resizing.index].style.width = next + 'px';
      } else {
        sheet().heights[resizing.index] = next;
        rowEls[resizing.index].style.height = next + 'px';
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
        scroller.focus();
        status(kind + size + ' px');
      }
    });

    formulaInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const value = formulaInput.value;
        if (value !== rawOf(sel.r, sel.c)) {
          pushHistory();
          setRaw(sel.r, sel.c, value);
          markDirty();
          recalc();
        }
        scroller.focus();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        formulaInput.value = rawOf(sel.r, sel.c);
        scroller.focus();
      }
    });
    formulaInput.addEventListener('blur', () => {
      if (formulaInput.value !== rawOf(sel.r, sel.c)) {
        pushHistory();
        setRaw(sel.r, sel.c, formulaInput.value);
        markDirty();
        recalc();
      }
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
      else if (action === 'bold') toggleStyle('b');
      else if (action === 'italic') toggleStyle('i');
      else if (action === 'underline') toggleStyle('u');
      else if (action === 'align-left') applyStyle({ al: 'left' });
      else if (action === 'align-center') applyStyle({ al: 'center' });
      else if (action === 'align-right') applyStyle({ al: 'right' });
      else if (action === 'clear-format') clearFormat();
      else if (action === 'insert-row') applyStructureChange('row', 'insert', sel.r);
      else if (action === 'delete-row') applyStructureChange('row', 'delete', sel.r);
      else if (action === 'insert-col') applyStructureChange('col', 'insert', sel.c);
      else if (action === 'delete-col') applyStructureChange('col', 'delete', sel.c);
      scroller.focus();
    });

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

    if (window.api && window.api.onMenu) {
      window.api.onMenu((action) => {
        if (action === 'new') newDocument();
        else if (action === 'open') openFile();
        else if (action === 'save') saveFile(false);
        else if (action === 'saveAs') saveFile(true);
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
      const close = event.target.closest('.tab-close');
      if (close) {
        deleteSheet(Number(close.dataset.close));
        return;
      }
      const tab = event.target.closest('.tab');
      if (!tab) return;
      switchSheet(Number(tab.dataset.index));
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
  showHome();
  scroller.focus();
})();
