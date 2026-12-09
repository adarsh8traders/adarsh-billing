// Staff GPS: records location while a staff member is logged in and uploads it in batches.
// Phone app: background watcher (foreground-service notification). Web: only while the page is open.
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';

const NATIVE = Capacitor.isNativePlatform();
const BG = NATIVE ? registerPlugin('BackgroundGeolocation') : null;
const KEY = uid => 'ab_gps_' + uid;
const MIN_GAP = 60 * 1000, HEARTBEAT = 5 * 60 * 1000, MIN_MOVE = 40; // ms, ms, metres

let cfg = null, watchId = null, webId = null, timer = null, last = null, lastSaved = null;
export const lastFix = () => (last && Date.now() - last.t < 15 * 60 * 1000 ? last : null);

const dist = (a, b) => { const R = 6371000, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r; const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)) };
const getBuf = () => { try { return JSON.parse(localStorage.getItem(KEY(cfg.uid)) || '[]') } catch { return [] } };
const setBuf = b => { try { localStorage.setItem(KEY(cfg.uid), JSON.stringify(b.slice(-3000))) } catch { } };

function onFix(lat, lng, acc, speed, src = 'gps') {
  if (!cfg || lat == null || lng == null) return;
  const p = { lat: +lat, lng: +lng, acc: acc != null ? Math.round(acc) : null, speed: speed != null ? +(+speed).toFixed(1) : null, t: Date.now() };
  last = p;
  if (acc != null && acc > 150) return;                                   // too rough to keep
  if (lastSaved && p.t - lastSaved.t < MIN_GAP && dist(lastSaved, p) < MIN_MOVE) return;
  if (lastSaved && p.t - lastSaved.t < HEARTBEAT && dist(lastSaved, p) < MIN_MOVE) return; // standing still: one point per 5 min
  lastSaved = p;
  const b = getBuf(); b.push({ at: new Date(p.t).toISOString(), lat: p.lat, lng: p.lng, acc: p.acc, speed: p.speed, src, device_id: cfg.device });
  setBuf(b);
  if (b.length >= 5) flush();
}

export async function flush() {
  if (!cfg) return; const b = getBuf(); if (!b.length) return;
  const token = await cfg.token(); if (!token) return;
  const batch = b.slice(0, 200), url = cfg.url + '/rest/v1/staff_locations';
  const headers = { apikey: cfg.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
  try {
    let ok;
    if (NATIVE) { const r = await CapacitorHttp.post({ url, headers, data: batch }); ok = r.status >= 200 && r.status < 300 }
    else { const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(batch), keepalive: true }); ok = r.ok }
    if (ok) { setBuf(getBuf().slice(batch.length)); if (getBuf().length) flush() }
  } catch { /* offline: keep for later */ }
}

export async function startTracking(o) {
  if (cfg && cfg.uid === o.uid) return; await stopTracking(true);
  cfg = o;
  if (NATIVE) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      await LocalNotifications.requestPermissions().catch(() => { });
    } catch { }
    try {
      watchId = await BG.addWatcher({
        backgroundTitle: 'Adarsh Billing — location on',
        backgroundMessage: 'Your route is recorded while you are logged in.',
        requestPermissions: true, stale: false, distanceFilter: 30
      }, (loc, err) => {
        if (err) { if (err.code === 'NOT_AUTHORIZED') o.onDenied?.(); return }
        if (loc) onFix(loc.latitude, loc.longitude, loc.accuracy, loc.speed);
      });
    } catch (e) { o.onDenied?.() }
  } else if (navigator.geolocation) {
    webId = navigator.geolocation.watchPosition(p => onFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.coords.speed, 'web'), () => { }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 60000 });
  }
  timer = setInterval(() => {
    if (last) onFix(last.lat, last.lng, last.acc, 0, 'still');           // heartbeat for "last seen" while standing still
    flush();
  }, 60 * 1000);
  flush();
}

export async function stopTracking(keep) {
  if (watchId && BG) { try { await BG.removeWatcher({ id: watchId }) } catch { } }
  if (webId != null && navigator.geolocation) navigator.geolocation.clearWatch(webId);
  if (timer) clearInterval(timer);
  if (cfg && !keep) await flush();
  watchId = webId = timer = null; cfg = null; last = lastSaved = null;
}

export const openLocationSettings = () => BG?.openSettings?.();
