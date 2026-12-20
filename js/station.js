/* --- CGSA STATION STATE & METHODS --- */
var stationState = {
  entries: [], // Array of active batch objects
  roomStates: {}, // cached map for fast lookup / compatibility
  archive: [],
  activeView: 'overzicht'
};

function loadStationState(){
  try {
    var s = localStorage.getItem('wasstraat1');
    if(s){
      var p = JSON.parse(s);
      if(Array.isArray(p.entries)){
        stationState.entries = p.entries;
      } else if(p.roomStates && typeof p.roomStates === 'object'){
        // Migrate legacy roomStates into entries array
        stationState.entries = [];
        Object.keys(p.roomStates).forEach(function(code){
          var rs = p.roomStates[code];
          if(rs && (rs.received || rs.processed || (rs.history && rs.history.length))){
            stationState.entries.push({
              id: 'b_' + code.replace(/\./g, '') + '_' + Date.now() + '_' + Math.floor(Math.random()*1000),
              code: code,
              source: rs.pickedUp ? 'ronde' : 'station',
              pickedUp: !!rs.pickedUp,
              pickedUpAt: rs.pickedUpAt || '',
              pickedUpBy: rs.pickedUpBy || '',
              received: true,
              receivedAt: rs.receivedAt || '',
              receivedBy: rs.receivedBy || '',
              processed: !!rs.processed,
              processedAt: rs.processedAt || '',
              processedBy: rs.processedBy || '',
              inSterilization: !!rs.inSterilization,
              sterilizationMethod: rs.sterilizationMethod || '',
              sterilizationStartedAt: rs.sterilizationStartedAt || '',
              sterilizationStartedBy: rs.sterilizationStartedBy || '',
              history: rs.history || []
            });
          }
        });
      } else {
        stationState.entries = [];
      }
      if(p.activeView) stationState.activeView = p.activeView;
      if(p.archive && Array.isArray(p.archive)) stationState.archive = p.archive;

      // Auto-sanitize: non-sterile rooms must NEVER be inSterilization
      var didSanitize = false;
      (stationState.entries || []).forEach(function(b){
        if(b.inSterilization){
          var room = getRoomLookup(b.code);
          if(isNietSteriel(room.sterile)){
            b.inSterilization = false;
            b.sterilizationMethod = '';
            b.processed = true;
            if(!b.processedAt) b.processedAt = b.sterilizationStartedAt || new Date().toISOString();
            didSanitize = true;
          }
        }
      });
      if(didSanitize) saveStationState(true);
    }
  } catch(e){
    console.error('loadStationState error:', e);
  }
}

function saveStationState(skipCloud){
  var ok = false;
  try {
    // Keep stationState.roomStates updated as map of latest state per room for backward compatibility
    var rsMap = {};
    (stationState.entries || []).forEach(function(entry){
      rsMap[entry.code] = entry;
    });
    stationState.roomStates = rsMap;

    localStorage.setItem('wasstraat1', JSON.stringify({
      entries: stationState.entries || [],
      roomStates: rsMap,
      activeView: stationState.activeView,
      archive: stationState.archive || []
    }));
    ok = true;
  } catch(e){
    // Never swallow the failure silently: callers rely on the return value to
    // decide whether the state is actually durable.
    console.error('saveStationState: localStorage write failed:', e);
    ok = false;
  }
  if(ok && !skipCloud && typeof pushCloudSync === 'function') pushCloudSync();
  return ok;
}

/* --- PHASE 2: record-operation bridge for basic Station mutations --------
 * While RECORD_SYNC_ACTIVE is false, stationRecordBridgeActive() is false,
 * enqueueStationRecordOp() returns null and every migrated handler below
 * runs its exact legacy path (local mutation + saveStationState()). Only
 * once the engine is activated does a single record op get written — never
 * both a legacy snapshot write and a record op for the same action. */
function stationRecordBridgeActive(){
  return (typeof RECORD_SYNC_ACTIVE !== 'undefined') && RECORD_SYNC_ACTIVE === true;
}

// Builds the versioned op (fresh op id, original actor, day generation and
// timestamp captured at mutation time) and enqueues it. Returns the queued
// op, or null when the engine is inactive / the enqueue was refused.
function enqueueStationRecordOp(type, payload, opts){
  var op = buildRecordOp(type, payload, opts || {});
  return enqueueRecordOp(op);
}

function addStationBatch(code, source, user){
  // Guest is read-only: no new station entries.
  if(guardAction()) return null;
  if(!stationState.entries) stationState.entries = [];
  var actingUser = user || currentUser || 'Guest';
  var now = new Date().toISOString();
  var batchId = 'b_' + code.replace(/\./g, '') + '_' + Date.now() + '_' + Math.floor(Math.random()*1000);
  var isRonde = (source === 'ronde');
  var actionName = isRonde ? 'Opgehaald' : 'Ontvangen';

  var newBatch = {
    id: batchId,
    code: code,
    source: source || 'station', // 'ronde' or 'station'
    intakeAt: now,
    received: !isRonde,
    receivedAt: !isRonde ? now : '',
    receivedBy: !isRonde ? actingUser : '',
    pickedUp: isRonde,
    pickedUpAt: isRonde ? now : '',
    pickedUpBy: isRonde ? actingUser : '',
    wasmachine: '',
    wasmachineAt: '',
    wasmachineBy: '',
    droogkast: '',
    droogkastAt: '',
    droogkastBy: '',
    processed: false,
    processedAt: '',
    processedBy: '',
    inSterilization: false,
    sterilizationMethod: '',
    sterilizationStartedAt: '',
    sterilizationStartedBy: '',
    returned: false,
    returnedAt: '',
    returnedBy: '',
    history: [
      { action: actionName, time: now, user: actingUser }
    ]
  };

  // Phase 4 complete: all intake paths (including source 'ronde') go through
  // the record-op engine. The temporary Phase 2 legacy exception for
  // source 'ronde' is removed. Ronde pickups use ronde.pickup via
  // rondePickupRecord(); addStationBatch(source='ronde') now also produces a
  // batch.create record op when the engine is active.
  if(stationRecordBridgeActive()){
    var createOpId = newOpId('rec');
    var createRecord = {};
    Object.keys(newBatch).forEach(function(k){ if(k !== 'history') createRecord[k] = newBatch[k]; });
    createRecord.history = [];  // history travels as historyEvent, never twice
    var createOp = enqueueStationRecordOp('batch.create', {
      id: newBatch.id,
      record: createRecord,
      historyEvent: { action: actionName, time: now, user: actingUser, eventId: createOpId + ':h' }
    }, { opId: createOpId, actor: actingUser, generation: currentDayGeneration() });
    if(createOp){
      // Optimistic local copy for immediate UI; the durable write is the
      // record queue. NO saveStationState(): no legacy snapshot write for
      // an action already covered by a record op. The drain reconciles
      // state from the server. Phase 5A.2: the mirror's intake history event
      // carries the SAME eventId/actor/timestamp as the committed historyEvent.
      if(newBatch.history[0]) newBatch.history[0].eventId = createOpId + ':h';
      // The standalone commit inside enqueueRecordOp already wrote this record
      // into stationState.entries. Only mirror optimistically when no durable
      // local commit happened, otherwise the batch appears twice.
      if(recordOpNeedsMirror(createOp)) stationState.entries.push(newBatch);
      updateStationBadge();
      return newBatch;
    }
    // Phase 5A.3: a refused enqueue while the engine is active must NEVER
    // fall back to the legacy snapshot path (that would split the protocol).
    // Report loudly; nothing is written and no success is claimed.
    try { showToast('Toevoegen aan CGSA-Tracker mislukt – wijziging NIET opgeslagen. Probeer opnieuw.'); } catch(e){}
    return null;
  }
  stationState.entries.push(newBatch);
  saveStationState();
  updateStationBadge();
  return newBatch;
}

function removeStationBatch(id){
  // Guest is read-only: no removal of station entries.
  if(guardAction()) return;
  if(!stationState.entries) return;
  if(stationRecordBridgeActive()){
    // batch.delete targets exactly this id; every other batch is untouched.
    var deleteOp = enqueueStationRecordOp('batch.delete', { id: id }, {
      generation: currentDayGeneration()
    });
    if(deleteOp){
      // A standalone commit already removed the record from the durable
      // local state; the optimistic filter runs only when the engine did
      // not apply the op (recordOpNeedsMirror contract).
      if(recordOpNeedsMirror(deleteOp)){
        stationState.entries = stationState.entries.filter(function(b){ return b.id !== id; });
      }
      updateStationBadge();
      return; // record queue is the durable write; no legacy snapshot push
    }
    // Phase 5A.3: refused enqueue while active never falls back to the legacy
    // snapshot path. Report loudly; nothing is written.
    try { showToast('Verwijderen mislukt – wijziging NIET opgeslagen. Probeer opnieuw.'); } catch(e){}
    return;
  }
  stationState.entries = stationState.entries.filter(function(b){ return b.id !== id; });
  saveStationState();
  updateStationBadge();
}

// Single local note mutation shared by the legacy and record paths, so the
// visible behaviour (fields + history event) is identical in both modes.
function applyBatchNoteLocal(b, cleanText, nowIso, historyEventId){
  if(!b.history) b.history = [];
  // historyEventId (Phase 5A.2): the optimistic mirror uses the SAME event
  // identity/actor/timestamp as the queued batch.note historyEvent, so a
  // replay/reconnect can never duplicate the committed note history event.
  function pushNoteEvent(action){
    var ev = { action: action, time: nowIso, user: currentUser };
    if(historyEventId) ev.eventId = historyEventId;
    b.history.push(ev);
  }
  // Phase 5A.2: batch.note bumps the committed record rev by 1; the mirror
  // must match so subsequent rev-bearing ops (e.g. restore) stay correct.
  b.rev = (typeof b.rev === 'number' ? b.rev : 1) + 1;
  if(cleanText){
    b.note = cleanText;
    b.noteBy = currentUser;
    b.noteAt = nowIso;
    pushNoteEvent('Notitie: ' + cleanText);
  } else {
    delete b.note;
    delete b.noteBy;
    delete b.noteAt;
    pushNoteEvent('Notitie verwijderd');
  }
}

/* --- PHASE 3A: shared workflow command runner -------------------------------
 * Every workflow mutation (wasmachine/droogkast placement & removal, machine-
 * to-machine transitions, sterilization start/complete/cancel, processing and
 * reopen) runs through this ONE helper, so both modes share the exact same
 * field patch, history events and preconditions:
 *   - RECORD_SYNC_ACTIVE === false: unchanged legacy behaviour — local
 *     mutation + saveStationState() snapshot write.
 *   - Engine active: ONE batch.command (single id) or batch.commandBulk
 *     (several ids) is queued. Field preconditions are captured from the LIVE
 *     record BEFORE any mutation (workflow-stage fields, not just modified
 *     ones), history travels as deduplicated historyEvents, and an optimistic
 *     local mirror is applied WITHOUT saveStationState() — the record queue is
 *     the only durable write; there is NEVER a legacy snapshot fallback while
 *     the engine is active (a refused enqueue aborts the mutation loudly).
 * Only workflow-stage fields are patched: note/noteBy/noteAt are never part of
 * any command, so independent note changes survive every workflow op. */
function runStationCommand(cfg){
  // cfg: { command, ids, view, build(b, now) -> { fields, historyEvents, preconditions } | null }
  // ONE shared runner for every Phase 3A workflow mutation:
  //  - legacy mode: unchanged behaviour (local mutation + saveStationState()).
  //  - engine active: ONE batch.command / batch.commandBulk op with preconditions
  //    captured from the LIVE record before mutation, deduplicated historyEvents,
  //    optimistic local mirror and NO legacy snapshot write.
  if(guardAction()) return { applied: 0, refused: (cfg.ids || []).length, reason: 'guest' };
  var now = new Date().toISOString();
  var batches = [];
  (cfg.ids || []).forEach(function(id){
    var b = getStationBatchById(id);
    if(b) batches.push(b);
  });
  if(!batches.length) return { applied: 0, refused: (cfg.ids || []).length, reason: 'not-found' };

  var perId = {};
  batches.forEach(function(b){
    var step = cfg.build(b, now);
    if(!step) return;
    var seen = {}; var events = [];
    (step.historyEvents || []).forEach(function(e){
      if(!e || !e.eventId || seen[e.eventId]) return;   // dedupe multiple events
      seen[e.eventId] = true;
      events.push(e);
    });
    perId[b.id] = {
      fields: step.fields || {},
      historyEvents: events,
      preconditions: step.preconditions || null
    };
  });

  var ids = Object.keys(perId);
  if(RECORD_SYNC_ACTIVE){
    // Engine active: queue the record op(s) FIRST. NEVER a legacy snapshot
    // write, and NEVER an optimistic mutation without a recoverable op: if
    // the enqueue is refused nothing is mirrored and no success is reported.
    var queuedOp = null;
    var queued = false;
    if(ids.length === 1){
      var p = perId[ids[0]];
      p.id = ids[0];
      p.command = cfg.command;
      queuedOp = enqueueStationRecordOp('batch.command', p, { opId: newOpId('rec'), actor: currentUser, generation: currentDayGeneration() });
      queued = !!queuedOp;
    } else if(ids.length > 1){
      queuedOp = enqueueStationRecordOp('batch.commandBulk', { command: cfg.command, ids: ids, perId: perId }, { opId: newOpId('rec'), actor: currentUser, generation: currentDayGeneration() });
      queued = !!queuedOp;
    }
    if(!queued){
      try { showToast('Opslaan in de wachtrij mislukt – wijziging NIET verwerkt. Probeer opnieuw.'); } catch(e){}
      return { applied: 0, refused: batches.length, reason: 'enqueue-refused' };
    }
    // Optimistic local mirror only after a successful durable enqueue, and
    // only when the standalone engine did NOT already commit the op
    // (recordOpNeedsMirror contract). Records are re-resolved BY ID first:
    // the standalone commit replaces stationState.entries/archive and
    // detaches every pre-enqueue reference, so mirroring onto the captured
    // objects would write to orphans the UI never reads.
    var applied = 0;
    ids.forEach(function(id){
      var b = getStationBatchById(id);
      var step = perId[id];
      if(!b || !step) return;
      applied++;
      if(!recordOpNeedsMirror(queuedOp)) return; // engine already committed locally
      var f = step.fields || {};
      Object.keys(f).forEach(function(k){ b[k] = f[k]; });
    });
    updateStationBadge();
    if(cfg.view === 'machines') renderStationMachines(); else renderStationOverzicht();
    return { applied: applied, refused: batches.length - applied };
  }

  // Legacy mode: same field patch, history pushed on the local record, then
  // the snapshot write. No record op is ever enqueued while the engine is off.
  batches.forEach(function(b){
    var step = perId[b.id];
    if(!step) return;
    var f = step.fields || {};
    Object.keys(f).forEach(function(k){ b[k] = f[k]; });
    step.historyEvents.forEach(function(e){
      b.history.push({ action: e.action, time: e.time || now, user: e.user || currentUser });
    });
  });
  saveStationState();
  updateStationBadge();
  if(cfg.view === 'machines') renderStationMachines(); else renderStationOverzicht();
  return { applied: ids.length, refused: batches.length - ids.length };
}

// Local mirror used by BOTH modes so optimistic state matches the server:
// workflow fields only (notes untouched) + deduplicated history events.
function applyStationCommandFields(b, fields, historyEvents, nowIso){
  Object.keys(fields || {}).forEach(function(k){ b[k] = fields[k]; });
  // Phase 5A.2: the optimistic mirror must track the rev the engine commits
  // (batch.command bumps the record rev by 1) so later baseRev-bearing ops
  // (archive/restore, archive.setField) never self-conflict on a stale rev.
  b.rev = (typeof b.rev === 'number' ? b.rev : 1) + 1;
  if(!b.history) b.history = [];
  (historyEvents || []).forEach(function(ev){
    if(!ev) return;
    var evtId = ev.eventId || '';
    if(evtId && b.history.some(function(h){ return h && h.eventId === evtId; })) return;
    b.history.push({ action: ev.action || '', time: ev.time || nowIso, user: ev.user || '', eventId: evtId });
  });
}

/* --- PHASE 3B: returning / archive mutations ------------------------------
 * Every Station returning/archive mutation runs through these helpers, so both
 * modes share the exact same field patch, history events and preconditions:
 *   - RECORD_SYNC_ACTIVE === false: unchanged legacy behaviour — local
 *     mutation + saveStationState() snapshot write.
 *   - Engine active: ONE record op is queued (batch.archive / batch.command /
 *     batch.unarchive / archive.setField / batch.archiveBulk) with preconditions
 *     captured from the LIVE record, an optimistic local mirror and NO legacy
 *     snapshot write. The engine moves entry <-> archive atomically: a batch is
 *     never duplicated across entries and archive, and stale ops can never
 *     resurrect an archived batch. */
function getStationArchiveItemById(id){
  if(!stationState.archive) stationState.archive = [];
  return stationState.archive.find(function(a){ return a.id === id; });
}

// Curated archive item shared by the legacy and the optimistic record mirror so
// both modes produce an identical archive record (fields + history).
// historyAction === null pushes no extra history event (bulk archive).
function buildArchItemFromBatch(b, now, returned, historyAction, historyEventId){
  var room = getRoomLookup(b.code);
  var item = {
    id: b.id,
    code: b.code,
    area: (room && room.area) || b.area || '',
    sterile: (room && room.sterile) || b.sterile || '',
    sterilizationMethod: b.sterilizationMethod || '',
    sterilizationStartedAt: b.sterilizationStartedAt || '',
    sterilizationStartedBy: b.sterilizationStartedBy || '',
    source: b.source || 'station',
    history: b.history ? b.history.slice() : [],
    pickedUpAt: b.pickedUpAt || '',
    pickedUpBy: b.pickedUpBy || '',
    receivedAt: b.receivedAt || '',
    receivedBy: b.receivedBy || '',
    wasmachine: b.wasmachine || '',
    wasmachineAt: b.wasmachineAt || '',
    wasmachineBy: b.wasmachineBy || '',
    droogkast: b.droogkast || '',
    droogkastAt: b.droogkastAt || '',
    droogkastBy: b.droogkastBy || '',
    inProgressAt: b.inProgressAt || '',
    inProgressBy: b.inProgressBy || '',
    processedAt: b.processedAt || '',
    processedBy: b.processedBy || '',
    returned: !!returned,
    returnedAt: returned ? now : (b.returnedAt || ''),
    returnedBy: returned ? currentUser : (b.returnedBy || ''),
    archivedAt: now,
    archivedBy: currentUser
  };
  if(historyAction){
    // eventId links the optimistic mirror event to the committed record op's
    // historyEvent so replay/reconnect can never duplicate it (Phase 5A.2).
    var mirrorEvent = { action: historyAction, time: now, user: currentUser };
    if(historyEventId) mirrorEvent.eventId = historyEventId;
    item.history.push(mirrorEvent);
  }
  return item;
}

// Field patch for batch.archive / batch.archiveBulk: everything the engine
// must stamp onto the cloned entry record (identity + history are engine-managed).
function archiveFieldsFromItem(item){
  var f = {};
  Object.keys(item || {}).forEach(function(k){
    if(k === 'id' || k === 'code' || k === 'history') return;
    f[k] = item[k];
  });
  return f;
}

function returnStationBatch(b){
  if(guardAction()) return;
  var now = new Date().toISOString();
  if(!b.history) b.history = [];
  if(!stationRecordBridgeActive()){
    var archItem = buildArchItemFromBatch(b, now, true, 'Teruggebracht');
    if(!stationState.archive) stationState.archive = [];
    stationState.archive.push(archItem);
    stationState.entries = (stationState.entries || []).filter(function(x){ return x.id !== b.id; });
    haptic('on');
    saveStationState();
    updateStationBadge();
    renderStationOverzicht();
    if(stationState.activeView === 'archief') renderStationArchief();
    showToast(fmtCode(b.code) + ' teruggebracht en verplaatst naar Archief');
    return;
  }
  var fields = archiveFieldsFromItem(buildArchItemFromBatch(b, now, true, null));
  var returnEventId = newOpId('rec') + ':return';
  var retOp = enqueueStationRecordOp('batch.archive', {
    id: b.id,
    fields: fields,
    historyEvent: { action: 'Teruggebracht', time: now, user: currentUser, eventId: returnEventId }
  }, { actor: currentUser, generation: currentDayGeneration() });
  if(!retOp){
    // Engine active but enqueue refused: abort loudly; never fall back to a
    // legacy snapshot write (that could duplicate the move).
    showToast('Terugbrengen mislukt – probeer opnieuw.');
    return;
  }
  // Optimistic local mirror: the record queue is the only durable write.
  // Same event identity/time/user as the committed op (Phase 5A.2), and the
  // mirror rev matches the rev the engine commits (entry rev + 1) so a later
  // restore of this item can never self-conflict on a missing/stale rev.
  // A standalone commit already moved the batch durably, so the mirror runs
  // only when the engine did not apply the op (recordOpNeedsMirror).
  if(recordOpNeedsMirror(retOp)){
    var mirror = buildArchItemFromBatch(b, now, true, 'Teruggebracht', returnEventId);
    mirror.rev = (typeof b.rev === 'number' ? b.rev : 1) + 1;
    if(!stationState.archive) stationState.archive = [];
    stationState.archive.push(mirror);
    stationState.entries = (stationState.entries || []).filter(function(x){ return x.id !== b.id; });
  }
  haptic('on');
  updateStationBadge();
  renderStationOverzicht();
  if(stationState.activeView === 'archief') renderStationArchief();
  showToast(fmtCode(b.code) + ' teruggebracht en verplaatst naar Archief');
}

function undoReturnStationBatch(b){
  if(guardAction()) return;
  var now = new Date().toISOString();
  if(!b.history) b.history = [];
  if(!stationRecordBridgeActive()){
    b.returned = false;
    b.returnedAt = '';
    b.returnedBy = '';
    b.history.push({ action: 'Terugbrengen ongedaan', time: now, user: currentUser });
    haptic('off');
    saveStationState();
    updateStationBadge();
    renderStationOverzicht(b.id);
    showToast(fmtCode(b.code) + ': terugbrengen ongedaan gemaakt');
    return;
  }
  var res = runStationCommand({
    command: 'undo-return',
    ids: [b.id],
    view: 'overzicht',
    build: function(b, now){
      return {
        fields: { returned: false, returnedAt: '', returnedBy: '' },
        historyEvents: [{ action: 'Terugbrengen ongedaan', time: now, user: currentUser, eventId: newOpId('rec') + ':undoret' }],
        preconditions: { returned: true }
      };
    }
  });
  if(res.applied){
    haptic('off');
    renderStationOverzicht(b.id);
    showToast(fmtCode(b.code) + ': terugbrengen ongedaan gemaakt');
  }
}

function markArchivedReturned(id){
  var item = getStationArchiveItemById(id);
  if(!item) return;
  var now = new Date().toISOString();
  if(!item.history) item.history = [];
  if(!stationRecordBridgeActive()){
    item.returned = true;
    item.returnedAt = now;
    item.returnedBy = currentUser;
    item.history.push({ action: 'Teruggebracht', time: now, user: currentUser });
    haptic('on');
    saveStationState();
    renderStationArchief();
    showToast(fmtCode(item.code) + ' gemarkeerd als teruggebracht door ' + currentUser);
    return;
  }
  var op = enqueueStationRecordOp('archive.setField', {
    id: id,
    fields: { returned: true, returnedAt: now, returnedBy: currentUser },
    historyEvent: { action: 'Teruggebracht', time: now, user: currentUser, eventId: newOpId('rec') + ':archret' }
  }, { actor: currentUser, generation: currentDayGeneration() });
  if(!op){ showToast('Bijwerken mislukt – probeer opnieuw.'); return; }
  // A standalone commit already applied the change to the durable state;
  // mirror optimistically only when the engine did not apply the op.
  if(recordOpNeedsMirror(op)){
    item.returned = true;
    item.returnedAt = now;
    item.returnedBy = currentUser;
    item.history.push({ action: 'Teruggebracht', time: now, user: currentUser });
  }
  haptic('on');
  renderStationArchief();
  showToast(fmtCode(item.code) + ' gemarkeerd als teruggebracht door ' + currentUser);
}

function restoreArchivedBatch(id){
  var item = getStationArchiveItemById(id);
  if(!item) return;
  var now = new Date().toISOString();
  if(!item.history) item.history = [];
  if(!stationRecordBridgeActive()){
    var idx = (stationState.archive || []).findIndex(function(a){ return a.id === id; });
    if(idx === -1) return;
    var moved = stationState.archive.splice(idx, 1)[0];
    moved.returned = false;
    moved.returnedAt = '';
    moved.returnedBy = '';
    moved.history.push({ action: 'Heropend vanuit archief', time: now, user: currentUser });
    if(!stationState.entries) stationState.entries = [];
    stationState.entries.push(moved);
    haptic('off');
    saveStationState();
    updateStationBadge();
    renderStationArchief();
    renderStationOverzicht();
    showToast(fmtCode(moved.code) + ' heropend en teruggezet naar Overzicht');
    return;
  }
  var restoreEventId = newOpId('rec') + ':restore';
  var op = enqueueStationRecordOp('batch.unarchive', {
    id: id,
    baseRev: (typeof item.rev === 'number') ? item.rev : 1,
    fields: { returned: false, returnedAt: '', returnedBy: '' },
    historyEvent: { action: 'Heropend vanuit archief', time: now, user: currentUser, eventId: restoreEventId }
  }, { actor: currentUser, generation: currentDayGeneration() });
  if(!op){ showToast('Heropenen mislukt – probeer opnieuw.'); return; }
  // A standalone commit already moved the item back durably; mirror
  // optimistically only when the engine did not apply the op.
  if(recordOpNeedsMirror(op)){
    var aidx = (stationState.archive || []).findIndex(function(a){ return a.id === id; });
    if(aidx !== -1) stationState.archive.splice(aidx, 1);
    item.returned = false;
    item.returnedAt = '';
    item.returnedBy = '';
    // Mirror the committed rev bump (unarchive bumps the entry rev by 1) and
    // reuse the SAME event identity as the op's historyEvent.
    item.rev = (typeof item.rev === 'number' ? item.rev : 1) + 1;
    item.history.push({ action: 'Heropend vanuit archief', time: now, user: currentUser, eventId: restoreEventId });
    if(!stationState.entries) stationState.entries = [];
    stationState.entries.push(item);
  }
  haptic('off');
  updateStationBadge();
  renderStationArchief();
  renderStationOverzicht();
  showToast(fmtCode(item.code) + ' heropend en teruggezet naar Overzicht');
}

function getStationBatchById(id){
  if(!stationState.entries) stationState.entries = [];
  return stationState.entries.find(function(b){ return b.id === id; });
}

function getActiveStationBatchesForRoom(code){
  if(!stationState.entries) return [];
  return stationState.entries.filter(function(b){ return b.code === code; });
}

// Phase 5B: per-render room-code index over active station batches. Built fresh
// on every render so it can never go stale. Identical semantics to
// getActiveStationBatchesForRoom(): strict code equality (Map keys compare by
// SameValueZero, including undefined; batches keep their original entries
// order), empty result when there are no entries.
function buildStationBatchIndexByRoom(){
  var index = new Map();
  var entries = stationState.entries || [];
  for(var i = 0; i < entries.length; i++){
    var b = entries[i];
    var list = index.get(b.code);
    if(!list){ list = []; index.set(b.code, list); }
    list.push(b);
  }
  return index;
}

function getStationRoomState(code){
  var batches = getActiveStationBatchesForRoom(code);
  if(batches.length > 0){
    return batches[batches.length - 1];
  }
  return null; // Caller must handle null — do NOT auto-create a batch here
}

function peekStationRoomState(code){
  var batches = getActiveStationBatchesForRoom(code);
  if(batches.length > 0){
    return batches[batches.length - 1];
  }
  return { received: false, processed: false, history: [] };
}

function renderRoomHistoryHtml(s){
  if(s.history && s.history.length){
    return s.history
      .filter(function(ev){ return ev.action !== 'Archief'; })
      .map(function(ev){
        var userStr = ev.user ? ' <span style="font-weight:700;color:var(--c-text);">(' + escapeHtml(ev.user) + ')</span>' : '';
        return '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">' + escapeHtml(ev.action) + ':</span><span>' + fmtDateTime(ev.time) + userStr + '</span></div>';
      }).join('');
  }
  var out = '';
  if(s.source === 'ronde' || s.pickedUpAt){
    var puUser = s.pickedUpBy ? ' <span style="font-weight:700;color:var(--c-text);">('+escapeHtml(s.pickedUpBy)+')</span>' : '';
    out += '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">Opgehaald:</span><span>' + fmtDateTime(s.pickedUpAt || s.receivedAt) + puUser + '</span></div>';
  } else if(s.receivedAt){
    var rUser = s.receivedBy ? ' <span style="font-weight:700;color:var(--c-text);">('+escapeHtml(s.receivedBy)+')</span>' : '';
    out += '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">Ontvangen:</span><span>' + fmtDateTime(s.receivedAt) + rUser + '</span></div>';
  }
  if(s.wasmachineAt){
    var wmUser = s.wasmachineBy ? ' <span style="font-weight:700;color:var(--c-text);">('+escapeHtml(s.wasmachineBy)+')</span>' : '';
    out += '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">' + escapeHtml(s.wasmachine || 'In Wasmachine') + ':</span><span>' + fmtDateTime(s.wasmachineAt) + wmUser + '</span></div>';
  }
  if(s.droogkastAt){
    var dkUser = s.droogkastBy ? ' <span style="font-weight:700;color:var(--c-text);">('+escapeHtml(s.droogkastBy)+')</span>' : '';
    out += '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">' + escapeHtml(s.droogkast || 'In Droogkast') + ':</span><span>' + fmtDateTime(s.droogkastAt) + dkUser + '</span></div>';
  }
  if(s.inSterilization && !s.processed){
    var sUser = s.sterilizationStartedBy ? ' <span style="font-weight:700;color:var(--c-text);">('+escapeHtml(s.sterilizationStartedBy)+')</span>' : '';
    var sMethod = s.sterilizationMethod || 'Sterilisator';
    out += '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">In ' + escapeHtml(sMethod) + ':</span><span>' + fmtDateTime(s.sterilizationStartedAt) + sUser + '</span></div>';
  }
  if(s.processedAt){
    var pUser = s.processedBy ? ' <span style="font-weight:700;color:var(--c-text);">('+escapeHtml(s.processedBy)+')</span>' : '';
    var pAct = (s.sterilizationMethod && s.sterilizationMethod !== 'Direct') ? ('Gesteriliseerd (' + escapeHtml(s.sterilizationMethod) + ')') : 'Verwerkt';
    out += '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">' + pAct + ':</span><span>' + fmtDateTime(s.processedAt) + pUser + '</span></div>';
  }
  if(s.returnedAt){
    var retUser = s.returnedBy ? ' <span style="font-weight:700;color:var(--c-text);">('+escapeHtml(s.returnedBy)+')</span>' : '';
    out += '<div><span style="min-width:78px;display:inline-block;margin-right:6px;">Teruggebracht:</span><span>' + fmtDateTime(s.returnedAt) + retUser + '</span></div>';
  }
  return out;
}

function switchStationView(viewId){
  if(viewId !== 'overzicht') exitMultiSelectMode();
  stationState.activeView = viewId;
  saveStationState(true);
  document.querySelectorAll('.view').forEach(function(el){ el.classList.remove('active'); });
  var target = document.getElementById('view-station-' + viewId);
  if(target) target.classList.add('active');

  document.querySelectorAll('#bottomNavStation .nav-item').forEach(function(b){
    b.classList.toggle('active', b.dataset.stationView === viewId);
  });

  if(viewId === 'overzicht') renderStationOverzicht();
  else if(viewId === 'machines') renderStationMachines();
  else if(viewId === 'kamers') renderStationKamers();
  else if(viewId === 'zoeken'){
    var sInp = document.getElementById('stationSearchInput');
    if(sInp) focusSearchInput(sInp);
    doStationSearch();
  }
  else if(viewId === 'archief') renderStationArchief();
}

document.querySelectorAll('#bottomNavStation .nav-item').forEach(function(b){
  b.addEventListener('click', function(){
    var view = this.dataset.stationView;
    switchStationView(view);
    if(view === 'zoeken'){
      var sInp = document.getElementById('stationSearchInput');
      if(sInp) focusSearchInput(sInp);
    }
  });
});

var activeSterilizeBatchId = null;
var activeSterilizeRoomCode = null;
var activeSterilizeDrying = null;

function openSterilizeModal(batchId, code, room, drying){
  if(guardAction()) return;
  activeSterilizeBatchId = batchId;
  activeSterilizeRoomCode = code;
  activeSterilizeDrying = drying || null;
  var modal = document.getElementById('sterilizeModal');
  var sub = document.getElementById('sterilizeModalSub');
  var rule = document.getElementById('sterilizeModalRule');
  if(sub){
    if(Array.isArray(batchId) && batchId.length > 1){
      sub.textContent = batchId.length + ' kamers geselecteerd';
    } else {
      sub.textContent = 'Kamer ' + fmtCode(code) + ' (' + ((room && room.area) || '') + ')';
    }
  }
  if(rule) rule.textContent = 'Eis: ' + ((room && room.sterile) || '-');
  if(modal) modal.classList.add('open');
}

function closeSterilizeModal(){
  activeSterilizeBatchId = null;
  activeSterilizeRoomCode = null;
  activeSterilizeDrying = null;
  var modal = document.getElementById('sterilizeModal');
  if(modal) modal.classList.remove('open');
}

function chooseSterilizationMethod(method){
  // Guest is read-only: no sterilization state changes.
  if(guardAction()) return;
  var targetIds = [];
  if(Array.isArray(activeSterilizeBatchId)){
    targetIds = activeSterilizeBatchId.slice();
  } else if(activeSterilizeBatchId){
    targetIds = [activeSterilizeBatchId];
  } else if(activeSterilizeRoomCode){
    var bRoom = getStationRoomState(activeSterilizeRoomCode);
    if(bRoom) targetIds = [bRoom.id];
  }
  if(!targetIds.length){ closeSterilizeModal(); return; }

  var drying = activeSterilizeDrying;
  if(drying){
    var current = getStationBatchById(targetIds[0]);
    if(!current || current.processed || current.returned || current.inSterilization ||
       current.droogkast !== drying.droogkast || (current.droogkastAt || '') !== drying.droogkastAt ||
       isNietSteriel(getRoomLookup(current.code).sterile)){
      closeSterilizeModal();
      showToast('Deze kamer staat niet meer klaar voor sterilisatie in deze droogkast.');
      return;
    }
  }

  var res = runStationCommand({
    command: method === 'Direct' ? 'process-direct' : 'sterilize',
    ids: targetIds,
    view: stationState.activeView === 'machines' ? 'machines' : 'overzicht',
    build: function(b, now){
      var room = getRoomLookup(b.code);
      var niet = isNietSteriel(room.sterile);
      var eid = function(suffix){ return newOpId('rec') + ':' + suffix; };

      if(niet && targetIds.length > 1){
        // Medical guard in mixed bulk releases: Non-sterile rooms NEVER enter autoclave
        return {
          fields: { inSterilization: false, sterilizationMethod: '', processed: true, processedAt: now, processedBy: currentUser },
          historyEvents: [{ action: 'Verwerkt (Niet steriel)', time: now, user: currentUser, eventId: eid('niet') }],
          preconditions: { processed: false, returned: false }
        };
      }
      var expect = { processed: false, returned: false };
      if(drying) Object.assign(expect, drying, { inSterilization: false });
      if(method === 'Direct'){
        return {
          fields: { inSterilization: false, sterilizationMethod: 'Direct', processed: true, processedAt: now, processedBy: currentUser },
          historyEvents: [{ action: 'Verwerkt (Direct)', time: now, user: currentUser, eventId: eid('direct') }],
          preconditions: expect
        };
      }
      return {
        fields: { inSterilization: true, sterilizationMethod: method, sterilizationStartedAt: now, sterilizationStartedBy: currentUser, processed: false },
        historyEvents: [{ action: 'In ' + method, time: now, user: currentUser, eventId: eid('ster') }],
        // Sterilizer start requires an unprocessed, unreturned, NOT already
        // sterilizing batch — a stale restart is an incompatible op.
        preconditions: Object.assign(expect, { inSterilization: false })
      };
    }
  });

  haptic('on');
  closeSterilizeModal();
  var updatedCount = res.applied;
  var firstCode = '';
  targetIds.forEach(function(bid){
    if(firstCode) return;
    var fb = getStationBatchById(bid);
    if(fb) firstCode = fb.code;
  });
  if(updatedCount > 1){
    showToast(updatedCount + ' kamers: ' + (method === 'Direct' ? 'Verwerkt' : ('in ' + method)));
  } else if(updatedCount && firstCode){
    showToast(fmtCode(firstCode) + ': ' + (method === 'Direct' ? 'Verwerkt' : ('in ' + method)));
  }
}

var activeWasmachineBatchIds = [];
function openWasmachineModal(batchIds, codeOrSummary){
  if(guardAction()) return;
  if(Array.isArray(batchIds)){
    activeWasmachineBatchIds = batchIds.slice();
  } else if(batchIds){
    activeWasmachineBatchIds = [batchIds];
  } else {
    activeWasmachineBatchIds = [];
  }
  var modal = document.getElementById('wasmachineModal');
  var sub = document.getElementById('wasmachineModalSub');
  if(sub){
    if(activeWasmachineBatchIds.length > 1){
      sub.textContent = activeWasmachineBatchIds.length + ' kamers geselecteerd';
    } else if(codeOrSummary){
      sub.textContent = 'Kamer ' + fmtCode(codeOrSummary);
    } else if(activeWasmachineBatchIds.length === 1){
      var b = getStationBatchById(activeWasmachineBatchIds[0]);
      sub.textContent = b ? ('Kamer ' + fmtCode(b.code)) : '1 kamer geselecteerd';
    } else {
      sub.textContent = '';
    }
  }
  if(modal) modal.classList.add('open');
}

function closeWasmachineModal(){
  activeWasmachineBatchIds = [];
  var modal = document.getElementById('wasmachineModal');
  if(modal) modal.classList.remove('open');
}

function chooseWasmachine(num){
  // Guest is read-only: no washing-machine state changes.
  if(guardAction()) return;
  if(!activeWasmachineBatchIds || !activeWasmachineBatchIds.length){
    closeWasmachineModal();
    return;
  }
  var targetIds = activeWasmachineBatchIds.slice();
  var res = runStationCommand({
    command: 'wm-place',
    ids: targetIds,
    view: 'overzicht',
    build: function(b, now){
      var fields = { wasmachine: 'Wasmachine ' + num, wasmachineAt: now, wasmachineBy: currentUser, inProgress: true };
      var events = [];
      if(!b.receivedBy){
        // Implicit intake (e.g. Ronde pickups): captured from the LIVE record
        // before mutation, so two concurrent placements cannot double-receive.
        fields.received = true;
        if(!b.receivedAt) fields.receivedAt = now;
        fields.receivedBy = currentUser;
        events.push({ action: 'Ontvangen', time: now, user: currentUser, eventId: newOpId('rec') + ':recv' });
      }
      events.push({ action: 'In Wasmachine ' + num, time: now, user: currentUser, eventId: newOpId('rec') + ':wm' });
      return {
        fields: fields,
        historyEvents: events,
        // Workflow-stage preconditions: a processed/returned batch, one in
        // the sterilizer or one sitting in a droogkast is an incompatible op.
        // Re-placing into another Wasmachine (machine-to-machine) stays legal.
        preconditions: { processed: false, returned: false, inSterilization: false, droogkast: '' }
      };
    }
  });

  haptic('on');
  closeWasmachineModal();
  exitMultiSelectMode();
  var updatedCount = res.applied;
  var firstCode = '';
  targetIds.forEach(function(bid){
    if(firstCode) return;
    var fb = getStationBatchById(bid);
    if(fb) firstCode = fb.code;
  });
  if(updatedCount > 1){
    showToast(updatedCount + ' kamers in Wasmachine ' + num + ' geplaatst');
  } else if(firstCode){
    showToast(fmtCode(firstCode) + ': in Wasmachine ' + num + ' geplaatst');
  }
}

var activeDroogkastBatchIds = [];
function openDroogkastModal(batchIds, codeOrSummary){
  if(guardAction()) return;
  if(Array.isArray(batchIds)){
    activeDroogkastBatchIds = batchIds.slice();
  } else if(batchIds){
    activeDroogkastBatchIds = [batchIds];
  } else {
    activeDroogkastBatchIds = [];
  }
  var modal = document.getElementById('droogkastModal');
  var sub = document.getElementById('droogkastModalSub');
  if(sub){
    if(activeDroogkastBatchIds.length > 1){
      sub.textContent = activeDroogkastBatchIds.length + ' kamers geselecteerd';
    } else if(codeOrSummary){
      sub.textContent = 'Kamer ' + fmtCode(codeOrSummary);
    } else if(activeDroogkastBatchIds.length === 1){
      var b = getStationBatchById(activeDroogkastBatchIds[0]);
      sub.textContent = b ? ('Kamer ' + fmtCode(b.code)) : '1 kamer geselecteerd';
    } else {
      sub.textContent = '';
    }
  }
  if(modal) modal.classList.add('open');
}

function closeDroogkastModal(){
  activeDroogkastBatchIds = [];
  var modal = document.getElementById('droogkastModal');
  if(modal) modal.classList.remove('open');
}

function chooseDroogkast(num){
  // Guest is read-only: no drying-cabinet state changes.
  if(guardAction()) return;
  if(!activeDroogkastBatchIds || !activeDroogkastBatchIds.length){
    closeDroogkastModal();
    return;
  }
  var targetIds = activeDroogkastBatchIds.slice();
  var res = runStationCommand({
    command: 'dk-place',
    ids: targetIds,
    view: 'overzicht',
    build: function(b, now){
      return {
        fields: { droogkast: 'Droogkast ' + num, droogkastAt: now, droogkastBy: currentUser },
        historyEvents: [{ action: 'In Droogkast ' + num, time: now, user: currentUser, eventId: newOpId('rec') + ':dk' }],
        // A processed/returned/sterilizing batch must never enter a droogkast;
        // moving between droogkasten (machine-to-machine) stays legal.
        preconditions: { processed: false, returned: false, inSterilization: false }
      };
    }
  });

  haptic('on');
  closeDroogkastModal();
  exitMultiSelectMode();
  var updatedCount = res.applied;
  var firstCode = '';
  targetIds.forEach(function(bid){
    if(firstCode) return;
    var fb = getStationBatchById(bid);
    if(fb) firstCode = fb.code;
  });
  if(updatedCount > 1){
    showToast(updatedCount + ' kamers in Droogkast ' + num + ' geplaatst');
  } else if(firstCode){
    showToast(fmtCode(firstCode) + ': in Droogkast ' + num + ' geplaatst');
  }
}


function escapeHtml(str){
  if(!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

var activeNoteBatchId = null;

function openBatchNoteModal(batchId, code){
  if(guardAction()) return;
  var b = getStationBatchById(batchId);
  if(!b) return;
  activeNoteBatchId = batchId;

  var modal = document.getElementById('batchNoteModal');
  var sub = document.getElementById('batchNoteModalSub');
  var inp = document.getElementById('batchNoteInput');
  var delBtn = document.getElementById('batchNoteDeleteBtn');

  if(sub) sub.textContent = 'Kamer ' + fmtCode(code || b.code);
  if(inp){
    inp.value = b.note || '';
  }
  if(delBtn){
    delBtn.style.display = b.note ? 'inline-block' : 'none';
  }
  if(modal) modal.classList.add('open');
  setTimeout(function(){
    if(inp) inp.focus();
  }, 100);
}

function closeBatchNoteModal(){
  activeNoteBatchId = null;
  var modal = document.getElementById('batchNoteModal');
  if(modal) modal.classList.remove('open');
}

function saveBatchNote(text){
  // Guest is read-only: no note changes.
  if(guardAction()) return;
  if(!activeNoteBatchId) return;
  var b = getStationBatchById(activeNoteBatchId);
  if(!b) return;

  var cleanText = (text || '').trim();
  var now = new Date().toISOString();
  var isRemoval = !cleanText;

  if(stationRecordBridgeActive()){
    // Explicit batch.note semantics: add/edit (clear:false) or remove
    // (clear:true) the note of ONE batch. History is appended on the server
    // via a deduplicated historyEvent; earlier events are preserved.
    var noteOpId = newOpId('rec');
    var noteOp = enqueueStationRecordOp('batch.note', {
      id: b.id,
      clear: isRemoval,
      text: isRemoval ? '' : cleanText,
      // Note-specific precondition captured BEFORE mutation (Phase 5A.2):
      // the engine refuses the op if the note changed concurrently, so a
      // concurrent edit is preserved (rejected-work recovery) instead of
      // being silently overwritten. Independent machine/workflow changes do
      // not affect this precondition.
      noteExpect: { text: b.note || '' },
      historyEvent: {
        action: isRemoval ? 'Notitie verwijderd' : 'Notitie: ' + cleanText,
        time: now, user: currentUser, eventId: noteOpId + ':note'
      }
    }, { opId: noteOpId, actor: currentUser, generation: currentDayGeneration() });
    if(noteOp){
      // The standalone commit inside enqueueRecordOp rebuilds
      // stationState.entries, so the pre-enqueue `b` reference is detached.
      // Re-resolve it, and mirror optimistically only when no durable local
      // commit already applied the note (otherwise the mirror is a no-op or
      // writes to an orphaned object).
      var committed = getStationBatchById(b.id);
      if(recordOpNeedsMirror(noteOp)){
        applyBatchNoteLocal(b, cleanText, now, noteOpId + ':note');
      }
      b = committed || b;
      showToast(isRemoval ? 'Notitie verwijderd' : 'Notitie opgeslagen');
      haptic('on');
      closeBatchNoteModal();
      renderStationOverzicht(b.id);
      return;
    }
    // Enqueue refused while active (should not happen): legacy path below.
  }

  applyBatchNoteLocal(b, cleanText, now);
  showToast(isRemoval ? 'Notitie verwijderd' : 'Notitie opgeslagen');

  haptic('on');
  closeBatchNoteModal();
  saveStationState();
  renderStationOverzicht(b.id);
}

// Multi-select state & helpers
var selectedOverzichtBatchIds = [];
var isOverzichtMultiSelect = false;
var isOverzichtMultiSelectManual = false;

function getBatchWorkflowStatus(b){
  if(!b) return 'unknown';
  if(b.returned) return 'returned';
  if(b.processed) return 'processed';
  if(b.inSterilization) return 'sterilization';
  if(b.droogkast) return 'droogkast';
  if(b.wasmachine) return 'wasmachine';
  return 'open'; // Ready for wasmachine
}

function getActiveMultiSelectStatus(){
  if(!selectedOverzichtBatchIds || !selectedOverzichtBatchIds.length) return null;
  var firstBatch = getStationBatchById(selectedOverzichtBatchIds[0]);
  return firstBatch ? getBatchWorkflowStatus(firstBatch) : null;
}

function startMultiSelectMode(initialBatchId){
  isOverzichtMultiSelect = true;
  if(initialBatchId){
    var activeStatus = getActiveMultiSelectStatus();
    var batch = getStationBatchById(initialBatchId);
    var batchStatus = batch ? getBatchWorkflowStatus(batch) : null;
    if(!activeStatus || activeStatus === batchStatus){
      if(selectedOverzichtBatchIds.indexOf(initialBatchId) === -1){
        selectedOverzichtBatchIds.push(initialBatchId);
      }
    } else {
      showToast('Je kunt alleen kamers met dezelfde status tegelijk selecteren.');
    }
  }
  updateMultiSelectUI();
}

function toggleMultiSelectBatch(batchId){
  var idx = selectedOverzichtBatchIds.indexOf(batchId);
  if(idx !== -1){
    // Deselect if already selected
    selectedOverzichtBatchIds.splice(idx, 1);
    if(selectedOverzichtBatchIds.length === 0){
      exitMultiSelectMode();
      return;
    }
    updateMultiSelectUI();
    return;
  }

  var batch = getStationBatchById(batchId);
  if(!batch) return;

  var activeStatus = getActiveMultiSelectStatus();
  var batchStatus = getBatchWorkflowStatus(batch);

  if(activeStatus && activeStatus !== batchStatus){
    haptic('off');
    if(activeStatus === 'open' && batchStatus === 'wasmachine'){
      showToast('Kamer zit al in wasmachine. Selecteer alleen kamers die nog in de wasmachine moeten.');
    } else if(activeStatus === 'wasmachine' && batchStatus === 'open'){
      showToast('Kamer moet eerst in de wasmachine. Selecteer alleen kamers die nu in de wasmachine zitten.');
    } else {
      showToast('Je kunt alleen kamers met dezelfde status tegelijk selecteren.');
    }
    return;
  }

  selectedOverzichtBatchIds.push(batchId);
  updateMultiSelectUI();
}

function toggleMultiSelectModeManual(){
  if(isOverzichtMultiSelect){
    exitMultiSelectMode();
  } else {
    isOverzichtMultiSelectManual = true;
    startMultiSelectMode(null);
  }
}

function exitMultiSelectMode(){
  isOverzichtMultiSelect = false;
  isOverzichtMultiSelectManual = false;
  selectedOverzichtBatchIds = [];
  updateMultiSelectUI();
}

function updateMultiSelectUI(){
  var list = document.getElementById('overzichtList');
  var bulkBar = document.getElementById('bulkActionBar');
  var countEl = document.getElementById('bulkSelectedCount');
  var modeBtn = document.getElementById('ovSelectModeBtn');
  var wasmachineBtn = document.getElementById('bulkWasmachineBtn');
  var droogkastBtn = document.getElementById('bulkDroogkastBtn');
  var droogkastTxt = document.getElementById('bulkDroogkastTxt');
  var droogkastManualBtn = document.getElementById('bulkDroogkastManualBtn');

  if(modeBtn){
    modeBtn.classList.toggle('active', isOverzichtMultiSelect);
    modeBtn.innerHTML = isOverzichtMultiSelect ? '✕ Annuleren' : 'Selecteer';
  }

  var activeStatus = getActiveMultiSelectStatus();

  if(list){
    list.classList.toggle('multi-select-active', isOverzichtMultiSelect);
    var cards = list.querySelectorAll('.overzicht-card');
    cards.forEach(function(card){
      var bid = card.dataset.batchId;
      var isSel = bid && selectedOverzichtBatchIds.indexOf(bid) !== -1;
      card.classList.toggle('selected', isSel); card.setAttribute('aria-pressed', isSel ? 'true' : 'false');

      if(isOverzichtMultiSelect && activeStatus){
        var b = getStationBatchById(bid);
        var bStatus = getBatchWorkflowStatus(b);
        card.classList.toggle('status-mismatch', bStatus !== activeStatus);
      } else {
        card.classList.remove('status-mismatch');
      }
    });
  }

  if(bulkBar){
    if(isOverzichtMultiSelect && selectedOverzichtBatchIds.length > 0){
      bulkBar.classList.add('open');

      // Contextually adapt bulk action buttons
      if(activeStatus === 'open'){
        if(countEl){
          countEl.textContent = selectedOverzichtBatchIds.length + ' geselecteerd (klaar voor was)';
        }
        if(wasmachineBtn) wasmachineBtn.style.display = 'inline-flex';
        if(droogkastBtn) droogkastBtn.style.display = 'none';
        if(droogkastManualBtn) droogkastManualBtn.style.display = 'none';
      } else if(activeStatus === 'wasmachine'){
        if(wasmachineBtn) wasmachineBtn.style.display = 'none';
        if(droogkastBtn) droogkastBtn.style.display = 'inline-flex';

        // Check if all selected batches share the same wasmachine
        var wmNumbers = [];
        selectedOverzichtBatchIds.forEach(function(bid){
          var b = getStationBatchById(bid);
          if(b && b.wasmachine){
            var n = b.wasmachine.replace(/\D/g, '') || '1';
            if(wmNumbers.indexOf(n) === -1) wmNumbers.push(n);
          }
        });

        if(wmNumbers.length === 1){
          var matchNum = wmNumbers[0];
          if(countEl){
            countEl.textContent = selectedOverzichtBatchIds.length + ' geselecteerd (uit WM ' + matchNum + ')';
          }
          if(droogkastTxt) droogkastTxt.textContent = 'Droogkast ' + matchNum;
          droogkastBtn.dataset.droogkastNum = matchNum;
          droogkastBtn.setAttribute('title', 'Direct alle ' + selectedOverzichtBatchIds.length + ' kamers in Droogkast ' + matchNum + ' plaatsen (1-tik)');
          if(droogkastManualBtn){
            droogkastManualBtn.style.display = 'inline-flex';
            droogkastManualBtn.setAttribute('title', 'Kies handmatig een andere droogkast');
          }
        } else {
          if(countEl){
            countEl.textContent = selectedOverzichtBatchIds.length + ' geselecteerd';
          }
          if(droogkastTxt) droogkastTxt.textContent = 'Kies Droogkast';
          droogkastBtn.dataset.droogkastNum = '';
          droogkastBtn.setAttribute('title', 'Kies droogkast voor geselecteerde kamers');
          if(droogkastManualBtn) droogkastManualBtn.style.display = 'none';
        }
      } else {
        if(countEl){
          countEl.textContent = selectedOverzichtBatchIds.length + ' geselecteerd';
        }
        if(wasmachineBtn) wasmachineBtn.style.display = 'inline-flex';
        if(droogkastBtn) droogkastBtn.style.display = 'inline-flex';
        if(droogkastManualBtn) droogkastManualBtn.style.display = 'none';
      }
    } else {
      bulkBar.classList.remove('open');
    }
  }
}

function getBatchArrivalIso(batch){
  if(!batch) return '';
  if(batch.intakeAt) return batch.intakeAt;
  if(batch.pickedUpAt && batch.receivedAt){
    return batch.pickedUpAt < batch.receivedAt ? batch.pickedUpAt : batch.receivedAt;
  }
  if(batch.pickedUpAt) return batch.pickedUpAt;
  if(batch.receivedAt) return batch.receivedAt;
  if(batch.history && batch.history.length > 0 && batch.history[0].time) return batch.history[0].time;
  return '';
}
function getElapsedInfo(isoTime, stage){
  if(!isoTime) return { str: '', isReady: false, mins: 0, label: '' };
  var start = new Date(isoTime).getTime();
  if(isNaN(start)) return { str: '', isReady: false, mins: 0, label: '' };
  var diffSec = Math.max(0, Math.floor((Date.now() - start) / 1000));
  var mins = Math.floor(diffSec / 60);

  var str = '';
  if(mins < 1) str = '< 1 min';
  else if(mins < 60) str = mins + ' min';
  else {
    var hrs = Math.floor(mins / 60);
    var remMins = mins % 60;
    str = hrs + 'u ' + (remMins < 10 ? '0' : '') + remMins + 'm';
  }

  var isReady = false;
  var label = '';

  if(stage === 'droogkast'){
    // Droogkast: normally 30 to 40 mins
    if(mins >= 35){
      isReady = true;
      label = 'Droogcyclus voltooid (' + str + ', norm 30-40m)';
    } else {
      label = 'In droogkast (' + str + ', duurt 30-40 min)';
    }
  } else if(stage === 'wasmachine'){
    // Wasmachine: normally 40 to 55 mins
    if(mins >= 45){
      isReady = true;
      label = 'Wascyclus voltooid (' + str + ', norm 40-55m)';
    } else {
      label = 'In wasmachine (' + str + ', duurt 40-55 min)';
    }
  } else if(stage === 'autoclaaf'){
    // Autoclaaf: normally 1h15m to 1h20m (75 to 80 mins)
    if(mins >= 75){
      isReady = true;
      label = 'Autoclaafcyclus voltooid (' + str + ', norm ~1u15m)';
    } else {
      label = 'In autoclaaf (' + str + ', duurt ~1u15m-1u20m)';
    }
  } else if(stage === 'hetelucht'){
    // Hetelucht: end of shift, stays overnight until next morning
    if(mins >= 600){ // 10h+
      isReady = true;
      label = 'Hetelucht overnacht voltooid (' + str + ') - klaar voor uitruimen';
    } else {
      label = 'In hetelucht sterilisator (' + str + ', blijft overnacht tot volgende dag)';
    }
  } else if(stage === 'beide'){
    if(mins >= 75){
      isReady = true;
      label = 'Autoclaaf klaar (' + str + ') - Hetelucht blijft overnacht';
    } else {
      label = 'In sterilisatie (Autoclaaf + Hetelucht, ' + str + ')';
    }
  } else {
    label = 'Tijd in huidige stap: ' + str;
  }

  return { str: str, isReady: isReady, mins: mins, label: label };
}

function isBatchReadyToUnload(batch){
  if(!batch || batch.returned || batch.processed) return false;
  if(batch.inSterilization){
    var sm = (batch.sterilizationMethod || '').toLowerCase();
    var stage = 'autoclaaf';
    if(sm.indexOf('hetelucht') !== -1 && sm.indexOf('autoclaaf') === -1 && sm.indexOf('beide') === -1){
      stage = 'hetelucht';
    } else if(sm.indexOf('beide') !== -1){
      stage = 'beide';
    }
    return getElapsedInfo(batch.sterilizationStartedAt, stage).isReady;
  }
  if(batch.droogkast){
    return getElapsedInfo(batch.droogkastAt, 'droogkast').isReady;
  }
  if(batch.wasmachine){
    return getElapsedInfo(batch.wasmachineAt, 'wasmachine').isReady;
  }
  return false;
}

var elapsedTimerInterval = null;
var elapsedVisibilityHooked = false;
function updateActiveElapsedTimers(){
  // Phase 5B: skip all visual timer work while the tab is hidden. Background
  // synchronisation is untouched; the visibilitychange hook registered in
  // startElapsedTimerLoop() refreshes elapsed times immediately from the
  // stored timestamps when the tab becomes visible again.
  if(typeof document !== 'undefined' && document.hidden) return;

  var anyReadyChange = false;
  var timerEls = document.querySelectorAll('.ov-timer[data-timer-start]');
  timerEls.forEach(function(el){
    var startIso = el.dataset.timerStart;
    var stage = el.dataset.timerStage || '';
    if(startIso){
      var info = getElapsedInfo(startIso, stage);
      el.textContent = info.str;
      var wasReady = el.classList.contains('ready');
      el.classList.toggle('ready', info.isReady);
      if(info.label) el.setAttribute('title', info.label);
      if(wasReady !== info.isReady) anyReadyChange = true;
    }
  });

  if(anyReadyChange){
    var entries = stationState.entries || [];
    var klaarCount = entries.filter(isBatchReadyToUnload).length;
    var cReady = document.getElementById('ovFltReadyCount');
    var bReady = document.querySelector('.ov-filter-btn[data-filter="ready"]');
    if(cReady) cReady.textContent = klaarCount;
    if(bReady) bReady.classList.toggle('has-ready', klaarCount > 0);
    if(activeOverzichtFilter === 'ready'){
      renderStationOverzicht();
    }
  }

  // Phase 5B: refresh machine badges in place (text + ready/busy class) so the
  // Machines view no longer needs a full rebuild on every 30s tick. A rebuild
  // only happens on a ready-state flip, preserving all transitions, colours
  // and button eligibility exactly.
  var anyMachineFlip = updateMachineBadgesInPlace();
  if(stationState.activeView === 'machines' && anyMachineFlip){
    renderStationMachines();
  }
}

// Phase 5B: in-place machine timer refresh. Mirrors renderStationMachines()'s
// batch selection and badge formatting exactly and reads elapsed times from
// the stored timestamps, so a refresh after backgrounding is always correct.
function updateMachineBadgesInPlace(){
  var entries = stationState.entries || [];
  var anyFlip = false;
  for(var kind = 0; kind < 2; kind++){
    var isWm = kind === 0;
    for(var n = 1; n <= 5; n++){
      var card = document.getElementById('mcard-' + (isWm ? 'wm-' : 'dk-') + n);
      if(!card || !card.querySelector) continue;
      var badge = card.querySelector('.machine-card-badge');
      if(!badge) continue;
      var sel = entries.filter(function(b){
        return isWm
          ? (!b.processed && !b.returned && !b.droogkast && !b.inSterilization && b.wasmachine === ('Wasmachine ' + n))
          : (!b.processed && !b.returned && !b.inSterilization && b.droogkast === ('Droogkast ' + n));
      });
      if(!sel.length) continue; // free machine: nothing timer-driven to update
      var firstIso = isWm ? (sel[0].wasmachineAt || '') : (sel[0].droogkastAt || '');
      var info = getElapsedInfo(firstIso, isWm ? 'wasmachine' : 'droogkast');
      var wasReady = badge.classList.contains('ready');
      badge.textContent = info.isReady ? ('\u2713 Klaar (' + info.str + ')') : ('\u23F1\uFE0F ' + info.str);
      badge.classList.toggle('ready', info.isReady);
      badge.classList.toggle('busy', !info.isReady);
      if(wasReady !== info.isReady) anyFlip = true;
    }
  }
  return anyFlip;
}

function startElapsedTimerLoop(){
  if(elapsedTimerInterval) return;
  elapsedTimerInterval = setInterval(updateActiveElapsedTimers, 30000);
  // Phase 5B: one visibility hook, never duplicated — on returning to the tab,
  // refresh elapsed times immediately from the stored timestamps.
  if(!elapsedVisibilityHooked && typeof document !== 'undefined' && document.addEventListener){
    elapsedVisibilityHooked = true;
    document.addEventListener('visibilitychange', function(){
      if(!document.hidden) updateActiveElapsedTimers();
    });
  }
}

var activeOverzichtFilter = 'all';

function setOverzichtFilter(filter){
  activeOverzichtFilter = filter;
  document.querySelectorAll('.ov-filter-btn').forEach(function(b){
    var on = b.dataset.filter === filter; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  renderStationOverzicht();
}

var activeOverzichtSort = (function(){
  try { return localStorage.getItem('cgsa_station_sort') || 'time'; } catch(e){ return 'time'; }
})();
var activeOverzichtSortDir = (function(){
  try { return localStorage.getItem('cgsa_station_sort_dir') || 'asc'; } catch(e){ return 'asc'; }
})();

function setOverzichtSort(sortBy){
  if(activeOverzichtSort === sortBy){
    activeOverzichtSortDir = (activeOverzichtSortDir === 'asc') ? 'desc' : 'asc';
  } else {
    activeOverzichtSort = sortBy;
    activeOverzichtSortDir = 'asc';
  }
  try {
    localStorage.setItem('cgsa_station_sort', activeOverzichtSort);
    localStorage.setItem('cgsa_station_sort_dir', activeOverzichtSortDir);
  } catch(e){}
  renderStationOverzicht();
}

function renderStationOverzicht(highlightBatchId){
  // Phase 5B: single pass over entries -> room-code index, replacing one
  // getActiveStationBatchesForRoom() scan per rendered card. Identical results:
  // same strict code matching, same batch order, same multi-batch counts.
  var stationBatchIndexByRoom = buildStationBatchIndexByRoom();
  var entries = stationState.entries || [];
  var sortedEntries = entries.slice().sort(function(a, b){
    if(activeOverzichtSort === 'lab'){
      // Primary: natural alphanumeric sort by room/lab code
      var ca = (a.code || '').trim();
      var cb = (b.code || '').trim();
      var cmp = ca.localeCompare(cb, undefined, { numeric: true, sensitivity: 'base' });
      if(cmp !== 0){
        return activeOverzichtSortDir === 'desc' ? -cmp : cmp;
      }
      // Secondary: arrival time (locked to intake timestamp)
      var ta = getBatchArrivalIso(a);
      var tb = getBatchArrivalIso(b);
      if(!ta && !tb) return 0;
      if(!ta) return 1;
      if(!tb) return -1;
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    } else {
      // Primary: arrival time (locked so actions never shift card position!)
      var ta = getBatchArrivalIso(a);
      var tb = getBatchArrivalIso(b);
      var cmp = 0;
      if(!ta && !tb) cmp = 0;
      else if(!ta) cmp = -1;
      else if(!tb) cmp = 1;
      else cmp = (ta < tb ? -1 : ta > tb ? 1 : 0);

      if(cmp !== 0){
        return activeOverzichtSortDir === 'desc' ? -cmp : cmp;
      }
      // Secondary: lab code
      var ca = (a.code || '').trim();
      var cb = (b.code || '').trim();
      return ca.localeCompare(cb, undefined, { numeric: true, sensitivity: 'base' });
    }
  });

  var verwerktCount = sortedEntries.filter(function(e){ return e.processed && !e.returned; }).length;
  var teruggebrachtCount = sortedEntries.filter(function(e){ return e.returned; }).length;
  var wasmachineCount = sortedEntries.filter(function(e){ return e.wasmachine && !e.droogkast && !e.inSterilization && !e.processed; }).length;
  var droogkastCount = sortedEntries.filter(function(e){ return e.droogkast && !e.inSterilization && !e.processed; }).length;
  var nieuwCount = sortedEntries.filter(function(e){ return !e.wasmachine && !e.droogkast && !e.inSterilization && !e.processed; }).length;
  var autoclaafCount = sortedEntries.filter(function(e){ return !e.processed && e.inSterilization && e.sterilizationMethod === 'Autoclaaf'; }).length;
  var heteluchtCount = sortedEntries.filter(function(e){ return !e.processed && e.inSterilization && e.sterilizationMethod === 'Hetelucht'; }).length;
  var beideCount = sortedEntries.filter(function(e){ return !e.processed && e.inSterilization && e.sterilizationMethod === 'Beide'; }).length;
  var openCount = sortedEntries.filter(function(e){ return !e.processed; }).length;
  var klaarCount = sortedEntries.filter(isBatchReadyToUnload).length;

  var hkpiRecv = document.getElementById('hkpiOntvangen');
  if(hkpiRecv) hkpiRecv.textContent = sortedEntries.length;
  var hkpiProc = document.getElementById('hkpiVerwerkt');
  if(hkpiProc) hkpiProc.textContent = verwerktCount + teruggebrachtCount;
  var hkpiOpn = document.getElementById('stationHkpiOpen');
  if(hkpiOpn) hkpiOpn.textContent = openCount;
  var countEl = document.getElementById('ovCount');
  if(countEl) countEl.textContent = sortedEntries.length;

  // Update sort buttons active state & dynamic text
  var timeBtn = document.getElementById('ovSortTimeBtn');
  var labBtn = document.getElementById('ovSortLabBtn');
  var timeTxt = document.getElementById('ovSortTimeText');
  var labTxt = document.getElementById('ovSortLabText');
  if(timeBtn && labBtn){
    var isTime = activeOverzichtSort === 'time';
    timeBtn.classList.toggle('active', isTime);
    labBtn.classList.toggle('active', !isTime);
    if(timeTxt){
      timeTxt.textContent = isTime ? (activeOverzichtSortDir === 'desc' ? 'Tijd (nieuwst)' : 'Tijd (oudst)') : 'Tijd';
    }
    if(labTxt){
      labTxt.textContent = !isTime ? (activeOverzichtSortDir === 'desc' ? 'Lab (9-0)' : 'Lab (0-9)') : 'Labnummer';
    }
  }

  // Update filter pill counts
  var cAll = document.getElementById('ovFltAllCount');
  var cReady = document.getElementById('ovFltReadyCount');
  var bReady = document.querySelector('.ov-filter-btn[data-filter="ready"]');
  var cOpen = document.getElementById('ovFltOpenCount');
  var cWas = document.getElementById('ovFltWasmachineCount');
  var cDroog = document.getElementById('ovFltDroogkastCount');
  var cAuto = document.getElementById('ovFltAutoclaafCount');
  var cHete = document.getElementById('ovFltHeteluchtCount');
  var cBeide = document.getElementById('ovFltBeideCount');
  var cDone = document.getElementById('ovFltDoneCount');
  var cRet = document.getElementById('ovFltReturnedCount');
  if(cAll) cAll.textContent = sortedEntries.length;
  if(cReady) cReady.textContent = klaarCount;
  if(bReady) bReady.classList.toggle('has-ready', klaarCount > 0);
  if(cOpen) cOpen.textContent = nieuwCount;
  if(cWas) cWas.textContent = wasmachineCount;
  if(cDroog) cDroog.textContent = droogkastCount;
  if(cAuto) cAuto.textContent = autoclaafCount;
  if(cHete) cHete.textContent = heteluchtCount;
  if(cBeide) cBeide.textContent = beideCount;
  if(cDone) cDone.textContent = verwerktCount;
  if(cRet) cRet.textContent = teruggebrachtCount;

  // Filter based on active tab
  var filtered = sortedEntries.filter(function(e){
    if(activeOverzichtFilter === 'ready'){
      return isBatchReadyToUnload(e);
    } else if(activeOverzichtFilter === 'open'){
      return !e.wasmachine && !e.droogkast && !e.inSterilization && !e.processed;
    } else if(activeOverzichtFilter === 'wasmachine'){
      return e.wasmachine && !e.droogkast && !e.inSterilization && !e.processed;
    } else if(activeOverzichtFilter === 'droogkast'){
      return e.droogkast && !e.inSterilization && !e.processed;
    } else if(activeOverzichtFilter === 'autoclaaf'){
      return !e.processed && e.inSterilization && e.sterilizationMethod === 'Autoclaaf';
    } else if(activeOverzichtFilter === 'hetelucht'){
      return !e.processed && e.inSterilization && e.sterilizationMethod === 'Hetelucht';
    } else if(activeOverzichtFilter === 'beide'){
      return !e.processed && e.inSterilization && e.sterilizationMethod === 'Beide';
    } else if(activeOverzichtFilter === 'processed'){
      return e.processed && !e.returned;
    } else if(activeOverzichtFilter === 'returned'){
      return !!e.returned;
    }
    return true; // 'all'
  });

  var list = document.getElementById('overzichtList');
  if(!list) return;

  if(!filtered.length){
    var emptyMsg = 'Geen items in deze filter.';
    if(sortedEntries.length === 0){
      emptyMsg = 'Nog niets ontvangen. Ga naar Kamers of Lab Ronde om materialen te registreren.';
    } else if(activeOverzichtFilter === 'ready'){
      emptyMsg = 'Geen machines klaar om uit te ruimen.';
    }
    list.innerHTML = '<div class="empty-state">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="width:40px;height:40px;margin:0 auto 12px;opacity:.3;"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>'
      + emptyMsg + '</div>';
    updateMultiSelectUI();
    return;
  }

  list.innerHTML = filtered.map(function(batch){
    var room = getRoomLookup(batch.code);
    var niet = isNietSteriel(room.sterile);
    var isSterile = !niet;
    var mainColor = niet ? 'var(--c-danger)' : 'var(--c-success)';

    // Adjust card tint if currently in sterilization, droogkast, wasmachine, or returned
    if(batch.inSterilization){
      if(batch.sterilizationMethod === 'Hetelucht') mainColor = '#f97316';
      else if(batch.sterilizationMethod === 'Beide') mainColor = '#8b5cf6';
      else mainColor = '#06b6d4';
    } else if(batch.droogkast && !batch.processed){
      mainColor = '#f59e0b';
    } else if(batch.wasmachine && !batch.processed){
      mainColor = '#0284c7';
    } else if(batch.returned){
      mainColor = '#7c3aed';
    }

    var cardBg = 'color-mix(in srgb, ' + mainColor + ' 6%, var(--c-surface))';
    var footerBg = 'color-mix(in srgb, ' + mainColor + ' 12%, var(--c-surface))';
    var badgeBg = 'color-mix(in srgb, ' + mainColor + ' 15%, transparent)';
    var borderCol = 'color-mix(in srgb, ' + mainColor + ' 30%, transparent)';

    // Multi-batch badge if this room has multiple active batches
    var roomBatches = stationBatchIndexByRoom.get(batch.code) || [];
    var batchIndex = roomBatches.findIndex(function(b){ return b.id === batch.id; });
    var batchBadge = (roomBatches.length > 1 && batchIndex >= 0)
      ? '<span style="font-size:11px;font-weight:700;padding:2px 7px;border-radius:99px;background:var(--c-surface2);border:1px solid var(--c-border);color:var(--c-muted);">Batch ' + (batchIndex + 1) + '/' + roomBatches.length + '</span>'
      : '';

    // Determine tag
    var tagHtml = '';
    if(batch.returned){
      tagHtml = '<span class="ov-tag" style="background:color-mix(in srgb,#7c3aed 18%,transparent);color:#7c3aed;font-weight:800;">Teruggebracht' + (batch.returnedBy ? ' ('+escapeHtml(batch.returnedBy)+')' : '') + '</span>';
    } else if(batch.processed){
      var pLabel = (isSterile && batch.sterilizationMethod && batch.sterilizationMethod !== 'Direct')
        ? ('Gesteriliseerd (' + batch.sterilizationMethod + ')')
        : 'Verwerkt';
      tagHtml = '<span class="ov-tag" style="background:color-mix(in srgb,var(--c-success) 18%,transparent);color:var(--c-success);font-weight:800;">' + pLabel + '</span>';
    } else if(batch.inSterilization){
      var sUser = batch.sterilizationStartedBy ? ' (' + escapeHtml(batch.sterilizationStartedBy) + ')' : '';
      var mText = 'Nu in ' + (batch.sterilizationMethod || 'Sterilisator') + sUser;
      tagHtml = '<span class="ov-tag" style="background:color-mix(in srgb,'+mainColor+' 20%,transparent);color:'+mainColor+';font-weight:800;">' + mText + '</span>';
    } else if(batch.droogkast){
      var dkUser = batch.droogkastBy ? ' (' + escapeHtml(batch.droogkastBy) + ')' : '';
      tagHtml = '<span class="ov-tag" style="background:color-mix(in srgb,#f59e0b 20%,transparent);color:#d97706;font-weight:800;">Nu in ' + batch.droogkast + dkUser + '</span>';
    } else if(batch.wasmachine){
      var wmUser = batch.wasmachineBy ? ' (' + escapeHtml(batch.wasmachineBy) + ')' : '';
      tagHtml = '<span class="ov-tag" style="background:color-mix(in srgb,#0284c7 20%,transparent);color:#0284c7;font-weight:800;">Nu in ' + batch.wasmachine + wmUser + '</span>';
    } else {
      tagHtml = '<span class="ov-tag" style="background:'+badgeBg+';color:'+mainColor+';">' + (niet ? 'Niet steriel' : 'Steriel') + '</span>';
    }

    // Determine Action Buttons
    var btnHtml = '';
    if(batch.returned){
      btnHtml = '<div style="display:flex;align-items:center;gap:6px;">'
        + '<button class="teruggebracht-btn done" data-id="'+batch.id+'" data-action="undo-return" title="Klik om terugbrengen ongedaan te maken">Teruggebracht</button>'
        + '</div>';
    } else if(batch.inSterilization){
      btnHtml = '<div style="display:flex;align-items:center;gap:6px;">'
        + '<button class="teruggebracht-btn" data-id="'+batch.id+'" data-action="return">Terugbrengen</button>'
        + '<button class="sterilize-undo-btn" data-id="'+batch.id+'" title="Sterilisatie annuleren" style="background:none;border:none;color:var(--c-muted);font-size:12px;cursor:pointer;padding:4px 6px;">Heropen</button>'
        + '</div>';
    } else if(batch.processed){
      // Verwerkt (bijv. "Plaats in sterilisator" -> "Direct gereed"): de kamer
      // moet onmiddellijk terugbrengen kunnen. Heropen gebruikt het bestaande
      // verwerkt-btn process-reopen pad (preconditie processed: true).
      btnHtml = '<div style="display:flex;align-items:center;gap:6px;">'
        + '<button class="teruggebracht-btn" data-id="'+batch.id+'" data-action="return">Terugbrengen</button>'
        + '<button class="verwerkt-btn" data-id="'+batch.id+'" data-code="'+batch.code+'" title="Verwerking ongedaan maken">Heropen</button>'
        + '</div>';
    } else if(batch.droogkast){
      if(isSterile){
        btnHtml = '<div style="display:flex;align-items:center;gap:6px;">'
          + '<button class="verwerkt-btn" data-id="'+batch.id+'" data-code="'+batch.code+'">Plaats in sterilisator</button>'
          + '<button class="droog-undo-btn" data-id="'+batch.id+'" title="Droogkast annuleren" style="background:none;border:none;color:var(--c-muted);font-size:12px;cursor:pointer;padding:4px 6px;">Heropen</button>'
          + '</div>';
      } else {
        btnHtml = '<div style="display:flex;align-items:center;gap:6px;">'
          + '<button class="teruggebracht-btn" data-id="'+batch.id+'" data-action="return">Terugbrengen</button>'
          + '<button class="droog-undo-btn" data-id="'+batch.id+'" title="Droogkast annuleren" style="background:none;border:none;color:var(--c-muted);font-size:12px;cursor:pointer;padding:4px 6px;">Heropen</button>'
          + '</div>';
      }
    } else if(batch.wasmachine){
      var wmNum = (batch.wasmachine || '').replace(/\D/g, '') || '1';
      var sameWmBatches = (stationState.entries || []).filter(function(x){
        return !x.processed && !x.returned && !x.droogkast && !x.inSterilization && x.wasmachine === batch.wasmachine;
      });
      var wmCount = sameWmBatches.length;
      var sameIds = sameWmBatches.map(function(x){ return x.id; }).join(',');
      var btnLabel = (wmCount > 1)
        ? ('Plaats alle ' + wmCount + ' in Droogkast ' + wmNum)
        : ('Plaats in Droogkast ' + wmNum);

      btnHtml = '<div style="display:flex;align-items:center;gap:6px;">'
        + '<button class="droogkast-btn" data-id="'+batch.id+'" data-ids="'+sameIds+'" data-code="'+batch.code+'" data-num="'+wmNum+'">'+btnLabel+'</button>'
        + '<button class="droogkast-change-btn" data-id="'+batch.id+'" data-ids="'+sameIds+'" data-code="'+batch.code+'" title="Kies andere droogkast voor deze kamer(s)" style="background:none;border:none;color:var(--c-muted);font-size:11px;cursor:pointer;padding:4px 4px;text-decoration:underline;">wijzig</button>'
        + '<button class="was-undo-btn" data-id="'+batch.id+'" title="Wasmachine annuleren" style="background:none;border:none;color:var(--c-muted);font-size:12px;cursor:pointer;padding:4px 6px;">Heropen</button>'
        + '</div>';
    } else {
      btnHtml = '<div style="display:flex;align-items:center;gap:6px;">'
        + '<button class="wasmachine-btn" data-id="'+batch.id+'" data-code="'+batch.code+'">Plaats in wasmachine</button>'
        + '<button class="direct-sterilize-btn" data-id="'+batch.id+'" data-code="'+batch.code+'" title="Wasmachine en droogkast overslaan: direct in sterilisator plaatsen">Direct in sterilisator</button>'
        + '</div>';
    }

    // Determine active stage timestamp & timer badge
    var activeStartTime = '';
    var activeTimerStage = '';
    if(batch.returned){
      // Returned - no live timer
    } else if(batch.inSterilization){
      activeStartTime = batch.sterilizationStartedAt || '';
      var sm = (batch.sterilizationMethod || '').toLowerCase();
      if(sm.indexOf('hetelucht') !== -1 && sm.indexOf('autoclaaf') === -1 && sm.indexOf('beide') === -1){
        activeTimerStage = 'hetelucht';
      } else if(sm.indexOf('beide') !== -1){
        activeTimerStage = 'beide';
      } else {
        activeTimerStage = 'autoclaaf';
      }
    } else if(batch.droogkast){
      activeStartTime = batch.droogkastAt || '';
      activeTimerStage = 'droogkast';
    } else if(batch.wasmachine){
      activeStartTime = batch.wasmachineAt || '';
      activeTimerStage = 'wasmachine';
    } else {
      activeStartTime = batch.receivedAt || batch.pickedUpAt || '';
      activeTimerStage = 'intake';
    }

    var timerBadge = '';
    if(activeStartTime && !batch.returned){
      var tInfo = getElapsedInfo(activeStartTime, activeTimerStage);
      timerBadge = '<span class="ov-timer' + (tInfo.isReady ? ' ready' : '') + '" data-timer-start="' + activeStartTime + '" data-timer-stage="' + activeTimerStage + '" title="' + (tInfo.label || 'Tijd in huidige stap') + '">' + tInfo.str + '</span>';
    }

    var historyHtml = renderRoomHistoryHtml(batch);
    var isSelected = selectedOverzichtBatchIds.indexOf(batch.id) !== -1;

    return '<div class="overzicht-card' + (isSelected ? ' selected' : '') + (batch.returned?' returned':batch.processed?' verwerkt':'')+ '" role="button" aria-pressed="'+(isSelected ? 'true' : 'false')+'" id="ov-'+batch.id+'" data-batch-id="'+batch.id+'" style="border:1px solid '+borderCol+'; border-left:5px solid '+mainColor+'; background: '+cardBg+';">'
      + '<div class="ov-select-check">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>'
      + '</div>'
      + '<div class="overzicht-card-body">'
        + '<div class="ov-badge" style="background:'+badgeBg+';color:'+mainColor+';">'+fmtCode(batch.code)+'</div>'
        + '<div class="ov-info">'
          + '<div class="ov-meta" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">'
            + '<span class="ov-area">'+escapeHtml(room.area || '')+'</span>'
            + batchBadge
            + tagHtml
            + timerBadge
            + (!batch.note ? '<button type="button" class="batch-note-add-btn" data-id="'+batch.id+'" data-code="'+batch.code+'" title="Notitie toevoegen">+ Notitie</button>' : '')
            + '<button type="button" class="del-batch-btn" data-delete-batch="'+batch.id+'" title="Verwijder batch" style="margin-left:auto;background:none;border:none;color:var(--c-muted);font-size:16px;cursor:pointer;line-height:1;padding:0 4px;opacity:0.6;">&times;</button>'
          + '</div>'
          + '<div class="ov-sterile-rule">'+escapeHtml(room.sterile || '')+'</div>'
          + (batch.note ? ('<div class="batch-user-note" data-id="'+batch.id+'" data-code="'+batch.code+'" title="Klik om notitie te wijzigen of verwijderen">'
            + '<span class="note-content"><strong>Notitie:</strong> ' + escapeHtml(batch.note) + (batch.noteBy ? ' <span class="note-by">(' + escapeHtml(batch.noteBy) + ')</span>' : '') + '</span>'
            + '<span class="note-edit-link">wijzig</span>'
            + '</div>') : '')
          + (room.note && !niet ? '<div class="ov-note" style="border-top:1px solid '+borderCol+';">'+escapeHtml(room.note)+'</div>' : '')
        + '</div>'
      + '</div>'
      + '<div class="overzicht-card-footer" style="background:'+footerBg+'; border-top:1px solid '+borderCol+';">'
        + '<div class="ov-history-list" style="display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--c-muted);">'
          + historyHtml
        + '</div>'
        + btnHtml
      + '</div>'
      + '</div>';
  }).join('');

  startElapsedTimerLoop();

  // Long-press and card selection handlers
  list.querySelectorAll('.overzicht-card').forEach(function(card){
    var batchId = card.dataset.batchId;
    if(!batchId) return;

    var longPressTimer = null;
    var startX = 0;
    var startY = 0;
    var didLongPress = false;

    function startPress(x, y){
      didLongPress = false;
      startX = x;
      startY = y;
      clearTimeout(longPressTimer);
      longPressTimer = setTimeout(function(){
        didLongPress = true;
        if(navigator.vibrate){
          try { navigator.vibrate(50); } catch(err){}
        }
        haptic('on');
        startMultiSelectMode(batchId);
      }, 380);
    }

    function movePress(x, y){
      if(Math.abs(x - startX) > 18 || Math.abs(y - startY) > 18){
        clearTimeout(longPressTimer);
      }
    }

    function cancelPress(){
      clearTimeout(longPressTimer);
    }

    card.addEventListener('touchstart', function(e){
      if(e.target.closest('button, .del-batch-btn, a, input, .batch-user-note')) return;
      if(e.touches.length === 1){
        startPress(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });

    card.addEventListener('touchmove', function(e){
      if(e.touches.length === 1){
        movePress(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });

    card.addEventListener('touchend', function(e){
      cancelPress();
      if(didLongPress){
        if(e.cancelable) e.preventDefault();
        setTimeout(function(){
          didLongPress = false;
        }, 350);
      }
    });

    card.addEventListener('touchcancel', function(){
      cancelPress();
    });

    card.addEventListener('contextmenu', function(e){
      e.preventDefault();
      return false;
    });

    card.addEventListener('mousedown', function(e){
      if(e.button !== 0) return;
      if(e.target.closest('button, .del-batch-btn, a, input, .batch-user-note')) return;
      startPress(e.clientX, e.clientY);
    });

    card.addEventListener('mousemove', function(e){
      movePress(e.clientX, e.clientY);
    });

    card.addEventListener('mouseup', function(){
      cancelPress();
      if(didLongPress){
        setTimeout(function(){
          didLongPress = false;
        }, 350);
      }
    });

    card.addEventListener('mouseleave', function(){
      cancelPress();
    });

    card.addEventListener('click', function(e){
      if(didLongPress){
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if(e.target.closest('.batch-user-note, .batch-note-add-btn')) return;
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        toggleMultiSelectBatch(batchId);
        return;
      }
    });
  });

  // Event handlers for Direct in sterilisator buttons
  list.querySelectorAll('.direct-sterilize-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var batchId = btn.dataset.id;
      var b = getStationBatchById(batchId);
      if(!b) return;
      var room = getRoomLookup(b.code);
      openSterilizeModal(b.id, b.code, room);
    });
  });

  // Event handlers for Batch Notities
  list.querySelectorAll('.batch-note-add-btn, .batch-user-note').forEach(function(el){
    el.addEventListener('click', function(e){
      e.preventDefault();
      e.stopPropagation();
      openBatchNoteModal(el.dataset.id, el.dataset.code);
    });
  });

  // Event handlers for Wasmachine buttons
  list.querySelectorAll('.wasmachine-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      openWasmachineModal(btn.dataset.id, btn.dataset.code);
    });
  });

  list.querySelectorAll('.was-undo-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var batchId = btn.dataset.id;
      var b = getStationBatchById(batchId);
      if(!b) return;
      if(guardAction()) return;
      var res = runStationCommand({
        command: 'wm-remove',
        ids: [batchId],
        view: 'overzicht',
        build: function(b, now){
          return {
            fields: { wasmachine: '', wasmachineAt: '', wasmachineBy: '', inProgress: false },
            historyEvents: [{ action: 'Uit wasmachine gehaald', time: now, user: currentUser, eventId: newOpId('rec') + ':wmout' }],
            // Captured BEFORE mutation: only removal from the machine this
            // batch is actually in is a valid op (stale double-undo rejected).
            preconditions: { wasmachine: b.wasmachine }
          };
        }
      });
      haptic('off');
      showToast(fmtCode(b.code) + ': uit wasmachine gehaald');
    });
  });

  // Event handlers for Droogkast buttons (Instant 1-tap matching droogkast)
  list.querySelectorAll('.droogkast-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var num = btn.dataset.num;
      var rawIds = btn.dataset.ids;
      var targetIds = (rawIds && rawIds.indexOf(',') !== -1) ? rawIds.split(',') : [btn.dataset.id];

      if(num){
        openDroogkastModal(targetIds, btn.dataset.code);
        chooseDroogkast(num);
      } else {
        openDroogkastModal(targetIds, btn.dataset.code);
      }
    });
  });

  list.querySelectorAll('.droogkast-change-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var rawIds = btn.dataset.ids;
      var targetIds = (rawIds && rawIds.indexOf(',') !== -1) ? rawIds.split(',') : [btn.dataset.id];
      openDroogkastModal(targetIds, btn.dataset.code);
    });
  });

  list.querySelectorAll('.droog-undo-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var batchId = btn.dataset.id;
      var b = getStationBatchById(batchId);
      if(!b) return;
      if(guardAction()) return;
      var res = runStationCommand({
        command: 'dk-remove',
        ids: [batchId],
        view: 'overzicht',
        build: function(b, now){
          return {
            fields: { droogkast: '', droogkastAt: '', droogkastBy: '' },
            historyEvents: [{ action: 'Uit droogkast gehaald', time: now, user: currentUser, eventId: newOpId('rec') + ':dkout' }],
            preconditions: { droogkast: b.droogkast }
          };
        }
      });
      haptic('off');
      showToast(fmtCode(b.code) + ': uit droogkast gehaald');
    });
  });

  list.querySelectorAll('.sterilize-undo-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var batchId = btn.dataset.id;
      var b = getStationBatchById(batchId);
      if(!b) return;
      if(guardAction()) return;
      var res = runStationCommand({
        command: 'sterilize-cancel',
        ids: [batchId],
        view: 'overzicht',
        build: function(b, now){
          return {
            fields: { inSterilization: false, sterilizationMethod: '', sterilizationStartedAt: '', sterilizationStartedBy: '' },
            historyEvents: [{ action: 'Sterilisatie geannuleerd', time: now, user: currentUser, eventId: newOpId('rec') + ':stercan' }],
            // Cancellation is only valid while the batch is actually in the
            // sterilizer and not yet processed — stale cancels are rejected.
            preconditions: { inSterilization: true, processed: false }
          };
        }
      });
      haptic('off');
      showToast(fmtCode(b.code) + ': sterilisatie geannuleerd');
    });
  });

  list.querySelectorAll('.verwerkt-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var batchId = btn.dataset.id;
      var b = getStationBatchById(batchId);
      if(!b) return;
      if(guardAction()) return;
      var room = getRoomLookup(b.code);
      var isSterile = !isNietSteriel(room.sterile);
      var now = new Date().toISOString();
      if(!b.history) b.history = [];

      // 1. If currently in sterilization -> Complete it!
      if(b.inSterilization){
        var mName = b.sterilizationMethod || 'Sterilisator';
        runStationCommand({
          command: 'sterilize-complete',
          ids: [batchId],
          view: 'overzicht',
          build: function(b, now){
            return {
              fields: { inSterilization: false, processed: true, processedAt: now, processedBy: currentUser },
              historyEvents: [{ action: 'Gesteriliseerd (' + mName + ')', time: now, user: currentUser, eventId: newOpId('rec') + ':sterdone' }],
              preconditions: { inSterilization: true, processed: false }
            };
          }
        });
        haptic('on');
        return;
      }

      // 2. If already processed -> Reopen / undo
      if(b.processed){
        runStationCommand({
          command: 'process-reopen',
          ids: [batchId],
          view: 'overzicht',
          build: function(b, now){
            return {
              fields: { processed: false, returned: false, inSterilization: false, reopenedAt: now, reopenedBy: currentUser },
              historyEvents: [{ action: 'Heropend', time: now, user: currentUser, eventId: newOpId('rec') + ':reopen' }],
              preconditions: { processed: true }
            };
          }
        });
        haptic('off');
        return;
      }

      // 3. Not processed yet
      if(isSterile){
        openSterilizeModal(b.id, b.code, room);
      } else {
        runStationCommand({
          command: 'process-direct',
          ids: [batchId],
          view: 'overzicht',
          build: function(b, now){
            return {
              fields: { processed: true, processedAt: now, processedBy: currentUser },
              historyEvents: [{ action: 'Verwerkt', time: now, user: currentUser, eventId: newOpId('rec') + ':proc' }],
              preconditions: { processed: false, returned: false }
            };
          }
        });
        haptic('on');
      }
    });
  });

  // Event handlers for Teruggebracht buttons -> Moves directly to Archief!
  list.querySelectorAll('.teruggebracht-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      if(isOverzichtMultiSelect){
        e.preventDefault();
        e.stopPropagation();
        var card = btn.closest('.overzicht-card');
        if(card && card.dataset.batchId) toggleMultiSelectBatch(card.dataset.batchId);
        return;
      }
      var batchId = btn.dataset.id;
      var action = btn.dataset.action;
      var b = getStationBatchById(batchId);
      if(!b) return;
      if(guardAction()) return;
      var now = new Date().toISOString();
      if(!b.history) b.history = [];

      if(action === 'return'){
        returnStationBatch(b);
      } else if(action === 'undo-return'){
        undoReturnStationBatch(b);
      }
    });
  });

  list.querySelectorAll('.del-batch-btn').forEach(function(btn){
    btn.addEventListener('click', function(e){
      e.stopPropagation();
      var batchId = btn.dataset.deleteBatch;
      var b = getStationBatchById(batchId);
      if(!b) return;
      if(guardAction()) return;
      if(confirm('Weet je zeker dat je deze batch voor kamer ' + fmtCode(b.code) + ' wilt verwijderen?')){
        var code = b.code;
        removeStationBatch(batchId);
        haptic('off');
        renderStationOverzicht();
        showToast('Batch voor ' + fmtCode(code) + ' verwijderd');
      }
    });
  });

  updateMultiSelectUI();

  // Smooth scroll anchoring if a batch was highlighted/updated
  if(highlightBatchId){
    var targetCard = document.getElementById('ov-' + highlightBatchId);
    if(targetCard && typeof targetCard.scrollIntoView === 'function'){
      try {
        targetCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch(e){}
    }
  }
}

// Modal event listeners
var sterilizeModalX = document.getElementById('sterilizeModalX');
var sterilizeCancelBtn = document.getElementById('sterilizeCancelBtn');
var sterilizeDirectDoneBtn = document.getElementById('sterilizeDirectDoneBtn');

if(sterilizeModalX) sterilizeModalX.addEventListener('click', closeSterilizeModal);
if(sterilizeCancelBtn) sterilizeCancelBtn.addEventListener('click', closeSterilizeModal);
if(sterilizeDirectDoneBtn){
  sterilizeDirectDoneBtn.addEventListener('click', function(){
    chooseSterilizationMethod('Direct');
  });
}

document.querySelectorAll('.sterilize-opt-btn').forEach(function(btn){
  btn.addEventListener('click', function(){
    var m = btn.dataset.method;
    chooseSterilizationMethod(m);
  });
});

var wasmachineModalX = document.getElementById('wasmachineModalX');
var wasmachineCancelBtn = document.getElementById('wasmachineCancelBtn');
if(wasmachineModalX) wasmachineModalX.addEventListener('click', closeWasmachineModal);
if(wasmachineCancelBtn) wasmachineCancelBtn.addEventListener('click', closeWasmachineModal);
document.querySelectorAll('[data-wasmachine]').forEach(function(btn){
  btn.addEventListener('click', function(){
    chooseWasmachine(btn.dataset.wasmachine);
  });
});

var droogkastModalX = document.getElementById('droogkastModalX');
var droogkastCancelBtn = document.getElementById('droogkastCancelBtn');
if(droogkastModalX) droogkastModalX.addEventListener('click', closeDroogkastModal);
if(droogkastCancelBtn) droogkastCancelBtn.addEventListener('click', closeDroogkastModal);
document.querySelectorAll('[data-droogkast]').forEach(function(btn){
  btn.addEventListener('click', function(){
    chooseDroogkast(btn.dataset.droogkast);
  });
});

// Batch Notitie modal listeners
var batchNoteModalX = document.getElementById('batchNoteModalX');
var batchNoteCancelBtn = document.getElementById('batchNoteCancelBtn');
var batchNoteSaveBtn = document.getElementById('batchNoteSaveBtn');
var batchNoteDeleteBtn = document.getElementById('batchNoteDeleteBtn');
var batchNoteForm = document.getElementById('batchNoteForm');
var batchNoteModal = document.getElementById('batchNoteModal');

if(batchNoteModalX) batchNoteModalX.addEventListener('click', closeBatchNoteModal);
if(batchNoteCancelBtn) batchNoteCancelBtn.addEventListener('click', closeBatchNoteModal);
if(batchNoteForm){
  batchNoteForm.addEventListener('submit', function(e){
    e.preventDefault();
    var inp = document.getElementById('batchNoteInput');
    saveBatchNote(inp ? inp.value : '');
  });
}
if(batchNoteSaveBtn){
  batchNoteSaveBtn.addEventListener('click', function(e){
    e.preventDefault();
    var inp = document.getElementById('batchNoteInput');
    saveBatchNote(inp ? inp.value : '');
  });
}
if(batchNoteDeleteBtn){
  batchNoteDeleteBtn.addEventListener('click', function(e){
    e.preventDefault();
    saveBatchNote('');
  });
}
if(batchNoteModal){
  batchNoteModal.addEventListener('click', function(e){
    if(e.target === batchNoteModal) closeBatchNoteModal();
  });
}


// Multi-Select & Bulk Action bar listeners
var ovSelectModeBtn = document.getElementById('ovSelectModeBtn');
if(ovSelectModeBtn){
  ovSelectModeBtn.addEventListener('click', toggleMultiSelectModeManual);
}

var bulkWasmachineBtn = document.getElementById('bulkWasmachineBtn');
if(bulkWasmachineBtn){
  bulkWasmachineBtn.addEventListener('click', function(){
    if(!selectedOverzichtBatchIds.length){
      showToast('Selecteer eerst een of meerdere kamers');
      return;
    }
    openWasmachineModal(selectedOverzichtBatchIds);
  });
}

var bulkDroogkastBtn = document.getElementById('bulkDroogkastBtn');
if(bulkDroogkastBtn){
  bulkDroogkastBtn.addEventListener('click', function(){
    if(!selectedOverzichtBatchIds.length){
      showToast('Selecteer eerst een of meerdere kamers');
      return;
    }
    var num = bulkDroogkastBtn.dataset.droogkastNum;
    if(num){
      openDroogkastModal(selectedOverzichtBatchIds);
      chooseDroogkast(num);
    } else {
      openDroogkastModal(selectedOverzichtBatchIds);
    }
  });
}

var bulkDroogkastManualBtn = document.getElementById('bulkDroogkastManualBtn');
if(bulkDroogkastManualBtn){
  bulkDroogkastManualBtn.addEventListener('click', function(){
    if(!selectedOverzichtBatchIds.length){
      showToast('Selecteer eerst een of meerdere kamers');
      return;
    }
    openDroogkastModal(selectedOverzichtBatchIds);
  });
}

var bulkCancelBtn = document.getElementById('bulkCancelBtn');
if(bulkCancelBtn){
  bulkCancelBtn.addEventListener('click', exitMultiSelectMode);
}

document.addEventListener('keydown', function(e){
  if(e.key === 'Escape' && isOverzichtMultiSelect){
    exitMultiSelectMode();
  }
});

function renderStationKamers(){
  var list = document.getElementById('kamersList');
  if(!list) return;
  var floors = [], floorMap = {};
  allRooms.forEach(function(r){
    var fl = r.code.split('.')[0];
    if(!floorMap[fl]){ floorMap[fl]=[]; floors.push(fl); }
    floorMap[fl].push(r);
  });

  list.innerHTML = floors.map(function(fl){
    var rooms = floorMap[fl];
    var flBatches = 0;
    rooms.forEach(function(r){
      flBatches += getActiveStationBatchesForRoom(r.code).length;
    });

    var rows = rooms.map(function(r){
      var batches = getActiveStationBatchesForRoom(r.code);
      var count = batches.length;
      var niet = isNietSteriel(r.sterile);
      var isRecv = count > 0;
      var btnText = isRecv ? ('&#10003; Ontvangen' + (count > 1 ? ' (' + count + 'x)' : '')) : '+ Ontvangen';

      return '<div class="room-row'+(isRecv?' received':'')+'" id="kr-'+r.code.replace(/\./g,'-')+'">'
        + '<div class="room-dot"></div>'
        + '<div class="room-row-info">'
          + '<div class="room-row-code">'+fmtCode(r.code)+'</div>'
          + '<div class="room-row-area">'+escapeHtml(r.area || '')+'</div>'
          + '<div class="room-row-sterile" style="color:'+(niet?'var(--c-danger)':'var(--c-success)')+'">'+escapeHtml(r.sterile || '')+'</div>'
        + '</div>'
        + '<div style="display:flex;align-items:center;gap:6px;">'
          + '<button class="recv-btn" data-station-recv="'+r.code+'">'+btnText+'</button>'
          + (isRecv ? '<button type="button" class="recv-cancel-btn" data-station-cancel="'+r.code+'" title="Verwijder laatste batch" style="width:28px;height:28px;border-radius:50%;background:var(--c-surface2);border:1px solid var(--c-border);color:var(--c-muted);font-size:16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;line-height:1;">&times;</button>' : '')
        + '</div>'
        + '</div>';
    }).join('');

    return '<div class="floor-group">'
      + '<div class="floor-header">'
        + '<div class="floor-badge">'+fl+'</div>'
        + '<div class="floor-header-info">'
          + '<div class="floor-header-title">Verdieping '+fl+'</div>'
          + '<div class="floor-header-sub">'+flBatches+' geregistreerd</div>'
        + '</div>'
      + '</div>'
      + rows
      + '</div>';
  }).join('');

  list.querySelectorAll('[data-station-recv]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var code = this.dataset.stationRecv;
      // Double-tap guard: block if a batch was added for this room in the last 3 seconds
      var recent = (stationState.entries || []).find(function(b){
        return b.code === code && b.source === 'station' && b.receivedBy === currentUser
          && (Date.now() - new Date(b.receivedAt).getTime()) < 3000;
      });
      if(recent){ showToast('Al geregistreerd — wacht even.'); return; }
      if(guardAction()) return;
      addStationBatch(code, 'station', currentUser);
      haptic('on');
      renderStationKamers();
      showToast(fmtCode(code) + ' geregistreerd als ontvangen');
    });
  });

  list.querySelectorAll('[data-station-cancel]').forEach(function(btn){
    btn.addEventListener('click', function(e){
      e.stopPropagation();
      var code = this.dataset.stationCancel;
      if(guardAction()) return;
      var batches = getActiveStationBatchesForRoom(code);
      if(batches.length > 0){
        var last = batches[batches.length - 1];
        removeStationBatch(last.id);
        haptic('off');
        renderStationKamers();
        showToast('Batch voor ' + fmtCode(code) + ' verwijderd');
      }
    });
  });
}

function doStationSearch(){
  // Phase 5B: an explicit search (clear button, intake action, view switch or
  // scanner/Enter path) always cancels any pending debounced render, so no
  // stale delayed search can overwrite it.
  if(stationSearchDebounceTimer){ clearTimeout(stationSearchDebounceTimer); stationSearchDebounceTimer = null; }
  var inp = document.getElementById('stationSearchInput');
  var val = (inp ? inp.value : '').trim().toLowerCase();
  var c = document.getElementById('stationSearchResults');
  if(!c) return;
  if(!val){
    c.innerHTML = '<div class="empty-state">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="width:40px;height:40px;margin:0 auto 12px;opacity:.3;"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>'
      + 'Typ een kamernummer om direct te zoeken</div>';
    return;
  }
  var found = allRooms.filter(function(r){
    var raw = r.code.replace(/\./g,'').toLowerCase();
    var codeLower = r.code.toLowerCase();
    return raw.startsWith(val) || codeLower.startsWith(val);
  });
  if(!found.length){
    c.innerHTML = '<div class="empty-state">Geen kamers gevonden voor "'+escapeHtml(val)+'"</div>';
    return;
  }
  c.innerHTML = found.map(function(room){
    var batches = getActiveStationBatchesForRoom(room.code);
    var count = batches.length;
    var niet = isNietSteriel(room.sterile);
    var tagBg = niet ? 'color-mix(in srgb,var(--c-danger) 12%,transparent)' : 'color-mix(in srgb,var(--c-success) 12%,transparent)';
    var tagColor = niet ? 'var(--c-danger)' : 'var(--c-success)';
    var isRecv = count > 0;
    var btnText = isRecv ? ('&#10003; Ontvangen' + (count > 1 ? ' (' + count + 'x)' : '')) : '+ Ontvangen';

    return '<div style="background:var(--c-surface);border:1px solid var(--c-border);border-left:4px solid '+(niet?'var(--c-danger)':'var(--c-success)')+';border-radius:var(--r-lg);padding:var(--s4);margin-bottom:var(--s3);">'
      + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:var(--s2);">'
        + '<span style="font-size:17px;font-weight:800;">'+fmtCode(room.code)+'</span>'
        + '<div style="display:flex;align-items:center;gap:6px;">'
          + '<span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:'+tagBg+';color:'+tagColor+';">'+(niet?'Niet steriel':'Steriel')+'</span>'
          + '<button style="padding:6px 14px;border-radius:99px;font-size:12px;font-weight:700;border:1.5px solid '+(isRecv?'var(--c-accent)':'var(--c-border)')+';background:'+(isRecv?'var(--c-accent)':'var(--c-surface2)')+';color:'+(isRecv?'#fff':'var(--c-muted)')+';touch-action:manipulation;" data-search-code="'+room.code+'">'+btnText+'</button>'
          + (isRecv ? '<button type="button" data-search-cancel="'+room.code+'" title="Verwijder laatste batch" style="width:28px;height:28px;border-radius:50%;background:var(--c-surface2);border:1px solid var(--c-border);color:var(--c-muted);font-size:16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;line-height:1;">&times;</button>' : '')
        + '</div>'
      + '</div>'
      + '<div style="font-size:12px;color:var(--c-muted);margin-bottom:4px;">'+escapeHtml(room.area || '')+'</div>'
      + '<div style="font-size:13px;font-weight:600;">'+escapeHtml(room.sterile || '')+'</div>'
      + (room.note && !niet ? '<div style="font-size:12px;color:var(--c-muted);margin-top:6px;padding-top:6px;border-top:1px solid var(--c-border);">'+escapeHtml(room.note)+'</div>' : '')
      + '</div>';
  }).join('');

  c.querySelectorAll('[data-search-code]').forEach(function(btn){
    btn.addEventListener('click', function(e){
      e.preventDefault();
      var code = btn.dataset.searchCode;
      // Double-tap guard: block if a batch was added for this room in the last 3 seconds
      var recentSearch = (stationState.entries || []).find(function(b){
        return b.code === code && b.source === 'station' && b.receivedBy === currentUser
          && (Date.now() - new Date(b.receivedAt).getTime()) < 3000;
      });
      if(recentSearch){ showToast('Al geregistreerd — wacht even.'); return; }
      if(guardAction()) return;
      addStationBatch(code, 'station', currentUser);
      haptic('on');
      showToast(fmtCode(code) + ' geregistreerd als ontvangen');
      var inp = document.getElementById('stationSearchInput');
      if(inp){
        inp.focus();
        setTimeout(function(){
          inp.value = '';
          doStationSearch();
        }, 150);
      }
    });
  });

  c.querySelectorAll('[data-search-cancel]').forEach(function(btn){
    btn.addEventListener('click', function(e){
      e.preventDefault();
      e.stopPropagation();
      var code = btn.dataset.searchCancel;
      if(guardAction()) return;
      var batches = getActiveStationBatchesForRoom(code);
      if(batches.length > 0){
        var last = batches[batches.length - 1];
        removeStationBatch(last.id);
        haptic('off');
        doStationSearch();
        showToast('Batch voor ' + fmtCode(code) + ' verwijderd');
      }
    });
  });
}

// Phase 5B: short debounce (~120 ms) for TYPED search input only. Explicit
// paths stay immediate: clear button, intake actions, view switch and any
// Enter/scanner handling call doStationSearch() directly (and cancel the
// pending debounce there).
var stationSearchDebounceTimer = null;
function doStationSearchDebounced(){
  var inp = document.getElementById('stationSearchInput');
  var val = inp ? inp.value : '';
  if(stationSearchDebounceTimer) clearTimeout(stationSearchDebounceTimer);
  stationSearchDebounceTimer = setTimeout(function(){
    stationSearchDebounceTimer = null;
    // Stale guard: never run a delayed search after the user left the search
    // view or changed the input meanwhile.
    if(stationState.activeView !== 'zoeken') return;
    var cur = document.getElementById('stationSearchInput');
    if(!cur || cur.value !== val) return;
    doStationSearch();
  }, 120);
}
var stationSearchInp = document.getElementById('stationSearchInput');
if(stationSearchInp) stationSearchInp.addEventListener('input', doStationSearchDebounced);
var clearStationSearch = document.getElementById('clearStationSearch');
if(clearStationSearch) clearStationSearch.addEventListener('click', function(e){
  e.preventDefault();
  if(stationSearchInp) stationSearchInp.value = '';
  doStationSearch();
  if(stationSearchInp) stationSearchInp.focus();
});

function renderStationArchief(){
  var list = document.getElementById('archiefList');
  var arch = stationState.archive || [];
  var countEl = document.getElementById('archiefCount');
  if(countEl) countEl.textContent = arch.length;
  if(!list) return;
  if(!arch.length){
    list.innerHTML = '<div class="empty-state"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="width:40px;height:40px;margin:0 auto 12px;opacity:.3;"><path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/></svg>Geen verwerkte kamers gearchiveerd.</div>';
    return;
  }
  var rev = arch.slice().sort(function(a,b){
    var ta = a.archivedAt || '';
    var tb = b.archivedAt || '';
    return ta > tb ? -1 : ta < tb ? 1 : 0;
  });

  list.innerHTML = rev.map(function(item){
    var historyHtml = renderRoomHistoryHtml(item);
    var niet = isNietSteriel(item.sterile);
    var badgeCol = niet ? 'var(--c-danger)' : 'var(--c-success)';

    return '<div class="room-row" style="flex-direction:column;align-items:flex-start;opacity:0.95;margin-bottom:var(--s2);border-left:4px solid ' + badgeCol + ';">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;width:100%;">'
        + '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">'
          + '<div class="room-row-code">'+fmtCode(item.code)+'</div>'
          + (item.returned
              ? '<span style="font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:4px;background:color-mix(in srgb,#7c3aed 16%,transparent);color:#7c3aed;">Teruggebracht' + (item.returnedBy ? ' ('+escapeHtml(item.returnedBy)+')' : '') + '</span>'
              : '<button class="teruggebracht-btn" data-arch-return="'+item.id+'" style="padding:2px 8px;font-size:11px;">Terugbrengen</button>')
          + '<span style="font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:4px;background:color-mix(in srgb,var(--c-success) 15%,transparent);color:var(--c-success);">Gearchiveerd</span>'
        + '</div>'
        + '<div style="display:flex;align-items:center;gap:8px;">'
          + '<div class="room-row-area">'+escapeHtml(item.area || '')+'</div>'
          + '<button type="button" class="arch-restore-btn" data-restore-id="'+item.id+'" title="Heropenen naar Overzicht" style="background:none;border:none;color:var(--c-muted);font-size:11px;cursor:pointer;padding:2px 4px;text-decoration:underline;">Heropenen</button>'
        + '</div>'
      + '</div>'
      + '<div style="display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--c-muted);margin-top:6px;width:100%;">'
        + historyHtml
      + '</div>'
      + '</div>';
  }).join('');

  list.querySelectorAll('[data-arch-return]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var id = btn.dataset.archReturn;
      if(guardAction()) return;
      markArchivedReturned(id);
    });
  });

  list.querySelectorAll('[data-restore-id]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var id = btn.dataset.restoreId;
      if(guardAction()) return;
      restoreArchivedBatch(id);
    });
  });
}

function archiveProcessedBatches(){
    if(guardAction()) return;
    var toArchive = (stationState.entries || []).filter(function(b){ return b.processed; });
    if(!toArchive.length){
      showToast('Geen verwerkte kamers om te archiveren.');
      return;
    }
    var nowMs = Date.now();
    if(!stationRecordBridgeActive()){
      if(!stationState.archive) stationState.archive = [];
      toArchive.forEach(function(b, i){
        var archTime = new Date(nowMs + i).toISOString();
        stationState.archive.push(buildArchItemFromBatch(b, archTime, !!b.returned, null));
      });
      var archivedIds = {};
      toArchive.forEach(function(b){ archivedIds[b.id] = true; });
      stationState.entries = (stationState.entries || []).filter(function(b){ return !archivedIds[b.id]; });
      haptic('on');
      saveStationState();
      updateStationBadge();
      renderStationOverzicht();
      if(stationState.activeView === 'archief') renderStationArchief();
      showToast(toArchive.length + ' batches gearchiveerd');
      return;
    }
    // Engine active: ONE batch.archiveBulk op with per-id field patches.
    var perId = {};
    toArchive.forEach(function(b, i){
      var archTime = new Date(nowMs + i).toISOString();
      perId[b.id] = { fields: archiveFieldsFromItem(buildArchItemFromBatch(b, archTime, !!b.returned, null)) };
    });
    var bulkOp = enqueueStationRecordOp('batch.archiveBulk', {
      ids: toArchive.map(function(b){ return b.id; }),
      perId: perId
    }, { actor: currentUser, generation: currentDayGeneration() });
    if(!bulkOp){ showToast('Archiveren mislukt – probeer opnieuw.'); return; }
    // Optimistic local mirror: the record queue is the only durable write.
    // A standalone commit already moved the batches durably, so the mirror
    // runs only when the engine did not apply the op (recordOpNeedsMirror).
    if(recordOpNeedsMirror(bulkOp)){
      if(!stationState.archive) stationState.archive = [];
      toArchive.forEach(function(b, i){
        var archTime = new Date(nowMs + i).toISOString();
        stationState.archive.push(buildArchItemFromBatch(b, archTime, !!b.returned, null));
      });
      var archivedIdsBulk = {};
      toArchive.forEach(function(b){ archivedIdsBulk[b.id] = true; });
      stationState.entries = (stationState.entries || []).filter(function(b){ return !archivedIdsBulk[b.id]; });
    }
    haptic('on');
    updateStationBadge();
    renderStationOverzicht();
    if(stationState.activeView === 'archief') renderStationArchief();
    showToast(toArchive.length + ' batches gearchiveerd');
}
var archiveBtn = document.getElementById('archiveBtn');
if(archiveBtn){
  archiveBtn.addEventListener('click', function(){ archiveProcessedBatches(); });
}

// Filter pill click listeners
document.querySelectorAll('.ov-filter-btn').forEach(function(b){
  b.addEventListener('click', function(){
    setOverzichtFilter(this.dataset.filter);
  });
});

// Sort button click listeners
var ovSortTimeBtn = document.getElementById('ovSortTimeBtn');
if(ovSortTimeBtn){
  ovSortTimeBtn.addEventListener('click', function(){
    setOverzichtSort('time');
  });
}
var ovSortLabBtn = document.getElementById('ovSortLabBtn');
if(ovSortLabBtn){
  ovSortLabBtn.addEventListener('click', function(){
    setOverzichtSort('lab');
  });
}

var clearBtn = document.getElementById('clearBtn');
if(clearBtn){
  clearBtn.addEventListener('click', function(){
    if(guardAction()) return;
    if(!users[currentUser] || users[currentUser].role !== 'admin'){
    showToast('Alleen de admin kan de week afsluiten.');
    return;
  }
    
    // Update live preview in closeDayModal
    var records = getTodayExportRecords();
    if(!Array.isArray(records)) records = Object.values(records);
    var recCount = records.length;
    var sterCount = 0;
    records.forEach(function(r){
      var isSterile = !isNietSteriel(r.sterile);
      var isSterilizedOrInProcess = (r.status && (r.status.indexOf('Gesteriliseerd') >= 0 || r.status.indexOf('In ') === 0));
      if(isSterilizedOrInProcess || isSterile){
        sterCount++;
      }
    });

    var sumEl = document.getElementById('closeDaySummaryText');
    var brkEl = document.getElementById('closeDayBreakdownText');
    if(sumEl) sumEl.textContent = recCount + ' geregistreerde batches deze week';
    if(brkEl){
      brkEl.textContent = recCount > 0 
        ? (sterCount + ' gesteriliseerd · ' + Math.max(0, recCount - sterCount) + ' niet-steriel verwerkt')
        : 'Geen batches geregistreerd deze week';
    }

    var modal = document.getElementById('closeDayModal');
    if(modal) modal.classList.add('open');
  });
}

/* --- EXPORT TO EXCEL & DAG AFSLUITEN WORKFLOW --- */
function escapeCsv(val){
  if(val == null) return '';
  var str = String(val);
  if(/^[=+\-@\t\r]/.test(str)){
    str = "'" + str;
  }
  if(str.indexOf(';') >= 0 || str.indexOf('"') >= 0 || str.indexOf('\n') >= 0 || str.indexOf('\r') >= 0){
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function getRoomLookup(code){
  var found = allRooms.find(function(r){ return r.code === code; });
  return found || { code: code, area: '', sterile: '' };
}

function parseExportRecord(batchOrItem, isArchive){
  var code = batchOrItem.code;
  var info = getRoomLookup(code);
  var sterileRule = batchOrItem.sterile || info.sterile || '';
  var isSterile = !isNietSteriel(sterileRule);

  var opgehaaldDoor = '';
  var opgehaaldTijd = '';
  var ontvangenDoor = '';
  var ontvangenTijd = '';
  var wasmachineName = batchOrItem.wasmachine || '';
  var wasmachineTijd = batchOrItem.wasmachineAt ? fmtDateTime(batchOrItem.wasmachineAt).split(' ')[0] : '';
  var wasmachineDoor = batchOrItem.wasmachineBy || '';
  var droogkastName = batchOrItem.droogkast || '';
  var droogkastTijd = batchOrItem.droogkastAt ? fmtDateTime(batchOrItem.droogkastAt).split(' ')[0] : '';
  var droogkastDoor = batchOrItem.droogkastBy || '';
  var sterilisatieMethod = batchOrItem.sterilizationMethod || '';
  var sterilisatieTijd = batchOrItem.sterilizationStartedAt ? fmtDateTime(batchOrItem.sterilizationStartedAt).split(' ')[0] : '';
  var sterilisatieDoor = batchOrItem.sterilizationStartedBy || '';
  var verwerktDoor = batchOrItem.processedBy || '';
  var verwerktTijd = batchOrItem.processedAt ? fmtDateTime(batchOrItem.processedAt).split(' ')[0] : '';
  var teruggebrachtDoor = batchOrItem.returnedBy || '';
  var teruggebrachtTijd = batchOrItem.returnedAt ? fmtDateTime(batchOrItem.returnedAt).split(' ')[0] : '';

  // Scan through history for precise actions and timestamps
  if(batchOrItem.history && batchOrItem.history.length){
    batchOrItem.history.forEach(function(ev){
      if(ev.action === 'Opgehaald' && !opgehaaldDoor){
        opgehaaldDoor = ev.user || '';
        opgehaaldTijd = ev.time ? fmtDateTime(ev.time).split(' ')[0] : '';
      }
      if(ev.action === 'Ontvangen' && !ontvangenDoor){
        ontvangenDoor = ev.user || '';
        ontvangenTijd = ev.time ? fmtDateTime(ev.time).split(' ')[0] : '';
      }
      if(ev.action.indexOf('In Wasmachine') === 0 && !wasmachineTijd){
        var wmMatch = ev.action.match(/In (Wasmachine \d)/);
        if(wmMatch) wasmachineName = wmMatch[1];
        wasmachineTijd = ev.time ? fmtDateTime(ev.time).split(' ')[0] : '';
        wasmachineDoor = ev.user || '';
      }
      if(ev.action.indexOf('In Droogkast') === 0 && !droogkastTijd){
        var dkMatch = ev.action.match(/In (Droogkast \d)/);
        if(dkMatch) droogkastName = dkMatch[1];
        droogkastTijd = ev.time ? fmtDateTime(ev.time).split(' ')[0] : '';
        droogkastDoor = ev.user || '';
      }
      if((ev.action.indexOf('In Autoclaaf') === 0 || ev.action.indexOf('In Hetelucht') === 0 || ev.action.indexOf('In Beide') === 0) && !sterilisatieTijd){
        var stMatch = ev.action.match(/In (.+)/);
        if(stMatch) sterilisatieMethod = stMatch[1];
        sterilisatieTijd = ev.time ? fmtDateTime(ev.time).split(' ')[0] : '';
        sterilisatieDoor = ev.user || '';
      }
      if(ev.action.indexOf('Gesteriliseerd') >= 0 && !sterilisatieMethod){
        var gMatch = ev.action.match(/Gesteriliseerd \((.+)\)/);
        if(gMatch) sterilisatieMethod = gMatch[1];
        if(!sterilisatieTijd && ev.time){
          sterilisatieTijd = fmtDateTime(ev.time).split(' ')[0];
          sterilisatieDoor = ev.user || '';
        }
      }
      if(ev.action === 'Verwerkt (Direct)' && !sterilisatieMethod){
        sterilisatieMethod = 'Direct';
        if(!sterilisatieTijd && ev.time) sterilisatieTijd = fmtDateTime(ev.time).split(' ')[0];
      }
      if(ev.action === 'Verwerkt' && !verwerktDoor){
        verwerktDoor = ev.user || '';
        verwerktTijd = ev.time ? fmtDateTime(ev.time).split(' ')[0] : '';
      }
      if(ev.action === 'Teruggebracht' && !teruggebrachtDoor){
        teruggebrachtDoor = ev.user || '';
        teruggebrachtTijd = ev.time ? fmtDateTime(ev.time).split(' ')[0] : '';
      }
    });
  }

  // Fallbacks to top-level properties
  if(!opgehaaldDoor && batchOrItem.pickedUpBy){
    opgehaaldDoor = batchOrItem.pickedUpBy;
    opgehaaldTijd = batchOrItem.pickedUpAt ? fmtDateTime(batchOrItem.pickedUpAt).split(' ')[0] : '';
  }
  if(!ontvangenDoor && batchOrItem.receivedBy){
    ontvangenDoor = batchOrItem.receivedBy;
    ontvangenTijd = batchOrItem.receivedAt ? fmtDateTime(batchOrItem.receivedAt).split(' ')[0] : '';
  }
  if(!wasmachineDoor && batchOrItem.wasmachineBy){
    wasmachineDoor = batchOrItem.wasmachineBy;
    wasmachineTijd = batchOrItem.wasmachineAt ? fmtDateTime(batchOrItem.wasmachineAt).split(' ')[0] : '';
  }
  if(!droogkastDoor && batchOrItem.droogkastBy){
    droogkastDoor = batchOrItem.droogkastBy;
    droogkastTijd = batchOrItem.droogkastAt ? fmtDateTime(batchOrItem.droogkastAt).split(' ')[0] : '';
  }
  if(!sterilisatieDoor && batchOrItem.sterilizationStartedBy){
    sterilisatieDoor = batchOrItem.sterilizationStartedBy;
    sterilisatieTijd = batchOrItem.sterilizationStartedAt ? fmtDateTime(batchOrItem.sterilizationStartedAt).split(' ')[0] : '';
  }
  if(!verwerktDoor && batchOrItem.processedBy){
    verwerktDoor = batchOrItem.processedBy;
    verwerktTijd = batchOrItem.processedAt ? fmtDateTime(batchOrItem.processedAt).split(' ')[0] : '';
  }
  if(!teruggebrachtDoor && (batchOrItem.returnedBy || batchOrItem.returned)){
    teruggebrachtDoor = batchOrItem.returnedBy || '';
    teruggebrachtTijd = batchOrItem.returnedAt ? fmtDateTime(batchOrItem.returnedAt).split(' ')[0] : '';
  }

  var primaryIso = batchOrItem.receivedAt || batchOrItem.pickedUpAt || batchOrItem.wasmachineAt || batchOrItem.droogkastAt || batchOrItem.inProgressAt || batchOrItem.processedAt || batchOrItem.returnedAt || (isArchive ? batchOrItem.archivedAt : '') || '';

  var pickedByFormatted = (opgehaaldDoor && opgehaaldDoor !== '-')
    ? (opgehaaldDoor + (opgehaaldTijd ? ' om ' + opgehaaldTijd : ''))
    : '-';
  var receivedByFormatted = (ontvangenDoor && ontvangenDoor !== '-')
    ? (ontvangenDoor + (ontvangenTijd ? ' om ' + ontvangenTijd : ''))
    : '-';
  var wasmachineFormatted = wasmachineName
    ? (wasmachineName + (wasmachineTijd ? ' om ' + wasmachineTijd : '') + (wasmachineDoor ? ' (' + wasmachineDoor + ')' : ''))
    : '-';
  var droogkastFormatted = droogkastName
    ? (droogkastName + (droogkastTijd ? ' om ' + droogkastTijd : '') + (droogkastDoor ? ' (' + droogkastDoor + ')' : ''))
    : '-';
  var sterilizeFormatted = '-';
  if(sterilisatieMethod){
    sterilizeFormatted = sterilisatieMethod + (sterilisatieTijd ? ' om ' + sterilisatieTijd : '') + (sterilisatieDoor ? ' (' + sterilisatieDoor + ')' : '');
  } else if(!isSterile){
    sterilizeFormatted = 'N.v.t. (niet steriel)';
  }

  var processedByFormatted = (verwerktDoor && verwerktDoor !== '-')
    ? (verwerktDoor + (verwerktTijd ? ' om ' + verwerktTijd : ''))
    : '-';
  var returnedByFormatted = (teruggebrachtDoor && teruggebrachtDoor !== '-')
    ? (teruggebrachtDoor + (teruggebrachtTijd ? ' om ' + teruggebrachtTijd : ''))
    : '-';

  var statusStr = 'Ontvangen';
  if(batchOrItem.returned || teruggebrachtDoor){
    statusStr = 'Teruggebracht';
  } else if(batchOrItem.processed){
    if(sterilisatieMethod && sterilisatieMethod !== 'Direct'){
      statusStr = 'Gesteriliseerd (' + sterilisatieMethod + ')';
    } else if(sterilisatieMethod === 'Direct'){
      statusStr = 'Gesteriliseerd (Direct)';
    } else if(isSterile){
      statusStr = 'Gesteriliseerd';
    } else {
      statusStr = 'Verwerkt';
    }
  } else if(batchOrItem.inSterilization){
    statusStr = 'In ' + (batchOrItem.sterilizationMethod || 'Sterilisator');
  } else if(batchOrItem.droogkast){
    statusStr = batchOrItem.droogkast;
  } else if(batchOrItem.wasmachine){
    statusStr = batchOrItem.wasmachine;
  } else if(batchOrItem.inProgress){
    statusStr = 'In behandeling';
  } else if(batchOrItem.source === 'ronde' || batchOrItem.pickedUp){
    statusStr = 'Opgehaald';
  } else if(isArchive){
    statusStr = 'Gearchiveerd';
  }

  var dateVal = (isArchive && batchOrItem.archivedAt)
    ? new Date(batchOrItem.archivedAt).toLocaleDateString('nl-NL')
    : (primaryIso ? new Date(primaryIso).toLocaleDateString('nl-NL') : new Date().toLocaleDateString('nl-NL'));

  var timeVal = opgehaaldTijd || ontvangenTijd || wasmachineTijd || droogkastTijd || verwerktTijd || teruggebrachtTijd || '';

  var noteText = batchOrItem.note || '';
  var noteBy = batchOrItem.noteBy || '';
  var noteAt = batchOrItem.noteAt ? fmtDateTime(batchOrItem.noteAt) : '';

  if(!noteText && batchOrItem.history){
    batchOrItem.history.forEach(function(h){
      if(h.action && h.action.indexOf('Notitie: ') === 0){
        noteText = h.action.replace('Notitie: ', '');
        noteBy = h.user || noteBy;
        noteAt = h.time ? fmtDateTime(h.time) : noteAt;
      }
    });
  }

  var isDirectSterilize = !wasmachineName && (Boolean(sterilisatieMethod) || Boolean(batchOrItem.inSterilization));

  return {
    iso: primaryIso,
    date: dateVal,
    time: timeVal,
    receivedTime: ontvangenTijd,
    code: code,
    area: info.area || batchOrItem.area || '',
    sterile: sterileRule || '-',
    isSterile: isSterile,
    status: statusStr,
    pickedBy: pickedByFormatted,
    receivedBy: receivedByFormatted,
    wasmachineInfo: wasmachineFormatted,
    droogkastInfo: droogkastFormatted,
    sterilizeInfo: sterilizeFormatted,
    processedBy: processedByFormatted,
    returnedBy: returnedByFormatted,
    pickedByName: opgehaaldDoor || '-',
    receivedByName: ontvangenDoor || '-',
    wasmachineByName: wasmachineDoor || '-',
    droogkastByName: droogkastDoor || '-',
    sterilizeByName: sterilisatieDoor || '-',
    processedByName: verwerktDoor || '-',
    returnedByName: teruggebrachtDoor || '-',
    note: noteText,
    noteBy: noteBy || '-',
    noteAt: noteAt || '-',
    isDirectSterilize: isDirectSterilize
  };
}

function getTodayExportRecords(){
  var records = [];

  (stationState.archive || []).forEach(function(item){
    records.push(parseExportRecord(item, true));
  });

  (stationState.entries || []).forEach(function(b){
    records.push(parseExportRecord(b, false));
  });

  return records;
}

function getIsoWeekNumber(d){
  var date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  var yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
}

/* --- XLSX lazy loader ---
   xlsx.full.min.js (~882 KB) is no longer loaded in <head> (was render-blocking and the
   main first-paint delay). It is fetched once, on the first export attempt. While loading
   the button is disabled to prevent double exports. If the script cannot be fetched the
   function rejects and exportWeekToExcel falls back to CSV (existing behaviour).
   window.XLSX is only defined after the library has executed (SheetJS UMD global). */
var xlsxLoadPromise = null;
function ensureXlsx(){
  if(typeof XLSX !== 'undefined') return Promise.resolve(true);
  if(xlsxLoadPromise) return xlsxLoadPromise;
  xlsxLoadPromise = new Promise(function(resolve, reject){
    var s = document.createElement('script');
    s.src = './js/vendor/xlsx.full.min.js';
    s.async = true;
    var settled = false;
    s.onload = function(){
      if(settled) return; settled = true;
      resolve(typeof XLSX !== 'undefined');
    };
    s.onerror = function(){
      if(settled) return; settled = true;
      xlsxLoadPromise = null; // allow a retry on the next export attempt
      reject(new Error('XLSX library kon niet geladen worden.'));
    };
    document.head.appendChild(s);
  });
  return xlsxLoadPromise;
}

async function exportWeekToExcel(){
  var records = getTodayExportRecords();
  if(!Array.isArray(records)) records = Object.values(records);

  if(!records.length){
    showToast('Geen geregistreerde kamers deze week om te exporteren.');
    return false;
  }

  // Sort chronologically: by date then time (from early to later)
  records.sort(function(a, b){
    if(a.iso && b.iso){
      return a.iso.localeCompare(b.iso);
    }
    var dComp = (a.date || '').localeCompare(b.date || '');
    if(dComp !== 0) return dComp;
    var tComp = (a.time || '').localeCompare(b.time || '');
    if(tComp !== 0) return tComp;
    return a.code.localeCompare(b.code, undefined, { numeric: true });
  });

  var weekNum = getIsoWeekNumber(new Date());
  var todayStr = new Date().toLocaleDateString('nl-NL').replace(/\//g, '-');
  var headersWeek = [
    'Datum',
    'Tijd',
    'Kamer',
    'Status',
    'Opgehaald door',
    'Ontvangen door',
    'Wasmachine',
    'Droogkast',
    'Sterilisatie',
    'Teruggebracht door',
    'Notitie'
  ];

  // 1. Native Excel (.xlsx) Export via SheetJS (lazy-loaded on demand, see ensureXlsx).
  //    First click may wait briefly for the library; failures fall through to the CSV export below.
  try { await ensureXlsx(); } catch(err){ console.warn('XLSX lazy load failed, using CSV fallback:', err); } 
  if(typeof XLSX !== 'undefined'){
    try {
      var fullDateStr = new Date().toLocaleDateString('nl-NL', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      var nowTimeStr = new Date().toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

      var nonSterileCount = records.filter(function(r){
        return r.isSterile === false || isNietSteriel(r.sterile) || (r.status === 'Verwerkt' && !/gesteriliseerd/i.test(r.status));
      }).length;
      var sterileCount = records.length - nonSterileCount;
      var returnedCount = records.filter(function(r){ return r.returnedByName && r.returnedByName !== '-'; }).length;

      // --- SHEET 1: DETAIL WEEKRAPPORT ---
      var sheet1Rows = [
        ['CGSA WORKFLOW - WEEKRAPPORT (WEEK ' + weekNum + ')'],
        ['Datum:', fullDateStr, 'Tijd:', nowTimeStr],
        ['Geëxporteerd door:', currentUser, 'Totaal geregistreerd deze week:', records.length],
        [], // spacing row
        headersWeek
      ];

      records.forEach(function(r){
        sheet1Rows.push([
          r.date,
          r.time,
          fmtCode(r.code),
          r.status,
          r.pickedBy,
          r.receivedBy,
          r.wasmachineInfo,
          r.droogkastInfo,
          r.sterilizeInfo,
          r.returnedBy,
          r.note || '-'
        ]);
      });

      // KPI Summary rows at the end of the sheet
      sheet1Rows.push([]);
      sheet1Rows.push(['', '', '--- SAMENVATTING WEEK ---', '', '', '', '', '', '', '']);
      sheet1Rows.push(['', '', 'TOTAAL GEREGISTREERD:', records.length, '', '', '', '', '', '']);
      sheet1Rows.push(['', '', 'Steriel:', sterileCount, '', '', '', '', '', '']);
      sheet1Rows.push(['', '', 'Niet steriel:', nonSterileCount, '', '', '', '', '', '']);
      sheet1Rows.push(['', '', 'Teruggebracht naar lab:', returnedCount, '', '', '', '', '', '']);

      var wb = XLSX.utils.book_new();
      var ws1 = XLSX.utils.aoa_to_sheet(sheet1Rows);

      // Dynamic Auto-fit Column Widths for Sheet 1
      var colWidths1 = headersWeek.map(function(h, colIdx){
        var maxLen = h.length;
        records.forEach(function(r){
          var val = [r.date, r.time, fmtCode(r.code), r.status, r.pickedBy, r.receivedBy, r.wasmachineInfo, r.droogkastInfo, r.sterilizeInfo, r.returnedBy][colIdx] || '';
          if(String(val).length > maxLen) maxLen = String(val).length;
        });
        return { wch: Math.max(maxLen + 4, 12) };
      });
      colWidths1[0].wch = Math.max(colWidths1[0].wch, 14);
      colWidths1[3].wch = Math.max(colWidths1[3].wch, 20);
      colWidths1[6].wch = Math.max(colWidths1[6].wch, 26);
      colWidths1[7].wch = Math.max(colWidths1[7].wch, 26);
      colWidths1[8].wch = Math.max(colWidths1[8].wch, 26);
      if(colWidths1[10]) colWidths1[10].wch = Math.max(colWidths1[10].wch, 32);
      ws1['!cols'] = colWidths1;

      XLSX.utils.book_append_sheet(wb, ws1, "Weekrapport");

      // --- SHEET 2: ONTVANGEN DETAIL ---
      var headersOntvangen = [
        'Datum',
        'Tijd Ontvangen',
        'Kamer',
        'Ontvangen door',
        'Opgehaald door',
        'Wasmachine',
        'Droogkast',
        'Sterilisatie',
        'Status'
      ];

      var sheetOntvangenRows = [
        ['CGSA WORKFLOW - ONTVANGEN MATERIALEN (WEEK ' + weekNum + ')'],
        ['Datum:', fullDateStr, 'Tijd:', nowTimeStr],
        ['Overzicht van alle ontvangen kamers en hun verdere verwerking'],
        [],
        headersOntvangen
      ];

      var receivedRecords = records.filter(function(r){
        return (r.receivedByName && r.receivedByName !== '-') || r.receivedTime;
      });
      if(!receivedRecords.length) receivedRecords = records.slice();

      receivedRecords.forEach(function(r){
        sheetOntvangenRows.push([
          r.date,
          r.receivedTime || r.time,
          fmtCode(r.code),
          r.receivedBy,
          r.pickedBy,
          r.wasmachineInfo,
          r.droogkastInfo,
          r.sterilizeInfo,
          r.status
        ]);
      });

      sheetOntvangenRows.push([]);
      sheetOntvangenRows.push(['', '', 'TOTAAL ONTVANGEN:', receivedRecords.length]);

      var wsOntvangen = XLSX.utils.aoa_to_sheet(sheetOntvangenRows);
      var colWidthsOntvangen = headersOntvangen.map(function(h, colIdx){
        var maxLen = h.length;
        receivedRecords.forEach(function(r){
          var val = [r.date, r.receivedTime || r.time, fmtCode(r.code), r.receivedBy, r.pickedBy, r.wasmachineInfo, r.droogkastInfo, r.sterilizeInfo, r.status][colIdx] || '';
          if(String(val).length > maxLen) maxLen = String(val).length;
        });
        return { wch: Math.max(maxLen + 4, 14) };
      });
      wsOntvangen['!cols'] = colWidthsOntvangen;
      XLSX.utils.book_append_sheet(wb, wsOntvangen, "Ontvangen");

      // --- SHEET 3: MEDEWERKERS & STATISTIEKEN ---
      var staffStats = {};
      records.forEach(function(r){
        var pName = r.pickedByName;
        var recvName = r.receivedByName;
        var wmName = r.wasmachineByName;
        var dkName = r.droogkastByName;
        var stName = r.sterilizeByName;
        var retName = r.returnedByName;

        function ensure(u){
          if(!staffStats[u]) staffStats[u] = { picked: 0, received: 0, machines: 0, sterilize: 0, returned: 0 };
        }

        if(pName && pName !== '-'){ ensure(pName); staffStats[pName].picked++; }
        if(recvName && recvName !== '-'){ ensure(recvName); staffStats[recvName].received++; }
        if(wmName && wmName !== '-'){ ensure(wmName); staffStats[wmName].machines++; }
        if(dkName && dkName !== '-'){ ensure(dkName); staffStats[dkName].machines++; }
        if(stName && stName !== '-'){ ensure(stName); staffStats[stName].sterilize++; }
        if(retName && retName !== '-'){ ensure(retName); staffStats[retName].returned++; }
      });

      var sheet3Rows = [
        ['CGSA MEDEWERKER ACTIVITEIT OVERZICHT (WEEK ' + weekNum + ')'],
        ['Datum:', fullDateStr],
        [],
        ['Medewerker', 'Opgehaald', 'Ontvangen', 'Wasmachine/Droogkast', 'Sterilisatie', 'Teruggebracht', 'Totaal Handelingen']
      ];

      var staffNames = Object.keys(staffStats).sort();
      if(staffNames.length > 0){
        staffNames.forEach(function(name){
          var s = staffStats[name];
          var total = s.picked + s.received + s.machines + s.sterilize + s.returned;
          sheet3Rows.push([name, s.picked, s.received, s.machines, s.sterilize, s.returned, total]);
        });
      } else {
        sheet3Rows.push(['Geen medewerker toewijzingen deze week geregistreerd', '-', '-', '-', '-', '-', '-']);
      }

      var ws3 = XLSX.utils.aoa_to_sheet(sheet3Rows);
      ws3['!cols'] = [
        { wch: 22 }, // Medewerker
        { wch: 16 }, // Opgehaald
        { wch: 16 }, // Ontvangen
        { wch: 24 }, // Wasmachine/Droogkast
        { wch: 18 }, // Sterilisatie
        { wch: 18 }, // Teruggebracht
        { wch: 20 }  // Totaal
      ];

      XLSX.utils.book_append_sheet(wb, ws3, "Medewerkers Overzicht");

      // --- SHEET 4: NOTITIES & DIRECT STERILISATIE ---
      var headersNotities = [
        'Datum',
        'Tijd',
        'Kamer',
        'Ruimte / Afdeling',
        'Notitie',
        'Notitie door',
        'Direct naar Sterilisator?',
        'Wasmachine / Droogkast',
        'Sterilisatie status',
        'Huidige status'
      ];

      var sheetNotitiesRows = [
        ['CGSA WORKFLOW - NOTITIES & DIRECTE STERILISATIE (WEEK ' + weekNum + ')'],
        ['Datum:', fullDateStr, 'Tijd:', nowTimeStr],
        ['Overzicht van alle opmerkingen en kamers die direct naar de sterilisator zijn gegaan'],
        [],
        headersNotities
      ];

      var noteRecords = records.filter(function(r){
        return Boolean(r.note) || r.isDirectSterilize;
      });

      if(noteRecords.length > 0){
        noteRecords.forEach(function(r){
          var directStr = r.isDirectSterilize ? 'Ja (Was/Droog overgeslagen)' : 'Nee';
          var machineStr = r.isDirectSterilize ? 'Overgeslagen' : (r.wasmachineInfo !== '-' ? r.wasmachineInfo : (r.droogkastInfo !== '-' ? r.droogkastInfo : '-'));
          sheetNotitiesRows.push([
            r.date,
            r.time,
            fmtCode(r.code),
            r.area,
            r.note || '(Geen notitie ingevuld)',
            r.noteBy || '-',
            directStr,
            machineStr,
            r.sterilizeInfo,
            r.status
          ]);
        });
      } else {
        sheetNotitiesRows.push(['Geen notities of directe sterilisaties geregistreerd deze week', '-', '-', '-', '-', '-', '-', '-', '-', '-']);
      }

      sheetNotitiesRows.push([]);
      sheetNotitiesRows.push(['', '', 'TOTAAL NOTITIES / DIRECT:', noteRecords.length]);

      var wsNotities = XLSX.utils.aoa_to_sheet(sheetNotitiesRows);
      wsNotities['!cols'] = [
        { wch: 14 }, // Datum
        { wch: 10 }, // Tijd
        { wch: 12 }, // Kamer
        { wch: 20 }, // Ruimte / Afdeling
        { wch: 42 }, // Notitie
        { wch: 18 }, // Notitie door
        { wch: 28 }, // Direct naar Sterilisator?
        { wch: 26 }, // Wasmachine / Droogkast
        { wch: 28 }, // Sterilisatie status
        { wch: 20 }  // Huidige status
      ];
      XLSX.utils.book_append_sheet(wb, wsNotities, "Notities");

      XLSX.writeFile(wb, 'CGSA_Weekrapport_Week_' + weekNum + '_' + todayStr + '.xlsx');
      showToast('Excel weekrapport (.xlsx) gedownload (4 tabbladen, ' + records.length + ' kamers)');
      return true;
    } catch(err) {
      console.warn('XLSX export failed, falling back to CSV:', err);
    }
  }

  // 2. CSV Fallback with sep=; for guaranteed column parsing in Excel
  var nonSterileCount = records.filter(function(r){
    return r.isSterile === false || isNietSteriel(r.sterile) || (r.status === 'Verwerkt' && !/gesteriliseerd/i.test(r.status));
  }).length;
  var sterileCount = records.length - nonSterileCount;
  var returnedCount = records.filter(function(r){ return r.returnedByName && r.returnedByName !== '-'; }).length;

  var csvRows = [];
  csvRows.push('sep=;');
  csvRows.push('CGSA WORKFLOW - WEEKRAPPORT (WEEK ' + weekNum + ')');
  csvRows.push(headersWeek.join(';'));

  records.forEach(function(r){
    var row = [
      escapeCsv(r.date),
      escapeCsv(r.time),
      escapeCsv(fmtCode(r.code)),
      escapeCsv(r.status),
      escapeCsv(r.pickedBy),
      escapeCsv(r.receivedBy),
      escapeCsv(r.wasmachineInfo),
      escapeCsv(r.droogkastInfo),
      escapeCsv(r.sterilizeInfo),
      escapeCsv(r.returnedBy)
    ];
    csvRows.push(row.join(';'));
  });

  csvRows.push(';;--- SAMENVATTING WEEK ---;;;;;;;;');
  csvRows.push(';;TOTAAL GEREGISTREERD;' + records.length + ';;;;;;;;');
  csvRows.push(';;Steriel;' + sterileCount + ';;;;;;;;');
  csvRows.push(';;Niet steriel;' + nonSterileCount + ';;;;;;;;');
  csvRows.push(';;Teruggebracht naar lab;' + returnedCount + ';;;;;;;;');

  var csvContent = '\uFEFF' + csvRows.join('\r\n');
  var blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', 'CGSA_Weekrapport_Week_' + weekNum + '_' + todayStr + '.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  showToast('Weekrapport gedownload (' + records.length + ' kamers)');
  return true;
}

var exportDayToExcel = exportWeekToExcel;

/* --- DAY CLOSURE -------------------------------------------------------
 * Online-only when a cloud database is configured: the closure runs as an
 * atomic, generation-checked transaction and local operational state is
 * cleared only after the server reports the transaction committed.
 * Without a configured database the app stays standalone/local-only.
 */
function buildClosurePayload(cur, expectedGeneration, actingAdmin, nowIso){
  var next = {};
  if(cur && typeof cur === 'object'){
    // Keep unrelated keys, but never carry previous-generation data forward.
    Object.keys(cur).forEach(function(k){
      if(k === 'entries' || k === 'roomStates' || k === 'archive' || k === 'lrRooms') return;
      // Generation-scoped record-engine metadata (Phase 1): applied-op
      // dedup map and tombstones only ever protect a single day. They are
      // reset at closure together with the operational arrays so a fresh
      // generation never inherits stale dedup entries or tombstones.
      if(k === 'appliedOps' || k === 'tombstones') return;
      next[k] = cur[k];
    });
  }
  next.entries = null;
  next.roomStates = null;
  next.archive = null;
  next.lrRooms = null;
  next.dayGeneration = expectedGeneration + 1;
  next.closedForGeneration = expectedGeneration;
  next.lastResetAt = nowIso;
  next.lastResetBy = actingAdmin;
  next.lastActionAt = nowIso;
  next.lastActionBy = actingAdmin;
  return next;
}

function clearLocalOperationalState(){
  stationState.entries = [];
  stationState.roomStates = {};
  stationState.archive = [];
  // Also reset lab ronde checklist
  if(typeof state !== 'undefined' && state.roomStates){
    Object.keys(state.roomStates).forEach(function(k){
      if(state.roomStates[k]) {
        state.roomStates[k].visited = null;
        state.roomStates[k].picked = null;
        state.roomStates[k].checks = [false, false, false, false];
      }
    });
    saveState();
  }
  // Clear last touched room so Lab Ronde shows the very first unvisited room
  if(typeof lastTouchedRoom !== 'undefined') lastTouchedRoom = null;
  if(typeof floatRoomIndex !== 'undefined') floatRoomIndex = 0;
}

function performCloseWeek(fromDrain){
  if(guardAction()) return;
  if(!users[currentUser] || users[currentUser].role !== 'admin'){
    showToast('Alleen de admin kan de week afsluiten.');
    return;
  }
  if(closingDayInFlight){
    showToast('Dagafsluiting is al bezig – even geduld.');
    return;
  }
  if(!cloudSyncConfigured()){
    // Standalone local-only mode: there is no server to confirm against.
    finalizeLocalClosure();
    return;
  }
  if(!isOnlineNow()){
    requireOnlineForCloud();
    return;
  }
  // Phase 5A.3: never close while a record drain is mid-flight; the drain is
  // asked to finish first, and any leftover old-generation work is durably
  // recovered (never deleted) by the closure/replay paths.
  if(typeof recordDrainRunning !== 'undefined' && recordDrainRunning){
    showToast('Synchronisatie is bezig – probeer de dag af te sluiten zodra de wachtrij verwerkt is.');
    return;
  }
  // Requirement 10: pending administrator work is accounted for BEFORE
  // export/closure and never silently rejected: pending ops are durably
  // recovered after the server confirms the closure
  // (recRecoverStaleGenOps in finalizeLocalClosure). Closure proceeds only
  // with explicit acknowledgement; otherwise it is BLOCKED so the work can
  // be synchronised first.
  if(typeof RECORD_SYNC_ACTIVE !== 'undefined' && RECORD_SYNC_ACTIVE){
    var pendingCount = recordPendingOps.filter(function(o){ return o && !o.skipDrain && !o.standalone; }).length;
    if(pendingCount){
      if(!fromDrain && isOnlineNow() && !recordDrainRunning){
        // Requirement 4 (final audit): PREFERRED path - synchronise the
        // administrator's pending work FIRST; the closure only starts once
        // the queue has settled.
        try { showToast('Afsluiten: ' + pendingCount + ' openstaande wijziging(en) worden eerst gesynchroniseerd.'); } catch(e){}
        var settle = drainRecordQueue();
        settle.then(function(){ performCloseWeek(true); }, function(){ performCloseWeek(true); });
        return;
      }
      // FALLBACK: the pending work cannot synchronize - require explicit
      // acknowledgement; valid pending work is never silently rejected.
      try { showToast('Afsluiten: ' + pendingCount + ' openstaande wijziging(en) - bevestiging vereist.'); } catch(e){}
      var acknowledged = (typeof confirm === 'function')
        ? confirm('Afsluiten met ' + pendingCount + ' openstaande wijziging(en)? Ze worden na de dagafsluiting duurzaam bewaard voor herstel (nooit stil verwijderd).')
        : true;
      if(!acknowledged){
        try { showToast('Dagafsluiting geblokkeerd - verwerk of bevestig eerst de openstaande wijzigingen.'); } catch(e){}
        return;
      }
    }
  }
  startCloudClosure();
}

// Local closure only: used by standalone mode and after the server confirmed.
// expectedGeneration is the generation the closure was requested for; if the
// day already moved on (a newer snapshot arrived), this handler must not wipe
// the new day's work.
function finalizeLocalClosure(expectedGeneration){
  if(typeof expectedGeneration !== 'number') expectedGeneration = currentDayGeneration();
  closingDayInFlight = true;
  if(currentDayGeneration() !== expectedGeneration){
    console.warn('Closure skipped locally: day generation moved from ' +
      expectedGeneration + ' to ' + currentDayGeneration() + '.');
    showToast('Dag was al afgesloten of vervangen – nieuwe work niet gewist.');
    updateStationBadge();
    renderStationOverzicht();
    if(stationState.activeView === 'archief') renderStationArchief();
    closingDayInFlight = false;
    return;
  }
  clearLocalOperationalState();
  advanceDayGeneration(expectedGeneration + 1);
  // Phase 5A.3: old-generation record ops on THIS device are moved into
  // durable recovery before the new generation starts - never silently
  // deleted, never resurrected into the new day.
  try { recRecoverStaleGenOps(); } catch(e){ console.error('Stale-gen recovery at closure error:', e); }
  saveStationState(true); // local write; the server copy is already closed
  updateStationBadge();
  renderStationOverzicht();
  if(stationState.activeView === 'archief') renderStationArchief();
  closingDayInFlight = false;
  showToast('Week afgesloten. Alles leeggemaakt voor de volgende week.');
}

function startCloudClosure(){
  // Capture expected generation and acting admin BEFORE any async work.
  var expectedGeneration = currentDayGeneration();
  var actingAdmin = currentUser;
  var nowIso = new Date().toISOString();
  closingDayInFlight = true;
  showToast('Dag afsluiten – wachten op bevestiging van de server...');
  try {
    syncRef.transaction(function(current){
      // PURE callback: no local state mutation, no UI, no logging side effects.
      if(!current){
        // Initially null snapshot: nothing exists to lose, but never seed or
        // overwrite a remote day from an incomplete local cache.
        return buildClosurePayload(null, expectedGeneration, actingAdmin, nowIso);
      }
      if(current.closedForGeneration === expectedGeneration){
        return current; // idempotent: already closed for this generation
      }
      if(txnDayGeneration(current) !== expectedGeneration){
        // Abort with undefined (never a string, never a partial day).
        return undefined;
      }
      return buildClosurePayload(current, expectedGeneration, actingAdmin, nowIso);
    }, function(err, committed){
      closingDayInFlight = false;
      if(err){
        console.error('Day closure transaction error:', err);
        showToast('Dag afsluiten mislukt: ' + ((err && err.message) ? err.message : String(err)));
        return;
      }
      if(committed !== true){
        showToast('Dag afsluiten geblokkeerd – cloudgegevens zijn gewijzigd. Vernieuw en probeer opnieuw.');
        return;
      }
      // Server confirmed the commit: only now touch local operational state.
      finalizeLocalClosure(expectedGeneration);
    }, false); // applyLocally: false -> never report an optimistic event as success
  } catch(err){
    closingDayInFlight = false;
    console.error('Day closure transaction failed to start:', err);
    showToast('Dag afsluiten kon niet worden gestart.');
  }
}

var performCloseDay = performCloseWeek;

// Export button in Archief view
var exportArchiveBtn = document.getElementById('exportArchiveBtn');
if(exportArchiveBtn){
  exportArchiveBtn.addEventListener('click', function(){
    // Guard against double-clicks while the lazily-loaded XLSX library is still fetching
    if(this.disabled) return;
    var btn = this;
    btn.disabled = true;
    Promise.resolve(exportDayToExcel()).then(function(){ btn.disabled = false; }, function(){ btn.disabled = false; });
  });
}

// Dag afsluiten modal & actions
var closeDayModal = document.getElementById('closeDayModal');
var closeDayModalX = document.getElementById('closeDayModalX');
var cancelCloseDayBtn = document.getElementById('cancelCloseDayBtn');
var exportAndCloseBtn = document.getElementById('exportAndCloseBtn');
var closeWithoutExportBtn = document.getElementById('closeWithoutExportBtn');

if(closeDayModalX) closeDayModalX.addEventListener('click', function(){ closeDayModal.classList.remove('open'); });
if(cancelCloseDayBtn) cancelCloseDayBtn.addEventListener('click', function(){ closeDayModal.classList.remove('open'); });

if(exportAndCloseBtn){
  exportAndCloseBtn.addEventListener('click', function(){
    if(guardAction()) return;
    // Guard against double-clicks while the lazily-loaded XLSX library is still fetching
    if(this.disabled) return;
    var btn = this;
    btn.disabled = true;
    Promise.resolve(exportDayToExcel()).then(function(){
      btn.disabled = false;
      // Phase 5A.3: an export must never be followed by closure while known
      // pending work is unaccounted for - the export would silently omit it.
      if(typeof RECORD_SYNC_ACTIVE !== 'undefined' && RECORD_SYNC_ACTIVE && recordPendingOps.length){
        try { showToast('⚠️ Er zijn nog ' + recordPendingOps.length + ' niet-verwerkte wijziging(en) – export niet als compleet beschouwen; afsluiten geblokkeerd. Probeer opnieuw.'); } catch(e){}
        if(closeDayModal) closeDayModal.classList.remove('open');
        return;
      }
      if(closeDayModal) closeDayModal.classList.remove('open');
      setTimeout(performCloseDay, 300);
    }, function(){
      btn.disabled = false;
    });
  });
}

if(closeWithoutExportBtn){
  closeWithoutExportBtn.addEventListener('click', function(){
    if(guardAction()) return;
    if(closeDayModal) closeDayModal.classList.remove('open');
    performCloseDay();
  });
}

function updateStationBadge(){
  var entries = stationState.entries || [];
  var open = entries.filter(function(e){ return !e.processed; }).length;
  var badge = document.getElementById('navBadge');
  if(badge) badge.textContent = open;

  var wmInUse = 0;
  for(var w = 1; w <= 5; w++){
    var hasWm = entries.some(function(b){
      return !b.processed && !b.returned && !b.droogkast && !b.inSterilization && b.wasmachine === ('Wasmachine ' + w);
    });
    if(hasWm) wmInUse++;
  }
  var dkInUse = 0;
  for(var d = 1; d <= 5; d++){
    var hasDk = entries.some(function(b){
      return !b.processed && !b.returned && !b.inSterilization && b.droogkast === ('Droogkast ' + d);
    });
    if(hasDk) dkInUse++;
  }
  var mBadge = document.getElementById('navMachinesBadge');
  if(mBadge){
    var totalActive = wmInUse + dkInUse;
    mBadge.textContent = totalActive;
    mBadge.style.display = totalActive > 0 ? 'grid' : 'none';
  }
}



// --- MACHINES DASHBOARD LOGIC ---
var activeMachinesViewType = 'wasmachine';

function renderStationMachines(){
  var entries = stationState.entries || [];
  var container = document.getElementById('machinesListContainer');
  if(!container) return;

  // Calculate active counts
  var wmActiveCount = 0;
  for(var w = 1; w <= 5; w++){
    var hasWm = entries.some(function(b){
      return !b.processed && !b.returned && !b.droogkast && !b.inSterilization && b.wasmachine === ('Wasmachine ' + w);
    });
    if(hasWm) wmActiveCount++;
  }

  var dkActiveCount = 0;
  for(var d = 1; d <= 5; d++){
    var hasDk = entries.some(function(b){
      return !b.processed && !b.returned && !b.inSterilization && b.droogkast === ('Droogkast ' + d);
    });
    if(hasDk) dkActiveCount++;
  }

  // Update Hero KPIs
  var hkpiWm = document.getElementById('hkpiWmActive');
  var hkpiDk = document.getElementById('hkpiDkActive');
  var hkpiFree = document.getElementById('hkpiMachinesFree');
  var wmToggleActive = document.getElementById('wmToggleActiveCount');
  var dkToggleActive = document.getElementById('dkToggleActiveCount');

  if(hkpiWm) hkpiWm.textContent = wmActiveCount + ' / 5';
  if(hkpiDk) hkpiDk.textContent = dkActiveCount + ' / 5';
  if(hkpiFree) hkpiFree.textContent = (10 - (wmActiveCount + dkActiveCount));
  if(wmToggleActive) wmToggleActive.textContent = wmActiveCount;
  if(dkToggleActive) dkToggleActive.textContent = dkActiveCount;

  // Update Toggle buttons active state
  var wmBtn = document.getElementById('toggleWasmachinesBtn');
  var dkBtn = document.getElementById('toggleDroogkastenBtn');
  if(wmBtn) wmBtn.classList.toggle('active', activeMachinesViewType === 'wasmachine');
  if(dkBtn) dkBtn.classList.toggle('active', activeMachinesViewType === 'droogkast');

  var cardsHtml = [];

  if(activeMachinesViewType === 'wasmachine'){
    // Render Wasmachines 1 through 5
    for(var i = 1; i <= 5; i++){
      var mNum = i;
      var batches = entries.filter(function(b){
        return !b.processed && !b.returned && !b.droogkast && !b.inSterilization && b.wasmachine === ('Wasmachine ' + mNum);
      });

      if(batches.length > 0){
        var firstIso = batches[0].wasmachineAt || '';
        var tInfo = getElapsedInfo(firstIso, 'wasmachine');
        var user = batches[0].wasmachineBy || '';

        var chipsHtml = batches.map(function(b){
          var room = getRoomLookup(b.code);
          var niet = isNietSteriel(room.sterile);
          var cleanCode = (b.code || '').replace(/\./g, ''); // Format as 1119, 1307
          var border = niet ? 'border:1.5px solid var(--c-danger);color:var(--c-danger);' : 'border:1.5px solid var(--c-success);color:var(--c-success);';
          var noteText = b.note ? (' | Notitie: ' + b.note) : '';
          var sterileLabel = (room.sterile || '').trim();
          var sterileHint = sterileLabel === 'Alles steriel' ? 'Autoclaaf + Herelucht' :
                            sterileLabel === 'Alleen flessen steriel' ? 'Alleen Autoclaaf' :
                            sterileLabel === 'Niet steriel' || sterileLabel === 'Niets steriel' ? 'Geen sterilisatie' : sterileLabel;
          return '<span class="machine-room-chip sterile-info-chip" style="' + border + '" data-code="' + cleanCode + '" data-sterile="' + escapeHtml(sterileLabel) + '" data-hint="' + escapeHtml(sterileHint) + '" data-area="' + escapeHtml(room.area || '') + '" onclick="showSterileChipInfo(this)" title="' + (room.area || '') + ' - ' + (room.sterile || '') + noteText + '">' + cleanCode + '</span>';
        }).join(' ');

        var batchIds = batches.map(function(b){ return b.id; }).join(',');
        var badgeClass = tInfo.isReady ? 'ready' : 'busy';
        var badgeText = tInfo.isReady ? ('✓ Klaar (' + tInfo.str + ')') : ('⏱️ ' + tInfo.str);

        cardsHtml.push(
          '<div class="machine-card active-wm" id="mcard-wm-' + mNum + '">'
          + '<div class="machine-card-hd">'
            + '<div class="machine-card-title">'
              + '<svg viewBox="0 0 24 24" fill="none" stroke="#0284c7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="width:20px;height:20px;"><rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="13" r="5"/><path d="M12 11a2 2 0 1 0 2 2"/></svg>'
              + '<span>Wasmachine ' + mNum + '</span>'
            + '</div>'
            + '<span class="machine-card-badge ' + badgeClass + '">' + badgeText + '</span>'
          + '</div>'
          + '<div class="machine-meta-line">'
            + 'Bezig met ' + batches.length + ' kamer' + (batches.length > 1 ? 's' : '') + (user ? (' • Door ' + user) : '')
          + '</div>'
          + '<div class="machine-rooms-wrap">' + chipsHtml + '</div>'
          + '<div class="machine-card-actions">'
            + '<button type="button" class="machine-action-btn primary" data-action="wm-to-dk-direct" data-wm="' + mNum + '" data-ids="' + batchIds + '" title="Plaats alle ' + batches.length + ' kamers direct in Droogkast ' + mNum + '">'
              + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 7h8"/><circle cx="12" cy="14" r="4"/></svg>'
              + '<span>Plaats alle ' + batches.length + ' in Droogkast ' + mNum + '</span>'
            + '</button>'
            + '<button type="button" class="machine-action-btn secondary" data-action="wm-to-dk-modal" data-ids="' + batchIds + '" title="Kies handmatig een andere droogkast">'
              + '<span>Andere droogkast...</span>'
            + '</button>'
            + '<button type="button" class="machine-action-btn ghost" data-action="wm-undo" data-ids="' + batchIds + '" title="Haal kamers terug uit wasmachine">'
              + 'Heropen'
            + '</button>'
          + '</div>'
          + '</div>'
        );
      } else {
        cardsHtml.push(
          '<div class="machine-card empty" id="mcard-wm-' + mNum + '">'
          + '<div class="machine-card-hd">'
            + '<div class="machine-card-title" style="color:var(--c-muted);">'
              + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;opacity:0.6;"><rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="13" r="5"/><path d="M12 11a2 2 0 1 0 2 2"/></svg>'
              + '<span>Wasmachine ' + mNum + '</span>'
            + '</div>'
            + '<span class="machine-card-badge free">🟢 Vrij</span>'
          + '</div>'
          + '<div class="machine-meta-line" style="margin-bottom:0;">Deze wasmachine is leeg en klaar voor gebruik.</div>'
          + '</div>'
        );
      }
    }
  } else {
    // Render Droogkasten 1 through 5
    for(var j = 1; j <= 5; j++){
      var dNum = j;
      var dBatches = entries.filter(function(b){
        return !b.processed && !b.returned && !b.inSterilization && b.droogkast === ('Droogkast ' + dNum);
      });

      if(dBatches.length > 0){
        var dFirstIso = dBatches[0].droogkastAt || '';
        var dtInfo = getElapsedInfo(dFirstIso, 'droogkast');
        var dUser = dBatches[0].droogkastBy || '';

        var dChipsHtml = dBatches.map(function(b){
          var room = getRoomLookup(b.code);
          var niet = isNietSteriel(room.sterile);
          var cleanCode = (b.code || '').replace(/\./g, ''); // Format as 1119, 1307
          var border = niet ? 'border:1.5px solid var(--c-danger);color:var(--c-danger);' : 'border:1.5px solid var(--c-success);color:var(--c-success);';
          var noteText = b.note ? (' | Notitie: ' + b.note) : '';
          var sterileLabel = (room.sterile || '').trim();
          var sterileHint = sterileLabel === 'Alles steriel' ? 'Autoclaaf + Herelucht' :
                            sterileLabel === 'Alleen flessen steriel' ? 'Alleen Autoclaaf' :
                            sterileLabel === 'Niet steriel' || sterileLabel === 'Niets steriel' ? 'Geen sterilisatie' : sterileLabel;
          var label = (room.area || '') + ' - ' + sterileLabel + noteText;
          if(!niet && !isGuest()){
            return '<button type="button" class="machine-room-chip sterile-info-chip dryer-sterilize-chip" style="' + border + '"'
              + ' data-action="dk-to-sterilize" data-ids="' + escapeHtml(b.id) + '" data-dryer="' + dNum + '"'
              + ' aria-label="Kamer ' + escapeHtml(cleanCode) + ': kies sterilisatiemethode"'
              + ' title="' + escapeHtml(label) + '">' + escapeHtml(cleanCode) + '</button>';
          }
          return '<span class="machine-room-chip sterile-info-chip" style="' + border + '" data-code="' + escapeHtml(cleanCode) + '" data-sterile="' + escapeHtml(sterileLabel) + '" data-hint="' + escapeHtml(sterileHint) + '" data-area="' + escapeHtml(room.area || '') + '" onclick="showSterileChipInfo(this)" title="' + escapeHtml(label) + '">' + escapeHtml(cleanCode) + '</span>';
        }).join(' ');

        var dBatchIds = dBatches.map(function(b){ return b.id; }).join(',');
        var dBadgeClass = dtInfo.isReady ? 'ready' : 'busy';
        var dBadgeText = dtInfo.isReady ? ('✓ Klaar (' + dtInfo.str + ')') : ('⏱️ ' + dtInfo.str);

        var sterileBatches = dBatches.filter(function(b){
          return !isNietSteriel(getRoomLookup(b.code).sterile);
        });
        var nietSterileBatches = dBatches.filter(function(b){
          return isNietSteriel(getRoomLookup(b.code).sterile);
        });
        var separateSterilization = new Set(sterileBatches.map(function(b){
          return (getRoomLookup(b.code).sterile || '').trim().toLowerCase();
        })).size > 1;
        var sIds = sterileBatches.map(function(b){ return b.id; }).join(',');
        var nsIds = nietSterileBatches.map(function(b){ return b.id; }).join(',');
        var allIds = dBatches.map(function(b){ return b.id; }).join(',');

        var actButtons = '';
        if(sterileBatches.length > 0 && nietSterileBatches.length > 0){
          // MIXED LOAD: dedicated distinct buttons!
          actButtons = (separateSterilization ? '' : '<button type="button" class="machine-action-btn primary" data-action="dk-to-sterilize" data-ids="' + sIds + '" title="Plaats alleen de steriele kamer(s) in de sterilisator">'
            + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>'
            + '<span>Steriel (' + sterileBatches.length + '): Naar Sterilisator</span>'
            + '</button>')
            + '<button type="button" class="machine-action-btn secondary" data-action="dk-to-processed" data-ids="' + nsIds + '" title="Zet niet-steriele kamer(s) direct op Verwerkt" style="border-color:var(--c-success);color:var(--c-success);font-weight:800;">'
            + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="width:14px;height:14px;"><polyline points="20 6 9 17 4 12"/></svg>'
            + '<span>Niet-steriel (' + nietSterileBatches.length + '): Verwerkt</span>'
            + '</button>'
            + '<button type="button" class="machine-action-btn ghost" data-action="dk-undo" data-ids="' + allIds + '" title="Haal kamers terug uit droogkast">Heropen</button>';
        } else if(sterileBatches.length > 0){
          // ALL STERILE
          actButtons = (separateSterilization ? '' : '<button type="button" class="machine-action-btn primary" data-action="dk-to-sterilize" data-ids="' + sIds + '" title="Plaats alle kamers in de sterilisator">'
            + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>'
            + '<span>Plaats alle ' + sterileBatches.length + ' in Sterilisator</span>'
            + '</button>')
            + '<button type="button" class="machine-action-btn ghost" data-action="dk-undo" data-ids="' + allIds + '" title="Haal kamers terug uit droogkast">Heropen</button>';
        } else {
          // ALL NON-STERILE
          actButtons = '<button type="button" class="machine-action-btn primary" data-action="dk-to-processed" data-ids="' + nsIds + '" title="Zet alle niet-steriele kamers direct op Verwerkt" style="background:var(--c-success);border-color:var(--c-success);color:#fff;">'
            + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="width:14px;height:14px;"><polyline points="20 6 9 17 4 12"/></svg>'
            + '<span>✓ Verwerkt (' + nietSterileBatches.length + ' kamers)</span>'
            + '</button>'
            + '<button type="button" class="machine-action-btn ghost" data-action="dk-undo" data-ids="' + allIds + '" title="Haal kamers terug uit droogkast">Heropen</button>';
        }

        cardsHtml.push(
          '<div class="machine-card active-dk" id="mcard-dk-' + dNum + '">'
          + '<div class="machine-card-hd">'
            + '<div class="machine-card-title">'
              + '<svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="width:20px;height:20px;"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 7h8"/><circle cx="12" cy="14" r="4"/></svg>'
              + '<span>Droogkast ' + dNum + '</span>'
            + '</div>'
            + '<span class="machine-card-badge ' + dBadgeClass + '">' + dBadgeText + '</span>'
          + '</div>'
          + '<div class="machine-meta-line">'
            + 'Droogt ' + dBatches.length + ' kamer' + (dBatches.length > 1 ? 's' : '') + (dUser ? (' • Door ' + dUser) : '')
          + '</div>'
          + '<div class="machine-rooms-wrap">' + dChipsHtml + '</div>'
          + (separateSterilization && !isGuest() ? '<p class="machine-meta-line">Tik op een kamer om de sterilisatiemethode te kiezen.</p>' : '')
          + '<div class="machine-card-actions">'
            + actButtons
          + '</div>'
          + '</div>'
        );
      } else {
        cardsHtml.push(
          '<div class="machine-card empty" id="mcard-dk-' + dNum + '">'
          + '<div class="machine-card-hd">'
            + '<div class="machine-card-title" style="color:var(--c-muted);">'
              + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;opacity:0.6;"><rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="13" r="5"/><path d="M8 7h8"/><circle cx="12" cy="14" r="4"/></svg>'
              + '<span>Droogkast ' + dNum + '</span>'
            + '</div>'
            + '<span class="machine-card-badge free">🟢 Vrij</span>'
          + '</div>'
          + '<div class="machine-meta-line" style="margin-bottom:0;">Deze droogkast is leeg en klaar voor gebruik.</div>'
          + '</div>'
        );
      }
    }
  }

  container.innerHTML = cardsHtml.join('');

  // Attach button event listeners
  container.querySelectorAll('[data-action="wm-to-dk-direct"]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(guardAction()) return;
      var wmNum = btn.dataset.wm;
      var ids = btn.dataset.ids.split(',');
      openDroogkastModal(ids);
      chooseDroogkast(wmNum);
      renderStationMachines();
    });
  });

  container.querySelectorAll('[data-action="wm-to-dk-modal"]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(guardAction()) return;
      var ids = btn.dataset.ids.split(',');
      openDroogkastModal(ids);
    });
  });

  container.querySelectorAll('[data-action="wm-undo"]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(guardAction()) return;
      var ids = btn.dataset.ids.split(',');
      var res = runStationCommand({
        command: 'wm-remove',
        ids: ids,
        view: 'machines',
        build: function(b, now){
          return {
            fields: { wasmachine: '', wasmachineAt: '', wasmachineBy: '', inProgress: false },
            historyEvents: [{ action: 'Uit wasmachine gehaald', time: now, user: currentUser, eventId: newOpId('rec') + ':wmout' }],
            preconditions: { wasmachine: b.wasmachine }
          };
        }
      });
      haptic('off');
      showToast(res.applied + ' kamers uit wasmachine gehaald');
    });
  });

  container.querySelectorAll('[data-action="dk-to-sterilize"]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(guardAction()) return;
      var ids = btn.dataset.ids.split(',');
      if(ids.length === 1){
        var b = getStationBatchById(ids[0]);
        if(!b || b.processed || b.returned || b.inSterilization) return;
        var room = getRoomLookup(b.code);
        if(isNietSteriel(room.sterile)) return;
        var drying = null;
        if(btn.dataset.dryer){
          var dryerName = 'Droogkast ' + btn.dataset.dryer;
          if(b.droogkast !== dryerName) return;
          drying = { droogkast: dryerName, droogkastAt: b.droogkastAt || '' };
        }
        openSterilizeModal(b.id, b.code, room, drying);
      } else {
        openSterilizeModal(ids, ids.length + ' kamers');
      }
    });
  });

  container.querySelectorAll('[data-action="dk-to-processed"]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(guardAction()) return;
      var ids = btn.dataset.ids.split(',');
      var res = runStationCommand({
        command: 'process-direct',
        ids: ids,
        view: 'machines',
        build: function(b, now){
          return {
            fields: { processed: true, processedAt: now, processedBy: currentUser },
            historyEvents: [{ action: 'Verwerkt', time: now, user: currentUser, eventId: newOpId('rec') + ':proc' }],
            preconditions: { processed: false, returned: false }
          };
        }
      });
      haptic('on');
      showToast(res.applied + ' niet-steriele kamer' + (res.applied > 1 ? 's' : '') + ' verwerkt');
    });
  });

  container.querySelectorAll('[data-action="dk-undo"]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(guardAction()) return;
      var ids = btn.dataset.ids.split(',');
      var res = runStationCommand({
        command: 'dk-remove',
        ids: ids,
        view: 'machines',
        build: function(b, now){
          return {
            fields: { droogkast: '', droogkastAt: '', droogkastBy: '' },
            historyEvents: [{ action: 'Uit droogkast gehaald', time: now, user: currentUser, eventId: newOpId('rec') + ':dkout' }],
            preconditions: { droogkast: b.droogkast }
          };
        }
      });
      haptic('off');
      showToast(res.applied + ' kamers uit droogkast gehaald');
    });
  });
}

// Attach listeners for Machines view type toggle
var toggleWmBtn = document.getElementById('toggleWasmachinesBtn');
var toggleDkBtn = document.getElementById('toggleDroogkastenBtn');
if(toggleWmBtn){
  toggleWmBtn.addEventListener('click', function(){
    activeMachinesViewType = 'wasmachine';
    renderStationMachines();
  });
}
if(toggleDkBtn){
  toggleDkBtn.addEventListener('click', function(){
    activeMachinesViewType = 'droogkast';
    renderStationMachines();
  });
}


/* ============================================================
   KAMERS BEHEER (ADMIN ONLY) — Firebase rooms_catalog manager
   ============================================================ */

function openRoomAdminModal(){
  if(guardAction()) return;
  if(!requireAdmin()) return;
  var modal = document.getElementById('roomAdminModal');
  if(!modal) return;
  renderRoomAdminList('');
  // Reset add form
  var fields = ['newRoomCode','newRoomArea','newRoomNote'];
  fields.forEach(function(id){ var el = document.getElementById(id); if(el) el.value = ''; });
  var sel = document.getElementById('newRoomRoute'); if(sel) sel.selectedIndex = 0;
  var sel2 = document.getElementById('newRoomSterile'); if(sel2) sel2.selectedIndex = 0;
  var err = document.getElementById('roomAdminError'); if(err){ err.textContent=''; err.style.display='none'; }
  modal.classList.add('open');
}

function closeRoomAdminModal(){
  var modal = document.getElementById('roomAdminModal');
  if(modal) modal.classList.remove('open');
}

function renderRoomAdminList(filter){
  var listEl = document.getElementById('roomAdminList');
  if(!listEl) return;
  var q = (filter || '').trim().toLowerCase();
  var rooms = allRooms.slice().sort(function(a,b){ return (a.code||'').localeCompare(b.code||''); });
  if(q) rooms = rooms.filter(function(r){ return (r.code||'').toLowerCase().includes(q) || (r.area||'').toLowerCase().includes(q); });
  if(!rooms.length){
    listEl.innerHTML = '<div style="text-align:center;padding:24px;color:var(--c-muted);font-size:13px;">' + (q ? 'Geen kamers gevonden.' : 'Nog geen kamers.') + '</div>';
    return;
  }
  var routeLabels = { '0-5':'Ronde 0+5', '2-4':'Ronde 2+4', '3-1':'Ronde 3+1' };
  listEl.innerHTML = rooms.map(function(r){
    var key = 'code-' + (r.code||'').replace(/\./g,'-');
    var sterileShort = (r.sterile||'').replace('Niet steriel','Niet').replace('Niets steriel','Niets').replace('Alles steriel','Alles').replace('Alleen flessen steriel','Flessen');
    return '<div class="room-admin-row" data-key="' + escapeHtml(key) + '">' +
      '<div class="room-admin-info">' +
        '<span class="room-admin-code">' + escapeHtml(r.code||'') + '</span>' +
        '<span class="room-admin-meta">' + escapeHtml(r.area||'') + ' &bull; ' + escapeHtml(sterileShort) + ' &bull; ' + escapeHtml(routeLabels[r.route]||r.route||'') + '</span>' +
        (r.note ? '<span class="room-admin-note">' + escapeHtml(r.note) + '</span>' : '') +
      '</div>' +
      '<div class="room-admin-actions">' +
        '<button type="button" class="room-admin-edit-btn" onclick="openEditRoomRow(\'' + escapeHtml(key) + '\')">Bewerk</button>' +
        '<button type="button" class="room-admin-del-btn" onclick="deleteRoomFromFirebase(\'' + escapeHtml(key) + '\',\'' + escapeHtml(r.code||'') + '\')">Verwijder</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

function openEditRoomRow(key){
  // Find room
  var r = allRooms.find(function(rm){ return ('code-' + (rm.code||'').replace(/\./g,'-')) === key; });
  if(!r) return;
  var rowEl = document.querySelector('.room-admin-row[data-key="' + key + '"]');
  if(!rowEl) return;
  var routeLabels = { '0-5':'Ronde 0+5 (Verd. 0 en 5)', '2-4':'Ronde 2+4 (Verd. 2 en 4)', '3-1':'Ronde 3+1 (Verd. 3 en 1)' };
  var sterileOpts = ['Alles steriel','Alleen flossen steriel','Niet steriel','Niets steriel'];
  rowEl.innerHTML =
    '<div class="room-admin-edit-form">' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
        '<input type="text" value="' + escapeHtml(r.code||'') + '" id="editRoomCode_' + key + '" placeholder="Kamer" style="width:80px;padding:6px 8px;border-radius:7px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-size:12px;"/>' +
        '<select id="editRoomRoute_' + key + '" style="flex:1;min-width:100px;padding:6px 8px;border-radius:7px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-size:12px;">' +
          Object.keys(routeLabels).map(function(rk){ return '<option value="' + rk + '"' + (r.route===rk?' selected':'') + '>' + routeLabels[rk] + '</option>'; }).join('') +
        '</select>' +
      '</div>' +
      '<input type="text" value="' + escapeHtml(r.area||'') + '" id="editRoomArea_' + key + '" placeholder="Afdeling" style="width:100%;padding:6px 8px;border-radius:7px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-size:12px;margin-top:5px;box-sizing:border-box;"/>' +
      '<select id="editRoomSterile_' + key + '" style="width:100%;padding:6px 8px;border-radius:7px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-size:12px;margin-top:5px;">' +
        sterileOpts.map(function(s){ return '<option value="' + s + '"' + (r.sterile===s?' selected':'') + '>' + s + '</option>'; }).join('') +
      '</select>' +
      '<input type="text" value="' + escapeHtml(r.note||'') + '" id="editRoomNote_' + key + '" placeholder="Instructie (optioneel)" style="width:100%;padding:6px 8px;border-radius:7px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-text);font-size:12px;margin-top:5px;box-sizing:border-box;"/>' +
      '<div style="display:flex;gap:6px;margin-top:7px;">' +
        '<button type="button" class="room-admin-save-btn" onclick="saveEditRoom(\'' + key + '\')">Opslaan</button>' +
        '<button type="button" class="room-admin-cancel-btn" onclick="renderRoomAdminList(document.getElementById(\'roomAdminSearch\').value)">Annuleer</button>' +
      '</div>' +
    '</div>';
}

function saveEditRoom(key){
  if(guardAction()) return;
  if(!requireAdmin()) return;
  var code = (document.getElementById('editRoomCode_' + key)||{}).value || '';
  var route = (document.getElementById('editRoomRoute_' + key)||{}).value || '';
  var area = (document.getElementById('editRoomArea_' + key)||{}).value || '';
  var sterile = (document.getElementById('editRoomSterile_' + key)||{}).value || '';
  var note = (document.getElementById('editRoomNote_' + key)||{}).value || '';
  code = code.trim(); area = area.trim(); note = note.trim();
  if(!code){ showToast('Kamernummer is verplicht'); return; }
  if(!roomsRef){ showToast('Niet verbonden met Firebase'); return; }
  var updates = { code: code, route: route, area: area, sterile: sterile, note: note };
  roomsRef.child(key).update(updates).then(function(){
    showToast('Kamer bijgewerkt');
    renderRoomAdminList(document.getElementById('roomAdminSearch').value);
  }).catch(function(err){ showToast('Fout: ' + err.message); });
}

function addRoomToFirebase(){
  if(guardAction()) return;
  if(!requireAdmin()) return;
  var code = (document.getElementById('newRoomCode')||{}).value || '';
  var route = (document.getElementById('newRoomRoute')||{}).value || '';
  var area = (document.getElementById('newRoomArea')||{}).value || '';
  var sterile = (document.getElementById('newRoomSterile')||{}).value || '';
  var note = (document.getElementById('newRoomNote')||{}).value || '';
  code = code.trim(); area = area.trim(); note = note.trim();
  var errEl = document.getElementById('roomAdminError');
  function showErr(msg){ if(errEl){ errEl.textContent=msg; errEl.style.display=''; } }
  if(!code){ showErr('Kamernummer is verplicht.'); return; }
  if(!route){ showErr('Selecteer een ronde.'); return; }
  if(!roomsRef){ showErr('Niet verbonden met Firebase. Verbind eerst de cloud sync.'); return; }
  // Check duplicate
  var exists = allRooms.some(function(r){ return (r.code||'').toLowerCase() === code.toLowerCase(); });
  if(exists){ showErr('Kamer ' + code + ' bestaat al.'); return; }
  if(errEl){ errEl.textContent=''; errEl.style.display='none'; }
  var key = 'code-' + code.replace(/\./g,'-');
  roomsRef.child(key).set({ code: code, route: route, area: area || code, sterile: sterile, note: note }).then(function(){
    showToast('Kamer ' + code + ' toegevoegd');
    // Clear form
    ['newRoomCode','newRoomArea','newRoomNote'].forEach(function(id){ var el=document.getElementById(id); if(el) el.value=''; });
    var s1=document.getElementById('newRoomRoute'); if(s1) s1.selectedIndex=0;
    var s2=document.getElementById('newRoomSterile'); if(s2) s2.selectedIndex=0;
    renderRoomAdminList(document.getElementById('roomAdminSearch').value);
  }).catch(function(err){ showErr('Firebase fout: ' + err.message); });
}

function deleteRoomFromFirebase(key, code){
  if(guardAction()) return;
  if(!requireAdmin()) return;
  if(!confirm('Kamer ' + code + ' verwijderen? Dit kan niet ongedaan worden gemaakt.')) return;
  if(!roomsRef){ showToast('Niet verbonden met Firebase'); return; }
  roomsRef.child(key).remove().then(function(){
    showToast('Kamer ' + code + ' verwijderd');
    renderRoomAdminList(document.getElementById('roomAdminSearch').value);
  }).catch(function(err){ showToast('Fout: ' + err.message); });
}

// Wire up Room Admin modal events
(function initRoomAdminModal(){
  var closeBtn = document.getElementById('closeRoomAdminModalBtn');
  if(closeBtn) closeBtn.addEventListener('click', closeRoomAdminModal);
  var searchEl = document.getElementById('roomAdminSearch');
  if(searchEl) searchEl.addEventListener('input', function(){ renderRoomAdminList(this.value); });
  var addBtn = document.getElementById('addRoomConfirmBtn');
  if(addBtn) addBtn.addEventListener('click', addRoomToFirebase);
  var openBtn = document.getElementById('openRoomAdminBtn');
  if(openBtn) openBtn.addEventListener('click', openRoomAdminModal);
  // Overlay click to close
  var modal = document.getElementById('roomAdminModal');
  if(modal) modal.addEventListener('click', function(e){ if(e.target === modal) closeRoomAdminModal(); });
})();

/* --- STERILE CHIP INFO POPUP (Droogkast / Wasmachine) --- */
var _sterilePopupTimer = null;

function showSterileChipInfo(chip){
  // Remove any existing popup
  var old = document.getElementById('sterileChipPopup');
  if(old) old.remove();
  clearTimeout(_sterilePopupTimer);

  var code = chip.dataset.code || '';
  var sterile = chip.dataset.sterile || '';
  var hint = chip.dataset.hint || '';
  var area = chip.dataset.area || '';

  // Color based on sterility
  var isAlles = sterile === 'Alles steriel';
  var isFlessen = sterile === 'Alleen flessen steriel';
  var isNiet = sterile === 'Niet steriel' || sterile === 'Niets steriel';
  var accentColor = isAlles ? 'var(--c-success)' : isFlessen ? '#f59e0b' : 'var(--c-muted)';

  var popup = document.createElement('div');
  popup.id = 'sterileChipPopup';
  popup.innerHTML =
    '<div style="font-size:13px;font-weight:800;color:var(--c-text);margin-bottom:3px;">' + escapeHtml(code) + (area ? ' — ' + escapeHtml(area) : '') + '</div>' +
    '<div style="font-size:12px;font-weight:700;color:' + accentColor + ';margin-bottom:2px;">' + escapeHtml(sterile) + '</div>' +
    '<div style="font-size:11px;color:var(--c-muted);">→ ' + escapeHtml(hint) + '</div>';
  popup.style.cssText = 'position:fixed;z-index:9999;background:var(--c-surface);border:1.5px solid var(--c-border);border-radius:10px;padding:9px 12px;box-shadow:0 4px 18px rgba(0,0,0,0.18);pointer-events:none;min-width:170px;max-width:240px;';

  document.body.appendChild(popup);

  // Position near chip
  var rect = chip.getBoundingClientRect();
  var pw = popup.offsetWidth || 200;
  var ph = popup.offsetHeight || 70;
  var left = rect.left + rect.width / 2 - pw / 2;
  var top = rect.top - ph - 8;
  if(top < 8) top = rect.bottom + 8;
  if(left < 8) left = 8;
  if(left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
  popup.style.left = left + 'px';
  popup.style.top = top + 'px';

  // Auto-dismiss after 2.5s or on next tap anywhere
  _sterilePopupTimer = setTimeout(function(){ if(popup.parentNode) popup.remove(); }, 2500);

  function dismiss(e){
    if(e.target !== chip){
      if(popup.parentNode) popup.remove();
      clearTimeout(_sterilePopupTimer);
      document.removeEventListener('click', dismiss);
    }
  }
  setTimeout(function(){ document.addEventListener('click', dismiss); }, 50);
}

