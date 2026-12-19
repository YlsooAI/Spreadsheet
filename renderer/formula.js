(function (global) {
  'use strict';

  class CellError extends Error {
    constructor(code) {
      super(code);
      this.name = 'CellError';
      this.code = code;
    }
  }

  const COMPARE_OPS = ['=', '<>', '<', '>', '<=', '>='];

  // Reads Sheet2!A1 or 'Sheet 2'!A1. Returns null when the text is not a sheet reference.
  function readSheetRef(src, start) {
    const n = src.length;
    let i = start;
    let name;

    if (src[i] === "'") {
      i++;
      name = '';
      let closed = false;
      while (i < n) {
        if (src[i] === "'") {
          if (src[i + 1] === "'") {
            name += "'";
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        name += src[i++];
      }
      if (!closed) return null;
    } else {
      const match = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
      if (!match) return null;
      name = match[0];
      i += match[0].length;
    }

    if (src[i] !== '!') return null;
    i++;

    const refMatch = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]+)/.exec(src.slice(i));
    if (!refMatch) return null;
    const after = src[i + refMatch[0].length];
    if (after && /[A-Za-z0-9_]/.test(after)) return null;

    const sheet = name.trim();
    if (!sheet) return null;

    return {
      sheet,
      col: refMatch[2].toUpperCase(),
      row: parseInt(refMatch[4], 10),
      end: i + refMatch[0].length
    };
  }

  function tokenize(src) {
    const tokens = [];
    let i = 0;
    const n = src.length;

    while (i < n) {
      const ch = src[i];

      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i++;
        continue;
      }

      if (ch === '"') {
        let text = '';
        let closed = false;
        i++;
        while (i < n) {
          if (src[i] === '"') {
            if (src[i + 1] === '"') {
              text += '"';
              i += 2;
            } else {
              i++;
              closed = true;
              break;
            }
          } else {
            text += src[i++];
          }
        }
        if (!closed) throw new CellError('#ERROR!');
        tokens.push({ type: 'str', value: text });
        continue;
      }

      if ((ch >= '0' && ch <= '9') || (ch === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
        let j = i;
        let dot = false;
        while (j < n) {
          const d = src[j];
          if (d >= '0' && d <= '9') j++;
          else if (d === '.' && !dot) { dot = true; j++; }
          else break;
        }
        if (src[j] === 'e' || src[j] === 'E') {
          let k = j + 1;
          if (src[k] === '+' || src[k] === '-') k++;
          if (src[k] >= '0' && src[k] <= '9') {
            while (src[k] >= '0' && src[k] <= '9') k++;
            j = k;
          }
        }
        tokens.push({ type: 'num', value: parseFloat(src.slice(i, j)) });
        i = j;
        continue;
      }

      const sheetRef = readSheetRef(src, i);
      if (sheetRef) {
        tokens.push({
          type: 'ref',
          value: { col: sheetRef.col, row: sheetRef.row, sheet: sheetRef.sheet }
        });
        i = sheetRef.end;
        continue;
      }

      const rest = src.slice(i);

      if (ch === '#') {
        const errorMatch = /^#(REF!|DIV\/0!|VALUE!|NAME\?|NUM!|NULL!|N\/A|CIRC!|ERROR!)/i.exec(rest);
        if (!errorMatch) throw new CellError('#ERROR!');
        tokens.push({ type: 'err', value: '#' + errorMatch[1].toUpperCase() });
        i += errorMatch[0].length;
        continue;
      }

      const refMatch = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]+)(?![A-Za-z0-9_])/.exec(rest);
      if (refMatch) {
        const after = src[i + refMatch[0].length];
        if (after !== '(') {
          tokens.push({
            type: 'ref',
            value: { col: refMatch[2].toUpperCase(), row: parseInt(refMatch[4], 10) }
          });
          i += refMatch[0].length;
          continue;
        }
      }

      const nameMatch = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
      if (nameMatch) {
        tokens.push({ type: 'name', value: nameMatch[0].toUpperCase() });
        i += nameMatch[0].length;
        continue;
      }

      if (ch === '<' || ch === '>' || ch === '=') {
        const two = src.slice(i, i + 2);
        if (two === '<=' || two === '>=' || two === '<>') {
          tokens.push({ type: 'op', value: two });
          i += 2;
          continue;
        }
        tokens.push({ type: 'op', value: ch });
        i++;
        continue;
      }

      if ('+-*/^&%'.includes(ch)) {
        tokens.push({ type: 'op', value: ch });
        i++;
        continue;
      }

      if (ch === '(') { tokens.push({ type: 'lparen' }); i++; continue; }
      if (ch === ')') { tokens.push({ type: 'rparen' }); i++; continue; }
      if (ch === ',') { tokens.push({ type: 'comma' }); i++; continue; }
      if (ch === ':') { tokens.push({ type: 'colon' }); i++; continue; }

      throw new CellError('#ERROR!');
    }

    return tokens;
  }

  class Parser {
    constructor(tokens) {
      this.tokens = tokens;
      this.i = 0;
    }

    peek(offset) {
      return this.tokens[this.i + (offset || 0)];
    }

    isOp(value) {
      const t = this.peek();
      return !!t && t.type === 'op' && t.value === value;
    }

    parseExpression() {
      return this.parseComparison();
    }

    parseComparison() {
      let left = this.parseConcat();
      for (;;) {
        const t = this.peek();
        if (t && t.type === 'op' && COMPARE_OPS.includes(t.value)) {
          this.i++;
          left = { k: 'bin', op: t.value, a: left, b: this.parseConcat() };
        } else {
          return left;
        }
      }
    }

    parseConcat() {
      let left = this.parseAdditive();
      while (this.isOp('&')) {
        this.i++;
        left = { k: 'bin', op: '&', a: left, b: this.parseAdditive() };
      }
      return left;
    }

    parseAdditive() {
      let left = this.parseMultiplicative();
      for (;;) {
        if (this.isOp('+') || this.isOp('-')) {
          const op = this.tokens[this.i++].value;
          left = { k: 'bin', op, a: left, b: this.parseMultiplicative() };
        } else {
          return left;
        }
      }
    }

    parseMultiplicative() {
      let left = this.parsePower();
      for (;;) {
        if (this.isOp('*') || this.isOp('/')) {
          const op = this.tokens[this.i++].value;
          left = { k: 'bin', op, a: left, b: this.parsePower() };
        } else {
          return left;
        }
      }
    }

    parsePower() {
      const left = this.parseUnary();
      if (this.isOp('^')) {
        this.i++;
        return { k: 'bin', op: '^', a: left, b: this.parsePower() };
      }
      return left;
    }

    parseUnary() {
      if (this.isOp('-')) {
        this.i++;
        return { k: 'un', op: '-', x: this.parseUnary() };
      }
      if (this.isOp('+')) {
        this.i++;
        return this.parseUnary();
      }
      return this.parsePostfix();
    }

    parsePostfix() {
      let node = this.parsePrimary();
      while (this.isOp('%')) {
        this.i++;
        node = { k: 'pct', x: node };
      }
      return node;
    }

    parsePrimary() {
      const t = this.peek();
      if (!t) throw new CellError('#ERROR!');

      if (t.type === 'num') { this.i++; return { k: 'num', v: t.value }; }
      if (t.type === 'str') { this.i++; return { k: 'str', v: t.value }; }

      if (t.type === 'err') { this.i++; return { k: 'err', code: t.value }; }

      if (t.type === 'ref') {
        this.i++;
        if (this.peek() && this.peek().type === 'colon') {
          this.i++;
          const b = this.peek();
          if (!b || b.type !== 'ref') throw new CellError('#REF!');
          this.i++;
          return { k: 'range', a: t.value, b: b.value };
        }
        return { k: 'ref', ref: t.value };
      }

      if (t.type === 'name') {
        this.i++;
        if (this.peek() && this.peek().type === 'lparen') {
          this.i++;
          const args = [];
          const next = this.peek();
          if (next && next.type === 'rparen') {
            this.i++;
            return { k: 'func', name: t.value, args };
          }
          for (;;) {
            args.push(this.parseExpression());
            const sep = this.peek();
            if (sep && sep.type === 'comma') { this.i++; continue; }
            if (sep && sep.type === 'rparen') { this.i++; break; }
            throw new CellError('#ERROR!');
          }
          return { k: 'func', name: t.value, args };
        }
        if (t.value === 'TRUE') return { k: 'bool', v: true };
        if (t.value === 'FALSE') return { k: 'bool', v: false };
        return { k: 'name', name: t.value };
      }

      if (t.type === 'lparen') {
        this.i++;
        const inner = this.parseExpression();
        const close = this.peek();
        if (!close || close.type !== 'rparen') throw new CellError('#ERROR!');
        this.i++;
        return inner;
      }

      throw new CellError('#ERROR!');
    }
  }

  function parse(src) {
    const tokens = tokenize(src);
    if (tokens.length === 0) return { k: 'num', v: 0 };
    const parser = new Parser(tokens);
    const node = parser.parseExpression();
    if (parser.i < tokens.length) throw new CellError('#ERROR!');
    return node;
  }

  function toNumber(value) {
    if (value instanceof CellError) throw value;
    if (typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value === '' || value === null || value === undefined) return 0;
    if (value && value.__range) throw new CellError('#VALUE!');
    if (typeof value === 'string') {
      const text = value.trim();
      if (text === '') return 0;
      const n = Number(text);
      if (!Number.isNaN(n)) return n;
      throw new CellError('#VALUE!');
    }
    throw new CellError('#VALUE!');
  }

  function toText(value) {
    if (value instanceof CellError) throw value;
    if (value === '' || value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    if (value && value.__range) throw new CellError('#VALUE!');
    return String(value);
  }

  function toBool(value) {
    if (value instanceof CellError) throw value;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') {
      const text = value.trim().toUpperCase();
      if (text === 'TRUE') return true;
      if (text === 'FALSE') return false;
      if (text === '') return false;
      const n = Number(text);
      if (!Number.isNaN(n)) return n !== 0;
      throw new CellError('#VALUE!');
    }
    if (value && value.__range) throw new CellError('#VALUE!');
    return false;
  }

  function flatten(args) {
    const out = [];
    const walk = (value) => {
      if (value && value.__range) {
        for (const row of value.grid) for (const item of row) walk(item);
        return;
      }
      out.push(value);
    };
    for (const arg of args) walk(arg);
    return out;
  }

  function numericArgs(args) {
    const out = [];
    for (const value of flatten(args)) {
      if (value instanceof CellError) throw value;
      if (typeof value === 'number') out.push(value);
      else if (typeof value === 'boolean') out.push(value ? 1 : 0);
      else if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value.trim()))) {
        out.push(Number(value.trim()));
      }
    }
    return out;
  }

  function numericOrNull(value) {
    if (typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value.trim()))) {
      return Number(value.trim());
    }
    return null;
  }

  function wildcardPattern(text) {
    let out = '';
    for (const ch of text) {
      if (ch === '*') out += '.*';
      else if (ch === '?') out += '.';
      else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + out + '$', 'i');
  }

  // COUNTIF style rules: "10", ">5", "<>done", "app*", "" and TRUE.
  function matchesCriteria(value, criteria) {
    if (value instanceof CellError) return false;
    if (criteria instanceof CellError) throw criteria;

    let op = '=';
    let raw = criteria;
    if (typeof criteria === 'string') {
      const match = /^(<=|>=|<>|=|<|>)([\s\S]*)$/.exec(criteria);
      if (match) {
        op = match[1];
        raw = match[2];
      }
    }

    if (typeof raw === 'string' && raw.trim().toUpperCase() === 'TRUE') raw = true;
    else if (typeof raw === 'string' && raw.trim().toUpperCase() === 'FALSE') raw = false;

    const valueNumber = numericOrNull(value);
    const criteriaNumber = numericOrNull(raw);
    const isEmpty = value === '' || value === null || value === undefined;

    let equal;
    if (raw === '' || raw === null || raw === undefined) {
      equal = isEmpty;
    } else if (typeof raw === 'boolean') {
      equal = typeof value === 'boolean' ? value === raw : numericOrNull(value) === (raw ? 1 : 0);
    } else if (criteriaNumber !== null) {
      equal = valueNumber !== null && valueNumber === criteriaNumber;
    } else if (typeof value === 'string' && /[*?]/.test(String(raw))) {
      equal = wildcardPattern(String(raw)).test(value);
    } else {
      equal = String(value === null || value === undefined ? '' : value).toLowerCase() === String(raw).toLowerCase();
    }

    if (op === '=') return equal;
    if (op === '<>') return !equal;

    let left = valueNumber;
    let right = criteriaNumber;
    if (left === null || right === null) {
      if (isEmpty) return false;
      left = String(value).toLowerCase();
      right = String(raw).toLowerCase();
    }
    if (op === '<') return left < right;
    if (op === '>') return left > right;
    if (op === '<=') return left <= right;
    return left >= right;
  }

  function lookupCompare(a, b) {
    const aNumber = typeof a === 'number';
    const bNumber = typeof b === 'number';
    if (aNumber && bNumber) return a - b;
    if (aNumber) return -1;
    if (bNumber) return 1;
    const x = String(a === null || a === undefined ? '' : a).toLowerCase();
    const y = String(b === null || b === undefined ? '' : b).toLowerCase();
    if (x === y) return 0;
    return x < y ? -1 : 1;
  }

  function lookupEqual(a, b) {
    if (typeof a === 'number' || typeof b === 'number') return numericOrNull(a) === numericOrNull(b);
    return String(a === null || a === undefined ? '' : a).toLowerCase() === String(b === null || b === undefined ? '' : b).toLowerCase();
  }

  function formatTextNumber(value, format) {
    const pattern = String(format || '').trim();
    if (pattern === '' || pattern.toLowerCase() === 'general') return String(value);
    const percent = pattern.includes('%');
    const currency = pattern.includes('$');
    const group = pattern.includes(',');
    const decimalMatch = /\.([0#]+)/.exec(pattern);
    const decimals = decimalMatch ? decimalMatch[1].length : 0;
    const scaled = percent ? value * 100 : value;
    const abs = Math.abs(scaled);
    const text = abs.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: group
    });
    const sign = scaled < 0 ? '-' : '';
    return sign + (currency ? '$' : '') + text + (percent ? '%' : '');
  }

  function compareValues(a, b) {
    if (typeof a === 'string' && typeof b === 'string') {
      return [a.toLowerCase(), b.toLowerCase()];
    }
    return [toNumber(a), toNumber(b)];
  }

  function evalBin(node, env) {
    const a = evalNode(node.a, env);
    const b = evalNode(node.b, env);
    const op = node.op;

    if (COMPARE_OPS.includes(op)) {
      const [x, y] = compareValues(a, b);
      if (op === '=') return x === y;
      if (op === '<>') return x !== y;
      if (op === '<') return x < y;
      if (op === '>') return x > y;
      if (op === '<=') return x <= y;
      return x >= y;
    }

    if (op === '&') return toText(a) + toText(b);

    const x = toNumber(a);
    const y = toNumber(b);
    if (op === '+') return x + y;
    if (op === '-') return x - y;
    if (op === '*') return x * y;
    if (op === '/') {
      if (y === 0) throw new CellError('#DIV/0!');
      return x / y;
    }
    if (op === '^') {
      const result = Math.pow(x, y);
      if (!Number.isFinite(result)) throw new CellError('#NUM!');
      return result;
    }
    throw new CellError('#ERROR!');
  }

  function isoDate(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
    return date.getUTCFullYear() + '-' +
      String(date.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(date.getUTCDate()).padStart(2, '0');
  }

  function dateFromValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    const text = String(value === null || value === undefined ? '' : value).trim();
    if (!text) return null;
    let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text);
    if (match) {
      const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
      return Number.isNaN(date.getTime()) ? null : date;
    }
    match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/.exec(text);
    if (match) {
      let year = Number(match[3]);
      if (year < 100) year += year < 70 ? 2000 : 1900;
      const date = new Date(Date.UTC(year, Number(match[1]) - 1, Number(match[2])));
      return Number.isNaN(date.getTime()) ? null : date;
    }
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
  }

  function asDate(value) {
    const date = dateFromValue(value);
    if (!date) throw new CellError('#VALUE!');
    return date;
  }

  const FUNCTIONS = {
    SUM: (args) => numericArgs(args).reduce((sum, x) => sum + x, 0),
    AVERAGE: (args) => {
      const list = numericArgs(args);
      if (!list.length) throw new CellError('#DIV/0!');
      return list.reduce((sum, x) => sum + x, 0) / list.length;
    },
    MIN: (args) => {
      const list = numericArgs(args);
      return list.length ? Math.min.apply(null, list) : 0;
    },
    MAX: (args) => {
      const list = numericArgs(args);
      return list.length ? Math.max.apply(null, list) : 0;
    },
    COUNT: (args) => numericArgs(args).length,
    COUNTIF: (args) => {
      const grid = args[0] && args[0].__range ? args[0].grid : [[args[0]]];
      const criteria = args[1];
      let count = 0;
      for (const row of grid) {
        for (const value of row) {
          if (matchesCriteria(value, criteria)) count++;
        }
      }
      return count;
    },
    COUNTIFS: (args) => {
      if (args.length < 2 || args.length % 2 !== 0) throw new CellError('#VALUE!');
      const grids = [];
      for (let i = 0; i < args.length; i += 2) {
        const grid = args[i] && args[i].__range ? args[i].grid : [[args[i]]];
        if (grids.length) {
          if (grid.length !== grids[0].length || grid[0].length !== grids[0][0].length) throw new CellError('#VALUE!');
        }
        grids.push(grid);
      }
      let count = 0;
      for (let r = 0; r < grids[0].length; r++) {
        for (let c = 0; c < grids[0][r].length; c++) {
          let all = true;
          for (let i = 0; i < grids.length; i++) {
            if (!matchesCriteria(grids[i][r][c], args[i * 2 + 1])) { all = false; break; }
          }
          if (all) count++;
        }
      }
      return count;
    },
    SUMIFS: (args) => {
      if (args.length < 3 || (args.length - 1) % 2 !== 0) throw new CellError('#VALUE!');
      const sumGrid = args[0] && args[0].__range ? args[0].grid : [[args[0]]];
      const grids = [];
      for (let i = 1; i < args.length; i += 2) {
        const grid = args[i] && args[i].__range ? args[i].grid : [[args[i]]];
        if (grid.length !== sumGrid.length || grid[0].length !== sumGrid[0].length) throw new CellError('#VALUE!');
        grids.push(grid);
      }
      let total = 0;
      for (let r = 0; r < sumGrid.length; r++) {
        for (let c = 0; c < sumGrid[r].length; c++) {
          let all = true;
          for (let i = 0; i < grids.length; i++) {
            if (!matchesCriteria(grids[i][r][c], args[i * 2 + 2])) { all = false; break; }
          }
          if (!all) continue;
          const target = sumGrid[r][c];
          if (target instanceof CellError) throw target;
          const n = typeof target === 'number' ? target : numericOrNull(target);
          if (n !== null) total += n;
        }
      }
      return total;
    },
    SUMIF: (args) => {
      const grid = args[0] && args[0].__range ? args[0].grid : [[args[0]]];
      const criteria = args[1];
      const sumGrid = args[2] && args[2].__range ? args[2].grid : grid;
      let sum = 0;
      for (let r = 0; r < grid.length; r++) {
        for (let c = 0; c < grid[r].length; c++) {
          if (!matchesCriteria(grid[r][c], criteria)) continue;
          const target = sumGrid[r] ? sumGrid[r][c] : undefined;
          if (target instanceof CellError) throw target;
          const n = typeof target === 'number' ? target : numericOrNull(target);
          if (n !== null) sum += n;
        }
      }
      return sum;
    },
    INDEX: (args) => {
      const grid = args[0] && args[0].__range ? args[0].grid : [[args[0]]];
      if (!grid.length || !grid[0].length) throw new CellError('#REF!');
      let row = Math.floor(toNumber(args[1] === undefined ? 1 : args[1]));
      let col = args[2] === undefined ? null : Math.floor(toNumber(args[2]));
      if (row < 1) throw new CellError('#VALUE!');
      if (col === null) {
        if (grid.length === 1) {
          col = row;
          row = 1;
        } else if (grid[0].length === 1) {
          col = 1;
        } else {
          col = 1;
        }
      }
      if (col < 1 || row > grid.length || col > (grid[row - 1] || []).length) throw new CellError('#REF!');
      const value = grid[row - 1][col - 1];
      return value === undefined ? '' : value;
    },
    MATCH: (args) => {
      const grid = args[1] && args[1].__range ? args[1].grid : [[args[1]]];
      if (!grid.length) throw new CellError('#N/A');
      const list = [];
      for (const row of grid) {
        for (const value of row) list.push(value);
      }
      const lookup = args[0];
      const mode = args[2] === undefined ? 1 : Math.sign(toNumber(args[2]));
      if (mode === 0) {
        for (let i = 0; i < list.length; i++) {
          if (lookupEqual(list[i], lookup)) return i + 1;
        }
        throw new CellError('#N/A');
      }
      let found = -1;
      if (mode > 0) {
        for (let i = 0; i < list.length; i++) {
          if (lookupCompare(list[i], lookup) <= 0) found = i;
          else break;
        }
      } else {
        for (let i = 0; i < list.length; i++) {
          if (lookupCompare(list[i], lookup) >= 0) found = i;
          else break;
        }
      }
      if (found < 0) throw new CellError('#N/A');
      return found + 1;
    },
    VLOOKUP: (args) => {
      const lookup = args[0];
      const grid = args[1] && args[1].__range ? args[1].grid : null;
      if (!grid || !grid.length) throw new CellError('#VALUE!');
      const column = Math.floor(toNumber(args[2] === undefined ? 1 : args[2]));
      if (column < 1) throw new CellError('#VALUE!');
      if (column > grid[0].length) throw new CellError('#REF!');
      const approximate = args[3] === undefined ? true : toBool(args[3]);
      let found = null;
      if (approximate) {
        for (const row of grid) {
          if (!row.length) continue;
          if (lookupCompare(row[0], lookup) <= 0) found = row;
          else break;
        }
      } else {
        for (const row of grid) {
          if (row.length && lookupEqual(row[0], lookup)) {
            found = row;
            break;
          }
        }
      }
      if (!found) throw new CellError('#N/A');
      const value = found[column - 1];
      return value === undefined ? '' : value;
    },
    TEXT: (args) => {
      const value = args[0];
      if (value instanceof CellError) throw value;
      if (typeof value === 'number') return formatTextNumber(value, toText(args[1] === undefined ? 'General' : args[1]));
      return toText(value === undefined ? '' : value);
    },
    COUNTA: (args) => flatten(args).filter((v) => v !== '' && v !== null && v !== undefined).length,
    ABS: (args) => Math.abs(toNumber(args[0] === undefined ? 0 : args[0])),
    INT: (args) => Math.floor(toNumber(args[0] === undefined ? 0 : args[0])),
    ROUND: (args) => {
      const x = toNumber(args[0] === undefined ? 0 : args[0]);
      const digits = args[1] === undefined ? 0 : toNumber(args[1]);
      const factor = Math.pow(10, digits);
      return Math.round(x * factor) / factor;
    },
    SQRT: (args) => {
      const x = toNumber(args[0] === undefined ? 0 : args[0]);
      if (x < 0) throw new CellError('#NUM!');
      return Math.sqrt(x);
    },
    POWER: (args) => Math.pow(toNumber(args[0] === undefined ? 0 : args[0]), toNumber(args[1] === undefined ? 0 : args[1])),
    MOD: (args) => {
      const y = toNumber(args[1] === undefined ? 0 : args[1]);
      if (y === 0) throw new CellError('#DIV/0!');
      return toNumber(args[0] === undefined ? 0 : args[0]) % y;
    },
    AND: (args) => flatten(args).every((v) => toBool(v)),
    OR: (args) => flatten(args).some((v) => toBool(v)),
    NOT: (args) => !toBool(args[0]),
    CONCAT: (args) => flatten(args).map(toText).join(''),
    CONCATENATE: (args) => flatten(args).map(toText).join(''),
    LEN: (args) => toText(args[0] === undefined ? '' : args[0]).length,
    UPPER: (args) => toText(args[0] === undefined ? '' : args[0]).toUpperCase(),
    LOWER: (args) => toText(args[0] === undefined ? '' : args[0]).toLowerCase(),
    TRIM: (args) => toText(args[0] === undefined ? '' : args[0]).replace(/\s+/g, ' ').trim(),
    LEFT: (args) => {
      const text = toText(args[0] === undefined ? '' : args[0]);
      const count = args[1] === undefined ? 1 : Math.max(0, Math.floor(toNumber(args[1])));
      return text.slice(0, count);
    },
    RIGHT: (args) => {
      const text = toText(args[0] === undefined ? '' : args[0]);
      const count = args[1] === undefined ? 1 : Math.max(0, Math.floor(toNumber(args[1])));
      return count === 0 ? '' : text.slice(-count);
    },
    MID: (args) => {
      const text = toText(args[0] === undefined ? '' : args[0]);
      const start = Math.max(1, Math.floor(toNumber(args[1] === undefined ? 1 : args[1])));
      const count = Math.max(0, Math.floor(toNumber(args[2] === undefined ? 0 : args[2])));
      return text.substr(start - 1, count);
    },
    DATE: (args) => {
      const year = Math.floor(toNumber(args[0] === undefined ? 0 : args[0]));
      const month = Math.floor(toNumber(args[1] === undefined ? 0 : args[1]));
      const day = Math.floor(toNumber(args[2] === undefined ? 0 : args[2]));
      if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) throw new CellError('#VALUE!');
      if (year < 0 || year > 9999) throw new CellError('#NUM!');
      const date = new Date(Date.UTC(year, month - 1, day));
      const text = isoDate(date);
      if (!text) throw new CellError('#NUM!');
      return text;
    },
    YEAR: (args) => asDate(args[0]).getUTCFullYear(),
    MONTH: (args) => asDate(args[0]).getUTCMonth() + 1,
    DAY: (args) => asDate(args[0]).getUTCDate(),
    TODAY: () => new Date().toLocaleDateString('en-US'),
    NOW: () => new Date().toLocaleString('en-US')
  };

  const HELP = {
    SUM: ['SUM(number1, …)', 'Adds numbers.'],
    AVERAGE: ['AVERAGE(number1, …)', 'Returns the mean of numbers.'],
    MIN: ['MIN(number1, …)', 'Returns the smallest number.'],
    MAX: ['MAX(number1, …)', 'Returns the largest number.'],
    COUNT: ['COUNT(value1, …)', 'Counts cells that hold numbers.'],
    COUNTA: ['COUNTA(value1, …)', 'Counts cells that are not empty.'],
    COUNTIF: ['COUNTIF(range, criteria)', 'Counts cells that match one rule.'],
    COUNTIFS: ['COUNTIFS(range1, criteria1, …)', 'Counts rows that match every rule.'],
    SUMIF: ['SUMIF(range, criteria, [sum_range])', 'Adds cells that match one rule.'],
    SUMIFS: ['SUMIFS(sum_range, range1, criteria1, …)', 'Adds rows that match every rule.'],
    VLOOKUP: ['VLOOKUP(value, range, column, [exact])', 'Finds a value in the first column and returns a cell in the same row.'],
    INDEX: ['INDEX(range, row, [column])', 'Returns one cell from a range.'],
    MATCH: ['MATCH(value, range, [type])', 'Returns the position of a value in a row or column.'],
    IF: ['IF(test, then, [else])', 'Returns one value when a test is true, and another when it is false.'],
    IFERROR: ['IFERROR(value, fallback)', 'Returns a fallback when the value is an error.'],
    TEXT: ['TEXT(value, format)', 'Turns a number into text with a format, such as "0.00" or "$#,##0".'],
    AND: ['AND(test1, …)', 'Returns TRUE when every test is true.'],
    OR: ['OR(test1, …)', 'Returns TRUE when at least one test is true.'],
    NOT: ['NOT(test)', 'Reverses TRUE and FALSE.'],
    ABS: ['ABS(number)', 'Returns the number without its sign.'],
    INT: ['INT(number)', 'Rounds down to a whole number.'],
    ROUND: ['ROUND(number, digits)', 'Rounds to a number of decimal places.'],
    SQRT: ['SQRT(number)', 'Returns the square root.'],
    POWER: ['POWER(number, power)', 'Raises a number to a power.'],
    MOD: ['MOD(number, divisor)', 'Returns the remainder after division.'],
    CONCAT: ['CONCAT(text1, …)', 'Joins text from several cells.'],
    CONCATENATE: ['CONCATENATE(text1, …)', 'Joins text from several cells.'],
    LEN: ['LEN(text)', 'Counts the characters in text.'],
    UPPER: ['UPPER(text)', 'Changes text to capital letters.'],
    LOWER: ['LOWER(text)', 'Changes text to small letters.'],
    TRIM: ['TRIM(text)', 'Removes extra spaces.'],
    LEFT: ['LEFT(text, [count])', 'Returns characters from the start of text.'],
    RIGHT: ['RIGHT(text, [count])', 'Returns characters from the end of text.'],
    MID: ['MID(text, start, count)', 'Returns characters from the middle of text.'],
    DATE: ['DATE(year, month, day)', 'Builds a date as YYYY-MM-DD.'],
    YEAR: ['YEAR(date)', 'Returns the year of a date.'],
    MONTH: ['MONTH(date)', 'Returns the month of a date.'],
    DAY: ['DAY(date)', 'Returns the day of a date.'],
    TODAY: ['TODAY()', 'Returns today\'s date.'],
    NOW: ['NOW()', 'Returns the current date and time.']
  };

  function callFunction(node, env) {
    const name = node.name.toUpperCase();

    if (name === 'IFERROR') {
      if (node.args.length < 2) throw new CellError('#VALUE!');
      try {
        return evalNode(node.args[0], env);
      } catch (error) {
        if (!(error instanceof CellError)) throw error;
        return evalNode(node.args[1], env);
      }
    }

    if (name === 'IF') {
      if (node.args.length < 2) throw new CellError('#VALUE!');
      const condition = toBool(evalNode(node.args[0], env));
      if (condition) return node.args[1] ? evalNode(node.args[1], env) : true;
      return node.args[2] ? evalNode(node.args[2], env) : false;
    }

    const fn = FUNCTIONS[name];
    if (!fn) throw new CellError('#NAME?');
    return fn(node.args.map((arg) => evalNode(arg, env)));
  }

  function evalNode(node, env) {
    switch (node.k) {
      case 'num': return node.v;
      case 'str': return node.v;
      case 'bool': return node.v;
      case 'err': throw new CellError(node.code);
      case 'ref': return env.getRef(node.ref);
      case 'range': return env.getRange(node.a, node.b);
      case 'pct': return toNumber(evalNode(node.x, env)) / 100;
      case 'un': {
        const value = toNumber(evalNode(node.x, env));
        return node.op === '-' ? -value : value;
      }
      case 'bin': return evalBin(node, env);
      case 'func': return callFunction(node, env);
      case 'name': throw new CellError('#NAME?');
      default: throw new CellError('#ERROR!');
    }
  }

  global.Formula = {
    CellError,
    parse,
    evaluate: (node, env) => evalNode(node, env),
    HELP
  };
})(typeof window !== 'undefined' ? window : globalThis);
