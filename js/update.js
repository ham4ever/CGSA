/* =====================================================================
 * CGSA UPDATE MANAGER — js/update.js
 *
 * Vervangt de oude "forceer reload bij install" logica (js/ronde.js) door
 * een betrouwbaar, door de gebruiker bevestigd Service Worker updatepad:
 *
 *   - Eén versie-bron: APP_VERSION hier MOET gelijk zijn aan sw.js.
 *   - Update-checks bij startup, periodiek (30 min) zolang online, bij
 *     visible worden van de tab en bij herstel van connectiviteit.
 *   - De nieuwe SW wacht ("waiting") tot de gebruiker de Nederlandse
 *     melding accepteert; accepteren stuurt SKIP_WAITING naar de worker.
 *   - Reload wordt UITGESTELD zolang er niet-gesynchroniseerd werk is:
 *       openstaande record-operaties, actieve drain/sync,
 *       "Week afsluiten" bezig, mislukte lokale persistentie.
 *   - localStorage wordt NOOIT gewist; alleen een write-probe-sleutel
 *     wordt gebruikt. Records, queues, recovery en login blijven intact.
 *   - Meerdere tabbladen coördineren via BroadcastChannel (met
 *     localStorage-fallback) en herladen alleen als elk tabblatt idle is.
 * ===================================================================== */
var CGSASwUpdate = (function () {
  'use strict';

  var APP_VERSION = '2026.12.08-9'; // keep in sync with sw.js
  var CHECK_INTERVAL_MS = 30 * 60 * 1000; // periodieke check zolang online
  var CHANNEL_NAME = 'cgsa-sw-update';
  var APPLIED_KEY = 'cgsa_sw_update_applied';
  var PROBE_KEY = 'cgsa_sw_probe';

  var _reg = null;            // ServiceWorkerRegistration
  var _waitingSW = null;      // de wachtende (nieuwe) worker
  var _notified = {};         // versie -> true: één melding per versie per tab
  var _banner = null;
  var _channel = null;
  var _timer = null;
  var _storageOk = true;      // false zodra de write-probe faalt
  var _reloading = false;     // reload-loop bescherming
  var _deferredApply = false; // gebruiker accepteerde, maar we zijn bezig

  function win() { return (typeof window !== 'undefined') ? window : {}; }

  function isOnline() {
    return (typeof navigator === 'undefined') ? true : navigator.onLine !== false;
  }

  /* ---- pure beslissingshelpers (geëxporteerd voor tests) ---- */

  function busyFlags(w) {
    w = w || win();
    return {
      pendingOps: !!(w.hasPendingOps && w.hasPendingOps()) ||
                  !!(w.pendingOps && w.pendingOps.length),
      recordSyncBusy: !!(w.recordDrainRunning || w.pendingDrainRunning || w.recordFlushAfterRemote),
      closingDay: !!w.closingDayInFlight,
      storageFailed: !_storageOk || !!w.__cgsaStorageFailed
    };
  }

  function anyBusy(w) {
    var b = busyFlags(w);
    return b.pendingOps || b.recordSyncBusy || b.closingDay || b.storageFailed;
  }

  // Mag een update nu geactiveerd/herladen worden?
  function decideActivation(w, online) {
    if (online === false) return false; // nooit onderbreken offline
    return !anyBusy(w);
  }

  // Voorkom duplicate meldingen: één prompt per versie per tab.
  function shouldNotify(version, seen) {
    return !!version && !(seen && seen[version]);
  }

  // Alleen eigen CGSA-caches opruimen; vreemde caches blijven bestaan.
  function pruneList(keys, currentCacheName) {
    return keys.filter(function (k) {
      return typeof k === 'string' && k.indexOf('cgsa-') === 0 && k !== currentCacheName;
    });
  }

  /* ---- UI ---- */

  function notifyToast(msg) {
    var w = win();
    try { if (typeof w.showToast === 'function') w.showToast(msg); } catch (e) {}
    try { console.warn('[cgsa-update]', msg); } catch (e) {}
  }

  function removeBanner() {
    if (_banner && _banner.parentNode) _banner.parentNode.removeChild(_banner);
    _banner = null;
  }

  function promptUpdate() {
    if (!shouldNotify(APP_VERSION, _notified)) return; // dedupe
    _notified[APP_VERSION] = true;
    if (typeof document === 'undefined' || _banner) return;
    var el = document.createElement('div');
    el.className = 'sw-update-banner';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML =
      '<div>' +
        '<div class="sub-title">Nieuwe versie beschikbaar</div>' +
        '<div class="sub-desc">Er is een nieuwe versie van CGSA beschikbaar. Uw gegevens blijven behouden.</div>' +
      '</div>' +
      '<div class="sw-update-actions">' +
        '<button type="button" class="later">Later</button>' +
        '<button type="button" class="apply">Nu bijwerken</button>' +
      '</div>';
    document.body.appendChild(el);
    _banner = el;
    el.querySelector('.later').addEventListener('click', removeBanner);
    el.querySelector('.apply').addEventListener('click', requestApply);
    broadcast({ type: 'update-available', version: APP_VERSION });
  }

  /* ---- update toepassen ---- */

  function requestApply() {
    if (!decideActivation(win(), isOnline())) {
      _deferredApply = true;
      notifyToast('⚠️ Update uitgesteld – er zijn nog wijzigingen die niet gesynchroniseerd zijn.');
      return;
    }
    removeBanner();
    if (_waitingSW) {
      try { _waitingSW.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
    }
    broadcast({ type: 'update-applying', version: APP_VERSION });
    try { localStorage.setItem(APPLIED_KEY, APP_VERSION + ':' + Date.now()); } catch (e) {}
  }

  // controllerchange: de nieuwe worker is actief. Herlaad alleen als dit
  // tabblatt idle is; anders uitstellen tot alles gesynchroniseerd is.
  function onControllerChange() {
    if (_reloading) return; // geen reload-loops
    if (decideActivation(win(), isOnline())) {
      _reloading = true;
      try { location.reload(); } catch (e) {}
    } else {
      _deferredApply = true;
    }
  }

  // Probeer een uitgestelde apply/reload opnieuw zodra we idle zijn.
  function retryDeferred() {
    if (!_deferredApply) return;
    if (!decideActivation(win(), isOnline())) return;
    _deferredApply = false;
    if (_waitingSW) { requestApply(); return; }
    if (!_reloading) { _reloading = true; try { location.reload(); } catch (e) {} }
  }

  /* ---- detectie & timing ---- */

  function checkForUpdates() {
    if (!_reg) return;
    try { if (_reg.update) _reg.update().catch(function () {}); } catch (e) {}
  }

  function attachReg(reg) {
    reg.addEventListener('updatefound', function () {
      var nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', function () {
        // Alleen melden als er al een controller is (eerste installatie
        // mag niet herladen: er is dan nog geen werk om te beschermen).
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          _waitingSW = nw;
          promptUpdate();
        }
      });
    });
  }

  function onVisibility() {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    checkForUpdates();
    retryDeferred();
  }

  function onOnline() {
    checkForUpdates();
    retryDeferred();
  }

  function scheduleChecks() {
    if (typeof setInterval === 'undefined' || _timer) return;
    _timer = setInterval(function () {
      if (!isOnline()) return;
      checkForUpdates();
      retryDeferred();
    }, CHECK_INTERVAL_MS);
  }

  /* ---- tab-coördinatie ---- */

  function broadcast(msg) {
    try { if (_channel) _channel.postMessage(msg); } catch (e) {}
  }

  function setupCrossTab() {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        _channel = new BroadcastChannel(CHANNEL_NAME);
        _channel.onmessage = onCross;
      }
    } catch (e) {}
    // Fallback: storage-event (werkte ook zonder BroadcastChannel).
    try {
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('storage', function (ev) {
          if (ev.key === APPLIED_KEY && ev.newValue) onCross({ data: { type: 'update-applying' } });
        });
      }
    } catch (e) {}
  }

  function onCross(msg) {
    var t = msg && msg.data && msg.data.type;
    if (t === 'update-applying' || t === 'update-available') retryDeferred();
  }

  /* ---- opstart ---- */

  function probeStorage() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(PROBE_KEY, '1');
      localStorage.removeItem(PROBE_KEY);
      _storageOk = true;
    } catch (e) {
      _storageOk = false; // vereiste lokale persistentie is falen → geen reload
    }
  }

  function showVersion() {
    try {
      var el = (typeof document !== 'undefined') ? document.getElementById('appVersionText') : null;
      if (el) el.textContent = 'v' + APP_VERSION;
    } catch (e) {}
  }

  function init() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    showVersion();
    probeStorage();
    try { navigator.serviceWorker.addEventListener('controllerchange', onControllerChange); } catch (e) {}
    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      _reg = reg;
      attachReg(reg);
      if (reg.waiting) { _waitingSW = reg.waiting; promptUpdate(); }
      if (reg.installing && reg.installing.state === 'installed' && navigator.serviceWorker.controller) {
        _waitingSW = reg.installing; promptUpdate();
      }
      checkForUpdates();
    }).catch(function (err) {
      console.warn('[cgsa-update] SW-registratie mislukt:', err);
    });
    setupCrossTab();
    scheduleChecks();
    try {
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
      if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
    } catch (e) {}
  }

  // Test-export (Node): expose pure decision helpers for unit tests.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      APP_VERSION: APP_VERSION,
      CHECK_INTERVAL_MS: CHECK_INTERVAL_MS,
      busyFlags: busyFlags,
      anyBusy: anyBusy,
      decideActivation: decideActivation,
      shouldNotify: shouldNotify,
      pruneList: pruneList
    };
  }

  return {
    init: init,
    APP_VERSION: APP_VERSION,
    CHECK_INTERVAL_MS: CHECK_INTERVAL_MS
  };
})();
