import './style.css';
import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { thermalHTML, printHTML } from './thermal.js';
import { startTracking, stopTracking, lastFix, flush as flushGps } from './track.js';
import { otaReady, otaCheck, appBuild } from './ota.js';

const CLOUD = { url: 'https://nyuenbvsssujfyrrkdkc.supabase.co', key: 'sb_publishable_NiU6KcLWoSEhOd6s5Bkxnw_JJeV5RwC' };
// Disaster recovery: when the owner's backup PC is switched on, this device can point at it instead of the cloud.
const SRV = (() => { try { const o = JSON.parse(localStorage.getItem('ab_srv') || 'null'); if (o && /^https?:\/\//.test(o.url) && o.key) return o } catch (e) { } return CLOUD })();
const ON_DR = SRV !== CLOUD;
const SUPABASE_URL = SRV.url;
const SUPABASE_KEY = SRV.key;
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const NATIVE = Capacitor.isNativePlatform();

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const main = $('#main'), dlg = $('#dlg'), dbox = $('#dbox');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = x => Math.round((+x || 0) * 100) / 100;
const money = x => '₹' + r2(x).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rup = x => '₹' + Math.round(+x || 0).toLocaleString('en-IN');
const num = x => r2(x).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const pad = n => String(n).padStart(2, '0');
const ymd = t => t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
const today = () => ymd(new Date());
const addDays = (s, k) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + k)) };
const monthEnd = m => { const [y, mm] = m.split('-').map(Number); return ymd(new Date(y, mm, 0)) };
const dmy = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '';
const emailOf = m => `m${String(m).replace(/\D/g, '').slice(-10)}@adarsh-billing.app`;
const lsGet = k => { try { return JSON.parse(localStorage.getItem('ab_' + k) || 'null') } catch (e) { return null } };
const lsSet = (k, v) => { try { localStorage.setItem('ab_' + k, JSON.stringify(v)) } catch (e) { } };
const rawMsg = e => (e && (e.message || e.error_description || e.error)) || String(e);
const isNetErr = e => !navigator.onLine || /failed to fetch|fetch failed|networkerror|network request failed|load failed|timed? ?out|err_internet|err_network|aborted/i.test(rawMsg(e));
const isRetryable = e => isNetErr(e) || /jwt|token|not authenticated|401/i.test(rawMsg(e));
const errMsg = e => isNetErr(e) ? 'No internet connection' : rawMsg(e);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16) }));
const DEV = lsGet('device') || (() => { const d = uuid(); lsSet('device', d); return d })();
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2800) }

/* ---------- state ---------- */
const S = {
  session: null, me: null, co: null, staff: {}, items: {}, cust: {}, sup: {}, loaded: false, view: 'home', authView: 'login',
  day: today(), dayInv: null, todayInv: [], payM: today().slice(0, 7), pays: null, expM: today().slice(0, 7), exps: null, cnt: lsGet('cnt') || { kind: 'count', vals: {}, note: '' }, mg: { kind: 'items', keep: '', rem: {}, q: '' }, purM: today().slice(0, 7), purs: null,
  q: {}, ptab: 'cust', route: lsGet('route') || '', pf: 'all', icat: '', sort: 'name', cat: '', showOff: false, draft: lsGet('draft'), pdraft: lsGet('pdraft'),
  rep: { t: 'pl', from: today().slice(0, 8) + '01', to: today() }, repOut: '', lastMaster: 0, offline: !navigator.onLine, syncing: false, loggedOut: false
};
let busy = false, curInv = null;
const isOwner = () => S.me?.role === 'owner';
const staffName = id => (id && S.staff[id]?.name) || '';

/* ---------- data mapping ---------- */
const mItem = r => ({ id: String(r.id), n: r.name, hsn: r.hsn || '', g: +r.gst, u: r.unit, mrp: +r.mrp || 0, pp: +r.pp || 0, sp: +r.sp || 0, inc: r.inc ? 1 : 0, st: +r.stock || 0, cat: r.cat || '', on: r.active ? 1 : 0, so: +r.sort_order || 0, img: r.image_url || '', units: Array.isArray(r.units) ? r.units : [], ac: +r.avg_cost || 0, mi: r.merged_into || null, del: r.deleted ? 1 : 0 });
const mParty = r => ({ id: String(r.id), n: r.name, m: r.mobile || '', gst: r.gstin || '', a: r.addr || '', r: r.route || '', pos: r.pos || 'Karnataka', bal: +r.balance || 0, op: +r.opening || 0, opd: r.opening_date || '', sbal: r.saleson_balance, on: r.active && !r.deleted ? 1 : 0, del: r.deleted ? 1 : 0 });
const mInv = r => ({ id: r.id, no: r.no, seq: r.seq, d: r.date, cid: String(r.customer_id), cn: r.c_name, cg: r.c_gstin, ca: r.c_addr, cm: r.c_mobile, pos: r.pos, veh: r.vehicle, lines: (r.lines || []).map(l => ({ ...l, iid: String(l.item_id) })), taxable: +r.taxable, cgst: +r.cgst, sgst: +r.sgst, igst: +r.igst, ro: +r.round_off, total: +r.total, rcv: +r.received, cash: +r.cash || 0, upi: +r.upi || 0, mode: r.mode, note: r.note, x: r.cancelled, ds: r.dstatus || 'delivered', dAt: r.d_at, dBy: r.d_by, dCr: r.d_credit_by, dRet: r.d_returned, dOrig: r.d_orig_total, dNote: r.d_note, route: r.route, by: r.created_by, ts: r.created_at, so: r.stock_out !== false, ld: r.loaded_at || null, ldBy: r.loaded_by || null });

async function fetchAll(table, cols = '*', build = q => q) {
  const out = []; for (let from = 0; ; from += 1000) {
    const { data, error } = await build(sb.from(table).select(cols)).range(from, from + 999);
    if (error) throw error; out.push(...data); if (data.length < 1000) break;
  } return out;
}
async function loadMaster(force) {
  if (!force && Date.now() - S.lastMaster < 20000) return;
  try { await loadMasterNet() } catch (e) { if (isRetryable(e) && useCache()) { S.offline = true; return } throw e }
}
async function loadMasterNet() {
  const [co, st, it, cu, su, ca, ac] = await Promise.all([
    sb.from('company').select('*').eq('id', 1).single(),
    sb.from('staff').select('*'),
    fetchAll('items', '*', q => q.order('id')), fetchAll('customers', '*', q => q.order('id')), fetchAll('suppliers', '*', q => q.order('id')), sb.from('categories').select('*').order('sort_order'), sb.from('accounts').select('*').eq('active', true).order('sort')]);
  if (co.error) throw co.error;
  S.co = co.data; S.staff = Object.fromEntries((st.data || []).map(s => [s.id, s]));
  S.items = Object.fromEntries(it.map(r => [String(r.id), mItem(r)]));
  S.cust = Object.fromEntries(cu.map(r => [String(r.id), mParty(r)]));
  S.sup = Object.fromEntries(su.map(r => [String(r.id), mParty(r)]));
  S.cats = ca.error ? (S.cats || []) : ca.data;
  S.accts = ac?.error ? (S.accts || []) : (ac?.data || []);
  if (S.co.reset_at && lsGet('reset_at') !== S.co.reset_at) {   // owner started fresh: drop this device's old test data
    setPool([]); setOutbox([]); lsSet('draft', null); S.draft = blankBill(); lsSet('cnt', null); S.cnt = { kind: 'count', vals: {}, note: '' };
    Object.keys(localStorage).filter(k => /^ab_(aud_|gps_)/.test(k)).forEach(k => localStorage.removeItem(k));
    lsSet('reset_at', S.co.reset_at); S.todayInv = []; S.pays = []; S.inv = null;
  }
  S.lastMaster = Date.now(); S.offline = false;
  saveCache(); applyPending();
}
async function loadInv(day) { const { data, error } = await sb.from('invoices').select('*').eq('date', day).order('seq', { ascending: false }); if (error) throw error; return data.map(mInv) }
async function loadDay() { S.dayInv = await loadInv(S.day); if (S.day === today()) S.todayInv = S.dayInv }
async function loadToday() { S.todayInv = await loadInv(today()); if (S.day === today()) S.dayInv = S.todayInv }
async function loadPays() { const { data, error } = await sb.from('payments').select('*').gte('date', S.payM + '-01').lte('date', monthEnd(S.payM)).order('date', { ascending: false }).order('id', { ascending: false }); if (error) throw error; S.pays = data }
async function loadPurs() { const { data, error } = await sb.from('purchases').select('*').gte('date', S.purM + '-01').lte('date', monthEnd(S.purM)).order('date', { ascending: false }).order('id', { ascending: false }); if (error) throw error; S.purs = data }
async function refresh(what = []) {
  try {
    await loadMaster(what.includes('master'));
    const jobs = [];
    if (what.includes('today') || S.view === 'home' || S.view === 'parties') jobs.push(loadToday());
    if (what.includes('day') || S.view === 'bills') jobs.push(loadDay());
    if (what.includes('pay') || S.view === 'payments' || S.view === 'home' || S.view === 'parties') jobs.push(loadPays());
    if (what.includes('pur') || S.view === 'purchases') jobs.push(loadPurs());
    if (what.includes('exp') || S.view === 'expenses') jobs.push(loadExp());
    if (S.view === 'home' || S.view === 'audit' || what.includes('aud')) jobs.push(loadAudToday());
    if (S.view === 'stockcount') jobs.push(loadCounts());
    await Promise.all(jobs);
  } catch (e) { if (isRetryable(e)) S.offline = true; else toast('Could not load: ' + errMsg(e)) }
  rerender(); drawNav();
}

/* ---------- offline: cache, waiting list, sync ---------- */
const uid = () => S.me?.id || S.session?.user?.id || 'x';
const getOutbox = () => lsGet('outbox_' + uid()) || [];
const setOutbox = a => lsSet('outbox_' + uid(), a);
const getPool = () => lsGet('pool_' + uid()) || [];
const setPool = a => lsSet('pool_' + uid(), a);
function saveCache() { lsSet('cache_' + uid(), { co: S.co, staff: S.staff, items: S.items, cust: S.cust, sup: S.sup, cats: S.cats, at: Date.now() }) }
function useCache() {
  const c = lsGet('cache_' + uid()); if (!c || !c.co) return false;
  S.co = c.co; S.staff = c.staff || {}; S.items = c.items || {}; S.cust = c.cust || {}; S.sup = c.sup || {}; S.cats = c.cats || []; S.cacheAt = c.at;
  applyPending(); return true;
}
function applyPending() {
  for (const o of getOutbox()) {
    if (o.type === 'bill') { if (isCounterName(o.inv.cn)) for (const l of o.inv.lines) { const it = S.items[l.iid]; if (it) it.st = r2(it.st - l.q * (+l.f || 1)) } const c = S.cust[o.inv.cid]; if (c) c.bal = r2(c.bal + o.inv.total - (o.inv.rcv || 0)) }
    else if (o.type === 'pay') { const c = (o.p.kind === 'in' ? S.cust : S.sup)[String(o.p.party_id)]; if (c) c.bal = r2(c.bal - o.p.amount) }
  }
}
const pendingBills = day => getOutbox().filter(o => o.type === 'bill' && (!day || o.inv.d === day)).map(o => ({ ...o.inv, err: o.err })).reverse();
const pendingPays = () => getOutbox().filter(o => o.type === 'pay').map(o => ({ ...o.pay, err: o.err }));
async function topUpPool() {
  if (!navigator.onLine || !S.me) return;
  const { data, error } = await sb.rpc('reserve_numbers', { p_device: DEV, p_target: 15 }); if (error || !data) return;
  const used = new Set(getOutbox().filter(o => o.type === 'bill' && o.p.seq).map(o => o.p.seq));
  setPool(data.filter(n => !used.has(n.seq)));
}
async function syncNow() {
  if (S.syncing || !S.me || !navigator.onLine) return;
  S.syncing = true; drawNav(); let done = 0; const renum = [];
  try {
    await sb.auth.getSession();
    for (const o of getOutbox()) {
      const { data, error } = await sb.rpc(o.type === 'bill' ? 'create_invoice' : 'record_payment', { p: o.p });
      if (error) {
        if (isRetryable(error)) { S.offline = true; break }
        setOutbox(getOutbox().map(x => x.ref === o.ref ? { ...x, err: rawMsg(error) } : x)); continue;
      }
      setOutbox(getOutbox().filter(x => x.ref !== o.ref)); done++;
      if (o.type === 'bill' && data && o.p.lat != null) sb.rpc('set_bill_location', { p_id: data.id, p_lat: o.p.lat, p_lng: o.p.lng }).then(() => { }, () => { });
      if (o.type === 'bill' && data && data.no !== o.inv.no) renum.push(`${o.inv.no} → ${data.no}`);
    }
    if (done) { S.offline = false; S.lastMaster = 0; await loadMaster(true); await Promise.all([loadToday(), loadDay(), loadPays()]).catch(() => { }) }
    await topUpPool();
  } catch (e) { if (isRetryable(e)) S.offline = true }
  S.syncing = false; drawNav(); rerender();
  if (done) toast(`${done} offline ${done === 1 ? 'entry' : 'entries'} synced` + (renum.length ? ` · bill no. changed: ${renum.join(', ')}` : ''));
}
function discardPending(ref) {
  const o = getOutbox().find(x => x.ref === ref); if (!o) return;
  setOutbox(getOutbox().filter(x => x.ref !== ref));
  if (o.type === 'bill' && o.p.seq) setPool([{ seq: o.p.seq, no: o.inv.no }, ...getPool()].sort((a, b) => a.seq - b.seq));
  useCache();
}
function netPill() {
  const ob = getOutbox(), n = ob.length, bad = ob.filter(o => o.err).length;
  const [cls, txt] = S.syncing ? ['sync', 'Syncing…'] : (S.offline || !navigator.onLine) ? ['off', 'Offline' + (n ? ` · ${n} waiting` : '')] : n ? ['wait', `${n} waiting to sync`] : ['on', 'Online'];
  return `<button class="netpill ${cls}" data-act="syncnow" title="Tap to sync now">${txt}${bad ? ` · ${bad} problem${bad === 1 ? '' : 's'}` : ''}</button>`;
}
addEventListener('online', () => { S.offline = false; drawNav(); syncNow(); refresh() });
addEventListener('offline', () => { S.offline = true; drawNav() });
setInterval(() => { if (S.me && navigator.onLine && (getOutbox().length || S.offline)) { syncNow(); if (S.offline) refresh(['master']) } }, 45000);

/* ---------- navigation ---------- */
const ICON = { daybook: 'M5 3h11l3 3v15H5zM8 8h8M8 12h8M8 16h5', deliv: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7.5 19a1.8 1.8 0 1 0 0-.1M17.5 19a1.8 1.8 0 1 0 0-.1', home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z', bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', bills: 'M4 5h16M4 10h16M4 15h10M4 20h7', parties: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0 0-6M22 20c0-3-2-5-5-5', items: 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10', more: 'M5 12h.01M12 12h.01M19 12h.01' };
const NAV = [['home', 'Home'], ['bill', 'New bill'], ['bills', 'Bills'], ['parties', 'Parties'], ['items', 'Items'], ['more', 'More']];
const can = p => isOwner() || (S.me?.perms || []).includes(p);
const isDelivery = () => S.me?.role === 'delivery';
const navList = () => isDelivery() ? [['deliv', 'Deliveries'], ['daybook', 'Day book'], ['more', 'More']] : [...NAV.slice(0, 3), ['deliv', 'Deliveries'], ...NAV.slice(3)];
const DELIV_OK = ['deliv', 'daybook', 'dbhist', 'more'];
const MORE = ['itemhist', 'bank', 'audit', 'dbhist', 'payments', 'purchases', 'purchase', 'reports', 'company', 'staff', 'expenses', 'stockcount', 'merge', 'track'];
function drawNav() {
  const n = $('#nav'); if (!S.me) { n.innerHTML = ''; n.style.display = 'none'; return } n.style.display = '';
  n.innerHTML = '<div class="brand">' + esc(S.co?.name || 'Billing') + '<small>Billing</small></div>' + netPill() + navList().map(([k, l]) => `<button data-go="${k}" class="${S.view === k || (k === 'more' && MORE.includes(S.view)) ? 'on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${k === 'more' ? 3 : 1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[k]}"/></svg>${l}</button>`).join('') + `<div class="who">Signed in as ${esc(S.me.name)}</div>`;
}
function freshBank(v) { if (v === 'bank' && S.bk) { S.bk.bal = null; if (!S.bk.custom) { S.bk.d = today(); S.bk.to = today() } } }   // Banking always shows the latest money
function go(v) { freshBank(v); if (location.hash !== '#' + v) history.pushState(null, '', '#' + v); S.view = v; render(); window.scrollTo(0, 0); refresh() }
function back() { if (history.length > 1 && S.view !== 'home') history.back(); else go('home') }
addEventListener('hashchange', () => { const v = location.hash.slice(1) || 'home'; if (!dlg.hidden) closeDlgQuiet(); if (v !== S.view && VIEWS[v]) { freshBank(v); S.view = v; render(); refresh() } });

/* ---------- render ---------- */
function render() {
  drawNav();
  const a = document.activeElement, fid = a && a.id && main.contains(a) ? a.id : null, ss = fid && a.selectionStart;
  if (!S.session || !S.me) { main.innerHTML = vAuth(); return }
  if (!S.loaded) { main.innerHTML = '<p class="sub">Opening your books…</p>'; return }
  if (!S.co.imported_at && isOwner()) { main.innerHTML = vImport(); return }
  if (isDelivery() && !DELIV_OK.includes(S.view)) S.view = 'deliv';
  const v = VIEWS[S.view] ? S.view : 'home';
  main.innerHTML = (v === 'home' ? '' : `<div class="topbar"><button class="tback" data-act="back" aria-label="Back"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button><span class="tt">${esc(TITLES[v] || '')}</span>${netPill()}${whoBadge()}</div>`) + (S.me ? `<div class="whotop">${!isDelivery() ? '<button class="btn sm p dayend" data-act="dayend">🌙 Day end</button>' : ''}${whoBadge()}</div>` : '') + VIEWS[v]();
  if (S.view === 'bill' || S.view === 'purchase' || S.view === 'cart') updTotals();
  if (S.view === 'track') drawTrackMap().catch(() => { });
  if (S.view === 'home') auditPopup();
  if (S.view === 'daybook' && isOwner() && S.db?.calc) loadDbList().catch(() => { });
  if (fid) { const e = document.getElementById(fid); if (e) { e.focus(); try { if (ss != null) e.setSelectionRange(ss, ss) } catch (x) { } } }
}
let rq = 0; function rerender() { if (!dlg.hidden || ['bill', 'purchase', 'sale', 'cart', 'stockcount', 'merge', 'daybook', 'deliv', 'audit', 'dbhist', 'itemhist'].includes(S.view)) return; cancelAnimationFrame(rq); rq = requestAnimationFrame(render) }

/* ---------- auth ---------- */
function vAuth() {
  if (S.authView === 'setup') return `<div class="login"><h1>Set up owner account</h1><p class="sub">One time only. Use the setup code Claude gave you.</p>
<form id="setupf" class="sheet" style="display:grid;gap:12px"><label class="f">Your name<input name="name" required autocomplete="name"></label><label class="f">Mobile number<input name="mobile" inputmode="numeric" required autocomplete="tel"></label><label class="f">Choose a password (6+ characters)<input name="password" type="password" minlength="6" required autocomplete="new-password"></label><label class="f">Setup code<input name="code" required style="text-transform:uppercase"></label><button class="btn p">Create owner account</button><p class="err" id="aerr"></p><button type="button" class="linkbtn" data-act="authv" data-k="login">Back to login</button></form></div>`;
  return `<div class="login"><h1>Adarsh Billing</h1><p class="sub">Log in with your mobile number.</p>
<form id="loginf" class="sheet" style="display:grid;gap:12px"><label class="f">Mobile number<input name="mobile" inputmode="numeric" required autocomplete="username"></label><label class="f">Password<input name="password" type="password" required autocomplete="current-password"></label><button class="btn p" id="loginb">Log in</button><p class="err" id="aerr"></p><button type="button" class="linkbtn" data-act="authv" data-k="setup">First time? Set up the owner account</button><button type="button" class="linkbtn" data-act="srvcheck">${ON_DR ? 'On BACKUP server · check' : 'Server: main · check for backup'}</button></form></div>`;
}
async function afterLogin() {
  let { data: me, error } = await sb.from('staff').select('*').eq('id', S.session.user.id).maybeSingle();
  if (error && isRetryable(error)) { const last = lsGet('lastme'); if (last && last.id === S.session.user.id) { me = last; error = null; S.offline = true } }
  if (!error && me) lsSet('lastme', me);
  if (error || !me || !me.active) { S.me = null; await sb.auth.signOut(); S.session = null; render(); const e = $('#aerr'); if (e) e.textContent = 'This account is switched off or not set up. Ask the owner.'; return }
  S.me = me; render();
  startTracking({ uid: me.id, url: SUPABASE_URL, key: SUPABASE_KEY, device: DEV, token: async () => (await sb.auth.getSession()).data.session?.access_token, onDenied: () => toast('Location is off — allow location "all the time" for Adarsh Billing in phone settings') });
  try { await loadMaster(true); S.loaded = true; const h = location.hash.slice(1); if (VIEWS[h]) S.view = h; render(); refresh(['today', 'pay']); syncNow() } catch (e) { main.innerHTML = `<p class="sub">Could not open your books: ${esc(errMsg(e))}</p>` }
}

/* ---------- import ---------- */
function vImport() {
  return `<h1>Welcome — let's set up your books</h1><p class="sub">Choose the starting-data file Claude sent you (adarsh-start-data.json). It has your items, customers and suppliers from SalesOn. This runs once.</p>
<div class="sheet"><p>Customer and supplier balances start at <b>₹0</b>, because SalesOn's balances don't include payments received. The SalesOn figure is kept on each party for reference. Enter real balances from your ledger under Parties → Edit.</p>
<label class="f">Starting-data file<input type="file" id="seedf" accept=".json,application/json"></label><p class="mut" id="impm"></p></div>`;
}
async function importSeed(file) {
  const m = $('#impm'); m.textContent = 'Reading file…';
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.items) || !Array.isArray(d.customers)) throw new Error('This is not the starting-data file');
    const p = { items: d.items.map(i => ({ ...i, act: i.on })), customers: d.customers, suppliers: d.suppliers || [] };
    m.textContent = `Saving ${p.items.length} items, ${p.customers.length} customers, ${p.suppliers.length} suppliers…`;
    const { error } = await sb.rpc('import_seed', { p }); if (error) throw error;
    if (d.company) { const c = d.company; await sb.from('company').update({ name: c.name, gstin: c.gstin, addr: c.addr, state: c.state || 'Karnataka', mobile: c.mobile, email: c.email, terms: c.terms }).eq('id', 1) }
    await loadMaster(true); toast('Your books are ready'); go('home');
  } catch (e) { m.textContent = 'Could not import: ' + errMsg(e) }
}

/* ---------- maths ---------- */
function isInter(pos) { return String(pos || S.co?.state || 'Karnataka').trim().toLowerCase() !== String(S.co?.state || 'Karnataka').trim().toLowerCase() }
function calc(d) {
  const inter = isInter(d.pos); let taxable = 0, tax = 0;
  const lines = (d.lines || []).map(l => { const q = +l.q || 0, r = +l.r || 0, dis = +l.dis || 0, g = +l.g || 0; const net = q * (r - dis); const tv = l.inc ? net / (1 + g / 100) : net; const tx = tv * g / 100; taxable += tv; tax += tx; return { ...l, q, r, dis, g, tv: r2(tv), tx: r2(tx), amt: r2(tv + tx) } });
  const exact = taxable + tax, total = Math.round(exact);
  return { lines, inter, taxable: r2(taxable), tax: r2(tax), cgst: inter ? 0 : r2(tax / 2), sgst: inter ? 0 : r2(tax / 2), igst: inter ? r2(tax) : 0, ro: r2(total - exact), total };
}
function words(n) {
  n = Math.round(n); if (!n) return 'Zero'; const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'], b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : ''), three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
  let s = ''; const cr = Math.floor(n / 1e7); n %= 1e7; const l = Math.floor(n / 1e5); n %= 1e5; const t = Math.floor(n / 1e3); n %= 1e3;
  if (cr) s += three(cr) + ' Crore '; if (l) s += two(l) + ' Lakh '; if (t) s += two(t) + ' Thousand '; if (n) s += three(n); return s.trim()
}

/* ---------- home ---------- */
const TICON = {
  bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  parties: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><circle cx="17.5" cy="9" r="2.4"/><path d="M16 14c3 0 5 1.8 5 4.5"/>',
  items: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  bills: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  payments: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/><circle cx="16" cy="14.5" r="1.6"/>',
  purchases: '<path d="M3 7h12v10H3zM15 10h4l2 3v4h-6"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
  reports: '<path d="M5 20V10M10 20V4M15 20v-7M20 20v-11"/>',
  audit: '<path d="M9 4h6v3H9zM6 5h3M15 5h3v16H6V5"/><path d="M9 12l2 2 4-4"/>',
  daybook: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  deliv: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7.5" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/>',
  expenses: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 11h6M12 11c2 0 2 4 0 4h-2l3 3"/>',
  more: '<circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/>'
};
const tile = (v, l) => `<button class="tile" data-go="${v}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${TICON[v]}</svg><span>${l}</span></button>`;
const allRoutes = () => [...new Set(Object.values(S.cust).map(c => c.r).filter(Boolean))].sort();
function routeSelect(id) { return combo(id, allRoutes(), S.route, 'All routes') }
// searchable dropdown: type a few letters, tap to pick; empty = "all"
function combo(id, opts, val, allLabel) {
  COMBO[id] = opts;
  return `<div class="combo rsel"><input id="${id}" data-combo="${id}" value="${esc(val || '')}" placeholder="${esc(allLabel)}" autocomplete="off" aria-label="${esc(allLabel)}">${val ? `<button class="cx" data-act="combopick" data-id="${id}" data-v="" aria-label="Clear">×</button>` : '<span class="cv">▾</span>'}<div class="res" id="${id}_r"></div></div>`;
}
const COMBO = {};
function comboList(id, q) {
  const box = document.getElementById(id + '_r'); if (!box) return; q = (q || '').toLowerCase().trim();
  const ws = q.split(/\s+/).filter(Boolean), hits = (COMBO[id] || []).filter(o => ws.every(w => o.toLowerCase().includes(w))).slice(0, 60);
  box.innerHTML = `<button data-act="combopick" data-id="${id}" data-v=""><span class="mut">${esc(document.getElementById(id)?.placeholder || 'All')}</span></button>` + hits.map(o => `<button data-act="combopick" data-id="${id}" data-v="${esc(o)}">${esc(o)}</button>`).join('') + (hits.length ? '' : '<p class="mut" style="padding:8px 12px;margin:0">No match</p>');
  box.classList.add('open');
}
function custCombo(c) {                 // searchable shop picker for bill edit
  const L = S._cmap = {}; Object.values(S.cust).filter(x => x.on !== 0 || x.id === c.id).forEach(x => { L[x.n + (x.r ? ' · ' + x.r : '')] = x.id });
  return combo('ecust', Object.keys(L).sort(), c.n + (c.r ? ' · ' + c.r : ''), 'Type shop name');
}
function comboPick(id, v) {
  if (id === 'ecust') { if (v && S._cmap?.[v] && S.edraft) S.edraft.cid = String(S._cmap[v]); return render() }
  if (id === 'hroute' || id === 'proute') { S.route = v; lsSet('route', v) }
  else if (id === 'dvr') S.dv.route = v;
  render();
}
function vHome() {
  const inv = [...pendingBills(today()), ...(S.todayInv || [])].filter(i => !i.x), sales = inv.reduce((s, i) => s + i.total, 0);
  const col = [...pendingPays(), ...(S.pays || [])].filter(p => p.date === today() && p.kind === 'in').reduce((s, p) => s + +p.amount, 0);
  const probs = getOutbox().filter(o => o.err).length;
  const out = Object.values(S.cust).reduce((s, c) => s + (!c.del && c.bal > 0 ? c.bal : 0), 0);
  const low = Object.values(S.items).filter(i => i.on && i.st <= 0).length;
  const mob = `<div class="mhome"><div class="hero"><div class="row" style="justify-content:space-between;flex-wrap:nowrap">${routeSelect('hroute')}${netPill()}${whoBadge()}</div><b class="hname">${esc(S.co.name)}</b><span class="haddr">${esc(S.co.addr)}</span><span class="hwho">Signed in as ${esc(S.me.name)} · location recorded while logged in</span></div>
${auditBanner('m')}<div class="kpi"><button data-go="payments"><span>Payments today</span><b>${rup(col)}</b></button><button data-go="bills"><span>Sales today</span><b>${rup(sales)}</b><small>${inv.length} bill${inv.length === 1 ? '' : 's'}</small></button></div>
${probs ? `<div class="sheet" style="border-color:var(--red);margin:0 14px 12px"><b class="due">${probs} offline ${probs === 1 ? 'entry' : 'entries'} could not be saved</b><p class="mut" style="margin:4px 0 0">Open the item marked "Problem" to fix or discard it.</p></div>` : ''}
<div class="tiles"><button class="tile" data-act="newsale"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${TICON.bill}</svg><span>New sale</span></button>${tile('parties', 'Parties')}${tile('items', 'Items')}${tile('bills', 'Bills')}${tile('payments', 'Payments')}${tile('purchases', 'Purchases')}${tile('deliv', 'Deliveries')}${tile('daybook', 'Day book')}${tile('audit', 'Audit')}${tile('expenses', 'Expenses')}${tile('reports', 'Reports')}${tile('more', 'More')}</div>
${inv.length ? `<div class="sheet" style="margin:4px 14px 14px"><h2>Today's bills</h2><div class="list">${inv.slice(0, 5).map(rowInv).join('')}</div></div>` : ''}</div>`;
  return mob + `<div class="dhome"><h1>${esc(S.co.name)}</h1><p class="sub">${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
${auditBanner('d')}<div class="stats"><div class="stat big"><b>${rup(sales)}</b><span>Sales today · ${inv.length} bill${inv.length === 1 ? '' : 's'}</span></div><div class="stat"><b>${rup(col)}</b><span>Collected today</span></div><div class="stat"><b>${rup(out)}</b><span>Total due from customers</span></div><div class="stat"><b>${low}</b><span>Active items out of stock</span></div></div>
${probs ? `<div class="sheet" style="border-color:var(--red)"><b class="due">${probs} offline ${probs === 1 ? 'entry' : 'entries'} could not be saved</b><p class="mut" style="margin:4px 0 0">Open the bill or payment marked "Problem" to see why, then fix or discard it.</p></div>` : ''}${S.offline && S.cacheAt ? `<p class="mut">Working offline · stock and balances as of ${new Date(S.cacheAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} plus your offline entries.</p>` : ''}
<div class="row" style="margin-bottom:14px"><button class="btn p" data-go="bill">+ New bill</button><button class="btn" data-act="newpay" data-k="in">Receive payment</button><button class="btn" data-go="purchase">+ Purchase entry</button></div>
<div class="sheet"><h2>Today's bills</h2>${inv.length ? '<div class="list">' + inv.slice(0, 8).map(rowInv).join('') + '</div>' + (inv.length > 8 ? '<button class="btn sm" data-go="bills" style="margin-top:10px">See all ' + inv.length + '</button>' : '') : '<p class="empty">No bills yet today.</p>'}</div></div>`
}
const rowInv = i => `<button class="it" data-act="openinv" data-id="${esc(i.id)}"><span class="t"><b>${esc(i.cn)}${i.x ? '<span class="tag x">Cancelled</span>' : ''}${i.pending ? (i.err ? '<span class="tag x">Problem</span>' : '<span class="tag">Waiting to sync</span>') : ''}</b><small>${esc(i.no)} · ${i.lines.length} item${i.lines.length === 1 ? '' : 's'}${i.rcv ? ' · paid ' + rup(i.rcv) : ''}${i.by ? ' · by ' + esc(staffName(i.by)) : ''}</small></span><span class="amt">${rup(i.total)}</span></button>`;
const findInv = id => [...pendingBills(), ...(S.dayInv || []), ...(S.todayInv || []), ...(S._led || []).map(r => r.inv).filter(Boolean)].find(i => i.id == id);

/* ---------- bill & purchase forms ---------- */
const blankBill = () => ({ d: today(), cid: '', veh: '', lines: [], cash: '', upi: '', note: '' });
const payOf = d => { const cash = Math.max(0, r2(+d.cash || 0)), upi = Math.max(0, r2(+d.upi || 0)); return { cash, upi, rcv: r2(cash + upi), mode: cash && upi ? 'Cash + UPI' : upi ? 'UPI' : cash ? 'Cash' : 'Credit' } };
const payBlocks = (d, attr) => `<div class="payblk"><label class="pb"><span>Cash ₹</span><input id="pcash" ${attr}="cash" value="${esc(d.cash ?? '')}" inputmode="decimal" placeholder="0" aria-label="Cash received"></label><label class="pb"><span>UPI ₹</span><input id="pupi" ${attr}="upi" value="${esc(d.upi ?? '')}" inputmode="decimal" placeholder="0" aria-label="UPI received"></label></div><p class="mut payhint" id="payhint"></p>`;
const blankPur = () => ({ d: today(), sid: '', billno: '', lines: [], note: '' });
const partyOf = (kind, id) => (kind === 'sup' ? S.sup : S.cust)[id];
function vBill() {
  const d = S.draft || (S.draft = blankBill()); const c = S.cust[d.cid];
  return `<h1>New bill</h1><p class="sub">Next bill no. <b>${esc((S.co.prefix || '') + (S.co.next_no || 1))}</b> · number is given when you save</p>
<div class="sheet ruled"><div class="grid2" style="margin-bottom:12px">
  <div>${c ? pickedChip('cust', c) : `<label class="f">Customer<div class="drop"><input id="cq" placeholder="Search shop name or mobile" autocomplete="off" data-search="cust"><div class="res" id="cqr"></div></div></label><div class="row" style="margin-top:6px">${counterChips()}<button class="btn sm" data-act="editparty" data-kind="cust">+ New customer</button></div>`}</div>
  <div class="row"><label class="f grow">Date<input type="date" id="bd" value="${esc(d.d)}" data-bf="d"></label><label class="f grow">Vehicle no.<input id="bveh" value="${esc(d.veh)}" data-bf="veh" placeholder="Optional"></label></div></div>
 ${linesTable(d, 'bill')}
 <label class="f drop" style="margin-top:10px">Add item<input id="iq" placeholder="Type item name, then Enter" autocomplete="off" data-search="item"><div class="res" id="iqr"></div></label>${browser()}</div>
<div class="sheet"><div class="grid2"><div><span class="flabel">Payment received (leave empty for credit)</span>${payBlocks(d, 'data-bf')}<label class="f" style="margin-top:10px">Note on bill<input id="bnote" value="${esc(d.note)}" data-bf="note" placeholder="Optional"></label></div>
<div id="tots"></div></div>
<div class="row" style="margin-top:14px;justify-content:flex-end">${NATIVE ? '' : `<label class="row mut" style="gap:6px;margin-right:auto"><input type="checkbox" id="autoprint" ${lsGet('autoprint') ? 'checked' : ''} style="width:20px;min-height:20px"> Print on thermal printer after saving</label>`}<button class="btn" data-act="clearbill">Clear</button><button class="btn p" data-act="savebill" id="sbb">Save bill</button></div></div>`
}
function vPurchase() {
  const d = S.pdraft || (S.pdraft = blankPur()); const s = S.sup[d.sid];
  return `<h1>${d.editId ? 'Edit purchase' : 'Purchase entry'}</h1><p class="sub">${d.editId ? 'Change anything and press Update — stock and the supplier balance are corrected.' : 'Stock goes up and the purchase rate is updated on each item.'}</p>
<div class="sheet ruled"><div class="grid2" style="margin-bottom:12px">
 <div>${s ? pickedChip('sup', s) : `<label class="f">Supplier<div class="drop"><input id="sq" placeholder="Search supplier" autocomplete="off" data-search="sup"><div class="res" id="sqr"></div></div></label><div class="row" style="margin-top:6px"><button class="btn sm" data-act="editparty" data-kind="sup">+ New supplier</button></div>`}</div>
 <div class="row"><label class="f grow">Date<input type="date" id="pd" value="${esc(d.d)}" data-pf="d"></label><label class="f grow">Supplier bill no.<input id="pbn" value="${esc(d.billno)}" data-pf="billno"></label></div></div>
 ${linesTable(d, 'pur')}
 <label class="f drop" style="margin-top:10px">Add item<input id="iq" placeholder="Type item name, then Enter" autocomplete="off" data-search="item"><div class="res" id="iqr"></div></label>${browser()}</div>
<div class="sheet"><div class="grid2"><label class="f">Note<input id="pnote" value="${esc(d.note)}" data-pf="note"></label><div id="tots"></div></div>
<div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn" data-act="clearpur">${d.editId ? 'Cancel edit' : 'Clear'}</button><button class="btn p" data-act="savepur" id="spb">${d.editId ? 'Update purchase' : 'Save purchase'}</button></div></div>`
}
function counterChips() { return Object.values(S.cust).filter(c => /counter|cash/i.test(c.n)).slice(0, 3).map(c => `<button class="btn sm" data-act="pick" data-kind="cust" data-id="${esc(c.id)}">${esc(c.n)}</button>`).join('') }
function pickedChip(kind, c) { return `<div class="chip" id="chip"><div><b>${esc(c.n)}</b><div class="mut">${esc([c.r, c.m, c.gst && ('GSTIN ' + c.gst)].filter(Boolean).join(' · '))}</div><div class="mut">${kind === 'sup' ? 'You owe' : 'Balance due'}: <b class="${c.bal > 0 ? 'due' : ''}">${money(c.bal || 0)}</b></div></div><button class="btn sm" data-act="unpick" data-kind="${kind}">Change</button></div>` }
function linesTable(d, mode) {
  if (!d.lines.length) return '<p class="empty">No items yet — search below to add.</p>';
  return `<div class="scroll"><table class="lines stack"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">${mode === 'pur' ? 'Rate (excl. GST)' : 'Rate'}</th>${mode === 'pur' ? '' : '<th class="n">Disc/unit</th>'}<th class="n">GST</th><th class="n">Amount</th><th></th></tr></thead><tbody>${d.lines.map((l, i) => { const it = S.items[l.iid]; const bc = mode === 'bill' ? belowCost(l) : 0; const warn = (mode === 'bill' && it && (+l.q || 0) * (+l.f || 1) > it.st ? `<small class="due"> · stock ${num(it.st)} ${esc(it.u)}</small>` : '') + (bc ? `<br><small class="due">Below cost (₹${num(bc)}/${esc(l.u)})</small>` : ''); return `<tr><td class="nm"><b style="font-weight:500">${esc(l.n)}</b><br><small class="mut">${unitSel(l, i)}${l.mrp ? ' · MRP ' + num(l.mrp) : ''}${mode === 'bill' && l.inc ? ' · rate incl. GST' : ''}</small>${warn}</td><td class="n"><input inputmode="decimal" id="lq${i}" data-li="${i}" data-lf="q" value="${esc(l.q)}" style="max-width:80px"></td><td class="n"><input inputmode="decimal" id="lr${i}" data-li="${i}" data-lf="r" value="${esc(l.r)}" style="max-width:100px"></td>${mode === 'pur' ? '' : `<td class="n"><input inputmode="decimal" id="ld${i}" data-li="${i}" data-lf="dis" value="${esc(l.dis || '')}" placeholder="0" style="max-width:80px"></td>`}<td class="n">${num(l.g)}%</td><td class="n" id="la${i}"></td><td><button class="x" data-act="rmline" data-i="${i}" aria-label="Remove">×</button></td></tr>` }).join('')}</tbody></table></div>`
}
const curDraft = () => { const d = S.view === 'purchase' ? S.pdraft : (S.view === 'sale' || S.view === 'cart') && S.editInv ? S.edraft : S.draft; if (d && d !== S.edraft && !d.dset && d.d && d.d < today()) d.d = today(); return d };
function draftPos() { const d = curDraft(); const p = S.view === 'purchase' ? S.sup[d.sid] : S.cust[d.cid]; return p?.pos }
function whoBadge() { return S.me ? `<span class="uname" title="Logged in user">${esc(S.me.name)}</span>` : '' }
function updTotals() {
  const d = curDraft(); if (!d) return; const t = calc({ lines: d.lines, pos: draftPos() });
  t.lines.forEach((l, i) => { const e = document.getElementById('la' + i); if (e) e.textContent = money(l.amt) });
  const el = $('#tots'); const ph = $('#payhint'); if (ph && S.view !== 'purchase') { const pp = payOf(d); ph.innerHTML = pp.rcv ? (pp.rcv >= t.total ? `<b>${esc(pp.mode)}</b> · fully paid` : `<b>${esc(pp.mode)}</b> ${money(pp.rcv)} · <span class="due">${money(t.total - pp.rcv)} on credit</span>`) : '<b>Credit</b> · nothing received'; if (pp.rcv > t.total) ph.innerHTML = `<span class="due">Received ${money(pp.rcv)} is more than the bill ${money(t.total)}</span>` } if (!el) return; const rcv = S.view === 'bill' ? payOf(d).rcv : 0;
  el.innerHTML = `<div class="tot"><div>Taxable value</div><div>${money(t.taxable)}</div>${t.inter ? `<div>IGST</div><div>${money(t.igst)}</div>` : `<div>CGST</div><div>${money(t.cgst)}</div><div>SGST</div><div>${money(t.sgst)}</div>`}<div>Round off</div><div>${money(t.ro)}</div></div><div class="grand"><span>Total</span>${money(t.total)}</div>${rcv ? `<p class="mut" style="text-align:right;margin:6px 0 0">Balance on this bill: ${money(t.total - rcv)}</p>` : ''}`;
  if (S.view === 'bill') lsSet('draft', S.draft); else lsSet('pdraft', S.pdraft);
}
/* ---------- category order (set by owner, same for all staff) ---------- */
function catNames() {
  const used = new Set(Object.values(S.items).filter(i => i.on !== 0).map(i => i.cat || ''));
  const ordered = (S.cats || []).map(c => c.name).filter(n => used.has(n));
  const rest = [...used].filter(n => n && !ordered.includes(n)).sort();
  return [...ordered, ...rest, ...(used.has('') ? [''] : [])];
}
function itemCmp(a, b) {
  const m = S._catm && S._catmFor === S.cats ? S._catm : (S._catmFor = S.cats, S._catm = Object.fromEntries(catNames().map((n, k) => [n, k])));
  return (m[a.cat || ''] ?? 999) - (m[b.cat || ''] ?? 999) || (a.so || 0) - (b.so || 0) || a.n.localeCompare(b.n);
}
const catLabel = c => c || 'Other';
function browser() {
  const cats = catNames(); if (!cats.length) return '';
  let sel = S.bcat ?? lsGet('bcat'); if (!cats.includes(sel)) sel = cats[0];
  const pur = S.view === 'purchase', d = curDraft();
  const items = Object.values(S.items).filter(i => i.on !== 0 && (i.cat || '') === sel).sort(itemCmp);
  const inBill = c => d.lines.filter(l => (S.items[l.iid]?.cat || '') === c).length;
  return `<div class="browse"><div class="row" style="justify-content:space-between;margin:14px 0 8px"><b>Browse by category</b>${isOwner() ? '<button class="btn sm" data-act="arrange">Arrange order</button>' : ''}</div>
<div class="cchips">${cats.map(c => { const n = inBill(c); return `<button class="cchip ${c === sel ? 'on' : ''}" data-act="bcat" data-k="${esc(c)}">${esc(catLabel(c))}${n ? `<span class="cnt">${n}</span>` : ''}</button>` }).join('')}</div>
<div class="blist">${items.map(i => { const l = d.lines.find(x => x.iid === i.id); const q = l ? l.q : ''; return `<div class="brow ${q ? 'has' : ''}">${thumb(i)}<div class="t"><b>${esc(i.n)}</b><small class="${i.st <= 0 ? 'due' : 'mut'}">Stock ${stockTxt(i)} · ${unitsOf(i).map(x => money(pur ? r2(i.pp * x.f) : x.sp) + '/' + esc(x.u)).join(' · ')}</small>${unitsOf(i).length > 1 ? '<br>' + unitSeg(i, l ? l.u : ((S.su || {})[i.id] || i.u), `data-act="sunit" data-id="${esc(i.id)}"`) : ''}</div><div class="step"><button type="button" data-act="bstep" data-id="${esc(i.id)}" data-d="-1" aria-label="Less">−</button><input id="bq_${esc(i.id)}" data-bqid="${esc(i.id)}" value="${esc(q)}" inputmode="decimal" placeholder="0" aria-label="Quantity of ${esc(i.n)}"><button type="button" data-act="bstep" data-id="${esc(i.id)}" data-d="1" aria-label="More">+</button></div></div>` }).join('') || '<p class="empty">No items in this category.</p>'}</div></div>`;
}
/* ---------- units and cost ---------- */
const costOf = it => (it && (it.ac || it.pp)) || 0;                 // cost per base unit, excl. GST
function unitsOf(it) { return [{ u: it.u, f: 1, sp: it.sp }, ...(it.units || []).filter(x => x && x.u && +x.f > 0).map(x => ({ u: String(x.u).toUpperCase(), f: +x.f, sp: +x.sp || r2(it.sp * x.f) }))] }
const unitDef = (it, u) => unitsOf(it).find(x => x.u === String(u || it.u).toUpperCase()) || unitsOf(it)[0];
function newLine(it, q, pur, u) {
  const d = unitDef(it, u);
  return pur ? { iid: it.id, n: it.n, u: d.u, f: d.f, bu: it.u, g: it.g, inc: 0, q, r: r2(it.pp * d.f) } : { iid: it.id, n: it.n, u: d.u, f: d.f, bu: it.u, mrp: it.mrp, g: it.g, inc: it.inc, q, r: d.sp, dis: '' };
}
function setUnit(l, u, pur) { const it = S.items[l.iid]; if (!it) return; const d = unitDef(it, u); l.u = d.u; l.f = d.f; l.bu = it.u; l.r = pur ? r2(it.pp * d.f) : d.sp }
function unitSel(l, i, extra = '') {
  const it = S.items[l.iid]; const us = it ? unitsOf(it) : []; if (us.length < 2) return esc(l.u);
  if (!extra) return unitSeg(it, l.u, `data-act="lunit" data-i="${i}"`);
  return `<select class="usel" id="lu${i}" data-li="${i}" data-lf="u" aria-label="Unit"${extra}>${us.map(x => `<option value="${esc(x.u)}"${x.u === l.u ? ' selected' : ''}>${esc(x.u)}${x.f !== 1 ? ' (' + num(x.f) + ' ' + esc(it.u) + ')' : ''}</option>`).join('')}</select>`;
}
function stockTxt(it) {                                                  // "50 PKT · 8 BOX + 2 PKT"
  const st = +it.st || 0, big = unitsOf(it).filter(x => x.f > 1).sort((a, b) => b.f - a.f)[0];
  if (!big || st < big.f) return `${num(st)} ${esc(it.u)}`;
  const b = Math.floor(st / big.f), rem = r2(st - b * big.f);
  return `${num(st)} ${esc(it.u)} <small class="mut">(${num(b)} ${esc(big.u)}${rem ? ' + ' + num(rem) : ''})</small>`;
}
const unitRates = it => unitsOf(it).map(x => `${money(x.sp)}/${esc(x.u)}${x.f !== 1 ? ` <small class="mut">(${num(x.f)} ${esc(it.u)})</small>` : ''}`).join(' · ');
function unitSeg(it, cur, attrs) {                                       // PKT | BOX toggle
  const us = unitsOf(it); if (us.length < 2) return `<small>${esc(it.u)}</small>`;
  return `<div class="useg" role="group" aria-label="Unit">${us.map(x => `<button type="button" class="${x.u === cur ? 'on' : ''}" ${attrs} data-u="${esc(x.u)}">${esc(x.u)}</button>`).join('')}</div>`;
}
function belowCost(l) {                                               // selling rate under cost? returns cost per chosen unit or 0
  const it = S.items[l.iid]; if (!it || !costOf(it)) return 0;
  const f = +l.f || 1, net = (+l.r || 0) - (+l.dis || 0), ex = l.inc ? net / (1 + (+l.g || 0) / 100) : net, cu = costOf(it) * f;
  return ex + 0.005 < cu ? r2(cu) : 0;
}
function canSell(it) {
  if (S.co?.require_cost !== false && !costOf(it)) { toast(`${it.n}: no purchase rate yet — add it in Items before billing`); return false }
  return true;
}
function setQty(id, q) {
  const it = S.items[id]; if (!it) return; const pur = S.view === 'purchase'; const d = curDraft(); q = Math.max(0, r2(+q || 0));
  const k = d.lines.findIndex(l => l.iid === id);
  if (!q) { if (k >= 0) d.lines.splice(k, 1) }
  else if (k >= 0) d.lines[k].q = q;
  else { if (!pur && !canSell(it)) return render(); d.lines.push(newLine(it, q, pur, (S.su || {})[id])) }
  if (!S.editInv && S.view !== 'purchase') lsSet('draft', S.draft);
  render();
}
function arrangeDlg() {
  const A = S._arr = { cats: catNames(), sel: null, items: {} };
  A.cats.forEach(c => A.items[c] = Object.values(S.items).filter(i => (i.cat || '') === c).sort(itemCmp).map(i => i.id));
  A.sel = A.cats[0]; drawArrange(); dlg.hidden = false;
}
function drawArrange() {
  const A = S._arr, ids = A.items[A.sel] || [];
  const mv = (act, k, n, extra = '') => `<button class="btn sm" data-act="${act}" data-k="${k}" data-d="-1" ${k === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button class="btn sm" data-act="${act}" data-k="${k}" data-d="1" ${k === n - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>${extra}`;
  dbox.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Arrange order</h2><button class="btn sm" data-act="close">Close</button></div>
<p class="mut">Staff see categories and items in this order when billing. Tap a category to arrange its items.</p>
<div class="grid2"><div><b>Categories</b><div class="arr">${A.cats.map((c, k) => `<div class="arow ${c === A.sel ? 'on' : ''}"><button class="aname" data-act="arrsel" data-k="${k}">${esc(catLabel(c))} <small class="mut">${A.items[c].length}</small></button>${mv('arrcat', k, A.cats.length)}</div>`).join('')}</div></div>
<div><b>Items in ${esc(catLabel(A.sel))}</b><div class="arr">${ids.map((id, k) => `<div class="arow"><span class="aname">${esc(S.items[id]?.n)}${S.items[id]?.on === 0 ? ' <span class="tag x">Inactive</span>' : ''}</span>${mv('arritem', k, ids.length, k ? `<button class="btn sm" data-act="arrtop" data-k="${k}" aria-label="Move to top">Top</button>` : '')}</div>`).join('')}</div></div></div>
<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="close">Cancel</button><button class="btn p" data-act="arrsave" id="arrsave">Save order</button></div>`;
}
async function saveArrange() {
  const A = S._arr; $('#arrsave').disabled = true;
  const p = { categories: A.cats.filter(Boolean), items: A.cats.flatMap(c => A.items[c]).map(Number) };
  const { error } = await sb.rpc('save_display_order', { p });
  if (error) { $('#arrsave').disabled = false; return toast('Not saved: ' + errMsg(error)) }
  S.lastMaster = 0; await loadMaster(true); toast('Order saved — staff see it next time their app refreshes'); closeDlg();
}
function searchItems(q) { q = q.trim().toLowerCase(); if (!q) return []; const ws = q.split(/\s+/); return Object.values(S.items).filter(i => i.on !== 0 && ws.every(w => (i.n + ' ' + (i.cat || '')).toLowerCase().includes(w))).sort((a, b) => (b.st > 0) - (a.st > 0) || itemCmp(a, b)).slice(0, 12) }
function searchParty(kind, q) { q = q.trim().toLowerCase(); if (!q) return []; const ws = q.split(/\s+/); return Object.values(kind === 'sup' ? S.sup : S.cust).filter(c => c.on !== 0 && ws.every(w => (c.n + ' ' + (c.m || '') + ' ' + (c.r || '')).toLowerCase().includes(w))).slice(0, 12) }
function showResults(inp) {
  const kind = inp.dataset.search, box = document.getElementById(inp.id + 'r'); if (!box) return;
  if (kind === 'item') { const pur = S.view === 'purchase'; box.innerHTML = searchItems(inp.value).flatMap(i => unitsOf(i).map(x => [i, x])).map(([i, x], k) => `<button class="${k ? '' : 'hl'}" data-act="additem" data-id="${esc(i.id)}" data-u="${esc(x.u)}"><span><b style="font-weight:500">${esc(i.n)}</b>${x.f !== 1 ? ` <span class="tag">${esc(x.u)} = ${num(x.f)} ${esc(i.u)}</span>` : unitsOf(i).length > 1 ? ` <span class="tag">${esc(x.u)}</span>` : ''}<br><small>${esc(i.cat || '')} · stock ${stockTxt(i)}</small></span><span class="amt">${money(pur ? r2(i.pp * x.f) : x.sp)}<small class="mut">/${esc(x.u)}</small></span></button>`).join('') || (inp.value.trim() ? '<button disabled><small>No matching item</small></button>' : '') }
  else { const k = kind.endsWith('sup') ? 'sup' : 'cust'; box.innerHTML = searchParty(k, inp.value).map((c, j) => `<button class="${j ? '' : 'hl'}" data-act="pick" data-kind="${k}" data-id="${esc(c.id)}"><span><b style="font-weight:500">${esc(c.n)}</b><br><small>${esc([c.r, c.m].filter(Boolean).join(' · '))}</small></span><span class="amt ${c.bal > 0 ? 'due' : ''}">${rup(c.bal || 0)}</span></button>`).join('') || (inp.value.trim() ? '<button disabled><small>No match</small></button>' : '') }
}
function addItem(id, u) {
  const it = S.items[id]; if (!it) return; const pur = S.view === 'purchase'; const d = curDraft(); u = u || it.u;
  const ex = d.lines.findIndex(l => l.iid === id && (l.u || it.u) === u);
  if (ex >= 0) d.lines[ex].q = (+d.lines[ex].q || 0) + 1;
  else { if (!pur && !canSell(it)) return; d.lines.push(newLine(it, 1, pur, u)) }
  render(); const i = ex >= 0 ? ex : d.lines.length - 1; const q = document.getElementById('lq' + i); if (q) { q.focus(); q.select() }
}
async function saveBill() {
  if (busy) return;
  if (!await costOk(S.draft)) return; const d = S.draft, c = S.cust[d.cid];
  if (!c) return toast('Choose a customer first');
  const lines = d.lines.filter(l => +l.q > 0); if (!lines.length) return toast('Add at least one item');
  const pay = payOf(d), tot0 = calc({ lines, pos: c.pos }).total; if (pay.rcv > tot0 + 0.5) return toast(`Cash + UPI (${money(pay.rcv)}) is more than the bill (${money(tot0)})`);
  busy = true; const b = $('#sbb'); b.disabled = true; b.textContent = 'Saving…';
  const p = { customer_id: +c.id, date: d.d, vehicle: d.veh || '', lines: lines.map(l => ({ item_id: +l.iid, q: +l.q, r: +l.r, dis: +l.dis || 0, u: l.u })), cash: pay.cash, upi: pay.upi, note: d.note || '', client_ref: uuid(), device_id: DEV };
  const fx = lastFix(); if (fx) { p.lat = fx.lat; p.lng = fx.lng }
  if (S.offline || !navigator.onLine) return saveBillOffline(p, d, c, lines);
  try {
    const { data, error } = await sb.rpc('create_invoice', { p });
    if (error) { if (isRetryable(error)) return saveBillOffline(p, d, c, lines); throw error }
    if (p.lat != null) sb.rpc('set_bill_location', { p_id: data.id, p_lat: p.lat, p_lng: p.lng }).then(() => { }, () => { });
    const inv = mInv(data); S.draft = blankBill(); lsSet('draft', null); busy = false; toast('Bill ' + inv.no + ' saved');
    S.day = inv.d; S.view = 'bills'; history.replaceState(null, '', '#bills'); S.lastMaster = 0; await refresh(['master', 'day', 'today', 'pay']); render(); (S.flow === 'cart' ? showSaved(inv) : openInvoice(inv)); S.flow = ''; if (!NATIVE && lsGet('autoprint')) printThermal(inv);
  } catch (e) { busy = false; const bb = $('#sbb'); if (bb) { bb.disabled = false; bb.textContent = 'Save bill' } toast('Not saved: ' + errMsg(e)) }
}
async function costOk(d) {
  const bad = (d?.lines || []).filter(l => +l.q > 0 && belowCost(l));
  if (!bad.length) return true;
  const wasHidden = dlg.hidden;
  const ok = await ask(`${bad.length} item${bad.length === 1 ? ' is' : 's are'} priced below cost: ${bad.slice(0, 4).map(l => l.n).join(', ')}${bad.length > 4 ? '…' : ''}. Save anyway?`, 'Save anyway');
  if (wasHidden) closeDlgQuiet(); return ok;
}
async function saveBillOffline(p, d, c, lines) {
  S.offline = true; const pool = getPool(); const n = pool.shift();
  if (n) { p.seq = n.seq; p.offline = true; setPool(pool) }
  const t = calc({ lines, pos: c.pos });
  const inv = { id: 'p_' + p.client_ref, ref: p.client_ref, pending: true, no: n ? n.no : 'Pending no.', seq: n?.seq, d: d.d, cid: c.id, cn: c.n, cg: c.gst, ca: c.a, cm: c.m, pos: c.pos || S.co.state, veh: d.veh || '',
    lines: t.lines.map(l => ({ iid: l.iid, n: l.n, hsn: S.items[l.iid]?.hsn || '', u: l.u, f: +l.f || 1, bu: l.bu, mrp: l.mrp || 0, g: l.g, inc: !!l.inc, q: l.q, r: l.r, dis: l.dis || 0, tv: l.tv, tx: l.tx, amt: l.amt })),
    taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, igst: t.igst, ro: t.ro, total: t.total, rcv: payOf(d).rcv, cash: payOf(d).cash, upi: payOf(d).upi, mode: payOf(d).mode, note: d.note || '', by: S.me.id, ts: new Date().toISOString() };
  setOutbox([...getOutbox(), { type: 'bill', ref: p.client_ref, p, inv, at: Date.now() }]); useCache();
  S.draft = blankBill(); lsSet('draft', null); busy = false;
  toast(n ? `Bill ${inv.no} saved on this phone — it will sync when online` : 'Saved on this phone. No offline bill numbers left — the number is given when it syncs');
  S.day = inv.d; S.view = 'bills'; history.replaceState(null, '', '#bills'); render(); (S.flow === 'cart' ? showSaved(inv) : openInvoice(inv)); S.flow = ''; if (!NATIVE && lsGet('autoprint') && n) printThermal(inv);
}
async function savePur() {
  if (busy) return; const d = S.pdraft, s = S.sup[d.sid];
  if (!s) return toast('Choose a supplier first');
  const lines = d.lines.filter(l => +l.q > 0); if (!lines.length) return toast('Add at least one item');
  busy = true; $('#spb').disabled = true;
  try {
    const pp = { supplier_id: +s.id, date: d.d, bill_no: d.billno || '', note: d.note || '', lines: lines.map(l => ({ item_id: +l.iid, q: +l.q, r: +l.r, u: l.u })) };
    const { error } = d.editId ? await sb.rpc('update_purchase', { p_id: +d.editId, p: pp }) : await sb.rpc('create_purchase', { p: pp });
    if (error) throw error;
    S.pdraft = blankPur(); lsSet('pdraft', null); busy = false; toast(d.editId ? 'Purchase updated — stock and supplier balance corrected' : 'Purchase saved — stock updated'); S.purM = d.d.slice(0, 7); S.lastMaster = 0; go('purchases');
  } catch (e) { busy = false; const b = $('#spb'); if (b) b.disabled = false; toast('Not saved: ' + errMsg(e)) }
}

/* ---------- shop → new sale → review cart (phone flow) ---------- */
function vParty() {
  const c = S.cust[S.pid]; if (!c) return '<p class="empty">Shop not found.</p>';
  const tel = String(c.m || '').replace(/\D/g, '').slice(-10);
  return `<div class="phero"><b>${esc(c.n)}</b>${c.m ? `<span>${esc(c.m)}</span>` : ''}${c.r ? `<span class="rtag inv">${esc(c.r)}</span>` : ''}<div class="pdue">₹ <b>${num(c.bal || 0)}</b> <span>${(c.bal || 0) >= 0 ? 'Dues' : 'Advance'}</span></div></div>
<div class="pacts"><button data-act="editparty" data-kind="cust" data-id="${esc(c.id)}"><span class="ring">✎</span>Edit</button>${tel.length === 10 ? `<a href="tel:${tel}"><span class="ring">☎</span>Call</a><a href="https://wa.me/91${tel}" target="_blank" rel="noopener"><span class="ring">✉</span>WhatsApp</a>` : ''}</div>
<div class="tiles ptiles"><button class="tile" data-act="startsale" data-id="${esc(c.id)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${TICON.bill}<path d="M17 15v6M14 18h6"/></svg><span>New sale</span></button>
<button class="tile" data-act="newpay" data-k="in" data-id="${esc(c.id)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${TICON.payments}</svg><span>Payment in</span></button>
<button class="tile" data-act="openparty" data-kind="cust" data-id="${esc(c.id)}" data-ledger="1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${TICON.bills}</svg><span>Transactions</span></button></div>
${S.draft?.cid === c.id && S.draft.lines.length ? `<div class="sheet" style="margin:0 14px"><b>Unsaved sale for this shop</b><p class="mut" style="margin:4px 0 8px">${S.draft.lines.length} items waiting in the cart.</p><button class="btn p" data-go="cart">Open cart</button></div>` : ''}`;
}
function startSale(cid) {
  S.editInv = null; S.flow = 'cart';
  if (!(S.draft && S.draft.cid === cid)) { S.draft = blankBill(); S.draft.cid = cid; lsSet('draft', S.draft) }
  S.pick = ''; go('sale');
}
const cartCount = d => ({ n: d.lines.filter(l => +l.q > 0).length, q: r2(d.lines.reduce((s, l) => s + (+l.q || 0), 0)) });
function vSale() {
  const d = curDraft(), c = S.cust[d?.cid]; if (!d || !c) return '<p class="empty">Pick a shop first.</p>';
  const q = (S.q.sale || '').toLowerCase().trim(), cats = catNames(), sc = S.scat ?? '';
  const rows = Object.values(S.items).filter(i => i.on !== 0 && (!sc || (i.cat || '') === (sc === '__other' ? '' : sc)) && (!q || q.split(/\s+/).every(w => (i.n + ' ' + (i.cat || '')).toLowerCase().includes(w)))).sort(itemCmp);
  const k = cartCount(d);
  return `<p class="psub">${S.editInv ? 'Editing bill · ' : ''}${esc(c.n)}</p>
<div class="tool"><input id="sq2" class="grow" placeholder="Search product" value="${esc(S.q.sale || '')}" data-q="sale"></div>
<div class="cchips"><button class="cchip ${!sc ? 'on' : ''}" data-act="scat" data-k="">All</button>${cats.map(x => `<button class="cchip ${sc === (x || '__other') ? 'on' : ''}" data-act="scat" data-k="${esc(x || '__other')}">${esc(catLabel(x))}</button>`).join('')}</div>
<div class="ilist sale">${rows.slice(0, 200).map(i => { const l = d.lines.find(x => x.iid === i.id); const qv = l ? l.q : ''; return `<div class="srow ${qv ? 'has' : ''}">${thumb(i)}<div class="t"><b>${esc(i.n)}</b><div class="sinfo">${i.mrp ? `<span><small>MRP</small>${money(i.mrp)}</span>` : ''}<span><small>Rate</small>${unitsOf(i).map(x => `${money(x.sp)}<small class="mut">/${esc(x.u)}</small>`).join('<br>')}</span><span><small>Stock</small>${i.st <= 0 ? '<span class="sout">Stock out</span>' : stockTxt(i)}</span></div></div><div class="sq"><input id="bq_${esc(i.id)}" data-bqid="${esc(i.id)}" value="${esc(qv)}" inputmode="decimal" placeholder="0" aria-label="Quantity of ${esc(i.n)}">${unitSeg(i, l ? l.u : ((S.su || {})[i.id] || i.u), `data-act="sunit" data-id="${esc(i.id)}"`)}</div></div>` }).join('') || '<p class="empty">No match.</p>'}</div>
${rows.length > 200 ? '<p class="mut">Showing 200. Search or pick a category.</p>' : ''}
<div class="cartbar"><button class="btn p wide" data-go="cart"><span>${k.n} Items | ${num(k.q)} Qty</span><span>View cart 🛒</span></button></div>`;
}
function vCart() {
  const d = curDraft(), c = S.cust[d?.cid]; if (!d || !c) return '<p class="empty">Pick a shop first.</p>';
  const t = calc({ lines: d.lines, pos: c.pos }), k = cartCount(d);
  return `<p class="psub">${S.editInv ? 'Editing bill ' + esc(S.editNo || '') + ' · ' : ''}${esc(c.n)}</p>
<details class="gd"><summary>General details</summary><div class="grid2" style="padding:10px 0"><label class="f">Date<input type="date" id="cdate" value="${esc(d.d)}" data-cf="d"></label>${S.editInv ? `<label class="f" style="grid-column:1/-1">Shop (change if billed to the wrong shop)${custCombo(c)}</label>` : ''}<label class="f">Vehicle no.<input id="cveh" value="${esc(d.veh || '')}" data-cf="veh" placeholder="Optional"></label></div></details>
<div class="ghead"><b>Items</b><button class="linkbtn" data-go="sale">+ Add item</button></div>
<div class="clist">${d.lines.map((l, i) => { const tl = t.lines[i]; return `<div class="crow"><div class="t"><b>${esc(l.n)}</b><span class="mut">₹ <input class="rin" id="cr${i}" data-li="${i}" data-lf="r" value="${esc(l.r)}" inputmode="decimal" aria-label="Rate"> / ${unitSel(l, i)}</span>${belowCost(l) ? `<small class="due">Below cost — cost ₹${num(belowCost(l))} per ${esc(l.u)}</small>` : ''}<button class="rm" data-act="rmline" data-i="${i}">🗑 REMOVE</button></div><div class="cq"><div class="step big"><button data-act="cstep" data-i="${i}" data-d="-1" aria-label="Less">−</button><input id="cq${i}" data-li="${i}" data-lf="q" value="${esc(l.q)}" inputmode="decimal" aria-label="Quantity"><button data-act="cstep" data-i="${i}" data-d="1" aria-label="More">+</button></div><b class="ltot">${money(tl.amt)}</b></div></div>` }).join('') || '<p class="empty">Cart is empty. Tap + Add item.</p>'}</div>
<div class="pd"><h2>Payment details</h2><div class="tot" style="max-width:none"><div>Taxable amount</div><div>${money(t.taxable)}</div>${t.inter ? `<div>IGST</div><div>${money(t.igst)}</div>` : `<div>CGST</div><div>${money(t.cgst)}</div><div>SGST</div><div>${money(t.sgst)}</div>`}${t.ro ? `<div>Round off</div><div>${money(t.ro)}</div>` : ''}<div><b style="color:var(--ink)">Total amount</b></div><div><b>${money(t.total)}</b></div></div></div>
<div class="pd"><h2>Payment received</h2>${S.editInv ? '<p class="mut" style="margin:0 0 6px">Change Cash / UPI if it was entered wrong. Both empty = credit.</p>' : ''}${payBlocks(d, 'data-cf')}</div>
<label class="f" style="margin:12px 0 90px">Any instructions?<textarea id="cnote" data-cf="note" placeholder="Note printed on the bill">${esc(d.note || '')}</textarea></label>
<div class="cartbar"><div class="cbsum"><b>${k.n} Items</b><span>${money(t.total)}</span></div><button class="btn p" id="sbb" data-act="${S.editInv ? 'updbill' : 'cartsave'}">${S.editInv ? 'Update' : 'Save'}</button></div>`;
}
function startEdit(i) {
  if (S.offline || !navigator.onLine) return toast('Editing a bill needs internet');
  S.editInv = i.id; S.editNo = i.no; S.flow = 'cart';
  const pp = billPay(i);
  S.edraft = { d: i.d, cid: i.cid, veh: i.veh || '', note: i.note || '', cash: pp.c ? String(pp.c) : '', upi: pp.u ? String(pp.u) : '', oc: pp.c, ou: pp.u, lines: i.lines.map(l => ({ iid: String(l.iid || l.item_id), n: l.n, u: l.u, f: +l.f || 1, bu: l.bu, mrp: l.mrp, g: +l.g, inc: l.inc ? 1 : 0, q: +l.q, r: +l.r, dis: +l.dis || '' })) };
  closeDlgQuiet(); go('cart');
}
async function updateBill() {
  if (busy) return;
  if (!await costOk(S.edraft)) return; const d = S.edraft; const lines = d.lines.filter(l => +l.q > 0); if (!lines.length) return toast('A bill needs at least one item — cancel it instead');
  busy = true; const b = $('#sbb'); b.disabled = true; b.textContent = 'Updating…';
  const { data, error } = await sb.rpc('update_invoice', { p_id: S.editInv, p: { lines: lines.map(l => ({ item_id: +l.iid, q: +l.q, r: +l.r, dis: +l.dis || 0, u: l.u })), note: d.note || '', vehicle: d.veh || '', date: d.d, customer_id: +d.cid, ...(r2(+d.cash || 0) !== r2(d.oc || 0) || r2(+d.upi || 0) !== r2(d.ou || 0) ? { cash: r2(+d.cash || 0), upi: r2(+d.upi || 0) } : {}) } });
  busy = false; if (error) { b.disabled = false; b.textContent = 'Update'; return toast('Not updated: ' + errMsg(error)) }
  const inv = mInv(data); S.editInv = null; S.edraft = null; toast('Bill ' + inv.no + ' updated');
  S.day = inv.d; S.view = 'bills'; history.replaceState(null, '', '#bills'); S.lastMaster = 0; await refresh(['master', 'day', 'today']); render(); showSaved(inv, 'updated');
}
function showSaved(i, word = 'saved') {
  curInv = i;
  dbox.innerHTML = `<div class="saved"><div class="okc" aria-hidden="true">✓</div><p><b>Bill ${esc(i.no)} ${word}${i.pending ? ' on this phone' : ''}</b><br><span class="mut">${esc(i.cn)} · ${money(i.total)}</span></p>
<div class="sacts">${NATIVE ? '' : '<button data-act="thermal"><span>🖨</span>Print</button>'}${!i.pending ? '<button data-act="paybill" data-id="' + i.id + '"><span>₹</span>Pay</button>' : ''}<button data-act="viewinv"><span>👁</span>View</button><button data-act="pdf"><span>↗</span>Share</button></div>
<button class="btn" data-act="close" style="width:100%;margin-top:14px">Done</button></div>`; dlg.hidden = false;
  if (!NATIVE && lsGet('autoprint') && !i.pending) printThermal(i);
}
function billStatus(i) {
  if (i.x) return ['x', 'Cancelled']; if (i.pending) return i.err ? ['x', 'Problem'] : ['w', 'Waiting to sync'];
  const due = r2(i.total - (i.rcv || 0)); return due <= 0 ? ['ok', 'Paid'] : (i.rcv ? ['w', 'Part paid'] : ['w', 'Pending']);
}
function billPay(i) {                  // how a bill was paid: cash / upi / credit, or not collected yet (route bill not delivered)
  let c = +i.cash || 0, u = +i.upi || 0; const rc = +i.rcv || 0, other = r2(rc - c - u);
  if (other > 0.5) { if (/upi/i.test(i.mode || '')) u += other; else c += other }
  const due = Math.max(0, r2(i.total - c - u)), open = !i.x && (i.ds === 'pending' || i.ds === 'undelivered');
  return { c: r2(c), u: r2(u), cr: open ? 0 : due, nc: open ? due : 0 };
}
function payLine(i) {
  if (i.x) return '';
  const p = billPay(i), parts = [];
  if (p.c) parts.push(`<span class="pc">💵 Cash ${rup(p.c)}</span>`);
  if (p.u) parts.push(`<span class="pu">📱 UPI ${rup(p.u)}</span>`);
  if (p.cr) parts.push(`<span class="pcr">📒 Credit ${rup(p.cr)}</span>`);
  if (p.nc) parts.push(`<span class="pnc">⏳ Not collected ${rup(p.nc)}</span>`);
  return `<span class="trow paym">${parts.join('')}</span>`;
}
function cardInv(i) {
  const [cls, st] = billStatus(i), due = r2(i.total - (i.rcv || 0)), tm = i.ts ? new Date(i.ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';
  const canLoad = !i.x && !i.pending && !isCounterName(i.cn) && !isDelivery();
  return `<div class="tcard${canLoad && i.ld ? ' tloaded' : ''}"><button class="tmain" data-act="openinv" data-id="${esc(i.id)}"><span class="trow"><b>${esc(i.no)}</b><span>${!i.x && !i.pending ? dTag(i) : ''} <span class="tst ${cls}">● ${st}</span></span></span><span class="trow"><span>👤 ${esc(i.cn)}</span><b>${rup(i.total)}</b></span><span class="trow mut"><span>📅 ${dmy(i.d)} ${tm}${i.by ? ' · ' + esc(staffName(i.by)) : ''}</span>${!i.x && due > 0 ? `<span class="duetag">${rup(due)} Due</span>` : ''}</span>${payLine(i)}</button>
<div class="tacts">${canLoad ? `<button class="ldbtn${i.ld ? ' on' : ''}" data-act="ldtog" data-id="${i.id}" title="${i.ld ? 'Loaded' + (i.ldBy ? ' by ' + esc(staffName(i.ldBy)) : '') + ' — tap to undo' : 'Tap when loaded on the vehicle — stock goes out'}">${i.ld ? '✓ Loaded' : '📦 Load'}</button>` : ''}${!i.x && !i.pending && due > 0 ? `<button data-act="paybill" data-id="${i.id}">₹ Pay</button>` : ''}<button data-act="printinv" data-id="${esc(i.id)}">🖨 ${NATIVE ? 'PDF' : 'Print'}</button><button data-act="shareinv" data-id="${esc(i.id)}">↗ Share</button></div></div>`;
}

const DST = { pending: ['Not delivered yet', 'dp'], delivered: ['Delivered', 'dd'], partial: ['Part delivered', 'dpa'], undelivered: ['Came back', 'du'] };
const dTag = i => { const [t, c] = DST[i.ds] || DST.pending; return `<span class="dtag ${c}">${t}</span>` };

/* ---------- deliveries ---------- */
async function loadDeliv() {
  const D = S.dv ??= { d: today(), f: 'todo', q: '', route: '' };
  let q = sb.from('invoices').select('*').eq('cancelled', false).order('id', { ascending: false });
  q = D.f === 'todo' ? q.in('dstatus', ['pending', 'undelivered']).gte('date', addDays(today(), -10)) : q.eq('date', D.d);
  const { data, error } = await q.limit(500); if (error) throw error;
  D.rows = (data || []).map(mInv);
}
function vDeliv() {
  const D = S.dv ??= { d: today(), f: 'todo', q: '', route: '' };
  if (!D.rows) { loadDeliv().then(() => S.view === 'deliv' && render(), e => { D.rows = []; toast('Could not load: ' + errMsg(e)); render() }); return `<h1>Deliveries</h1><p class="empty">Loading…</p>` }
  const q = D.q.toLowerCase().trim(), routeOf = i => S.cust[i.cid]?.r || '';
  const rows = D.rows.filter(i => (!D.route || routeOf(i) === D.route) && (!q || (i.no + ' ' + i.cn + ' ' + routeOf(i)).toLowerCase().includes(q)) && (D.f !== 'done' || ['delivered', 'partial'].includes(i.ds)));
  const routes = [...new Set(D.rows.map(routeOf).filter(Boolean))].sort();
  const sum = rows.reduce((s, i) => s + (i.ds === 'delivered' || i.ds === 'partial' ? i.rcv : 0), 0);
  return `<h1>Deliveries</h1><p class="sub">${D.f === 'todo' ? `${rows.length} bill${rows.length === 1 ? '' : 's'} to deliver` : `${rows.length} bill${rows.length === 1 ? '' : 's'} · collected ${money(sum)}`}</p>
${(() => { const tot = rows.reduce((t, i) => t + +i.total, 0), P = rows.reduce((a, i) => { if (i.ds === 'delivered' || i.ds === 'partial') { const p = billPay(i); a.c += p.c; a.u += p.u; a.cr += p.cr; a.n++ } else a.nd += +i.total; return a }, { c: 0, u: 0, cr: 0, nd: 0, n: 0 });
  const tile = (lb, v, cls) => `<div class="bsum ${cls}"><span>${lb}</span><b>${rup(r2(v))}</b></div>`;
  return `<div class="bsums">${tile(D.f === 'todo' ? `To deliver · ${rows.length} bills` : `Total · ${rows.length} bills`, tot, 'bt')}${D.f === 'todo' ? '' : tile('💵 Cash', P.c, 'bc') + tile('📱 UPI', P.u, 'bu') + tile('📒 Credit', P.cr, 'bcr') + (D.f === 'all' && P.nd > 0.5 ? tile('⏳ Not delivered', P.nd, 'bnc') : '')}</div>` })()}
<div class="seg" style="margin-bottom:10px">${[['todo', 'To deliver'], ['done', 'Done'], ['all', 'All']].map(([k, l]) => `<button class="${D.f === k ? 'on' : ''}" data-act="dvf" data-k="${k}">${l}</button>`).join('')}</div>
<div class="row" style="margin-bottom:10px;flex-wrap:wrap">${D.f !== 'todo' ? `<input type="date" id="dvd" value="${esc(D.d)}" max="${today()}" style="max-width:180px">` : ''}${combo('dvr', routes, D.route, 'All routes')}<input id="dvq" class="grow" placeholder="Search shop or bill no" value="${esc(D.q)}"></div>
<div class="dlist">${rows.map(i => `<button class="dcard" data-act="opendeliv" data-id="${i.id}"><span class="trow"><b>${esc(i.no)}</b>${dTag(i)}</span><span class="trow"><span class="dshop">${esc(i.cn)}</span><b>${rup(i.total)}</b></span><span class="trow mut"><span>${esc(routeOf(i) || '—')} · ${dmy(i.d)} · ${i.lines.length} items</span>${i.ds === 'delivered' || i.ds === 'partial' ? `<span>${esc(payTxt(i))}</span>` : ''}</span></button>`).join('') || '<p class="empty">Nothing here.</p>'}</div>
${isDelivery() ? '<p style="margin-top:18px"><button class="btn" data-act="logout">Log out</button></p>' : ''}`;
}
function openDeliv(id) {
  const i = (S.dv?.rows || []).find(x => String(x.id) === String(id)); if (!i) return;
  const done = ['delivered', 'partial'].includes(i.ds) && !isOwner();
  S.dx = { i, st: i.ds === 'pending' || i.ds === 'undelivered' ? '' : i.ds, ret: {}, cash: '', upi: '', cr: '', note: '' };
  drawDeliv(done);
}
function delivPayable() {
  const X = S.dx, i = X.i; if (X.st === 'undelivered') return 0;
  if (X.st !== 'partial') return r2(i.total - (i.rcv || 0));
  const kept = i.lines.filter((l, k) => !X.ret[k]); return Math.max(0, Math.round(kept.reduce((s, l) => s + (+l.amt || 0), 0)) - (i.rcv || 0));
}
function drawDeliv(readOnly) {
  const X = S.dx, i = X.i, pay = delivPayable(), got = r2((+X.cash || 0) + (+X.upi || 0)), credit = r2(pay - got);
  const appr = Object.values(S.staff || {}).filter(s => s.active && s.role !== 'delivery').map(s => s.name);
  const c = S.cust[i.cid] || {};
  dbox.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:6px"><h2 style="margin:0">${esc(i.no)} · ${rup(i.total)}</h2><button class="btn sm" data-act="close">Close</button></div>
<p style="margin:0 0 4px"><b>${esc(i.cn)}</b></p><p class="mut" style="margin:0 0 10px">${esc([c.r, c.m && ('📞 ' + c.m), dmy(i.d)].filter(Boolean).join(' · '))}${c.m ? ` · <a href="tel:${esc(c.m)}">Call</a>` : ''}</p>
${readOnly ? `<p>${dTag(i)} ${i.dAt ? 'on ' + dmy(i.dAt.slice(0, 10)) + ' ' + IST(i.dAt) : ''}${i.dBy ? ' by ' + esc(staffName(i.dBy)) : ''}</p><p>${esc(payTxt(i))}${i.dCr ? ' · credit approved by ' + esc(i.dCr) : ''}</p>` : `
<div class="dst">${[['delivered', '✔ Delivered'], ['partial', '½ Part delivered'], ['undelivered', '✖ Not delivered']].map(([k, l]) => `<button class="${X.st === k ? 'on ' + k : ''}" data-act="dvst" data-k="${k}">${l}</button>`).join('')}</div>`}
${X.st === 'partial' && !readOnly ? '<p class="mut" style="margin:10px 0 4px">Tick the items that came back:</p>' : ''}
<div class="dlines">${i.lines.map((l, k) => { const x = loadQty(l); const ret = X.st === 'partial' && X.ret[k]; return `<label class="dline ${ret ? 'ret' : ''}">${X.st === 'partial' && !readOnly ? `<input type="checkbox" data-dret="${k}" ${ret ? 'checked' : ''}>` : ''}<span class="t"><b>${esc(l.n)}</b><small>${x.box != null ? num(x.box) + ' ' + esc(x.bxu) + ' = ' : ''}${num(x.base)} ${esc(x.bu)}</small></span><b>${money(l.amt)}</b></label>` }).join('')}
${(i.dRet || []).map(l => `<div class="dline ret"><span class="t"><b>${esc(l.n)}</b><small>returned · ${num(l.q)} ${esc(l.u)}</small></span><b>${money(l.amt)}</b></div>`).join('')}</div>
${!readOnly && X.st && X.st !== 'undelivered' ? `<div class="dpay"><div class="row" style="justify-content:space-between"><b>Payable now</b><b class="big">${money(pay)}</b></div>${X.st === 'partial' && pay + (i.rcv || 0) !== i.total ? `<p class="mut" style="margin:2px 0 0">Bill was ${money(i.total)} — returned items removed</p>` : ''}
<div class="payblk"><label class="pb"><span>Cash ₹</span><input id="dcash" data-dx="cash" value="${esc(X.cash)}" inputmode="decimal" placeholder="0"></label><label class="pb"><span>UPI ₹</span><input id="dupi" data-dx="upi" value="${esc(X.upi)}" inputmode="decimal" placeholder="0"></label></div>
<p id="dhint" class="payhint">${got > pay + 0.5 ? `<span class="due">Collected ${money(got)} is more than payable ${money(pay)}</span>` : credit > 0.5 ? `<span class="due">${money(credit)} on credit</span>` : '<b>Fully paid</b>'}</p>
<div id="dcrw" ${credit > 0.5 ? '' : 'hidden'}><span class="flabel">Credit approved by</span><div class="dst">${appr.map(n => `<button class="${X.cr === n ? 'on delivered' : ''}" data-act="dvcr" data-k="${esc(n)}">${esc(n)}</button>`).join('')}</div></div></div>` : ''}
${!readOnly && X.st ? `<label class="f" style="margin-top:10px">Note<input id="dnote" data-dx="note" value="${esc(X.note)}" placeholder="${X.st === 'undelivered' ? 'Why? e.g. shop closed' : 'Optional'}"></label>
<button class="btn p" id="dsave" data-act="dvsave" style="width:100%;margin-top:12px;min-height:52px;font-size:18px">Save</button>` : ''}`;
  dlg.hidden = false;
}
async function saveDeliv() {
  const X = S.dx, i = X.i, pay = delivPayable(), cash = r2(+X.cash || 0), upi = r2(+X.upi || 0), got = r2(cash + upi);
  if (!X.st) return toast('Choose Delivered, Part delivered or Not delivered');
  if (X.st === 'partial' && !Object.values(X.ret).some(Boolean)) return toast('Tick the items that came back');
  if (X.st !== 'undelivered' && got > pay + 0.5) return toast('Collected is more than payable');
  if (X.st !== 'undelivered' && pay - got > 0.5 && !X.cr) return toast('Choose who approved the credit');
  if (!navigator.onLine) return toast('Needs internet to save — try again when online');
  const b = $('#dsave'); b.disabled = true; b.textContent = 'Saving…';
  const fx = lastFix();
  const { data, error } = await sb.rpc('deliver_invoice', { p: { id: i.id, status: X.st, returned: Object.keys(X.ret).filter(k => X.ret[k]).map(Number), cash: X.st === 'undelivered' ? 0 : cash, upi: X.st === 'undelivered' ? 0 : upi, credit_by: X.cr, note: X.note, lat: fx?.lat ?? null, lng: fx?.lng ?? null } });
  if (error) { b.disabled = false; b.textContent = 'Save'; return toast('Not saved: ' + errMsg(error)) }
  toast(`${i.no} — ${DST[data.dstatus][0]}${got ? ' · ' + money(got) + ' collected' : ''}`); closeDlgQuiet(); S.dv.rows = null; S.lastMaster = 0; refresh(['master', 'day', 'today', 'pay']).catch(() => { }); render();
}

/* ---------- stock audit (Mon–Sat, by category) ---------- */
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const istDow = (d = today()) => new Date(d + 'T12:00:00+05:30').getUTCDay();
const auditCats = (d = today()) => { const w = istDow(d), plan = S.co?.audit_plan || {}; return w ? catNames().map(c => c || 'Other').filter(c => +plan[c] === w) : [] };
async function loadAudToday() { const { data } = await sb.from('audits').select('category,items,mismatched,diff_value,created_by').eq('date', today()); S.audToday = data || [] }
function auditBanner(kind) {
  if (isDelivery()) return ''; const cats = auditCats(); if (!cats.length) return '';
  const done = new Set((S.audToday || []).map(a => a.category)), left = cats.filter(c => !done.has(c));
  if (!S.audToday) return '';
  return `<button class="abanner ${left.length ? '' : 'done'} ${kind}" data-go="audit"><span class="ai">${left.length ? '📋' : '✔'}</span><span class="t"><b>${left.length ? `Today's stock audit — ${WD[istDow()]}` : 'Stock audit done for today'}</b><span>${cats.map(c => `${done.has(c) ? '✔ ' : ''}${esc(c)}`).join(' · ')}</span></span>${left.length ? '<span class="go">Start ›</span>' : ''}</button>`;
}
function auditPopup() {
  if (NATIVE || isDelivery() || S.view !== 'home' || !dlg.hidden || !S.audToday) return;
  const cats = auditCats(), done = new Set(S.audToday.map(a => a.category)), left = cats.filter(c => !done.has(c));
  const key = 'audpop_' + today(); if (!left.length || lsGet(key)) return; lsSet(key, 1);
  dbox.innerHTML = `<div class="apop"><div class="ai">📋</div><h2>Stock audit today</h2><p>${WD[istDow()]} — please count:</p><div class="acats">${left.map(c => `<span>${esc(c)}</span>`).join('')}</div><p class="mut">Count boxes and packets of each item. It only records the count — stock is not changed.</p><div class="row" style="gap:8px;justify-content:center"><button class="btn" data-act="close">Later</button><button class="btn p" data-act="audstart">Start audit</button></div></div>`;
  dlg.hidden = false;
}
const audUnits = it => unitsOf(it).slice().sort((a, b) => b.f - a.f);
function audKey(d, c) { return 'aud_' + d + '_' + c }
function vAudit() {
  const A = S.au ??= { tab: 'today', cat: '' };
  const cats = auditCats(), done = new Set((S.audToday || []).map(a => a.category));
  if (!A.cat) A.cat = cats.find(c => !done.has(c)) || cats[0] || '';
  const tabs = `<div class="seg" style="margin-bottom:12px">${[['today', 'Count'], ['hist', 'History'], ...(isOwner() ? [['plan', 'Weekly plan']] : [])].map(([k, l]) => `<button class="${A.tab === k ? 'on' : ''}" data-act="audtab" data-k="${k}">${l}</button>`).join('')}</div>`;
  if (A.tab === 'hist') { if (!A.hist) { loadAudHist().then(() => S.view === 'audit' && render()); return '<h1>Stock audit</h1>' + tabs + '<p class="empty">Loading…</p>' }
    return `<h1>Stock audit</h1>${tabs}<div class="sheet">${A.hist.length ? `<div class="plist">${A.hist.map(a => `<button class="prow" data-act="audview" data-id="${a.id}"><span class="t"><b>${dmy(a.date)} · ${esc(a.category)}</b><small>${a.items} items · by ${esc(staffName(a.created_by) || '')}${isOwner() ? ` · ${a.mismatched ? `<span class="due">${a.mismatched} mismatched · ${money(a.diff_value)}</span>` : 'all match'}` : ''}</small></span><span class="mut">View ›</span></button>`).join('')}</div>` : '<p class="empty">No audits yet.</p>'}</div>` }
  if (A.tab === 'plan' && isOwner()) { const plan = S.co.audit_plan || {}, all = catNames().map(c => c || 'Other');
    return `<h1>Stock audit</h1>${tabs}<p class="sub">Choose the day each category is counted. Sunday is off.</p><div class="sheet">${[1, 2, 3, 4, 5, 6].map(w => { const cs = all.filter(c => +plan[c] === w); const n = cs.reduce((t, c) => t + Object.values(S.items).filter(i => i.on !== 0 && !i.mi && (i.cat || 'Other') === c).length, 0); return `<p style="margin:6px 0"><b>${WD[w]}</b> <span class="mut">· ${n} items</span></p>` }).join('')}
<div class="plist" style="margin-top:10px">${all.map(c => `<div class="prow" style="cursor:default"><span class="t"><b>${esc(c)}</b><small>${Object.values(S.items).filter(i => i.on !== 0 && !i.mi && (i.cat || 'Other') === c).length} items</small></span><select data-aplan="${esc(c)}" style="max-width:150px"><option value="">Not counted</option>${[1, 2, 3, 4, 5, 6].map(w => `<option value="${w}"${+plan[c] === w ? ' selected' : ''}>${WD[w]}</option>`).join('')}</select></div>`).join('')}</div></div>` }
  // count tab
  const all = catNames().map(c => c || 'Other'), cat = A.cat;
  const items = Object.values(S.items).filter(i => i.on !== 0 && !i.mi && (i.cat || 'Other') === cat).sort(itemCmp);
  const dr = A.draft && A.draftKey === audKey(today(), cat) ? A.draft : (A.draftKey = audKey(today(), cat), A.draft = lsGet(A.draftKey) || {});
  const prev = (S.audToday || []).find(a => a.category === cat);
  const counted = items.filter(i => dr[i.id] && Object.values(dr[i.id]).some(v => v !== '' && v != null)).length;
  return `<h1>Stock audit</h1>${tabs}<p class="sub">${cats.length ? `${WD[istDow()]}: ${cats.map(c => (done.has(c) ? '✔ ' : '') + esc(c)).join(' · ')}` : 'No category planned today.'} Counting only records — stock is not changed.</p>
<div class="cchips">${(cats.length ? cats : []).map(c => `<button class="cchip ${c === cat ? 'on' : ''}" data-act="audcat" data-k="${esc(c)}">${done.has(c) ? '✔ ' : ''}${esc(c)}</button>`).join('')}<select id="audother" style="max-width:190px"><option value="">Other category…</option>${all.filter(c => !cats.includes(c)).map(c => `<option${c === cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
${prev ? `<p class="mut">Already saved today by ${esc(staffName(prev.created_by) || '')}. Saving again replaces it.</p>` : ''}
<div class="alist">${items.map(i => { const us = audUnits(i), c = dr[i.id] || {}, base = us.reduce((t, x) => t + (+c[x.u] || 0) * x.f, 0), has = Object.values(c).some(v => v !== '' && v != null);
  return `<div class="arow ${has ? 'has' : ''}">${thumb(i)}<div class="t"><b>${esc(i.n)}</b><small id="ab_${esc(i.id)}">${has ? '= ' + num(base) + ' ' + esc(i.u) : ''}${isOwner() && has ? ` · system ${num(i.st)}${Math.abs(base - i.st) > 0.001 ? ` <span class="${base < i.st ? 'due' : 'neg'}">(${base - i.st > 0 ? '+' : ''}${num(r2(base - i.st))})</span>` : ' ✔'}` : ''}</small></div><div class="aus">${us.map(x => `<label><input data-aud="${esc(i.id)}" data-u="${esc(x.u)}" value="${esc(c[x.u] ?? '')}" inputmode="decimal" placeholder="0"><span>${esc(x.u)}</span></label>`).join('')}</div></div>` }).join('') || '<p class="empty">No items in this category.</p>'}</div>
<div class="cartbar"><div class="cbsum"><b>${counted} / ${items.length} counted</b><span>${esc(cat)}</span></div><button class="btn p" id="audsave" data-act="audsave" ${items.length ? '' : 'disabled'}>Save audit</button></div>`;
}
async function loadAudHist() { const { data } = await sb.from('audits').select('id,date,category,items,mismatched,diff_value,created_by').order('date', { ascending: false }).order('id', { ascending: false }).limit(60); S.au.hist = data || [] }
async function saveAudit() {
  const A = S.au, cat = A.cat, dr = A.draft || {};
  const items = Object.values(S.items).filter(i => i.on !== 0 && !i.mi && (i.cat || 'Other') === cat).sort(itemCmp);
  const lines = items.map(i => { const us = audUnits(i), c = dr[i.id] || {}, has = Object.values(c).some(v => v !== '' && v != null); const base = r2(us.reduce((t, x) => t + (+c[x.u] || 0) * x.f, 0)); return { item_id: +i.id, n: i.n, u: i.u, counts: Object.fromEntries(us.filter(x => c[x.u] !== '' && c[x.u] != null).map(x => [x.u, +c[x.u]])), counted: has ? base : null, system: i.st, diff: has ? r2(base - i.st) : null, value: has ? r2((base - i.st) * costOf(i)) : null } });
  const cnt = lines.filter(l => l.counted != null);
  if (!cnt.length) return toast('Enter at least one count');
  const missing = lines.length - cnt.length;
  if (missing && !await ask(`${missing} item${missing === 1 ? ' is' : 's are'} not counted. Save anyway? Uncounted items are recorded as "not counted", not zero.`, 'Save')) return;
  closeDlgQuiet(); if (!navigator.onLine) return toast('Needs internet to save');
  const b = $('#audsave'); b.disabled = true; b.textContent = 'Saving…';
  const rec = { date: today(), category: cat, lines, items: cnt.length, mismatched: cnt.filter(l => Math.abs(l.diff) > 0.001).length, diff_value: r2(cnt.reduce((t, l) => t + l.value, 0)) };
  const { data: ex } = await sb.from('audits').select('id').eq('date', today()).eq('category', cat).maybeSingle();
  const { error } = ex ? await sb.from('audits').update({ ...rec, updated_by: S.me.id, updated_at: new Date().toISOString() }).eq('id', ex.id) : await sb.from('audits').insert(rec);
  if (error) { b.disabled = false; b.textContent = 'Save audit'; return toast('Not saved: ' + errMsg(error)) }
  lsSet(A.draftKey, null); A.draft = null; A.hist = null; await loadAudToday();
  const nextCat = auditCats().find(c => !(S.audToday || []).some(a => a.category === c)); A.cat = nextCat || cat;
  toast(`${cat} audit saved — ${rec.items} items${isOwner() ? (rec.mismatched ? `, ${rec.mismatched} mismatched` : ', all match') : ''}`); render();
}
async function viewAudit(id) {
  const { data: a, error } = await sb.from('audits').select('*').eq('id', id).single(); if (error) return toast(errMsg(error));
  const own = isOwner(), L = a.lines || [];
  dbox.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:8px"><h2 style="margin:0">${esc(a.category)} · ${dmy(a.date)}</h2><button class="btn sm" data-act="close">Close</button></div>
<p class="mut">Counted by ${esc(staffName(a.created_by) || '')}${a.updated_by ? ', updated by ' + esc(staffName(a.updated_by) || '') : ''} · ${a.items} items${own ? ` · ${a.mismatched} mismatched · ${money(a.diff_value)}` : ''}</p>
${table(['Item', 'Counted', ...(own ? ['= Total', 'System', 'Diff'] : [])], L.map(l => [l.n, l.counted == null ? 'not counted' : Object.entries(l.counts || {}).map(([u, v]) => num(v) + ' ' + u).join(' + ') || '0', ...(own ? [l.counted == null ? '' : num(l.counted) + ' ' + l.u, num(l.system), l.diff == null ? '' : Math.abs(l.diff) < 0.001 ? '✔' : (l.diff > 0 ? '+' : '') + num(l.diff)] : [])]), own ? [2, 3, 4] : [])}
${own ? csvBtn('audit-' + a.category + '-' + a.date, ['Item', 'Counts', 'Counted', 'Unit', 'System', 'Diff', 'Value'], L.map(l => [l.n, Object.entries(l.counts || {}).map(([u, v]) => v + ' ' + u).join(' + '), l.counted ?? '', l.u, l.system, l.diff ?? '', l.value ?? ''])) : ''}`;
  dlg.hidden = false;
}

/* ---------- day book ---------- */
const DENOMS = [500, 200, 100, 50, 20, 10, 5, 2, 1];
const expCat = r => /diesel|petrol|fuel/i.test(r) ? 'Fuel' : /lunch|tea|food|snack|water/i.test(r) ? 'Tea & food' : /hamali|load|unload/i.test(r) ? 'Loading / hamali' : /repair|puncture|tyre|vehicle/i.test(r) ? 'Vehicle repair' : 'Other';
const DBK = { route: ['🚚 Route', 'driver'], counter: ['🏪 Counter', 'counter'], both: ['Route + Counter', 'staff'] };
function dbScope() { const B = S.db || {}; return B.scope === 'day' ? 'day' : isDelivery() ? 'driver' : DBK[B.kind || 'route'][1] }
async function loadDaybook() {
  const B = S.db ??= { d: today() }; const drivers = Object.values(S.staff || {}).filter(x => x.active && x.role === 'delivery');
  const day = B.scope === 'day';
  const K = day ? 'day' : isDelivery() ? 'route' : (B.kind ||= 'route');   // route | counter | both
  const [a, b] = dayRange(B.d);
  if (!day && !isDelivery()) {     // who did route deliveries / counter bills that day → staff choices
    const { data: dd } = await sb.from('invoices').select('d_by,created_by,c_name').gte('d_at', a).lte('d_at', b).in('dstatus', ['delivered', 'partial']).eq('cancelled', false);
    const rc = {}, cc = {}; (dd || []).forEach(x => { if (isCounterName(x.c_name)) { if (x.created_by) cc[x.created_by] = (cc[x.created_by] || 0) + 1 } else if (x.d_by) rc[x.d_by] = (rc[x.d_by] || 0) + 1 });
    const cnt = id => K === 'route' ? (rc[id] || 0) : K === 'counter' ? (cc[id] || 0) : (rc[id] || 0) + (cc[id] || 0);
    const ids = [...new Set([...Object.keys(rc), ...Object.keys(cc), ...Object.values(S.staff || {}).filter(x => x.active).map(x => x.id)])];
    B.cands = ids.map(id => ({ id, n: staffName(id) || '?', c: cnt(id) })).sort((x, y) => y.c - x.c || x.n.localeCompare(y.n));
    if (!B.drvs || !B.drvs.length) B.drvs = B.cands.filter(x => x.c).map(x => x.id);
    if (!B.drvs.length) B.drvs = [drivers[0]?.id || S.me.id];
  }
  if (day || isDelivery()) B.drvs = [S.me.id];
  B.drv = B.drvs[0];
  let qi = sb.from('invoices').select('*').gte('d_at', a).lte('d_at', b).in('dstatus', ['delivered', 'partial']).eq('cancelled', false).order('id');
  let qp = sb.from('payments').select('*').eq('date', B.d).eq('kind', 'in');
  if (!day) qp = qp.in('created_by', B.drvs);
  const cashAcc = acctBy('cash')?.id;
  const [inv, pay, saved, ex, mv, ob] = await Promise.all([qi, qp,
    sb.from('daybooks').select('*').eq('driver_id', B.drv).eq('date', B.d).eq('scope', dbScope()).maybeSingle(),
    day ? sb.from('expenses').select('*').eq('date', B.d) : Promise.resolve({ data: [] }),
    day ? sb.from('money_moves').select('*').eq('date', B.d) : Promise.resolve({ data: [] }),
    day ? sb.rpc('account_balances', { p_on: addDays(B.d, -1) }) : Promise.resolve({ data: [] })]);
  if (inv.error) throw inv.error; if (pay.error) throw pay.error;
  const allB = (inv.data || []).map(mInv), mine = id => B.drvs.includes(id);
  const bills = allB.filter(i => day || (isCounterName(i.cn) ? K !== 'route' && mine(i.by) : K !== 'counter' && mine(i.dBy))), ids = new Set(bills.map(i => String(i.id)));
  const cntIds = new Set(allB.filter(i => isCounterName(i.cn)).map(i => String(i.id))), rtIds = new Set(allB.filter(i => !isCounterName(i.cn)).map(i => String(i.id)));
  const P = (pay.data || []).filter(x => day || K === 'both' || (K === 'route' ? !isCounterName(x.party_name) && !cntIds.has(String(x.invoice_id)) : !rtIds.has(String(x.invoice_id)) || ids.has(String(x.invoice_id))));
  const onBill = P.filter(x => ids.has(String(x.invoice_id))), old = P.filter(x => !ids.has(String(x.invoice_id)));
  const sum = (arr, m) => r2(arr.filter(x => !m || (m === 'UPI' ? /upi/i.test(x.mode) : !/upi/i.test(x.mode))).reduce((t, x) => t + +x.amount, 0));
  const sale = r2(bills.reduce((t, i) => t + i.total, 0));
  const credits = bills.filter(i => i.total - i.rcv > 0.5).map(i => ({ no: i.no, shop: i.cn, amt: r2(i.total - i.rcv), by: i.dCr || '' }));
  const credit = r2(credits.reduce((t, c) => t + c.amt, 0));
  const prepaid = r2(sale - credit - sum(onBill));
  const routes = [...new Set(bills.map(i => S.cust[i.cid]?.r).filter(Boolean))], vehs = [...new Set(bills.map(i => i.veh).filter(Boolean))];
  const masters = [...new Set(bills.map(i => staffName(i.by)).filter(Boolean))];
  const sv = saved.data;
  const autoExps = (ex.data || []).filter(e => !cashAcc || e.account_id === cashAcc || (!e.account_id && /cash/i.test(e.mode))).map(e => ({ why: e.category + (e.note ? ' · ' + e.note : ''), amt: +e.amount, auto: 1 }));
  const openCash = day ? r2(+((ob.data || []).find(x => x.id === cashAcc)?.balance || 0)) : 0;
  const depList = (mv.data || []).filter(m => m.from_account === cashAcc || m.to_account === cashAcc).map(m => ({ out: m.from_account === cashAcc, amt: +m.amount, txt: (m.from_account === cashAcc ? 'to ' + acctName(m.to_account) : 'from ' + acctName(m.from_account)) + (m.note ? ' · ' + m.note : '') + ' · ' + new Date(m.created_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) + ' · ' + (staffName(m.created_by) || '') }));
  const M = mv.data || [], deposits = r2(M.filter(m => m.from_account === cashAcc).reduce((t, m) => t + +m.amount, 0) - M.filter(m => m.to_account === cashAcc).reduce((t, m) => t + +m.amount, 0));
  B.calc = { openCash, depList, autoExps, deposits, staffSplit: day ? Object.entries(bills.reduce((o, i) => { const k = staffName(i.dBy || i.by) || '—'; (o[k] ??= { n: 0, s: 0 }); o[k].n++; o[k].s += i.total; return o }, {})) : [], bills, sale, credit, credits, prepaid, collection: sum(old), olds: old.map(x => ({ n: x.party_name, amt: +x.amount, mode: x.mode, cid: String(x.customer_id || '') })), upi: sum(P, 'UPI'), cashIn: r2(P.filter(x => cashAcc && x.account_id ? x.account_id === cashAcc : /^cash/i.test(x.mode || 'Cash')).reduce((t, x) => t + +x.amount, 0)), returned: bills.filter(i => i.ds === 'partial').length };
  const key = B.drvs.join(',') + '|' + B.d + '|' + (B.scope || ''); if (B.form && B.fkey === key && !sv) { B.saved = null; return } B.fkey = key;
  B.form = sv ? { route: sv.route || '', vehicle: sv.vehicle || '', master: sv.route_master || '', exps: (sv.expenses || []).filter(e => !e.auto), den: sv.denoms || {}, note: sv.note || '' } : { route: routes.join(', '), vehicle: vehs.join(', '), master: masters.join(', '), exps: [], den: {}, note: '' };
  B.saved = sv || null;
}
function dbTotals() {
  const B = S.db, C = B.calc, F = B.form;
  const expense = r2(F.exps.reduce((t, e) => t + (+e.amt || 0), 0) + (C.autoExps || []).reduce((t, e) => t + e.amt, 0));
  const expected = r2((C.openCash || 0) + C.cashIn - expense - (C.deposits || 0));
  const counted = DENOMS.reduce((t, d) => t + d * (+F.den[d] || 0), 0);
  return { expense, expected, counted, diff: r2(counted - expected) };
}
function vDaybook() {
  const B = S.db ??= { d: today() };
  if (!B.calc) { loadDaybook().then(() => S.view === 'daybook' && render(), e => toast('Could not load: ' + errMsg(e))); return '<h1>Day book</h1><p class="empty">Loading…</p>' }
  const C = B.calc, F = B.form, T = dbTotals(), drivers = Object.values(S.staff || {}).filter(x => x.active && x.role === 'delivery');
  const lock = B.saved?.status === 'verified' && !isOwner();
  const row = (l, v, cls = '') => `<div class="dbr ${cls}"><span>${l}</span><b>${v}</b></div>`;
  const day = B.scope === 'day';
  const K = isDelivery() ? 'route' : (B.kind || 'route');
  return `<h1>${day ? 'Day end — all deliveries' : 'Day book · ' + DBK[K][0]}</h1><p class="sub">${day ? 'Every delivered bill (counter + route) and every payment of the day, all staff together.' : "Filled in from today's deliveries."} Check the cash, enter expenses and the note count, then submit.${B.saved ? ` · <b>${B.saved.status === 'verified' ? 'Verified' : 'Submitted'}</b>` : ''}</p>
<div class="row" style="margin-bottom:10px;flex-wrap:wrap"><input type="date" id="dbd" value="${esc(B.d)}" max="${today()}" style="max-width:180px">${!isDelivery() ? `<button class="btn sm ${day ? 'p' : ''}" data-act="dbscope">${day ? 'Switch to one driver' : 'Day end (all)'}</button>` : ''}${isDelivery() || day ? '' : `<span class="useg">${Object.entries(DBK).map(([k, v]) => `<button class="${K === k ? 'on' : ''}" data-act="dbkind" data-k="${k}">${v[0]}</button>`).join('')}</span></div><div class="row" style="margin-bottom:10px;flex-wrap:wrap"><span class="mut">Staff:</span>${(B.cands || []).map(x => `<button class="cchip ${B.drvs.includes(x.id) ? 'on' : ''}" data-act="dbdrvt" data-id="${esc(x.id)}">${B.drvs.includes(x.id) ? '✔ ' : ''}${esc(x.n)}${x.c ? ' · ' + x.c : ''}</button>`).join('')}`}</div>
<div class="sheet dbsheet"><div class="dbhead"><b>${esc(S.co.name)}</b><span>DAY BOOK · ${dmy(B.d)}</span></div>
<div class="grid2"><label class="f">${day ? 'Closed by' : K === 'counter' ? 'Counter staff' : 'Staff'}<input value="${esc(B.drvs.map(staffName).join(' + '))}" disabled></label><label class="f">Route master<input id="dbm" data-dbf="master" value="${esc(F.master)}" ${lock ? 'disabled' : ''}></label>
<label class="f">Route<input id="dbr" data-dbf="route" list="rtl" value="${esc(F.route)}" ${lock ? 'disabled' : ''}><datalist id="rtl">${allRoutes().map(r => `<option value="${esc(r)}">`).join('')}</datalist></label><label class="f">Vehicle<input id="dbv" data-dbf="vehicle" value="${esc(F.vehicle)}" ${lock ? 'disabled' : ''} placeholder="KA29 C 4252"></label></div>
<div class="dbrows">${row(`Sale · ${C.bills.length} bills${C.returned ? ` (${C.returned} part delivered)` : ''}`, money(C.sale))}
${day && C.staffSplit.length ? C.staffSplit.map(([n, o]) => `<div class="dbr sub"><span>delivered by ${esc(n)} · ${o.n} bills</span><span>${money(o.s)}</span></div>`).join('') : ''}
${C.prepaid > 0.5 ? row('Already paid at billing', '− ' + money(C.prepaid), 'mut') : ''}
${row('Credit', '− ' + money(C.credit))}${C.credits.map(c => `<div class="dbr sub"><span>${esc(c.shop)} · ${esc(c.no)}${c.by ? ' · approved ' + esc(c.by) : ''}</span><span>${money(c.amt)}</span></div>`).join('')}
${row('Collection (old dues)', '+ ' + money(C.collection))}${C.olds.map(o => `<div class="dbr sub"><span>${esc(o.n)} · ${esc(o.mode)}${S.cust[o.cid] ? ' · balance now ' + money(S.cust[o.cid].bal) : ''}</span><span>${money(o.amt)}</span></div>`).join('')}
${lock ? '' : '<button class="btn sm" data-act="dbold" style="margin:4px 0 8px">+ Old due collected</button>'}
${row('PhonePe / UPI', '− ' + money(C.upi))}
${row('Expense', '− ' + money(T.expense))}${(C.autoExps || []).map(e => `<div class="dbr sub"><span>${esc(e.why)} (entered)</span><span>${money(e.amt)}</span></div>`).join('')}
<div id="dbexps">${F.exps.map((e, k) => `<div class="dbexp"><input data-dbe="${k}" data-k="why" value="${esc(e.why || '')}" placeholder="Lunch, diesel…" ${lock ? 'disabled' : ''}><input data-dbe="${k}" data-k="amt" value="${esc(e.amt || '')}" inputmode="decimal" placeholder="₹" ${lock ? 'disabled' : ''}>${lock ? '' : `<button class="x" data-act="dbexdel" data-i="${k}" aria-label="Remove">×</button>`}</div>`).join('')}</div>
${lock || B.saved ? '' : '<button class="btn sm" data-act="dbexadd" style="margin:4px 0 8px">+ Add expense</button>'}
${day ? row('Cash in hand at start of day', '+ ' + money(C.openCash)) + row('Cash received today', '+ ' + money(C.cashIn)) : ''}
${C.deposits ? row(C.deposits > 0 ? 'Deposited to bank' : 'Withdrawn from bank', (C.deposits > 0 ? '− ' : '+ ') + money(Math.abs(C.deposits))) + (C.depList || []).map(d => `<div class="dbr sub"><span>${d.out ? 'Deposit' : 'Withdrawal'} ${esc(d.txt)}</span><span>${money(d.amt)}</span></div>`).join('') : ''}
${row(day ? 'Cash in hand should be' : 'Cash to hand over', money(T.expected), 'big')}</div></div>
<div class="sheet dbsheet"><h2>Denomination</h2><div class="dbden">${DENOMS.map(d => `<span class="dl">${d} ×</span><input id="dn${d}" data-den="${d}" value="${esc(F.den[d] ?? '')}" inputmode="numeric" placeholder="0" ${lock ? 'disabled' : ''}><b id="dna${d}">${(+F.den[d] || 0) ? num(d * F.den[d]) : ''}</b>`).join('')}</div>
<div class="dbrows" id="dbtot">${dbTotRows(T)}</div>
<label class="f" style="margin-top:10px">Note<input id="dbn" data-dbf="note" value="${esc(F.note)}" ${lock ? 'disabled' : ''}></label></div>
<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:30px">${lock ? '' : `<button class="btn p" data-act="dbsave" id="dbsb">${B.saved ? 'Update day book' : 'Submit day book'}</button>`}<button class="btn p" data-act="dbimg">📷 Share as image</button><button class="btn" data-act="dbdl">⬇ Download image</button>${NATIVE ? '' : '<button class="btn" data-act="dbcopy">📋 Copy image</button>'}<button class="btn" data-act="dbshare">Share as text</button><button class="btn" data-go="dbhist">History</button>${isOwner() && B.saved && B.saved.status !== 'verified' ? '<button class="btn" data-act="dbverify">✔ Mark verified</button>' : ''}</div>
${isOwner() ? '<div class="sheet"><h2>Recent day books</h2><div id="dblist"><p class="mut">Loading…</p></div></div>' : ''}`;
}
const dbTotRows = T => `<div class="dbr"><span>Cash counted</span><b>${money(T.counted)}</b></div><div class="dbr"><span>Cash to hand over</span><b>${money(T.expected)}</b></div><div class="dbr big ${Math.abs(T.diff) < 1 ? 'ok' : T.diff < 0 ? 'short' : 'excess'}"><span>${Math.abs(T.diff) < 1 ? 'Matches' : T.diff < 0 ? 'SHORT' : 'EXCESS'}</span><b>${Math.abs(T.diff) < 1 ? '✔' : money(Math.abs(T.diff))}</b></div>`;
async function loadDbList() {
  const el = $('#dblist'); if (!el) return;
  const { data } = await sb.from('daybooks').select('id,date,driver_id,route,sale,cash_expected,cash_counted,diff,status').order('date', { ascending: false }).limit(30);
  el.innerHTML = (data || []).length ? table(['Date', 'Driver', 'Route', 'Sale', 'Cash', 'Short/excess', 'Status'], data.map(x => [dmy(x.date), staffName(x.driver_id) || '', x.route || '', money(x.sale), money(x.cash_counted), Math.abs(x.diff) < 1 ? '—' : (x.diff < 0 ? 'Short ' : 'Excess ') + money(Math.abs(x.diff)), x.status === 'verified' ? 'Verified' : 'Submitted']), [3, 4, 5]) : '<p class="empty">No day books yet.</p>';
}
function dbText() {
  const B = S.db, C = B.calc, F = B.form, T = dbTotals();
  const L = [`*${S.co.name} — DAY BOOK*`, `Date: ${dmy(B.d)}`, `Delivered by: ${B.drvs.map(staffName).join(' + ')}`, `Route master: ${F.master}`, `Route: ${F.route}`, `Vehicle: ${F.vehicle}`, '',
    `Sale (${C.bills.length} bills): ₹${num(C.sale)}`, ...(C.prepaid > 0.5 ? [`Paid at billing: ₹${num(C.prepaid)}`] : []), `Credit: ₹${num(C.credit)}`, ...C.credits.map(c => `  • ${c.shop} ${c.no} ₹${num(c.amt)}${c.by ? ' (ok ' + c.by + ')' : ''}`),
    `Collection: ₹${num(C.collection)}`, ...C.olds.map(o => `  • ${o.n} ${o.mode} ₹${num(o.amt)}`), `PhonePe/UPI: ₹${num(C.upi)}`, `Expense: ₹${num(T.expense)}`, ...F.exps.filter(e => +e.amt).map(e => `  • ${e.why || 'Expense'} ₹${num(e.amt)}`), '',
    '*Denomination*', ...DENOMS.filter(d => +F.den[d]).map(d => `${d} × ${F.den[d]} = ${num(d * F.den[d])}`), `Cash: ₹${num(T.counted)}`, `PhonePe: ₹${num(C.upi)}`, `*Total: ₹${num(r2(T.counted + C.upi))}*`, '',
    Math.abs(T.diff) < 1 ? 'Cash matches ✔' : `*${T.diff < 0 ? 'SHORT' : 'EXCESS'}: ₹${num(Math.abs(T.diff))}*`, ...(F.note ? ['Note: ' + F.note] : [])];
  return L.join('\n');
}
async function saveDaybook() {
  const B = S.db, C = B.calc, F = B.form, T = dbTotals();
  if (!T.counted && T.expected > 0) return toast('Enter the note count first');
  if (!navigator.onLine) return toast('Needs internet to submit');
  const b = $('#dbsb'); b.disabled = true; b.textContent = 'Saving…';
  const rec = { scope: dbScope(), open_cash: C.openCash || 0, deposits: C.deposits || 0, date: B.d, driver_id: B.drv, drivers: B.drvs, route_master: F.master, route: F.route, vehicle: F.vehicle, sale: C.sale, collection: C.collection, credit: C.credit, upi: C.upi, expense: T.expense, cash_expected: T.expected, cash_counted: T.counted, diff: T.diff, credits: C.credits, collections: C.olds.map(o => ({ shop: o.n, amt: o.amt, mode: o.mode, bal: S.cust[o.cid]?.bal ?? null })), expenses: [...(C.autoExps || []), ...F.exps.filter(e => +e.amt)], denoms: F.den, bills: C.bills.map(i => i.no), note: F.note };
  const first = !B.saved;
  const { data, error } = first ? await sb.from('daybooks').insert(rec).select().single() : await sb.from('daybooks').update(rec).eq('id', B.saved.id).select().single();
  if (error) { b.disabled = false; b.textContent = first ? 'Submit day book' : 'Update day book'; return toast('Not saved: ' + errMsg(error)) }
  if (first && F.exps.filter(e => +e.amt).length) await sb.from('expenses').insert(F.exps.filter(e => +e.amt).map(e => ({ date: B.d, category: expCat(e.why || ''), amount: r2(+e.amt), mode: 'Cash', note: `${e.why || 'Expense'} · day book ${staffName(B.drv) || ''}`, client_ref: uuid() })));
  B.saved = data; toast(Math.abs(T.diff) < 1 ? 'Day book submitted — cash matches' : `Day book submitted — ${T.diff < 0 ? 'short' : 'excess'} ${money(Math.abs(T.diff))}`); render();
}
function oldDueDlg() {
  S.od = { cid: '', amt: '', mode: 'Cash' }; drawOld();
}
function drawOld() {
  const O = S.od, c = S.cust[O.cid];
  dbox.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:8px"><h2 style="margin:0">Old due collected</h2><button class="btn sm" data-act="close">Close</button></div>
${c ? `<div class="chip"><div><b>${esc(c.n)}</b><div class="mut">${esc([c.r, c.m].filter(Boolean).join(' · '))}</div><div class="mut">Balance due: <b class="${c.bal > 0 ? 'due' : ''}">${money(c.bal || 0)}</b></div></div><button class="btn sm" data-act="odunpick">Change</button></div>`
  : `<label class="f">Party<div class="drop"><input id="odq" placeholder="Search shop name or mobile" autocomplete="off" data-search="odcust"><div class="res" id="odqr"></div></div></label>`}
<div class="dst" style="grid-template-columns:1fr 1fr;margin-top:12px">${['Cash', 'UPI'].map(m => `<button class="${O.mode === m ? 'on delivered' : ''}" data-act="odmode" data-k="${m}">${m}</button>`).join('')}</div>
<label class="f" style="margin-top:10px">Amount ₹<input id="odamt" data-od="amt" value="${esc(O.amt)}" inputmode="decimal" style="font-size:20px"></label>
${c && +O.amt ? `<p class="mut" style="margin:6px 0 0">Balance after: ${money(r2((c.bal || 0) - +O.amt))}</p>` : ''}
<button class="btn p" id="odsave" data-act="odsave" style="width:100%;margin-top:12px;min-height:50px">Save to ${c ? esc(c.n) + "'s" : 'party'} ledger</button>`;
  dlg.hidden = false; if (!c) setTimeout(() => $('#odq')?.focus(), 50);
}
async function saveOld() {
  const O = S.od, c = S.cust[O.cid], amt = r2(+O.amt || 0), B = S.db;
  if (!c) return toast('Choose the party'); if (!(amt > 0)) return toast('Enter the amount');
  if (!navigator.onLine) return toast('Needs internet');
  const b = $('#odsave'); b.disabled = true;
  const { error } = await sb.rpc('record_payment', { p: { kind: 'in', party_id: +c.id, amount: amt, mode: O.mode, ref: 'Old due · day book', date: B.d, client_ref: uuid(), by: B.drv !== S.me.id ? B.drv : '' } });
  if (error) { b.disabled = false; return toast('Not saved: ' + errMsg(error)) }
  toast(`${money(amt)} ${O.mode} from ${c.n} — ledger updated`); closeDlgQuiet(); B.calc = null; S.lastMaster = 0; await loadMaster(true).catch(() => { }); render();
}
function dbRecNow() {                 // current screen as a record (same shape as a saved day book)
  const B = S.db, C = B.calc, F = B.form, T = dbTotals();
  return { scope: dbScope(), open_cash: C.openCash || 0, deposits: C.deposits || 0, date: B.d, driver_id: B.drv, drivers: B.drvs, route_master: F.master, route: F.route, vehicle: F.vehicle, sale: C.sale, prepaid: C.prepaid, collection: C.collection, credit: C.credit, upi: C.upi, expense: T.expense, cash_expected: T.expected, cash_counted: T.counted, diff: T.diff, credits: C.credits, collections: C.olds.map(o => ({ shop: o.n, amt: o.amt, mode: o.mode, bal: S.cust[o.cid]?.bal ?? null })), expenses: [...(C.autoExps || []), ...F.exps.filter(e => +e.amt)], denoms: F.den, bills: C.bills.map(i => i.no), note: F.note, status: B.saved?.status || 'draft' };
}
function dbImage(r) {                   // draws the day book like the paper sheet → PNG base64
  const W = 900, pad = 36, lh = 40, rows = [];
  const H0 = (l, v) => rows.push({ t: 'kv', l, v }), sub = (l, v) => rows.push({ t: 'sub', l, v }), gap = () => rows.push({ t: 'gap' }), head = l => rows.push({ t: 'head', l });
  H0('Date', dmy(r.date)); H0(r.scope === 'day' ? 'Day end · closed by' : 'Delivered by', (r.drivers?.length ? r.drivers : [r.driver_id]).map(staffName).join(' + ')); H0('Route master', r.route_master || ''); H0('Route', r.route || ''); H0('Vehicle', r.vehicle || '');
  gap(); H0(`Sale (${(r.bills || []).length} bills)`, '₹ ' + num(r.sale)); if (+r.prepaid > 0.5) H0('Paid at billing', '₹ ' + num(r.prepaid));
  H0('Credit', '₹ ' + num(r.credit)); (r.credits || []).forEach(c => sub(`${c.shop} · ${c.no}${c.by ? ' · ok ' + c.by : ''}`, '₹ ' + num(c.amt)));
  H0('Collection (old dues)', '₹ ' + num(r.collection)); (r.collections || []).forEach(c => sub(`${c.shop} · ${c.mode}${c.bal != null ? ' · bal now ₹' + num(c.bal) : ''}`, '₹ ' + num(c.amt)));
  H0('Expense', '₹ ' + num(r.expense)); (r.expenses || []).forEach(e => sub(e.why || 'Expense', '₹ ' + num(e.amt)));
  if (r.scope === 'day') H0('Cash at start of day', '₹ ' + num(r.open_cash || 0));
  if (+r.deposits) H0(+r.deposits > 0 ? 'Deposited to bank' : 'Withdrawn from bank', '₹ ' + num(Math.abs(r.deposits)));
  H0('PhonePe / UPI', '₹ ' + num(r.upi));
  gap(); head('DENOMINATION'); DENOMS.forEach(d => { const n = +(r.denoms || {})[d] || 0; if (n) rows.push({ t: 'den', d, n }) });
  rows.push({ t: 'tot', l: r.scope === 'day' ? 'Cash in hand should be' : 'Cash to hand over', v: '₹ ' + num(r.cash_expected) });
  rows.push({ t: 'tot', l: 'Cash counted', v: '₹ ' + num(r.cash_counted) }); rows.push({ t: 'tot', l: 'PhonePe', v: '₹ ' + num(r.upi) }); rows.push({ t: 'big', l: 'TOTAL', v: '₹ ' + num(r2(+r.cash_counted + +r.upi)) });
  rows.push({ t: 'res', l: Math.abs(r.diff) < 1 ? 'Cash matches ✔' : (r.diff < 0 ? 'SHORT ₹ ' : 'EXCESS ₹ ') + num(Math.abs(r.diff)), c: Math.abs(r.diff) < 1 ? '#17773a' : r.diff < 0 ? '#c62828' : '#b45309' });
  if (r.note) sub('Note: ' + r.note, '');
  const hgt = { kv: lh, sub: 32, gap: 14, head: 46, den: 36, tot: 40, big: 54, res: 60 };
  const H = 150 + rows.reduce((t, x) => t + hgt[x.t], 0) + 70;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#111'; g.textBaseline = 'middle';
  const F = (w, z) => `${w} ${z}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  g.font = F(800, 38); g.textAlign = 'center'; g.fillText(String(S.co.name || '').toUpperCase(), W / 2, 50);
  g.font = F(600, 22); g.fillText('DAY BOOK · ' + dmy(r.date) + (r.status === 'verified' ? ' · VERIFIED' : ''), W / 2, 92);
  g.strokeStyle = '#111'; g.lineWidth = 3; g.beginPath(); g.moveTo(pad, 120); g.lineTo(W - pad, 120); g.stroke();
  let y = 140; g.lineWidth = 1; g.strokeStyle = '#ccc';
  const line = yy => { g.beginPath(); g.moveTo(pad, yy); g.lineTo(W - pad, yy); g.stroke() };
  for (const x of rows) {
    const h = hgt[x.t], cy = y + h / 2; g.textAlign = 'left';
    if (x.t === 'kv') { g.font = F(500, 24); g.fillStyle = '#444'; g.fillText(x.l, pad, cy); g.font = F(700, 26); g.fillStyle = '#111'; g.textAlign = 'right'; g.fillText(x.v, W - pad, cy); line(y + h) }
    else if (x.t === 'sub') { g.font = F(400, 20); g.fillStyle = '#555'; const l = x.l.length > 58 ? x.l.slice(0, 57) + '…' : x.l; g.fillText('   • ' + l, pad, cy); g.textAlign = 'right'; g.fillText(x.v, W - pad, cy) }
    else if (x.t === 'head') { g.font = F(800, 22); g.fillStyle = '#111'; g.fillText(x.l, pad, cy + 4) }
    else if (x.t === 'den') { g.font = F(600, 24); g.fillStyle = '#111'; g.fillText(`${x.d}  ×  ${x.n}`, pad + 20, cy); g.textAlign = 'right'; g.fillText(num(x.d * x.n), W - pad, cy); line(y + h) }
    else if (x.t === 'tot') { g.font = F(600, 24); g.fillText(x.l, pad, cy); g.textAlign = 'right'; g.fillText(x.v, W - pad, cy) }
    else if (x.t === 'big') { g.strokeStyle = '#111'; g.lineWidth = 3; line(y + 4); g.lineWidth = 1; g.strokeStyle = '#ccc'; g.font = F(800, 32); g.fillText(x.l, pad, cy + 4); g.textAlign = 'right'; g.fillText(x.v, W - pad, cy + 4) }
    else if (x.t === 'res') { g.fillStyle = x.c; g.font = F(800, 30); g.textAlign = 'center'; g.fillText(x.l, W / 2, cy + 6); g.fillStyle = '#111' }
    y += h;
  }
  g.font = F(400, 18); g.fillStyle = '#888'; g.textAlign = 'center'; g.fillText('Adarsh Billing · ' + new Date().toLocaleString('en-IN'), W / 2, H - 30);
  return cv.toDataURL('image/png').split(',')[1];
}
async function shareDbImage(r) {
  const name = `DayBook-${r.date}-${(staffName(r.driver_id) || 'driver').replace(/[^\w]+/g, '_')}.png`, b64 = dbImage(r);
  try {
    if (!NATIVE && navigator.canShare) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); const f = new File([u], name, { type: 'image/png' }); if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: 'Day book' }); return } }
    await saveFile(name, b64, 'image/png', 'Day book ' + dmy(r.date));
  } catch (e) { if (!/cancel|abort/i.test(errMsg(e))) toast('Could not share: ' + errMsg(e)) }
}
function dbImgName(r) { return `DayBook-${r.date}-${(r.scope === 'day' ? 'DayEnd' : (staffName(r.driver_id) || 'driver')).replace(/[^\w]+/g, '_')}.png` }
function b64Blob(b64, mime) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); return new Blob([u], { type: mime }) }
async function downloadDbImage(r) {        // plain download: works with WhatsApp Web (attach the saved PNG)
  const name = dbImgName(r), b64 = dbImage(r);
  try {
    if (NATIVE) { try { await Filesystem.writeFile({ path: name, data: b64, directory: Directory.Documents }); toast('Saved to Documents/' + name) } catch { await saveFile(name, b64, 'image/png', 'Day book') } return }
    const url = URL.createObjectURL(b64Blob(b64, 'image/png')), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Downloaded ' + name);
  } catch (e) { toast('Could not save: ' + errMsg(e)) }
}
async function copyDbImage(r) {            // copy to clipboard → Ctrl+V in WhatsApp Web chat
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': b64Blob(dbImage(r), 'image/png') })]); toast('Image copied — paste (Ctrl+V) in WhatsApp Web') }
  catch (e) { toast('Copy not allowed here, use Download'); }
}
async function shareDaybook() {
  const txt = dbText();
  if (NATIVE) { try { await Share.share({ text: txt, dialogTitle: 'Share day book' }); return } catch { } }
  window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank', 'noopener');
}

/* ---------- over-the-air updates ---------- */
const OTA_UI = {
  toast: m => toast(m),
  ready: (v, apply) => { S.otaApply = apply; S.otaV = v; const b = $('#otabar'); if (b) b.remove(); document.body.insertAdjacentHTML('beforeend', `<div id="otabar" class="otabar"><span>Update 1.${v} is ready</span><button class="btn sm p" data-act="otaapply">Restart now</button><button class="x" data-act="otalater" aria-label="Later">×</button></div>`) },
  needApk: v => { if (lsGet('apkask') === v) return; lsSet('apkask', v); document.body.insertAdjacentHTML('beforeend', `<div id="otabar" class="otabar"><span>Version 1.${v} needs a one-time app install</span><a class="btn sm p" href="https://github.com/adarsh8traders/adarsh-billing/releases/latest/download/Adarsh-Billing.apk">Download</a><button class="x" data-act="otalater" aria-label="Later">×</button></div>`) }
};
otaReady();
setTimeout(() => otaCheck(OTA_UI), 4000);
/* ---------- backup server (DR) switch ---------- */
function useServer(o) {                     // o = {url,key} for the backup PC, or null for the cloud
  try { o ? localStorage.setItem('ab_srv', JSON.stringify({ url: o.url.replace(/\/+$/, ''), key: o.key })) : localStorage.removeItem('ab_srv') } catch (e) { }
  try { if (S.session) lsSet('pool_' + uid(), []) } catch (e) { }   // reserved bill numbers belong to the old server
  location.reload();
}
async function checkServer(manual) {        // reads server.json published with the web app (GitHub Pages)
  try {
    const base = NATIVE ? 'https://adarsh8traders.github.io/adarsh-billing/' : './';
    const r = await fetch(base + 'server.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.mode === 'dr' && j.url && j.key) {
      if (ON_DR && SRV.url === j.url.replace(/\/+$/, '')) { if (manual) toast('Already on the backup server'); return }
      if (confirm('⚠ Main server is down. The BACKUP server is switched on.\n\nSwitch this ' + (NATIVE ? 'phone' : 'computer') + ' to the backup server now?\n(You will need to log in again.)')) useServer(j);
    } else if (ON_DR) {
      if (confirm('✅ The main cloud server is back.\n\nSwitch back to the main server now?')) useServer(null);
    } else if (manual) toast('Main server is in use (no backup switched on)');
  } catch (e) { if (manual) toast('Could not check: ' + errMsg(e)) }
}
setTimeout(() => checkServer(false), 2500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkServer(false); if (S.view === 'bank') { freshBank('bank'); render() } } });
if (ON_DR) document.body.insertAdjacentHTML('afterbegin', '<div id="drbar" style="position:sticky;top:0;z-index:99;background:#b42318;color:#fff;text-align:center;font-weight:700;padding:6px;font-size:14px">BACKUP SERVER (DR) — <a href="#" data-act="srvcloud" style="color:#fff;text-decoration:underline">switch to main</a></div>');
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') otaCheck(OTA_UI) });

/* ---------- banking ---------- */
const isCounterName = n => /(counter|cash|walk[ -]?in)/i.test(n || '');
const acctBy = role => (S.accts || []).find(a => a.role === role);
function defAcct(mode, partyName, kind) {
  if (/^cash/i.test(mode || 'Cash')) return acctBy('cash')?.id;
  if (kind === 'in') return (isCounterName(partyName) ? acctBy('counter_upi') : acctBy('route_upi'))?.id;
  return acctBy('counter_upi')?.id;
}
const acctName = id => (S.accts || []).find(a => a.id === +id)?.name || '';
const acctSel = (name, sel, extra = '') => `<select name="${name}" ${extra}>${(S.accts || []).map(a => `<option value="${a.id}"${+sel === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`;
const MOVES = [['deposit', 'Cash deposit to bank', 'cash', 'bank'], ['withdraw', 'Cash withdrawn from bank', 'bank', 'cash'], ['transfer', 'Transfer between banks', 'bank', 'bank'], ['charge', 'Bank charges', 'bank', null], ['interest', 'Interest received', null, 'bank'], ['income', 'Other money in', null, 'any'], ['expense', 'Other money out', 'any', null]];
async function loadBank() {
  const K = S.bk ??= { d: today(), acc: '', from: today().slice(0, 7) + '-01', to: today() };
  const [b, l] = await Promise.all([sb.rpc('account_balances', { p_on: K.d }), sb.rpc('money_ledger', { p_from: K.from, p_to: K.to })]);
  if (b.error) throw b.error; if (l.error) throw l.error;
  K.bal = b.data || []; K.led = (l.data || []).sort((x, y) => (x.date + x.at).localeCompare(y.date + y.at));
}
function dayHead(l, prev, rows, span) {   // Google Pay style: day's UPI total above the day's latest entry
  if (prev && prev.date === l.date) return '';
  const day = rows.filter(x => x.date === l.date), upi = day.filter(x => /upi/i.test(x.mode || '') && +x.amt > 0), u = upi.reduce((t, x) => t + +x.amt, 0);
  const cash = day.filter(x => /cash/i.test(x.mode || '') && +x.amt > 0).reduce((t, x) => t + +x.amt, 0);
  const wd = new Date(l.date + 'T00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  return `<tr class="dayh"><td colspan="${span}"><div class="dh"><span>${esc(wd)}${l.date === today() ? ' · Today' : ''}</span><span>${u ? `<b class="upit">📱 UPI ${money(u)}</b> <small>${upi.length} payment${upi.length > 1 ? 's' : ''}</small>` : '<small class="mut">No UPI</small>'}${cash ? ` <small class="mut">· 💵 Cash ${money(cash)}</small>` : ''}</span></div></td></tr>`;
}
function vBank() {
  const K = S.bk ??= { d: today(), acc: '', from: today().slice(0, 7) + '-01', to: today() };
  if (!K.bal) { loadBank().then(() => S.view === 'bank' && render(), e => toast('Could not load: ' + errMsg(e))); return '<h1>Banking</h1><p class="empty">Loading…</p>' }
  const tot = K.bal.reduce((t, a) => t + +a.balance, 0);
  const acc = K.acc ? K.bal.find(a => String(a.id) === String(K.acc)) : null;
  const rows = K.led.filter(l => !K.acc || String(l.account_id) === String(K.acc));
  let run = 0; if (acc) { const before = +acc.balance - K.led.filter(l => String(l.account_id) === String(acc.id) && l.date > K.to).reduce((t, l) => t + +l.amt, 0); run = before - rows.reduce((t, l) => t + +l.amt, 0) }
  const noAcc = K.led.filter(l => !l.account_id).length;
  const open0 = run; const bals = rows.map(l => (run += +l.amt)); const order = rows.map((_, k) => k).reverse();   // newest first
  return `<h1>Banking</h1><p class="sub">Where money is today · total ${money(tot)}</p>
<div class="bcards">${K.bal.map(a => `<button class="bcard ${String(K.acc) === String(a.id) ? 'on' : ''}" data-act="bkacc" data-id="${a.id}"><span class="bn">${a.kind === 'cash' ? '💵' : '🏦'} ${esc(a.name)}</span><b class="${+a.balance < 0 ? 'due' : ''}">${money(a.balance)}</b><small>Today +${money(a.today_in)} · −${money(a.today_out)}</small></button>`).join('')}</div>
<div class="row" style="gap:8px;flex-wrap:wrap;margin:12px 0">${MOVES.slice(0, 3).map(m => `<button class="btn ${m[0] === 'deposit' ? 'p' : ''}" data-act="bkmove" data-k="${m[0]}">${m[1]}</button>`).join('')}<select id="bkmore" style="max-width:200px"><option value="">More entries…</option>${MOVES.slice(3).map(m => `<option value="${m[0]}">${m[1]}</option>`).join('')}${isOwner() ? '<option value="opening">Set opening balances</option>' : ''}</select></div>
<div class="sheet"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><h2 style="margin:0">${acc ? esc(acc.name) + ' statement' : 'All money movement'}</h2><span class="row" style="gap:6px"><input type="date" id="bkf" value="${esc(K.from)}" style="max-width:160px"><span class="mut">to</span><input type="date" id="bkt" value="${esc(K.to)}" max="${today()}" style="max-width:160px">${acc ? '<button class="btn sm" data-act="bkacc" data-id="">All accounts</button>' : ''}</span></div>
${noAcc ? `<p class="due">${noAcc} entries have no account — tap them to set one.</p>` : ''}
${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Details</th>${acc ? '' : '<th>Account</th>'}<th class="n">In</th><th class="n">Out</th>${acc ? '<th class="n">Balance</th>' : ''}</tr></thead><tbody>${order.map((k, ix) => { const l = rows[k], bal = bals[k]; return dayHead(l, ix ? rows[order[ix - 1]] : null, rows, acc ? 5 : 5) + `<tr ${!isOwner() ? '' : l.src === 'move' ? `data-act="bkdelmove" data-id="${l.ref_id}" style="cursor:pointer"` : l.src === 'payment' ? `data-act="bkfixpay" data-id="${l.ref_id}" style="cursor:pointer"` : ''}><td data-l="Date">${dmy(l.date)}</td><td data-l="Details">${esc(l.label)}<br><small class="mut">${esc(l.mode || '')}${l.by_staff ? ' · ' + esc(staffName(l.by_staff) || '') : ''}</small></td>${acc ? '' : `<td data-l="Account">${l.account_id ? esc(acctName(l.account_id)) : '<span class="due">not set</span>'}</td>`}<td class="n" data-l="In">${l.amt > 0 ? money(l.amt) : ''}</td><td class="n" data-l="Out">${l.amt < 0 ? money(-l.amt) : ''}</td>${acc ? `<td class="n" data-l="Balance"><b>${money(bal)}</b></td>` : ''}</tr>` }).join('')}${acc ? `<tr><td>${dmy(K.from)}</td><td><b>Opening</b></td><td></td><td></td><td class="n"><b>${money(open0)}</b></td></tr>` : ''}</tbody></table></div>` : '<p class="empty">No movement in these dates.</p>'}
${csvBtn('money-' + (acc ? acc.name : 'all') + '-' + K.from + '-' + K.to, ['Date', 'Account', 'Details', 'Mode', 'In', 'Out'], order.map(k => rows[k]).map(l => [l.date, acctName(l.account_id), l.label, l.mode || '', l.amt > 0 ? +l.amt : '', l.amt < 0 ? -l.amt : '']))}</div>
<p class="mut">Rules: Cash → Cash in hand · counter UPI → ${esc(acctBy('counter_upi')?.name || '')} · route UPI → ${esc(acctBy('route_upi')?.name || '')}. Tap a payment to move it to another account.</p>`;
}
function moveDlg(k) {
  const m = MOVES.find(x => x[0] === k); const opt = side => side === 'cash' ? (S.accts || []).filter(a => a.kind === 'cash') : side === 'bank' ? (S.accts || []).filter(a => a.kind === 'bank') : (S.accts || []);
  const sel = (nm, side, def) => `<select name="${nm}">${opt(side).map(a => `<option value="${a.id}"${a.id === def ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`;
  const defBank = k === 'deposit' ? acctBy('route_upi')?.id : acctBy('counter_upi')?.id;
  dbox.innerHTML = `<h2>${m[1]}</h2><form id="mvf" class="grid2"><label class="f">Date<input type="date" name="d" value="${today()}" max="${today()}"></label><label class="f">Amount (₹)<input name="amt" inputmode="decimal" required></label>
${m[2] ? `<label class="f">From${sel('from', m[2], m[2] === 'cash' ? acctBy('cash')?.id : defBank)}</label>` : ''}${m[3] ? `<label class="f">To${sel('to', m[3], m[3] === 'cash' ? acctBy('cash')?.id : k === 'transfer' ? acctBy('route_upi')?.id : defBank)}</label>` : ''}
<label class="f" style="grid-column:1/-1">Note<input name="note" placeholder="${k === 'deposit' ? 'e.g. Deposited by Vinay, slip no.' : 'Details'}"></label>
<div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn p" id="mvsb">Save</button></div></form>`;
  dlg.hidden = false;
  $('#mvf').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)), amt = r2(+f.amt);
    if (!(amt > 0)) return toast('Enter an amount'); if (f.from && f.to && f.from === f.to) return toast('From and To must be different');
    $('#mvsb').disabled = true;
    const { error } = await sb.from('money_moves').insert({ date: f.d, kind: k, from_account: f.from ? +f.from : null, to_account: f.to ? +f.to : null, amount: amt, note: f.note || '' });
    if (error) { $('#mvsb').disabled = false; return toast('Not saved: ' + errMsg(error)) }
    toast(`${m[1]} ${money(amt)} saved`); closeDlgQuiet(); S.bk.bal = null; render();
  };
}
function openingDlg() {
  dbox.innerHTML = `<h2>Opening balances</h2><p class="mut">Balance in each account at the start of the date you choose (from your bank passbook / cash count).</p><form id="opf">${(S.accts || []).map(a => `<div class="grid2" style="margin-bottom:6px"><label class="f">${esc(a.name)} ₹<input name="o${a.id}" inputmode="decimal" value="${esc(a.opening)}"></label><label class="f">As on<input type="date" name="d${a.id}" value="${esc(a.opening_date)}"></label></div>`).join('')}
<div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn p" id="opsb">Save</button></div></form>`;
  dlg.hidden = false;
  $('#opf').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); $('#opsb').disabled = true;
    for (const a of S.accts) { const { error } = await sb.from('accounts').update({ opening: r2(+f['o' + a.id] || 0), opening_date: f['d' + a.id] }).eq('id', a.id); if (error) { $('#opsb').disabled = false; return toast('Not saved: ' + errMsg(error)) } }
    toast('Opening balances saved'); closeDlgQuiet(); S.lastMaster = 0; await loadMaster(true); S.bk.bal = null; render();
  };
}
async function fixPayAcct(id) {
  const l = S.bk.led.find(x => x.src === 'payment' && String(x.ref_id) === String(id)); if (!l) return;
  dbox.innerHTML = `<h2>Move payment</h2><p>${esc(l.label)} · ${money(Math.abs(l.amt))} · ${dmy(l.date)}</p><form id="fpf"><label class="f">Account${acctSel('acc', l.account_id)}</label><div class="row" style="justify-content:flex-end;margin-top:10px"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn p">Save</button></div></form>`;
  dlg.hidden = false;
  $('#fpf').onsubmit = async e => { e.preventDefault(); const acc = +new FormData(e.target).get('acc'); const { error } = await sb.from('payments').update({ account_id: acc }).eq('id', id); if (error) return toast('Not saved: ' + errMsg(error)); toast('Moved to ' + acctName(acc)); closeDlgQuiet(); S.bk.bal = null; render() };
}

/* ---------- day book history ---------- */
async function loadDbHist() {
  const H = S.dbh ??= { m: today().slice(0, 7), drv: '' };
  let q = sb.from('daybooks').select('*').gte('date', H.m + '-01').lte('date', monthEnd(H.m)).order('date', { ascending: false }).order('id', { ascending: false });
  if (isDelivery()) q = q.eq('driver_id', S.me.id); else if (H.drv) q = q.eq('driver_id', H.drv);
  const { data, error } = await q; if (error) throw error; H.rows = data || [];
}
function vDbHist() {
  const H = S.dbh ??= { m: today().slice(0, 7), drv: '' };
  if (!H.rows) { loadDbHist().then(() => S.view === 'dbhist' && render(), e => toast('Could not load: ' + errMsg(e))); return '<h1>Day book history</h1><p class="empty">Loading…</p>' }
  const drivers = Object.values(S.staff || {}).filter(x => x.role === 'delivery' || H.rows.some(r => r.driver_id === x.id));
  const sum = k => H.rows.reduce((t, r) => t + +r[k], 0), short = H.rows.filter(r => r.diff < -0.5).reduce((t, r) => t + +r.diff, 0);
  return `<h1>Day book history</h1><p class="sub">${H.rows.length} day books · sale ${money(sum('sale'))} · collection ${money(sum('collection'))}${short ? ` · <span class="due">short ${money(-short)}</span>` : ''}</p>
<div class="row" style="margin-bottom:10px;flex-wrap:wrap"><input type="month" id="dbhm" value="${esc(H.m)}" style="max-width:190px">${isDelivery() ? '' : `<select id="dbhd" style="max-width:220px"><option value="">All drivers</option>${drivers.map(x => `<option value="${esc(x.id)}"${H.drv === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`}<button class="btn" data-go="daybook">Today's day book</button></div>
<div class="dlist">${H.rows.map(r => `<div class="dcard" style="cursor:default"><span class="trow"><b>${dmy(r.date)} · ${r.scope === 'day' ? 'Day end (all)' : esc((r.drivers?.length ? r.drivers : [r.driver_id]).map(staffName).join(' + '))}</b><span class="dtag ${r.status === 'verified' ? 'dd' : 'dp'}">${r.status === 'verified' ? 'Verified' : 'Submitted'}</span></span>
<span class="trow mut"><span>${esc(r.route || '—')}${r.vehicle ? ' · ' + esc(r.vehicle) : ''}</span><span>${(r.bills || []).length} bills</span></span>
<span class="trow"><span>Sale <b>${money(r.sale)}</b> · Credit ${money(r.credit)} · Coll. ${money(r.collection)} · UPI ${money(r.upi)}</span><b class="${Math.abs(r.diff) < 1 ? '' : r.diff < 0 ? 'due' : ''}">${Math.abs(r.diff) < 1 ? '✔ matches' : (r.diff < 0 ? 'Short ' : 'Excess ') + money(Math.abs(r.diff))}</b></span>
<span class="row" style="gap:8px;margin-top:6px"><button class="btn sm" data-act="dbhopen" data-id="${r.id}">View</button><button class="btn sm p" data-act="dbhimg" data-id="${r.id}">📷 Share image</button><button class="btn sm" data-act="dbhdl" data-id="${r.id}">⬇ Download</button></span></div>`).join('') || '<p class="empty">No day books this month.</p>'}</div>`;
}
function openDbHist(id) {
  const r = (S.dbh?.rows || []).find(x => String(x.id) === String(id)); if (!r) return;
  const src = 'data:image/png;base64,' + dbImage(r);
  dbox.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:8px"><h2 style="margin:0">Day book ${dmy(r.date)}</h2><button class="btn sm" data-act="close">Close</button></div><img src="${src}" alt="Day book" style="width:100%;border:1px solid var(--line);border-radius:8px"><div class="row" style="gap:8px;margin-top:10px">${isOwner() && r.status !== 'verified' ? `<button class="btn" data-act="dbhverify" data-id="${r.id}">✔ Mark verified</button>` : ''}<button class="btn p" data-act="dbhimg" data-id="${r.id}">📷 Share image</button><button class="btn" data-act="dbhdl" data-id="${r.id}">⬇ Download</button>${NATIVE ? '' : `<button class="btn" data-act="dbhcopy" data-id="${r.id}">📋 Copy</button>`}</div>`;
  dlg.hidden = false;
}

/* ---------- invoice view / pdf ---------- */
function loadQty(l) {                     // line quantity for the loader: base units + boxes
  const it = S.items[l.iid] || S.items[String(l.item_id)], f = +l.f || 1, base = r2((+l.q || 0) * f);
  const bu = l.bu || (f === 1 ? l.u : it?.u) || l.u;
  const big = it ? unitsOf(it).filter(x => x.f > 1).sort((a, b) => b.f - a.f)[0] : (f > 1 ? { u: l.u, f } : null);
  return { base, bu, box: big ? r2(base / big.f) : null, bxu: big ? big.u : '' };
}
function payTxt(i) { const c = +i.cash || 0, u = +i.upi || 0, rc = +i.rcv || 0; if (!rc) return 'Credit'; const parts = c || u ? [c ? 'Cash ' + money(c) : '', u ? 'UPI ' + money(u) : ''].filter(Boolean) : [esc(i.mode) + ' ' + money(rc)]; return parts.join(' + ') + (i.total - rc > 0.5 ? ' · credit ' + money(i.total - rc) : '') }
function gstSplit(i) {                  // per-rate GST summary of a bill
  const G = {}; (i.lines || []).forEach(l => { const g = +l.g || 0, o = G[g] ??= { tv: 0, tx: 0 }; o.tv += +l.tv || 0; o.tx += +l.tx || 0 });
  return Object.keys(G).map(Number).sort((a, b) => a - b).map(g => ({ g, tv: r2(G[g].tv), tx: r2(G[g].tx) }));
}
function gstTable(i) {
  const rs = gstSplit(i), inter = !!+i.igst; if (!rs.length) return '';
  const t = rs.reduce((a, r) => ({ tv: a.tv + r.tv, tx: a.tx + r.tx }), { tv: 0, tx: 0 });
  const cells = r => inter ? `<td class="n">${money(r.tx)}</td>` : `<td class="n">${money(r.tx / 2)}</td><td class="n">${money(r.tx / 2)}</td>`;
  return `<h2 style="margin:14px 0 6px">GST summary</h2><div class="scroll"><table><thead><tr><th>GST rate</th><th class="n">Taxable</th>${inter ? '<th class="n">IGST</th>' : '<th class="n">CGST</th><th class="n">SGST</th>'}<th class="n">Total</th></tr></thead><tbody>${rs.map(r => `<tr><td>${r.g}%</td><td class="n">${money(r.tv)}</td>${cells(r)}<td class="n">${money(r.tv + r.tx)}</td></tr>`).join('')}<tr><td><b>Total</b></td><td class="n"><b>${money(t.tv)}</b></td>${cells(t).replace(/<td class="n">/g, '<td class="n"><b>').replace(/<\/td>/g, '</b></td>')}<td class="n"><b>${money(t.tv + t.tx)}</b></td></tr></tbody></table></div>`;
}
function invHTML(i) {
  const co = S.co;
  return `<div class="inv"><div class="hd"><b>${esc(co.name)}</b>${esc(co.addr)}<br>GSTIN ${esc(co.gstin)} · Ph ${esc(co.mobile)}<div style="font-weight:700;margin-top:6px">TAX INVOICE${i.x ? ' — CANCELLED' : ''}</div></div>
<div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:8px"><div><span class="mut">Bill to</span><br><b>${esc(i.cn)}</b>${i.ca ? '<br>' + esc(i.ca) : ''}${i.cg ? '<br>GSTIN ' + esc(i.cg) : ''}${i.cm ? '<br>Ph ' + esc(i.cm) : ''}</div><div style="text-align:right">No. <b>${esc(i.no)}</b><br>Date ${dmy(i.d)}${i.veh ? '<br>Vehicle ' + esc(i.veh) : ''}</div></div>
${(() => { const L = i.lines.map(l => ({ ...l, ...loadQty(l) })), hb = L.some(l => l.box != null); return `<div class="scroll"><table class="stack"><thead><tr><th>Item</th>${hb ? '<th class="n">Box</th>' : ''}<th class="n">Qty</th><th class="n">Rate (incl. GST)</th><th class="n">Amount</th></tr></thead><tbody>${L.map(l => `<tr><td>${esc(l.n)}</td>${hb ? `<td class="n" data-l="Box"><b>${l.box != null ? num(l.box) + ' ' + esc(l.bxu) : ''}</b></td>` : ''}<td class="n" data-l="Qty">${num(l.base)} ${esc(l.bu)}</td><td class="n" data-l="Rate">${money(+l.base ? l.amt / l.base : l.r)}</td><td class="n" data-l="Amount">${money(l.amt)}</td></tr>`).join('')}</tbody></table></div>${hb ? `<p style="margin:6px 0 0"><b>Total boxes to load: ${num(r2(L.reduce((s, l) => s + (+l.box || 0), 0)))}</b></p>` : ''}` })()}
<div class="tot" style="margin-top:10px"><div>Taxable</div><div>${money(i.taxable)}</div>${i.igst ? `<div>IGST</div><div>${money(i.igst)}</div>` : `<div>CGST</div><div>${money(i.cgst)}</div><div>SGST</div><div>${money(i.sgst)}</div>`}<div>Round off</div><div>${money(i.ro)}</div></div>
<div class="grand"><span>Total</span>${money(i.total)}</div>${i.ds && i.ds !== 'pending' ? `<p style="margin:8px 0 0">${dTag(i)} ${i.dBy ? 'by ' + esc(staffName(i.dBy)) : ''}${i.dAt ? ' · ' + dmy(i.dAt.slice(0, 10)) : ''}${i.dCr ? ' · credit approved by ' + esc(i.dCr) : ''}${i.dOrig ? ' · bill was ' + money(i.dOrig) + ', items returned: ' + esc((i.dRet || []).map(l => l.n + ' ' + num(l.q) + ' ' + l.u).join(', ')) : ''}${i.dNote ? ' · ' + esc(i.dNote) : ''}</p>` : ''}${gstTable(i)}<p class="mut" style="margin:8px 0 0">Rupees ${esc(words(i.total))} only${' · ' + payTxt(i)}${i.note ? ' · ' + esc(i.note) : ''}</p>${i.by ? `<p class="mut" style="margin:4px 0 0">Billed by ${esc(staffName(i.by))}</p>` : ''}</div>`
}
function openInvoice(i) {
  curInv = i; const wa = String(i.cm || '').replace(/\D/g, '').slice(-10);
  dbox.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="margin:0">Bill ${esc(i.no)}</h2><div class="row">${!i.x && !i.pending ? '<button class="btn sm" data-act="editinv" aria-label="Edit bill">✎ Edit</button>' : ''}<button class="btn sm" data-act="close">Close</button></div></div>${invHTML(i)}${!i.x && !i.pending && i.total - (i.rcv || 0) > 0 ? `<div class="row" style="margin-top:10px"><span class="duetag">${money(i.total - (i.rcv || 0))} due on this bill</span><button class="btn sm" data-act="paybill" data-id="${i.id}">Receive payment</button></div>` : ''}
<div class="row" style="margin-top:14px">${NATIVE ? '' : '<button class="btn p" data-act="thermal">Print (thermal 80 mm)</button>'}<button class="btn ${NATIVE ? 'p' : ''}" data-act="pdf">${NATIVE ? 'Share PDF' : 'Download PDF'}</button><button class="btn" data-act="copyinv">Copy for WhatsApp</button>${wa.length === 10 ? `<a class="btn" href="https://wa.me/91${wa}?text=${encodeURIComponent(waText(i))}" target="_blank" rel="noopener">Send text on WhatsApp</a>` : ''}${i.pending ? `<button class="btn d" data-act="discard" data-ref="${esc(i.ref)}">Discard this bill</button>` : i.x ? '' : '<button class="btn d" data-act="cancelinv">Cancel bill</button>'}</div>${i.pending ? `<p class="${i.err ? 'due' : 'mut'}" style="margin:10px 0 0">${i.err ? 'Could not be saved: ' + esc(i.err) + '. Fix the item or customer, or discard this bill.' : 'Saved on this phone. It will be sent to the server automatically when you are online.'}</p>` : ''}`; dlg.hidden = false
}
function waText(i) { return `*${S.co.name}*\nBill ${i.no} · ${dmy(i.d)}\n${i.cn}\n\n` + i.lines.map(l => { const x = loadQty(l); return `${l.n}\n  ${x.box != null ? num(x.box) + ' ' + x.bxu + ' = ' : ''}${num(x.base)} ${x.bu} = ₹${num(l.amt)}` }).join('\n') + `\n\n*Total: ₹${num(i.total)}*` + (i.rcv ? `\nReceived: ₹${num(i.rcv)}` : '') }
function closeDlg() { closeDlgQuiet(); render() }
function closeDlgQuiet() { dlg.hidden = true; dbox.innerHTML = ''; curInv = null }
async function pdfInvoice(i) {
  const { jsPDF } = await import('jspdf'); await import('jspdf-autotable');
  const co = S.co, doc = new jsPDF({ unit: 'mm', format: co.paper === 'a5' ? 'a5' : 'a4' });
  const Wd = doc.internal.pageSize.getWidth(), m = 8, sm = co.paper === 'a5'; const R = x => r2(x).toFixed(2); let y = 11;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(sm ? 13 : 16); doc.text(co.name, Wd / 2, y, { align: 'center' }); y += 5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(sm ? 7.5 : 9); doc.text(co.addr || '', Wd / 2, y, { align: 'center' }); y += 4;
  doc.text(`GSTIN: ${co.gstin || ''}    Ph: ${co.mobile || ''}${co.email ? '    ' + co.email : ''}`, Wd / 2, y, { align: 'center' }); y += 5;
  doc.setLineWidth(.4); doc.line(m, y, Wd - m, y); y += 5; doc.setFont('helvetica', 'bold'); doc.setFontSize(sm ? 9 : 11); doc.text('TAX INVOICE' + (i.x ? ' (CANCELLED)' : ''), Wd / 2, y, { align: 'center' }); y += 6;
  doc.setFontSize(sm ? 7.5 : 9); doc.text('Bill to', m, y); doc.setFont('helvetica', 'normal');
  const L = [i.cn, i.ca, i.cg && ('GSTIN: ' + i.cg), i.cm && ('Ph: ' + i.cm)].filter(Boolean); L.forEach((s, k) => doc.text(doc.splitTextToSize(String(s), Wd / 2)[0], m, y + 4 + k * 4));
  const Rt = [['Invoice No', i.no], ['Date', dmy(i.d)], ['Place of supply', i.pos || co.state], i.veh && ['Vehicle', i.veh]].filter(Boolean); Rt.forEach(([a, b], k) => { doc.text(a + ':', Wd - m - 48, y + k * 4); doc.text(String(b), Wd - m, y + k * 4, { align: 'right' }) });
  y += Math.max(L.length * 4 + 4, Rt.length * 4) + 2; const inter = !!i.igst; const LQ = i.lines.map(l => ({ ...l, ...loadQty(l) })), hb = LQ.some(l => l.box != null);
  doc.autoTable({ startY: y, margin: { left: m, right: m }, theme: 'grid', styles: { fontSize: sm ? 6.5 : 8, cellPadding: 1.4, lineColor: [180, 180, 180] }, headStyles: { fillColor: [35, 70, 200], textColor: 255 },
    head: [['#', 'Item', 'HSN', ...(hb ? ['Box'] : []), 'Qty', 'Rate (incl. GST)', 'Amount']],
    body: LQ.map((l, k) => [k + 1, l.n, l.hsn || '', ...(hb ? [l.box != null ? num(l.box) + ' ' + l.bxu : ''] : []), num(l.base) + ' ' + l.bu, R(+l.base ? l.amt / l.base : l.r), R(l.amt)]),
    columnStyles: hb ? { 0: { cellWidth: 6 }, 3: { halign: 'right', fontStyle: 'bold' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' } } : { 0: { cellWidth: 6 }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } } });
  y = doc.lastAutoTable.finalY + 4;
  if (hb) { doc.setFont('helvetica', 'bold'); doc.setFontSize(sm ? 7.5 : 9); doc.text('Total boxes to load: ' + num(r2(LQ.reduce((s, l) => s + (+l.box || 0), 0))), m, y + 1); doc.setFont('helvetica', 'normal') }
  const ly = y;
  const T = [['Taxable value', R(i.taxable)], ...(inter ? [['IGST', R(i.igst)]] : [['CGST', R(i.cgst)], ['SGST', R(i.sgst)]]), ['Round off', R(i.ro)]];
  doc.setFontSize(sm ? 7.5 : 9); T.forEach(([a, b], k) => { doc.text(a, Wd / 2 + 8, y + 4 + k * 4.5); doc.text(b, Wd - m, y + 4 + k * 4.5, { align: 'right' }) });
  const ty = y + 4 + T.length * 4.5; doc.setFillColor(255, 225, 77); doc.rect(Wd / 2 + 6, ty - 1, Wd / 2 - 6 - m, 8, 'F'); doc.setFont('helvetica', 'bold'); doc.setFontSize(sm ? 9 : 11); doc.text('Grand Total', Wd / 2 + 8, ty + 4.5); doc.text('Rs. ' + R(i.total), Wd - m - 2, ty + 4.5, { align: 'right' });
  y = Math.max(ly, ty + 8) + 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(sm ? 7.5 : 9);
  doc.text(doc.splitTextToSize('Amount in words: Rupees ' + words(i.total) + ' only', Wd - 2 * m), m, y); y += 6;
  doc.text('Payment: ' + payTxt(i).replace(/₹/g, 'Rs. '), m, y); y += 3;
  { const rs = gstSplit(i); if (rs.length) { const tt = rs.reduce((a, r) => ({ tv: a.tv + r.tv, tx: a.tx + r.tx }), { tv: 0, tx: 0 });
    doc.autoTable({ startY: y, margin: { left: m, right: Wd / 2 }, theme: 'grid', styles: { fontSize: sm ? 6.5 : 8, cellPadding: 1 }, headStyles: { fillColor: [240, 240, 240], textColor: 20 },
      head: [['GST', 'Taxable', ...(inter ? ['IGST'] : ['CGST', 'SGST']), 'Total']],
      body: [...rs.map(r => [r.g + '%', R(r.tv), ...(inter ? [R(r.tx)] : [R(r.tx / 2), R(r.tx / 2)]), R(r.tv + r.tx)]), ['Total', R(tt.tv), ...(inter ? [R(tt.tx)] : [R(tt.tx / 2), R(tt.tx / 2)]), R(tt.tv + tt.tx)]],
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } } });
    y = doc.lastAutoTable.finalY + 5 } }
  if (i.note) { doc.text('Note: ' + i.note, m, y); y += 5 }
  if (i.by && staffName(i.by)) { doc.text('Billed by: ' + staffName(i.by), m, y); y += 5 }
  if (co.bank) { doc.setFont('helvetica', 'bold'); doc.text('Bank details', m, y + 2); doc.setFont('helvetica', 'normal'); doc.splitTextToSize(co.bank, Wd / 2).forEach((s, k) => doc.text(s, m, y + 6 + k * 4)) }
  if (co.terms) { doc.setFontSize(sm ? 6.5 : 8); doc.text(doc.splitTextToSize('Terms: ' + co.terms, Wd / 2), m, y + (co.bank ? 22 : 4)) }
  doc.setFontSize(sm ? 7.5 : 9); doc.text('For ' + co.name, Wd - m, y + 4, { align: 'right' }); doc.text('Authorised signatory', Wd - m, y + 20, { align: 'right' });
  return doc.output('datauristring').split(',')[1];
}
async function saveFile(name, base64, mime, title) {
  if (NATIVE) {
    const r = await Filesystem.writeFile({ path: name, data: base64, directory: Directory.Cache });
    await Share.share({ title: title || name, files: [r.uri], dialogTitle: 'Share ' + name });
  } else {
    const bin = atob(base64), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
    const url = URL.createObjectURL(new Blob([u], { type: mime })); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
async function savePdf(i) {
  try { toast('Making PDF…'); const b64 = await pdfInvoice(i); await saveFile(`Invoice-${String(i.no).replace(/[^\w-]/g, '_')}-${i.cn.replace(/[^\w ]/g, '').trim().slice(0, 30).replace(/ +/g, '_')}.pdf`, b64, 'application/pdf', 'Bill ' + i.no) }
  catch (e) { if (!/cancel/i.test(errMsg(e))) toast('PDF failed: ' + errMsg(e)) }
}
function printThermal(i) {
  try { printHTML(thermalHTML(i, S.co, { load: loadQty, by: staffName(i.by), route: S.cust[i.cid]?.r || '', words: words(i.total) })) }
  catch (e) { toast('Could not print: ' + errMsg(e)) }
}
async function cancelInv(i) {
  if (!await ask(`Cancel bill ${i.no} for ${money(i.total)}? Stock goes back and ${i.cn}'s balance drops by the bill total. Money already received stays recorded.`, 'Cancel bill')) return;
  const { error } = await sb.rpc('cancel_invoice', { p_id: i.id });
  if (error) return toast('Could not cancel: ' + errMsg(error));
  toast('Bill cancelled'); closeDlgQuiet(); S.lastMaster = 0; await refresh(['master', 'day', 'today']); render();
}
function ask(msg, yes) {
  return new Promise(ok => {
    const prev = dbox.innerHTML, wasHidden = dlg.hidden; dbox.innerHTML = `<p style="margin-top:0">${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="btn" id="askn">Back</button><button class="btn d" id="asky">${esc(yes)}</button></div>`; dlg.hidden = false;
    $('#askn').onclick = () => { if (wasHidden) dlg.hidden = true; else dbox.innerHTML = prev; ok(false) }; $('#asky').onclick = () => ok(true)
  })
}

/* ---------- bills list ---------- */
function billsShown() {
  const all = (S.dayInv || S.offline) ? [...pendingBills(S.day), ...(S.dayInv || [])] : null; if (!all) return null;
  const q = (S.q.bills || '').toLowerCase(), F = S.bf ??= { by: '', nd: false };
  return all.filter(i => (!F.by || String(i.by) === F.by) && (!F.nd || (!i.x && ['pending', 'undelivered'].includes(i.ds || 'pending') && !isCounterName(i.cn))) && (!q || (i.cn + ' ' + i.no + ' ' + staffName(i.by) + ' ' + (S.cust[i.cid]?.r || '')).toLowerCase().includes(q)));
}
function vBills() {
  const all = (S.dayInv || S.offline) ? [...pendingBills(S.day), ...(S.dayInv || [])] : null, F = S.bf ??= { by: '', nd: false };
  const inv = billsShown(), live = (inv || []).filter(i => !i.x), tot = live.reduce((s, i) => s + i.total, 0), rc = live.reduce((s, i) => s + (i.rcv || 0), 0);
  const byCnt = {}; (all || []).filter(i => !i.x).forEach(i => byCnt[i.by] = (byCnt[i.by] || 0) + 1);
  const P = live.reduce((a, i) => { const p = billPay(i); a.c += p.c; a.u += p.u; a.cr += p.cr; a.nc += p.nc; return a }, { c: 0, u: 0, cr: 0, nc: 0 });
  const tile = (lb, v, cls) => `<div class="bsum ${cls}"><span>${lb}</span><b>${rup(r2(v))}</b></div>`;
  return `<h1>Bills</h1><p class="sub">${live.length} bill${live.length === 1 ? '' : 's'}${F.by ? ' · ' + esc(staffName(F.by)) : ''}${F.nd ? ' · not delivered only' : ''}</p>
${inv ? `<div class="bsums">${tile('Total sale', tot, 'bt')}${tile('💵 Cash', P.c, 'bc')}${tile('📱 UPI', P.u, 'bu')}${tile('📒 Credit', P.cr, 'bcr')}${P.nc > 0.5 ? tile('⏳ Not collected', P.nc, 'bnc') : ''}</div>` : ''}
<div class="row" style="margin-bottom:8px"><button class="btn sm" data-act="day" data-k="-1">‹ Prev</button><input type="date" id="dayp" value="${esc(S.day)}" style="max-width:190px"><button class="btn sm" data-act="day" data-k="1">Next ›</button><input id="bq" placeholder="Filter by shop, bill no., route or staff" value="${esc(S.q.bills || '')}" data-q="bills" class="grow"></div>
<div class="row" style="margin-bottom:12px;flex-wrap:wrap;gap:8px"><select id="bfby" style="max-width:230px"><option value="">All staff</option>${Object.entries(byCnt).sort((a, b) => b[1] - a[1]).map(([id, n]) => `<option value="${esc(id)}"${F.by === id ? ' selected' : ''}>${esc(staffName(id) || 'Unknown')} · ${n} bills</option>`).join('')}</select>
<label class="row mut" style="gap:6px"><input type="checkbox" id="bfnd" ${F.nd ? 'checked' : ''} style="width:20px;min-height:20px"> Only not delivered (route)</label><span class="grow"></span>
${live.length ? `<button class="btn p" data-act="printall">🖨 Print load sheet (${live.length} bill${live.length === 1 ? '' : 's'})</button>` : ''}${(() => { const nl = live.filter(i => !i.pending && !isCounterName(i.cn) && !i.ld); return nl.length && !isDelivery() ? `<button class="btn ldall" data-act="ldall">📦 Mark ${nl.length} shown as loaded</button>` : '' })()}</div>
${inv ? (inv.length ? '<div class="tcards">' + inv.map(cardInv).join('') + '</div>' : '<p class="empty">No bills' + (F.by || F.nd ? ' for this filter' : '') + ' on ' + dmy(S.day) + '.</p>') : '<p class="empty">Loading…</p>'}`
}
function loadSheetHTML(list) {          // one page: what to load for these bills
  const it = {}; list.forEach(i => i.lines.forEach(l => { const x = loadQty(l), k = l.iid || l.item_id; const o = it[k] ??= { id: String(k), n: l.n, bu: x.bu, base: 0, pend: 0, bxu: x.bxu, f: x.box != null && x.base ? x.base / x.box : 0 }; o.base += x.base; if (i.so === false) o.pend += x.base }));
  const rows = Object.values(it).sort((a, b) => a.n.localeCompare(b.n)), F = S.bf || {};
  const boxes = rows.reduce((t, o) => t + (o.f ? o.base / o.f : 0), 0);
  return `<div class="hd"><b>LOAD SHEET</b><br>${esc(S.co.name)} · ${dmy(S.day)}<br>${F.by ? 'Billed by ' + esc(staffName(F.by)) + ' · ' : ''}${list.length} bills · ₹${num(list.reduce((t, i) => t + i.total, 0))}</div>
<table class="lt"><colgroup><col style="width:36%"><col style="width:20%"><col style="width:20%"><col style="width:24%"></colgroup><thead><tr><th style="text-align:left">Item</th><th class="n">Box</th><th class="n">Qty</th><th class="n">Godown<br>left</th></tr></thead><tbody>${rows.map(o => { const st = S.items[o.id]?.st != null ? r2(S.items[o.id].st - o.pend) : undefined, bx = o.f && st != null ? Math.floor(st / o.f) : null, rem = bx != null ? r2(st - bx * o.f) : null; return `<tr><td>${esc(o.n)}</td><td class="n b">${o.f ? String(Math.round(o.base / o.f * 100) / 100) + '<br>' + esc(o.bxu) : ''}</td><td class="n">${num(r2(o.base))}<br>${esc(o.bu)}</td><td class="n">${st == null ? '' : bx != null && bx > 0 ? `${bx} ${esc(o.bxu)}${rem ? '<br>+ ' + num(rem) + ' ' + esc(o.bu) : ''}` : num(r2(st)) + ' ' + esc(o.bu)}${st != null && st < 0 ? ' !' : ''}</td></tr>` }).join('')}</tbody></table>
<p style="font-size:10px;margin:2px 0">Godown left = stock now, after these bills.</p>
<div class="row b"><span>Total boxes</span><span>${String(Math.round(boxes * 100) / 100)}</span></div><hr>
<table class="lt"><colgroup><col style="width:52%"><col style="width:30%"><col style="width:18%"></colgroup><thead><tr><th style="text-align:left">Bill · Shop</th><th style="text-align:left">Route</th><th class="n">₹</th></tr></thead><tbody>${list.map(i => `<tr><td>${esc(i.no)} · ${esc(i.cn)}</td><td>${esc(S.cust[i.cid]?.r || '')}</td><td class="n">${num(i.total)}</td></tr>`).join('')}</tbody></table>`;
}
function printAll() {
  const list = (billsShown() || []).filter(i => !i.x).sort((a, b) => (S.cust[a.cid]?.r || '').localeCompare(S.cust[b.cid]?.r || '') || (a.seq || 0) - (b.seq || 0));
  if (!list.length) return toast('No bills to print');
  try {
    const style = (thermalHTML(list[0], S.co, { load: loadQty, by: '', route: '', words: '' }).match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bills ${dmy(S.day)}</title><style>${style}
.pg{page-break-after:always;break-after:page}.pg:last-child{page-break-after:auto}.hd{text-align:center;margin-bottom:6px}.ls td,.ls th{font-size:12px;font-weight:400;padding:2px 0;vertical-align:top}.ls td.b{font-weight:700}.ls table{width:100%;border-collapse:collapse}.ls tr{border-bottom:1px dotted #999}.ls td+td,.ls th+th{padding-left:4px}.ls .lt{table-layout:fixed}.ls .lt td,.ls .lt th{white-space:normal;word-break:break-word;font-size:11px;line-height:1.25}</style></head><body><div class="ls">${loadSheetHTML(list)}</div></body></html>`;
    printHTML(html);
  } catch (e) { toast('Could not print: ' + errMsg(e)) }
}

/* ---------- parties ---------- */
function visitedToday() {
  const t = today(), v = new Set();
  [...pendingBills(t), ...(S.todayInv || [])].forEach(i => { if (!i.x) v.add(String(i.cid)) });
  (S.pays || []).forEach(p => { if (p.date === t && p.customer_id) v.add(String(p.customer_id)) });
  getOutbox().forEach(o => { if (o.type === 'pay' && o.p.kind === 'in' && o.p.date === t) v.add(String(o.p.party_id)) });
  return v;
}
const avatar = n => `<span class="av" aria-hidden="true">${esc((String(n || '?').trim()[0] || '?').toUpperCase())}</span>`;
function vParties() {
  const k = S.ptab, src = Object.values(k === 'sup' ? S.sup : S.cust).filter(c => c.on !== 0), q = (S.q.parties || '').toLowerCase().trim();
  const vis = k === 'cust' ? visitedToday() : new Set();
  let rows = src.filter(c => (!S.route || k === 'sup' || c.r === S.route) && (!q || q.split(/\s+/).every(w => (c.n + ' ' + (c.m || '') + ' ' + (c.r || '')).toLowerCase().includes(w))));
  const nAll = rows.length, nVis = rows.filter(c => vis.has(c.id)).length;
  if (k === 'cust' && S.pf === 'visited') rows = rows.filter(c => vis.has(c.id)); else if (k === 'cust' && S.pf === 'pending') rows = rows.filter(c => !vis.has(c.id));
  rows.sort(S.sort === 'bal' ? (a, b) => (b.bal || 0) - (a.bal || 0) : (a, b) => a.n.localeCompare(b.n));
  const sum = rows.reduce((s, c) => s + (c.bal || 0), 0);
  return `<h1>Parties</h1>${S.pick === 'sale' ? '<div class="pickbar">Choose the shop for the new sale <button class="linkbtn" data-act="unpicksale">Cancel</button></div>' : ''}
<div class="tool"><input id="pq" class="grow" placeholder="Search party" value="${esc(S.q.parties || '')}" data-q="parties"><button class="ibtn" data-act="editparty" data-kind="${k}" aria-label="Add party"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M19 8v6M16 11h6"/></svg></button></div>
<div class="filt">${k === 'cust' ? [['all', 'All', nAll], ['visited', 'Visited', nVis], ['pending', 'Pending', nAll - nVis]].map(([f, l, n]) => `<button class="fbtn ${S.pf === f ? 'on' : ''}" data-act="pfilt" data-k="${f}">${l} <small>${n}</small></button>`).join('') : ''}
<span class="grow"></span><div class="seg"><button class="${k === 'cust' ? 'on' : ''}" data-act="ptab" data-k="cust">Customers</button><button class="${k === 'sup' ? 'on' : ''}" data-act="ptab" data-k="sup">Suppliers</button></div></div>
<div class="filt">${k === 'cust' ? routeSelect('proute') : ''}<select id="psort" class="rsel"><option value="name"${S.sort === 'name' ? ' selected' : ''}>Sort: name</option><option value="bal"${S.sort === 'bal' ? ' selected' : ''}>Sort: highest due</option></select><span class="mut">${rows.length} · ${k === 'sup' ? 'you owe' : 'due'} ${rup(sum)}</span></div>
<div class="plist">${rows.slice(0, 200).map(c => `<button class="prow" data-act="openparty" data-kind="${k}" data-id="${esc(c.id)}">${avatar(c.n)}<span class="t"><b>${esc(c.n)}</b>${c.m ? `<small>${esc(c.m)}</small>` : ''}${c.r ? `<span class="rtag">${esc(c.r)}</span>` : ''}${vis.has(c.id) ? '<span class="rtag ok">Visited today</span>' : ''}</span><span class="pamt ${(c.bal || 0) > 0 ? 'pos' : ''}">${money(c.bal || 0)}</span></button>`).join('') || '<p class="empty">No match.</p>'}</div>${rows.length > 200 ? `<p class="mut" style="padding:0 4px">Showing 200 of ${rows.length}. Search to narrow.</p>` : ''}`
}
async function openParty(kind, id) {
  const c = partyOf(kind, id); if (!c) return;
  dbox.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(c.n)}</h2><button class="btn sm" data-act="close">Close</button></div>
<p class="mut">${esc([c.r, c.m, c.gst && 'GSTIN ' + c.gst, c.a, c.pos].filter(Boolean).join(' · '))}</p>
<div class="stat ${kind === 'sup' ? '' : 'big'}" style="margin-bottom:12px"><b>${money(c.bal || 0)}</b><span>${kind === 'sup' ? 'You owe' : 'Balance due'}${c.sbal != null ? ' · SalesOn showed ' + rup(c.sbal) : ''}</span></div>
<div class="row" style="margin-bottom:12px">${kind === 'cust' ? `<button class="btn p" data-act="billfor" data-id="${esc(c.id)}">New bill</button><button class="btn" data-act="newpay" data-k="in" data-id="${esc(c.id)}">Receive payment</button>` : `<button class="btn p" data-act="newpay" data-k="out" data-id="${esc(c.id)}">Pay supplier</button>`}<button class="btn" data-act="editparty" data-kind="${kind}" data-id="${esc(c.id)}">Edit details</button></div>
<h2>Last 90 days</h2><div id="ledger"><p class="mut">Loading…</p></div>`; dlg.hidden = false;
  try {
    const from = addDays(today(), -90); const rows = [];
    if (kind === 'cust') {
      const { data: iv, error } = await sb.from('invoices').select('*').eq('customer_id', id).gte('date', from); if (error) throw error;
      iv.map(mInv).forEach(i => rows.push({ d: i.d, t: 'Bill ' + i.no + (i.x ? ' (cancelled)' : ''), dr: i.x ? 0 : i.total, cr: 0, ts: i.ts, inv: i }));
    } else {
      const { data: pu, error } = await sb.from('purchases').select('*').eq('supplier_id', id).gte('date', from); if (error) throw error;
      pu.forEach(b => rows.push({ d: b.date, t: 'Purchase ' + (b.bill_no || ''), dr: +b.total, cr: 0, ts: b.created_at }));
    }
    const { data: pq, error: e2 } = await sb.from('payments').select('*').eq(kind === 'cust' ? 'customer_id' : 'supplier_id', id).gte('date', from); if (e2) throw e2;
    pq.forEach(p => rows.push({ d: p.date, t: (p.kind === 'in' ? 'Received' : 'Paid') + ' · ' + p.mode + (p.ref ? ' · ' + p.ref : ''), dr: 0, cr: +p.amount, ts: p.created_at }));
    rows.sort((a, b) => b.d.localeCompare(a.d) || String(b.ts).localeCompare(String(a.ts)));
    if (c.op) rows.push({ d: c.opd || '', t: 'Opening balance', dr: c.op > 0 ? c.op : 0, cr: c.op < 0 ? -c.op : 0 });
    S._led = rows; const el = $('#ledger');
    if (el) el.innerHTML = rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Entry</th><th class="n">${kind === 'sup' ? 'Bought' : 'Billed'}</th><th class="n">${kind === 'sup' ? 'Paid' : 'Received'}</th></tr></thead><tbody>${rows.map(r => `<tr><td>${dmy(r.d)}</td><td>${r.inv ? `<a href="#" data-act="openinv" data-id="${r.inv.id}">${esc(r.t)}</a>` : esc(r.t)}</td><td class="n">${r.dr ? money(r.dr) : ''}</td><td class="n neg">${r.cr ? money(r.cr) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing in the last 90 days.</p>';
  } catch (e) { const el = $('#ledger'); if (el) el.textContent = 'Could not load: ' + errMsg(e) }
}
function editParty(kind, id) {
  const c = id ? partyOf(kind, id) : { n: '', m: '', gst: '', a: '', r: '', pos: S.co.state || 'Karnataka', bal: 0, on: 1 };
  const routes = [...new Set(Object.values(S.cust).map(c => c.r).filter(Boolean))].sort(); const fromForm = !dlg.hidden ? null : S.view;
  dbox.innerHTML = `<h2>${id ? 'Edit' : 'New'} ${kind === 'sup' ? 'supplier' : 'customer'}</h2><form id="pf" class="grid2"><label class="f">Name<input name="n" required value="${esc(c.n)}"></label><label class="f">Mobile<input name="m" inputmode="tel" value="${esc(c.m)}"></label><label class="f">GSTIN<input name="gst" value="${esc(c.gst)}" style="text-transform:uppercase"></label>${kind === 'cust' ? `<label class="f">Route<input name="r" list="rl" value="${esc(c.r)}"><datalist id="rl">${routes.map(r => `<option value="${esc(r)}">`).join('')}</datalist></label>` : ''}<label class="f">Address<input name="a" value="${esc(c.a)}"></label><label class="f">State (place of supply)<input name="pos" value="${esc(c.pos || 'Karnataka')}"></label>${isDelivery() ? '' : `<label class="f">Opening balance (₹)<input name="op" inputmode="decimal" value="${c.op ? esc(r2(c.op)) : ''}" placeholder="0"><small class="mut">${kind === 'sup' ? 'What you owed them' : 'Old due they owed you'} before using this app${id ? ` · balance now ${money(c.bal || 0)}` : ''}</small></label><label class="f">Opening as on<input type="date" name="opd" value="${esc(c.opd || S.co.reset_at?.slice(0, 10) || today())}"></label>`}${id ? `<label class="f">Status<select name="on"><option value="1"${c.on !== 0 ? ' selected' : ''}>Active</option><option value="0"${c.on === 0 ? ' selected' : ''}>Hidden</option></select></label>` : ''}
<div class="row" style="grid-column:1/-1;justify-content:flex-end">${id && isOwner() ? `<button type="button" class="btn" style="margin-right:auto;color:var(--red);border-color:var(--red)" data-act="delparty" data-kind="${kind}" data-id="${esc(id)}">🗑 Delete party</button>` : ''}<button type="button" class="btn" data-act="close">Cancel</button><button class="btn p">Save</button></div></form>`; dlg.hidden = false;
  $('#pf').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    const rec = { name: f.n.trim(), mobile: (f.m || '').trim(), gstin: (f.gst || '').trim().toUpperCase(), addr: (f.a || '').trim(), pos: (f.pos || 'Karnataka').trim(), updated_at: new Date().toISOString() };
    if (kind === 'cust') rec.route = (f.r || '').trim(); if (f.op != null) { rec.opening = r2(+f.op || 0); rec.opening_date = f.opd || null } if (f.on != null) rec.active = f.on === '1';
    const t = kind === 'sup' ? 'suppliers' : 'customers';
    const { data, error } = id ? await sb.from(t).update(rec).eq('id', id).select().single() : await sb.from(t).insert(rec).select().single();
    if (error) return toast('Not saved: ' + errMsg(error));
    const p = mParty(data); (kind === 'sup' ? S.sup : S.cust)[p.id] = p; toast('Saved');
    if (!id && fromForm === 'bill' && kind === 'cust') S.draft.cid = p.id; if (!id && fromForm === 'purchase' && kind === 'sup') S.pdraft.sid = p.id;
    closeDlg();
  }
}

/* ---------- items ---------- */
const thumb = i => i.img ? `<img class="thumb" src="${esc(i.img)}" alt="" loading="lazy">` : `<span class="thumb ph" aria-hidden="true">${esc((i.n || '?').trim()[0] || '?')}</span>`;
const stockTag = i => i.st <= 0 ? '<span class="sout">Stock out</span>' : `<span class="sin">Stock <b>${stockTxt(i)}</b></span>`;
function vItems() {
  const q = (S.q.items || '').toLowerCase().trim(), cats = catNames();
  const del = S.ishow === 'deleted';
  const rows = Object.values(S.items).filter(i => !i.mi && (del ? i.del : !i.del) && (del || S.showOff || i.on !== 0) && (!S.icat || (i.cat || '') === (S.icat === '__other' ? '' : S.icat)) && (!q || q.split(/\s+/).every(w => (i.n + ' ' + (i.cat || '') + ' ' + (i.hsn || '')).toLowerCase().includes(w)))).sort(itemCmp);
  const val = rows.reduce((s, i) => s + (i.st > 0 ? i.st * i.pp : 0), 0);
  return `<h1>Items</h1>
<div class="tool"><input id="itq" class="grow" placeholder="Search product" value="${esc(S.q.items || '')}" data-q="items"><button class="ibtn solid" data-act="edititem" aria-label="New item"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></button></div>
<div class="cchips"><button class="cchip ${!S.icat ? 'on' : ''}" data-act="icat" data-k="">All</button>${cats.map(c => `<button class="cchip ${S.icat === (c || '__other') ? 'on' : ''}" data-act="icat" data-k="${esc(c || '__other')}">${esc(catLabel(c))}</button>`).join('')}</div>
<div class="filt"><span class="mut">${rows.length} ${del ? 'deleted ' : ''}items · stock value ${rup(val)}</span><span class="grow"></span><label class="row mut" style="gap:6px"><input type="checkbox" id="ioff" ${S.showOff ? 'checked' : ''} style="width:20px;min-height:20px"> Show inactive</label>${can('item_delete') ? `<button class="btn sm" data-act="ishowdel">${del ? '← Back to items' : 'Deleted items'}</button><button class="btn sm ${S.isel ? 'p' : ''}" data-act="iselmode">${S.isel ? 'Done selecting' : 'Select'}</button>` : ''}${isOwner() ? '<button class="btn sm" data-act="arrange">Arrange order</button>' : ''}</div>
${S.isel ? bulkBar(rows, del) : ''}
<div class="ilist">${rows.slice(0, S.isel ? 1000 : 250).map(i => S.isel ? `<label class="irow sel ${S.isel[i.id] ? 'on' : ''}"><input type="checkbox" data-isel="${esc(i.id)}" ${S.isel[i.id] ? 'checked' : ''}>${thumb(i)}<span class="t"><b>${esc(i.n)}</b>${i.on === 0 && !i.del ? '<span class="tag x">Inactive</span>' : ''}${stockTag(i)}</span><span class="irate">${unitsOf(i).map(x => `${money(x.sp)}<small>${esc(x.u)}</small>`).join('')}</span></label>` : `<button class="irow" data-act="edititem" data-id="${esc(i.id)}">${thumb(i)}<span class="t"><b>${esc(i.n)}</b>${i.on === 0 ? '<span class="tag x">Inactive</span>' : ''}${stockTag(i)}</span><span class="irate">${unitsOf(i).map(x => `${money(x.sp)}<small>${esc(x.u)}</small>`).join('')}</span></button>`).join('') || '<p class="empty">No match.</p>'}</div>${!S.isel && rows.length > 250 ? `<p class="mut">Showing 250 of ${rows.length}. Search or pick a category.</p>` : ''}`
}
function bulkBar(rows, del) {
  const n = Object.values(S.isel).filter(Boolean).length, allOn = rows.length && rows.every(i => S.isel[i.id]);
  const acts = del ? [['restore', 'Restore']] : !isOwner() ? [['delete', '🗑 Delete']] : [['delete', '🗑 Delete'], ['inactive', 'Make inactive'], ['active', 'Make active'], ['category', 'Change category'], ['gst', 'Change GST %'], ['inc', 'Rate incl./excl. GST'], ['price_pct', 'Change selling price %'], ['price_add', 'Change selling price ₹']];
  return `<div class="bulkbar"><label class="row" style="gap:6px"><input type="checkbox" data-act2="iselall" id="iselall" ${allOn ? 'checked' : ''}> <b>${n} selected</b> <span class="mut">of ${rows.length}</span></label><select id="bulkact" ${n ? '' : 'disabled'}><option value="">Action for ${n} item${n === 1 ? '' : 's'}…</option>${acts.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>`;
}
async function runBulk(act) {
  const ids = Object.keys(S.isel).filter(k => S.isel[k]); if (!ids.length) return;
  const its = ids.map(id => S.items[id]).filter(Boolean), n = ids.length, cats = catNames().filter(Boolean);
  let value = '', msg = '', okLbl = 'Apply';
  if (act === 'category') { dbox.innerHTML = `<h2>Change category</h2><p class="mut">${n} items</p><label class="f">Category<input id="bkv" list="bkcl" placeholder="Type or pick"><datalist id="bkcl">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="close">Cancel</button><button class="btn p" id="bkok">Apply</button></div>`; dlg.hidden = false; $('#bkv').focus(); value = await new Promise(r => { $('#bkok').onclick = () => r($('#bkv').value.trim()); }); if (!value) return toast('Type a category') }
  else if (act === 'gst') { dbox.innerHTML = `<h2>Change GST %</h2><p class="mut">${n} items</p><div class="dst" style="grid-template-columns:repeat(4,1fr)">${[0, 5, 12, 18, 28, 40, 3].map(g => `<button data-g="${g}">${g}%</button>`).join('')}</div><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="close">Cancel</button></div>`; dlg.hidden = false; value = await new Promise(r => dbox.querySelectorAll('[data-g]').forEach(b => b.onclick = () => r(b.dataset.g))) }
  else if (act === 'inc') { dbox.innerHTML = `<h2>Selling rate is…</h2><p class="mut">${n} items</p><div class="dst" style="grid-template-columns:1fr 1fr"><button data-g="1">Including GST</button><button data-g="0">Excluding GST</button></div><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="close">Cancel</button></div>`; dlg.hidden = false; value = await new Promise(r => dbox.querySelectorAll('[data-g]').forEach(b => b.onclick = () => r(b.dataset.g))) }
  else if (act === 'price_pct' || act === 'price_add') { const pct = act === 'price_pct'; dbox.innerHTML = `<h2>Change selling price</h2><p class="mut">${n} items. Use minus to reduce, e.g. ${pct ? '-2' : '-5'}.</p><label class="f">${pct ? 'Change by %' : 'Change by ₹ per base unit'}<input id="bkv" inputmode="decimal" placeholder="${pct ? '2.5' : '5'}"></label><p class="mut" id="bkprev"></p><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="close">Cancel</button><button class="btn p" id="bkok">Apply</button></div>`; dlg.hidden = false; const inp = $('#bkv'); inp.focus(); inp.oninput = () => { const v = +inp.value || 0, i = its[0]; $('#bkprev').textContent = i ? `e.g. ${i.n}: ${money(i.sp)} → ${money(Math.max(0, pct ? r2(i.sp * (1 + v / 100)) : r2(i.sp + v)))}` : '' }; value = await new Promise(r => { $('#bkok').onclick = () => r(inp.value.trim()); }); if (!value || isNaN(+value) || +value === 0) return toast('Enter a number') }
  closeDlgQuiet();
  const withStock = its.filter(i => i.st > 0).length;
  msg = { delete: `Delete ${n} item${n === 1 ? '' : 's'}?${withStock ? ` ${withStock} still have stock.` : ''} Old bills keep them; you can restore from "Deleted items".`, restore: `Restore ${n} items?`, inactive: `Make ${n} items inactive? They stop showing in billing.`, active: `Make ${n} items active?`, category: `Move ${n} items to "${value}"?`, gst: `Set GST ${value}% on ${n} items?`, inc: `Set ${n} items to rates ${value === '1' ? 'including' : 'excluding'} GST?`, price_pct: `Change selling price of ${n} items by ${value}%?`, price_add: `Change selling price of ${n} items by ₹${value}?` }[act];
  okLbl = act === 'delete' ? 'Delete' : 'Apply';
  if (!await ask(msg, okLbl)) return; closeDlgQuiet();
  const { data, error } = await sb.rpc('bulk_items', { p: { ids: ids.map(Number), action: act, value: String(value) } });
  if (error) return toast('Not done: ' + errMsg(error));
  toast(`Done — ${data} item${data === 1 ? '' : 's'} updated`); S.isel = {}; S.lastMaster = 0; await loadMaster(true); render();
}
const altRow = x => `<div class="arow2"><select data-au="u">${UNITS.map(u => `<option${String(x.u || '').toUpperCase() === u ? ' selected' : ''}>${u}</option>`).join('')}</select><span>=</span><input data-au="f" inputmode="decimal" placeholder="24" value="${esc(x.f || '')}" aria-label="How many base units"><span class="mut">base units, rate ₹</span><input data-au="sp" inputmode="decimal" placeholder="auto" value="${esc(x.sp || '')}" aria-label="Selling rate for this unit"><button type="button" class="x" data-act="ualtdel" aria-label="Remove unit">×</button></div>`;
const UNITS = ['PCS', 'PKT', 'BOX', 'CASE', 'OUTER', 'JAR', 'BAG', 'SHEET', 'GATTU', 'KG', 'LTR', 'DOZ'];
function editItem(id) {
  const i = id ? S.items[id] : { n: '', hsn: '', g: 5, u: 'PKT', mrp: 0, pp: 0, sp: 0, inc: 1, st: 0, cat: S.icat && S.icat !== '__other' ? S.icat : '', on: 1, img: '' };
  const cats = catNames().filter(Boolean), units = [...new Set([...UNITS, ...Object.values(S.items).map(x => x.u).filter(Boolean)])];
  S._img = null; S._imgDel = false;
  dbox.innerHTML = `<div class="sheethead"><button class="tback" data-act="close" aria-label="Back"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button><span class="tt">Item</span></div>
<form id="if" class="iform">
<label class="f full">Item name *<input name="n" required value="${esc(i.n)}"></label>
<label class="f">Sell price *<input name="sp" inputmode="decimal" required value="${esc(i.sp)}"></label>
<label class="f">Units *<select name="u">${units.map(u => `<option${i.u === u ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
<label class="chk full"><input type="checkbox" name="inc" value="1" ${i.inc ? 'checked' : ''}> Price includes taxes</label>
<label class="f">HSN/SAC<input name="hsn" inputmode="numeric" value="${esc(i.hsn)}"></label>
<label class="f">Tax<select name="g">${[0, 5, 12, 18, 28, 40].map(g => `<option value="${g}"${+i.g === g ? ' selected' : ''}>GST ${g}%</option>`).join('')}</select></label>
<label class="f">MRP<input name="mrp" inputmode="decimal" placeholder="MRP" value="${i.mrp ? esc(i.mrp) : ''}"></label>
<label class="f">Stock (${esc(i.u)})<input name="st" inputmode="decimal" value="${esc(i.st)}"></label>
<label class="f">Category<input name="cat" list="cl" value="${esc(i.cat)}"><datalist id="cl">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
<label class="f">Purchase price (excl. GST)<input name="pp" inputmode="decimal" value="${esc(i.pp)}"></label>
<div class="full"><span class="flabel">Other units (sell or buy in packs)</span><div id="ualt">${(i.units || []).map(altRow).join('')}</div><button type="button" class="btn sm" data-act="ualtadd">+ Add a unit</button>${id && i.ac ? `<p class="mut" style="margin:6px 0 0">Average cost from purchases: ${money(i.ac)} per ${esc(i.u)}</p>` : ''}</div>
<div class="full"><span class="flabel">Images</span><div class="imgs" id="imgs">${i.img ? `<div class="ithumb"><img src="${esc(i.img)}" alt="Item photo"><button type="button" class="idel" data-act="imgdel" aria-label="Remove photo">×</button></div>` : ''}<label class="iadd" aria-label="Add photo"><svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg><input type="file" id="imgf" accept="image/*" hidden></label></div></div>
${id ? `<label class="f">Status<select name="on"><option value="1"${i.on !== 0 ? ' selected' : ''}>Active</option><option value="0"${i.on === 0 ? ' selected' : ''}>Inactive (hidden from billing)</option></select></label>` : ''}
${id ? `<button type="button" class="btn full" data-act="ihopen" data-id="${esc(id)}">📜 Stock history of this item</button>` : ''}<button class="btn p savebig full" id="ifsave">SAVE</button></form>`; dlg.hidden = false;
  $('#if').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const sv = $('#ifsave'); sv.disabled = true; sv.textContent = 'Saving…';
    const rec = { name: f.n.trim(), cat: (f.cat || '').trim(), unit: (f.u || 'PCS').trim().toUpperCase(), hsn: (f.hsn || '').trim(), gst: +f.g, sp: r2(+f.sp), inc: f.inc === '1', pp: r2(+f.pp), mrp: r2(+f.mrp), stock: r2(+f.st), active: f.on == null ? true : f.on === '1', updated_at: new Date().toISOString() };
    if (S._imgDel) rec.image_url = null;
    rec.units = [...document.querySelectorAll('#ualt .arow2')].map(r => ({ u: r.querySelector('[data-au=u]').value.toUpperCase(), f: r2(+r.querySelector('[data-au=f]').value), sp: r2(+r.querySelector('[data-au=sp]').value) || null })).filter(x => x.u && x.f > 0 && x.u !== rec.unit);
    try {
      let { data, error } = id ? await sb.from('items').update(rec).eq('id', id).select().single() : await sb.from('items').insert(rec).select().single();
      if (error) throw error;
      if (S._img) { const url = await uploadItemImage(S._img, data.id); const r2_ = await sb.from('items').update({ image_url: url }).eq('id', data.id).select().single(); if (r2_.error) throw r2_.error; data = r2_.data }
      const it = mItem(data); S.items[it.id] = it; saveCache(); toast('Item saved'); closeDlg();
    } catch (x) { sv.disabled = false; sv.textContent = 'SAVE'; toast('Not saved: ' + errMsg(x)) }
  };
}
async function shrinkImage(file, max = 720) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('Could not read that photo')); im.src = url });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)); const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.8));
  } finally { URL.revokeObjectURL(url) }
}
async function uploadItemImage(file, itemId) {
  if (!navigator.onLine) throw new Error('No internet connection — photos need internet');
  const blob = await shrinkImage(file); const path = `${itemId}/${Date.now()}.jpg`;
  const { error } = await sb.storage.from('item-images').upload(path, blob, { contentType: 'image/jpeg', upsert: true }); if (error) throw error;
  return sb.storage.from('item-images').getPublicUrl(path).data.publicUrl;
}

/* ---------- payments ---------- */
function vPayments() {
  const ps = [...pendingPays().filter(p => p.date.slice(0, 7) === S.payM), ...(S.pays || [])]; const tin = ps.filter(p => p.kind === 'in').reduce((s, p) => s + +p.amount, 0), tout = ps.filter(p => p.kind === 'out').reduce((s, p) => s + +p.amount, 0);
  return `<h1>Payments</h1><p class="sub">Received ${money(tin)} · paid out ${money(tout)} in this month</p>
<div class="row" style="margin-bottom:12px"><input type="month" id="paym" value="${esc(S.payM)}" style="max-width:200px"><button class="btn p" data-act="newpay" data-k="in">Receive payment</button><button class="btn" data-act="newpay" data-k="out">Pay supplier</button></div>
<div class="sheet">${S.pays || ps.length || S.offline ? (ps.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Party</th><th>Mode</th><th class="n">In</th><th class="n">Out</th></tr></thead><tbody>${ps.map(p => `<tr><td>${dmy(p.date)}</td><td>${esc(p.party_name)}${p.pending ? (p.err ? '<span class="tag x">Problem</span>' : '<span class="tag">Waiting to sync</span>') : ''}<br><small class="mut">${p.err ? '<span class="due">' + esc(p.err) + '</span> · <a href="#" data-act="discard" data-ref="' + esc(String(p.id).slice(2)) + '">Discard</a> · ' : ''}${esc(p.ref || '')}${p.created_by ? ' · by ' + esc(staffName(p.created_by)) : ''}</small></td><td>${esc(p.mode)}</td><td class="n neg">${p.kind === 'in' ? money(p.amount) : ''}</td><td class="n">${p.kind === 'out' ? money(p.amount) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No payments this month.</p>') : '<p class="empty">Loading…</p>'}</div>`
}
function newPay(k, pid, bill) {
  const kind = k === 'out' ? 'sup' : 'cust'; const p = pid ? partyOf(kind, pid) : null; S._payP = p ? p.id : ''; S._payK = k;
  const due = bill ? r2(bill.total - (bill.rcv || 0)) : 0;
  dbox.innerHTML = `<h2>${k === 'out' ? 'Pay supplier' : 'Receive payment'}${bill ? ` <small class="mut">for bill ${esc(bill.no)}</small>` : ''}</h2><form id="payf" class="grid2">
<div style="grid-column:1/-1" id="paypick">${p ? payChip(kind, p) : paySearch(kind)}</div>
<label class="f">Amount (₹)<input name="amt" id="pamt" inputmode="decimal" required value="${due > 0 ? due : ''}"></label><label class="f">Date<input type="date" name="d" value="${today()}"></label>
<label class="f">Mode<select name="mode" id="pmode">${['Cash', 'UPI', 'Cheque', 'Bank'].map(m => `<option>${m}</option>`).join('')}</select></label>${isOwner() ? `<label class="f">Account${acctSel('acc', defAcct('Cash', '', k), 'id="pacc"')}</label>` : ''}<label class="f">Reference / note<input name="ref" placeholder="UPI ref, cheque no." value="${bill ? 'Bill ' + esc(bill.no) : ''}"></label>
<div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn p" id="paysb">Save</button></div></form>`; dlg.hidden = false;
  $('#payf').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const c = partyOf(kind, S._payP);
    if (!c) return toast('Choose a party'); const amt = r2(+f.amt); if (!(amt > 0)) return toast('Enter an amount');
    $('#paysb').disabled = true;
    const p = { kind: k, party_id: +c.id, amount: amt, mode: f.mode, ref: f.ref || '', date: f.d, client_ref: uuid(), account_id: f.acc ? +f.acc : '' };
    if (bill && !bill.pending && typeof bill.id === 'number') p.invoice_id = bill.id;
    const offline = () => { setOutbox([...getOutbox(), { type: 'pay', ref: p.client_ref, p, pay: { id: 'p_' + p.client_ref, pending: true, date: f.d, kind: k, party_name: c.n, amount: amt, mode: f.mode, ref: f.ref || '', created_by: S.me.id }, at: Date.now() }]); S.offline = true; useCache(); toast(`${money(amt)} saved on this phone — it will sync when online`); closeDlg() };
    if (S.offline || !navigator.onLine) return offline();
    const { error } = await sb.rpc('record_payment', { p });
    if (error) { if (isRetryable(error)) return offline(); $('#paysb').disabled = false; return toast('Not saved: ' + errMsg(error)) }
    toast(`${money(amt)} ${k === 'out' ? 'paid to' : 'received from'} ${c.n}`); closeDlgQuiet(); S.lastMaster = 0; await refresh(['master', 'pay', 'day', 'today']); render();
  }
}
const payChip = (kind, p) => pickedChip(kind, p).replace('data-act="unpick"', 'data-act="payunpick"');
const paySearch = kind => `<label class="f">${kind === 'sup' ? 'Supplier' : 'Customer'}<div class="drop"><input id="ppq" autocomplete="off" data-search="p${kind}" placeholder="Search name or mobile"><div class="res" id="ppqr"></div></div></label>`;

/* ---------- purchases list ---------- */
function vPurchases() {
  const bs = S.purs || [], tot = bs.reduce((s, b) => s + +b.total, 0);
  return `<h1>Purchases</h1><p class="sub">${bs.length} entries · ${money(tot)} this month</p>
<div class="row" style="margin-bottom:12px"><input type="month" id="purm" value="${esc(S.purM)}" style="max-width:200px"><button class="btn p" data-go="purchase">+ Purchase entry</button></div>
<div class="sheet">${S.purs ? (bs.length ? '<div class="list">' + bs.map(b => `<button class="it" data-act="editpur" data-id="${b.id}"><span class="t"><b>${esc(b.s_name)}</b><small>${dmy(b.date)}${b.bill_no ? ' · bill ' + esc(b.bill_no) : ''} · ${(b.lines || []).length} items${b.created_by ? ' · by ' + esc(staffName(b.created_by)) : ''}${b.edited_at ? ' · edited' + (b.edited_by ? ' by ' + esc(staffName(b.edited_by)) : '') : ''}</small></span><span class="amt">${money(b.total)} <small class="mut">✎</small></span></button>`).join('') + '</div>' : '<p class="empty">No purchases this month.</p>') : '<p class="empty">Loading…</p>'}</div>`
}

/* ---------- reports ---------- */
const REPS = [['pl', 'Profit & loss'], ['profit', 'Item profit'], ['recon', 'Stock reconciliation'], ['sales', 'Sales'], ['items', 'Item-wise'], ['route', 'Route-wise'], ['dret', 'Delivery returns'], ['out', 'Outstanding'], ['stock', 'Stock'], ['gst', 'GST summary'], ['coll', 'Collections']];
function vReports() {
  const r = S.rep; const ranged = !['out', 'stock'].includes(r.t);
  return `<h1>Reports</h1><p class="sub">Pick a report and a date range.</p>
<div class="cchips reps">${REPS.map(([k, l]) => `<button class="cchip ${r.t === k ? 'on' : ''}" data-act="rept" data-k="${k}">${l}</button>`).join('')}</div>
${ranged ? `<div class="row" style="margin-bottom:12px"><label class="f">From<input type="date" id="rfrom" value="${esc(r.from)}"></label><label class="f">To<input type="date" id="rto" value="${esc(r.to)}"></label><button class="btn sm" data-act="rquick" data-k="today">Today</button><button class="btn sm" data-act="rquick" data-k="month">This month</button><button class="btn sm" data-act="rquick" data-k="last">Last month</button><button class="btn p" data-act="runrep" style="align-self:end">Show</button></div>` : ''}
<div class="sheet" id="repout">${ranged ? (S.repOut || '<p class="empty">Choose dates and press Show.</p>') : repNow()}</div>`
}
function lineCost(l) {                     // cost of a bill line: recorded at billing, else estimated from today's average cost
  if (l.c != null && l.c !== '') return { c: +l.c, est: false };
  return { c: (+l.q || 0) * (+l.f || 1) * costOf(S.items[l.iid] || S.items[String(l.item_id)]), est: true };
}
function table(head, rows, nums) { return `<div class="scroll"><table class="stack"><thead><tr>${head.map((h, k) => `<th class="${nums.includes(k) ? 'n' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, k) => `<td class="${nums.includes(k) ? 'n' : ''}"${k ? ` data-l="${esc(head[k])}"` : ' style="padding-inline-start:0;font-weight:500"'}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` }
function csvBtn(name, head, rows) { S._csv = { name, data: [head, ...rows].map(r => r.map(c => { const s = String(c ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }).join(',')).join('\n') }; return `<button class="btn sm" data-act="csv" style="margin-top:12px">${NATIVE ? 'Share CSV' : 'Download CSV'}</button>` }
const bars = (rows, mx) => `<div style="display:grid;gap:6px;margin-bottom:16px">${rows.map(([l, v, sub]) => `<div style="display:grid;grid-template-columns:minmax(90px,200px) 1fr auto;gap:10px;align-items:center"><span class="mut" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(l)}${sub ? ' <small>' + esc(sub) + '</small>' : ''}</span><div class="bar" style="width:${Math.max(0, v / mx * 100)}%"></div><b>${rup(v)}</b></div>`).join('')}</div>`;
function repNow() {
  if (S.rep.t === 'out') {
    const rows = Object.values(S.cust).filter(c => !c.del && Math.abs(c.bal || 0) >= 1).sort((a, b) => (b.bal || 0) - (a.bal || 0)); const tot = rows.reduce((s, c) => s + c.bal, 0);
    const byR = {}; rows.forEach(c => { byR[c.r || '—'] = (byR[c.r || '—'] || 0) + c.bal }); const rr = Object.entries(byR).sort((a, b) => b[1] - a[1]); const mx = Math.max(...rr.map(x => x[1]), 1);
    return `<h2>Total due ${money(tot)} from ${rows.length} customers</h2>${bars(rr.slice(0, 12), mx)}${table(['Customer', 'Route', 'Mobile', 'Due'], rows.map(c => [c.n, c.r || '', c.m || '', money(c.bal)]), [3])}${csvBtn('outstanding', ['Customer', 'Route', 'Mobile', 'Due'], rows.map(c => [c.n, c.r || '', c.m || '', r2(c.bal)]))}`
  }
  const rows = Object.values(S.items).filter(i => i.on !== 0).sort((a, b) => a.n.localeCompare(b.n)); const val = rows.reduce((s, i) => s + (i.st > 0 ? i.st * i.pp : 0), 0); const out = rows.filter(i => i.st <= 0).length;
  return `<h2>Stock value ${money(val)} · ${out} items at zero or below</h2>${table(['Item', 'Category', 'Stock', 'Purchase rate', 'Value'], rows.map(i => [i.n, i.cat || '', num(i.st) + ' ' + i.u, money(i.pp), money(i.st > 0 ? i.st * i.pp : 0)]), [2, 3, 4])}${csvBtn('stock', ['Item', 'Category', 'Stock', 'Unit', 'Purchase rate', 'Value'], rows.map(i => [i.n, i.cat || '', i.st, i.u, i.pp, r2(i.st > 0 ? i.st * i.pp : 0)]))}`
}
async function repDret(r) {             // per route: billed vs delivered vs returned items vs not delivered
  const { data, error } = await sb.from('invoices').select('id,no,date,customer_id,c_name,total,received,cash,upi,dstatus,d_by,d_at,d_orig_total,d_returned,d_note,d_credit_by,created_by').gte('date', r.from).lte('date', r.to).eq('cancelled', false).order('id');
  if (error) throw error;
  const bills = (data || []).filter(i => !isCounterName(i.c_name)), RT = {}, ITM = {};
  const routeOf = i => S.cust[String(i.customer_id)]?.r || 'No route';
  bills.forEach(i => {
    const o = RT[routeOf(i)] ??= { n: 0, billed: 0, deliv: 0, ret: 0, nd: 0, ndn: 0, pend: 0, pn: 0, part: 0, cash: 0, upi: 0, cr: 0, by: new Set(), nds: [], parts: [] };
    const orig = i.dstatus === 'partial' && i.d_orig_total != null ? +i.d_orig_total : +i.total;
    o.n++; o.billed += orig; if (i.d_by) o.by.add(staffName(i.d_by));
    if (i.dstatus === 'delivered' || i.dstatus === 'partial') {
      o.deliv += +i.total; o.cash += +i.cash || 0; o.upi += +i.upi || 0; o.cr += Math.max(0, +i.total - (+i.received || 0));
      if (i.dstatus === 'partial') { o.part++; o.ret += orig - +i.total; o.parts.push(i); (i.d_returned || []).forEach(l => { const k = l.item_id + '|' + l.u, x = ITM[k] ??= { n: l.n, u: l.u, q: 0, amt: 0 }; x.q += +l.q || 0; x.amt += +l.amt || 0 }) }
    } else if (i.dstatus === 'undelivered') { o.nd += +i.total; o.ndn++; o.nds.push(i) }
    else { o.pend += +i.total; o.pn++ }
  });
  const rows = Object.entries(RT).sort((a, b) => b[1].billed - a[1].billed), T = rows.reduce((t, [, o]) => { for (const k of ['n', 'billed', 'deliv', 'ret', 'nd', 'ndn', 'pend', 'part', 'cash', 'upi', 'cr']) t[k] = (t[k] || 0) + o[k]; return t }, {});
  if (!rows.length) return '<p class="empty">No route bills in these dates.</p>';
  const head = ['Route', 'Delivered by', 'Bills', 'Billed', 'Delivered', 'Items returned', 'Not delivered', 'Not marked yet', 'Cash', 'UPI', 'Credit'];
  const body = rows.map(([rt, o]) => [rt, [...o.by].join(', ') || '—', o.n, money(o.billed), money(o.deliv), o.ret ? money(o.ret) + ` (${o.part} bill${o.part > 1 ? 's' : ''})` : '—', o.nd ? money(o.nd) + ` (${o.ndn})` : '—', o.pend ? money(o.pend) + ` (${o.pn})` : '—', money(o.cash), money(o.upi), money(o.cr)]);
  const det = rows.filter(([, o]) => o.nds.length || o.parts.length).map(([rt, o]) => `<h3 style="margin:14px 0 4px">${esc(rt)}</h3>
${o.nds.map(i => `<div class="dbr"><span>❌ <b>${esc(i.no)}</b> ${esc(i.c_name)} — NOT delivered${i.d_by ? ' · ' + esc(staffName(i.d_by)) : ''}${i.d_note ? ' · “' + esc(i.d_note) + '”' : ''}</span><b>${money(i.total)}</b></div>`).join('')}
${o.parts.map(i => `<div class="dbr"><span>↩ <b>${esc(i.no)}</b> ${esc(i.c_name)} — part delivered${i.d_by ? ' · ' + esc(staffName(i.d_by)) : ''}${i.d_note ? ' · “' + esc(i.d_note) + '”' : ''}<br><span class="mut">Returned: ${(i.d_returned || []).map(l => esc(l.n) + ' × ' + num(l.q) + ' ' + esc(l.u)).join(', ') || '—'}</span></span><b>− ${money(+i.d_orig_total - +i.total)}</b></div>`).join('')}`).join('');
  const it = Object.values(ITM).sort((a, b) => b.amt - a.amt);
  return `<div class="stats"><div class="stat big"><b>${rup(T.billed)}</b><span>Billed on routes · ${T.n} bills</span></div><div class="stat"><b>${rup(T.deliv)}</b><span>Delivered</span></div><div class="stat"><b>${rup(T.ret)}</b><span>Items returned (${T.part} part-delivered bills)</span></div><div class="stat"><b>${rup(T.nd)}</b><span>Not delivered (${T.ndn} bills)</span></div>${T.pend ? `<div class="stat"><b>${rup(T.pend)}</b><span>Not marked yet</span></div>` : ''}</div>
${table(head, body, [2, 3, 4, 5, 6, 7, 8, 9, 10])}
${it.length ? `<h2 style="margin-top:16px">Items that came back</h2>${table(['Item', 'Qty', 'Value'], it.map(x => [x.n, num(x.q) + ' ' + x.u, money(x.amt)]), [1, 2])}` : ''}
${det ? `<h2 style="margin-top:16px">Bill details</h2>${det}` : ''}
${csvBtn('delivery-returns', head, rows.map(([rt, o]) => [rt, [...o.by].join(' '), o.n, r2(o.billed), r2(o.deliv), r2(o.ret), r2(o.nd), r2(o.pend), r2(o.cash), r2(o.upi), r2(o.cr)]))}`;
}
async function runRep() {
  const r = S.rep, el = $('#repout'); if (r.from > r.to) return toast('From date is after To date'); el.innerHTML = '<p class="empty">Loading…</p>';
  try {
    if (r.t === 'dret') { el.innerHTML = S.repOut = await repDret(r); return }
    if (r.t === 'recon') {
      const [{ data, error }, cq] = await Promise.all([sb.rpc('stock_recon', { p_from: r.from, p_to: r.to }), sb.from('stock_counts').select('date,kind,items,diff_value').order('id', { ascending: false }).limit(1)]);
      if (error) throw error;
      const rows = data.map(x => ({ ...x, it: S.items[String(x.item_id)] })).filter(x => x.it && (x.purchased || x.sold || x.adjusted || x.closing)).sort((a, b) => itemCmp(a.it, b.it));
      const neg = rows.filter(x => x.now_stock < 0).length, adj = rows.filter(x => x.adjusted).length, last = cq.data?.[0];
      const val = rows.reduce((s, x) => s + Math.max(0, x.closing) * costOf(x.it), 0);
      S.repOut = `<div class="stats"><div class="stat big"><b>${rup(val)}</b><span>Stock value at ${dmy(r.to)} (at cost)</span></div><div class="stat"><b>${neg}</b><span>Items below zero now</span></div><div class="stat"><b>${last ? dmy(last.date) : '—'}</b><span>${last ? `Last ${last.kind === 'opening' ? 'opening stock' : 'count'} · ${last.items} items · ${money(last.diff_value)} difference` : 'No stock count yet — do one under Stock count'}</span></div></div>
<p class="mut">Opening + purchased − sold ± adjustments = closing, in each item's base unit. Adjustments are stock counts, manual edits and merges (${adj} items). Stock history starts from the fresh start on 16 Dec 2026 — record Opening stock first.</p>
${table(['Item', 'Unit', 'Opening', 'Purchased', 'Sold', 'Adjusted', 'Closing', 'Now'], rows.map(x => [x.it.n, x.it.u, num(x.opening), num(x.purchased), num(x.sold), x.adjusted ? (x.adjusted > 0 ? '+' : '') + num(x.adjusted) : '', num(x.closing), num(x.now_stock)]), [2, 3, 4, 5, 6, 7])}
${csvBtn('stock-reconciliation', ['Item', 'Unit', 'Opening', 'Purchased', 'Sold', 'Adjusted', 'Closing', 'Now', 'Cost per unit'], rows.map(x => [x.it.n, x.it.u, x.opening, x.purchased, x.sold, x.adjusted, x.closing, x.now_stock, costOf(x.it)]))}`;
      el.innerHTML = S.repOut; return;
    }
    if (r.t === 'coll') {
      const ps = await fetchAll('payments', '*', q => q.eq('kind', 'in').gte('date', r.from).lte('date', r.to).order('date'));
      const bm = {}; ps.forEach(p => bm[p.mode] = (bm[p.mode] || 0) + +p.amount); const tot = ps.reduce((s, p) => s + +p.amount, 0);
      S.repOut = `<h2>Collected ${money(tot)}</h2><p class="mut">${Object.entries(bm).map(([m, v]) => esc(m) + ' ' + money(v)).join(' · ')}</p>${table(['Date', 'Customer', 'Mode', 'Ref', 'By', 'Amount'], ps.map(p => [dmy(p.date), p.party_name, p.mode, p.ref || '', staffName(p.created_by), money(p.amount)]), [5])}${csvBtn('collections', ['Date', 'Customer', 'Mode', 'Ref', 'By', 'Amount'], ps.map(p => [p.date, p.party_name, p.mode, p.ref || '', staffName(p.created_by), p.amount]))}`;
      el.innerHTML = S.repOut; return
    }
    const inv = (await fetchAll('invoices', '*', q => q.eq('cancelled', false).gte('date', r.from).lte('date', r.to).order('date').order('seq'))).map(mInv);
    const T = k => r2(inv.reduce((s, i) => s + (i[k] || 0), 0)); let h = '';
    if (r.t === 'pl') {
      const ex = await fetchAll('expenses', '*', q => q.gte('date', r.from).lte('date', r.to));
      const sales = T('taxable'); let cogs = 0, est = 0; const byU = {};
      inv.forEach(i => { let ic = 0; i.lines.forEach(l => { const x = lineCost(l); ic += x.c; if (x.est) est++ }); cogs += ic; const u = byU[staffName(i.by) || 'Not recorded'] ??= { s: 0, c: 0, n: 0 }; u.s += i.taxable; u.c += ic; u.n++ });
      const gp = sales - cogs, byC = {}; ex.forEach(e => byC[e.category] = (byC[e.category] || 0) + +e.amount);
      const exT = ex.reduce((s, e) => s + +e.amount, 0), net = gp - exT, pct = v => sales ? (100 * v / sales).toFixed(1) + '%' : '—';
      S.repOut = `<div class="stats"><div class="stat big"><b>${rup(net)}</b><span>Net profit · ${pct(net)} of sales</span></div><div class="stat"><b>${rup(gp)}</b><span>Gross profit · ${pct(gp)}</span></div><div class="stat"><b>${rup(exT)}</b><span>Expenses</span></div></div>
<div class="sheet plt"><div class="tot" style="max-width:none"><div>Sales (excl. GST) · ${inv.length} bills</div><div>${money(sales)}</div><div>Cost of goods sold</div><div>− ${money(cogs)}</div><div><b style="color:var(--ink)">Gross profit</b></div><div><b>${money(gp)}</b></div>${Object.entries(byC).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div>${esc(k)}</div><div>− ${money(v)}</div>`).join('')}<div><b style="color:var(--ink)">Net profit</b></div><div><b class="${net < 0 ? 'due' : ''}">${money(net)}</b></div></div></div>
${est ? `<p class="mut">${est} bill lines are from before costs were recorded on each bill; their cost uses today's average cost.</p>` : ''}
<h2 style="margin-top:16px">Gross profit by staff</h2>${table(['Billed by', 'Bills', 'Sales', 'Gross profit', 'Margin'], Object.entries(byU).sort((a, b) => (b[1].s - b[1].c) - (a[1].s - a[1].c)).map(([k, o]) => [k, o.n, money(o.s), money(o.s - o.c), o.s ? (100 * (o.s - o.c) / o.s).toFixed(1) + '%' : '—']), [1, 2, 3, 4])}
${csvBtn('profit-and-loss', ['Line', 'Amount'], [['Sales excl GST', r2(sales)], ['Cost of goods sold', r2(cogs)], ['Gross profit', r2(gp)], ...Object.entries(byC).map(([k, v]) => ['Expense: ' + k, r2(v)]), ['Net profit', r2(net)]])}
<p class="mut">Net profit is only as complete as the expenses entered under Expenses.</p>`;
      el.innerHTML = S.repOut; return;
    }
    if (!inv.length) { S.repOut = '<p class="empty">No bills in this range.</p>'; el.innerHTML = S.repOut; return }
    if (r.t === 'profit') {
      const bi = {}; inv.forEach(i => i.lines.forEach(l => { const id = S.items[l.iid]?.mi ? String(S.items[l.iid].mi) : l.iid; const it = S.items[id]; const o = bi[id] ??= { n: it?.n || l.n, u: it?.u || l.bu || l.u, q: 0, s: 0, c: 0, est: 0 }; const x = lineCost(l); o.q += +l.q * (+l.f || 1); o.s += +l.tv; o.c += x.c; if (x.est) o.est++ }));
      const rows = Object.values(bi).map(o => ({ ...o, p: o.s - o.c, m: o.s ? 100 * (o.s - o.c) / o.s : 0 })).sort((a, b) => b.p - a.p);
      const tp = rows.reduce((s, o) => s + o.p, 0), loss = rows.filter(o => o.p < 0);
      S.repOut = `<div class="stats"><div class="stat big"><b>${rup(tp)}</b><span>Gross profit from ${rows.length} items</span></div><div class="stat"><b class="${loss.length ? 'due' : ''}">${loss.length}</b><span>Items sold at a loss</span></div></div>
${loss.length ? `<div class="sheet" style="border-color:var(--red)"><b class="due">Sold below cost</b>${table(['Item', 'Qty', 'Sales', 'Loss'], loss.sort((a, b) => a.p - b.p).map(o => [o.n, num(o.q) + ' ' + o.u, money(o.s), money(o.p)]), [1, 2, 3])}</div>` : ''}
${table(['Item', 'Qty', 'Sales', 'Cost', 'Profit', 'Margin'], rows.map(o => [o.n, num(o.q) + ' ' + o.u, money(o.s), money(o.c), money(o.p), o.m.toFixed(1) + '%']), [1, 2, 3, 4, 5])}
${csvBtn('item-profit', ['Item', 'Qty', 'Unit', 'Sales excl GST', 'Cost', 'Profit', 'Margin %'], rows.map(o => [o.n, r2(o.q), o.u, r2(o.s), r2(o.c), r2(o.p), r2(o.m)]))}`;
      el.innerHTML = S.repOut; return;
    }
    if (r.t === 'sales') {
      const byP = {}, byU = {}; inv.forEach(i => { const o = byP[i.cid] ??= { n: i.cn, c: 0, t: 0 }; o.c++; o.t += i.total; const u = byU[staffName(i.by) || 'Not recorded'] ??= { c: 0, t: 0 }; u.c++; u.t += i.total });
      const pr = Object.values(byP).sort((a, b) => b.t - a.t), ur = Object.entries(byU).sort((a, b) => b[1].t - a[1].t);
      h = `<div class="stats"><div class="stat big"><b>${rup(T('total'))}</b><span>${inv.length} bills</span></div><div class="stat"><b>${rup(T('taxable'))}</b><span>Taxable value</span></div><div class="stat"><b>${rup(T('cgst') + T('sgst') + T('igst'))}</b><span>GST</span></div></div><h2>By staff</h2>${table(['Billed by', 'Bills', 'Amount'], ur.map(([k, o]) => [k, o.c, money(o.t)]), [1, 2])}<h2 style="margin-top:18px">By customer</h2>${table(['Customer', 'Bills', 'Amount'], pr.map(p => [p.n, p.c, money(p.t)]), [1, 2])}<h2 style="margin-top:18px">All bills</h2>${table(['Date', 'Bill', 'Customer', 'Billed by', 'Taxable', 'GST', 'Total'], inv.map(i => [dmy(i.d), i.no, i.cn, staffName(i.by), money(i.taxable), money(i.cgst + i.sgst + i.igst), money(i.total)]), [4, 5, 6])}${csvBtn('sales-register', ['Date', 'Bill', 'Customer', 'GSTIN', 'Billed by', 'Taxable', 'CGST', 'SGST', 'IGST', 'Round off', 'Total', 'Received'], inv.map(i => [i.d, i.no, i.cn, i.cg || '', staffName(i.by), i.taxable, i.cgst, i.sgst, i.igst, i.ro, i.total, i.rcv || 0]))}`
    } else if (r.t === 'items') {
      const bi = {}; inv.forEach(i => i.lines.forEach(l => { const o = bi[l.iid] ??= { n: l.n, u: l.bu || l.u, q: 0, a: 0, tv: 0, c: 0 }; o.q += +l.q * (+l.f || 1); o.a += +l.amt; o.tv += +l.tv; o.c += lineCost(l).c }));
      const rows = Object.values(bi).sort((a, b) => b.a - a.a); const mx = rows[0]?.a || 1;
      h = `<h2>${rows.length} items sold · ${money(rows.reduce((s, x) => s + x.a, 0))}</h2>${bars(rows.slice(0, 10).map(x => [x.n, x.a]), mx)}${table(['Item', 'Qty', 'Amount', 'Est. margin'], rows.map(x => [x.n, num(x.q) + ' ' + x.u, money(x.a), x.c ? (100 * (x.tv - x.c) / x.tv).toFixed(1) + '%' : '—']), [1, 2, 3])}<p class="mut">Estimated margin uses today's purchase rate on each item.</p>${csvBtn('item-sales', ['Item', 'Qty', 'Unit', 'Amount', 'Taxable', 'Est. cost'], rows.map(x => [x.n, r2(x.q), x.u, r2(x.a), r2(x.tv), r2(x.c)]))}`
    } else if (r.t === 'route') {
      const br = {}; inv.forEach(i => { const rt = S.cust[i.cid]?.r || '—'; const o = br[rt] ??= { c: 0, t: 0 }; o.c++; o.t += i.total }); const rows = Object.entries(br).sort((a, b) => b[1].t - a[1].t); const mx = rows[0]?.[1].t || 1;
      h = `<h2>Sales by route</h2>${bars(rows.map(([k, o]) => [k, o.t, o.c + ' bills']), mx)}${csvBtn('route-sales', ['Route', 'Bills', 'Amount'], rows.map(([k, o]) => [k, o.c, r2(o.t)]))}`
    } else if (r.t === 'gst') {
      const rt = {}; let b2b = 0, b2c = 0; inv.forEach(i => { i.cg ? b2b += i.taxable : b2c += i.taxable; i.lines.forEach(l => { const o = rt[l.g] ??= { tv: 0, tx: 0, inter: 0 }; o.tv += +l.tv; o.tx += +l.tx; if (i.igst) o.inter += +l.tx }) });
      const rows = Object.entries(rt).sort((a, b) => a[0] - b[0]).map(([g, o]) => [g + '%', money(o.tv), money((o.tx - o.inter) / 2), money((o.tx - o.inter) / 2), money(o.inter)]); const b2bInv = inv.filter(i => i.cg);
      h = `<div class="stats"><div class="stat"><b>${rup(b2b)}</b><span>B2B taxable (${b2bInv.length} bills with GSTIN)</span></div><div class="stat"><b>${rup(b2c)}</b><span>B2C taxable</span></div><div class="stat big"><b>${rup(T('cgst') + T('sgst') + T('igst'))}</b><span>Output GST</span></div></div><h2>Rate-wise</h2>${table(['Rate', 'Taxable', 'CGST', 'SGST', 'IGST'], rows, [1, 2, 3, 4])}<h2 style="margin-top:18px">B2B invoices</h2>${table(['Date', 'Bill', 'Customer', 'GSTIN', 'Taxable', 'Tax', 'Total'], b2bInv.map(i => [dmy(i.d), i.no, i.cn, i.cg, money(i.taxable), money(i.cgst + i.sgst + i.igst), money(i.total)]), [4, 5, 6])}${csvBtn('gst-b2b', ['Date', 'Bill', 'Customer', 'GSTIN', 'Place of supply', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'], b2bInv.map(i => [i.d, i.no, i.cn, i.cg, i.pos, i.taxable, i.cgst, i.sgst, i.igst, i.total]))}<p class="mut">Check these figures with your accountant before filing GSTR-1.</p>`
    }
    S.repOut = h; el.innerHTML = h;
  } catch (e) { el.innerHTML = '<p class="empty">Could not load: ' + esc(errMsg(e)) + '</p>' }
}

/* ---------- expenses ---------- */
const EXCATS = ['Salary', 'Salary advance', 'Rent', 'Fuel', 'Vehicle repair', 'Electricity', 'Loading / hamali', 'Tea & food', 'Phone & internet', 'Shop maintenance', 'Other'];
async function loadExp() { const { data, error } = await sb.from('expenses').select('*').gte('date', S.expM + '-01').lte('date', monthEnd(S.expM)).order('date', { ascending: false }).order('id', { ascending: false }); if (error) throw error; S.exps = data }
function vExpenses() {
  const xs = S.exps || [], tot = xs.reduce((s, e) => s + +e.amount, 0), byC = {}; xs.forEach(e => byC[e.category] = (byC[e.category] || 0) + +e.amount);
  const mx = Math.max(1, ...Object.values(byC));
  return `<h1>Expenses</h1><p class="sub">${money(tot)} spent this month</p>
<div class="row" style="margin-bottom:12px"><input type="month" id="expm" value="${esc(S.expM)}" style="max-width:200px"><button class="btn p" data-act="newexp">+ Add expense</button></div>
${(() => { const A = {}; xs.filter(e => e.staff_id).forEach(e => { const o = A[e.staff_id] ??= { adv: 0, sal: 0 }; /advance/i.test(e.category) ? o.adv += +e.amount : o.sal += +e.amount }); const k = Object.keys(A); return k.length ? `<div class="sheet"><h2 style="margin-top:0">Staff salary &amp; advances this month</h2>${table(['Staff', 'Advance', 'Salary paid', 'Total'], k.map(id => [staffName(id), money(A[id].adv), money(A[id].sal), money(A[id].adv + A[id].sal)]), [1, 2, 3])}</div>` : '' })()}
${Object.keys(byC).length ? `<div class="sheet">${bars(Object.entries(byC).sort((a, b) => b[1] - a[1]), mx)}</div>` : ''}
<div class="sheet">${S.exps ? (xs.length ? `<div class="plist">${xs.map(e => `<div class="prow" style="cursor:default"><span class="t"><b>${esc(e.category)}${e.staff_id ? ' → ' + esc(staffName(e.staff_id)) : ''}${e.note ? ' · <span style="font-weight:400">' + esc(e.note) + '</span>' : ''}</b><small>${dmy(e.date)} · ${esc(e.mode)}${e.created_by ? ' · ' + esc(staffName(e.created_by)) : ''}</small></span><b>${money(e.amount)}</b>${isOwner() ? `<button class="x" data-act="expdel" data-id="${e.id}" aria-label="Delete expense">×</button>` : ''}</div>`).join('')}</div>` : '<p class="empty">No expenses this month.</p>') : '<p class="empty">Loading…</p>'}</div>`;
}
function newExpense() {
  dbox.innerHTML = `<h2>Add expense</h2><form id="expf" class="grid2"><label class="f">Date<input type="date" name="date" value="${today()}"></label><label class="f">Category<input name="category" list="excl" required placeholder="Salary, rent, fuel…"><datalist id="excl">${EXCATS.map(c => `<option value="${c}">`).join('')}</datalist></label>
<label class="f">Amount (₹)<input name="amount" inputmode="decimal" required></label><label class="f">Paid from${acctSel('acc', acctBy('cash')?.id)}</label>
<label class="f">Staff (for salary / advance)<select name="staff"><option value="">— not for a staff —</option>${Object.values(S.staff || {}).filter(x => x.active).sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>
<label class="f">Note<input name="note" placeholder="e.g. diesel KA-29"></label>
<div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn p" id="expsb">Save</button></div></form>`; dlg.hidden = false;
  $('#expf').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const amt = r2(+f.amount); if (!(amt > 0)) return toast('Enter an amount');
    if (/salary/i.test(f.category) && !f.staff) return toast('Pick the staff for ' + f.category);
    $('#expsb').disabled = true;
    const ac = (S.accts || []).find(a => a.id === +f.acc); const { error } = await sb.from('expenses').insert({ date: f.date, category: f.category.trim(), amount: amt, mode: ac ? (ac.kind === 'cash' ? 'Cash' : 'Bank') : 'Cash', account_id: ac?.id ?? null, staff_id: f.staff || null, note: f.note || '', client_ref: uuid() });
    if (error) { $('#expsb').disabled = false; return toast('Not saved: ' + errMsg(error)) }
    toast(`${money(amt)} ${f.category} saved`); closeDlgQuiet(); S.expM = f.date.slice(0, 7); await refresh(['exp']); render();
  };
}

/* ---------- stock count / opening stock ---------- */
async function loadCounts() { const { data } = await sb.from('stock_counts').select('id,date,kind,items,diff_value,note,created_by').order('id', { ascending: false }).limit(10); S.counts = data || [] }
function vStockCount() {
  const C = S.cnt, q = (S.q.cnt || '').toLowerCase().trim(), cats = catNames(), cc = S.ccat ?? '';
  const rows = Object.values(S.items).filter(i => i.on !== 0 && (!cc || (i.cat || '') === (cc === '__other' ? '' : cc)) && (!q || q.split(/\s+/).every(w => (i.n + ' ' + (i.cat || '')).toLowerCase().includes(w)))).sort(itemCmp);
  const ent = Object.entries(C.vals).filter(([, v]) => v !== '' && v != null && S.items[_id(v)] !== null);
  let dv = 0; ent.forEach(([id, v]) => { const it = S.items[id]; if (it) dv += (+v - it.st) * costOf(it) });
  return `<h1>Stock count</h1><p class="sub">Count what is on the shelf and type it in. Saving sets the app's stock to your count and records the difference.</p>
<div class="row" style="margin-bottom:10px"><div class="seg"><button class="${C.kind === 'count' ? 'on' : ''}" data-act="cntkind" data-k="count">Physical count</button>${isOwner() ? `<button class="${C.kind === 'opening' ? 'on' : ''}" data-act="cntkind" data-k="opening">Opening stock</button>` : ''}</div><input id="cntnote" class="grow" placeholder="Note, e.g. Godown count Dec" value="${esc(C.note || '')}"></div>
${C.kind === 'opening' ? '<p class="mut">Opening stock is the starting point for stock reconciliation. Do it once, when you begin using the app fully.</p>' : ''}
<div class="tool"><input id="cntq" class="grow" placeholder="Search item" value="${esc(S.q.cnt || '')}" data-q="cnt"></div>
<div class="cchips"><button class="cchip ${!cc ? 'on' : ''}" data-act="ccat" data-k="">All</button>${cats.map(x => `<button class="cchip ${cc === (x || '__other') ? 'on' : ''}" data-act="ccat" data-k="${esc(x || '__other')}">${esc(catLabel(x))}</button>`).join('')}</div>
<div class="ilist">${rows.slice(0, 250).map(i => { const v = C.vals[i.id]; const d = v !== undefined && v !== '' ? r2(+v - i.st) : null; return `<div class="srow ${v !== undefined && v !== '' ? 'has' : ''}">${thumb(i)}<div class="t"><b>${esc(i.n)}</b><span class="mut">In app: ${num(i.st)} ${esc(i.u)}</span><span id="cd_${esc(i.id)}" class="${d ? (d < 0 ? 'due' : 'neg') : 'mut'}">${d === null ? '' : d === 0 ? 'Matches' : (d > 0 ? '+' : '') + num(d) + ' ' + esc(i.u)}</span></div><div class="sq"><input data-cntid="${esc(i.id)}" id="cnt_${esc(i.id)}" value="${esc(v ?? '')}" inputmode="decimal" placeholder="Count" aria-label="Counted quantity of ${esc(i.n)}"><small>${esc(i.u)}</small></div></div>` }).join('') || '<p class="empty">No match.</p>'}</div>
<div class="cartbar"><div class="cbsum"><b>${ent.length} counted</b><span class="${dv < 0 ? 'due' : ''}">${dv ? (dv > 0 ? '+' : '') + money(dv) : ''}</span></div>${ent.length ? '<button class="btn" data-act="cntclear">Clear</button>' : ''}<button class="btn p" id="cntsave" data-act="cntsave">Save ${C.kind === 'opening' ? 'opening stock' : 'count'}</button></div>
${(S.counts || []).length ? `<div class="sheet" style="margin-top:14px"><h2>Earlier counts</h2>${table(['Date', 'Type', 'Items', 'Difference'], S.counts.map(c => [dmy(c.date), c.kind === 'opening' ? 'Opening stock' : 'Count', c.items, money(c.diff_value)]), [2, 3])}</div>` : ''}`;
}
const _id = v => v;
async function saveCount() {
  const C = S.cnt, lines = Object.entries(C.vals).filter(([, v]) => v !== '' && v != null && !isNaN(+v)).map(([id, v]) => ({ item_id: +id, counted: +v }));
  if (!lines.length) return toast('Type a counted quantity first');
  if (!navigator.onLine) return toast('Saving a stock count needs internet');
  if (!await ask(`Set stock for ${lines.length} item${lines.length === 1 ? '' : 's'} to what you counted? The differences are recorded.`, C.kind === 'opening' ? 'Save opening stock' : 'Save count')) return;
  closeDlgQuiet(); $('#cntsave').disabled = true;
  const { data, error } = await sb.rpc('save_stock_count', { p: { kind: C.kind, note: C.note || '', lines } });
  if (error) { $('#cntsave').disabled = false; return toast('Not saved: ' + errMsg(error)) }
  S.cnt = { kind: 'count', vals: {}, note: '' }; lsSet('cnt', S.cnt); toast(`Saved — ${data.items} items, difference ${money(data.diff_value)}`); S.lastMaster = 0; await loadMaster(true); await loadCounts(); render();
}

/* ---------- staff tracking (owner) ---------- */
const IST = d => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const ago = d => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min ago' : Math.floor(m / 1440) + ' days ago' };
function dayRange(d) { return [new Date(d + 'T00:00:00+05:30').toISOString(), new Date(d + 'T23:59:59.999+05:30').toISOString()] }
async function loadTrack() {
  const T = S.trk ??= { d: today(), sid: '' }; const [a, b] = dayRange(T.d);
  const [sum, live, inv] = await Promise.all([
    sb.rpc('staff_day', { p_date: T.d }),
    T.d === today() ? sb.from('staff_locations').select('staff_id,at,lat,lng,acc').gte('at', new Date(Date.now() - 86400000).toISOString()).order('at', { ascending: false }).limit(1000) : Promise.resolve({ data: [] }),
    sb.from('invoices').select('id,no,c_name,total,created_by,created_at,lat,lng,cancelled').eq('date', T.d)]);
  if (sum.error) throw sum.error;
  T.sum = sum.data || []; T.inv = (inv.data || []).filter(i => !i.cancelled);
  const seen = {}; T.live = (live.data || []).filter(x => !seen[x.staff_id] && (seen[x.staff_id] = 1));
  T.pts = T.sid ? await fetchAll('staff_locations', 'at,lat,lng,acc,speed', q => q.eq('staff_id', T.sid).gte('at', a).lte('at', b).order('at')) : [];
}
function vTrack() {
  if (!isOwner()) return '<h1>Staff tracking</h1><p class="sub">Only the owner can see this.</p>';
  const T = S.trk ??= { d: today(), sid: '' };
  if (!T.sum) { loadTrack().then(() => S.view === 'track' && render(), e => toast('Could not load: ' + errMsg(e))); return '<h1>Staff tracking</h1><p class="empty">Loading…</p>' }
  const nm = id => staffName(id) || 'Unknown';
  const bills = id => T.inv.filter(i => i.created_by === id);
  const rows = T.sum.map(x => ({ ...x, n: nm(x.staff_id), b: bills(x.staff_id) }));
  const noData = Object.values(S.staff || {}).filter(st => st.active && !rows.some(r => r.staff_id === st.id));
  return `<h1>Staff tracking</h1><p class="sub">Location is recorded while staff are logged in to the phone app.</p>
<div class="row" style="margin-bottom:12px;flex-wrap:wrap"><input type="date" id="trkd" value="${esc(T.d)}" max="${today()}" style="max-width:190px"><select id="trks" style="max-width:260px"><option value="">${T.d === today() ? 'Everyone — live now' : 'Everyone'}</option>${Object.values(S.staff || {}).map(st => `<option value="${esc(st.id)}"${T.sid === st.id ? ' selected' : ''}>${esc(st.name)}</option>`).join('')}</select><button class="btn sm" data-act="trkload">Refresh</button></div>
<div class="sheet"><h2>Attendance · ${dmy(T.d)}</h2>${rows.length ? table(['Staff', 'Start', 'End', 'Hours', 'Km', 'Bills', 'On map'], rows.map(r => [r.n, IST(r.first_at), IST(r.last_at), ((new Date(r.last_at) - new Date(r.first_at)) / 3600000).toFixed(1), num(r.km), r.b.length, r.b.filter(i => i.lat != null).length]), [3, 4, 5, 6]) : '<p class="empty">No location recorded on this day.</p>'}${noData.length ? `<p class="mut">No location: ${noData.map(st => esc(st.name)).join(', ')}</p>` : ''}</div>
${!T.sid && T.d === today() ? `<div class="sheet"><h2>Live now</h2>${T.live.length ? `<div class="plist">${T.live.map(x => `<button class="prow" data-act="trksel" data-id="${esc(x.staff_id)}"><span class="t"><b>${esc(nm(x.staff_id))}</b><small>Last seen ${ago(x.at)} · ${IST(x.at)}</small></span><span class="mut">Route ›</span></button>`).join('')}</div>` : '<p class="empty">No one has shared location today.</p>'}</div>` : ''}
<div class="sheet"><h2>${T.sid ? esc(nm(T.sid)) + ' · route' : 'Map'}</h2><div id="tmap" class="tmap"></div><p class="mut" style="margin:6px 0 0">${T.sid ? `${T.pts.length} points · <span style="color:#2346c8">━</span> route · <span style="color:#17773a">●</span> start · <span style="color:#c62828">●</span> end · <span style="color:#d97706">●</span> bills` : 'Blue dots: last known position. Orange: bills made today. Pick a staff to see the route.'}</p></div>`;
}
let LMap = null;
async function drawTrackMap() {
  const el = document.getElementById('tmap'); if (!el || !S.trk?.sum) return;
  const [{ default: L }] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
  if (LMap) { LMap.remove(); LMap = null }
  const T = S.trk, map = LMap = L.map(el, { zoomControl: true }); const pts = [];
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  const nm = id => staffName(id) || 'Unknown';
  if (T.sid) {
    const ll = T.pts.map(p => [p.lat, p.lng]); if (ll.length) { L.polyline(ll, { color: '#2346c8', weight: 4, opacity: .8 }).addTo(map); pts.push(...ll);
      L.circleMarker(ll[0], { radius: 8, color: '#17773a', fillOpacity: 1 }).bindPopup('Start ' + IST(T.pts[0].at)).addTo(map);
      L.circleMarker(ll[ll.length - 1], { radius: 8, color: '#c62828', fillOpacity: 1 }).bindPopup('Last ' + IST(T.pts[T.pts.length - 1].at)).addTo(map) }
  } else T.live.forEach(x => { L.circleMarker([x.lat, x.lng], { radius: 9, color: '#2346c8', fillOpacity: .9 }).bindTooltip(esc(nm(x.staff_id)) + ' · ' + ago(x.at), { permanent: true, direction: 'top' }).addTo(map); pts.push([x.lat, x.lng]) });
  T.inv.filter(i => i.lat != null && (!T.sid || i.created_by === T.sid)).forEach(i => { L.circleMarker([i.lat, i.lng], { radius: 7, color: '#d97706', fillOpacity: .95 }).bindPopup(`<b>${esc(i.no)}</b> ${esc(i.c_name)}<br>${money(i.total)} · ${IST(i.created_at)} · ${esc(nm(i.created_by))}`).addTo(map); pts.push([i.lat, i.lng]) });
  if (pts.length) map.fitBounds(pts, { padding: [24, 24], maxZoom: 16 }); else map.setView([16.18, 75.7], 12);
}

/* ---------- merge duplicates (owner) ---------- */
function vMerge() {
  if (!isOwner()) return '<h1>Merge duplicates</h1><p class="sub">Only the owner can merge.</p>';
  const M = S.mg, k = M.kind, q = (M.q || '').toLowerCase().trim();
  const src = k === 'items' ? Object.values(S.items) : Object.values(k === 'sup' ? S.sup : S.cust);
  const rows = src.filter(x => x.on !== 0 && (!q || q.split(/\s+/).every(w => (x.n + ' ' + (x.m || '') + ' ' + (x.cat || x.r || '')).toLowerCase().includes(w)))).sort((a, b) => a.n.localeCompare(b.n)).slice(0, 80);
  const keep = M.keep && (k === 'items' ? S.items : k === 'sup' ? S.sup : S.cust)[M.keep]; const rem = Object.keys(M.rem).filter(id => M.rem[id] && id !== M.keep);
  return `<h1>Merge duplicates</h1><p class="sub">Search the repeated name, tap <b>Keep</b> on the one to keep, tick the copies, then Merge. Old bills stay; stock, balances and history move to the kept one.</p>
<div class="row" style="margin-bottom:10px"><div class="seg">${[['items', 'Items'], ['cust', 'Customers'], ['sup', 'Suppliers']].map(([v, l]) => `<button class="${k === v ? 'on' : ''}" data-act="mgkind" data-k="${v}">${l}</button>`).join('')}</div></div>
<div class="tool"><input id="mgq" class="grow" placeholder="Search, e.g. clap hand" value="${esc(M.q || '')}"></div>
<div class="plist">${rows.map(x => `<div class="prow" style="cursor:default"><span class="t"><b>${esc(x.n)}</b><small>${k === 'items' ? `Stock ${num(x.st)} ${esc(x.u)} · ${esc(x.cat || '')}` : `${esc(x.m || '')} ${esc(x.r || '')} · balance ${money(x.bal || 0)}`}</small></span><button class="btn sm ${M.keep === x.id ? 'p' : ''}" data-act="mgkeep" data-id="${esc(x.id)}">Keep</button>${M.keep && M.keep !== x.id ? `<label class="chk" style="font-size:14px"><input type="checkbox" data-mgrem="${esc(x.id)}" ${M.rem[x.id] ? 'checked' : ''}> Merge</label>` : ''}</div>`).join('') || '<p class="empty">No match.</p>'}</div>
<div class="cartbar"><div class="cbsum"><span>${keep ? `Keep <b>${esc(keep.n)}</b> · merge ${rem.length}` : 'Choose the one to keep'}</span></div><button class="btn p" data-act="mgdo" ${keep && rem.length ? '' : 'disabled'}>Merge</button></div>`;
}
async function doMerge() {
  const M = S.mg, k = M.kind, src = k === 'items' ? S.items : k === 'sup' ? S.sup : S.cust, keep = src[M.keep];
  const rem = Object.keys(M.rem).filter(id => M.rem[id] && id !== M.keep).map(id => src[id]).filter(Boolean);
  if (!keep || !rem.length) return;
  if (k === 'items') { const bad = rem.filter(x => x.u !== keep.u); if (bad.length) return toast(`${bad[0].n} is counted in ${bad[0].u}, ${keep.n} in ${keep.u}. Set the same base unit first.`) }
  if (!await ask(`Merge ${rem.map(x => x.n).join(', ')} into ${keep.n}? This can't be undone.`, 'Merge')) return;
  closeDlgQuiet();
  const { error } = k === 'items' ? await sb.rpc('merge_items', { p: { keep: +keep.id, remove: rem.map(x => ({ id: +x.id })) } }) : await sb.rpc('merge_parties', { p: { kind: k, keep: +keep.id, remove: rem.map(x => +x.id) } });
  if (error) return toast('Not merged: ' + errMsg(error));
  S.mg = { kind: k, keep: '', rem: {}, q: M.q }; toast(`Merged into ${keep.n}`); S.lastMaster = 0; await loadMaster(true); render();
}

/* ---------- more, company, staff ---------- */
/* ---------- item stock history ---------- */
const IHR = { adjust: '⚖ Adjusted', sale: '🧾 Sale', loaded: '📦 Loaded on vehicle', unloaded: '↩ Unloaded', purchase: '🛒 Purchase', 'purchase edit': '✎ Purchase edited', 'bill edit': '✎ Bill edited', 'delivery return': '↩ Returned on delivery', 'bill cancelled': '✖ Bill cancelled', 'manual edit': '✎ Stock edited by hand', opening: 'Opening stock', 'stock count': '🔢 Stock count', merge: '⇄ Merged items' };
async function loadItemHist() {
  const H = S.ih;
  const [h, it] = await Promise.all([sb.rpc('item_history', { p_item: +H.id, p_from: H.from || null }), sb.from('items').select('stock').eq('id', +H.id).single()]);
  if (h.error) throw h.error; if (it.error) throw it.error;
  H.rows = h.data || []; H.stock = +it.data.stock || 0; if (S.items[H.id]) S.items[H.id].st = H.stock;
}
function vItemHist() {
  const H = S.ih ??= { id: '', q: '', from: addDays(today(), -30) };
  const it = H.id ? S.items[H.id] : null;
  const pick = `<div style="position:relative;margin-bottom:10px"><label class="f">Item<input id="ihq" value="${esc(it ? it.n : H.q)}" placeholder="Type item name…" autocomplete="off" autofocus></label><div id="ihr" class="res">${!it && H.q ? ihList(H.q) : ''}</div></div>`;
  if (!it) return `<h1>Item stock history</h1><p class="sub">Pick an item to see every change in its stock.</p>${pick}`;
  if (!H.rows) { loadItemHist().then(() => S.view === 'itemhist' && render(), e => toast('Could not load: ' + errMsg(e))); return `<h1>Item stock history</h1>${pick}<p class="empty">Loading…</p>` }
  const bx = (it.units || []).find(u => /^box$/i.test(u.u) && +u.f > 1), f = bx ? +bx.f : 0;
  const q = v => `${num(r2(v))} ${esc(it.u)}${f ? ` <small class="mut">(${num(r2(v / f))} box)</small>` : ''}`;
  let bal = H.stock; const rows = H.rows.map(r => { const after = bal; bal = r2(bal - +r.qty); return { ...r, after } });
  const tin = H.rows.filter(r => +r.qty > 0).reduce((t, r) => t + +r.qty, 0), tout = -H.rows.filter(r => +r.qty < 0).reduce((t, r) => t + +r.qty, 0);
  return `<h1>Item stock history</h1>${pick}
<div class="bsums"><div class="bsum bt"><span>Stock now</span><b>${q(H.stock)}</b></div><div class="bsum bc"><span>In</span><b>${q(tin)}</b></div><div class="bsum bcr"><span>Out</span><b>${q(tout)}</b></div><div class="bsum"><span>Stock at start</span><b>${q(bal)}</b></div></div>
${isDelivery() ? '' : (() => { const A = H.adj ??= { m: 'add', q: '', u: it.u, why: '' }; const units = [it.u, ...(it.units || []).map(u => u.u).filter(u => !/^pcs$/i.test(u) || /^pcs$/i.test(it.u))];
  const fu = A.u === it.u ? 1 : +((it.units || []).find(u => u.u === A.u)?.f || 1), qb = (+A.q || 0) * fu, nw = A.m === 'add' ? H.stock + qb : A.m === 'remove' ? H.stock - qb : qb;
  return `<details class="sheet" ${H.adjOpen ? 'open' : ''} id="ihadj" style="margin:6px 0 12px"><summary style="cursor:pointer;font-weight:700">⚖ Adjust stock</summary>
<div class="useg" style="margin:10px 0">${[['add', '+ Add'], ['remove', '− Remove'], ['set', '= Set stock to']].map(([k, l]) => `<button class="${A.m === k ? 'on' : ''}" data-act="ihm" data-k="${k}">${l}</button>`).join('')}</div>
<div class="grid2"><label class="f">Quantity<input id="ihaq" inputmode="decimal" value="${esc(A.q)}" placeholder="0"></label><label class="f">Unit<select id="ihau">${units.map(u => `<option ${u === A.u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
<label class="f" style="grid-column:1/-1">Reason (shows in history)<input id="ihaw" value="${esc(A.why)}" placeholder="e.g. damaged / expired, counted in godown, free sample"></label></div>
<p class="mut" id="ihap" style="margin:8px 0">${A.q !== '' ? `Stock ${num(r2(H.stock))} → <b>${num(r2(nw))} ${esc(it.u)}</b>` : `Stock now ${num(r2(H.stock))} ${esc(it.u)}`}</p>
<button class="btn p" data-act="ihsave">Save adjustment</button></details>` })()}
<div class="row" style="margin:6px 0 10px;flex-wrap:wrap"><span class="mut">From</span><input type="date" id="ihfrom" value="${esc(H.from || '')}"><button class="btn sm" data-act="ihall">All time</button><button class="btn sm" data-act="ihre">↻ Refresh</button></div>
${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Date &amp; time</th><th>What</th><th class="n">In</th><th class="n">Out</th><th class="n">Stock after</th><th>By</th></tr></thead><tbody>${rows.map(r => `<tr><td data-l="When">${dmy(new Date(r.at).toLocaleDateString('en-CA'))} ${new Date(r.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</td><td data-l="What">${esc(IHR[r.reason] || r.reason)}${r.ref ? ` · <b>${esc(r.ref)}</b>` : ''}</td><td class="n" data-l="In">${+r.qty > 0 ? `<b style="color:var(--grn)">+${q(+r.qty)}</b>` : ''}</td><td class="n" data-l="Out">${+r.qty < 0 ? `<b style="color:var(--red)">−${q(-r.qty)}</b>` : ''}</td><td class="n" data-l="Stock after"><b>${q(r.after)}</b></td><td data-l="By">${r.by_staff ? esc(staffName(r.by_staff)) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No stock changes in these dates.</p>'}`;
}
function ihList(q) {
  const w = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean); if (!w.length) return '';
  const L = Object.values(S.items).filter(x => x.on !== 0 && w.every(k => x.n.toLowerCase().includes(k))).slice(0, 15);
  return L.map(x => `<button class="it" data-act="ihpick" data-id="${esc(x.id)}"><span class="t"><b>${esc(x.n)}</b><small>Stock ${num(x.st)} ${esc(x.u)}</small></span></button>`).join('') || '<p class="mut">No item found</p>';
}
function ihPrev() {
  const H = S.ih, A = H.adj, it = S.items[H.id], el = $('#ihap'); if (!el || !it) return;
  const fu = A.u === it.u ? 1 : +((it.units || []).find(u => u.u === A.u)?.f || 1), qb = (+A.q || 0) * fu, nw = A.m === 'add' ? H.stock + qb : A.m === 'remove' ? H.stock - qb : qb;
  el.innerHTML = A.q !== '' ? `Stock ${num(r2(H.stock))} → <b>${num(r2(nw))} ${esc(it.u)}</b>` : `Stock now ${num(r2(H.stock))} ${esc(it.u)}`;
}
function ihSearch() { const box = $('#ihr'); if (box) box.innerHTML = ihList($('#ihq')?.value || '') }
function vMore() {
  if (isDelivery()) return `<h1>More</h1><p class="sub">Signed in as ${esc(S.me.name)} (delivery).</p><div class="cards"><button class="card" data-go="deliv"><b>Deliveries</b><span>Bills to deliver and collect</span></button><button class="card" data-go="daybook"><b>Day book</b><span>End-of-day cash sheet</span></button><button class="card" data-go="dbhist"><b>Day book history</b><span>Your past day books</span></button></div><p style="margin-top:18px"><button class="btn" data-act="logout">Log out</button> ${NATIVE ? `<button class="btn" data-act="otacheck">Check for updates (1.${appBuild || '?'})</button>` : ''}</p>`;
  return `<h1>More</h1><p class="sub">Signed in as ${esc(S.me.name)} (${S.me.role === 'owner' ? 'owner' : 'staff'}).</p><div class="cards">
<button class="card" data-go="audit"><b>Stock audit</b><span>Daily category count, Mon–Sat. Records boxes and packets — does not change stock</span></button>
<button class="card" data-go="daybook"><b>Day book</b><span>End-of-day sheet per delivery person: sale, credit, UPI, expenses, cash count</span></button>
<button class="card" data-go="dbhist"><b>Day book history</b><span>All past day books by month and driver — view, verify, share as image</span></button>
<button class="card" data-go="deliv"><b>Deliveries</b><span>Delivered, part delivered, came back; cash/UPI/credit collected</span></button>
<button class="card" data-go="payments"><b>Payments</b><span>Money received from shops and paid to suppliers</span></button>
<button class="card" data-go="purchases"><b>Purchases</b><span>Supplier bills — adds stock</span></button>
<button class="card" data-go="reports"><b>Reports</b><span>Profit & loss, item profit, stock reconciliation, sales, GST, outstanding</span></button>
<button class="card" data-go="expenses"><b>Expenses</b><span>Salary, rent, fuel, vehicle and other costs</span></button>
<button class="card" data-go="itemhist"><b>Item stock history</b><span>Pick an item — every sale, loading, purchase, return and stock change with stock after each</span></button>
<button class="card" data-go="stockcount"><b>Stock count</b><span>Count shelves, fix stock, record opening stock</span></button>
<button class="card" data-go="bank"><b>Banking</b><span>Cash in hand, Kotak, PNB 224, PNB 133 — balances, deposits, transfers, statements</span></button>
${isOwner() ? '<button class="card" data-go="track"><b>Staff tracking</b><span>Attendance, live location, route map and where bills were made</span></button>' : ''}
${isOwner() ? '<button class="card" data-go="merge"><b>Merge duplicates</b><span>Join repeated items, shops or suppliers into one</span></button>' : ''}
${isOwner() ? `<button class="card" data-go="company"><b>Business details</b><span>Name, GSTIN, bill numbering, bank, paper size</span></button><button class="card" data-go="staff"><b>Staff logins</b><span>Add counter staff and salesmen, reset passwords</span></button>` : ''}
<button class="card" data-act="logout"><b>Log out</b><span>Sign out of this phone</span></button>${NATIVE ? `<button class="card" data-act="otacheck"><b>Check for updates</b><span>App version 1.${appBuild || '?'}</span></button>` : ''}</div>`
}
function vCompany() {
  if (!isOwner()) return '<h1>Business details</h1><p class="sub">Only the owner can change these.</p>';
  const c = S.co; return `<h1>Business details</h1><p class="sub">These print on every bill.</p><form id="cof" class="sheet grid2">
<label class="f">Business name<input name="name" value="${esc(c.name)}"></label><label class="f">GSTIN<input name="gstin" value="${esc(c.gstin)}"></label>
<label class="f" style="grid-column:1/-1">Address<input name="addr" value="${esc(c.addr)}"></label>
<label class="f">Mobile<input name="mobile" value="${esc(c.mobile)}"></label><label class="f">Email<input name="email" value="${esc(c.email)}"></label>
<label class="f">State<input name="state" value="${esc(c.state)}"></label><label class="f">Paper size<select name="paper"><option value="a4"${c.paper !== 'a5' ? ' selected' : ''}>A4</option><option value="a5"${c.paper === 'a5' ? ' selected' : ''}>A5</option></select></label>
<label class="f">Bill number prefix<input name="prefix" value="${esc(c.prefix)}"></label><label class="f">Next bill number<input name="next_no" inputmode="numeric" value="${esc(c.next_no)}"></label>
<label class="f" style="grid-column:1/-1">Bank details (printed on bill)<textarea name="bank" placeholder="Bank name, A/c no., IFSC, UPI ID">${esc(c.bank)}</textarea></label>
<label class="f" style="grid-column:1/-1">Terms<input name="terms" value="${esc(c.terms)}"></label>
<label class="chk" style="grid-column:1/-1"><input type="checkbox" name="require_cost" value="1" ${c.require_cost !== false ? 'checked' : ''}> Don't allow billing an item that has no purchase rate</label>
<div class="row" style="grid-column:1/-1;justify-content:flex-end"><button class="btn p">Save details</button></div></form>`
}
function vStaff() {
  if (!isOwner()) return '<h1>Staff logins</h1><p class="sub">Only the owner can manage staff.</p>';
  const rows = Object.values(S.staff).sort((a, b) => (b.role === 'owner') - (a.role === 'owner') || a.name.localeCompare(b.name));
  return `<h1>Staff logins</h1><p class="sub">Each person logs in with their own mobile number, so bills show who made them.</p>
<div class="sheet"><div class="list">${rows.map(s => `<div class="it" style="cursor:default"><span class="t"><b>${esc(s.name)}${s.role === 'owner' ? '<span class="tag">Owner</span>' : s.role === 'delivery' ? '<span class="tag">Delivery</span>' : ''}${s.active ? '' : '<span class="tag x">Off</span>'}</b><small>${esc(s.mobile)}</small></span>${s.id === S.me.id ? '' : `<button class="btn sm" data-act="staffpw" data-id="${s.id}">New password</button><button class="btn sm ${s.active ? 'd' : ''}" data-act="stafftoggle" data-id="${s.id}" data-on="${s.active ? 0 : 1}">${s.active ? 'Switch off' : 'Switch on'}</button>`}</div>`).join('')}</div></div>
<form id="stf" class="sheet grid2"><h2 style="grid-column:1/-1;margin:0">Add a person</h2><label class="f">Name<input name="name" required></label><label class="f">Mobile number<input name="mobile" inputmode="numeric" required></label><label class="f">Password (6+ characters)<input name="password" required minlength="6"></label><label class="f">Role<select name="role"><option value="staff">Staff — billing, payments, purchases</option><option value="owner">Owner — also business details and staff</option><option value="delivery">Delivery boy — deliveries and collection only</option></select></label><div class="row" style="grid-column:1/-1;justify-content:flex-end"><button class="btn p" id="stfb">Add person</button></div></form>`
}
async function staffCall(body) { const { data, error } = await sb.functions.invoke('manage-staff', { body }); if (error) { let m = errMsg(error); try { const j = await error.context.json(); m = j.error || m } catch (x) { } throw new Error(m) } if (data?.error) throw new Error(data.error); return data }

const TITLES = { itemhist: 'Item stock history', party: '', sale: 'New sale', cart: 'Review cart', bill: 'New bill', bills: 'Bills', parties: 'Parties', items: 'Items', more: 'More', payments: 'Payments', purchases: 'Purchases', purchase: 'Purchase entry', bank: 'Banking', dbhist: 'Day book history', audit: 'Stock audit', deliv: 'Deliveries', daybook: 'Day book', track: 'Staff tracking', reports: 'Reports', expenses: 'Expenses', stockcount: 'Stock count', merge: 'Merge duplicates', company: 'Business details', staff: 'Staff logins' };
const VIEWS = { itemhist: vItemHist, party: vParty, sale: vSale, cart: vCart, home: vHome, bill: vBill, bills: vBills, parties: vParties, items: vItems, more: vMore, payments: vPayments, purchases: vPurchases, purchase: vPurchase, bank: vBank, dbhist: vDbHist, audit: vAudit, deliv: vDeliv, daybook: vDaybook, track: vTrack, expenses: vExpenses, stockcount: vStockCount, merge: vMerge, reports: vReports, company: vCompany, staff: vStaff };

/* ---------- events ---------- */
document.addEventListener('focusin', e => { const t = e.target; if (t.dataset?.combo) { t.select?.(); comboList(t.dataset.combo, '') } });
document.addEventListener('pointerdown', e => { if (!e.target.closest?.('.combo')) document.querySelectorAll('.combo .res.open').forEach(r => r.classList.remove('open')) });
document.addEventListener('keydown', e => { const t = e.target; if (!t.dataset?.combo) return; if (e.key === 'Enter') { e.preventDefault(); const b = document.querySelector('#' + t.dataset.combo + '_r button:nth-child(2)'); if (b) b.click() } if (e.key === 'Escape') { t.blur(); document.getElementById(t.dataset.combo + '_r')?.classList.remove('open') } });
document.addEventListener('click', async e => {
  const g = e.target.closest('[data-go]'); if (g) { if (!dlg.hidden && dlg.contains(g)) closeDlgQuiet(); go(g.dataset.go); return }
  const b = e.target.closest('[data-act]'); if (!b) return; const a = b.dataset.act, ds = b.dataset;
  if (b.tagName === 'A') e.preventDefault();
  switch (a) {
    case 'authv': S.authView = ds.k; render(); return;
    case 'logout': { const n = getOutbox().length; if (n && !await ask(`${n} offline ${n === 1 ? 'entry has' : 'entries have'} not synced yet. They stay saved on this phone and will sync the next time you log in here. Log out anyway?`, 'Log out')) return; S.loggedOut = true; closeDlgQuiet(); await stopTracking(); await sb.auth.signOut(); S.session = null; S.me = null; S.loaded = false; render(); return }
    case 'syncnow': if (!navigator.onLine) return toast('No internet connection — entries will sync when you are back online'); await syncNow(); if (!getOutbox().length) toast('Everything is synced'); return;
    case 'discard': { if (!await ask('Discard this offline entry? It will not be saved to the server.', 'Discard')) return; discardPending(ds.ref); closeDlgQuiet(); render(); toast('Discarded'); return }
    case 'additem': return addItem(ds.id, ds.u);
    case 'lunit': { const d = curDraft(); const l = d.lines[+ds.i]; if (l) { setUnit(l, ds.u, S.view === 'purchase'); if (!S.editInv && S.view !== 'purchase') lsSet('draft', S.draft); render() } return }
    case 'sunit': { const id = ds.id; (S.su ??= {})[id] = ds.u; const l = curDraft().lines.find(x => x.iid === id); if (l) setUnit(l, ds.u, S.view === 'purchase'); render(); return }
    case 'back': return back();
    case 'newexp': return newExpense();
    case 'expdel': { if (!await ask('Delete this expense?', 'Delete')) return; closeDlgQuiet(); const { error } = await sb.from('expenses').delete().eq('id', ds.id); if (error) return toast('Not deleted: ' + errMsg(error)); await refresh(['exp']); render(); return }
    case 'cntkind': S.cnt.kind = ds.k; lsSet('cnt', S.cnt); render(); return;
    case 'ccat': S.ccat = ds.k; render(); return;
    case 'cntclear': if (!await ask('Clear all counted quantities?', 'Clear')) return; closeDlgQuiet(); S.cnt.vals = {}; lsSet('cnt', S.cnt); render(); return;
    case 'cntsave': return saveCount();
    case 'mgkind': S.mg = { kind: ds.k, keep: '', rem: {}, q: '' }; render(); return;
    case 'mgkeep': S.mg.keep = ds.id; S.mg.rem = {}; render(); return;
    case 'mgdo': return doMerge();
    case 'dvf': S.dv.f = ds.k; S.dv.rows = null; render(); return;
    case 'opendeliv': return openDeliv(ds.id);
    case 'dvst': S.dx.st = ds.k; if (ds.k !== 'partial') S.dx.ret = {}; drawDeliv(); return;
    case 'dvcr': S.dx.cr = ds.k; drawDeliv(); return;
    case 'dvsave': return saveDeliv();
    case 'audtab': S.au.tab = ds.k; S.au.hist = null; render(); return;
    case 'audcat': S.au.cat = ds.k; render(); return;
    case 'audsave': return saveAudit();
    case 'audview': return viewAudit(ds.id);
    case 'audstart': closeDlgQuiet(); return go('audit');
    case 'dayend': S.db = { d: today(), scope: 'day' }; return go('daybook');
    case 'dbscope': S.db = { d: S.db.d, scope: S.db.scope === 'day' ? '' : 'day' }; render(); return;
    case 'dbkind': { const B = S.db; if (B.kind === ds.k) return; B.kind = ds.k; B.drvs = null; B.calc = null; B.form = null; render(); return }
    case 'dbdrvt': { const B = S.db, i = B.drvs.indexOf(ds.id); if (i >= 0) { if (B.drvs.length === 1) return toast('Keep at least one'); B.drvs.splice(i, 1) } else B.drvs.push(ds.id); B.calc = null; B.form = null; render(); return }
    case 'dbexadd': S.db.form.exps.push({ why: '', amt: '' }); render(); return;
    case 'dbexdel': S.db.form.exps.splice(+ds.i, 1); render(); return;
    case 'dbsave': return saveDaybook();
    case 'dbshare': return shareDaybook();
    case 'dbimg': return shareDbImage(dbRecNow());
    case 'dbdl': return downloadDbImage(dbRecNow());
    case 'dbcopy': return copyDbImage(dbRecNow());
    case 'dbhdl': case 'dbhcopy': { const r = (S.dbh?.rows || []).find(x => String(x.id) === ds.id); if (r) return a === 'dbhdl' ? downloadDbImage(r) : copyDbImage(r); return }
    case 'dbhimg': { const r = (S.dbh?.rows || []).find(x => String(x.id) === ds.id); if (r) return shareDbImage(r); return }
    case 'dbhopen': return openDbHist(ds.id);
    case 'dbhverify': { const { error } = await sb.from('daybooks').update({ status: 'verified', verified_by: S.me.id, verified_at: new Date().toISOString() }).eq('id', ds.id); if (error) return toast('Not saved: ' + errMsg(error)); closeDlgQuiet(); S.dbh.rows = null; toast('Verified'); render(); return }
    case 'dbold': return oldDueDlg();
    case 'odunpick': S.od.cid = ''; drawOld(); return;
    case 'odmode': S.od.mode = ds.k; drawOld(); return;
    case 'odsave': return saveOld();
    case 'dbverify': { const { error } = await sb.from('daybooks').update({ status: 'verified', verified_by: S.me.id, verified_at: new Date().toISOString() }).eq('id', S.db.saved.id); if (error) return toast('Not saved: ' + errMsg(error)); S.db.saved.status = 'verified'; toast('Verified'); render(); return }
    case 'trkload': S.trk.sum = null; render(); return;
    case 'trksel': S.trk.sid = ds.id; S.trk.sum = null; render(); return;
    case 'ualtadd': { const box = $('#ualt'); box.insertAdjacentHTML('beforeend', altRow({ u: 'CASE' })); return }
    case 'ualtdel': b.closest('.arow2')?.remove(); return;
    case 'pfilt': S.pf = ds.k; render(); return;
    case 'icat': S.icat = ds.k; render(); return;
    case 'imgdel': S._imgDel = true; S._img = null; e.target.closest('.ithumb')?.remove(); return;
    case 'bcat': S.bcat = ds.k; lsSet('bcat', ds.k); render(); return;
    case 'bstep': { const l = curDraft().lines.find(x => x.iid === ds.id); return setQty(ds.id, (l ? +l.q || 0 : 0) + +ds.d) }
    case 'otaapply': $('#otabar')?.remove(); toast('Restarting…'); return S.otaApply?.();
    case 'otalater': $('#otabar')?.remove(); return;
    case 'otacheck': return otaCheck(OTA_UI, true);
    case 'srvcheck': return checkServer(true);
    case 'srvcloud': e.preventDefault(); if (confirm('Switch back to the main cloud server?')) useServer(null); return;
    case 'combopick': { const el = document.getElementById(ds.id + '_r'); el?.classList.remove('open'); return comboPick(ds.id, ds.v) }
    case 'bkacc': S.bk.acc = ds.id; render(); return;
    case 'bkmove': return moveDlg(ds.k);
    case 'bkfixpay': return fixPayAcct(ds.id);
    case 'bkdelmove': { if (!await ask('Delete this entry?', 'Delete')) return; closeDlgQuiet(); const { error } = await sb.from('money_moves').delete().eq('id', ds.id); if (error) return toast('Not deleted: ' + errMsg(error)); S.bk.bal = null; render(); return }
    case 'printall': return printAll();
    case 'delparty': {
      if (!isOwner()) return toast('Only the owner can delete a party');
      const map = ds.kind === 'sup' ? S.sup : S.cust, c = map[ds.id]; if (!c) return;
      if (!await ask(`Delete ${c.n}?${Math.abs(c.bal || 0) >= 1 ? `\n\nBalance ${money(c.bal)} — it will no longer show in Outstanding.` : ''}\n\nIf it has bills or payments, they are kept and the party is only hidden.`, 'Delete')) return;
      const { data, error } = await sb.rpc('delete_party', { p_kind: ds.kind, p_id: +ds.id });
      if (error) return toast('Not deleted: ' + errMsg(error));
      if (data === 'deleted') delete map[ds.id]; else { c.on = 0; c.del = 1 }
      closeDlgQuiet(); toast(data === 'deleted' ? `${c.n} deleted` : `${c.n} deleted (old bills kept)`);
      if (S.view === 'party') return go('parties'); render(); return;
    }
    case 'ihpick': case 'ihopen': { S.ih = { ...(S.ih || { from: addDays(today(), -30) }), id: ds.id, q: '', rows: null }; if (a === 'ihopen') { closeDlgQuiet(); return go('itemhist') } render(); return }
    case 'ihall': S.ih.from = ''; S.ih.rows = null; render(); return;
    case 'ihm': S.ih.adj.m = ds.k; S.ih.adjOpen = 1; render(); return;
    case 'ihsave': {
      const H = S.ih, A = H.adj, q = +A.q;
      if (!(q >= 0) || A.q === '') return toast('Enter a quantity');
      if (!A.why.trim()) return toast('Write the reason');
      const { error } = await sb.rpc('adjust_stock', { p_item: +H.id, p_mode: A.m, p_qty: q, p_unit: A.u, p_reason: A.why.trim() });
      if (error) return toast('Not saved: ' + errMsg(error));
      toast('Stock adjusted'); H.adj = null; H.adjOpen = 0; H.rows = null; S.lastMaster = 0; loadMaster(true).catch(() => { }); render(); return;
    }
    case 'ihre': S.ih.rows = null; render(); return;
    case 'ldtog': case 'ldall': {
      const list = a === 'ldall' ? billsShown().filter(i => !i.pending && !isCounterName(i.cn) && !i.ld) : billsShown().filter(i => String(i.id) === ds.id);
      if (!list.length) return;
      const on = a === 'ldall' ? true : !list[0].ld;
      if (a === 'ldall' && !await ask(`Mark ${list.length} bills as loaded? Stock goes out of the godown for these bills.`, 'Mark loaded')) return;
      if (!on && !await ask(`${list[0].no}: mark as NOT loaded? Its stock goes back into the godown.`, 'Not loaded')) return;
      let ok = 0, bad = '';
      for (const i of list) { const { data, error } = await sb.rpc('set_loaded', { p_id: +i.id, p_on: on }); if (error) { bad = errMsg(error); continue } Object.assign(i, mInv(data)); ok++ }
      S.lastMaster = 0; loadMaster(true).catch(() => { });
      toast(bad ? `${ok} done · ${bad}` : on ? (ok > 1 ? `${ok} bills loaded — stock updated` : `${list[0].no} loaded — stock updated`) : `${list[0].no} marked not loaded — stock back`); render(); return;
    }
    case 'iselmode': S.isel = S.isel ? null : {}; render(); return;
    case 'ishowdel': S.ishow = S.ishow === 'deleted' ? '' : 'deleted'; S.isel = S.isel ? {} : null; render(); return;
    case 'arrange': return arrangeDlg();
    case 'arrsel': S._arr.sel = S._arr.cats[+ds.k]; return drawArrange();
    case 'arrcat': case 'arritem': case 'arrtop': { const A = S._arr, arr = a === 'arrcat' ? A.cats : A.items[A.sel], k = +ds.k, j = a === 'arrtop' ? 0 : k + +ds.d; if (j < 0 || j >= arr.length) return; const [x] = arr.splice(k, 1); arr.splice(j, 0, x); return drawArrange() }
    case 'arrsave': return saveArrange();
    case 'pick': {
      if (!dlg.hidden && S.od && $('#odsave')) { S.od.cid = ds.id; drawOld(); $('#odamt')?.focus(); return }
      if (!dlg.hidden && $('#payf')) { S._payP = ds.id; $('#paypick').innerHTML = payChip(ds.kind, partyOf(ds.kind, ds.id)); $('#pamt')?.focus(); return }
      if (ds.kind === 'sup') S.pdraft.sid = ds.id; else S.draft.cid = ds.id; render(); $('#iq')?.focus(); return
    }
    case 'unpick': if (ds.kind === 'sup') S.pdraft.sid = ''; else S.draft.cid = ''; render(); (ds.kind === 'sup' ? $('#sq') : $('#cq'))?.focus(); return;
    case 'payunpick': S._payP = ''; $('#paypick').innerHTML = paySearch(S._payK === 'out' ? 'sup' : 'cust'); $('#ppq').focus(); return;
    case 'rmline': curDraft().lines.splice(+ds.i, 1); render(); return;
    case 'savebill': return saveBill();
    case 'savepur': return savePur();
    case 'clearbill': if (S.draft.lines.length && !await ask('Clear this bill?', 'Clear')) return; S.draft = blankBill(); lsSet('draft', null); closeDlgQuiet(); render(); return;
    case 'clearpur': { const was = S.pdraft?.editId; S.pdraft = blankPur(); lsSet('pdraft', null); if (was) return go('purchases'); render(); return }
    case 'editpur': {
      const b = (S.purs || []).find(x => String(x.id) === ds.id); if (!b) return;
      if (S.pdraft?.lines?.length && !S.pdraft.editId && !confirm('You have an unsaved purchase entry. Open this purchase anyway? (the unsaved entry will be cleared)')) return;
      S.pdraft = { d: b.date, sid: String(b.supplier_id), billno: b.bill_no || '', note: b.note || '', editId: b.id, dset: 1,
        lines: (b.lines || []).map(l => ({ iid: String(l.item_id), n: l.n, u: l.u, f: +l.f || 1, bu: l.bu, g: +l.g || 0, inc: 0, q: +l.q, r: +l.r })) };
      return go('purchase');
    }
    case 'openinv': { const i = findInv(ds.id); if (i) openInvoice(i); return }
    case 'close': return closeDlg();
    case 'pdf': return curInv && savePdf(curInv);
    case 'thermal': return curInv && printThermal(curInv);
    case 'copyinv': try { await navigator.clipboard.writeText(waText(curInv)); toast('Copied — paste in WhatsApp') } catch (x) { toast('Copy not allowed here') } return;
    case 'cancelinv': return curInv && cancelInv(curInv);
    case 'day': S.day = addDays(S.day, +ds.k); S.dayInv = null; render(); refresh(['day']); return;
    case 'ptab': S.ptab = ds.k; render(); return;
    case 'openparty': if (ds.kind === 'cust' && !ds.ledger) { if (S.pick === 'sale') return startSale(ds.id); S.pid = ds.id; return go('party') } return openParty(ds.kind, ds.id);
    case 'newsale': S.pick = 'sale'; S.pf = 'all'; return go('parties');
    case 'unpicksale': S.pick = ''; return go('home');
    case 'startsale': return startSale(ds.id);
    case 'scat': S.scat = ds.k; render(); return;
    case 'cstep': { const l = curDraft().lines[+ds.i]; if (!l) return; l.q = Math.max(0, r2((+l.q || 0) + +ds.d)); if (!l.q) curDraft().lines.splice(+ds.i, 1); lsSet('draft', S.draft); render(); return }
    case 'cartsave': if (!curDraft().lines.length) return toast('Cart is empty'); S.flow = 'cart'; return saveBill();
    case 'updbill': return updateBill();
    case 'editinv': return curInv && startEdit(curInv);
    case 'viewinv': return curInv && openInvoice(curInv);
    case 'paybill': { const i = findInv(ds.id) || curInv; if (!i) return; closeDlgQuiet(); return newPay('in', i.cid, i) }
    case 'printinv': { const i = findInv(ds.id); if (!i) return; return NATIVE ? savePdf(i) : printThermal(i) }
    case 'shareinv': { const i = findInv(ds.id); if (!i) return; return savePdf(i) }
    case 'editparty': return editParty(ds.kind, ds.id);
    case 'billfor': if (!S.draft) S.draft = blankBill(); S.draft.cid = ds.id; closeDlgQuiet(); go('bill'); return;
    case 'newpay': closeDlgQuiet(); return newPay(ds.k, ds.id);
    case 'edititem': return editItem(ds.id);
    case 'rept': S.rep.t = ds.k; S.repOut = ''; render(); return runRep();
    case 'rquick': { const t = today(); if (ds.k === 'today') { S.rep.from = S.rep.to = t } else if (ds.k === 'month') { S.rep.from = t.slice(0, 8) + '01'; S.rep.to = t } else { const d = new Date(); S.rep.from = ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)); S.rep.to = ymd(new Date(d.getFullYear(), d.getMonth(), 0)) } render(); return runRep() }
    case 'runrep': return runRep();
    case 'csv': try { await saveFile(S._csv.name + '-' + today() + '.csv', btoa(unescape(encodeURIComponent(S._csv.data))), 'text/csv') } catch (x) { if (!/cancel/i.test(errMsg(x))) toast('Could not save: ' + errMsg(x)) } return;
    case 'staffpw': {
      const s = S.staff[ds.id]; dbox.innerHTML = `<h2>New password for ${esc(s.name)}</h2><form id="pwf" style="display:grid;gap:12px"><label class="f">New password (6+ characters)<input name="password" required minlength="6"></label><div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn p">Set password</button></div></form>`; dlg.hidden = false;
      $('#pwf').onsubmit = async ev => { ev.preventDefault(); try { await staffCall({ action: 'reset', id: ds.id, password: new FormData(ev.target).get('password') }); toast('Password changed'); closeDlg() } catch (x) { toast(errMsg(x)) } }; return
    }
    case 'stafftoggle': try { await staffCall({ action: 'toggle', id: ds.id, active: ds.on === '1' }); toast('Updated'); await loadMaster(true); render() } catch (x) { toast(errMsg(x)) } return;
  }
});
dlg.addEventListener('click', e => { if (e.target === dlg) closeDlg() });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !dlg.hidden) closeDlg();
  const t = e.target; if (e.key === 'Enter' && t.dataset && t.dataset.search) { e.preventDefault(); document.getElementById(t.id + 'r')?.querySelector('button:not([disabled])')?.click() }
});
document.addEventListener('input', e => {
  const t = e.target, ds = t.dataset;
  if (t.id === 'ihaq' || t.id === 'ihaw') { const A = S.ih.adj; if (t.id === 'ihaq') { A.q = t.value; ihPrev() } else A.why = t.value; return }
  if (t.id === 'ihq') { if (S.ih) { S.ih.q = t.value; if (S.ih.id && t.value !== S.items[S.ih.id]?.n) { S.ih.id = ''; S.ih.rows = null } } return ihSearch() }
  if (ds.search) return showResults(t);
  if (ds.bqid) { clearTimeout(S._bqT); const id = ds.bqid, v = t.value; S._bqT = setTimeout(() => setQty(id, v), 600); return }
  if (ds.combo) { comboList(ds.combo, t.value); return }
  if (ds.li != null && ds.lf === 'u') return;
  if (ds.aud && S.au) { const A = S.au; (A.draft[ds.aud] ??= {})[ds.u] = t.value; lsSet(A.draftKey, A.draft); const it = S.items[ds.aud], c = A.draft[ds.aud], base = audUnits(it).reduce((s2, x) => s2 + (+c[x.u] || 0) * x.f, 0), has = Object.values(c).some(v => v !== ''); const el = document.getElementById('ab_' + ds.aud); if (el) el.innerHTML = has ? '= ' + num(base) + ' ' + esc(it.u) + (isOwner() ? ` · system ${num(it.st)}${Math.abs(base - it.st) > 0.001 ? ` <span class="${base < it.st ? 'due' : 'neg'}">(${base - it.st > 0 ? '+' : ''}${num(r2(base - it.st))})</span>` : ' ✔'}` : '') : ''; t.closest('.arow')?.classList.toggle('has', has); const sb2 = $('.cartbar .cbsum b'); if (sb2) { const n = document.querySelectorAll('.arow.has').length; sb2.textContent = n + ' / ' + document.querySelectorAll('.arow').length + ' counted' } return }
  if (ds.od && S.od) { S.od[ds.od] = t.value; return }
  if (ds.dbf && S.db) { S.db.form[ds.dbf] = t.value; return }
  if (ds.dbe != null && S.db) { S.db.form.exps[+ds.dbe][ds.k] = t.value; if (ds.k === 'amt') { clearTimeout(S._dbT); S._dbT = setTimeout(render, 700) } return }
  if (ds.den && S.db) { S.db.form.den[ds.den] = t.value; const a = document.getElementById('dna' + ds.den); if (a) a.textContent = (+t.value || 0) ? num(ds.den * t.value) : ''; const tt = $('#dbtot'); if (tt) tt.innerHTML = dbTotRows(dbTotals()); return }
  if (ds.dx && S.dx) { S.dx[ds.dx] = t.value; if (ds.dx !== 'note') { const pay = delivPayable(), got = r2((+S.dx.cash || 0) + (+S.dx.upi || 0)), cr = r2(pay - got), h = $('#dhint'); if (h) h.innerHTML = got > pay + 0.5 ? `<span class="due">Collected ${money(got)} is more than payable ${money(pay)}</span>` : cr > 0.5 ? `<span class="due">${money(cr)} on credit</span>` : '<b>Fully paid</b>'; const w = $('#dcrw'); if (w) w.hidden = !(cr > 0.5) } return }
  if (t.id === 'dvq') { S.dv.q = t.value; clearTimeout(S._dvT); S._dvT = setTimeout(() => { render() }, 250); return }
  if (ds.cntid) { const id = ds.cntid, it = S.items[id]; S.cnt.vals[id] = t.value; lsSet('cnt', S.cnt); const el = document.getElementById('cd_' + id); if (el && it) { const d = t.value === '' ? null : r2(+t.value - it.st); el.className = d ? (d < 0 ? 'due' : 'neg') : 'mut'; el.textContent = d === null ? '' : d === 0 ? 'Matches' : (d > 0 ? '+' : '') + num(d) + ' ' + it.u } clearTimeout(S._cnT); S._cnT = setTimeout(() => { const a = document.activeElement?.id; render(); if (a) document.getElementById(a)?.focus() }, 900); return }
  if (t.id === 'cntnote') { S.cnt.note = t.value; lsSet('cnt', S.cnt); return }
  if (t.id === 'mgq') { S.mg.q = t.value; clearTimeout(S._mgT); S._mgT = setTimeout(render, 250); return }
  if (ds.li != null) { curDraft().lines[+ds.li][ds.lf] = t.value; if (S.view === 'cart') { clearTimeout(S._crT); S._crT = setTimeout(render, 500); if (!S.editInv) lsSet('draft', S.draft); return } return updTotals() }
  if (ds.bf) { S.draft[ds.bf] = t.value; if (ds.bf === 'd') S.draft.dset = 1; return updTotals() }
  if (ds.cf) { curDraft()[ds.cf] = t.value; if (ds.cf === 'd') curDraft().dset = 1; if (!S.editInv) lsSet('draft', S.draft); if (ds.cf === 'cash' || ds.cf === 'upi') updTotals(); return }
  if (ds.pf) { S.pdraft[ds.pf] = t.value; if (ds.pf === 'd') S.pdraft.dset = 1; return updTotals() }
  if (ds.q) { S.q[ds.q] = t.value; render() }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'ihau') { S.ih.adj.u = t.value; S.ih.adjOpen = 1; render(); return }
  if (t.id === 'ihfrom') { S.ih.from = t.value; S.ih.rows = null; render(); return }
  if (t.id === 'dayp' && t.value) { S.day = t.value; S.dayInv = null; render(); refresh(['day']) }
  else if (t.id === 'psort') { S.sort = t.value; render() }
  else if (t.id === 'icat') { S.cat = t.value; render() } else if (t.id === 'ioff') { S.showOff = t.checked; render() }
  else if (t.id === 'paym' && t.value) { S.payM = t.value; S.pays = null; render(); refresh(['pay']) } else if (t.id === 'purm' && t.value) { S.purM = t.value; S.purs = null; render(); refresh(['pur']) }
  else if (t.id === 'rfrom') S.rep.from = t.value; else if (t.id === 'rto') S.rep.to = t.value;
  else if (t.id === 'seedf' && t.files[0]) importSeed(t.files[0]);
  else if (t.id === 'autoprint') lsSet('autoprint', t.checked);
  else if (t.dataset.dret != null && S.dx) { S.dx.ret[t.dataset.dret] = t.checked; drawDeliv() }
  else if (t.dataset.isel && S.isel) { S.isel[t.dataset.isel] = t.checked; t.closest('.irow')?.classList.toggle('on', t.checked); const bb = document.querySelector('.bulkbar b'); const n = Object.values(S.isel).filter(Boolean).length; if (bb) bb.textContent = n + ' selected'; const sa = $('#bulkact'); if (sa) { sa.disabled = !n; sa.options[0].text = `Action for ${n} item${n === 1 ? '' : 's'}…` } }
  else if (t.id === 'iselall' && S.isel) { const q = (S.q.items || '').toLowerCase().trim(), del = S.ishow === 'deleted'; Object.values(S.items).filter(i => !i.mi && (del ? i.del : !i.del) && (del || S.showOff || i.on !== 0) && (!S.icat || (i.cat || '') === (S.icat === '__other' ? '' : S.icat)) && (!q || q.split(/\s+/).every(w => (i.n + ' ' + (i.cat || '') + ' ' + (i.hsn || '')).toLowerCase().includes(w)))).forEach(i => S.isel[i.id] = t.checked); render() }
  else if (t.id === 'bulkact' && t.value) { const a = t.value; t.value = ''; runBulk(a) }
  else if (t.id === 'audother' && t.value) { S.au.cat = t.value; render() }
  else if (t.dataset.aplan != null) { const plan = { ...(S.co.audit_plan || {}) }; if (t.value) plan[t.dataset.aplan] = +t.value; else delete plan[t.dataset.aplan]; sb.from('company').update({ audit_plan: plan }).eq('id', 1).then(({ error }) => { if (error) return toast('Not saved: ' + errMsg(error)); S.co.audit_plan = plan; toast('Plan saved'); render() }) }
  else if (t.id === 'pmode' && $('#pacc')) { const c = (S._payK === 'out' ? S.sup : S.cust)[S._payP] || {}; $('#pacc').value = defAcct(t.value, c.n, S._payK || 'in') }
  else if (t.id === 'bkmore' && t.value) { const v = t.value; t.value = ''; if (v === 'opening') openingDlg(); else moveDlg(v) }
  else if ((t.id === 'bkf' || t.id === 'bkt') && t.value) { S.bk[t.id === 'bkf' ? 'from' : 'to'] = t.value; S.bk.custom = t.value !== today() || S.bk.from !== today().slice(0, 7) + '-01'; S.bk.bal = null; render() }
  else if (t.id === 'bfby') { S.bf.by = t.value; render() }
  else if (t.id === 'bfnd') { S.bf.nd = t.checked; render() }
  else if (t.id === 'dbhm' && t.value) { S.dbh.m = t.value; S.dbh.rows = null; render() }
  else if (t.id === 'dbhd') { S.dbh.drv = t.value; S.dbh.rows = null; render() }
  else if (t.id === 'dbd' && t.value) { S.db.d = t.value; S.db.calc = null; render() }
  else if (t.id === 'dbdrv') { S.db.drv = t.value; S.db.calc = null; render() }
  else if (t.id === 'dvd' && t.value) { S.dv.d = t.value; S.dv.rows = null; render() }
  else if (t.id === 'dvr') { S.dv.route = t.value; render() }
  else if (t.id === 'trkd' && t.value) { S.trk.d = t.value; S.trk.sum = null; render() }
  else if (t.id === 'trks') { S.trk.sid = t.value; S.trk.sum = null; render() }
  else if (t.id === 'expm' && t.value) { S.expM = t.value; S.exps = null; render(); refresh(['exp']) }
  else if (t.dataset.mgrem) { S.mg.rem[t.dataset.mgrem] = t.checked; render() }
  else if (t.dataset.lf === 'u' && t.dataset.li != null) { const d = curDraft(); const l = d.lines[+t.dataset.li]; if (l) { setUnit(l, t.value, S.view === 'purchase'); if (!S.editInv && S.view !== 'purchase') lsSet('draft', S.draft); render() } }
  else if (t.dataset.suid) { const id = t.dataset.suid; (S.su ??= {})[id] = t.value; const l = curDraft().lines.find(x => x.iid === id); if (l) setUnit(l, t.value, false); render() }
  else if (t.id === 'hroute' || t.id === 'proute') { S.route = t.value; lsSet('route', t.value); render() }
  else if (t.id === 'imgf' && t.files[0]) { S._img = t.files[0]; S._imgDel = true; const box = $('#imgs'); box.querySelector('.ithumb')?.remove(); const d = document.createElement('div'); d.className = 'ithumb'; d.innerHTML = '<img alt="New photo"><button type="button" class="idel" data-act="imgdel" aria-label="Remove photo">×</button>'; d.querySelector('img').src = URL.createObjectURL(t.files[0]); box.prepend(d) }
});
document.addEventListener('submit', async e => {
  const f = e.target; const fd = Object.fromEntries(new FormData(f));
  if (f.id === 'loginf') {
    e.preventDefault(); const er = $('#aerr'); er.textContent = ''; $('#loginb').disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: emailOf(fd.mobile), password: fd.password });
    if (error) { er.textContent = /invalid/i.test(error.message) ? 'Wrong mobile number or password' : errMsg(error); $('#loginb').disabled = false }
  } else if (f.id === 'setupf') {
    e.preventDefault(); const er = $('#aerr'); er.textContent = 'Setting up…';
    try { await staffCall({ action: 'bootstrap', ...fd }); const { error } = await sb.auth.signInWithPassword({ email: emailOf(fd.mobile), password: fd.password }); if (error) throw error; S.authView = 'login' } catch (x) { er.textContent = errMsg(x) }
  } else if (f.id === 'cof') {
    e.preventDefault(); fd.next_no = Math.max(1, parseInt(fd.next_no) || 1); fd.require_cost = fd.require_cost === '1';
    const { error } = await sb.from('company').update(fd).eq('id', 1); if (error) return toast('Not saved: ' + errMsg(error)); await loadMaster(true); toast('Details saved'); render();
  } else if (f.id === 'stf') {
    e.preventDefault(); $('#stfb').disabled = true;
    try { await staffCall({ action: 'create', ...fd }); toast(fd.name + ' can now log in'); await loadMaster(true); render() } catch (x) { toast(errMsg(x)); $('#stfb').disabled = false }
  }
});
document.addEventListener('focusout', e => { if (e.target.dataset?.search) setTimeout(() => { const b = document.getElementById(e.target.id + 'r'); if (b && !b.contains(document.activeElement)) b.innerHTML = '' }, 180) });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.loaded) { refresh(); syncNow() } });

/* ---------- boot ---------- */
sb.auth.onAuthStateChange((ev, session) => {
  const was = S.session?.user?.id;
  if (!session && S.session?.offlineOnly && !S.loggedOut) return;
  S.session = session;
  if (!session) { S.me = null; S.loaded = false; render(); return }
  if (session.user.id === was && S.loaded) { syncNow(); return }
  S.loggedOut = false; setTimeout(afterLogin, 0);
});
render();
// no network at start-up: open with the last signed-in person and the saved copy of the books
setTimeout(() => {
  const last = lsGet('lastme');
  if (!S.session && !S.loggedOut && last && lsGet('cache_' + last.id)) { S.session = { user: { id: last.id }, offlineOnly: true }; S.offline = true; afterLogin() }
}, 2500);
