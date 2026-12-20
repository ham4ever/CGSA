/* --- HTML ESCAPE UTILITY (defined here because sync.js loads before station.js) --- */
function escapeHtmlSync(str){
  if(!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
function safeColorClass(col){
  // Whitelist: only single lowercase letter a-z
  return /^[a-z]$/.test(col) ? col : 'y';
}

/* --- USERS & 4-DIGIT PIN SECURITY (FIREBASE + LOCAL CACHE) --- */
// Default template for fresh installation / offline initialization
// Real PINs are loaded dynamically from Firebase Database ('users/') and cached locally.
var DEFAULT_USERS = {
  'Guest': { pin: '0000', role: 'user', color: 'g' }
  // Real users are loaded from Firebase on connect
};

var users = JSON.parse(JSON.stringify(DEFAULT_USERS));
try {
  var cachedUsers = localStorage.getItem('cgsa_users_cache');
  if(cachedUsers){
    var parsedU = JSON.parse(cachedUsers);
    if(parsedU && typeof parsedU === 'object' && Object.keys(parsedU).length > 0){
      users = parsedU;
    }
  }
} catch(e){}

var currentUser = 'Guest';
try {
  var savedCur = localStorage.getItem('wasstraat_user');
  if(savedCur && users[savedCur]) currentUser = savedCur;
  else currentUser = 'Guest'; // Never auto-login as the first catalog user (could be an admin)
} catch(e){}

var pendingUserSwitch = null;
var usersRef = null;
var roomsRef = null;

function saveUsersLocally(){
  try {
    localStorage.setItem('cgsa_users_cache', JSON.stringify(users));
  } catch(e){}
}

function syncUsersToFirebase(){
  saveUsersLocally();
  if(usersRef){
    usersRef.set(users).catch(function(err){
      console.warn('Firebase users sync error:', err);
    });
  }
}

function updateUserRolePermissions(){
  var isAdmin = (users[currentUser] && users[currentUser].role === 'admin');
  var clearBtn = document.getElementById('clearBtn');
  if(clearBtn){
    clearBtn.style.display = isAdmin ? '' : 'none';
  }
  var adminFooter = document.getElementById('userAdminFooter');
  if(adminFooter){
    adminFooter.style.display = isAdmin ? 'block' : 'none';
  }
}

/* --- PERMISSION HELPERS (client-side enforcement; DB rules are separate) --- */
function hasValidPin(uName){
  var u = users[uName];
  return !!(u && u.pin && String(u.pin).length > 0);
}
function requireAdmin(){
  var u = users[currentUser];
  if(u && u.role === 'admin') return true;
  showToast('Alleen de admin kan deze actie uitvoeren.');
  return false;
}

function renderUserDropdown(){
  var list = document.getElementById('userDropdownList');
  if(!list) return;
  list.innerHTML = '';
  Object.keys(users).forEach(function(name){
    var u = users[name];
    var col = (u && u.color) ? u.color : 'y';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'user-dropdown-item' + (name === currentUser ? ' active' : '');
    btn.dataset.user = name;
    var safeName = escapeHtmlSync(name);
    var safeCol = safeColorClass(col);
    btn.innerHTML = '<span class="user-avatar ' + safeCol + '">' + safeName.charAt(0).toUpperCase() + '</span>' +
                    '<span class="user-dropdown-name">' + safeName + '</span>' +
                    '<span class="user-check">&#10003;</span>';
    btn.addEventListener('click', function(e){
      e.preventDefault();
      var userSelectorWrap = document.getElementById('userSelectorWrap');
      if(userSelectorWrap) userSelectorWrap.classList.remove('open');
      requestUserSwitch(name);
    });
    list.appendChild(btn);
  });
}

function setCurrentUser(user){
  if(!users[user]) user = 'Guest'; // Invalid identity always falls back to Guest
  var previousUser = currentUser;
  currentUser = user;
  try { localStorage.setItem('wasstraat_user', user); } catch(e){}

  // Update compact topbar badge
  var topbarAvatar = document.getElementById('topbarAvatar');
  var topbarName = document.getElementById('topbarUserName');
  var uData = users[user] || { color: 'y' };
  if(topbarAvatar){
    topbarAvatar.className = 'user-avatar ' + (uData.color || 'y');
    topbarAvatar.textContent = user ? user[0].toUpperCase() : 'Y';
  }
  if(topbarName){
    topbarName.textContent = (user === 'Guest') ? 'Guest' : user;
  }
  // Show/hide read-only banner
  var guestChip = document.getElementById('guestChip');
  if(guestChip) guestChip.style.display = (user === 'Guest') ? 'inline' : 'none';

  // Update active state in dropdown
  document.querySelectorAll('.user-dropdown-item').forEach(function(b){
    b.classList.toggle('active', b.dataset.user === user);
  });

  // Update permissions: Only admin role can close day and see Admin button
  updateUserRolePermissions();

  if(previousUser !== currentUser && typeof refreshLabRondePreference === 'function'){
    refreshLabRondePreference();
  }
  showToast('Ingelogd als ' + user);
}

// User dropdown open / close listeners
var userSelectorWrap = document.getElementById('userSelectorWrap');
var currentUserBtn = document.getElementById('currentUserBtn');
if(currentUserBtn && userSelectorWrap){
  currentUserBtn.addEventListener('click', function(e){
    e.stopPropagation();
    userSelectorWrap.classList.toggle('open');
  });
}

document.addEventListener('click', function(e){
  if(userSelectorWrap && !userSelectorWrap.contains(e.target)){
    userSelectorWrap.classList.remove('open');
  }
});

function requestUserSwitch(targetUser){
  if(targetUser === currentUser) return;
  if(targetUser === 'Guest'){ setCurrentUser('Guest'); return; }
  pendingUserSwitch = targetUser;
  var pinModal = document.getElementById('pinModal');
  var pinTitle = document.getElementById('pinModalTitle');
  var pinSub = document.getElementById('pinModalSub');
  var pinInput = document.getElementById('pinInput');
  var pinError = document.getElementById('pinError');
  
  if(pinTitle) pinTitle.textContent = 'Pincode voor ' + targetUser;
  if(pinSub) pinSub.textContent = 'Voer de 4-cijferige pincode in om te wisselen.';
  if(pinError) {
    pinError.style.display = 'none';
    pinError.textContent = '';
  }
  if(pinInput) {
    pinInput.value = '';
    pinInput.classList.remove('error');
    pinInput.style.borderColor = '';
  }
  if(pinModal) pinModal.classList.add('open');
  if(pinInput){
    try { pinInput.focus({ preventScroll: true }); } catch(e){ pinInput.focus(); }
  }
  setTimeout(function(){
    if(pinInput) {
      try { pinInput.focus({ preventScroll: true }); } catch(e){ pinInput.focus(); }
    }
  }, 50);
  setTimeout(function(){
    if(pinInput) {
      try { pinInput.focus({ preventScroll: true }); } catch(e){ pinInput.focus(); }
    }
  }, 150);
}

/* --- PIN HASHING (SHA-256 VIA WEB CRYPTO API) --- */
async function hashPin(pin){
  if(!pin) return '';
  var clean = pin.toString().trim();
  if(/^[a-f0-9]{64}$/i.test(clean)) return clean; // already SHA-256 hashed
  if(window.crypto && crypto.subtle && window.TextEncoder){
    try {
      var encoder = new TextEncoder();
      var data = encoder.encode('cgsa_salt_v1_' + clean);
      var buffer = await crypto.subtle.digest('SHA-256', data);
      var hashArray = Array.from(new Uint8Array(buffer));
      return hashArray.map(function(b){ return b.toString(16).padStart(2, '0'); }).join('');
    } catch(e){}
  }
  var h = 0;
  for(var i = 0; i < clean.length; i++){
    h = ((h << 5) - h) + clean.charCodeAt(i);
    h |= 0;
  }
  return 'hash_' + Math.abs(h);
}

async function verifyPin(entered, expected){
  if(!expected) return false;
  if(expected.length === 4 && entered === expected) return true;
  var enteredHash = await hashPin(entered);
  return enteredHash === expected;
}

var pinVerifyInProgress = false;

async function verifyAndSwitchUser(){
  var pinInput = document.getElementById('pinInput');
  var pinError = document.getElementById('pinError');
  var pinModal = document.getElementById('pinModal');
  if(!pinInput || !pendingUserSwitch) return;
  if(pinVerifyInProgress) return; // Ignore overlapping verification attempts
  var requestedUser = pendingUserSwitch; // Capture target before any async work
  pinVerifyInProgress = true;

  try {
    var entered = pinInput.value.replace(/\D/g, '').trim();
    var target = users[requestedUser];

    // Fail closed: unknown account or no configured PIN (no '0000' fallback)
    if(!target || !hasValidPin(requestedUser)){
      pendingUserSwitch = null;
      if(pinModal) pinModal.classList.remove('open');
      pinInput.value = '';
      if(pinError) pinError.style.display = 'none';
      renderUserDropdown();
      showToast('Account niet beschikbaar.');
      return;
    }

    var isValid = await verifyPin(entered, target.pin);

    // Revalidate after async hashing: the modal may have been cancelled, the
    // pending target may have changed, or the account may have been deleted
    // or replaced (e.g. by a Firebase update) while verification was running.
    if(pendingUserSwitch !== requestedUser) return;
    if(!users[requestedUser] || users[requestedUser] !== target){
      pendingUserSwitch = null;
      if(pinModal) pinModal.classList.remove('open');
      pinInput.value = '';
      if(pinError) pinError.style.display = 'none';
      renderUserDropdown();
      showToast('Account niet beschikbaar.');
      return;
    }

    if(isValid){
      var u = requestedUser;
      // Upgrade legacy plain-text PIN to secure SHA-256 hash in storage automatically
      if(users[u].pin.length === 4){
        users[u].pin = await hashPin(entered);
        syncUsersToFirebase();
      }
      setCurrentUser(u);
      if(pinModal) pinModal.classList.remove('open');
      haptic('yes');
      pendingUserSwitch = null;
      pinInput.value = '';
      if(pinError) pinError.style.display = 'none';
    } else {
      if(pinError){
        pinError.textContent = 'Onjuiste pincode!';
        pinError.style.display = 'block';
      }
      pinInput.classList.add('error');
      pinInput.value = '';
      haptic('no');
      setTimeout(function(){
        if(pinInput) {
          pinInput.classList.remove('error');
          pinInput.focus();
        }
      }, 380);
    }
  } finally {
    pinVerifyInProgress = false;
  }
}

var pinModal = document.getElementById('pinModal');
var closePinModalBtn = document.getElementById('closePinModalBtn');
var cancelPinBtn = document.getElementById('cancelPinBtn');
var confirmPinBtn = document.getElementById('confirmPinBtn');
var pinInput = document.getElementById('pinInput');

if(closePinModalBtn){
  closePinModalBtn.addEventListener('click', function(){
    if(pinModal) pinModal.classList.remove('open');
    pendingUserSwitch = null;
  });
}
if(cancelPinBtn){
  cancelPinBtn.addEventListener('click', function(){
    if(pinModal) pinModal.classList.remove('open');
    pendingUserSwitch = null;
  });
}
if(confirmPinBtn){
  confirmPinBtn.addEventListener('click', function(){
    verifyAndSwitchUser();
  });
}
if(pinInput){
  pinInput.addEventListener('input', function(){
    this.value = this.value.replace(/\D/g, '').slice(0, 4);
    var pinError = document.getElementById('pinError');
    if(pinError) pinError.style.display = 'none';
    if(this.value.length === 4){
      setTimeout(verifyAndSwitchUser, 60);
    }
  });
  pinInput.addEventListener('keydown', function(e){
    if(e.key === 'Enter'){
      verifyAndSwitchUser();
    }
  });
}

/* --- ADMIN PANEL USER MANAGEMENT MODAL LOGIC --- */
var activePinEditingUser = null;

function renderUserAdminList(){
  var container = document.getElementById('adminUserListContainer');
  if(!container) return;
  container.innerHTML = '';

  Object.keys(users).forEach(function(name){
    var u = users[name];
    var col = (u && u.color) ? u.color : 'y';
    var isSelf = (name === currentUser);
    var isEditing = (activePinEditingUser === name);

    var row = document.createElement('div');
    row.className = 'admin-user-row';
    row.style.flexDirection = 'column';
    row.style.alignItems = 'stretch';
    row.style.gap = '4px';

    var topRowHtml = 
      '<div style="display:flex;align-items:center;justify-content:space-between;width:100%;">' +
        '<div style="display:flex;align-items:center;gap:9px;min-width:0;">' +
          '<span class="user-avatar ' + safeColorClass(col) + '">' + escapeHtmlSync(name).charAt(0).toUpperCase() + '</span>' +
          '<div style="min-width:0;">' +
            '<div style="font-weight:700;font-size:13px;display:flex;align-items:center;gap:6px;">' +
              '<span>' + escapeHtmlSync(name) + '</span>' +
              (isSelf ? '<span style="font-size:10px;background:color-mix(in srgb,var(--c-accent) 20%,transparent);color:var(--c-accent);padding:1px 6px;border-radius:4px;font-weight:800;">Admin</span>' : '') +
            '</div>' +
            '<div style="font-size:11.5px;color:var(--c-muted);font-family:monospace;letter-spacing:1px;">PIN: ' + (u.pin ? (u.pin.length > 8 ? '•••• (SHA-256 beveiligd)' : '•••• (ongehashed)') : '----') + '</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:6px;align-items:center;flex-shrink:0;">' +
          '<button type="button" class="admin-btn-sm" data-action="toggle-pin-edit" data-user="' + escapeHtmlSync(name) + '">' + (isEditing ? 'Sluiten' : 'Wijzig PIN') + '</button>' +
          (!isSelf ? '<button type="button" class="admin-btn-sm del" data-action="delete-user" data-user="' + escapeHtmlSync(name) + '" title="Verwijderen">&#128465;&#65039;</button>' : '') +
        '</div>' +
      '</div>';

    var editBoxHtml = '';
    if(isEditing){
      editBoxHtml = 
        '<div class="admin-pin-edit-box">' +
          '<span style="font-size:11px;font-weight:700;color:var(--c-muted);">Nieuwe PIN:</span>' +
          '<input type="password" class="admin-pin-input-sm" id="inlinePinInput_' + escapeHtmlSync(name) + '" maxlength="4" pattern="[0-9]*" inputmode="numeric" placeholder="••••" value="" />' +
          '<button type="button" class="admin-btn-sm" style="background:var(--c-accent);color:#fff;border-color:var(--c-accent);" data-action="save-pin" data-user="' + escapeHtmlSync(name) + '">Opslaan</button>' +
          '<button type="button" class="admin-btn-sm" data-action="reset-pin-0000" data-user="' + escapeHtmlSync(name) + '" title="Zet op 0000">0000</button>' +
        '</div>';
    }

    row.innerHTML = topRowHtml + editBoxHtml;
    container.appendChild(row);
  });

  // Attach handlers
  container.querySelectorAll('[data-action="toggle-pin-edit"]').forEach(function(b){
    b.addEventListener('click', function(){
      var uName = this.dataset.user;
      activePinEditingUser = (activePinEditingUser === uName) ? null : uName;
      renderUserAdminList();
      if(activePinEditingUser){
        var inp = document.getElementById('inlinePinInput_' + activePinEditingUser);
        if(inp) { inp.focus(); inp.select(); }
      }
    });
  });

  container.querySelectorAll('[data-action="save-pin"]').forEach(function(b){
    b.addEventListener('click', async function(){
      if(!requireAdmin()) return;
      var uName = this.dataset.user;
      var inp = document.getElementById('inlinePinInput_' + uName);
      if(!inp) return;
      var newPin = inp.value.trim();
      if(!/^\d{4}$/.test(newPin)){
        alert('De pincode moet exact 4 cijfers zijn (bijv. 1234)!');
        inp.focus();
        return;
      }
      if(users[uName]){
        users[uName].pin = await hashPin(newPin);
        syncUsersToFirebase();
        activePinEditingUser = null;
        renderUserAdminList();
        showToast('Pincode voor ' + uName + ' veilig bijgewerkt!');
      }
    });
  });

  container.querySelectorAll('[data-action="reset-pin-0000"]').forEach(function(b){
    b.addEventListener('click', async function(){
      if(!requireAdmin()) return;
      var uName = this.dataset.user;
      if(users[uName]){
        users[uName].pin = await hashPin('0000');
        syncUsersToFirebase();
        activePinEditingUser = null;
        renderUserAdminList();
        showToast('Pincode voor ' + uName + ' gereset naar 0000');
      }
    });
  });

  container.querySelectorAll('[data-action="delete-user"]').forEach(function(b){
    b.addEventListener('click', function(){
      if(!requireAdmin()) return;
      var uName = this.dataset.user;
      if(users[uName] && users[uName].role === 'admin' && uName === currentUser){
        alert('Je kan je eigen admin-account niet verwijderen!');
        return;
      }
      if(confirm('Weet je zeker dat je ' + uName + ' wilt verwijderen?')){
        delete users[uName];
        syncUsersToFirebase();
        renderUserDropdown();
        renderUserAdminList();
        showToast(uName + ' verwijderd');
      }
    });
  });
}

function setupAdminPanelEvents(){
  var openBtn = document.getElementById('openUserAdminBtn');
  var modal = document.getElementById('userAdminModal');
  var closeBtn = document.getElementById('closeUserAdminModalBtn');
  var addBtn = document.getElementById('addNewUserBtn');
  var nameInput = document.getElementById('newUserNameInput');
  var pinInput = document.getElementById('newUserPinInput');
  var errDiv = document.getElementById('newUserError');

  if(openBtn && modal){
    openBtn.addEventListener('click', function(e){
      if(!requireAdmin()) return;
      e.stopPropagation();
      var userSelectorWrap = document.getElementById('userSelectorWrap');
      if(userSelectorWrap) userSelectorWrap.classList.remove('open');
      renderUserAdminList();
      if(nameInput) nameInput.value = '';
      if(pinInput) pinInput.value = '';
      if(errDiv) { errDiv.style.display = 'none'; errDiv.textContent = ''; }
      modal.classList.add('open');
    });
  }

  if(closeBtn && modal){
    closeBtn.addEventListener('click', function(){
      modal.classList.remove('open');
    });
  }

  if(addBtn){
    addBtn.addEventListener('click', async function(){
      if(!requireAdmin()) return;
      if(!nameInput || !pinInput) return;
      var name = nameInput.value.trim();
      var pin = pinInput.value.trim();

      if(errDiv) { errDiv.style.display = 'none'; errDiv.textContent = ''; }

      if(!name){
        if(errDiv) { errDiv.textContent = 'Vul een naam in.'; errDiv.style.display = 'block'; }
        return;
      }
      if(users[name]){
        if(errDiv) { errDiv.textContent = 'Er bestaat al een medewerker met deze naam.'; errDiv.style.display = 'block'; }
        return;
      }
      if(!/^\d{4}$/.test(pin)){
        if(errDiv) { errDiv.textContent = 'Pincode moet exact 4 cijfers zijn.'; errDiv.style.display = 'block'; }
        return;
      }

      var colorKeys = ['y', 'k', 'd', 'm', 'e', 's'];
      var existingColors = Object.values(users).map(function(u){ return u.color; });
      var chosenColor = colorKeys.find(function(c){ return !existingColors.includes(c); }) || colorKeys[Math.floor(Math.random() * colorKeys.length)];

      var hashedPin = await hashPin(pin);
      users[name] = {
        pin: hashedPin,
        role: 'user',
        color: chosenColor
      };

      syncUsersToFirebase();
      renderUserDropdown();
      renderUserAdminList();
      nameInput.value = '';
      pinInput.value = '';
      showToast('Medewerker ' + name + ' toegevoegd (met veilige PIN)!');
    });
  }
}

/* --- CLOUD SYNC (FIREBASE REALTIME DATABASE) --- */
var db = null, syncRef = null;
var isRemoteUpdate = false;

/* --- DAY GENERATION, CONNECTIVITY & DURABLE PENDING OPERATIONS --------
 * Local helpers only: nothing here touches Firebase unless syncRef exists,
 * i.e. a cloud database was explicitly configured in the sync UI.
 * Durability rules implemented below:
 *   - operational changes are persisted locally BEFORE any network write
 *   - payloads + their generation are immutable once queued
 *   - pending ops carry unique ids; completion removes only its own id
 *   - rejected uploads keep the local recovery copy until the rejected
 *     upload itself succeeded
 */
var PENDING_OPS_KEY = 'wasstraat_pending_ops';
var REJECTED_LOCAL_KEY = 'wasstraat_rejected_local';
var DAY_META_KEY = 'wasstraat_day_meta';
var REJECTED_DB_PATH = 'wasstraat_rejected';
var LEGACY_DAY_GENERATION = 1; // remote days written before this patch

var isConnectedNow = false;
var closingDayInFlight = false;
var pendingOps = [];
var rejectedLocal = [];
var pendingSnapshot = null;      // incoming snapshot held back while recovery is open
var pendingOpCounter = 0;
var applyRemoteSnapshot = null;  // installed by initCloudSync()

function cloudSyncConfigured(){ return !!db; }

// No configured database -> standalone local-only mode, always "available".
function isOnlineNow(){ return cloudSyncConfigured() ? isConnectedNow : true; }
function hasPendingOps(){ return pendingOps.length > 0; }

function loadDayMeta(){
  try {
    var m = JSON.parse(localStorage.getItem(DAY_META_KEY) || 'null');
    if(m && typeof m.generation === 'number' && isFinite(m.generation)) return m;
  } catch(e){}
  return null;
}
function currentDayGeneration(){
  var m = loadDayMeta();
  return m ? m.generation : LEGACY_DAY_GENERATION;
}
function advanceDayGeneration(toGen){
  var m = loadDayMeta() || {};
  m.generation = toGen;
  m.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(DAY_META_KEY, JSON.stringify(m));
    return true;
  } catch(err){
    console.error('Day generation could not be persisted:', err);
    try { showToast('⚠️ Daggeneratie kon niet worden opgeslagen.'); } catch(e){}
    return false;
  }
}
// Remote days predating this patch carry no generation marker.
function txnDayGeneration(txnData){
  if(!txnData) return null;
  var g = txnData.dayGeneration;
  return (typeof g === 'number' && isFinite(g)) ? g : LEGACY_DAY_GENERATION;
}
function requireOnlineForCloud(){
  if(cloudSyncConfigured() && !isOnlineNow()){
    showToast('🔴 Geen cloudverbinding – dagafsluiting niet uitgevoerd. Probeer opnieuw zodra je online bent.');
    return false;
  }
  return true;
}

function persistPendingOps(){
  try { localStorage.setItem(PENDING_OPS_KEY, JSON.stringify(pendingOps)); return true; }
  catch(err){
    console.error('Pending changes NOT persisted:', err);
    try { showToast('⚠️ Lokaal opslaan mislukt – wijzigingen zijn NIET geborgd!'); } catch(e){}
    return false;
  }
}
function persistRejectedLocal(){
  try { localStorage.setItem(REJECTED_LOCAL_KEY, JSON.stringify(rejectedLocal)); return true; }
  catch(err){
    console.error('Rejected recovery copy NOT persisted:', err);
    try { showToast('⚠️ Herstelkopie kon niet worden opgeslagen!'); } catch(e){}
    return false;
  }
}
function loadDurableQueues(){
  try {
    var p = JSON.parse(localStorage.getItem(PENDING_OPS_KEY) || '[]');
    if(Array.isArray(p)) pendingOps = p
      .filter(function(o){ return o && o.id && o.payload; })
      .map(function(o){
        // A restart can never leave an op flagged as uploaded.
        if(o.inFlight) o.inFlight = false;
        return o;
      });
  } catch(e){ pendingOps = []; }
  try {
    var r = JSON.parse(localStorage.getItem(REJECTED_LOCAL_KEY) || '[]');
    if(Array.isArray(r)) rejectedLocal = r.filter(function(x){ return x && x.id; });
  } catch(e){ rejectedLocal = []; }
}
function newOpId(kind){
  pendingOpCounter += 1;
  return 'op_' + kind + '_' + Date.now() + '_' + pendingOpCounter + '_' + Math.floor(Math.random() * 100000);
}
// Repeated saves of the same generation collapse into one pending op, so an
// offline day cannot grow an unbounded queue; newer ops are never dropped.
function enqueueStateOp(payload){
  var gen = currentDayGeneration();
  for(var i = pendingOps.length - 1; i >= 0; i--){
    var op = pendingOps[i];
    if(op.kind === 'state' && op.generation === gen && !op.inFlight){
      op.payload = payload;
      op.updatedAt = new Date().toISOString();
      persistPendingOps();
      return op;
    }
  }
  var fresh = { id: newOpId('state'), kind: 'state', generation: gen, payload: payload, createdAt: new Date().toISOString() };
  pendingOps.push(fresh);
  persistPendingOps();
  return fresh;
}
function removePendingOpById(id){
  var before = pendingOps.length;
  pendingOps = pendingOps.filter(function(o){ return o.id !== id; });
  if(pendingOps.length !== before) persistPendingOps();
}
function removeRejectedById(id){
  var before = rejectedLocal.length;
  rejectedLocal = rejectedLocal.filter(function(r){ return r.id !== id; });
  if(rejectedLocal.length !== before) persistRejectedLocal();
}
// The local recovery copy is written first and only removed once
// wasstraat_rejected actually accepted the payload.
function pushRejectedPayload(op){
  var copy = {
    id: op.id,
    kind: op.kind,
    generation: op.generation,
    originalCreatedAt: op.createdAt || '',
    rejectedAt: new Date().toISOString(),
    rejectedBy: (typeof currentUser !== 'undefined') ? currentUser : 'unknown',
    payload: op.payload
  };
  // Dedup guard (Phase 5A.3 + final audit): retries and restarts must never
  // create a second recovery record for the same operation id, AND a
  // duplicate whose previous storage attempt FAILED is never reported as
  // durably persisted - its durability is re-established first.
  var existing = null;
  for(var di = 0; di < rejectedLocal.length; di++){
    if(rejectedLocal[di] && rejectedLocal[di].id === copy.id){ existing = rejectedLocal[di]; break; }
  }
  if(existing){
    if(existing.durable === false){
      existing.payload = copy.payload;
      existing.rejectedAt = copy.rejectedAt;
      existing.rejectedBy = copy.rejectedBy;
      var repersisted = persistRejectedLocal();
      existing.durable = !!repersisted;
      return Promise.resolve({ persisted: !!repersisted, uploaded: false, duplicate: true });
    }
    return Promise.resolve({ persisted: true, uploaded: false, duplicate: true });
  }
  rejectedLocal.push(copy);
  var persisted = persistRejectedLocal();
  copy.durable = !!persisted;
  if(!persisted) return Promise.resolve({ persisted: false, uploaded: false });
  if(!db) return Promise.resolve({ persisted: true, uploaded: false });
  return db.ref(REJECTED_DB_PATH).push(copy).then(function(){
    removeRejectedById(copy.id);
    return { persisted: true, uploaded: true };
  }).catch(function(err){
    console.warn('Upload to ' + REJECTED_DB_PATH + ' failed - local recovery copy retained:', err);
    try { showToast('⚠️ Upload naar ' + REJECTED_DB_PATH + ' mislukt – lokale herstelkopie bewaard.'); } catch(e){}
    return { persisted: true, uploaded: false };
  });
}
// Recovery copies survive a browser restart; they are retried on (re)connect.
// A failed retry never removes the local copy, so nothing is silently lost.
var rejectedRetryInFlight = {};
function retryRejectedUploads(){
  if(!db || !isOnlineNow()) return;
  rejectedLocal.slice().forEach(function(rec){
    if(!rec || !rec.id || !rec.payload) return;
    if(rejectedRetryInFlight[rec.id]) return;
    rejectedRetryInFlight[rec.id] = true;
    db.ref(REJECTED_DB_PATH).push(rec).then(function(){
      delete rejectedRetryInFlight[rec.id];
      removeRejectedById(rec.id);
    }).catch(function(err){
      delete rejectedRetryInFlight[rec.id];
      console.warn('Rejected recovery retry failed for ' + rec.id + ' (local copy retained):', err);
    });
  });
}
function flushPendingSnapshot(){
  var held = pendingSnapshot;
  pendingSnapshot = null;
  if(!held) return;
  // Re-check at replay time: the day may have advanced while we were queued.
  if(!snapshotGenerationIsUsable(held)){
    console.warn('Held snapshot ignored: its generation is older than the current day.');
    return;
  }
  if(typeof applyRemoteSnapshot === 'function'){
    try { applyRemoteSnapshot(held); } catch(e){ console.error('Held snapshot apply error:', e); }
  }
}
/* --- Atomic generation-checked write of one queued operational change ---
 * Returns a promise resolved with one of:
 *   'applied'    - the server committed this op for its own generation
 *   'conflict'   - remote dayGeneration differs, or the day is already closed
 *   'network'    - temporary transport failure, op stays queued for retry
 *   'permission' - rejected by database rules, op stays queued + surfaced
 * The callback stays pure (no local mutation, no UI) and never returns a
 * string: undefined is the abort signal. Unrelated fields and closure
 * metadata are copied through untouched and dayGeneration is pinned to the
 * op's own generation, so an operational write can never roll it back nor
 * advance it.
 */
// Engine bugs (ReferenceError/TypeError/...) are NOT transient transport
// problems. Reporting them as 'network' hides a defect behind an endless
// silent retry. Both checks are needed: errors raised inside a VM/worker
// realm fail instanceof but keep their name.
function recIsProgrammingError(err){
  if(!err) return false;
  if(err instanceof TypeError || err instanceof ReferenceError || err instanceof SyntaxError) return true;
  // Deterministic Firebase DATA-validation failures (e.g. "Data returned
  // contains an invalid key (3.135) in property 'wasstraat_state.lrRooms'")
  // are engine/data defects, never transient transport problems. Classifying
  // them as 'network' would retry the same rejected commit forever and block
  // every unrelated op behind the queue head. Route them to durable recovery
  // (engine-error path) instead so the queue keeps moving.
  var msg = String((err && err.message) || '');
  if(/invalid key|Keys must be non-empty strings|Data returned contains/i.test(msg)) return true;
  var name = String(err.name || (err.constructor && err.constructor.name) || '');
  return name === 'TypeError' || name === 'ReferenceError' || name === 'SyntaxError' || name === 'RangeError';
}

function classifyTxnError(err){
  var code = (err && (err.code || err.message)) ? String(err.code || err.message) : '';
  if(/permission/i.test(code)) return 'permission';
  if(/network|unavailable|disconnected|offline|timeout|client_offline/i.test(code)) return 'network';
  return 'network'; // unclassified transport problem: retry rather than reject
}
function writePendingOpTxn(op){
  return new Promise(function(resolve){
    var targetGeneration = op.generation;
    var settled = false;
    function done(outcome){ if(!settled){ settled = true; resolve(outcome); } }
    try {
      syncRef.transaction(function(current){
        if(!current){
          // Initially null snapshot: never seed/overwrite a remote day from a
          // partial local cache.
          return undefined; // abort
        }
        if(current.closedForGeneration === targetGeneration){
          return undefined; // day already closed on the server for this day
        }
        if(txnDayGeneration(current) !== targetGeneration){
          return undefined; // generation conflict -> stale pending change
        }
        var next = {};
        Object.keys(current).forEach(function(k){ next[k] = current[k]; });
        var patch = op.payload || {};
        Object.keys(patch).forEach(function(k){ next[k] = patch[k]; });
        next.dayGeneration = targetGeneration; // preserve generation exactly
        return next;
      }, function(err, committed){
        if(!err && committed === true) return done('applied');
        if(err) return done(classifyTxnError(err));
        done('conflict'); // committed !== true without an error = aborted
      }, false); // applyLocally: false -> optimistic events are not success
    } catch(err){
      console.error('Pending op transaction failed to start:', err);
      done('network');
    }
  });
}

// Serial drain: a second drain can never start while one is running; work
// queued during a drain is picked up by a follow-up pass instead of being
// submitted twice.
var pendingDrainRunning = false;
var pendingDrainAgain = false;
function flushPendingOps(){
  if(!db || !syncRef) return;
  if(isRemoteUpdate) return;
  // Integration safety: once the record engine is activated, it is the only
  // protocol allowed to write operational data. The legacy snapshot path must
  // never drain in parallel (its queue is quarantined at cutover anyway).
  if(RECORD_SYNC_ACTIVE) return;
  if(pendingDrainRunning){ pendingDrainAgain = true; return; }
  if(!isOnlineNow()){
    if(pendingOps.length) flushPendingSnapshot();
    return;
  }
  pendingDrainRunning = true;
  pendingDrainAgain = false;
  drainPendingQueue().then(function(){
    pendingDrainRunning = false;
    if(pendingDrainAgain && isOnlineNow() && !isRemoteUpdate){ pendingDrainAgain = false; flushPendingOps(); }
  }, function(err){
    pendingDrainRunning = false;
    console.error('Pending drain error:', err);
    if(pendingDrainAgain){ pendingDrainAgain = false; flushPendingOps(); }
  });
}
function drainPendingQueue(){
  if(!pendingOps.length){ flushPendingSnapshot(); return Promise.resolve(); }
  var op = pendingOps[0]; // oldest first; never reordered by newer ops
  op.inFlight = true;
  return writePendingOpTxn(op).then(function(outcome){
    op.inFlight = false;
    if(outcome === 'applied'){
      // Acknowledge only this op; newer pending changes are untouched.
      removePendingOpById(op.id);
      return drainPendingQueue();
    }
    if(outcome === 'conflict'){
      // Stale-generation data: preserve it locally first, then try recovery.
      console.warn('Pending op ' + op.id + ' rejected: generation conflict.');
      return pushRejectedPayload(op).then(function(res){
        if(!res || !res.persisted){
          // Recovery copy is not durable: keep the op queued, stop this drain.
          persistPendingOps();
          try { showToast('⚠️ Herstelkopie kon niet worden geborgd – wijziging blijft in de wachtrij.'); } catch(e){}
          return null;
        }
        // Only this op is acknowledged; newer pending changes are untouched.
        removePendingOpById(op.id);
        return drainPendingQueue();
      });
    }
    // Temporary network or permission problem: keep the op queued and retry.
    persistPendingOps();
    showToast(outcome === 'permission'
      ? '⚠️ Upload geweigerd – wijzigingen blijven lokaal in de wachtrij.'
      : '⚠️ Netwerkprobleem – wijzigingen blijven lokaal in de wachtrij.');
    return null;
  });
}
// An incoming snapshot may never destroy pending recovery data, and an older
// generation must never resurrect entries, archive or Ronde statuses.
// A retained rejected-recovery copy must NOT block live sync forever: those
// copies live in localStorage and are retried independently.
function snapshotGenerationIsUsable(val){
  if(!val || typeof val !== 'object') return false;
  var incomingGen = (typeof val.dayGeneration === 'number') ? val.dayGeneration : null;
  if(incomingGen === null) return true;                   // legacy payload
  if(incomingGen < currentDayGeneration()) return false;  // previous day: ignore
  return true;
}
function shouldAdoptRemoteSnapshot(val){
  if(hasPendingOps()){
    pendingSnapshot = val;
    return false;
  }
  return snapshotGenerationIsUsable(val);
}

function updateSyncStatus(status){
  var dot = document.getElementById('syncDot');
  var badge = document.getElementById('syncStatusBadge');
  if(dot){
    dot.className = 'sync-dot ' + status;
  }
  if(badge){
    badge.className = 'modal-status-badge ' + status;
    badge.textContent = status === 'online' ? '🟢 Online (Verbonden)' :
                        status === 'connecting' ? '🟡 Verbinden...' :
                        status === 'offline' ? '🔴 Offline' : '⚪ Alleen lokaal';
  }
}

function initCloudSync(){
  try {
    // Phase 5A.1 B3/B4: durable queues and the confirmed-state baseline are
    // loaded BEFORE any early exit, so standalone mode and offline restarts
    // recover exactly like a connected session.
    loadDurableQueues();
    loadRecordQueues();
    if(RECORD_SYNC_ACTIVE) initRecordLocalRecovery();
    var dbUrl = (localStorage.getItem('cgsa_firebase_url') || localStorage.getItem('wasstraat_firebase_url') || '').trim();
    var urlInput = document.getElementById('firebaseDbUrlInput');
    if(urlInput) urlInput.value = dbUrl;
    if(!dbUrl){ updateSyncStatus('local'); return; }
    if(typeof firebase === 'undefined'){ updateSyncStatus('local'); return; }
    if(!firebase.apps.length){ firebase.initializeApp({ databaseURL: dbUrl }); }
    db = firebase.database();
    // B4: standalone ops (created while no database existed) are preserved
    // in a durable quarantine and are NEVER uploaded by a later connection.
    quarantineStandaloneOps();
    syncRef = db.ref('wasstraat_state');
    usersRef = db.ref('users');
    roomsRef = db.ref('rooms_catalog');
    updateSyncStatus('connecting');

    // Live sync rooms catalog from Firebase
    roomsRef.on('value', function(snap){
      var val = snap.val();
      if(val && typeof val === 'object' && Object.keys(val).length > 0){
        applyFirebaseRoomsCatalog(val);
      } else {
        // First run: seed Firebase from local routeData
        var seed = {};
        Object.keys(routeData).forEach(function(rKey){
          routeData[rKey].rooms.forEach(function(room){
            var key = 'code-' + room.code.replace(/\./g, '-');
            seed[key] = { code: room.code, area: room.area, sterile: room.sterile, note: room.note || '', route: rKey };
          });
        });
        roomsRef.set(seed);
      }
    });

    // Live sync users & PINs from Firebase
    usersRef.on('value', function(snap){
      var val = snap.val();
      if(val && typeof val === 'object' && Object.keys(val).length > 0){
        users = val;
      } else {
        // First run or empty: seed with DEFAULT_USERS
        usersRef.set(DEFAULT_USERS);
        users = JSON.parse(JSON.stringify(DEFAULT_USERS));
      }
      saveUsersLocally();
      // Revalidate the current session against the updated catalog:
      // deleted account -> Guest (persists 'wasstraat_user' = 'Guest');
      // role change -> refresh admin UI immediately (future checks read users live).
      if(!users[currentUser]){
        setCurrentUser('Guest');
      } else {
        updateUserRolePermissions();
      }
      renderUserDropdown();
      var adminModal = document.getElementById('userAdminModal');
      if(adminModal && adminModal.classList.contains('open')){
        renderUserAdminList();
      }
    });

    db.ref('.info/connected').on('value', function(snap){
      var online = snap.val() === true;
      isConnectedNow = online;
      updateSyncStatus(online ? 'online' : 'connecting');
      if(online){
        if(RECORD_SYNC_ACTIVE) flushRecordOps();
        else flushPendingOps();
        retryRejectedUploads();
      }
    });

    applyRemoteSnapshot = function(val){
      if(typeof val.dayGeneration === 'number' && val.dayGeneration > currentDayGeneration()){
        advanceDayGeneration(val.dayGeneration);
      }
      isRemoteUpdate = true;
      try {
        // 1. Sync CGSA-Tracker entries (and legacy roomStates)
        if(Array.isArray(val.entries)){
          stationState.entries = val.entries;
          var convertedRooms = {};
          val.entries.forEach(function(b){ convertedRooms[b.code] = b; });
          stationState.roomStates = convertedRooms;
        } else if(val.roomStates && Object.keys(val.roomStates).length > 0){
          var convertedRooms = {};
          var convertedEntries = [];
          Object.keys(val.roomStates).forEach(function(k){
            var originalCode = k.replace(/_/g, '.');
            var item = val.roomStates[k];
            convertedRooms[originalCode] = item;
            if(item && (item.received || item.processed)){
              convertedEntries.push(item);
            }
          });
          stationState.roomStates = convertedRooms;
          stationState.entries = convertedEntries;
        } else {
          // Cleared / closed day remotely
          stationState.entries = [];
          stationState.roomStates = {};
        }

        if(Array.isArray(val.archive)) {
          stationState.archive = val.archive;
        } else {
          stationState.archive = [];
        }

        saveStationState(true);
        updateStationBadge();

        // 2. Sync Lab Ronde room states (or reset if day closed)
        if(val.lrRooms && Object.keys(val.lrRooms).length > 0){
          var convertedLr = {};
          Object.keys(val.lrRooms).forEach(function(k){
            var originalCode = k.replace(/_/g, '.');
            convertedLr[originalCode] = val.lrRooms[k];
          });
          state.roomStates = convertedLr;
          saveState();
        } else {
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
          if(typeof lastTouchedRoom !== 'undefined') lastTouchedRoom = null;
          if(typeof floatRoomIndex !== 'undefined') floatRoomIndex = 0;
        }

        // 3. Live UI re-renders based on active mode (silently without popup)
        // Only re-render if the update came from another user, or if it's a day reset.
        // Don't re-render on our own echo, as it destroys in-place DOM updates and scroll animation!
        var isOwnEcho = (val.lastActionBy && val.lastActionBy === currentUser && !val.lastResetAt);
        if(!isOwnEcho){
          if(appMode === 'station'){
            if(stationState.activeView === 'overzicht') renderStationOverzicht();
            else if(stationState.activeView === 'kamers') renderStationKamers();
            else if(stationState.activeView === 'archief') renderStationArchief();
          } else if(appMode === 'ronde'){
            if(state.activeView === 'home') renderHome();
            else if(state.activeView === 'rooms') renderRooms();
            else if(state.activeView === 'summary') renderSummary();
          }
        }

        // 4. Regular notification only if not a day reset and payload has real data
        var hasRealData = (Array.isArray(val.entries) && val.entries.length > 0)
          || (val.roomStates && Object.keys(val.roomStates).length > 0);
        if(val.lastActionBy && val.lastActionBy !== currentUser && !val.lastResetAt && hasRealData){
          showToast('Live bijgewerkt door ' + val.lastActionBy);
        }
      } catch(e){
        console.error('Remote sync error:', e);
      } finally {
        isRemoteUpdate = false;
      }
    };

    // Incoming snapshots: adopt only if they are not older than our current day
    // and no local recovery data is pending. Held snapshots are replayed by
    // flushPendingSnapshot() once the pending queue is drained.
    syncRef.on('value', function(snapshot){
      var val = snapshot.val();
      if(!val) return;
      if(RECORD_SYNC_ACTIVE){
        // B2: the record engine reconciles incoming snapshots itself - it
        // dedups acknowledged ops, persists the baseline and replays pending
        // optimistic work onto the authoritative state. The legacy pendingOps
        // hold-path is never consulted while the engine is active.
        recordHandleRemoteSnapshot(val);
        return;
      }
      if(!shouldAdoptRemoteSnapshot(val)) return;
      try {
        applyRemoteSnapshot(val);
      } catch(e){
        console.error('Remote sync error:', e);
      }
    });

    // loadDurableQueues()/loadRecordQueues() already ran BEFORE the early
    // exits above (Phase 5A.1 B3/B4), together with the local recovery.
    if(RECORD_SYNC_ACTIVE){
      // Cutover mode: the record engine owns the operational write path.
      // Legacy whole-snapshot ops have been quarantined by loadRecordQueues()
      // and must never drain in parallel with record ops.
      flushRecordOps();
    } else if(pendingOps.length){
      flushPendingOps();
    }
    if(rejectedLocal.length) retryRejectedUploads();
  } catch(err){
    console.error('Firebase sync error:', err);
    updateSyncStatus('local');
  }
}

function buildCloudPayload(){
  var safeRooms = {};
  var hasRooms = false;
  Object.keys(stationState.roomStates || {}).forEach(function(code){
    safeRooms[code.replace(/\./g, '_')] = stationState.roomStates[code];
    hasRooms = true;
  });

  var safeLrRooms = {};
  var hasLrRooms = false;
  Object.keys(state.roomStates || {}).forEach(function(code){
    safeLrRooms[code.replace(/\./g, '_')] = state.roomStates[code];
    hasLrRooms = true;
  });

  return {
    entries: (stationState.entries && stationState.entries.length) ? stationState.entries : null,
    roomStates: hasRooms ? safeRooms : null,
    archive: (stationState.archive && stationState.archive.length) ? stationState.archive : null,
    lrRooms: hasLrRooms ? safeLrRooms : null,
    dayGeneration: currentDayGeneration(),
    lastActionBy: currentUser,
    lastActionAt: new Date().toISOString()
  };
}

var _pushCloudSyncTimer = null;
function pushCloudSync(){
  // Central record-mode guard (requirement 7): while the record engine is
  // active NO caller may enqueue a legacy whole-snapshot operational payload.
  if(typeof RECORD_SYNC_ACTIVE !== 'undefined' && RECORD_SYNC_ACTIVE){
    try { console.warn('pushCloudSync() blocked: record-sync mode is active.'); } catch(e){}
    return;
  }
  if(isRemoteUpdate) return;
  if(!syncRef) return; // standalone local-only mode
  // The payload and its generation are captured BEFORE the debounce, so later
  // local mutations can never relabel data that is already queued.
  var payload = buildCloudPayload();
  // Persist first: the change survives a reload or a dropped connection.
  enqueueStateOp(payload);
  if(!isOnlineNow()) return; // stays queued and is flushed on reconnect
  clearTimeout(_pushCloudSyncTimer);
  _pushCloudSyncTimer = setTimeout(function(){
    if(!syncRef || isRemoteUpdate) return;
    try {
      flushPendingOps();
    } catch(e){
      console.error('pushCloudSync error:', e);
    }
  }, 300);
}

var syncStatusBtn = document.getElementById('syncStatusBtn');
var syncModal = document.getElementById('syncModal');
var closeSyncModal = document.getElementById('closeSyncModal') || document.getElementById('closeSyncModalBtn');
var saveDbUrlBtn = document.getElementById('saveDbUrlBtn') || document.getElementById('saveSyncBtn');
var disconnectSyncBtn = document.getElementById('disconnectSyncBtn');

if(syncStatusBtn && syncModal){
  syncStatusBtn.addEventListener('click', function(){ syncModal.classList.add('open'); });
}
if(closeSyncModal && syncModal){
  closeSyncModal.addEventListener('click', function(){ syncModal.classList.remove('open'); });
}
if(saveDbUrlBtn){
  saveDbUrlBtn.addEventListener('click', function(){
    var val = (document.getElementById('firebaseDbUrlInput').value || '').trim();
    if(val && !val.startsWith('https://')){
      alert('Vul een geldige URL in (begint met https://)');
      return;
    }
    localStorage.setItem('wasstraat_firebase_url', val); localStorage.setItem('cgsa_firebase_url', val);
    if(syncModal) syncModal.classList.remove('open');
    showToast('Verbinden met database...');
    initCloudSync();
  });
}
if(disconnectSyncBtn){
  disconnectSyncBtn.addEventListener('click', function(){
    localStorage.removeItem('wasstraat_firebase_url');
    localStorage.removeItem('cgsa_firebase_url');
    localStorage.removeItem('cgsa_users_cache');
    var urlInput = document.getElementById('firebaseDbUrlInput');
    if(urlInput) urlInput.value = '';
    // Stop ALL Firebase listeners before nulling references
    if(usersRef) { usersRef.off(); usersRef = null; }
    if(roomsRef) { roomsRef.off(); roomsRef = null; }
    if(syncRef) { syncRef.off(); syncRef = null; }
    if(db) { try { db.ref('.info/connected').off(); } catch(e){} db = null; }
    updateSyncStatus('local');
    // Reset to Guest mode on manual disconnect
    users = JSON.parse(JSON.stringify(DEFAULT_USERS));
    localStorage.removeItem('wasstraat_user');
    renderUserDropdown();
    setCurrentUser('Guest');
    updateUserRolePermissions();
    if(syncModal) syncModal.classList.remove('open');
    showToast('Cloud sync uitgeschakeld. Je bent nu Guest.');
  });
}

/* =====================================================================
 * RECORD SYNC ENGINE — PHASE 1 (infrastructure only)
 *
 * Record-level, operation-based synchronization. Whole local snapshots are
 * replaced by explicit, versioned mutation operations that transactions
 * merge into the latest committed server state. Stale clients can therefore
 * never resurrect deleted/archived records, because there is no snapshot to
 * overwrite with.
 *
 * INTEGRATION SAFETY — the engine stays INACTIVE until Phase 2:
 *   - RECORD_SYNC_ACTIVE === false: no record op is ever enqueued or
 *     drained; pushCloudSync()/saveStationState() keep using the legacy
 *     snapshot path; loadRecordQueues() keeps the legacy queue untouched.
 *   - RECORD_SYNC_ACTIVE === true (Phase 2 cutover): legacy whole-snapshot
 *     pending ops are quarantined for manual recovery, flushPendingOps()
 *     refuses to run, and flushRecordOps()/reconcileAfterRecordDrain() take
 *     over. The two protocols can never write simultaneously.
 *
 * Preserved: day-generation protection, closedForGeneration guard, online-
 * only cloud closure, standalone mode, PIN/Guest permissions (ops carry the
 * original actor; no new admin-only restrictions), exports, rejected-work
 * recovery (pushRejectedPayload is reused verbatim).
 * ===================================================================== */

var RECORD_SYNC_ACTIVE = true;      // Phase 2 flips this after ALL handlers migrate
var RECORD_SYNC_VERSION = 2;
var RECORD_OPS_KEY = 'cgsa_record_ops_v2';
// Phase 5A.1: confirmed authoritative-state baseline + standalone quarantine.
var RECORD_BASELINE_KEY = 'cgsa_record_baseline_v1';
var RECORD_STANDALONE_KEY = 'cgsa_record_standalone_v1';
// Durability audit: marker written only after a STANDALONE op has actually
// reached durable local storage. Used at startup to prove that the local state
// is newer than a stored cloud baseline (which must then never overwrite it).
var RECORD_STANDALONE_COMMIT_KEY = 'cgsa_record_standalone_commit_v1';

// Reports a storage failure to the acting user - a silent 'success' would tell
// the operator their work is saved when it is not.
function recReportStorageFailure(kind){
  console.error('Record commit FAILED to persist (' + kind + '): change is NOT durable.');
  if(typeof showToast === 'function'){
    showToast('Opslag niet beschikbaar - wijziging niet bewaard. Probeer opnieuw.');
  }
}

function recMarkStandaloneDurableCommit(){
  try {
    var ids = (Array.isArray(stationState.entries) ? stationState.entries : [])
      .map(function(b){ return b && b.id; })
      .filter(function(x){ return !!x; })
      .slice(-64);
    localStorage.setItem(RECORD_STANDALONE_COMMIT_KEY, JSON.stringify({
      ts: Date.now(),
      savedAt: new Date().toISOString(),
      entryCount: ids.length,
      entryIds: ids
    }));
    return true;
  } catch(e){ console.error('Standalone commit marker failed:', e); return false; }
}

function recLoadStandaloneCommitMarker(){
  try {
    var m = JSON.parse(localStorage.getItem(RECORD_STANDALONE_COMMIT_KEY) || 'null');
    return (m && typeof m === 'object') ? m : null;
  } catch(e){ return null; }
}

// Baseline + its persistence timestamp (loadRecordBaseline() drops savedAt).
function loadRecordBaselineEnvelope(){
  try {
    var b = JSON.parse(localStorage.getItem(RECORD_BASELINE_KEY) || 'null');
    if(!b || typeof b !== 'object') return null;
    var snap = (b.snapshot && typeof b.snapshot === 'object') ? b.snapshot : null;
    var t = Date.parse(b.savedAt || '');
    if(isNaN(t)) t = 0;
    return { snapshot: snap, savedAt: t };
  } catch(e){ return null; }
}
var recordFlushAfterRemote = false;
var RECORD_QUARANTINE_KEY = 'cgsa_legacy_snapshot_quarantine';

var recordPendingOps = [];           // immutable-in-flight FIFO; never coalesced
var recordDrainRunning = false;
var recordDrainAgain = false;

function persistRecordOps(){
  try { localStorage.setItem(RECORD_OPS_KEY, JSON.stringify(recordPendingOps)); return true; }
  catch(err){ console.error('Record ops NOT persisted:', err); return false; }
}

function loadRecordQueues(){
  try {
    var q = JSON.parse(localStorage.getItem(RECORD_OPS_KEY) || '[]');
    if(Array.isArray(q)){
      recordPendingOps = q
        .filter(function(o){ return o && o.id && o.type && o.payload; })
        .map(function(o){ o.inFlight = false; return o; }); // restart safety
    }
  } catch(e){ recordPendingOps = []; }
  // Legacy whole-snapshot ops are quarantined ONLY as part of the cutover.
  // While the engine is inactive the legacy path is still the live protocol
  // and its queue must stay intact (quarantining now would drop real work).
  if(RECORD_SYNC_ACTIVE) quarantineLegacyStateOps();
}

function quarantineLegacyStateOps(){
  var legacy = pendingOps.filter(function(o){ return o && o.kind === 'state'; });
  if(!legacy.length) return;
  var box = [];
  try { box = JSON.parse(localStorage.getItem(RECORD_QUARANTINE_KEY) || '[]'); } catch(e){ box = []; }
  legacy.forEach(function(o){
    o.quarantinedAt = new Date().toISOString();
    box.push(o);
  });
  try {
    localStorage.setItem(RECORD_QUARANTINE_KEY, JSON.stringify(box));
    pendingOps = pendingOps.filter(function(o){ return !(o && o.kind === 'state'); });
    persistPendingOps();
    console.warn('Quarantined ' + legacy.length + ' legacy snapshot op(s); manual review required.');
  } catch(e){ console.error('Legacy quarantine failed:', e); }
}

/* ---------- Operation construction ---------- */

// Builds a versioned record op. The op ID is generated once at creation and
// never changes; the actor and day-generation are captured at mutation time,
// not at drain time, so a queued offline edit keeps its original provenance
// even after a browser restart or a day boundary.
function buildRecordOp(type, payload, opts){
  opts = opts || {};
  return {
    v: RECORD_SYNC_VERSION,
    kind: 'record',
    id: opts.opId || newOpId('rec'),
    type: type,
    generation: (typeof opts.generation === 'number') ? opts.generation : currentDayGeneration(),
    actor: opts.actor || (typeof currentUser !== 'undefined' ? currentUser : 'unknown'),
    createdAt: new Date().toISOString(),
    payload: payload || {}
  };
}

// Single mirror contract: a handler applies its optimistic UI mirror ONLY
// when the op was NOT already committed to the durable local state. A
// standalone commit (recCommitStandaloneLocally, invoked synchronously from
// enqueueRecordOp) applies the operation with the SAME pure engine as the
// server drain and persists it, so a second optimistic mutation would apply
// the change twice. Cloud-connected ops never self-commit locally and
// therefore always need the handler mirror (unchanged behaviour).
function recordOpNeedsMirror(op){
  return !!(op && !op.localCommitted);
}

// Requirement 6: applies one standalone op to the durable local state and
// persists it. Returns true only when the local state was written
// successfully; the op then leaves the pending queue.
function recSweepLocalCommitted(){
  // Standalone ops whose durable local commit is confirmed leave the pending
  // queue - across ticks AND across restarts (initRecordLocalRecovery sweeps
  // too). The queue therefore never accumulates committed work.
  try {
    var kept = recordPendingOps.filter(function(o){
      if(o && o.standalone && o.localCommitted && !o.inFlight) return false;
      return true;
    });
    if(kept.length !== recordPendingOps.length){
      recordPendingOps = kept;
      persistRecordOps();
    }
  } catch(e){ console.error('Local-committed sweep error:', e); }
}

function recCommitStandaloneLocally(op){
  try {
    if(typeof op.generation === 'number' && op.generation < currentDayGeneration()) return false;
    // DURABILITY ORDERING: the pre-commit state is captured BEFORE the engine
    // mutates anything, so a persistence failure can be rolled back exactly.
    // Without this the optimistic in-memory mutation would survive while the
    // durable copy did not - the operator would see (and act on) work that is
    // lost on the next reload.
    var prevStation = {
      entries: recDeepClone(Array.isArray(stationState.entries) ? stationState.entries : []),
      archive: recDeepClone(Array.isArray(stationState.archive) ? stationState.archive : []),
      roomStates: recDeepClone(stationState.roomStates || {})
    };
    var hasStateMirror = (typeof state !== 'undefined' && state && state.roomStates !== undefined);
    var prevRonde = hasStateMirror ? recDeepClone(state.roomStates) : null;
    var lr = {};
    if(hasStateMirror){
      Object.keys(state.roomStates).forEach(function(k){ lr[k.replace(/_/g, '.')] = recDeepClone(state.roomStates[k]); });
    }
    var cur = {
      entries: recDeepClone(Array.isArray(stationState.entries) ? stationState.entries : []),
      archive: recDeepClone(Array.isArray(stationState.archive) ? stationState.archive : []),
      tombstones: {},
      lrRooms: lr,
      appliedOps: {}
    };
    var res = applyRecordOpToState(cur, op);
    if(!res || (res.outcome !== 'applied' && res.outcome !== 'applied-partial')) return false;
    stationState.entries = cur.entries;
    stationState.archive = cur.archive;
    var rsMap = {};
    cur.entries.forEach(function(b){ if(b && b.code) rsMap[b.code] = b; });
    stationState.roomStates = rsMap;
    if(hasStateMirror){
      state.roomStates = cur.lrRooms;
    }
    // `saveStationState`/`saveState` (station.js / core.js) now return an
    // explicit boolean. Only an explicit `true` proves the bytes reached
    // storage; `undefined` (legacy swallow-and-ignore) counts as failure.
    var okStation = (typeof saveStationState === 'function') ? (saveStationState(true) === true) : true;
    var okRonde = (typeof saveState === 'function') ? (saveState() === true) : true;
    if(okStation !== true || okRonde !== true){
      // PARTIAL PERSISTENCE is handled here: roll both mirrors back to the
      // exact pre-commit state so neither one claims to hold committed work,
      // keep the operation queued and durable for recovery, and refuse the
      // commit marker.
      recRollbackStandaloneCommit(prevStation, hasStateMirror, prevRonde, okStation === true);
      op.localCommitted = false;
      op.localCommitFailed = true;
      op.commitFailure = {
        at: new Date().toISOString(),
        station: okStation === true,
        ronde: okRonde === true
      };
      recReportStorageFailure(okStation === true ? 'ronde(labRondes2)' : (okRonde === true ? 'station(wasstraat1)' : 'station+ronde'));
      try { persistRecordOps(); } catch(ePersist){} // keep the op recoverable
      return false;
    }
    op.localCommitted = true; // durable marker: survives queue persistence
    op.localCommitFailed = false;
    recMarkStandaloneDurableCommit(); // NEWER-THAN-BASELINE proof for startup recovery
    try {
      if(persistRecordOps() !== true) recReportStorageFailure('ops-queue');
    } catch(ePersist){ recReportStorageFailure('ops-queue'); }
    try { updateStationBadge(); } catch(e){}
    if(typeof setTimeout === 'function') setTimeout(recSweepLocalCommitted, 0);
    else recSweepLocalCommitted();
    return true;
  } catch(e){ console.error('Standalone local commit error:', e); return false; }
}

// Restores both local mirrors after a failed durable commit (no half-applied
// optimistic mutation may remain in memory).
function recRollbackStandaloneCommit(prevStation, hasStateMirror, prevRonde, restorePersisted){
  try {
    // PARTIAL PERSISTENCE: the Station half may already have reached storage
    // while the Ronde half failed. Rewrite the pre-commit snapshot so no
    // durable copy claims committed work that was rolled back.
    if(restorePersisted){
      try {
        localStorage.setItem('wasstraat1', JSON.stringify({
          entries: recDeepClone(prevStation.entries || []),
          roomStates: recDeepClone(prevStation.roomStates || {}),
          activeView: (typeof stationState !== 'undefined' ? stationState.activeView : null),
          archive: recDeepClone(prevStation.archive || [])
        }));
      } catch(eRestore){ console.error('Partial-commit restore failed:', eRestore); }
    }
    stationState.entries = recDeepClone(prevStation.entries || []);
    stationState.archive = recDeepClone(prevStation.archive || []);
    stationState.roomStates = recDeepClone(prevStation.roomStates || {});
    if(hasStateMirror) state.roomStates = recDeepClone(prevRonde || {});
    try { updateStationBadge(); } catch(e){}
  } catch(e){ console.error('Standalone commit rollback error:', e); }
}

function enqueueRecordOp(op){
  // Engine inactive: refuse silently rather than half-activate the protocol.
  if(!RECORD_SYNC_ACTIVE) return null;
  if(!op || !op.id || op.inFlight) return null; // in-flight ops are immutable
  // Retry after a failed durable commit: the previous attempt is still queued
  // (and recoverable). Hand back that SAME operation so a retry can never
  // produce a second optimistic mutation / duplicate record or history entry.
  for(var dupIdx = 0; dupIdx < recordPendingOps.length; dupIdx++){
    var dupOp = recordPendingOps[dupIdx];
    if(dupOp && dupOp.id === op.id && dupOp.localCommitFailed && !dupOp.localCommitted){
      if(op.standalone) dupOp.standalone = true; // never drop the standalone tag
      return dupOp;
    }
  }
  // Phase 5A.3: an operational mutation must never race an in-flight day
  // closure. Refuse loudly instead of queueing work the closure is about to
  // supersede; ops already queued keep their durable recovery path.
  if(typeof closingDayInFlight !== 'undefined' && closingDayInFlight){
    try { showToast('Dag wordt afgesloten – wijziging nu niet mogelijk. Probeer opnieuw na de afsluiting.'); } catch(e){}
    return null;
  }
  // B4 (standalone): an op created while no Firebase is configured is tagged
  // so a later-configured database never uploads it silently.
  if(!db || !syncRef) op.standalone = true;
  recordPendingOps.push(op);                    // FIFO, never coalesced
  // A persistence failure must never be silent: the op lives only in memory,
  // so the acting user is told the change is not yet durable and must retry.
  var queuedDurable = persistRecordOps();
  if(!queuedDurable && typeof showToast === 'function'){
    try { showToast('Opslaan in de wachtrij mislukt – wijziging nog niet definitief opgeslagen.'); } catch(e){}
  }
  // Requirement 6 (final audit): standalone ops COMMIT to the durable local
  // state (same pure engine as the server drain) and leave the pending queue
  // only after that commit is persisted - offline queue growth stays bounded.
  // NO coalescing: every operation is applied exactly, duplicates included.
  if(op.standalone){
    // Durable local commit first; queue departure is handled by the
    // localCommitted sweep (recSweepLocalCommitted) so the queue never
    // accumulates committed work while the synchronous caller stays consistent.
    recCommitStandaloneLocally(op);
    if(!op.localCommitted && typeof showToast === 'function'){
      try { showToast('Standalone-wijziging kon niet lokaal worden vastgelegd - blijft in de wachtrij.'); } catch(e){}
    }
  }
  // B1: a durable enqueue while online drains immediately - no reconnect or
  // reload required. Single-drain protection and the again-flag inside
  // flushRecordOps() keep ordering FIFO and never start a parallel drain.
  if(RECORD_SYNC_ACTIVE && db && syncRef){
    if(isRemoteUpdate) recordFlushAfterRemote = true;
    else flushRecordOps();
  }
  return op;
}

/* ---------- Pure helpers (no Firebase, no DOM) ---------- */

function recFindById(list, id){
  if(!Array.isArray(list)) return null;
  for(var i=0;i<list.length;i++){ if(list[i] && list[i].id === id) return list[i]; }
  return null;
}

// 'expect' preconditions: field -> required current value. null/'' both mean
// "currently empty". Mismatch => conflict, the op is preserved for review.
function recMatchesExpect(record, expect){
  if(!expect) return true;
  return Object.keys(expect).every(function(k){
    var want = expect[k];
    var have = record ? record[k] : undefined;
    if(want === null || want === undefined) return (have === null || have === undefined || have === '');
    return have === want;
  });
}

// Idempotent history append: an event carrying an eventId is appended at most
// once, so transaction retries/replays never duplicate workflow history.
// History stays append-only (matches current undo semantics — every undo is a
// compensating event, nothing is ever popped).
function recAppendHistory(record, event){
  if(!event || !event.eventId) return;
  if(!Array.isArray(record.history)) record.history = [];
  var exists = record.history.some(function(h){ return h && h.eventId === event.eventId; });
  if(!exists){
    record.history.push({
      action: event.action || '',
      time: event.time || new Date().toISOString(),
      user: event.user || '',
      eventId: event.eventId
    });
  }
}

var REC_PROTECTED_KEYS = { id: 1, code: 1, rev: 1, history: 1 }; // engine-managed
function recApplyFields(record, fields){
  if(!fields) return;
  Object.keys(fields).forEach(function(k){
    if(REC_PROTECTED_KEYS[k]) return;
    record[k] = fields[k];
  });
}
function recBumpRev(record){ record.rev = (typeof record.rev === 'number' ? record.rev : 1) + 1; }
// Deep structural clone. A shallow copy is NOT sufficient: entries/archive hold
// record objects whose history arrays, and lrRooms hold checks arrays, must not
// stay shared with the object a transaction handed us.
function recDeepClone(value){
  if(value === null || typeof value !== 'object') return value;
  if(Array.isArray(value)){
    var arr = new Array(value.length);
    for(var i=0;i<value.length;i++) arr[i] = recDeepClone(value[i]);
    return arr;
  }
  var out = {};
  Object.keys(value).forEach(function(k){ out[k] = recDeepClone(value[k]); });
  return out;
}

// Shared command/workflow precondition check. Declared at MODULE scope on
// purpose: it is used both from inside applyRecordOpToState() and from the
// sibling helper recCommandOne(), which could not see a local closure. All
// context is passed in explicitly; no revision check and no workflow
// precondition is relaxed here.
function recCommandGuard(rec, p){
  var per = (p && typeof p === 'object') ? p : {};
  if(!rec) return 'target record missing';
  if(typeof per.baseRev === 'number' && (rec.rev || 1) !== per.baseRev)
    return 'rev mismatch (conflicting concurrent edit)';
  if(!recMatchesExpect(rec, per.preconditions || per.expect)) return 'precondition mismatch';
  return null;
}

// Records what an op did so a retry can replay the ORIGINAL outcome -
// including a partial bulk commit's rejected ids - instead of an empty result.
function recStampApplied(applied, op, meta){
  meta = meta || {};
  var rejected = Array.isArray(meta.rejectedIds) ? recDeepClone(meta.rejectedIds) : [];
  applied[op.id] = {
    at: new Date().toISOString(),
    generation: op.generation,
    type: op.type,
    outcome: meta.outcome || (rejected.length ? 'applied-partial' : 'applied'),
    rejectedIds: rejected
  };
}

/* ---------- Operation application (pure decision function) ----------
 * Mutates a shallow copy of the server value in place. Returns:
 *   { outcome: 'applied', reason: '', rejectedIds: [] }
 *   { outcome: 'conflict', reason: '...', rejectedIds: [] }
 * Rules enforced here:
 *   - batch.create is idempotent by id and rejects resurrection of archived
 *     or tombstoned ids (tombstones are generation-scoped, wiped at closure).
 *   - batch.setField / archive.setField patch ONLY the named fields; a target
 *     that is deleted or archived is never recreated.
 *   - batch.command validates optional baseRev + field preconditions against
 *     the current authoritative record; incompatible transitions conflict.
 *   - batch.archive / unarchive are atomic compound moves (entry <-> archive)
 *     with per-id idempotence.
 *   - bulk ops partition per id: applicable ids apply, rejected ids are
 *     reported for the review queue (partial commit is recorded via appliedOps
 *     so a retry never re-applies the committed part).
 *   - Ronde changes are field-level; checklist edits use checksIndex +
 *     checksValue (absolute value, never a toggle) so one item never replaces
 *     the whole checklist array.
 * ------------------------------------------------------------------------ */
function applyRecordOpToState(current, op){
  // The queued operation is cloned before use: nested arguments (fields,
  // records, historyEvent, checks) must never be aliased into the committed
  // state, and the op object itself is only ever read.
  var opSafe = recDeepClone(op || {});
  var payload = opSafe.payload || {};
  // Everything this function touches is rebuilt from deep copies, so records,
  // history arrays, tombstones, appliedOps and lrRooms/checks are never shared
  // with the value handed to us.
  var entries = recDeepClone(Array.isArray(current.entries) ? current.entries : []);
  var archive = recDeepClone(Array.isArray(current.archive) ? current.archive : []);
  var tombstones = (current.tombstones && typeof current.tombstones === 'object') ? recDeepClone(current.tombstones) : {};
  var applied = (current.appliedOps && typeof current.appliedOps === 'object') ? recDeepClone(current.appliedOps) : {};
  var lrRooms = (current.lrRooms && typeof current.lrRooms === 'object') ? recDeepClone(current.lrRooms) : null;

  function fail(reason){ return { outcome: 'conflict', reason: reason, rejectedIds: [] }; }
  function ok(rejectedIds){ return { outcome: 'applied', reason: '', rejectedIds: rejectedIds || [] }; }
  function commit(){
    current.entries = entries;
    current.archive = archive;
    current.tombstones = tombstones;
    current.appliedOps = applied;
    if(lrRooms !== null) current.lrRooms = lrRooms;
  }


  switch(op.type){

    case 'batch.create': {
      var id = payload.id;
      if(!id) return fail('missing id');
      if(recFindById(entries, id)) { recStampApplied(applied, op); commit(); return ok([]); } // idempotent retry
      if(recFindById(archive, id)) return fail('resurrection attempt: id already archived');
      if(tombstones[id]) return fail('resurrection attempt: id tombstoned (deleted)');
      var rec = recDeepClone(payload.record || {});
      rec.id = id;
      rec.rev = 1;
      if(!Array.isArray(rec.history)) rec.history = [];
      recAppendHistory(rec, payload.historyEvent);
      entries.push(rec);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'batch.setField': {
      var rec2 = recFindById(entries, payload.id);
      if(!rec2){
        if(payload.id && (tombstones[payload.id] || recFindById(archive, payload.id)))
          return fail('setField on deleted/archived id — never recreates');
        return fail('setField on unknown id');
      }
      var g2 = recCommandGuard(rec2, payload);
      if(g2) return fail(g2);
      recApplyFields(rec2, payload.fields);      // field-level patch only
      recAppendHistory(rec2, payload.historyEvent);
      recBumpRev(rec2);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'batch.command': {
      if(!payload.command) return fail('missing command name');
      // Single commands and bulk commands share ONE validation path
      // (recCommandOne -> recCommandGuard): same baseRev rule, same
      // expect/preconditions, same archived/tombstoned id protection.
      var single = recCommandOne(entries, archive, tombstones, payload, payload.id);
      if(!single.ok) return fail(single.reason);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'batch.delete': {
      var didx = -1;
      for(var i=0;i<entries.length;i++){ if(entries[i] && entries[i].id === payload.id){ didx = i; break; } }
      if(didx === -1){
        if(tombstones[payload.id]) { recStampApplied(applied, op); commit(); return ok([]); } // idempotent retry
        return fail('delete: id not in active entries (stale op)');
      }
      var victim = entries[didx];
      entries.splice(didx, 1);
      tombstones[payload.id] = {
        by: op.actor, at: new Date().toISOString(), generation: op.generation,
        code: victim.code || '', fromRev: victim.rev || 1
      };
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'batch.note': {
      // Explicit note semantics (Phase 2): set/replace or remove the note of
      // ONE batch. Never a generic upsert: unknown or deleted/archived ids
      // are refused, and history is only ever appended via a deduplicated
      // historyEvent - existing history events are preserved.
      var recN = recFindById(entries, payload.id);
      if(!recN){
        if(payload.id && (tombstones[payload.id] || recFindById(archive, payload.id)))
          return fail('note on deleted/archived id — never recreates');
        return fail('note: unknown id');
      }
      var gN = recCommandGuard(recN, payload);
      if(gN) return fail(gN);
      // Note-specific precondition (Phase 5A.2): when the client captured the
      // current note text before mutating, a concurrent edit must reject this
      // op instead of silently overwriting the other note. Optional so older
      // payloads (and retries of them) keep working; independent machine /
      // workflow changes never touch the note and cannot trip it.
      if(payload.noteExpect && typeof payload.noteExpect === 'object'){
        var curNoteText = recN.note || '';
        if(curNoteText !== (payload.noteExpect.text || ''))
          return fail('note: concurrent edit rejected (note text changed since capture)');
      }
      if(payload.clear){
        delete recN.note;
        delete recN.noteBy;
        delete recN.noteAt;
      } else {
        recN.note = (typeof payload.text === 'string') ? payload.text : '';
        recN.noteBy = payload.by || op.actor;
        recN.noteAt = payload.at || new Date().toISOString();
      }
      recAppendHistory(recN, payload.historyEvent);
      recBumpRev(recN);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'batch.archive': {
      var single = recArchiveOne(entries, archive, tombstones, payload.id, op, payload.fields, payload.historyEvent);
      if(!single.ok) return fail(single.reason);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'batch.archiveBulk':
    case 'batch.commandBulk': {
      var ids = Array.isArray(payload.ids) ? payload.ids : [];
      if(!ids.length) return fail('bulk op without ids');
      var rejected = [], anyApplied = false;
      ids.forEach(function(bid){
        var res;
        if(op.type === 'batch.archiveBulk'){
          // Phase 3B: per-id field patches (area/sterile/archivedAt differ per
          // batch); falls back to the shared payload fields/historyEvent.
          var perB = (payload.perId && payload.perId[bid]) ? payload.perId[bid] : null;
          res = recArchiveOne(entries, archive, tombstones, bid, op,
            (perB && perB.fields) ? perB.fields : payload.fields,
            (perB && perB.historyEvent) ? perB.historyEvent : payload.historyEvent);
        } else {
          res = recCommandOne(entries, archive, tombstones, payload, bid);
        }
        if(res.ok) anyApplied = true;
        else rejected.push({ id: bid, reason: res.reason });
      });
      if(!anyApplied) return fail('bulk op: nothing applicable - ' + (rejected[0] ? rejected[0].reason : 'no ids'));
      // The partial outcome (applied part + rejected ids and reasons) is
      // persisted in the transactional dedup stamp, so a retry after a crash
      // re-reports the rejected ids instead of returning an empty list.
      var bulkOutcome = rejected.length ? 'applied-partial' : 'applied';
      recStampApplied(applied, op, { outcome: bulkOutcome, rejectedIds: rejected });
      var bulkRes = ok(rejected);
      bulkRes.outcome = bulkOutcome;      // txResult.outcome feeds the dedup stamp
      commit();
      return bulkRes; // partial commit; rejected ids go to the review queue
    }

    case 'batch.unarchive': {
      if(recFindById(entries, payload.id)) { recStampApplied(applied, op); commit(); return ok([]); } // idempotent retry
      var uidx = -1;
      for(var j=0;j<archive.length;j++){ if(archive[j] && archive[j].id === payload.id){ uidx = j; break; } }
      if(uidx === -1){
        if(tombstones[payload.id]) return fail('unarchive blocked: id was deleted (tombstone)');
        return fail('unarchive: id not in archive');
      }
      var item = archive[uidx];
      if(typeof payload.baseRev === 'number' && (item.rev || 1) !== payload.baseRev)
        return fail('unarchive: archive item changed since snapshot (rev mismatch)');
      archive.splice(uidx, 1);
      recApplyFields(item, payload.fields);   // e.g. { returned: false }
      recAppendHistory(item, payload.historyEvent);
      recBumpRev(item);
      entries.push(item);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'archive.setField': { // e.g. markReturned on an archive item
      var aitem = recFindById(archive, payload.id);
      if(!aitem) return fail('archive item missing');
      var g4 = recCommandGuard(aitem, payload);
      if(g4) return fail(g4);
      recApplyFields(aitem, payload.fields);
      recAppendHistory(aitem, payload.historyEvent);
      recBumpRev(aitem);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'ronde.setField': {
      if(!payload.code) return fail('ronde op without code');
      if(!lrRooms) lrRooms = {};
      var rrec = lrRooms[payload.code];
      if(!rrec){ rrec = { checks: [false, false, false, false], rev: 0 }; lrRooms[payload.code] = rrec; }
      if(!recMatchesExpect(rrec, payload.expect)) return fail('ronde precondition mismatch');
      recApplyFields(rrec, payload.fields);   // individual fields; 'checks' only via checksIndex
      if(typeof payload.checksIndex === 'number'){
        if(!Array.isArray(rrec.checks)) rrec.checks = [];
        while(rrec.checks.length <= payload.checksIndex) rrec.checks.push(false);
        rrec.checks[payload.checksIndex] = !!payload.checksValue; // absolute value, not toggle
      }
      recBumpRev(rrec);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'ronde.clearRoom': { // Phase 5A.2: ATOMIC per-room clear-route.
      // The room header fields (visited/picked) AND the full checklist reset
      // commit as ONE operation with the click-time precondition, so a failed
      // header precondition never leaves a partially cleared checklist, and
      // other rooms' independent changes are untouched.
      if(!payload.code) return fail('ronde.clearRoom without code');
      if(!lrRooms) lrRooms = {};
      var crrec = lrRooms[payload.code];
      if(!crrec){ crrec = { checks: [false, false, false, false], rev: 0 }; lrRooms[payload.code] = crrec; }
      if(!recMatchesExpect(crrec, payload.expect)) return fail('ronde.clearRoom precondition mismatch');
      recApplyFields(crrec, payload.lrFields || {});
      crrec.checks = [false, false, false, false];
      recBumpRev(crrec);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'ronde.bulkSet': {
      var codes = Array.isArray(payload.codes) ? payload.codes : [];
      if(!codes.length) return fail('ronde bulk op without codes');
      if(!lrRooms) lrRooms = {};
      codes.forEach(function(code){
        var rrec = lrRooms[code];
        if(!rrec){ rrec = { checks: [false, false, false, false], rev: 0 }; lrRooms[code] = rrec; }
        recApplyFields(rrec, payload.fields);
        recBumpRev(rrec);
      });
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'ronde.pickup': { // compound: ronde picked-field + batch create, atomic
      if(!payload.code || !payload.batchId) return fail('ronde.pickup without code/batchId');
      // Validate the batch half FIRST so a blocked create aborts the whole op
      // (atomicity: neither the Ronde pickup nor the batch is applied).
      if(recFindById(entries, payload.batchId)){ /* idempotent batch half */ }
      else if(recFindById(archive, payload.batchId) || tombstones[payload.batchId])
        return fail('ronde.pickup blocked: batch id archived/tombstoned');
      if(!lrRooms) lrRooms = {};
      var pre = lrRooms[payload.code];
      if(!pre){ pre = { checks: [false, false, false, false], rev: 0 }; lrRooms[payload.code] = pre; }
      recApplyFields(pre, payload.lrFields);
      if(typeof payload.checksIndex === 'number'){
        if(!Array.isArray(pre.checks)) pre.checks = [];
        while(pre.checks.length <= payload.checksIndex) pre.checks.push(false);
        pre.checks[payload.checksIndex] = !!payload.checksValue;
      }
      recBumpRev(pre);
      if(!recFindById(entries, payload.batchId)){
        var nrec = recDeepClone(payload.record || {});
        nrec.id = payload.batchId;
        nrec.rev = 1;
        if(!Array.isArray(nrec.history)) nrec.history = [];
        recAppendHistory(nrec, payload.batchHistoryEvent);
        entries.push(nrec);
      }
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    case 'ronde.cancelPickup': { // compound: clear ronde picked-fields + delete EXACTLY the intended batches, atomically
      if(!payload.code) return fail('ronde.cancelPickup without code');
      var cancelIds = Array.isArray(payload.batchIds) ? payload.batchIds : [];
      if(!lrRooms) lrRooms = {};
      var cpre = lrRooms[payload.code];
      if(!cpre){ cpre = { checks: [false, false, false, false], rev: 0 }; lrRooms[payload.code] = cpre; }
      if(!recMatchesExpect(cpre, payload.expect)) return fail('ronde.cancelPickup precondition mismatch');
      // Validate the batch half FIRST so a blocked delete aborts the whole op
      // (atomicity: neither the room reset nor any deletion is applied).
      // Only ids captured at click time are ever touched: batches created
      // concurrently by another employee carry DIFFERENT ids and survive.
      var cancelMissing = [];
      var cancelIncompatible = [];
      cancelIds.forEach(function(bid){
        var liveB = recFindById(entries, bid);
        if(liveB){
          // Identity check (Phase 5A.2): a batch that does not belong to this
          // room code is never deleted by this cancellation.
          if(payload.code && liveB.code && liveB.code !== payload.code)
            cancelIncompatible.push(bid);
        } else if(!tombstones[bid]) cancelMissing.push(bid);
      });
      if(cancelIncompatible.length) return fail('ronde.cancelPickup: batches not in this room (incompatible op): ' + cancelIncompatible.join(','));
      if(cancelMissing.length) return fail('ronde.cancelPickup: batch ids not in active entries (stale op): ' + cancelMissing.join(','));
      cancelIds.forEach(function(bid){
        var cidx = -1;
        for(var ci2=0;ci2<entries.length;ci2++){ if(entries[ci2] && entries[ci2].id === bid){ cidx = ci2; break; } }
        if(cidx === -1) return; // tombstoned already: idempotent retry, never a fresh delete
        var cVictim = entries[cidx];
        entries.splice(cidx, 1);
        tombstones[bid] = {
          by: op.actor, at: new Date().toISOString(), generation: op.generation,
          code: cVictim.code || '', fromRev: cVictim.rev || 1
        };
      });
      // Phase 5A.3: the picked status is decided from the AUTHORITATIVE
      // post-deletion state, not from the client's click-time survivor guess:
      // a ronde batch created AFTER the cancellation capture (e.g. by another
      // employee) keeps the room tracked, so clear-fields are suppressed.
      var authSurvivors = entries.filter(function(b){ return b && b.code === payload.code && b.source === 'ronde'; });
      var effFields = (authSurvivors.length > 0) ? {} : (payload.lrFields || {});
      recApplyFields(cpre, effFields);
      recBumpRev(cpre);
      recStampApplied(applied, op); commit();
      return ok([]);
    }

    default:
      return fail('unknown op type: ' + op.type);
  }
}

// Shared single-id helpers for archive / command bulk partitioning.
function recArchiveOne(entries, archive, tombstones, id, op, fields, historyEvent){
  if(!id) return { ok: false, reason: 'missing id' };
  if(recFindById(archive, id)) return { ok: true };            // idempotent: already archived
  var idx = -1;
  for(var i=0;i<entries.length;i++){ if(entries[i] && entries[i].id === id){ idx = i; break; } }
  if(idx === -1){
    if(tombstones[id]) return { ok: false, reason: 'id tombstoned (deleted)' };
    return { ok: false, reason: 'id not in active entries (stale)' };
  }
  var rec = entries[idx];
  entries.splice(idx, 1);
  var archived = JSON.parse(JSON.stringify(rec));
  recApplyFields(archived, fields);   // e.g. { returned: true, archivedAt, archivedBy }
  recAppendHistory(archived, historyEvent);
  recBumpRev(archived);
  archive.push(archived);
  return { ok: true };
}

function recCommandOne(entries, archive, tombstones, payload, id){
  if(!id) return { ok: false, reason: 'missing id' };
  var rec = recFindById(entries, id);
  if(!rec){
    if((archive && recFindById(archive, id)) || (tombstones && tombstones[id]))
      return { ok: false, reason: 'command on deleted/archived id - never recreates' };
    return { ok: false, reason: 'id not in active entries' };
  }
  var per = payload.perId && payload.perId[id] ? payload.perId[id] : payload;
  var g = recCommandGuard(rec, per);
  if(g) return { ok: false, reason: g };
  recApplyFields(rec, per.fields);
  // Phase 3A: a command may carry SEVERAL deduplicated history events
  // (historyEvents array, e.g. placement + implicit intake). recAppendHistory
  // is idempotent per eventId, so retries/replays never duplicate them.
  var hisEvents = Array.isArray(per.historyEvents)
    ? per.historyEvents
    : (per.historyEvent ? [per.historyEvent] : []);
  hisEvents.forEach(function(ev){ recAppendHistory(rec, ev); });
  recBumpRev(rec);
  return { ok: true };
}

/* ---------- Firebase room-key encoding boundary (legacy-compatible) ----------
 * Firebase object keys must be non-empty strings that do not contain ".", "#",
 * "$", "/", "[" or "]". Room codes are dotted internally (e.g. "3.135"), so
 * the legacy engine stores them with dots replaced by underscores (see
 * buildCloudPayload() on write and applyRemoteSnapshot() on read). The record
 * engine MUST apply the SAME mapping at its Firebase serialization boundary:
 * encode dots->underscores when handing a transaction result to Firebase, and
 * decode underscores->dots when reading a server value. Internally - and in
 * the UI - room codes always stay dotted, and existing underscore-encoded
 * Firebase keys are read correctly. The mappings match the legacy engine
 * exactly, so both engines read/write the same Firebase layout. */
function recEncodeRoomKeys(map){
  if(!map || typeof map !== 'object') return map;
  var out = {};
  Object.keys(map).forEach(function(k){ out[k.replace(/\./g, '_')] = map[k]; });
  return out;
}
function recDecodeRoomKeys(map){
  if(!map || typeof map !== 'object') return map;
  var out = {};
  Object.keys(map).forEach(function(k){ out[k.replace(/_/g, '.')] = map[k]; });
  return out;
}

/* ---------- Atomic generation-checked transaction ---------- */

function writeRecordOpTxn(op){
  return new Promise(function(resolve){
    var targetGeneration = op.generation;
    var settled = false;
    var txResult = null;
    function done(res){ if(!settled){ settled = true; resolve(res); } }
    // A programming error is an engine bug: it must stay visible and
    // diagnosable, and the op stays queued - it is never retried as if it were
    // a temporary network failure, and never silently dropped.
    function engineError(err, where){
      try {
        console.error('ENGINE ERROR in record op (' + where + ') - op kept in queue, NOT a network failure:', op.id, op.type, err && (err.name + ': ' + err.message));
        console.error((err && err.stack) || '');
      } catch(e){}
      done({
        outcome: 'engine-error',
        programming: true,
        reason: String((err && err.name) || 'Error') + ': ' + String((err && err.message) || ''),
        rejectedIds: []
      });
    }
    try {
      syncRef.transaction(function(current){
        if(!current) return undefined;              // never seed from a partial cache
        // DEDUP FIRST: an op that committed before a crash/restart is recognized
        // as already applied. The ORIGINAL outcome - including a partial bulk
        // commit's rejected ids and reasons - is replayed from the transactional
        // stamp, so a retry can never report an empty rejectedIds list and lose
        // the rejected part of an employee's work. Returning the value unchanged
        // commits nothing: no data, no stamp and no history is touched again.
        var stamp = (current.appliedOps && typeof current.appliedOps === 'object') ? current.appliedOps[op.id] : null;
        if(stamp){
          var prevRejected = (stamp && Array.isArray(stamp.rejectedIds)) ? recDeepClone(stamp.rejectedIds) : [];
          txResult = {
            outcome: (stamp && stamp.outcome) ? stamp.outcome : (prevRejected.length ? 'applied-partial' : 'applied'),
            reason: '',
            rejectedIds: prevRejected,
            replayed: true
          };
          return current;
        }
        // Existing day-generation protection, verbatim semantics.
        if(current.closedForGeneration === targetGeneration) return undefined;
        if(txnDayGeneration(current) !== targetGeneration) return undefined;
        // Deep clone: the value Firebase handed us (a cached client value) must
        // never be mutated, not even when the transaction is later aborted. A
        // shallow copy would still share the entries/archive record objects,
        // their history arrays, lrRooms/checks and tombstones.
        var next = recDeepClone(current);
        // Serialization boundary (READ side): the server stores underscore-
        // encoded room keys; the engine works with dotted codes internally.
        if(next.lrRooms && typeof next.lrRooms === 'object'){
          next.lrRooms = recDecodeRoomKeys(next.lrRooms);
        }
        var res = applyRecordOpToState(next, op);
        if(!res || (res.outcome !== 'applied' && res.outcome !== 'applied-partial')){
          txResult = res || { outcome: 'conflict', reason: 'no result', rejectedIds: [] };
          return undefined;                          // abort; drain routes to review
        }
        txResult = res;
        next.dayGeneration = targetGeneration;       // pin exactly as the legacy path
        // Serialization boundary (WRITE side): encode room keys back to the
        // legacy underscore form before the value is validated by Firebase.
        // Without this, dotted codes like "3.135" become invalid Firebase
        // keys and the whole transaction is rejected deterministically.
        if(next.lrRooms && typeof next.lrRooms === 'object'){
          next.lrRooms = recEncodeRoomKeys(next.lrRooms);
        }
        return next;
      }, function(err, committed){
        if(err){
          if(recIsProgrammingError(err)) return engineError(err, 'transaction callback');
          return done({ outcome: classifyTxnError(err), rejectedIds: [] });
        }
        if(committed === true){
          var rejected = (txResult && Array.isArray(txResult.rejectedIds)) ? recDeepClone(txResult.rejectedIds) : [];
          var outcome = (txResult && txResult.outcome) ? txResult.outcome : (rejected.length ? 'applied-partial' : 'applied');
          return done({ outcome: outcome, rejectedIds: rejected, replayed: !!(txResult && txResult.replayed) });
        }
        done({ outcome: 'conflict', reason: 'aborted by transaction guard', rejectedIds: [] });
      }, false);
    } catch(err){
      if(recIsProgrammingError(err)) return engineError(err, 'transaction start');
      console.error('Record op transaction failed to start:', err);
      done({ outcome: 'network', rejectedIds: [] });
    }
  });
}

/* ---------- Durable queue lifecycle ---------- */

function flushRecordOps(){
  if(!RECORD_SYNC_ACTIVE || !db || !syncRef) return;
  // An enqueue that lands during a remote apply is replayed as soon as the
  // apply finishes (see recordHandleRemoteSnapshot), never dropped.
  if(isRemoteUpdate){ recordFlushAfterRemote = true; return; }
  if(recordDrainRunning){ recordDrainAgain = true; return; }
  if(!isOnlineNow()) return;                          // stays queued; flushed on reconnect
  recordDrainRunning = true; recordDrainAgain = false;
  drainRecordQueue().then(function(){
    recordDrainRunning = false;
    if(recordDrainAgain && RECORD_SYNC_ACTIVE && isOnlineNow() && !isRemoteUpdate){
      recordDrainAgain = false;
      flushRecordOps();
    }
  }, function(err){
    recordDrainRunning = false;
    console.error('Record drain error:', err);
  });
}

// Final audit fix (8): the confirmed baseline must carry an acknowledgement
// BEFORE the acknowledged op leaves the queue, so a crash in between can
// never lose acknowledged work. Returns false when the baseline could not be
// persisted (the op then stays queued). No baseline exists yet => nothing to
// lose here; the snapshot handler persists the authoritative baseline.
function recStampBaselineAck(op, stamp){
  try {
    var raw = JSON.parse(localStorage.getItem(RECORD_BASELINE_KEY) || 'null');
    if(!raw || !raw.snapshot || typeof raw.snapshot !== 'object') return true;
    if(!raw.snapshot.appliedOps || typeof raw.snapshot.appliedOps !== 'object') raw.snapshot.appliedOps = {};
    var hadStamp = !!(raw.snapshot.appliedOps && raw.snapshot.appliedOps[op.id]);
    raw.snapshot.appliedOps[op.id] = (stamp && typeof stamp === 'object') ? stamp : { outcome: 'applied' };
    // Final audit #2: the baseline must contain the ACTUAL committed record
    // changes, not merely an acknowledgement id - otherwise a restart between
    // acknowledgement and the next remote snapshot would restore a baseline
    // without the committed work. The op is re-applied through the SAME pure
    // engine (idempotent by design: batch.create dedups by id, setField only
    // patches the named fields), so the baseline reflects the committed state.
    if(!hadStamp && !op.skipDrain && op.type && op.payload){
      var lrAck = {};
      var serverLr = (raw.snapshot.lrRooms && typeof raw.snapshot.lrRooms === 'object') ? raw.snapshot.lrRooms : {};
      Object.keys(serverLr).forEach(function(k){ lrAck[k.replace(/_/g, '.')] = recDeepClone(serverLr[k]); });
      var curAck = {
        entries: recDeepClone(Array.isArray(raw.snapshot.entries) ? raw.snapshot.entries : []),
        archive: recDeepClone(Array.isArray(raw.snapshot.archive) ? raw.snapshot.archive : []),
        tombstones: {},
        lrRooms: lrAck,
        appliedOps: recDeepClone(raw.snapshot.appliedOps || {})
      };
      try {
        var resAck = applyRecordOpToState(curAck, op);
        if(resAck && (resAck.outcome === 'applied' || resAck.outcome === 'applied-partial')){
          raw.snapshot.entries = curAck.entries;
          raw.snapshot.archive = curAck.archive;
          var outLr = {};
          Object.keys(curAck.lrRooms).forEach(function(k){ outLr[k.replace(/\./g, '_')] = curAck.lrRooms[k]; });
          raw.snapshot.lrRooms = outLr;
        }
      } catch(eAck){ console.error('Baseline ack apply error:', eAck); }
    }
    return saveRecordBaseline(raw.snapshot);
  } catch(e){ return false; }
}

// Unified acknowledgement path (requirements 2 + 8): used by BOTH
// drainRecordQueue and recordHandleRemoteSnapshot. An op is acknowledged
// (dequeued) only after the baseline reflects the acknowledgement and - for a
// partial commit - the rejected portion is durably preserved locally.
function recAcknowledgeOp(op, stamp){
  if(!recStampBaselineAck(op, stamp)) return Promise.resolve(false);
  var rejected = (stamp && Array.isArray(stamp.rejectedIds)) ? recDeepClone(stamp.rejectedIds) : [];
  if(!rejected.length){
    removeRecordOp(op.id);
    return Promise.resolve(true);
  }
  return Promise.resolve(queueRecordReviewCopy(op, rejected)).then(function(r){
    if(r && r.persisted){
      removeRecordOp(op.id);
      return true;
    }
    return false;                                 // keep queued; retried on next connect
  });
}

function drainRecordQueue(){
  if(!recordPendingOps.length){
    // Reconciliation: the last held snapshot (if any) may predate the ops we
    // just committed, so never treat it as authoritative — fetch the live
    // server state afresh instead of replaying a stale retained copy.
    reconcileAfterRecordDrain();
    return Promise.resolve();
  }
  // Phase 5A.3: ops already routed to durable recovery after a deterministic
  // engine error are skipped, so they can never block the head of the queue;
  // they stay in the queue (never silently dropped) until restart/cleanup.
  var op = null;
  for(var qi = 0; qi < recordPendingOps.length; qi++){
    // Recovered ops (skipDrain) are excluded from actionable work; tagged
    // standalone ops are NEVER drained/uploaded automatically - a failed
    // quarantine must not turn them into cloud writes (requirement 5).
    if(!recordPendingOps[qi].skipDrain && !recordPendingOps[qi].standalone){ op = recordPendingOps[qi]; break; }
  }
  if(!op){
    reconcileAfterRecordDrain();
    return Promise.resolve();
  }
  op.inFlight = true;                                 // immutable while in flight
  return writeRecordOpTxn(op).then(function(res){
    op.inFlight = false;
    var outcome = res ? res.outcome : 'network';
    if(outcome === 'applied' || outcome === 'applied-partial'){
      // Unified acknowledgement path (also used by the remote-snapshot
      // reconciliation): the op is dequeued only after the baseline carries
      // the acknowledgement and, for a partial commit, the rejected ids are
      // durably preserved first.
      return Promise.resolve(recAcknowledgeOp(op, res)).then(function(acked){
        if(!acked) return null;                      // keep queued; retried on next connect
        return drainRecordQueue();
      });
    }
    if(outcome === 'engine-error'){
      // Phase 5A.3: a deterministic engine error would block the queue head
      // forever. Never reclassified as a temporary network failure: the op is
      // moved into durable recovery WITH its original payload, actor,
      // generation and the diagnostic reason, and only dequeued once that
      // recovery copy is on disk. Independent subsequent ops then continue.
      console.error('Record op routed to recovery on engine error:', op.id, op.type, res && res.reason);
      var engReason = (res && res.reason) ? res.reason : 'onbekende interne fout';
      return routeRecordOpToRecovery(op, 'engine-error', engReason).then(function(r){
        if(!r || !r.persisted){
          // Recovery data is NOT durable: the op stays queued (never dropped),
          // the queue halts until storage works again.
          persistRecordOps();
          try { showToast('⚠️ Interne fout – herstelkopie kon niet worden geborgd – wijziging blijft in de wachtrij.'); } catch(e){}
          return null;
        }
        // The op is preserved in durable recovery AND kept in the queue
        // (marked skipDrain) so it is never silently discarded and never
        // blocks independent subsequent operations.
        op.recoveredAt = new Date().toISOString();
        op.recoveryReason = engReason;
        op.skipDrain = true;
        persistRecordOps();
        try { showToast('⚠️ Interne fout bij verwerken van een wijziging – de wijziging is bewaard voor herstel en de rest van de wachtrij gaat verder.'); } catch(e){}
        return drainRecordQueue();
      });
    }
    if(outcome === 'conflict' || outcome === 'permission'){
      // Terminal for this queue: clearly communicate to the employee, then
      // preserve the op through the existing rejected-work recovery (local
      // copy first, upload best-effort) so a permanently failing op can never
      // block the queue or live sync.
      try {
        showToast(outcome === 'permission'
          ? '⚠️ Upload geweigerd (permissie) – uw wijziging is bewaard voor herstel en zal niet automatisch worden verstuurd.'
          : '⚠️ Wijziging confliceert met de cloud-stand – uw wijziging is bewaard voor herstel.');
      } catch(e){}
      return pushRejectedPayload(op).then(function(r){
        if(!r || !r.persisted){
          persistRecordOps();
          try { showToast('⚠️ Herstelkopie kon niet worden geborgd – recordwijziging blijft in de wachtrij.'); } catch(e){}
          return null;                               // keep queued; retried on next connect
        }
        removeRecordOp(op.id);
        return drainRecordQueue();
      });
    }
    // network (and anything unrecognised): keep queued, retry on next connect
    if(outcome !== 'network'){
      try { console.warn('Record op outcome not recognised, kept in queue:', op.id, outcome); } catch(e){}
    }
    persistRecordOps();
    return null;
  });
}

// Phase 5A.3: durable recovery of a failed/malformed op. The copy keeps the
// ORIGINAL payload, actor, generation and the diagnostic reason, is persisted
// before the caller may dequeue the op, and is idempotent across retries and
// restarts (stable copy id + rejectedLocal dedup guard in pushRejectedPayload).
function routeRecordOpToRecovery(op, outcome, reason){
  var copyId = op.id + '_rec';
  // Dedup + durability re-check is centralised in pushRejectedPayload: a
  // duplicate whose previous storage attempt failed is never durable.
  var synthetic = {
    id: copyId,
    kind: 'record',
    generation: op.generation,
    createdAt: op.createdAt || new Date().toISOString(),
    payload: {
      review: true,
      originalType: op.type,
      originalOpId: op.id,
      actor: op.actor,
      outcome: outcome,
      reason: reason,
      originalPayload: recDeepClone(op.payload || {})
    }
  };
  return pushRejectedPayload(synthetic);
}

// Phase 5A.3: synchronous recovery of ops whose day generation is older than
// the current generation (e.g. after a day closure). Persists the recovery
// copy FIRST; only ops that are on disk are dequeued. A persistence failure
// keeps the op queued - work is never silently discarded.
function recRecoverStaleGenOps(){
  var gen = currentDayGeneration();
  var stale = recordPendingOps.filter(function(o){
    return o && !o.inFlight && typeof o.generation === 'number' && o.generation < gen;
  });
  if(!stale.length) return false;
  var removed = [];
  stale.forEach(function(op){
    var copyId = op.id + '_rec';
    var existingCopy = null;
    for(var ci = 0; ci < rejectedLocal.length; ci++){
      if(rejectedLocal[ci] && rejectedLocal[ci].id === copyId){ existingCopy = rejectedLocal[ci]; break; }
    }
    if(existingCopy && existingCopy.durable === false){
      // Previous storage attempt failed: re-establish durability BEFORE this
      // op may leave the pending queue.
      if(!persistRejectedLocal()) return; // not durable: op stays queued
      existingCopy.durable = true;
    } else if(!existingCopy){
      var copy = {
        id: copyId, kind: 'record', generation: op.generation,
        originalCreatedAt: op.createdAt || '', rejectedAt: new Date().toISOString(),
        rejectedBy: op.actor || 'unknown',
        payload: {
          review: true, originalType: op.type, originalOpId: op.id, actor: op.actor,
          outcome: 'generation-overshot',
          reason: 'Dag afgesloten: generatie ' + op.generation + ' ouder dan huidige generatie ' + gen + '.',
          originalPayload: recDeepClone(op.payload || {})
        }
      };
      rejectedLocal.push(copy);
      var okPersist = persistRejectedLocal();
      copy.durable = okPersist;
      if(!okPersist){
        copy.durable = false;
        rejectedLocal.pop(); // not durable: op stays queued, nothing discarded
        return;
      }
      if(db && isOnlineNow()){
        db.ref(REJECTED_DB_PATH).push(copy).catch(function(err){
          console.warn('Stale-generation recovery upload failed (local copy retained):', err);
        });
      }
    }
    removed.push(op.id);
  });
  if(removed.length){
    recordPendingOps = recordPendingOps.filter(function(o){ return removed.indexOf(o.id) === -1; });
    persistRecordOps();
    console.warn('Recovered ' + removed.length + ' stale-generation record op(s) into durable recovery.');
  }
  return removed.length > 0;
}

function removeRecordOp(id){
  var before = recordPendingOps.length;
  recordPendingOps = recordPendingOps.filter(function(o){ return o.id !== id; });
  if(recordPendingOps.length !== before) persistRecordOps();
}

// Partial bulk commits: the applicable part is committed and dedup-marked;
// the rejected ids are preserved for manual review instead of being lost.
function queueRecordReviewCopy(op, rejectedIds){
  // Idempotent: never create a second recovery record for the same partial op.
  var copyId = op.id + '_review';
  if(op.reviewCopiedAt){
    return Promise.resolve({ persisted: true, uploaded: false, duplicate: true });
  }
  var existingReview = null;
  for(var ri = 0; ri < rejectedLocal.length; ri++){
    if(rejectedLocal[ri] && rejectedLocal[ri].id === copyId){ existingReview = rejectedLocal[ri]; break; }
  }
  if(existingReview){
    // Duplicate: only durable if the (re)persistence actually succeeds; a
    // failed previous attempt is never reported as preserved.
    var repersistedReview = persistRejectedLocal();
    existingReview.durable = !!repersistedReview;
    if(repersistedReview) op.reviewCopiedAt = new Date().toISOString();
    return Promise.resolve({ persisted: !!repersistedReview, uploaded: false, duplicate: true });
  }
  var copy = {
    id: copyId,
    kind: 'record',
    generation: op.generation,
    createdAt: new Date().toISOString(),
    payload: {
      review: true,
      originalType: op.type,
      originalOpId: op.id,
      actor: op.actor,
      rejectedIds: recDeepClone(rejectedIds || [])
    }
  };
  // Return the persistence result so the caller can only acknowledge (and
  // dequeue) the op once the rejected part is actually on disk.
  return Promise.resolve(pushRejectedPayload(copy)).then(function(r){
    if(r && r.persisted) op.reviewCopiedAt = new Date().toISOString();
    return r;
  });
}

function reconcileAfterRecordDrain(){
  if(!RECORD_SYNC_ACTIVE || !db || !syncRef) return;
  syncRef.once('value', function(snap){
    var val = snap.val();
    if(!val) return;
    // B2: reconciliation goes through the same record snapshot handler - it
    // dedups acknowledged ops, refreshes the baseline and replays anything
    // enqueued during the drain instead of discarding pending work.
    try { recordHandleRemoteSnapshot(val); } catch(e){ console.error('Record reconcile error:', e); }
  }, function(){ /* transient: refreshed on next connect */ });
}

/* ---------- Phase 5A.1: confirmed baseline + local reconciliation ---------- */

function saveRecordBaseline(val){
  try {
    localStorage.setItem(RECORD_BASELINE_KEY, JSON.stringify({ snapshot: recDeepClone(val), savedAt: new Date().toISOString() }));
    return true;
  } catch(e){ console.error('Record baseline NOT persisted:', e); return false; }
}

function loadRecordBaseline(){
  try {
    var b = JSON.parse(localStorage.getItem(RECORD_BASELINE_KEY) || 'null');
    return (b && b.snapshot && typeof b.snapshot === 'object') ? b.snapshot : null;
  } catch(e){ return null; }
}

// Applies a confirmed (server-authoritative) snapshot to the local stores
// without touching the legacy snapshot protocol. Used for the durable
// baseline and for standalone recovery when no live channel exists.
function recordApplyBaselineLocal(val){
  if(!val || typeof val !== 'object') return;
  // After a closure the snapshot's operational arrays may be absent or null:
  // restoration must then produce EMPTY arrays, never resurrect stale ones
  // (requirement 9).
  stationState.entries = Array.isArray(val.entries) ? val.entries : [];
  var rsMap = {};
  stationState.entries.forEach(function(b){ if(b && b.code) rsMap[b.code] = b; });
  stationState.roomStates = rsMap;
  stationState.archive = Array.isArray(val.archive) ? val.archive : [];
  try { saveStationState(true); } catch(e){ console.error('Baseline station save error:', e); }
  if(val.lrRooms && typeof val.lrRooms === 'object'){
    var convertedLr = {};
    Object.keys(val.lrRooms).forEach(function(k){ convertedLr[k.replace(/_/g, '.')] = val.lrRooms[k]; });
    state.roomStates = convertedLr;
    try { saveState(); } catch(e){ console.error('Baseline ronde save error:', e); }
  }
}

// B2/B3: replays the durable pending queue (FIFO) onto the current local
// authoritative state using the SAME pure operation engine the server uses,
// so optimistic reconstruction never diverges from committed semantics.
// Applied ops are stamped locally; conflicts leave the op queued for the
// server drain - local work is never silently discarded.
function recordReplayPendingLocally(){
  // Phase 5A.3: an old-generation op must NEVER resurrect into the new day's
  // optimistic state; it is durably preserved for recovery instead.
  recRecoverStaleGenOps();
  if(!recordPendingOps.length) return false;
  var lr = {};
  if(typeof state !== 'undefined' && state.roomStates){
    Object.keys(state.roomStates).forEach(function(k){ lr[k.replace(/_/g, '.')] = recDeepClone(state.roomStates[k]); });
  }
  var cur = {
    entries: recDeepClone(stationState.entries || []),
    archive: recDeepClone(stationState.archive || []),
    tombstones: {},
    lrRooms: lr,
    appliedOps: {}
  };
  var anyApplied = false;
  recordPendingOps.forEach(function(op){
    var res = null;
    try {
      // Recovered ops (routed to durable recovery) are excluded from the
      // optimistic replay layer entirely (requirement 3).
      if(op.skipDrain) return;
      op.localCommitFailed = false; // fresh recovery attempt: previous failure is stale
      if(typeof op.generation === 'number' && op.generation < currentDayGeneration()) return;
      res = applyRecordOpToState(cur, op);
    } catch(e){ console.error('Record replay error:', e); }
    if(res && (res.outcome === 'applied' || res.outcome === 'applied-partial')) anyApplied = true;
  });
  if(!anyApplied) return false;
  stationState.entries = cur.entries;
  stationState.archive = cur.archive;
  var rsMap = {};
  cur.entries.forEach(function(b){ if(b && b.code) rsMap[b.code] = b; });
  stationState.roomStates = rsMap;
  try { saveStationState(true); } catch(e){ console.error('Replay station save error:', e); }
  state.roomStates = cur.lrRooms; // dotted keys, same shape as the server value
  try { saveState(); } catch(e){ console.error('Replay ronde save error:', e); }
  try { updateStationBadge(); } catch(e){}
  return true;
}

// B2: one reconciliation path for BOTH live snapshots and post-drain
// reconciles. Never falls back to the legacy pendingOps hold, never drops
// pending work on a stale generation, and never re-applies ops the server
// has already acknowledged via appliedOps.
function recordHandleRemoteSnapshot(val){
  if(!val || typeof val !== 'object') return;
  // Stale generation: ignore the snapshot, pending work stays untouched.
  if(!snapshotGenerationIsUsable(val)) return;
  var appliedOps = (val.appliedOps && typeof val.appliedOps === 'object') ? val.appliedOps : null;
  // Stale-snapshot guard (Phase 5A.1 verification): an older snapshot within
  // the SAME generation is detected by missing appliedOps acknowledgements of
  // work already confirmed in the persisted baseline. It must never overwrite
  // the newer confirmed baseline nor wipe local state. Runs BEFORE the new
  // baseline is stored, so it always compares against the PREVIOUS baseline.
  var prevBase = loadRecordBaseline();
  if(prevBase && prevBase.appliedOps && typeof prevBase.appliedOps === 'object'){
    var incStamps = (val.appliedOps && typeof val.appliedOps === 'object') ? val.appliedOps : {};
    var missing = Object.keys(prevBase.appliedOps).filter(function(k){ return !incStamps[k]; });
    var prevGen = (typeof prevBase.dayGeneration === 'number') ? prevBase.dayGeneration : null;
    var incGen = (typeof val.dayGeneration === 'number') ? val.dayGeneration : null;
    if(missing.length && prevGen === incGen){
      console.warn('Stale same-generation snapshot ignored (baseline acknowledgements missing):', missing.join(','));
      return;
    }
  }
  // Phase 5A.3: the baseline must be durable BEFORE acknowledged ops may be
  // pruned from the queue. If baseline persistence fails the ops stay queued
  // (the server dedup stamp makes a later replay harmless), so acknowledged
  // work can never disappear after a restart.
  var baseSaved = saveRecordBaseline(val);
  if(!baseSaved){
    try { showToast('⚠️ Lokale baseline kon niet worden opgeslagen – bevestigde wijzigingen blijven in de wachtrij tot de opslag het weer doet.'); } catch(e){}
  }
  if(appliedOps && recordPendingOps.length && baseSaved){
    // Unified with the drain acknowledgement path: an acknowledged op -
    // including a partial commit whose rejected ids must be durable FIRST -
    // is only pruned once recAcknowledgeOp confirms durability (requirement 2).
    recordPendingOps.forEach(function(o){
      if(o && appliedOps[o.id] && !o.skipDrain) recAcknowledgeOp(o, appliedOps[o.id]);
    });
  }
  // The snapshot is the confirmed authoritative state: the baseline was
  // already persisted above (baseSaved) so an offline restart can
  // reconstruct pending optimistic work on top.
  if(typeof applyRemoteSnapshot === 'function'){
    try { applyRemoteSnapshot(val); } catch(e){ console.error('Record snapshot apply error:', e); }
  } else {
    recordApplyBaselineLocal(val); // standalone: no live channel installed
  }
  // Rebuild the optimistic layer: pending ops replayed onto the new state.
  recordReplayPendingLocally();
  // B1: ops enqueued during this reconciliation are drained immediately.
  // Requirement 3: only ACTIONABLE work (not recovered skipDrain ops, not
  // standalone ops) may trigger another drain/reconcile round - otherwise a
  // recovered op alone would spin an endless drain/reconcile/replay cycle.
  var actionablePending = recordPendingOps.some(function(o){ return o && !o.skipDrain && !o.standalone; });
  if(actionablePending || recordFlushAfterRemote){
    recordFlushAfterRemote = false;
    flushRecordOps();
  }
}

// B3/B4: startup recovery for the record engine. Runs from initCloudSync()
// BEFORE the standalone early exit, so it covers both a crash-safe offline
// restart and a standalone boot. The confirmed baseline is applied first,
// then the durable pending queue is replayed on top - committed ops are not
// in the queue (they were acknowledged), so nothing is applied twice.
function initRecordLocalRecovery(){
  recSweepLocalCommitted(); // committed standalone work already lives in durable local state
  var env = loadRecordBaselineEnvelope();
  var baseline = env && env.snapshot;
  if(baseline && recBaselineIsStaleVsStandaloneCommit(baseline, env)){
    // The standalone work was durably committed AFTER this baseline was stored
    // and the baseline does not contain it. Applying it anyway would silently
    // delete committed standalone work on every restart.
    recHydrateStationFromDurable(); // local state must reflect the durable copy
    console.warn('Stored cloud baseline is older than the durable standalone commit; baseline NOT applied.');
    if(typeof showToast === 'function') showToast('Lokaal vastgelegde wijzigingen behouden (cloud-baseline is ouder).');
  } else if(baseline){
    recordApplyBaselineLocal(baseline);
  }
  recordReplayPendingLocally();
  return !!(baseline && recBaselineIsStaleVsStandaloneCommit(baseline, env));
}

// A restart that refuses a stale baseline must still show the operator the
// DURABLE local state, not an empty screen.
function recHydrateStationFromDurable(){
  try {
    var dur = JSON.parse(localStorage.getItem('wasstraat1') || 'null');
    if(!dur || typeof dur !== 'object') return false;
    stationState.entries = Array.isArray(dur.entries) ? dur.entries : [];
    stationState.archive = Array.isArray(dur.archive) ? dur.archive : [];
    var rsMap = {};
    stationState.entries.forEach(function(b){ if(b && b.code) rsMap[b.code] = b; });
    stationState.roomStates = rsMap;
    if(typeof state !== 'undefined' && state) state.roomStates = recDeepClone(dur.roomStates || {});
    return true;
  } catch(e){ console.error('Durable hydration failed:', e); return false; }
}

// True when the durable standalone commit contains work that this baseline
// does not know about (and that is still present in the durable local state).
// Timestamps alone are not trusted: a newer-but-unacknowledged server snapshot
// must not overwrite committed standalone work either.
function recBaselineIsStaleVsStandaloneCommit(baseline, env){
  try {
    var marker = recLoadStandaloneCommitMarker();
    if(!marker || !Array.isArray(marker.entryIds) || !marker.entryIds.length) return false;
    if(!env || typeof env.savedAt !== 'number') return false;
    var baseIds = {};
    (Array.isArray(baseline.entries) ? baseline.entries : []).forEach(function(b){ if(b && b.id) baseIds[b.id] = true; });
    var localIds = {};
    // A real restart hydrates stationState from the durable snapshot; consult
    // BOTH the in-memory mirror and the durable copy so a cold start (empty
    // memory) is still protected.
    var localSources = [stationState.entries];
    try {
      var dur = JSON.parse(localStorage.getItem('wasstraat1') || 'null');
      if(dur && Array.isArray(dur.entries)) localSources.push(dur.entries);
    } catch(eDur){}
    localSources.forEach(function(arr){
      (Array.isArray(arr) ? arr : []).forEach(function(b){ if(b && b.id) localIds[b.id] = true; });
    });
    for(var i = 0; i < marker.entryIds.length; i++){
      var id = marker.entryIds[i];
      // committed locally AND present in durable local state AND unknown to the
      // baseline => the baseline is stale with respect to committed work.
      if(localIds[id] && !baseIds[id]) return true;
    }
    return false;
  } catch(e){ console.error('Baseline staleness check error:', e); return false; }
}

// B4: ops created while no database was configured are moved into a durable
// quarantine instead of being drained by a later connection. Nothing is
// deleted: the quarantine is persisted and visible for manual review.
function quarantineStandaloneOps(){
  if(!RECORD_SYNC_ACTIVE || !db) return;
  var standalone = recordPendingOps.filter(function(o){ return o && o.standalone; });
  if(!standalone.length) return;
  var box = [];
  try { box = JSON.parse(localStorage.getItem(RECORD_STANDALONE_KEY) || '[]'); } catch(e){ box = []; }
  standalone.forEach(function(o){ o.standaloneQuarantinedAt = new Date().toISOString(); box.push(o); });
  try {
    localStorage.setItem(RECORD_STANDALONE_KEY, JSON.stringify(box));
    recordPendingOps = recordPendingOps.filter(function(o){ return !o.standalone; });
    persistRecordOps();
    console.warn('Quarantined ' + standalone.length + ' standalone op(s): preserved locally, never uploaded automatically.');
    if(typeof showToast === 'function') showToast('Standalone-wijzigingen bleiben lokaal geborgd (niet geupload).');
  } catch(e){ console.error('Standalone quarantine failed:', e); }
}
/* === END RECORD SYNC ENGINE === */
