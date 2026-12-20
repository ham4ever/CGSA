/* -- RENDER HOME ----------------------------------------- */

function renderHome(){

    renderFloorPicker();

 renderHeroStats();

}



function renderFloorPicker(){

  const allFloors=['0','1','2','3','4','5'];

  const fp=document.getElementById('fpChips');

  const fo=document.getElementById('fpOrder');

  const fb=document.getElementById('fpStartBtn');

  const fpr=document.getElementById('fpPresets');

  // chips

  fp.innerHTML=allFloors.map(f=>{

    const sel=state.customFloorOrder.includes(f);

    return `<button class="fp-chip${sel?' selected':''}" aria-pressed="${sel?'true':'false'}" data-floor="${f}" onclick="fpToggleFloor('${f}')">${f}</button>`;

  }).join('');

  // presets

  const presets=[{l:'0+5',v:['0','5']},{l:'2+4',v:['2','4']},{l:'3+1',v:['3','1']},{l:'Alles',v:['0','1','2','3','4','5']}];

  fpr.innerHTML=presets.map(p=>`<button class="fp-preset" onclick="fpApplyPreset([${p.v.map(x=>"'"+x+"'").join(',')}])">${p.l}</button>`).join('');

  // order list

  if(!state.customFloorOrder.length){

    fo.innerHTML='<div class="fp-empty">Tik op een verdieping hierboven om toe te voegen</div>';

  } else {

    fo.innerHTML=state.customFloorOrder.map((f,i)=>{

      const roomCount=Object.values(routeData).reduce((n,rd)=>n+(rd.floors&&rd.floors.includes(f)?rd.rooms.filter(r=>r.code.startsWith(f+'.')).length:0),0);

      return `<div class="fp-order-item" data-floor="${f}">

        <div class="fp-order-badge">${f}</div>

        <div style="flex:1">

          <div class="fp-order-label">Verdieping ${f}</div>

          <div class="fp-order-sub">${roomCount} kamers</div>

        </div>

        <div class="fp-order-btns">

          <button class="fp-order-btn" ${i===0?'disabled':''} onclick="fpMoveFloor(${i},-1)">&#8593;</button>

          <button class="fp-order-btn" ${i===state.customFloorOrder.length-1?'disabled':''} onclick="fpMoveFloor(${i},1)">&#8595;</button>

        </div>

        <button class="fp-order-btn" style="margin-left:4px;color:var(--c-danger);border-color:var(--c-danger)" onclick="fpRemoveFloor('${f}')" title="Verwijder">&#215;</button>

      </div>`;

    }).join('');

  }

  fb.disabled=state.customFloorOrder.length===0;

  // update topbar pill

  var _rp = document.getElementById('topbarRoutePill'); if(_rp) _rp.textContent = state.customFloorOrder.length ? 'Verd. '+state.customFloorOrder.join('+') : getRoute().title;

}

function fpToggleFloor(f){

  const i=state.customFloorOrder.indexOf(f);

  if(i===-1) state.customFloorOrder.push(f);

  else state.customFloorOrder.splice(i,1);

  saveState(); renderFloorPicker();

}

function fpMoveFloor(i,dir){

  const arr=state.customFloorOrder;

  const j=i+dir;

  if(j<0||j>=arr.length) return;

  [arr[i],arr[j]]=[arr[j],arr[i]];

  saveState(); renderFloorPicker();

}

function fpRemoveFloor(f){

  state.customFloorOrder=state.customFloorOrder.filter(x=>x!==f);

  saveState(); renderFloorPicker();

}

function fpApplyPreset(floors){

  state.customFloorOrder = floors.slice();



  saveState();

  haptic();

  renderFloorPicker();



  showToast('Gekozen: verdieping ' + floors.join(' &rarr; '));

}

function startCustomRoute(){

  if(!state.customFloorOrder.length) return;

  saveState();

  switchView('rooms');

}





function renderHeroStats(){

  const r=getRoute();

  const rooms=r.rooms;

  const active=rooms.filter(rm=>!peekRoomState(rm.code).skipped);

  const visited=active.filter(rm=>peekRoomState(rm.code).visited===true).length;

  const picked=active.filter(rm=>peekRoomState(rm.code).picked===true).length;

  const total=active.length;

  const pct=total?Math.round((visited/total)*100):0;

  document.getElementById('heroRouteName').textContent=r.title;

  document.getElementById('hkpiTotal').textContent=total;

  document.getElementById('hkpiVisited').textContent=visited;

  document.getElementById('hkpiPicked').textContent=picked;

  document.getElementById('hkpiOpen').textContent=total-visited;

  document.getElementById('heroPct').textContent=pct+'%';

  var ring=document.getElementById('heroRingFill');

  if(ring){

    var circ=2*Math.PI*52;

    ring.style.strokeDasharray=circ;

    ring.style.strokeDashoffset=circ*(1-pct/100);

    ring.classList.toggle('complete', pct>=100);

  }

  var _rp = document.getElementById('topbarRoutePill'); if(_rp) _rp.textContent = r.title;
  var _kp = document.getElementById('kamersRondeProgress'); if(_kp) _kp.textContent = '🚶‍♂️ ' + visited + ' / ' + total + ' bezocht (' + pct + '%)';
}



/* -- RENDER ROOMS ---------------------------------------- */

let lastTouchedRoom = null;



function roomCardHTML(room) {

  var s = peekRoomState(room.code);

  var isDone = s.visited === true;

    var isSkipped = s.skipped === true;

  var isCurrent = lastTouchedRoom === room.code;

  var cardClass = 'room-card' + (isDone ? ' visited-done' : '') + (isCurrent ? ' current-room' : '') + (isSkipped ? ' skipped' : '');

  var cardId = 'rc-' + room.code.replace(/\./g, '-');

      var note = room.note;

  var activeBatches = (typeof getActiveStationBatchesForRoom === 'function') ? getActiveStationBatchesForRoom(room.code) : [];
  var isInTracker = activeBatches.length > 0;
  var trackerCountStr = activeBatches.length > 1 ? ' (' + activeBatches.length + 'x)' : '';
  var latestUser = (activeBatches.length > 0 && (activeBatches[activeBatches.length-1].pickedUpBy || activeBatches[activeBatches.length-1].receivedBy)) ? (activeBatches[activeBatches.length-1].pickedUpBy || activeBatches[activeBatches.length-1].receivedBy) : '';
  var trackerUserStr = latestUser ? ' <span style="opacity:0.8;font-weight:500;">('+escapeHtml(latestUser)+')</span>' : '';

  return '<article class="' + cardClass + '" id="' + cardId + '">'

      + '<div class="room-card-header">'

        + '<div class="room-badge">'

        + '<span class="room-badge-num">' + fmtCode(room.code) + '</span>'

      + '</div>'

      + '<div class="room-info">'

        + '<div class="room-area">' + escapeHtml(room.area || '') + '</div>'

        + '<span class="room-sterile">' + escapeHtml(room.sterile || '') + '</span>'

        + (isInTracker ? '<div class="room-tracker-pill" style="margin-top:4px;display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;color:var(--c-accent);background:color-mix(in srgb,var(--c-accent) 12%,transparent);padding:2px 8px;border-radius:6px;">&#10003; In CGSA-Tracker' + trackerCountStr + trackerUserStr + '<button type="button" class="cancel-tracker-btn" data-cancel-station="' + room.code + '" title="Verwijder uit CGSA-Tracker" style="margin-left:4px;background:none;border:none;color:var(--c-muted);font-size:13px;cursor:pointer;padding:0 2px;line-height:1;">&times;</button></div>' : '')

      + '</div>'
            + '</div>' + (note ? '<div class="room-note">' + escapeHtml(room.note) + '</div>' : '')

      + (isSkipped

    ? '<div class="skip-banner"><span class="skip-banner-text"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>Hoeft niet vandaag</span><button class="skip-unblock" data-action="unskip" data-room="' + room.code + '">Activeer</button></div>'

    : '<div class="room-body" style="display:block">'

      + '<div  class="room-actions">'

      + '<div class="toggle-row">'

      + '<span class="toggle-label">Langs geweest?</span>'

      + '<div class="toggle-btns">'

      + '<button class="' + (s.visited === true ? 'yes' : '') + '" data-action="visited" data-value="yes" data-room="' + room.code + '">&#10003; Ja</button>'

      + '<button class="' + (s.visited === false ? 'no' : '') + '" data-action="visited" data-value="no" data-room="' + room.code + '">&#10007; Nee</button>'

      + '</div>'

      + '</div>'

      + '<div class="toggle-row">'

      + '<span class="toggle-label">Iets opgehaald?</span>'

      + '<div class="toggle-btns">'

      + '<button class="' + (s.picked === true ? 'yes' : '') + '" data-action="picked" data-value="yes" data-room="' + room.code + '">&#10003; Ja</button>'

      + '<button class="' + (s.picked === false ? 'no' : '') + '" data-action="picked" data-value="no" data-room="' + room.code + '">&#10007; Nee</button>'

      + '</div>'

      + '</div>'

      + '</div>'

      + '</div>')

  + '</article>';

}


/* ---------- PHASE 4: Ronde record-sync bridge ------------------------------
 * While RECORD_SYNC_ACTIVE is false every migrated handler below runs its
 * exact legacy path (local mutation + saveState()/pushCloudSync()). Engine
 * active: ONE record op (ronde.setField / ronde.pickup / ronde.cancelPickup)
 * is queued with preconditions captured from the LIVE room state, an
 * optimistic local mirror is applied and there is NEVER a legacy snapshot
 * write (pushCloudSync/saveStationState) for the same action. Route
 * configuration, sorting, filters and theme stay local-only by design. */
function rondeRecordBridgeActive(){
  return (typeof RECORD_SYNC_ACTIVE !== 'undefined') && RECORD_SYNC_ACTIVE === true;
}
function enqueueRondeRecordOp(type, payload, opts){
  var op = buildRecordOp(type, payload, opts || {});
  return enqueueRecordOp(op);
}
// recMatchesExpect treats null/undefined/'' as "currently empty"; a real
// previous value of false must be spelled out or the precondition never fits.
function rondeExpect(prev){ return (prev === true || prev === false) ? prev : null; }
function rondeMirror(code, fields){
  var s = getRoomState(code);
  Object.keys(fields).forEach(function(k){ s[k] = fields[k]; });
  return s;
}
// Identical record shape to addStationBatch()'s newBatch (history travels as
// batchHistoryEvent, so it is never stored twice).
function buildRondePickupBatchRecord(code, user, now){
  return {
    code: code,
    source: 'ronde',
    intakeAt: now,
    received: false,
    receivedAt: '',
    receivedBy: '',
    pickedUp: true,
    pickedUpAt: now,
    pickedUpBy: user,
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
    history: []
  };
}

// Ronde pickup / un-pick on the record path. ONE compound ronde.pickup op
// updates the room AND creates its Station batch atomically; 'Nee' is a plain
// ronde.setField that never touches existing batches.
function rondePickupRecord(roomCode, val, actingUser, s, now){
  var lrFields = {};
  if(val){
    lrFields.picked = true; lrFields.pickedAt = now; lrFields.pickedBy = actingUser;
    // Answering 'picked' implies the room was visited (legacy does the same).
    if(peekRoomState(roomCode).visited === null){
      lrFields.visited = true; lrFields.visitedAt = now; lrFields.visitedBy = actingUser;
    }
  } else {
    lrFields.picked = false; lrFields.pickedAt = null; lrFields.pickedBy = null;
  }
  var expect = { picked: rondeExpect(peekRoomState(roomCode).picked) };
  if(val){
    var batchId = 'b_' + roomCode.replace(/\./g, '') + '_' + Date.now() + '_' + Math.floor(Math.random()*1000);
    var pickupOp = enqueueRondeRecordOp('ronde.pickup', {
      code: roomCode,
      lrFields: lrFields,
      expect: expect,
      batchId: batchId,
      record: buildRondePickupBatchRecord(roomCode, actingUser, now),
      batchHistoryEvent: { action: 'Opgehaald', time: now, user: actingUser, eventId: batchId + ':pickup' }
    }, { actor: actingUser, generation: currentDayGeneration() });
    if(!pickupOp){
      // Engine active but enqueue refused: abort loudly; a legacy snapshot
      // write here could duplicate the pickup and its batch.
      try { showToast('Toevoegen aan CGSA-Tracker mislukt – probeer opnieuw.'); } catch(e){}
      return;
    }
    // Optimistic local mirror (UI only) — applied ONLY when the standalone
    // engine did not already commit the op (recordOpNeedsMirror contract):
    // recCommitStandaloneLocally applied the same pickup to room AND batch
    // and persisted it, so a second mirror would duplicate the batch.
    if(recordOpNeedsMirror(pickupOp)){
      rondeMirror(roomCode, lrFields);
      var mirror = buildRondePickupBatchRecord(roomCode, actingUser, now);
      mirror.id = batchId;
      if(typeof stationState !== 'undefined'){
        if(!stationState.entries) stationState.entries = [];
        stationState.entries.push(mirror);
      }
      saveState();
    }
    if(typeof updateStationBadge === 'function') updateStationBadge();
    try { showToast(fmtCode(roomCode) + ' toegevoegd aan CGSA-Tracker'); } catch(e){}
    return;
  }
  var unpickOp = enqueueRondeRecordOp('ronde.setField', {
    code: roomCode, fields: lrFields, expect: expect
  }, { actor: actingUser, generation: currentDayGeneration() });
  if(!unpickOp){
    try { showToast('Bijwerken mislukt – probeer opnieuw.'); } catch(e){}
    return;
  }
  if(recordOpNeedsMirror(unpickOp)) rondeMirror(roomCode, lrFields);
  saveState();
  var activeBatches = (typeof getActiveStationBatchesForRoom === 'function') ? getActiveStationBatchesForRoom(roomCode) : [];
  if(activeBatches.length > 0){
    try { showToast(fmtCode(roomCode) + ': niets opgehaald (blijft in CGSA-Tracker)'); } catch(e){}
  }
}

// Pickup cancellation on the record path: ONE ronde.cancelPickup op clears
// the room's picked fields AND deletes exactly the batches captured at click
// time. Batches created concurrently by another employee (different ids) are
// never touched; already-deleted ids make the op an idempotent no-op.
function rondeCancelPickupRecord(code){
  var roomBatches = (typeof getActiveStationBatchesForRoom === 'function') ? getActiveStationBatchesForRoom(code) : [];
  // Phase 5A.2: cancel exactly the batches THIS room's ronde pickup flow
  // created (source/identity metadata). Unrelated Station-intake batches that
  // share the room code are preserved, and batches created concurrently by
  // another employee after this capture carry ids that are never touched.
  var victims = roomBatches.filter(function(b){ return b && b.source === 'ronde'; });
  var batchIds = victims.map(function(b){ return b.id; });
  // Room pickup status stays consistent with what survives: if any batch for
  // this room remains after the cancellation, the room is still tracked, so
  // the picked fields are left untouched. (PRODUCT AMBIGUITY: whether a
  // surviving Station-intake batch should keep the ronde `picked` flag -
  // reported, not silently re-defined.)
  var survivors = roomBatches.filter(function(b){ return batchIds.indexOf(b.id) === -1; });
  var clearPicked = survivors.length === 0;
  var lrFields = clearPicked ? { picked: null, pickedAt: null, pickedBy: null } : {};
  var cancelOp = enqueueRondeRecordOp('ronde.cancelPickup', {
    code: code,
    batchIds: batchIds,
    lrFields: lrFields,
    expect: { picked: rondeExpect(peekRoomState(code).picked) }
  }, { actor: (typeof currentUser !== 'undefined' ? currentUser : 'unknown'), generation: currentDayGeneration() });
  if(!cancelOp){
    try { showToast('Verwijderen mislukt – probeer opnieuw.'); } catch(e){}
    return;
  }
  // A standalone commit already removed the batches and cleared the room;
  // mirror optimistically only when the engine did not apply the op.
  if(recordOpNeedsMirror(cancelOp)){
    if(typeof stationState !== 'undefined' && stationState.entries){
      stationState.entries = stationState.entries.filter(function(b){ return batchIds.indexOf(b.id) === -1; });
    }
    if(clearPicked) rondeMirror(code, { picked: null, pickedAt: null, pickedBy: null });
  }
  if(typeof updateStationBadge === 'function') updateStationBadge();
  saveState();
  try { showToast(fmtCode(code) + (clearPicked ? ' verwijderd uit CGSA-Tracker' : ': pickup verwijderd (kamer blijft in CGSA-Tracker)')); } catch(e){}
}

// Floor complete / reopen on the record path: ONE ronde.setField op PER ROOM
// with the visited value captured at click time as a precondition, so a bulk
// floor action can never silently overwrite a newer change to any single room
// (a conflicting op is preserved for review instead of overwriting).
function rondeFloorCompleteRecord(flRooms, allDone){
  var now = new Date().toISOString();
  flRooms.forEach(function(rm){
    var prev = peekRoomState(rm.code).visited;
    var fields = allDone
      ? { visited: null, visitedAt: null, visitedBy: null }
      : { visited: true, visitedAt: now, visitedBy: (typeof currentUser !== 'undefined' ? currentUser : 'unknown') };
    var op = enqueueRondeRecordOp('ronde.setField', {
      code: rm.code, fields: fields,
      expect: { visited: rondeExpect(prev) }
    }, { actor: (typeof currentUser !== 'undefined' ? currentUser : 'unknown'), generation: currentDayGeneration() });
    if(op && recordOpNeedsMirror(op)) rondeMirror(rm.code, fields);
  });
  saveState();
}

// Clear route on the record path: ONE ronde.clearRoom op PER ROOM (Phase
// 5A.2). The room header fields and the full checklist reset commit ATOMICALLY
// as a single op with the click-time precondition, so a failed precondition
// never leaves a partially cleared room and other rooms stay independent.
function rondeClearRouteRecord(){
  var rooms = (getRoute().rooms) || [];
  rooms.forEach(function(rm){
    var prev = peekRoomState(rm.code);
    var fields = { visited: null, picked: null, visitedAt: null, visitedBy: null, pickedAt: null, pickedBy: null };
    var op = enqueueRondeRecordOp('ronde.clearRoom', {
      code: rm.code,
      lrFields: fields,
      expect: { visited: rondeExpect(prev.visited), picked: rondeExpect(prev.picked) }
    }, { actor: (typeof currentUser !== 'undefined' ? currentUser : 'unknown'), generation: currentDayGeneration() });
    if(op && recordOpNeedsMirror(op)){
      rondeMirror(rm.code, fields);
      getRoomState(rm.code).checks = [false, false, false, false];
    }
  });
}

function setRoomPicked(roomCode, val, user){
  if(guardAction()) return;
  var s = getRoomState(roomCode);
  var now = new Date().toISOString();
  var actingUser = user || currentUser || 'Guest';

  // Phase 5A.3: when the engine is active, NEVER mutate local room state
  // before the durable enqueue succeeds. rondePickupRecord/rondeMirror
  // handles the optimistic mirror only after a confirmed queue write.
  if(rondeRecordBridgeActive()) return rondePickupRecord(roomCode, val, actingUser, s, now);

  // Legacy path: mutate local state directly.
  s.picked = val;

  if(val){
    s.pickedAt = now;
    s.pickedBy = actingUser;
  } else {
    s.pickedAt = null;
    s.pickedBy = null;
  }

  // Sync into CGSA-Tracker
  if(val){
    if(typeof addStationBatch === 'function'){
      addStationBatch(roomCode, 'ronde', actingUser);
      updateStationBadge();
      showToast(fmtCode(roomCode) + ' toegevoegd aan CGSA-Tracker');
    }
  } else {
    // In a multi-round day, clicking 'Nee' during a second or third visit means nothing was picked up in THIS round.
    // Existing batches in CGSA-Tracker remain untouched!
    var activeBatches = (typeof getActiveStationBatchesForRoom === 'function') ? getActiveStationBatchesForRoom(roomCode) : [];
    if(activeBatches.length > 0){
      showToast(fmtCode(roomCode) + ': niets opgehaald (blijft in CGSA-Tracker)');
    }
  }

  saveState();
  if(typeof pushCloudSync === 'function') pushCloudSync();
}

function renderRooms() {

var r = getRoute();

var rooms = applyRoomSort(r.rooms);



rooms = rooms.filter(function(rm){ return !peekRoomState(rm.code).skipped; });

if (state.filter === 'pending') rooms = rooms.filter(function(rm){ return peekRoomState(rm.code).visited !== true; });

  if (state.filter === 'visited') rooms = rooms.filter(function(rm){ return peekRoomState(rm.code).visited === true; });

  if (state.filter === 'picked')  rooms = rooms.filter(function(rm){ return peekRoomState(rm.code).picked === true; });

  var c = document.getElementById('roomsList');

  if (!rooms.length) { c.innerHTML = '<div class="empty-state">Geen kamers in deze filter.</div>'; return; }



  // Group by floor

  var floorOrder = [];

  var floorMap = {};

  rooms.forEach(function(room) {

    var fl = room.code.split('.')[0];

    if (!floorMap[fl]) { floorMap[fl] = []; floorOrder.push(fl); }

    floorMap[fl].push(room);

  });



  c.innerHTML = floorOrder.map(function(floor) {

    var flRooms = floorMap[floor];

    var allFloorRooms = r.rooms.filter(function(rm){ return rm.code.split('.')[0] === floor; });

    var activeFloorRooms = allFloorRooms.filter(function(rm){ return !peekRoomState(rm.code).skipped; });

    var done = activeFloorRooms.filter(function(rm){ return peekRoomState(rm.code).visited === true; }).length;

    var total = activeFloorRooms.length;

    var allDone = done === total;

    var cfg = getFloorSort(floor);

    var zones = {};

    flRooms.forEach(function(rm){

      var z = (rm.area || '').split(' ')[1];

      if (z && !zones[z]) zones[z] = true;

    });

    var zoneDefs = (cfg.zones || ['Noord','Midden','Zuid']).map(function(z){ return [z, z]; }).filter(function(zd){ return zones[zd[0]]; });

    var zoneBtns = zoneDefs.map(function(zd){

      return '<button class="floor-zone-btn" data-floor="'+floor+'" data-zone="'+zd[0]+'">'+zd[1]+'</button>';

    }).join('');

    return '<div class="floor-group" data-floor="' + floor + '">'

      + '<div class="floor-header">'

        + '<div class="floor-label">'

          + '<div class="floor-badge-wrap">'

            + '<div class="floor-badge">' + floor + '</div>'

            + (zoneBtns ? '<div class="floor-zone-jumps">'+zoneBtns+'</div>' : '')

          + '</div>'

          + '<div>'

            + '<div class="floor-title">Verdieping ' + floor + '</div>'

            + '<div class="floor-sub">' + done + ' / ' + total + ' bezocht</div>'

          + '</div>'

        + '</div>'

        + '<button class="floor-complete-btn' + (allDone ? ' all-done' : '') + '" data-floor="' + floor + '">'

          + (allDone ? '&#10003; Klaar' : 'Alles bezocht')

        + '</button>'

      + '</div>'

      + flRooms.map(function(room){ return roomCardHTML(room); }).join('')

      + '</div>';

  }).join('');




  installRoomsListDelegation(c);


  setTimeout(updateFloatCounter, 50);

    renderFloorJumps();

}

/* -- DELEGATED CLICK HANDLING FOR #roomsList ---------------- */
/* Replaces the per-element listeners attached after every innerHTML render.
   #roomsList is stable, so a single listener covers all of its descendants.
   Handlers look up route/state at click time: nothing is captured from a
   previous render. Order mirrors the original selector passes. */

var _roomsListDelegationInstalled = false;

function installRoomsListDelegation(c) {

  if (!c || _roomsListDelegationInstalled) return;

  _roomsListDelegationInstalled = true;

  c.addEventListener('click', function(e) { onRoomsListClick(c, e); });

}

function onRoomsListClick(c, e) {

  var t = e.target;

  if (!t || typeof t.closest !== 'function') return;

  var cancelBtn = t.closest('button[data-cancel-station]');
  if (cancelBtn) { e.stopPropagation(); handleCancelStation(cancelBtn, e); return; }

  var actionBtn = t.closest('button[data-action]');
  if (actionBtn) { handleRoomAction(c, actionBtn); return; }

  var checklistItem = t.closest('.checklist-item');
  if (checklistItem) { handleChecklistItem(checklistItem); return; }

  var zoneBtn = t.closest('button.floor-zone-btn');
  if (zoneBtn) { handleFloorZoneJump(c, zoneBtn); return; }

  var completeBtn = t.closest('button.floor-complete-btn');
  if (completeBtn) { handleFloorComplete(completeBtn); return; }

}

// Skipped-room "open again" action (was its own listener at data-action=unskip).
// Kept as the first branch of handleRoomAction so one click never runs two actions.
function handleFloorZoneJump(c, btn) {

      var fl = btn.dataset.floor;

      var zone = btn.dataset.zone;

      var cards = Array.from(c.querySelectorAll('.room-card'));

      // One fresh route lookup per click; map room codes to areas.
      var route = getRoute();
      var roomAreas = new Map();
      var routeRooms = (route && route.rooms) ? route.rooms : [];
      for (var ri=0; ri<routeRooms.length; ri++){
        var rc = routeRooms[ri];
        if (rc && !roomAreas.has(rc.code)) roomAreas.set(rc.code, rc.area);
      }

      var target = null;

      for (var i=0;i<cards.length;i++){

        var code = cards[i].id.replace('rc-','').replace(/-/g,'.');

        var area = (roomAreas.get(code) || '').split(' ');

        if (area[0] === fl && area[1] === zone){ target = cards[i]; break; }

      }

      if (target) {

        target.scrollIntoView({behavior:'smooth', block:'center'});

        c.querySelectorAll('.floor-zone-btn').forEach(function(b){ b.classList.toggle('active', b===btn); });

      }

}

function handleFloorComplete(btn) {
  // Guest is read-only: block before any state mutation, confirm() or write.
  if (guardAction()) return;
  // Resolve the route at click time instead of capturing it from the render.
  var r = getRoute();
  if (!r || !r.rooms) return;

    var fl = btn.dataset.floor;

    var flRooms = r.rooms.filter(function(rm){ return rm.code.split('.')[0] === fl; });

    var activeRooms = flRooms.filter(function(rm){ return !peekRoomState(rm.code).skipped; });

    var allDone = activeRooms.length>0 && activeRooms.every(function(rm){ return peekRoomState(rm.code).visited === true; });

    if (allDone && !confirm('Deze verdieping opnieuw openen? Alle kamers worden weer "niet bezocht".')) return;

    if (rondeRecordBridgeActive()){
      rondeFloorCompleteRecord(flRooms, allDone);
    } else if (allDone) {

      flRooms.forEach(function(rm){ getRoomState(rm.code).visited = null; });

    } else {

      flRooms.forEach(function(rm){ getRoomState(rm.code).visited = true; });

    }

    saveState(); renderRooms(); renderHeroStats();

}

function handleRoomAction(c, btn) {

  // Guest is read-only: block before ANY state mutation below (visited, skipped, picked).
  if (guardAction()) return;

  var action = btn.dataset.action;

  if (action === 'note') return;

  if (action === 'unskip') {
    if (rondeRecordBridgeActive()) {
      var unskipOp = enqueueRondeRecordOp('ronde.setField', {
        code: btn.dataset.room,
        fields: { skipped: false },
        expect: { skipped: true }
      }, { actor: currentUser, generation: currentDayGeneration() });
      if(!unskipOp){
        try { showToast('Opnieuw openen mislukt – probeer opnieuw.'); } catch(e){}
        return;
      }
      getRoomState(btn.dataset.room).skipped = false;
    } else {
      var s2 = getRoomState(btn.dataset.room);
      s2.skipped = false;
    }
    saveState();
    renderRooms();
    return;
  }



    var s = getRoomState(btn.dataset.room);

    var val = btn.dataset.value === 'yes';

    if (btn.dataset.action === 'visited') {
      if (rondeRecordBridgeActive()) {
        var vFields = val
          ? { visited: true, visitedAt: new Date().toISOString(), visitedBy: currentUser }
          : { visited: false, visitedAt: null, visitedBy: null };
        var vOp = enqueueRondeRecordOp('ronde.setField', {
          code: btn.dataset.room,
          fields: vFields,
          expect: { visited: rondeExpect(peekRoomState(btn.dataset.room).visited) }
        }, { actor: currentUser, generation: currentDayGeneration() });
        if(!vOp){
          try { showToast('Bijwerken mislukt – probeer opnieuw.'); } catch(e){}
          return;
        }
        rondeMirror(btn.dataset.room, vFields);
      } else {
        s.visited = val;
        s.visitedAt = val ? new Date().toISOString() : null;
        s.visitedBy = val ? currentUser : null;
      }
      saveState();
      if(!rondeRecordBridgeActive() && typeof pushCloudSync === 'function') pushCloudSync();
    }

    if (btn.dataset.action === 'picked') {
      // If answering picked (Ja or Nee), you visited the room
      if (!rondeRecordBridgeActive() && s.visited === null) {
        s.visited = true;
        s.visitedAt = new Date().toISOString();
        s.visitedBy = currentUser;
      }
      setRoomPicked(btn.dataset.room, val, currentUser);
    }

    haptic(val ? 'yes' : 'no');

    lastTouchedRoom = btn.dataset.room;

    var cardId = 'rc-' + btn.dataset.room.replace(/\./g, '-');

    var card = document.getElementById(cardId);

    if (card) {

      // clear old current-room, set on this card

      c.querySelectorAll('.room-card.current-room').forEach(function(el){ el.classList.remove('current-room'); });

      card.classList.add('current-room');

      // update button states for both visited and picked

      ['visited', 'picked'].forEach(function(act) {
        card.querySelectorAll('button[data-action="' + act + '"]').forEach(function(b) {
          b.className = b.dataset.value === 'yes'
            ? (s[act] === true  ? 'yes' : '')
            : (s[act] === false ? 'no'  : '');
        });
      });

      card.classList.toggle('visited-done', s.visited === true);

      // spring-pop on whichever toggle button was tapped (Ja or Nee)

      var tb = card.querySelector('button[data-action="' + btn.dataset.action + '"][data-value="' + (val ? 'yes' : 'no') + '"]');

      if (tb) {

        tb.classList.remove('pop');

        void tb.offsetWidth; // restart animation

        tb.classList.add('pop');

      }

      // update floor sub-count live

      var floor = btn.dataset.room.split('.')[0];

      var flGroup = c.querySelector('.floor-group[data-floor="' + floor + '"]');

      if (flGroup) {

        // Resolve the route at click time; never rely on a render-scoped variable.
        var curRoute = (typeof getRoute === 'function') ? getRoute() : null;
        var routeRooms = (curRoute && curRoute.rooms) ? curRoute.rooms : null;

        if (routeRooms) {

          var allFloorRooms = routeRooms.filter(function(rm){ return rm.code.split('.')[0] === floor; });

          var activeFloorRooms = allFloorRooms.filter(function(rm){ return !peekRoomState(rm.code).skipped; });

          var done = activeFloorRooms.filter(function(rm){ return peekRoomState(rm.code).visited === true; }).length;

          var total = activeFloorRooms.length;

          var allDone = done === total;

          var sub = flGroup.querySelector('.floor-sub');

          if (sub) sub.textContent = done + ' / ' + total + ' bezocht';

          var fcBtn = flGroup.querySelector('.floor-complete-btn');

          if (fcBtn) { fcBtn.innerHTML = allDone ? '&#10003; Klaar' : 'Alles bezocht'; fcBtn.classList.toggle('all-done', allDone); }

        }

      }

    }

    renderHeroStats();



    // Auto-scroll to next pending room ONLY when 'Iets opgehaald?' (picked) is clicked

    if (btn.dataset.action === 'picked') {

      var allCards = Array.from(c.querySelectorAll('.room-card'));

      var thisCard = document.getElementById('rc-' + btn.dataset.room.replace(/\./g, '-'));

      var thisIdx = allCards.indexOf(thisCard);

      function isPending(card){

        var code = card.id.replace('rc-','').replace(/-/g,'.');

        var st = peekRoomState(code);

        return st.visited !== true && !st.skipped;

      }

      var target = null;

      for (var ni = thisIdx + 1; ni < allCards.length; ni++){ if (isPending(allCards[ni])) { target = allCards[ni]; break; } }

      if (!target) { for (var ni2 = 0; ni2 < allCards.length; ni2++){ if (isPending(allCards[ni2])) { target = allCards[ni2]; break; } } }

      if (target) {
        floatRoomIndex = allCards.indexOf(target);
        updateFloatCounter();
        var scrollTargetId = target.id;
        setTimeout(function() {
          // Resolve by id at scroll time: a live-sync re-render (renderRooms)
          // can replace this node inside the delay window, and scrollIntoView
          // on a detached node is a silent no-op - the next card would never
          // become visible.
          var liveCard = document.getElementById(scrollTargetId) || target;
          if (liveCard && liveCard.isConnected && typeof liveCard.scrollIntoView === 'function') {
            liveCard.scrollIntoView({behavior: 'smooth', block: 'center'});
          }
        }, 240);
      }

    }

}

function handleChecklistItem(item) {

    // Guest is read-only: block before toggling the checklist state.
    if (guardAction()) return;

    var room = item.dataset.room;

    var ci = parseInt(item.dataset.check);

    var s = getRoomState(room);

    if(rondeRecordBridgeActive()){
      // Individual checklist INDEX op (absolute value): concurrent toggles of
      // DIFFERENT indices merge; the whole checks array is never synced.
      var cOp = enqueueRondeRecordOp('ronde.setField', {
        code: room,
        fields: {},
        checksIndex: ci,
        checksValue: !s.checks[ci]
      }, { actor: currentUser, generation: currentDayGeneration() });
      if(!cOp){
        try { showToast('Bijwerken mislukt – probeer opnieuw.'); } catch(e){}
        return;
      }
      if(recordOpNeedsMirror(cOp)){
        s.checks[ci] = !s.checks[ci];
      } else {
        // The standalone engine already committed the toggle to the live
        // state and replaced state.roomStates; re-resolve the live room
        // object instead of toggling the detached pre-enqueue reference.
        s = getRoomState(room);
      }
    } else {
      s.checks[ci] = !s.checks[ci];
    }

    item.classList.toggle('checked', s.checks[ci]);

    haptic(s.checks[ci] ? 'yes' : 'tap');

    saveState();

}

function handleCancelStation(btn, e) {
    e.stopPropagation();
    // Guest is read-only: block before confirm() or any station-state write.
    if (guardAction()) return;
    var code = btn.dataset.cancelStation;
    if(confirm('Weet je zeker dat je kamer ' + fmtCode(code) + ' wilt verwijderen uit de CGSA-Tracker?')){
      if(rondeRecordBridgeActive()){
        rondeCancelPickupRecord(code);
        renderRooms();
      } else {
        if(typeof stationState !== 'undefined' && stationState.entries){
          stationState.entries = stationState.entries.filter(function(b){ return b.code !== code; });
          saveStationState(true);
          updateStationBadge();
        }
        renderRooms();
        showToast(fmtCode(code) + ' verwijderd uit CGSA-Tracker');
        if(typeof pushCloudSync === 'function') pushCloudSync();
      }
    }
}









// Filter pills

document.querySelectorAll('.filter-pill').forEach(p=>{

  p.addEventListener('click',()=>{

    state.filter=p.dataset.filter;

    saveState();

    document.querySelectorAll('.filter-pill').forEach(x=>{x.classList.remove('active');x.setAttribute('aria-pressed','false');});

    p.classList.add('active');p.setAttribute('aria-pressed','true');

    renderRooms();

  });

});



/* -- SEARCH ----------------------------------------------- */

var _searchDebounceTimer = null;

/* Programmatic entry point (view switch, clear button, init): runs immediately. */
function doSearch(){
  if(_searchDebounceTimer){ clearTimeout(_searchDebounceTimer); _searchDebounceTimer = null; }
  renderSearchResults();
}

/* Typing entry point: coalesces rapid keystrokes into one render. */
function doSearchDebounced(){
  if(_searchDebounceTimer){ clearTimeout(_searchDebounceTimer); }
  _searchDebounceTimer = setTimeout(function(){
    _searchDebounceTimer = null;
    if(state.activeView !== 'search') return; // never render into an inactive view
    renderSearchResults();
  }, 120);
}

function renderSearchResults(){

  const term=document.getElementById('searchInput').value.trim().toLowerCase();

  const c=document.getElementById('searchResults');

  if(!term){ c.innerHTML='<div class="search-empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>Zoek een kamer op nummer of gebied.</div>'; return; }

  const r=getRoute();
  const termRaw = term.replace(/\./g, '');
  const found=r.rooms.filter(rm=>{
    const codeRaw = rm.code.replace(/\./g, '').toLowerCase();
    const formatted = fmtCode(rm.code).toLowerCase();
    const code = rm.code.toLowerCase();
    const area = (rm.area || '').toLowerCase();
    return formatted.includes(term) || code.includes(term) || (termRaw && codeRaw.includes(termRaw)) || area.includes(term);
  });

  if(!found.length){ c.innerHTML='<div class="search-empty">Geen kamers gevonden voor "'+escapeHtml(term)+'".</div>'; return; }

  c.innerHTML=found.map(room=>{

    const s=peekRoomState(room.code);

    return `<div class="search-result-card" data-jump="${room.code}" style="margin-bottom:var(--s3);cursor:pointer;-webkit-tap-highlight-color:transparent;">

      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--s2)">

        <h3>${fmtCode(room.code)}</h3>

        <span class="tag-pill ${s.visited===true?'green':s.visited===false?'':'blue'}">${s.visited===true?'Bezocht':s.visited===false?'Niet bezocht':'Open'}</span>

      </div>

      <div style="font-size:12px;color:var(--c-muted);margin-bottom:4px">${escapeHtml(room.area || "")}</div>

      <div style="font-size:13px;margin-bottom:var(--s2)">${escapeHtml(room.sterile || "")}</div>

      ${room.note?`<div style="font-size:13px;color:var(--c-muted);margin-bottom:var(--s2)">${escapeHtml(room.note)}</div>`:''}

      ${room.reminder?`<div style="font-size:12px;color:var(--c-accent2);background:color-mix(in srgb,var(--c-accent2) 8%,transparent);padding:8px 10px;border-radius:var(--r-sm)">${escapeHtml(room.reminder)}</div>`:''}

    </div>`;

  }).join('');

  c.querySelectorAll('[data-jump]').forEach(function(card){

    card.addEventListener('click', function(){ jumpToRoom(this.dataset.jump); });

  });

}

document.getElementById('searchInput').addEventListener('input', doSearchDebounced);

document.getElementById('clearSearch').addEventListener('click',()=>{ document.getElementById('searchInput').value=''; doSearch(); });



/* -- FLOOR JUMP BAR -------------------------------------- */

function renderFloorJumps() {

  var r = getRoute();

  var bar = document.getElementById('floorJumps');

  if (!bar) return;

  var floors = [];

  var floorZones = {};

  r.rooms.forEach(function(rm) {

    var fl = rm.code.split('.')[0];

    if (floors.indexOf(fl) === -1) floors.push(fl);

    var z = (rm.area || '').split(' ')[1];

    if (z) { (floorZones[fl] = floorZones[fl] || {}); floorZones[fl][z] = true; }

  });

    bar.innerHTML = floors.map(function(fl) {

      var zoneDefs = (getFloorSort(fl).zones || ['Noord','Midden','Zuid']).map(function(z){ return [z, z==='Noord'?'N':z==='Midden'?'M':'Z']; }).filter(function(zd){ return floorZones[fl] && floorZones[fl][zd[0]]; });

      var zoneBtns = zoneDefs.map(function(zd){

        return '<button class="floor-jump-zone" data-floor="'+fl+'" data-zone="'+zd[0]+'">'+zd[1]+'</button>';

      }).join('');

      return '<div class="floor-jump-item">'

        + '<button class="floor-jump-pill" data-floor="' + fl + '">' + fl + '</button>'

        + (zoneBtns ? '<div class="floor-jump-zones">'+zoneBtns+'</div>' : '')

        + '</div>';

    }).join('');

  // floor number click: toggle zones open + jump to first pending on that floor

  bar.querySelectorAll('.floor-jump-pill').forEach(function(btn) {

    btn.addEventListener('click', function() {

      var fl = btn.dataset.floor;

      var group = document.querySelector('.floor-group[data-floor="' + fl + '"]');
      var target = null;

      if (group) {

        var cards = Array.from(group.querySelectorAll('.room-card'));

        var lastVisitedCard = null, firstPendingCard = null;

        cards.forEach(function(card) {

          var code = card.id.replace('rc-', '').replace(/-/g, '.');

          var st = peekRoomState(code);

          if (st.visited === true) lastVisitedCard = card;

          if (!firstPendingCard && st.visited !== true) firstPendingCard = card;

        });

        target = firstPendingCard || lastVisitedCard || group;

      }

      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });

      bar.querySelectorAll('.floor-jump-pill').forEach(function(b) { b.classList.remove('active'); });

      btn.classList.add('active');

    });

  });

  // zone click: jump to first room of that zone on that floor

  bar.querySelectorAll('.floor-jump-zone').forEach(function(btn) {

    btn.addEventListener('click', function(e) {

      e.stopPropagation();

      var fl = btn.dataset.floor;

      var zone = btn.dataset.zone;

      var cards = Array.from(document.querySelectorAll('#roomsList .room-card'));

      // One fresh route lookup per click; map room codes to areas.
      var route = getRoute();
      var roomAreas = new Map();
      var routeRooms = (route && route.rooms) ? route.rooms : [];
      for (var ri=0; ri<routeRooms.length; ri++){
        var rc = routeRooms[ri];
        if (rc && !roomAreas.has(rc.code)) roomAreas.set(rc.code, rc.area);
      }

      var target = null;

      for (var i=0;i<cards.length;i++){

        var code = cards[i].id.replace('rc-', '').replace(/-/g, '.');

        var area = (roomAreas.get(code) || '').split(' ');

        if (area[0] === fl && area[1] === zone){ target = cards[i]; break; }

      }

      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });

      bar.querySelectorAll('.floor-jump-zone').forEach(function(b){ b.classList.remove('active'); });

      btn.classList.add('active');

    });

  });

  // highlight active floor on scroll

  var scrollEl = document.querySelector('#view-rooms .scroll-region');

  var lastActiveFloor = null;
  var scrollPending = false;

  if (scrollEl) {

    scrollEl.onscroll = function() {

      if (scrollPending) return; // rAF throttle: at most one pass per frame
      scrollPending = true;

      requestAnimationFrame(function() {

        scrollPending = false;

        var groups = document.querySelectorAll('.floor-group[data-floor]');

        var active = null;

        groups.forEach(function(g) {

          var rect = g.getBoundingClientRect();

          if (rect.top <= 120) active = g.dataset.floor;

        });

        if (active === lastActiveFloor) return; // no DOM write needed
        lastActiveFloor = active;

        bar.querySelectorAll('.floor-jump-pill').forEach(function(b) {

          b.classList.toggle('active', b.dataset.floor === active);

        });

      });

    };

  }

  // set first pill active

  var first = bar.querySelector('.floor-jump-pill');

  if (first) { first.classList.add('active'); lastActiveFloor = first.dataset.floor || null; }

}



/* -- DRAG TO REORDER ------------------------------------- */

/* -- SUMMARY ---------------------------------------------- */

function renderSummary(){
  const r=getRoute();
  const rooms=r.rooms;
  const reminders=rooms.filter(rm=>peekRoomState(rm.code).picked===true)
    .slice().sort(function(a,b){
      var pa=a.code.split('.'), pb=b.code.split('.');
      var flA=parseInt(pa[0],10), flB=parseInt(pb[0],10);
      if(flA!==flB) return flA-flB;
      return parseInt(pa[1],10)-parseInt(pb[1],10);
    });
  document.getElementById('sumReminders').textContent=reminders.length;
  const rl=document.getElementById('reminderList');
  if(!reminders.length){ rl.innerHTML='<div class="empty-state">Nog geen reminders. Zodra je kamers afvinkt verschijnt hier automatisch een samenvatting.</div>'; return; }
  rl.innerHTML=reminders.map(room=>{
    let sterielText = room.sterile||'';
    sterielText = sterielText.replace(/Alles steriel; flessen (en glaswerk )?(zonder|met) sticker/gi, 'Alles steriel');
    sterielText = sterielText.replace(/Alles steriel (zonder|met) sticker/gi, 'Alles steriel');
    sterielText = sterielText.replace(/ (met|zonder) sticker/gi, '');
    sterielText = sterielText.replace(/Niets steriel; alleen flessen met rode dop \(plastic rondje erin\)/gi, 'Alleen flessen met rode dop (plastic rondje erin) steriel');
    
    let noteText = room.note || '';
    noteText = noteText.replace(/Schoon en vuil op dezelfde plek\.\s*/gi, '');
    noteText = noteText.replace(/Schoon en vuil op dezelfde plek/gi, '');
    
    const isNiet = /^(niet|niets|nee|no\b)/i.test(sterielText.trim());
    const borderColor = isNiet ? 'var(--c-danger)' : 'var(--c-success)';
    const tagBg    = isNiet ? 'color-mix(in srgb,var(--c-danger) 12%,transparent)' : 'color-mix(in srgb,var(--c-success) 12%,transparent)';
    const tagColor = isNiet ? 'var(--c-danger)' : 'var(--c-success)';
    const tagLabel = isNiet ? 'Niet steriel' : 'Steriel';
    return `<div style="border-radius:var(--r-lg);border:1px solid var(--c-border);border-left:4px solid ${borderColor};background:var(--c-surface);margin-bottom:var(--s3);overflow:hidden;">
      <div style="display:flex;align-items:flex-start;gap:var(--s3);padding:12px var(--s4);">
        <div style="min-width:52px;height:52px;border-radius:var(--r-sm);background:var(--c-pill-bg);color:var(--c-accent);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:16px;font-weight:800;">${fmtCode(room.code)}</div>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
            <span style="font-size:12px;color:var(--c-muted);">${escapeHtml(room.area || "")}</span>
            <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:${tagBg};color:${tagColor};">${tagLabel}</span>
          </div>
          <div style="font-size:13px;font-weight:600;line-height:1.5;">${escapeHtml(sterielText)}</div>
          ${noteText && !isNiet ? `<div style="font-size:12px;color:var(--c-muted);margin-top:5px;line-height:1.5;padding-top:5px;border-top:1px solid var(--c-border);">${escapeHtml(noteText)}</div>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}

function handleClearRoute(btn){
  // Guest is read-only: block before arming the button or clearing the route.
  if (guardAction()) return;
  if (btn.dataset.armed === '1') {
    document.querySelectorAll('.clear-ronde-trigger, #clearRouteBtn').forEach(function(b){
      b.dataset.armed = '';
      b.classList.remove('armed');
      if(b.id === 'clearRouteBtnKamersBottom'){
        b.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg> <span>Ronde leegmaken (Nieuwe ronde starten)</span>';
      } else {
        b.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg> <span>Ronde leegmaken</span>';
      }
    });

    if (rondeRecordBridgeActive()) {
      rondeClearRouteRecord();
    } else {
      getRoute().rooms.forEach(function(rm){
        var s = getRoomState(rm.code);
        s.visited = null;
        s.picked = null;
        s.checks = [false, false, false, false];
      });
    }
    lastTouchedRoom = null;
    floatRoomIndex = 0;
    saveState();
    if(!rondeRecordBridgeActive() && typeof pushCloudSync === 'function') pushCloudSync();
    renderRooms();
    renderSummary();
    renderHeroStats();
    if(typeof haptic === 'function') haptic('off');
    showToast('Ronde leeggemaakt voor een nieuwe ronde');
    return;
  }

  btn.dataset.armed = '1';
  btn.classList.add('armed');
  btn.textContent = 'Nogmaals tikken om te legen';
  setTimeout(function(){
    if (btn.dataset.armed === '1') {
      btn.dataset.armed = '';
      btn.classList.remove('armed');
      if(btn.id === 'clearRouteBtnKamersBottom'){
        btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg> <span>Ronde leegmaken (Nieuwe ronde starten)</span>';
      } else {
        btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg> <span>Ronde leegmaken</span>';
      }
    }
  }, 3500);
}

document.querySelectorAll('.clear-ronde-trigger, #clearRouteBtn').forEach(function(btn){
  btn.addEventListener('click', function(){
    handleClearRoute(this);
  });
});

/* -- UPDATE FILTER COUNTS --------------------------------- */

function updateFilterCounts(){

  // just refresh hero stats, no full re-render needed

  renderHeroStats();

}





/* -- FLOATING SCROLL NAV ---------------------------------- */

let floatRoomIndex = 0;

function getVisibleRoomIds(){

  return Array.from(document.querySelectorAll('#roomsList .room-card')).map(c=>c.id);

}

function scrollToRoomByIndex(idx){

  const ids=getVisibleRoomIds();

  if(!ids.length) return;

  floatRoomIndex=Math.max(0,Math.min(idx,ids.length-1));

  const el=document.getElementById(ids[floatRoomIndex]);

  if(el) el.scrollIntoView({behavior:'smooth',block:'center'});

  updateFloatCounter();

}

function updateFloatCounter(){

  const ids=getVisibleRoomIds();

  document.getElementById('floatCounter').textContent=(floatRoomIndex+1)+' / '+(ids.length||1);

}

function findClosestRoomIndex(){

  const ids=getVisibleRoomIds();

  if(!ids.length) return 0;

  const scrollEl=document.querySelector('#view-rooms .scroll-region');

  const viewH=scrollEl?scrollEl.getBoundingClientRect().height:window.innerHeight;

  const viewTop=scrollEl?scrollEl.getBoundingClientRect().top:0;

  let best=0, bestDist=Infinity;

  ids.forEach((id,i)=>{

    const el=document.getElementById(id);

    if(!el) return;

    const r=el.getBoundingClientRect();

    const elMid=r.top+r.height/2;

    const dist=Math.abs(elMid-(viewTop+viewH/2));

    if(dist<bestDist){bestDist=dist;best=i;}

  });

  return best;

}

document.getElementById('floatPrev').addEventListener('click',()=>{

  floatRoomIndex=findClosestRoomIndex();

  scrollToRoomByIndex(floatRoomIndex-1);

});

document.getElementById('floatNext').addEventListener('click',()=>{

  floatRoomIndex=findClosestRoomIndex();

  scrollToRoomByIndex(floatRoomIndex+1);

});



/* -- INIT ------------------------------------------------- */

loadState();

// apply persisted theme

document.documentElement.setAttribute('data-theme', state.theme || 'light');

renderHome();

doSearch();

// sync persisted filter pill

document.querySelectorAll('.filter-pill').forEach(x=>{var on=x.dataset.filter===state.filter;x.classList.toggle('active',on);x.setAttribute('aria-pressed',on?'true':'false');});

// View restore: intentionally NOT done here. app.js (loaded last) ends with
// setAppMode(appMode), which calls switchView(state.activeView || 'home') in Ronde mode
// and switchStationView(stationState.activeView || 'overzicht') in Station mode, so the
// persisted view is restored exactly once. Requires: loadState() above has run (state.activeView
// populated) and app.js loads after this file (index.html order).

// SW update flow: beheerd door js/update.js (gebruikersbevestigd, veilige reload).
// De oude force-reload hier is verwijderd: die herlaadde employees midden in
// niet-gesynchroniseerd werk (zie het update-incident van december 2026).

if (window.CGSASwUpdate && typeof window.CGSASwUpdate.init === 'function') {
  window.CGSASwUpdate.init();
} else {
  // Fallback (alleen als update.js niet geladen is): registreer zonder auto-reload.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(function () {});
  }
}




function renderSortControls(){

  var fc = document.getElementById('sortFloorCtl');

  var zo = document.getElementById('zoneOrderCtl');

  var zr = document.getElementById('zoneRevCtl');

  if(!fc||!zo||!zr) return;

  var r = getRoute();

  var floors = [];

  r.rooms.forEach(function(rm){ var fl=floorOf(rm); if(floors.indexOf(fl)===-1) floors.push(fl); });

  if (!selectedSortFloor || floors.indexOf(selectedSortFloor)===-1) selectedSortFloor = floors[0];

  var cfg = state.roomSort[selectedSortFloor] || { zones: (DEFAULT_SORT.zones||[]).slice(), zoneRev: {} };

  // floor picker

  fc.innerHTML = floors.map(function(fl){

    return '<button class="filter-pill'+(fl===selectedSortFloor?' active':'')+'" aria-pressed="'+(fl===selectedSortFloor?'true':'false')+'" data-floor="'+fl+'">'+fl+'</button>';

  }).join('');

  fc.querySelectorAll('[data-floor]').forEach(function(b){

    b.addEventListener('click', function(){

      selectedSortFloor = b.dataset.floor;

      renderSortControls();

    });

  });

  // zones that the selected floor actually has

  var floorZonesSet = {};

  r.rooms.forEach(function(rm){ if(floorOf(rm)===selectedSortFloor){ var z=zoneOf(rm); if(z) floorZonesSet[z]=true; } });

  var floorZones = Object.keys(floorZonesSet);

  // zone order -- drag chips to reorder (only the zones this floor has)

  var allZones = ['Noord','Midden','Zuid'];

  var revInit = {Noord:'N', Midden:'M', Zuid:'Z'};

  var order = (cfg.zones && cfg.zones.length) ? cfg.zones.slice() : allZones.slice();

  // keep only zones the floor has, preserving the saved order; append any new ones

  order = order.filter(function(z){ return floorZonesSet[z]; });

  floorZones.forEach(function(z){ if(order.indexOf(z)===-1) order.push(z); });

  zo.innerHTML = '<div class="zone-drag-wrap" id="zoneDragWrap">'

    + order.map(function(z){ return '<button type="button" class="zone-drag-chip" data-zone-drag="'+z+'"><span class="drag-handle" aria-hidden="true">&#x28FF;</span>'+revInit[z]+'</button>'; }).join('')

    + '</div>';

  // per-zone direction (only zones this floor has)

  zr.innerHTML = order.map(function(z){

    var isRev = !!cfg.zoneRev[z];

    return '<button class="filter-pill'+(isRev?' active':'')+'" data-zone="'+z+'" title="'+z+(isRev?' (omgekeerd)':'')+'">'+revInit[z]+(isRev?' &#8595;':' &#8593;')+'</button>';

  }).join('');

  initZoneDrag();

  zr.querySelectorAll('[data-zone]').forEach(function(b){

    b.addEventListener('click', function(){

      var z = b.dataset.zone;

      if (!state.roomSort[selectedSortFloor]) state.roomSort[selectedSortFloor] = { zones:(DEFAULT_SORT.zones||[]).slice(), zoneRev:{} };

      state.roomSort[selectedSortFloor].zoneRev[z] = !state.roomSort[selectedSortFloor].zoneRev[z];

      saveState(); renderSortControls(); renderRooms();

    });

  });

}

function initZoneDrag(){

  var wrap = document.getElementById('zoneDragWrap');

  if (!wrap || !window.PointerEvent) return;

  var dragEl = null, pid = null;

  function commit(){

    var seq = Array.prototype.slice.call(wrap.children).map(function(c){ return c.dataset.zoneDrag; });

    if (!state.roomSort[selectedSortFloor]) state.roomSort[selectedSortFloor] = { zones:(DEFAULT_SORT.zones||[]).slice(), zoneRev:{} };

    state.roomSort[selectedSortFloor].zones = seq;

    saveState(); renderSortControls(); renderRooms();

  }

  wrap.addEventListener('pointerdown', function(e){

    var btn = e.target.closest('.zone-drag-chip');

    if (!btn) return;

    dragEl = btn; pid = e.pointerId;

    btn.classList.add('dragging');

    try { btn.setPointerCapture(pid); } catch(err){}

    if (navigator.vibrate) navigator.vibrate(10);

  });

  wrap.addEventListener('pointermove', function(e){

    if (!dragEl || e.pointerId !== pid) return;

    var others = Array.prototype.slice.call(wrap.querySelectorAll('.zone-drag-chip:not(.dragging)'));

    var next = null;

    for (var i=0;i<others.length;i++){

      var box = others[i].getBoundingClientRect();

      if (e.clientX < box.left + box.width/2) { next = others[i]; break; }

    }

    var oldPos = {};

    others.forEach(function(b){ oldPos[b.dataset.zoneDrag] = b.getBoundingClientRect(); });

    wrap.insertBefore(dragEl, next || null);

    others.forEach(function(b){

      var ob = oldPos[b.dataset.zoneDrag];

      var nb = b.getBoundingClientRect();

      var dx = ob.left - nb.left;

      if (dx !== 0 && b.animate) {

        b.animate([{transform:'translateX('+dx+'px)'},{transform:'translateX(0)'}], {duration:180, easing:'cubic-bezier(0.2,0.8,0.2,1)'});

      }

    });

  });

  function stop(e){

    if (!dragEl || e.pointerId !== pid) return;

    dragEl.classList.remove('dragging');

    try { if (dragEl.hasPointerCapture(pid)) dragEl.releasePointerCapture(pid); } catch(err){}

    dragEl = null; pid = null;

    commit();

  }

  wrap.addEventListener('pointerup', stop);

  wrap.addEventListener('pointercancel', stop);

}

function renderInstellen(){var r=getRoute();var rooms=r?r.rooms:[];var c=document.getElementById('installenList');renderSortControls();var skipSection='<div class="skip-chips-section"><div class="skip-chips-title">Overslaan vandaag</div><div class="skip-chips-grid">';rooms.forEach(function(room){var s=peekRoomState(room.code);skipSection+='<button class="skip-chip'+(s.skipped?' skip-chip-active':'')+'" data-skip-chip="'+room.code+'">'+fmtCode(room.code)+'</button>';});skipSection+='</div></div>';if(c){c.innerHTML=skipSection;c.querySelectorAll('[data-skip-chip]').forEach(function(btn){btn.addEventListener('click',function(){if(guardAction())return;var code=this.dataset.skipChip;var s=getRoomState(code);s.skipped=!s.skipped;this.classList.toggle('skip-chip-active',s.skipped);saveState();renderRooms();});});}
}

    

/* -- ALGEMENE INFO TOGGLE -- */

var _algToggle=document.getElementById('algInfoToggle');if(_algToggle)_algToggle.addEventListener('click', function() {

  var body = document.getElementById('algInfoBody');

  var chev = document.getElementById('algInfoChevron');

  var open = body.style.display === 'block';

  body.style.display = open ? 'none' : 'block';

  chev.style.transform = open ? '' : 'rotate(180deg)';

});






