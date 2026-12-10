import React, { useMemo, useState } from 'react';
import { Logo, Icon } from './ui';
import { FORMULA_CATEGORIES, FORMULA_GUIDE, GUIDE_SAMPLE } from './formulaList.js';
import { readCSV, sheetFromUpload, fillFormulas, computeWorkbook, formatCell, allColumns } from './workbook.js';
import './workbook.css';

// A reference page: every function that works, with plain explanations and live examples.
export default function FormulaGuide() {
  const [q, setQ] = useState('');
  const sample = useMemo(() => { const s = sheetFromUpload(readCSV('Sample', GUIDE_SAMPLE)); return { sheets: [{ ...s, name: 'Sample' }] }; }, []);
  const values = useMemo(() => computeWorkbook(sample)[sample.sheets[0].id], [sample]);
  const run = f => fillFormulas(`{{${f}}}`, sample).replace(/<[^>]+>/g, '');
  const term = q.trim().toUpperCase();
  const common = Object.entries(FORMULA_GUIDE).filter(([name, [text]]) => !term || name.includes(term) || text.toUpperCase().includes(term));
  const cols = allColumns(sample.sheets[0]).slice(0, 5);
  return (
    <div className="wb-shell">
      <header className="wb-topbar"><Logo onClick={() => (location.hash = '/')} /><h1 className="wb-title static">Formula guide</h1></header>
      <main className="wb-page narrow wb-guide">
        <section className="wb-block">
          <h2>How formulas work</h2>
          <p>Start a cell with <code>=</code>, as in Excel. Row 1 is the header row, so data starts at row 2, and columns are lettered A, B, C. Use another sheet with its name, like <code>Targets!E2:E100</code>, or <code>'Visit log'!A:A</code> when the name has spaces.</p>
          <p>A <b>calculated column</b> holds one formula written for row 2, like <code>=F2/E2</code>, and fills down every row. In a <b>text block</b>, write <code>{'{{=SUM(Targets!F2:F500)}}'}</code> and add <code>| currency</code>, <code>| percent</code>, <code>| number</code> or <code>| date</code> to format the result. Dates such as <code>TODAY()</code> are numbers until you format them as dates.</p>
          <p>Each person’s formulas use only the rows they are allowed to see, so totals in their view are their own.</p>
        </section>
        <section className="wb-block">
          <h2>The sample sheet</h2>
          <p className="wb-muted">The examples below run on this sheet, named Sample.</p>
          <div className="wb-scroll"><table className="wb-table"><thead><tr><th />{cols.map((c, i) => <th key={c.id}>{String.fromCharCode(65 + i)}, {c.name}</th>)}</tr></thead><tbody>{values.map((r, i) => <tr key={i}><th scope="row">{i + 2}</th>{cols.map((c, j) => <td key={c.id} className={typeof r[j] === 'number' ? 'num' : ''}>{formatCell(r[j], c.format)}</td>)}</tr>)}</tbody></table></div>
        </section>
        <label className="wb-search wide"><Icon name="Search" size={16} /><input aria-label="Search functions" placeholder="Search functions, like SUM or lookup" value={q} onChange={e => setQ(e.target.value)} autoFocus /></label>
        <section className="wb-block">
          <h2>Most used</h2>
          <table className="wb-table wb-guide-table">
            <thead><tr><th scope="col">Function</th><th scope="col">What it does</th><th scope="col">Example</th><th scope="col">Result</th></tr></thead>
            <tbody>{common.map(([name, [text, example]]) => <tr key={name}><th scope="row"><code>{name}</code></th><td>{text}</td><td><code>{example}</code></td><td className="num">{run(example)}</td></tr>)}</tbody>
          </table>
          {!common.length && <p className="wb-empty">No common function matches. Check the full list below.</p>}
        </section>
        <section className="wb-block">
          <h2>Every function</h2>
          <p className="wb-muted">{FORMULA_CATEGORIES.reduce((a, c) => a + c.functions.length, 0)} functions work like their Excel versions. Functions that need the internet or another program are not available.</p>
          {FORMULA_CATEGORIES.map(c => { const list = c.functions.filter(f => !term || f.includes(term)); return list.length ? <div key={c.id} className="wb-fn-group"><h3>{c.name}</h3><p className="wb-fn-list">{list.map(f => <code key={f}>{f}</code>)}</p></div> : null; })}
        </section>
      </main>
    </div>
  );
}
