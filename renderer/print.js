'use strict';

// Builds a printable HTML page from a sheet snapshot. The main process turns
// this page into a PDF or sends it to a printer.

(function (global) {
  function escapeHTML(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeColor(value) {
    return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : null;
  }

  function cellStyle(style) {
    const st = style || {};
    const parts = [];
    if (st.b) parts.push('font-weight:700');
    if (st.i) parts.push('font-style:italic');
    if (st.u) parts.push('text-decoration:underline');
    const color = safeColor(st.color);
    if (color && color.toLowerCase() !== '#111111') parts.push('color:' + color);
    const fill = safeColor(st.fill);
    if (fill && fill.toLowerCase() !== '#ffffff') parts.push('background-color:' + fill);
    if (st.size && Number(st.size) >= 6 && Number(st.size) <= 72) {
      parts.push('font-size:' + (Number(st.size) * 0.75).toFixed(1) + 'pt');
    }
    if (st.al === 'left' || st.al === 'center' || st.al === 'right') parts.push('text-align:' + st.al);
    if (st.wrap) parts.push('white-space:normal');
    const weight = st.bw === 'thick' ? '1.5pt' : '1pt';
    if (st.bt) parts.push('border-top:' + weight + ' solid #3a3a3a');
    if (st.bb) parts.push('border-bottom:' + weight + ' solid #3a3a3a');
    if (st.bl) parts.push('border-left:' + weight + ' solid #3a3a3a');
    if (st.br) parts.push('border-right:' + weight + ' solid #3a3a3a');
    return parts.length ? ' style="' + escapeHTML(parts.join(';')) + '"' : '';
  }

  function sheetBody(item, many) {
    const columns = Array.isArray(item.columns) ? item.columns : [];
    const rows = Array.isArray(item.rows) ? item.rows : [];
    const rowNumbers = Array.isArray(item.rowNumbers) ? item.rowNumbers : null;
    const compact = (item.fitWidth === undefined ? true : item.fitWidth) && columns.length > 10;
    let table = '';
    if (item.empty) {
      table = '<p class="empty">This sheet is empty.</p>';
    } else {
      const head = columns.map((letter) => '<th class="letter">' + escapeHTML(letter) + '</th>').join('');
      const lines = rows.map((row, index) => {
        const label = rowNumbers && rowNumbers[index] !== undefined ? rowNumbers[index] : index + 1;
        const number = '<th class="rowno">' + Number(label) + '</th>';
        const cells = (row || []).map((cell) => {
          if (cell === null) return '';
          const span = (cell.colSpan > 1 ? ' colspan="' + Number(cell.colSpan) + '"' : '') +
            (cell.rowSpan > 1 ? ' rowspan="' + Number(cell.rowSpan) + '"' : '');
          return '<td' + span + cellStyle(cell.style) + '>' + escapeHTML(cell.text).replace(/\n/g, '<br>') + '</td>';
        }).join('');
        return '<tr>' + number + cells + '</tr>';
      }).join('');
      table = '<table' + (compact ? ' class="compact"' : '') + '><thead><tr><th class="corner"></th>' + head +
        '</tr></thead><tbody>' + lines + '</tbody></table>';
    }
    const name = many ? '<h2 class="sheet-name">' + escapeHTML(item.sheetName || 'Sheet') + '</h2>' : '';
    return '<section class="sheet">' + name + table + '</section>';
  }

  function build(model) {
    const data = model || {};
    const list = Array.isArray(data.sheets) && data.sheets.length ? data.sheets : [data];
    const many = list.length > 1;
    const title = data.title || 'Untitled';
    const sheetName = data.sheetName || list[0].sheetName || 'Sheet1';
    const orientation = data.orientation === 'portrait' ? 'portrait' : 'landscape';
    const meta = [
      data.appName || 'Yavqo Spreadsheet',
      many ? list.length + ' sheets' : 'Sheet: ' + sheetName,
      data.dateText || ''
    ].filter(Boolean).join('  \u00b7  ');
    const body = list.map((item) => sheetBody(item, many)).join('\n');

    return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>' + escapeHTML(title) + '</title>\n' +
      '<style>\n' +
      '@page { size: A4 ' + orientation + '; margin: 11mm 10mm; }\n' +
      '* { box-sizing: border-box; }\n' +
      'body { margin: 0; font-family: Calibri, "Segoe UI", Arial, sans-serif; color: #111; }\n' +
      '.head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; ' +
      'border-bottom: 2px solid #185abd; padding-bottom: 4mm; margin-bottom: 3mm; }\n' +
      '.head h1 { margin: 0; font-size: 15pt; font-weight: 600; color: #185abd; }\n' +
      '.head .meta { font-size: 9pt; color: #555; text-align: right; }\n' +
      'table { width: 100%; border-collapse: collapse; table-layout: auto; }\n' +
      'thead { display: table-header-group; }\n' +
      'tr { break-inside: avoid; }\n' +
      'th, td { border: 0.5pt solid #b8b8b8; padding: 1.2mm 1.6mm; vertical-align: middle; ' +
      'font-size: 9pt; line-height: 1.25; white-space: nowrap; }\n' +
      'th.letter, th.corner, th.rowno { background: #eef1f5; color: #444; font-weight: 400; text-align: center; ' +
      'font-size: 8pt; }\n' +
      'th.rowno { width: 8mm; }\n' +
      'th.corner { width: 8mm; }\n' +
      'table.compact th, table.compact td { padding: 0.7mm 1mm; font-size: 8pt; }\n' +
      '.sheet + .sheet { break-before: page; }\n' +
      '.sheet-name { margin: 3mm 0 1.5mm; font-size: 11pt; color: #185abd; font-weight: 600; }\n' +
      '.empty { margin-top: 8mm; color: #666; font-size: 10pt; }\n' +
      '.foot { margin-top: 4mm; font-size: 8pt; color: #777; }\n' +
      '</style>\n</head>\n<body>\n' +
      '<div class="head"><h1>' + escapeHTML(title) + '</h1><div class="meta">' + escapeHTML(meta) + '</div></div>\n' +
      body + '\n<div class="foot">' + escapeHTML(data.footer || 'Made with Yavqo Spreadsheet') + '</div>\n' +
      '</body>\n</html>';
  }

  global.PrintLayout = { build, escapeHTML };
})(typeof window !== 'undefined' ? window : globalThis);
