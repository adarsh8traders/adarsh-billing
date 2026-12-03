// 80 mm thermal receipt (72 mm print width) for TVS RP 3200 Lite and similar ESC/POS printers via the OS driver.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f2 = x => (Math.round((+x || 0) * 100) / 100).toFixed(2);
const qn = x => { const n = Math.round((+x || 0) * 100) / 100; return Number.isInteger(n) ? String(n) : n.toFixed(2) };
const dmy = s => s ? s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4) : '';

export function thermalHTML(i, co, x = {}) {
  const inter = !!+i.igst;
  const rates = {}; i.lines.forEach(l => { const o = rates[l.g] ??= { tv: 0, tx: 0 }; o.tv += +l.tv; o.tx += +l.tx });
  const qty = i.lines.reduce((s, l) => s + (+l.q || 0), 0);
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
.nm{font-weight:700;word-break:break-word}
.tot{font-size:16px;font-weight:700}
.box{border:1.5px solid #000;padding:3px 4px;margin-top:4px}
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
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
${i.lines.map((l, k) => `<tr class="it"><td colspan="4" class="nm">${k + 1}. ${esc(l.n)}</td></tr><tr><td class="s">${+l.dis ? 'Disc ' + f2(l.dis) + '/unit · ' : ''}GST ${qn(l.g)}%</td><td class="n">${qn(l.q)} ${esc(l.u)}</td><td class="n">${f2(l.r)}</td><td class="n b">${f2(l.amt)}</td></tr>`).join('')}
</tbody></table>
<hr class="solid">
<div class="row"><span>Items / Qty</span><span>${i.lines.length} / ${qn(qty)}</span></div>
<div class="row"><span>Taxable value</span><span>${f2(i.taxable)}</span></div>
${inter ? `<div class="row"><span>IGST</span><span>${f2(i.igst)}</span></div>` : `<div class="row"><span>CGST</span><span>${f2(i.cgst)}</span></div><div class="row"><span>SGST</span><span>${f2(i.sgst)}</span></div>`}
<div class="row"><span>Round off</span><span>${f2(i.ro)}</span></div>
<div class="box"><div class="row tot"><span>Amount payable</span><span>₹ ${f2(i.total)}</span></div></div>
${+i.rcv ? `<div class="row"><span>Received (${esc(i.mode)})</span><span>${f2(i.rcv)}</span></div><div class="row"><span>Balance on this bill</span><span>${f2(i.total - i.rcv)}</span></div>` : ''}
${x.outstanding != null ? `<div class="row b"><span>Total outstanding</span><span>₹ ${f2(x.outstanding)}</span></div>` : ''}
<div class="s">Rupees ${esc(x.words || '')} only</div>
<hr>
<table class="s"><thead><tr><th>GST%</th><th class="n">Taxable</th>${inter ? '<th class="n">IGST</th>' : '<th class="n">CGST</th><th class="n">SGST</th>'}</tr></thead><tbody>
${Object.entries(rates).map(([g, o]) => `<tr><td>${qn(g)}%</td><td class="n">${f2(o.tv)}</td>${inter ? `<td class="n">${f2(o.tx)}</td>` : `<td class="n">${f2(o.tx / 2)}</td><td class="n">${f2(o.tx / 2)}</td>`}</tr>`).join('')}
</tbody></table>
${bank.length ? `<hr><div class="s b">Bank details</div>${bank.map(b => `<div class="s">${esc(b)}</div>`).join('')}` : ''}
${i.note ? `<hr><div class="s">Notes: ${esc(i.note)}</div>` : ''}
${co.terms ? `<hr><div class="s">${esc(co.terms)}</div>` : ''}
<div style="height:12mm"></div>
<div class="r s">For ${esc(co.name)}</div>
<div class="r s">Authorised signature</div>
<div class="c s" style="margin-top:4mm">Thank you!</div>
</body></html>`;
}

export function printHTML(html) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(f);
  const d = f.contentDocument; d.open(); d.write(html); d.close();
  const go = () => {
    try {
      // fit the page length to the bill so the roll doesn't feed blank paper
      const mm = Math.ceil(d.documentElement.scrollHeight * 25.4 / 96) + 4;
      const st = d.createElement('style'); st.textContent = `@page{size:80mm ${Math.max(60, mm)}mm;margin:0}`; d.head.appendChild(st);
      f.contentWindow.focus(); f.contentWindow.print();
    } finally { setTimeout(() => f.remove(), 3000) }
  };
  if (d.readyState === 'complete') setTimeout(go, 150); else f.onload = () => setTimeout(go, 150);
}
