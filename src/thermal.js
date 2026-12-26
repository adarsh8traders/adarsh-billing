// 80 mm thermal receipt (72 mm print width) for TVS RP 3200 Lite and similar ESC/POS printers via the OS driver.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f2 = x => (Math.round((+x || 0) * 100) / 100).toFixed(2);
const bn = x => String(Math.round((+x || 0) * 100) / 100);
const qn = x => { const n = Math.round((+x || 0) * 100) / 100; return Number.isInteger(n) ? String(n) : n.toFixed(2) };
const dmy = s => s ? s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4) : '';

export function thermalHTML(i, co, x = {}) {
  const inter = !!+i.igst;
  const L = i.lines.map(l => ({ ...l, ...(x.load ? x.load(l) : { base: +l.q, bu: l.u, box: null }) }));
  const hasBox = L.some(l => l.box != null);
  const qty = L.reduce((s, l) => s + (+l.base || 0), 0), boxes = L.reduce((s, l) => s + (+l.box || 0), 0);
  const rate = l => (+l.base ? (+l.amt) / (+l.base) : +l.r);
  const bank = String(co.bank || '').split(/\n/).map(s => s.trim()).filter(Boolean);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bill ${esc(i.no)}</title><style>
@page{size:80mm 200mm;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#000}
body{width:72mm;margin:0 auto;padding:2mm 0 6mm;font:12px/1.3 Arial,Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.c{text-align:center}.r{text-align:right}.b{font-weight:700}
.big{font-size:17px;font-weight:700;line-height:1.15}
.s{font-size:11px}
hr{border:0;border-top:1px dashed #000;margin:4px 0}
hr.solid{border-top:1.5px solid #000}
.row{display:flex;justify-content:space-between;gap:6px}
.row>span:last-child{text-align:right;white-space:nowrap}
table{width:100%;border-collapse:collapse}
td,th{padding:1px 0;vertical-align:top}
th{font-size:11px;text-align:right;border-bottom:1px solid #000}
th:first-child{text-align:left}
td.n,th.n{text-align:right;white-space:nowrap}
.it td{padding-top:3px}
.ln td{border-bottom:1px solid #000;padding-bottom:4px}
.nm{font-weight:700;word-break:break-word}
.no{display:inline-block;min-width:17px;height:17px;line-height:17px;padding:0 3px;margin-right:5px;text-align:center;background:#000;color:#fff;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.tot{font-size:16px;font-weight:700}
.bx{font-size:13px;white-space:nowrap}
.box{border:1.5px solid #000;padding:3px 4px;margin-top:4px}
.gst{width:100%;border-collapse:collapse;table-layout:fixed}.gst th,.gst td{font-size:10.5px;padding:2px 1px;border-bottom:1px dotted #000;font-weight:400}.gst th{font-weight:700}.gst tr.b td{font-weight:700;border-top:1px solid #000}
</style></head><body>
<div class="row s"><span class="b">TAX INVOICE${i.x ? ' — CANCELLED' : ''}</span><span>Original for Recipient</span></div>
<hr class="solid">
<div class="c"><div class="big">${esc(co.name)}</div><div class="s">${esc(co.addr)}</div><div class="s">Mobile: ${esc(co.mobile)}</div><div class="s b">GSTIN: ${esc(co.gstin)}</div></div>
<hr class="solid">
<div class="row"><span>Invoice #: <b>${esc(i.no)}</b></span><span>Date: <b>${dmy(i.d)}</b></span></div>
<div class="row s"><span>Place of supply: ${esc(i.pos || co.state)}</span>${x.by ? `<span>Sales person: ${esc(x.by)}</span>` : '<span></span>'}</div>
${i.veh ? `<div class="s">Vehicle: ${esc(i.veh)}</div>` : ''}
<hr>
<div class="s">Customer details</div>
<div class="b">${esc(i.cn)}</div>
${i.ca ? `<div class="s">${esc(i.ca)}</div>` : ''}
${i.cm ? `<div class="s">Mobile: ${esc(i.cm)}</div>` : ''}
${x.route ? `<div class="s">Route: ${esc(x.route)}</div>` : ''}
${i.cg ? `<div class="s b">GSTIN: ${esc(i.cg)}</div>` : ''}
<hr class="solid">
<table><thead><tr>${hasBox ? '<th>Box</th>' : '<th></th>'}<th class="n">Qty</th><th class="n">Rate incl. GST</th><th class="n">Amount</th></tr></thead><tbody>
${L.map((l, k) => `<tr class="it"><td colspan="4" class="nm"><span class="no">${k + 1}</span>${esc(l.n)}</td></tr><tr${k < L.length - 1 ? ' class="ln"' : ''}><td class="${hasBox ? 'b bx' : 's'}">${l.box != null ? bn(l.box) + ' ' + esc(l.bxu) : ''}${+l.dis ? `<div class="s" style="font-weight:400">after disc ${f2(l.dis)}/${esc(l.u)}</div>` : ''}</td><td class="n b">${qn(l.base)} ${esc(l.bu)}</td><td class="n">${f2(rate(l))}</td><td class="n b">${f2(l.amt)}</td></tr>`).join('')}
</tbody></table>
<hr class="solid">
<div class="row"><span>Items / Qty</span><span>${i.lines.length} / ${qn(qty)}</span></div>
${hasBox ? `<div class="row b"><span>Total boxes to load</span><span>${bn(boxes)}</span></div>` : ''}
<div class="row"><span>Taxable value</span><span>${f2(i.taxable)}</span></div>
${inter ? `<div class="row"><span>IGST</span><span>${f2(i.igst)}</span></div>` : `<div class="row"><span>CGST</span><span>${f2(i.cgst)}</span></div><div class="row"><span>SGST</span><span>${f2(i.sgst)}</span></div>`}
<div class="row"><span>Round off</span><span>${f2(i.ro)}</span></div>
<div class="box"><div class="row tot"><span>Amount payable</span><span>₹ ${f2(i.total)}</span></div></div>
${(() => { const c = +i.cash || 0, u = +i.upi || 0, rc = +i.rcv || 0; if (!rc) return '<div class="row b"><span>Payment</span><span>CREDIT</span></div>'; const rows = c || u ? [c ? ['Cash', c] : null, u ? ['UPI', u] : null].filter(Boolean) : [[i.mode, rc]]; return rows.map(([m, v]) => `<div class="row"><span>Received (${esc(m)})</span><span>${f2(v)}</span></div>`).join('') + (i.total - rc > 0.5 ? `<div class="row b"><span>Credit</span><span>${f2(i.total - rc)}</span></div>` : '') })()}
<div class="s">Rupees ${esc(x.words || '')} only</div>
${(() => { const G = {}; i.lines.forEach(l => { const g = +l.g || 0, o = G[g] ??= { tv: 0, tx: 0 }; o.tv += +l.tv || 0; o.tx += +l.tx || 0 }); const ks = Object.keys(G).map(Number).sort((a, b) => a - b); if (!ks.length) return '';
  const tt = ks.reduce((t, g) => ({ tv: t.tv + G[g].tv, tx: t.tx + G[g].tx }), { tv: 0, tx: 0 });
  return `<hr><div class="s b">GST summary</div><table class="gst"><thead><tr><th>GST</th><th class="n">Taxable</th>${inter ? '<th class="n">IGST</th>' : '<th class="n">CGST</th><th class="n">SGST</th>'}<th class="n">Total</th></tr></thead><tbody>${ks.map(g => `<tr><td>${g}%</td><td class="n">${f2(G[g].tv)}</td>${inter ? `<td class="n">${f2(G[g].tx)}</td>` : `<td class="n">${f2(G[g].tx / 2)}</td><td class="n">${f2(G[g].tx / 2)}</td>`}<td class="n">${f2(G[g].tv + G[g].tx)}</td></tr>`).join('')}<tr class="b"><td>Total</td><td class="n">${f2(tt.tv)}</td>${inter ? `<td class="n">${f2(tt.tx)}</td>` : `<td class="n">${f2(tt.tx / 2)}</td><td class="n">${f2(tt.tx / 2)}</td>`}<td class="n">${f2(tt.tv + tt.tx)}</td></tr></tbody></table>` })()}
${bank.length ? `<hr><div class="s b">Bank details</div>${bank.map(b => `<div class="s">${esc(b)}</div>`).join('')}` : ''}
${i.note ? `<hr><div class="s">Notes: ${esc(i.note)}</div>` : ''}
${co.terms ? `<hr><div class="s">${esc(co.terms)}</div>` : ''}
<div style="height:12mm"></div>
<div class="r s">For ${esc(co.name)}</div>
<div class="r s">Authorised signature</div>
<div class="c s" style="margin-top:4mm">Thank you!</div>
</body></html>`;
}

export function printHTML(html, multi) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(f);
  const d = f.contentDocument; d.open(); d.write(html); d.close();
  const go = () => {
    try {
      // fit the page length to the bill so the roll doesn't feed blank paper
      const pgs = multi ? [...d.querySelectorAll('.pg')] : []; const hpx = pgs.length ? Math.max(...pgs.map(p => p.scrollHeight)) : d.documentElement.scrollHeight;
      const mm = Math.ceil(hpx * 25.4 / 96) + 4;
      const st = d.createElement('style'); st.textContent = `@page{size:80mm ${Math.max(60, mm)}mm;margin:0}`; d.head.appendChild(st);
      f.contentWindow.focus(); f.contentWindow.print();
    } finally { setTimeout(() => f.remove(), 3000) }
  };
  if (d.readyState === 'complete') setTimeout(go, 150); else f.onload = () => setTimeout(go, 150);
}
