(function (global) {
  'use strict';

  const head = (text) => ({ raw: text, style: { b: true, fill: '#dbe7fb' } });
  const bold = (text) => ({ raw: text, style: { b: true } });
  const money = (value) => ({ raw: String(value), style: { fmt: 'currency' } });
  const amount = (formula) => ({ raw: formula, style: { fmt: 'currency' } });

  global.Templates = [
    {
      id: 'sales',
      name: 'Sales report',
      description: 'Items with units, price and a row total. A second sheet sums the numbers.',
      sheets: [
        {
          name: 'Sales',
          widths: [180, 90, 100, 120],
          cells: {
            A1: head('Item'), B1: head('Units'), C1: head('Price'), D1: head('Total'),
            A2: { raw: 'Chair' }, B2: { raw: '4' }, C2: money(120), D2: amount('=B2*C2'),
            A3: { raw: 'Desk' }, B3: { raw: '2' }, C3: money(340), D3: amount('=B3*C3'),
            A4: { raw: 'Lamp' }, B4: { raw: '6' }, C4: money(45), D4: amount('=B4*C4'),
            A5: { raw: 'Shelf' }, B5: { raw: '3' }, C5: money(210), D5: amount('=B5*C5'),
            A7: bold('Total'), D7: { raw: '=SUM(D2:D5)', style: { b: true, fmt: 'currency' } }
          }
        },
        {
          name: 'Summary',
          widths: [200, 140],
          cells: {
            A1: head('Measure'), B1: head('Value'),
            A2: { raw: 'Units sold' }, B2: { raw: '=SUM(Sales!B2:B5)' },
            A3: { raw: 'Revenue' }, B3: { raw: '=Sales!D7', style: { fmt: 'currency' } },
            A4: { raw: 'Items sold' }, B4: { raw: '=COUNT(Sales!D2:D5)' }
          }
        }
      ]
    },
    {
      id: 'budget',
      name: 'Monthly budget',
      description: 'Planned and spent money per category, with the amount left.',
      sheets: [
        {
          name: 'Budget',
          widths: [180, 110, 110, 110],
          cells: {
            A1: head('Category'), B1: head('Planned'), C1: head('Spent'), D1: head('Left'),
            A2: { raw: 'Rent' }, B2: money(1200), C2: money(1200), D2: amount('=B2-C2'),
            A3: { raw: 'Food' }, B3: money(400), C3: money(385), D3: amount('=B3-C3'),
            A4: { raw: 'Travel' }, B4: money(150), C4: money(120), D4: amount('=B4-C4'),
            A5: { raw: 'Fun' }, B5: money(120), C5: money(160), D5: amount('=B5-C5'),
            A7: bold('Total'),
            B7: { raw: '=SUM(B2:B5)', style: { b: true, fmt: 'currency' } },
            C7: { raw: '=SUM(C2:C5)', style: { b: true, fmt: 'currency' } },
            D7: { raw: '=SUM(D2:D5)', style: { b: true, fmt: 'currency' } }
          }
        }
      ]
    },
    {
      id: 'tasks',
      name: 'To-do list',
      description: 'Tasks with an owner, a due date and a done mark.',
      sheets: [
        {
          name: 'Tasks',
          widths: [260, 130, 120, 90],
          cells: {
            A1: head('Task'), B1: head('Owner'), C1: head('Due'), D1: head('Done'),
            A2: { raw: 'Write the plan' }, B2: { raw: 'Ana' }, C2: { raw: '2026-12-15' }, D2: { raw: 'No' },
            A3: { raw: 'Call the supplier' }, B3: { raw: 'Ben' }, C3: { raw: '2026-12-16' }, D3: { raw: 'No' },
            A4: { raw: 'Send the invoice' }, B4: { raw: 'Ana' }, C4: { raw: '2026-12-18' }, D4: { raw: 'Yes' }
          }
        }
      ]
    },
    {
      id: 'invoice',
      name: 'Invoice',
      description: 'Bill-to details, line items with amounts, and a total.',
      sheets: [
        {
          name: 'Invoice',
          widths: [200, 80, 110, 120],
          cells: {
            A1: { raw: 'INVOICE', style: { b: true, size: 18 } },
            A3: bold('Bill to'),
            A4: { raw: 'Customer name' },
            A5: { raw: 'Street, city' },
            A7: head('Item'), B7: head('Qty'), C7: head('Price'), D7: head('Amount'),
            A8: { raw: 'Design work' }, B8: { raw: '10' }, C8: money(65), D8: amount('=B8*C8'),
            A9: { raw: 'Support' }, B9: { raw: '4' }, C9: money(90), D9: amount('=B9*C9'),
            A11: bold('Total'), D11: { raw: '=SUM(D8:D9)', style: { b: true, fmt: 'currency' } }
          }
        }
      ]
    },
    {
      id: 'grades',
      name: 'Grade book',
      description: 'Students with three test scores and the average of the three.',
      sheets: [
        {
          name: 'Grades',
          widths: [180, 90, 90, 90, 100],
          cells: {
            A1: head('Student'), B1: head('Test 1'), C1: head('Test 2'), D1: head('Test 3'), E1: head('Average'),
            A2: { raw: 'Ana' }, B2: { raw: '82' }, C2: { raw: '91' }, D2: { raw: '88' }, E2: { raw: '=AVERAGE(B2:D2)', style: { fmt: 'number' } },
            A3: { raw: 'Ben' }, B3: { raw: '70' }, C3: { raw: '65' }, D3: { raw: '78' }, E3: { raw: '=AVERAGE(B3:D3)', style: { fmt: 'number' } },
            A4: { raw: 'Cleo' }, B4: { raw: '95' }, C4: { raw: '89' }, D4: { raw: '92' }, E4: { raw: '=AVERAGE(B4:D4)', style: { fmt: 'number' } },
            A6: bold('Class average'), B6: { raw: '=AVERAGE(B2:B4)', style: { fmt: 'number' } }
          }
        }
      ]
    }
  ];
})(window);
