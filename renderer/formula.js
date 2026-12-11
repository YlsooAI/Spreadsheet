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
    TODAY: () => new Date().toLocaleDateString('en-US'),
    NOW: () => new Date().toLocaleString('en-US')
  };

  function callFunction(node, env) {
    const name = node.name.toUpperCase();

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
    evaluate: (node, env) => evalNode(node, env)
  };
})(typeof window !== 'undefined' ? window : globalThis);
