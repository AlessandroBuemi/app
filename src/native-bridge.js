/* ===========================================================================
   PONTE NATIVO — QuickShifter
   ---------------------------------------------------------------------------
   Questo file viene impacchettato (esbuild) in www/native-bridge.js e caricato
   da index.html PRIMA degli script dell'app.

   - Nel browser (sito web) non fa nulla: l'app usa Web Bluetooth come prima.
   - Dentro l'app Android/iOS (Capacitor) espone window.QSNative e sostituisce
     le API web che nelle WebView mancano o funzionano male:
       * Bluetooth LE  -> @capacitor-community/bluetooth-le
       * GPS           -> @capacitor/geolocation (aggiornamenti a 1 s)
       * Wake Lock     -> @capacitor-community/keep-awake
       * Rotazione     -> @capacitor/screen-orientation (+ barre di sistema)
       * Download file -> @capacitor/filesystem + @capacitor/share
   =========================================================================== */
import { Capacitor, SystemBars, SystemBarsStyle, registerPlugin } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
// Il plugin GPS nativo viene registrato direttamente: l'import del pacchetto JS
// si porterebbe dietro un componente grafico (location-button) che qui non serve.
const Geolocation = registerPlugin('Geolocation');
import { KeepAwake } from '@capacitor-community/keep-awake';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';

const isNative = Capacitor.isNativePlatform();
const platform = Capacitor.getPlatform();

/* ------------------------------------------------------------------------ */
/* BLUETOOTH LE                                                             */
/* ------------------------------------------------------------------------ */
const LAST_DEV_KEY = 'qs_ble_last_device';
let bleReady = null;
function bleInit() {
  if (!bleReady) bleReady = BleClient.initialize().catch((e) => { bleReady = null; throw e; });
  return bleReady;
}

const nativeBle = {
  deviceId: null,
  service: null,
  mtu: 23,
  hasOta: false,
  get connected() { return !!this.deviceId; },

  /**
   * opts: { namePrefix, service, tx, rx, otaCtrl, otaData, onTx(DataView), onOta(DataView), onDisconnect() }
   */
  async connect(opts) {
    await bleInit();
    if (!(await BleClient.isEnabled())) {
      if (platform === 'android') {
        try { await BleClient.requestEnable(); } catch (e) { /* rifiutato */ }
      }
      if (!(await BleClient.isEnabled())) throw new Error('Bluetooth spento: attivalo e riprova');
    }
    const dev = await BleClient.requestDevice({
      namePrefix: opts.namePrefix,
      optionalServices: [opts.service],
    });
    const id = dev.deviceId;
    await BleClient.connect(id, () => {
      if (this.deviceId === id) {
        this.deviceId = null;
        try { localStorage.removeItem(LAST_DEV_KEY); } catch (e) {}
        if (opts.onDisconnect) opts.onDisconnect();
      }
    }, { timeout: 15000 });
    this.deviceId = id;
    this.service = opts.service;
    try { localStorage.setItem(LAST_DEV_KEY, id); } catch (e) {}
    try { this.mtu = await BleClient.getMtu(id); } catch (e) { this.mtu = 23; }
    if (!(this.mtu > 23)) this.mtu = platform === 'ios' ? 185 : 23;

    await BleClient.startNotifications(id, opts.service, opts.tx, (v) => opts.onTx && opts.onTx(v));

    this.hasOta = false;
    try {
      const svcs = await BleClient.getServices(id);
      const s = svcs.find((x) => x.uuid.toLowerCase() === opts.service.toLowerCase());
      const has = (u) => !!(s && s.characteristics.some((c) => c.uuid.toLowerCase() === u.toLowerCase()));
      if (has(opts.otaCtrl) && has(opts.otaData)) {
        await BleClient.startNotifications(id, opts.service, opts.otaCtrl, (v) => opts.onOta && opts.onOta(v));
        this.hasOta = true;
      }
    } catch (e) { this.hasOta = false; }
    return { hasOta: this.hasOta };
  },

  async write(charUuid, bytes) {
    if (!this.deviceId) throw new Error('non connesso');
    await BleClient.write(this.deviceId, this.service, charUuid, toDataView(bytes));
  },
  async writeNoResp(charUuid, bytes) {
    if (!this.deviceId) throw new Error('non connesso');
    await BleClient.writeWithoutResponse(this.deviceId, this.service, charUuid, toDataView(bytes));
  },
  canWriteNoResp() { return true; },
  // byte utili per pacchetto: MTU - 3 (intestazione ATT), al massimo 180 come nel firmware
  chunkSize() { return Math.max(20, Math.min(180, this.mtu - 3)); },

  async disconnect() {
    const id = this.deviceId; this.deviceId = null;
    try { localStorage.removeItem(LAST_DEV_KEY); } catch (e) {}
    if (id) { try { await BleClient.disconnect(id); } catch (e) {} }
  },
};

function toDataView(bytes) {
  if (bytes instanceof DataView) return bytes;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
}

// Se la WebView e' stata ricaricata (es. "Disconnetti" fa location.reload()),
// la connessione nativa resterebbe aperta e la centralina non tornerebbe in
// advertising: la chiudiamo all'avvio.
async function releaseStaleConnection() {
  let last = null;
  try { last = localStorage.getItem(LAST_DEV_KEY); } catch (e) {}
  if (!last) return;
  try { await bleInit(); await BleClient.disconnect(last); } catch (e) {}
  try { localStorage.removeItem(LAST_DEV_KEY); } catch (e) {}
}

/* ------------------------------------------------------------------------ */
/* GPS: sostituisce navigator.geolocation                                   */
/* ------------------------------------------------------------------------ */
function mapPosition(p) {
  const c = p.coords || {};
  const clean = (v) => (v == null || isNaN(v) || v < 0 ? null : v);
  return {
    timestamp: p.timestamp || Date.now(),
    coords: {
      latitude: c.latitude, longitude: c.longitude,
      accuracy: c.accuracy, altitude: c.altitude ?? null, altitudeAccuracy: c.altitudeAccuracy ?? null,
      speed: clean(c.speed), heading: clean(c.heading),
    },
  };
}
function mapError(err) {
  const msg = String((err && (err.message || err.errorMessage)) || err || '');
  const denied = /denied|permission|not authorized|autorizz/i.test(msg);
  return { code: denied ? 1 : 2, message: msg, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
}
async function ensureGeoPermission() {
  try {
    const st = await Geolocation.checkPermissions();
    if (st.location === 'granted') return true;
    const r = await Geolocation.requestPermissions({ permissions: ['location'] });
    return r.location === 'granted';
  } catch (e) { return false; }
}

/* GPS in background durante la registrazione:
   - normalmente ogni watchPosition dell'app usa il plugin Geolocation (solo app aperta);
   - durante una registrazione si passa a un unico watcher di BackgroundGeolocation,
     che continua con schermo spento o altre app aperte (Android: servizio in primo piano
     con notifica; iOS: indicatore blu) e distribuisce i fix a tutti i watchPosition attivi. */
const BgGeo = registerPlugin('BackgroundGeolocation');
const LocalNotif = registerPlugin('LocalNotifications');
const geoWatchers = new Map(); // id -> { success, error, opts, fg: Promise<callbackId>|null }
let bgMode = false, bgId = null, bgPending = null;

function mapBgLocation(l) {
  const clean = (v) => (v == null || isNaN(v) || v < 0 ? null : v);
  return {
    timestamp: l.time || Date.now(),
    coords: {
      latitude: l.latitude, longitude: l.longitude, accuracy: l.accuracy,
      altitude: l.altitude ?? null, altitudeAccuracy: l.altitudeAccuracy ?? null,
      speed: clean(l.speed), heading: clean(l.bearing),
    },
  };
}

function startFg(w) {
  w.fg = (async () => {
    if (!(await ensureGeoPermission())) { w.error && w.error(mapError('permission denied')); return null; }
    return Geolocation.watchPosition({
      enableHighAccuracy: w.opts.enableHighAccuracy !== false,
      timeout: w.opts.timeout || 15000,
      maximumAge: w.opts.maximumAge ?? 0,
      interval: 1000,              // Android: un fix al secondo (default sarebbe 5 s)
      minimumUpdateInterval: 200,  // Android: accetta fix piu' frequenti se il GPS li da'
    }, (pos, err) => {
      if (bgMode) return;          // in registrazione i fix arrivano dal watcher in background
      if (err) { w.error && w.error(mapError(err)); return; }
      if (pos) w.success && w.success(mapPosition(pos));
    });
  })().catch((e) => { w.error && w.error(mapError(e)); return null; });
}
function stopFg(w) {
  const p = w.fg; w.fg = null;
  if (p) p.then((cb) => cb && Geolocation.clearWatch({ id: cb })).catch(() => {});
}

async function askNotificationPermission() {
  if (platform !== 'android') return;
  try {
    const st = await LocalNotif.checkPermissions();
    if (st.display === 'prompt' || st.display === 'prompt-with-rationale') await LocalNotif.requestPermissions();
  } catch (e) { /* senza permesso la registrazione funziona lo stesso, solo senza notifica visibile */ }
}

/** true = registrazione in corso: GPS in background; false = GPS normale. */
async function setBackgroundRec(on) {
  on = !!on;
  if (bgPending) await bgPending.catch(() => {});
  if (on === bgMode) return;
  bgPending = (async () => {
    if (on) {
      bgMode = true;
      await askNotificationPermission();
      try {
        bgId = await BgGeo.addWatcher({
          backgroundTitle: 'QuickShifter · registrazione in corso',
          backgroundMessage: 'La telemetria continua anche a schermo spento. Tocca per tornare all\'app.',
          requestPermissions: true,
          stale: false,
          distanceFilter: 0,
        }, (loc, err) => {
          if (!bgMode) return;
          for (const w of geoWatchers.values()) {
            if (err) { if (w.error) w.error(mapError(err.code === 'NOT_AUTHORIZED' ? 'permission denied' : err)); }
            else if (loc && w.success) w.success(mapBgLocation(loc));
          }
        });
        for (const w of geoWatchers.values()) stopFg(w);
      } catch (e) {
        // background non disponibile: si continua col GPS normale (solo app aperta)
        bgMode = false; bgId = null;
        console.warn('GPS in background non avviato', e);
      }
    } else {
      bgMode = false;
      const id = bgId; bgId = null;
      for (const w of geoWatchers.values()) if (!w.fg) startFg(w);
      if (id) await BgGeo.removeWatcher({ id }).catch(() => {});
    }
  })();
  return bgPending;
}

function installGeolocationShim() {
  let nextId = 1;
  const geo = {
    watchPosition(success, error, opts = {}) {
      const id = nextId++;
      const w = { success, error, opts: opts || {}, fg: null };
      geoWatchers.set(id, w);
      if (!bgMode) startFg(w);
      return id;
    },
    clearWatch(id) {
      const w = geoWatchers.get(id); geoWatchers.delete(id);
      if (w) stopFg(w);
    },
    getCurrentPosition(success, error, opts = {}) {
      (async () => {
        if (!(await ensureGeoPermission())) throw new Error('permission denied');
        const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: opts.enableHighAccuracy !== false, timeout: opts.timeout || 15000, maximumAge: opts.maximumAge ?? 0 });
        success && success(mapPosition(pos));
      })().catch((e) => error && error(mapError(e)));
    },
  };
  try { Object.defineProperty(navigator, 'geolocation', { configurable: true, get: () => geo }); }
  catch (e) { try { navigator.geolocation.watchPosition = geo.watchPosition; navigator.geolocation.clearWatch = geo.clearWatch; navigator.geolocation.getCurrentPosition = geo.getCurrentPosition; } catch (e2) {} }
}

/* ------------------------------------------------------------------------ */
/* Schermo sempre acceso durante la registrazione                           */
/* ------------------------------------------------------------------------ */
function installWakeLockShim() {
  const wl = {
    async request() {
      await KeepAwake.keepAwake();
      let released = false;
      return { get released() { return released; }, type: 'screen', async release() { if (released) return; released = true; await KeepAwake.allowSleep(); }, addEventListener() {}, removeEventListener() {} };
    },
  };
  try { Object.defineProperty(navigator, 'wakeLock', { configurable: true, get: () => wl }); } catch (e) {}
}

/* ------------------------------------------------------------------------ */
/* Cruscotto orizzontale: rotazione nativa e barre di sistema nascoste       */
/* ------------------------------------------------------------------------ */
function installOrientationShim() {
  // Nelle WebView il fullscreen HTML non serve (e su Android puo' restare appeso):
  // l'app e' gia' a tutto schermo, nascondiamo le barre di sistema noi.
  try { document.documentElement.requestFullscreen = undefined; } catch (e) {}
  const lock = async () => {
    await ScreenOrientation.lock({ orientation: 'landscape' });
    try { await SystemBars.hide(); } catch (e) {}
  };
  const unlock = async () => {
    try { await ScreenOrientation.unlock(); } catch (e) {}
    try { await SystemBars.show(); } catch (e) {}
  };
  const so = screen.orientation;
  if (so) {
    try { so.lock = lock; so.unlock = unlock; } catch (e) {}
  } else {
    try { Object.defineProperty(screen, 'orientation', { configurable: true, value: { lock, unlock, type: 'portrait-primary', angle: 0, addEventListener() {}, removeEventListener() {} } }); } catch (e) {}
  }
}

/* Colore di icone/testo della barra di stato coerente col tema dell'app */
function syncSystemBarsWithTheme() {
  const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: light)') : null;
  const apply = () => {
    const t = document.documentElement.getAttribute('data-theme');
    const light = t ? t === 'light' : !!(mq && mq.matches);
    SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => {});
  };
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  if (mq && mq.addEventListener) mq.addEventListener('change', apply);
  apply();
}

/* ------------------------------------------------------------------------ */
/* Salvataggio/condivisione file (es. export GPX)                           */
/* ------------------------------------------------------------------------ */
async function shareTextFile(fileName, text, title) {
  const safe = String(fileName).replace(/[^\w\-. ]+/g, '').trim() || 'file.txt';
  const res = await Filesystem.writeFile({ path: safe, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: title || safe, url: res.uri, dialogTitle: 'Esporta ' + safe });
}

/* ------------------------------------------------------------------------ */
/* Avvio                                                                    */
/* ------------------------------------------------------------------------ */
window.QSNative = { isNative, platform, ble: isNative ? nativeBle : null, shareTextFile, setBackgroundRec: isNative ? setBackgroundRec : null };

if (isNative) {
  document.documentElement.classList.add('native', 'native-' + platform);
  installGeolocationShim();
  installWakeLockShim();
  installOrientationShim();
  releaseStaleConnection();
  const onReady = () => { syncSystemBarsWithTheme(); setTimeout(() => SplashScreen.hide().catch(() => {}), 150); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady); else onReady();
}
