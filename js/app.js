/* --- MODE / DUTY SWITCHER --- */
var appMode = 'ronde';
try { appMode = localStorage.getItem('cgsa_workflow_mode') || 'ronde'; } catch(e){}

var labRondeVisibilityBtn = document.getElementById('labRondeVisibilityBtn');
var labRondeVisibilityFooter = document.getElementById('labRondeVisibilityFooter');
var modeBanner = document.getElementById('modeBanner');

function labRondePreferenceKey(){
  return 'cgsa_hide_lab_ronde:' + currentUser;
}

function isLabRondeHidden(){
  if(isGuest()) return false;
  try { return localStorage.getItem(labRondePreferenceKey()) === '1'; } catch(e){ return false; }
}

function refreshLabRondePreference(){
  var hidden = isLabRondeHidden();
  if(modeBanner) modeBanner.hidden = hidden;
  if(labRondeVisibilityFooter) labRondeVisibilityFooter.hidden = isGuest();
  if(labRondeVisibilityBtn) labRondeVisibilityBtn.textContent = hidden ? 'Toon Lab Ronde' : 'Verberg Lab Ronde';
  if(hidden && appMode === 'ronde') setAppMode('station');
}

function setAppMode(mode){
  if(mode === 'ronde' && isLabRondeHidden()) mode = 'station';
  appMode = mode;
  try { localStorage.setItem('cgsa_workflow_mode', mode); } catch(e){}
  var btnRonde = document.getElementById('modeBtnRonde');
  var btnStation = document.getElementById('modeBtnStation');
  if(btnRonde) btnRonde.classList.toggle('active', mode === 'ronde');
  if(btnStation) btnStation.classList.toggle('active', mode === 'station');

  var floatNav = document.getElementById('floatNav');
  var pill = document.getElementById('topbarRoutePill');

  if(mode === 'ronde'){
    if(pill) pill.style.display = '';
    var bLr = document.getElementById('bottomNavLr');
    var bSt = document.getElementById('bottomNavStation');
    if(bLr) { bLr.classList.remove('hidden'); bLr.style.display = ''; }
    if(bSt) { bSt.classList.add('hidden'); bSt.style.display = 'none'; }
    var logoSub = document.getElementById('logoSub');
    if(logoSub) logoSub.textContent = 'Lab Rondes Tracker';
    if(typeof switchView === 'function') switchView(state.activeView || 'home');
  } else {
    if(pill) pill.style.display = 'none';
    var bLr = document.getElementById('bottomNavLr');
    var bSt = document.getElementById('bottomNavStation');
    if(bLr) { bLr.classList.add('hidden'); bLr.style.display = 'none'; }
    if(bSt) { bSt.classList.remove('hidden'); bSt.style.display = ''; }
    var logoSub = document.getElementById('logoSub');
    if(logoSub) logoSub.textContent = 'CGSA-Tracker';
    if(floatNav) floatNav.style.display = 'none';
    if(typeof switchStationView === 'function') switchStationView(stationState.activeView || 'overzicht');
  }
}
window.setAppMode = setAppMode;
window.switchStationView = switchStationView;

var modeBtnRonde = document.getElementById('modeBtnRonde');
if(modeBtnRonde) modeBtnRonde.addEventListener('click', function(){ setAppMode('ronde'); });
var modeBtnStation = document.getElementById('modeBtnStation');
if(modeBtnStation) modeBtnStation.addEventListener('click', function(){ setAppMode('station'); });

if(labRondeVisibilityBtn){
  labRondeVisibilityBtn.addEventListener('click', function(){
    if(isGuest()) return;
    try {
      if(isLabRondeHidden()) localStorage.removeItem(labRondePreferenceKey());
      else localStorage.setItem(labRondePreferenceKey(), '1');
    } catch(e){
      showToast('Kon de voorkeur voor Lab Ronde niet opslaan.');
      return;
    }
    refreshLabRondePreference();
    var wrap = document.getElementById('userSelectorWrap');
    if(wrap) wrap.classList.remove('open');
    var userButton = document.getElementById('currentUserBtn');
    if(userButton) userButton.focus();
  });
}

/* --- INITIALIZE UNIFIED APP --- */
// Load order (index.html): data.js -> core.js -> ronde.js -> sync.js -> station.js -> app.js.
// ronde.js already runs loadState() in its INIT block and persists state via saveState()
// (theme, activeView, filter, customFloorOrder, roomStates). sync.js/station.js only register
// listeners at parse time and do not write 'labRondes2' before this point, so a second
// loadState() here would re-read identical data (and re-apply the theme) - removed.
loadStationState();
renderUserDropdown();
setupAdminPanelEvents();
setCurrentUser(currentUser);
setAppMode(appMode);
refreshLabRondePreference();
initCloudSync();

