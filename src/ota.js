// Over-the-air updates for the phone app: new screens/fixes arrive without installing a new APK.
// The build publishes dist as ota/bundle-N.zip + ota/latest.json on GitHub Pages.
// A bundle is only applied when its native key matches this APK (same plugins / Android code);
// otherwise the user is asked to install the new APK once.
import { Capacitor } from '@capacitor/core';

const NATIVE = Capacitor.isNativePlatform();
const BUILD = +(import.meta.env.VITE_BUILD || 0);
const BASE = 'https://adarsh8traders.github.io/adarsh-billing/';
let busy = false, lastCheck = 0, Upd = null;

async function plugin() { if (!Upd) Upd = (await import('@capgo/capacitor-updater')).CapacitorUpdater; return Upd }

export async function otaReady() {
  if (!NATIVE) return;
  try { await (await plugin()).notifyAppReady() } catch { }
}

export async function otaCheck(ui, force) {
  if (!NATIVE || busy || !navigator.onLine) return;
  if (!force && Date.now() - lastCheck < 20 * 60 * 1000) return;
  busy = true; lastCheck = Date.now();
  try {
    const U = await plugin();
    const r = await fetch(BASE + 'ota/latest.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const L = await r.json(); const v = +L.version || 0;
    if (!(v > BUILD)) { if (force) ui.toast('App is up to date (version 1.' + BUILD + ')'); return }
    const cur = await U.current(); const nk = String(cur.native || '').split('-')[1] || '';
    if (L.nk && nk && L.nk !== nk) { ui.needApk(v); return }       // needs a new APK (plugins changed)
    const list = await U.list().catch(() => ({ bundles: [] }));
    let b = (list.bundles || []).find(x => x.version === String(v) && x.status !== 'error');
    if (!b) b = await U.download({ url: L.url, version: String(v) });
    await U.next({ id: b.id });                                         // applies on next restart / background
    ui.ready(v, () => U.set({ id: b.id }));
  } catch (e) { if (force) ui.toast('Update check failed: ' + (e?.message || e)) }
  finally { busy = false }
}
export const appBuild = BUILD;
