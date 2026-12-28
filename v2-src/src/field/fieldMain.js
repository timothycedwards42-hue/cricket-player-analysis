import './fieldStyles.css';
import { confirmDialog } from '../ui/dialogs.js';
import {
  resolveAccessSession,
  isSupabaseAuthCallbackHash,
  subscribeAuthChanges,
  signOut,
  setCurrentAccess,
  getActiveShareToken
} from '../data/authSession.js';
import { fetchDirectoryIndex } from '../data/supabaseClient.js';
import { fetchCoachingWorkspace } from '../data/coachingData.js';
import {
  loadFieldSnapshot,
  saveFieldSnapshot,
  clearOfflineFieldData,
  listOutbox,
  enqueueOutbox,
  removeOutboxItem,
  syncFieldOutbox
} from '../data/fieldStorage.js';
import { createAuthUi } from '../ui/authGate.js';
import { createTrainingTimerPanel } from './trainingTimerPanel.js';
import { createVoiceMemoPanel } from './voiceMemoPanel.js';
import { createFieldPlannerPanel } from './fieldPlannerPanel.js';
import { createGameDayPanel } from './gameDayPanel.js';
import { createLiveFeedPanel } from './liveFeedPanel.js';

const root = document.getElementById('field-app');
const TABS = [
  { id: 'timer', label: 'Timer' },
  { id: 'memo', label: 'Memos' },
  { id: 'field', label: 'Field' },
  { id: 'gameday', label: 'GameDay' },
  { id: 'score', label: 'Live' }
];

const IOS_HINT_KEY = 'cpa_field_ios_hint_dismissed_v1';
const SUNLIGHT_KEY = 'cpa_field_sunlight_mode_v1';
const ACTIVE_TEAM_KEY = 'cpa_field_active_team_v1';

function readBoolPref(key) {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

function writeBoolPref(key, val) {
  try { localStorage.setItem(key, val ? '1' : '0'); } catch {}
}

function readStrPref(key) {
  try { return String(localStorage.getItem(key) || '').trim(); } catch { return ''; }
}

function writeStrPref(key, val) {
  try { localStorage.setItem(key, String(val || '').trim()); } catch {}
}

function applySunlightTheme(enabled) {
  document.documentElement.dataset.theme = enabled ? 'sunlight' : 'dark';
}

const state = {
  access: null,
  online: navigator.onLine !== false,
  offlineBoot: false,
  syncing: false,
  refreshing: false,
  activeTab: 'timer',
  activeTeamName: readStrPref(ACTIVE_TEAM_KEY),
  teamFilter: '',
  activeMatchTeam: '',
  activeMatchId: '',
  teams: [],
  players: [],
  outbox: [],
  installPrompt: null,
  iosHintDismissed: readBoolPref(IOS_HINT_KEY),
  sunlightMode: readBoolPref(SUNLIGHT_KEY)
};

applySunlightTheme(state.sunlightMode);

let toastEl = null;
let toastTimer = null;
let timerPanel = null;
let memoPanel = null;
let plannerPanel = null;
let gameDayPanel = null;
let scorePanel = null;
let matchSyncTimer = null;
let authUi = null;
let pendingHashTeam = '';
let pendingHashSession = '';
let initializedShell = false;

function showToast(msg, opts = {}) {
  const { actionLabel = '', onAction = null, duration = actionLabel ? 5500 : 2800 } = opts || {};
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = '';
  const span = document.createElement('span');
  span.textContent = String(msg || '');
  toastEl.appendChild(span);
  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      toastEl?.classList.remove('show');
      if (toastTimer) window.clearTimeout(toastTimer);
      onAction();
    });
    toastEl.appendChild(btn);
  }
  toastEl.classList.add('show');
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl?.classList.remove('show'), duration);
}

function parseHashParams() {
  const raw = String(window.location.hash || '').replace(/^#/, '');
  if (!raw || isSupabaseAuthCallbackHash(raw)) return {};
  const out = {};
  for (const part of raw.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = decodeURIComponent(part.slice(0, eq));
    const v = decodeURIComponent(part.slice(eq + 1));
    out[k] = v;
  }
  return out;
}

function getBackToStudioHref() {
  const tok = getActiveShareToken();
  return tok ? `../#token=${encodeURIComponent(tok)}` : '../';
}

function isIosNonStandalone() {
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true;
  return isIos && !standalone;
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
  });
}

function isNetworkFailureMessage(msg) {
  return /failed to fetch|networkerror|network request failed|load failed|offline|could not verify your session|could not reach supabase/i.test(String(msg || ''));
}

async function refreshOutboxState() {
  try {
    state.outbox = await listOutbox();
  } catch {
    state.outbox = [];
  }
  updateHeaderStatus();
}

async function runSyncNow({ silent = false } = {}) {
  if (!state.online || state.syncing) return;
  if (!state.outbox.length) {
    if (!silent) showToast('Everything is already synced');
    return;
  }
  state.syncing = true;
  updateHeaderStatus();
  try {
    const res = await syncFieldOutbox({
      teamsCache: state.teams,
      onTeamUpdated: async () => {
        try {
          await saveFieldSnapshot('teams', state.teams);
        } catch {}
      }
    });
    await refreshOutboxState();
    if (!silent || res.synced > 0 || res.failed > 0) {
      if (res.failed > 0) showToast(`Synced ${res.synced}, ${res.failed} failed — tap Retry Sync`);
      else if (res.synced > 0) showToast(`Synced ${res.synced} queued item${res.synced === 1 ? '' : 's'}`);
    }
  } catch (err) {
    if (!silent) showToast(err?.message || 'Sync failed');
  } finally {
    state.syncing = false;
    updateHeaderStatus();
    renderActivePanel();
  }
}

function updateTeamLocal(teamName, mutateFn) {
  const needle = String(teamName || '').trim().toLowerCase();
  const team = state.teams.find((t) => t && String(t.name || '').trim().toLowerCase() === needle);
  if (!team) return;
  mutateFn(team);
  saveFieldSnapshot('teams', state.teams).catch(() => {});
}

async function handleSaveSessionUpdate(teamName, nextSession) {
  updateTeamLocal(teamName, (team) => {
    const list = Array.isArray(team.trainingSessions) ? [...team.trainingSessions] : [];
    const idx = list.findIndex((s) => s && s.id === nextSession.id);
    if (idx >= 0) list[idx] = nextSession;
    else list.unshift(nextSession);
    list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    team.trainingSessions = list;
  });
  await enqueueOutbox({
    type: 'session_update',
    teamName,
    session: nextSession
  });
  await refreshOutboxState();
  if (state.online) {
    await runSyncNow({ silent: true });
  } else {
    showToast('Saved offline — will sync when connected');
  }
}

async function handleDeleteSession(teamName, sessionId) {
  if (!teamName || !sessionId) return;
  let removed = null;
  updateTeamLocal(teamName, (team) => {
    const list = Array.isArray(team.trainingSessions) ? team.trainingSessions : [];
    const hit = list.find((s) => s && s.id === sessionId);
    if (hit) removed = JSON.parse(JSON.stringify(hit));
    team.trainingSessions = list.filter((s) => s && s.id !== sessionId);
  });
  await enqueueOutbox({
    type: 'session_delete',
    teamName,
    sessionId
  });
  await refreshOutboxState();
  const undoOpts = removed
    ? {
        actionLabel: 'Undo',
        duration: 6000,
        onAction: async () => {
          await handleSaveSession(teamName, removed);
          timerPanel?.render();
          showToast('Session restored');
        }
      }
    : {};
  if (state.online) {
    await runSyncNow({ silent: true });
    showToast('Session deleted', undoOpts);
  } else {
    showToast('Deleted offline — queued to sync', undoOpts);
  }
}

async function handleQueueMemo(payload) {
  await enqueueOutbox(payload);
  await refreshOutboxState();
  if (state.online) {
    showToast('Saved & syncing...');
    await runSyncNow({ silent: false });
  } else {
    showToast('Queued offline — will sync when back online');
    memoPanel?.render();
  }
}

async function handleSaveTeamFieldPlan(teamName, plan, action = 'upsert') {
  updateTeamLocal(teamName, (team) => {
    const list = Array.isArray(team.fieldPlans) ? [...team.fieldPlans] : [];
    if (action === 'delete') {
      team.fieldPlans = list.filter((p) => p && p.id !== plan.id);
    } else {
      const idx = list.findIndex((p) => p && p.id === plan.id);
      if (idx >= 0) list[idx] = plan;
      else list.unshift(plan);
      team.fieldPlans = list;
    }
  });
  await enqueueOutbox({
    type: 'field_plan_save',
    teamName,
    plan,
    action
  });
  await refreshOutboxState();
  if (state.online) {
    await runSyncNow({ silent: true });
    showToast(action === 'delete' ? 'Field plan deleted' : `Saved "${plan.name}"`);
  } else {
    showToast(action === 'delete' ? 'Deleted offline — queued to sync' : `Saved "${plan.name}" offline`);
  }
}

async function handleSaveMatch(teamName, match, action = 'upsert', immediate = false) {
  if (!teamName || !match || !match.id) return;
  updateTeamLocal(teamName, (team) => {
    const list = Array.isArray(team.gameDays) ? [...team.gameDays] : [];
    if (action === 'delete') {
      team.gameDays = list.filter((m) => m && m.id !== match.id);
    } else {
      const idx = list.findIndex((m) => m && m.id === match.id);
      if (idx >= 0) list[idx] = match;
      else list.unshift(match);
      list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      team.gameDays = list;
    }
  });
  await enqueueOutbox({
    id: `gd_${teamName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${match.id}`,
    type: 'gameday_save',
    teamName,
    match,
    action
  });
  await refreshOutboxState();

  if (matchSyncTimer) {
    window.clearTimeout(matchSyncTimer);
    matchSyncTimer = null;
  }

  if (!state.online) {
    if (immediate) showToast(action === 'delete' ? 'Match deleted offline — queued' : 'Saved offline — queued to sync');
    return;
  }

  if (immediate) {
    await runSyncNow({ silent: true });
    if (action === 'delete') showToast('Match deleted');
  } else {
    matchSyncTimer = window.setTimeout(() => {
      matchSyncTimer = null;
      if (state.online && !state.syncing) runSyncNow({ silent: true });
    }, 1800);
  }
}

async function handleDeleteOutboxItem(id) {
  await removeOutboxItem(id);
  await refreshOutboxState();
  memoPanel?.render();
  showToast('Removed queued item');
}

function resolveActiveTeamName() {
  const teams = Array.isArray(state.teams) ? state.teams : [];
  if (!teams.length) return '';
  if (state.activeTeamName) {
    const found = teams.find((t) => t && String(t.name || '').toLowerCase() === state.activeTeamName.toLowerCase());
    if (found) {
      state.activeTeamName = found.name;
      return found.name;
    }
  }
  const fav = teams.find((t) => t?.isFavorite);
  const pick = (fav || teams[0])?.name || '';
  state.activeTeamName = pick;
  if (pick) writeStrPref(ACTIVE_TEAM_KEY, pick);
  return pick;
}

function syncGlobalTeamBar() {
  const sel = document.getElementById('fieldGlobalTeamSel');
  const lbl = document.getElementById('fieldGlobalTeamLbl');
  if (!sel) return;
  const teams = Array.isArray(state.teams) ? state.teams : [];
  const activeName = resolveActiveTeamName();
  const q = String(state.teamFilter || '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const filtered = tokens.length
    ? teams.filter((t) => {
        const hay = String(t?.name || '').toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      })
    : teams;

  if (lbl) {
    lbl.textContent = tokens.length ? `Team (${filtered.length}/${teams.length})` : 'Team';
  }
  sel.innerHTML = '';
  if (!teams.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'No teams cached';
    sel.appendChild(o);
    sel.disabled = true;
    return;
  }
  if (!filtered.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = `No teams match "${state.teamFilter.trim()}"`;
    sel.appendChild(o);
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  const activeInFiltered = Boolean(activeName && filtered.some((t) => t.name === activeName));
  if (tokens.length && !activeInFiltered) {
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = `Select matching team (${filtered.length})...`;
    ph.selected = true;
    sel.appendChild(ph);
  }
  for (const t of filtered) {
    const o = document.createElement('option');
    o.value = t.name;
    o.textContent = `${t.isFavorite ? '★ ' : ''}${t.name}`;
    if (activeName && t.name === activeName) o.selected = true;
    sel.appendChild(o);
  }
}

function setActiveTeam(teamName) {
  const clean = String(teamName || '').trim();
  if (!clean) return;
  state.activeTeamName = clean;
  state.activeMatchTeam = clean;
  state.activeMatchId = '';
  writeStrPref(ACTIVE_TEAM_KEY, clean);
  syncGlobalTeamBar();
  renderActivePanel();
}

function updateHeaderStatus() {
  const pill = document.getElementById('fieldConnPill');
  if (pill) {
    pill.innerHTML = '';
    const dot = document.createElement('span');
    dot.className = `status-dot ${state.online ? (state.offlineBoot ? 'warn' : 'ok') : 'warn'}`;
    pill.append(dot, document.createTextNode(state.online ? (state.offlineBoot ? 'Cached' : 'Online') : 'Offline'));
  }
  const syncBtn = document.getElementById('fieldSyncBtn');
  if (syncBtn) {
    const n = state.outbox.length;
    syncBtn.textContent = state.syncing ? 'Syncing...' : (n > 0 ? `Sync Now (${n})` : 'Synced');
    syncBtn.disabled = state.syncing || !state.online || n === 0;
    syncBtn.className = n > 0 ? 'btn btn-amber' : 'btn';
  }
  const refreshBtn = document.getElementById('fieldRefreshBtn');
  if (refreshBtn) {
    refreshBtn.disabled = !state.online || state.syncing || state.refreshing;
    refreshBtn.textContent = state.refreshing ? 'Refreshing...' : 'Refresh';
  }
  const installBtn = document.getElementById('fieldInstallBtn');
  if (installBtn) {
    installBtn.hidden = !state.installPrompt;
  }
}

function selectTab(tabId) {
  if (!TABS.some((t) => t.id === tabId)) return;
  state.activeTab = tabId;
  for (const t of TABS) {
    const btn = document.getElementById(`tab-${t.id}`);
    const panel = document.getElementById(`panel-${t.id}`);
    const active = t.id === tabId;
    if (btn) {
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    if (panel) {
      panel.hidden = !active;
    }
  }
  renderActivePanel();
}

function renderActivePanel() {
  if (state.activeTab === 'timer') timerPanel?.render();
  else if (state.activeTab === 'memo') memoPanel?.render();
  else if (state.activeTab === 'field') plannerPanel?.render();
  else if (state.activeTab === 'gameday') gameDayPanel?.render();
  else if (state.activeTab === 'score') scorePanel?.render();
}

function renderRestrictedPlayer() {
  root.innerHTML = '';
  const wrap = document.createElement('main');
  wrap.className = 'auth-gate';
  const card = document.createElement('section');
  card.className = 'auth-card';
  const h = document.createElement('h1');
  h.className = 'auth-title';
  h.textContent = 'Coach Access Required';
  const p = document.createElement('p');
  p.className = 'auth-subtitle';
  p.textContent = 'Field Mode is reserved for Owners and Coaches. Use Studio v2 to view your player clips, drills, and feedback.';
  const back = document.createElement('a');
  back.className = 'btn btn-primary';
  back.href = getBackToStudioHref();
  back.textContent = '← Back to Studio';
  card.append(h, p, back);
  wrap.appendChild(card);
  root.appendChild(wrap);
}

function renderShell() {
  timerPanel?.destroy?.();
  memoPanel?.destroy?.();
  plannerPanel?.destroy?.();

  root.innerHTML = '';
  const shell = document.createElement('div');
  shell.className = 'field-shell';

  // Header
  const header = document.createElement('header');
  header.className = 'field-header';
  const left = document.createElement('div');
  left.className = 'field-header-left';
  const back = document.createElement('a');
  back.className = 'btn';
  back.href = getBackToStudioHref();
  back.textContent = '← Studio';
  const brand = document.createElement('span');
  brand.className = 'field-brand';
  const brandFull = document.createElement('span');
  brandFull.className = 'field-brand-full';
  brandFull.textContent = 'Cricket Studio · Field Mode';
  const brandShort = document.createElement('span');
  brandShort.className = 'field-brand-short';
  brandShort.textContent = 'Field';
  brand.append(brandFull, brandShort);
  left.append(back, brand);

  const right = document.createElement('div');
  right.className = 'field-header-right';
  const connPill = document.createElement('span');
  connPill.id = 'fieldConnPill';
  connPill.className = 'pill';

  const syncBtn = document.createElement('button');
  syncBtn.id = 'fieldSyncBtn';
  syncBtn.type = 'button';
  syncBtn.className = 'btn';
  syncBtn.addEventListener('click', () => runSyncNow({ silent: false }));

  const sunBtn = document.createElement('button');
  sunBtn.type = 'button';
  sunBtn.className = `btn${state.sunlightMode ? ' btn-primary' : ''}`;
  sunBtn.setAttribute('aria-pressed', String(state.sunlightMode));
  sunBtn.title = 'Toggle high-contrast Sunlight mode for outdoor viewing';
  sunBtn.textContent = state.sunlightMode ? 'Dark' : 'Sun';
  sunBtn.addEventListener('click', () => {
    state.sunlightMode = !state.sunlightMode;
    writeBoolPref(SUNLIGHT_KEY, state.sunlightMode);
    applySunlightTheme(state.sunlightMode);
    sunBtn.className = `btn${state.sunlightMode ? ' btn-primary' : ''}`;
    sunBtn.setAttribute('aria-pressed', String(state.sunlightMode));
    sunBtn.textContent = state.sunlightMode ? 'Dark' : 'Sun';
    showToast(state.sunlightMode ? 'Sunlight contrast on' : 'Dark mode on');
  });

  // Compact More menu for Refresh, Install, and Sign Out
  const menuWrap = document.createElement('div');
  menuWrap.className = 'field-menu-wrap';
  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'btn';
  menuBtn.setAttribute('aria-haspopup', 'menu');
  menuBtn.setAttribute('aria-expanded', 'false');
  menuBtn.textContent = 'More ▾';
  menuBtn.title = 'Refresh, install app, or sign out';

  const menuPanel = document.createElement('div');
  menuPanel.className = 'field-menu-panel';
  menuPanel.setAttribute('role', 'menu');
  menuPanel.hidden = true;

  const closeFieldMenu = () => {
    menuPanel.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  };

  const refreshBtn = document.createElement('button');
  refreshBtn.id = 'fieldRefreshBtn';
  refreshBtn.type = 'button';
  refreshBtn.className = 'field-menu-item';
  refreshBtn.setAttribute('role', 'menuitem');
  refreshBtn.textContent = 'Refresh';
  refreshBtn.title = 'Pull latest teams, sessions, and players from cloud';
  refreshBtn.addEventListener('click', () => {
    closeFieldMenu();
    refreshFromCloud({ silent: false });
  });

  const installBtn = document.createElement('button');
  installBtn.id = 'fieldInstallBtn';
  installBtn.type = 'button';
  installBtn.className = 'field-menu-item primary';
  installBtn.setAttribute('role', 'menuitem');
  installBtn.textContent = 'Install';
  installBtn.hidden = !state.installPrompt;
  installBtn.addEventListener('click', async () => {
    closeFieldMenu();
    if (!state.installPrompt) return;
    try {
      state.installPrompt.prompt();
      await state.installPrompt.userChoice;
    } catch {}
    state.installPrompt = null;
    updateHeaderStatus();
  });

  menuPanel.append(refreshBtn, installBtn);
  if (state.access?.source === 'auth') {
    const sep = document.createElement('div');
    sep.className = 'field-menu-sep';
    const outBtn = document.createElement('button');
    outBtn.type = 'button';
    outBtn.className = 'field-menu-item danger';
    outBtn.setAttribute('role', 'menuitem');
    outBtn.textContent = 'Sign Out';
    outBtn.addEventListener('click', async () => {
      closeFieldMenu();
      const pending = state.outbox.length;
      if (pending > 0) {
        const ok = await confirmDialog(`You have ${pending} unsynced offline item${pending === 1 ? '' : 's'}. Sign out and clear offline cached data?`, { danger: true, title: 'Sign Out', confirmLabel: 'Sign Out' });
        if (!ok) return;
      }
      try {
        await clearOfflineFieldData();
        await signOut();
      } catch (err) {
        showToast(err?.message || 'Sign out failed');
        return;
      }
      window.location.reload();
    });
    menuPanel.append(sep, outBtn);
  }

  menuBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const willOpen = menuPanel.hidden;
    menuPanel.hidden = !willOpen;
    menuBtn.setAttribute('aria-expanded', String(willOpen));
  });
  menuPanel.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      closeFieldMenu();
      menuBtn.focus();
    }
  });
  document.addEventListener('click', (ev) => {
    if (!menuWrap.contains(ev.target)) closeFieldMenu();
  });

  menuWrap.append(menuBtn, menuPanel);
  right.append(connPill, syncBtn, sunBtn, menuWrap);
  header.append(left, right);

  // Global Team Selector Bar (shared across Timer, Memos, Field, GameDay, Live)
  const teamBar = document.createElement('div');
  teamBar.className = 'field-team-bar';
  const teamBarLbl = document.createElement('label');
  teamBarLbl.id = 'fieldGlobalTeamLbl';
  teamBarLbl.className = 'field-team-bar-label';
  teamBarLbl.setAttribute('for', 'fieldGlobalTeamSel');
  teamBarLbl.textContent = 'Team';

  const teamFilterIn = document.createElement('input');
  teamFilterIn.type = 'search';
  teamFilterIn.className = 'ctrl-input field-team-filter';
  teamFilterIn.placeholder = 'Filter teams...';
  teamFilterIn.setAttribute('aria-label', 'Filter teams');
  teamFilterIn.value = state.teamFilter;

  const teamSel = document.createElement('select');
  teamSel.id = 'fieldGlobalTeamSel';
  teamSel.className = 'ctrl-select field-team-select';
  teamSel.setAttribute('aria-label', 'Active team for Field Mode');

  teamFilterIn.addEventListener('input', () => {
    state.teamFilter = teamFilterIn.value;
    syncGlobalTeamBar();
  });
  teamFilterIn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const realOpts = Array.from(teamSel.options).filter((o) => o.value);
    if (realOpts.length === 1 && realOpts[0].value !== state.activeTeamName) {
      e.preventDefault();
      setActiveTeam(realOpts[0].value);
    }
  });
  teamSel.addEventListener('change', () => {
    if (!teamSel.value) return;
    setActiveTeam(teamSel.value);
  });

  teamBar.append(teamBarLbl, teamFilterIn, teamSel);

  // Tablist
  const tablist = document.createElement('nav');
  tablist.className = 'field-tablist';
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', 'Field Mode tools');

  TABS.forEach((t, idx) => {
    const btn = document.createElement('button');
    btn.id = `tab-${t.id}`;
    btn.type = 'button';
    btn.className = 'field-tab';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-controls', `panel-${t.id}`);
    btn.setAttribute('aria-selected', String(t.id === state.activeTab));
    btn.tabIndex = t.id === state.activeTab ? 0 : -1;
    btn.textContent = t.label;
    btn.addEventListener('click', () => selectTab(t.id));
    btn.addEventListener('keydown', (ev) => {
      let nextIdx = -1;
      if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
      else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = TABS.length - 1;
      if (nextIdx >= 0) {
        ev.preventDefault();
        const nextTab = TABS[nextIdx];
        selectTab(nextTab.id);
        document.getElementById(`tab-${nextTab.id}`)?.focus();
      }
    });
    tablist.appendChild(btn);
  });

  // Main container
  const main = document.createElement('main');
  main.className = 'field-main';

  if (state.offlineBoot) {
    const banner = document.createElement('div');
    banner.className = 'banner warn';
    banner.style.marginBottom = '12px';
    banner.textContent = 'Running offline from cached oval data. Notes, memos, timer updates, and field plans queue automatically.';
    main.appendChild(banner);
  }

  if (isIosNonStandalone() && !state.iosHintDismissed) {
    const hint = document.createElement('div');
    hint.className = 'banner';
    hint.style.marginBottom = '12px';
    const txt = document.createElement('span');
    txt.textContent = 'Install on iPhone/iPad: tap Share, then "Add to Home Screen" for full-screen offline use.';
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'btn';
    dismiss.textContent = 'Dismiss';
    dismiss.addEventListener('click', () => {
      state.iosHintDismissed = true;
      writeBoolPref(IOS_HINT_KEY, true);
      hint.remove();
    });
    hint.append(txt, dismiss);
    main.appendChild(hint);
  }

  const pTimer = document.createElement('section');
  pTimer.id = 'panel-timer';
  pTimer.setAttribute('role', 'tabpanel');
  pTimer.setAttribute('aria-labelledby', 'tab-timer');
  pTimer.hidden = state.activeTab !== 'timer';

  const pMemo = document.createElement('section');
  pMemo.id = 'panel-memo';
  pMemo.setAttribute('role', 'tabpanel');
  pMemo.setAttribute('aria-labelledby', 'tab-memo');
  pMemo.hidden = state.activeTab !== 'memo';

  const pField = document.createElement('section');
  pField.id = 'panel-field';
  pField.setAttribute('role', 'tabpanel');
  pField.setAttribute('aria-labelledby', 'tab-field');
  pField.hidden = state.activeTab !== 'field';

  const pGameDay = document.createElement('section');
  pGameDay.id = 'panel-gameday';
  pGameDay.setAttribute('role', 'tabpanel');
  pGameDay.setAttribute('aria-labelledby', 'tab-gameday');
  pGameDay.hidden = state.activeTab !== 'gameday';

  const pScore = document.createElement('section');
  pScore.id = 'panel-score';
  pScore.setAttribute('role', 'tabpanel');
  pScore.setAttribute('aria-labelledby', 'tab-score');
  pScore.hidden = state.activeTab !== 'score';

  main.append(pTimer, pMemo, pField, pGameDay, pScore);
  shell.append(header, teamBar, tablist, main);
  root.appendChild(shell);

  timerPanel = createTrainingTimerPanel(pTimer, {
    getState: () => state,
    onSaveSessionUpdate: handleSaveSessionUpdate,
    onDeleteSession: handleDeleteSession,
    onToast: showToast
  });
  memoPanel = createVoiceMemoPanel(pMemo, {
    getState: () => state,
    onQueueMemo: handleQueueMemo,
    onSyncNow: () => runSyncNow({ silent: false }),
    onDeleteOutboxItem: handleDeleteOutboxItem,
    onToast: showToast
  });
  plannerPanel = createFieldPlannerPanel(pField, {
    getState: () => state,
    onSaveTeamFieldPlan: handleSaveTeamFieldPlan,
    onToast: showToast
  });
  gameDayPanel = createGameDayPanel(pGameDay, {
    getState: () => state,
    onSelectMatch: (teamName, matchId) => {
      state.activeMatchTeam = teamName || '';
      state.activeMatchId = matchId || '';
    },
    onSaveMatch: handleSaveMatch,
    onOpenScorebook: () => selectTab('score'),
    onToast: showToast
  });
  scorePanel = createLiveFeedPanel(pScore, {
    getState: () => state,
    onToast: showToast
  });

  if (pendingHashTeam || pendingHashSession) {
    if (pendingHashTeam) {
      state.activeTeamName = pendingHashTeam;
      state.activeMatchTeam = pendingHashTeam;
      writeStrPref(ACTIVE_TEAM_KEY, pendingHashTeam);
    }
    timerPanel.setHashSelection({ teamName: pendingHashTeam, sessionId: pendingHashSession });
    pendingHashTeam = '';
    pendingHashSession = '';
  }

  syncGlobalTeamBar();
  updateHeaderStatus();
  renderActivePanel();
  initializedShell = true;
}

async function loadDataForField() {
  await refreshOutboxState();
  if (state.online && !state.offlineBoot) {
    try {
      const [coachWs, dirIdx] = await Promise.all([
        fetchCoachingWorkspace(),
        fetchDirectoryIndex()
      ]);
      state.teams = Array.isArray(coachWs?.teams) ? coachWs.teams : [];
      state.players = Array.isArray(dirIdx?.players) ? dirIdx.players : [];
      await Promise.all([
        saveFieldSnapshot('access', state.access),
        saveFieldSnapshot('teams', state.teams),
        saveFieldSnapshot('players', state.players)
      ]);
      return;
    } catch {
      state.offlineBoot = true;
    }
  }
  const [cachedTeams, cachedPlayers] = await Promise.all([
    loadFieldSnapshot('teams'),
    loadFieldSnapshot('players')
  ]);
  state.teams = Array.isArray(cachedTeams) ? cachedTeams : [];
  state.players = Array.isArray(cachedPlayers) ? cachedPlayers : [];
}

async function refreshFromCloud({ silent = false } = {}) {
  if (!state.online || state.syncing || state.refreshing) return;
  state.refreshing = true;
  updateHeaderStatus();
  try {
    await refreshOutboxState();
    const hasPendingTeamMutation = state.outbox.some((it) => (
      it && (it.type === 'session_update' || it.type === 'session_delete' || it.type === 'team_note' || it.type === 'field_plan_save' || it.type === 'gameday_save')
    ));
    if (hasPendingTeamMutation) {
      await runSyncNow({ silent: true });
    }
    state.offlineBoot = false;
    await loadDataForField();
    syncGlobalTeamBar();
    renderActivePanel();
    if (!silent) showToast('Refreshed from cloud');
  } catch (err) {
    if (!silent) showToast(err?.message || 'Could not refresh from cloud');
  } finally {
    state.refreshing = false;
    updateHeaderStatus();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && initializedShell && state.online) {
    const hasPending = state.outbox.some((it) => (
      it && (it.type === 'session_update' || it.type === 'session_delete' || it.type === 'gameday_save')
    ));
    if (!hasPending) refreshFromCloud({ silent: true });
  }
});

async function bootstrap() {
  const hashParams = parseHashParams();
  if (hashParams.tab && TABS.some((t) => t.id === hashParams.tab)) {
    state.activeTab = hashParams.tab;
  }
  pendingHashTeam = hashParams.team || '';
  pendingHashSession = hashParams.session || '';

  let access = null;
  if (state.online) {
    access = await resolveAccessSession({
      hashToken: hashParams.token || '',
      hashShare: hashParams.share || ''
    });
  }

  // Offline Grace Mode: reuse last verified Owner/Coach access snapshot when offline or unreachable.
  if (!access || (access.status !== 'ready' && isNetworkFailureMessage(access.errorMessage))) {
    const cachedAccess = await loadFieldSnapshot('access');
    if (cachedAccess?.status === 'ready' && (cachedAccess.role === 'owner' || cachedAccess.role === 'coach')) {
      access = cachedAccess;
      state.offlineBoot = true;
    } else if (!access) {
      access = {
        status: 'auth_required',
        backendMode: 'hardened',
        source: 'none',
        role: 'none',
        user: null,
        tokenInfo: null,
        hasOwnerSession: false,
        errorMessage: 'Offline with no cached coach session. Connect online once and sign in to enable offline Field Mode.'
      };
    }
  }

  state.access = access;
  setCurrentAccess(access);

  if (access.status !== 'ready') {
    initializedShell = false;
    authUi.renderGate(root, access);
    const backRow = document.createElement('div');
    backRow.style.cssText = 'text-align:center; margin-top: 12px;';
    const backLink = document.createElement('a');
    backLink.className = 'btn';
    backLink.href = getBackToStudioHref();
    backLink.textContent = '← Back to Studio';
    backRow.appendChild(backLink);
    root.querySelector('.auth-card')?.appendChild(backRow);
    return;
  }

  if (access.role === 'player') {
    initializedShell = false;
    renderRestrictedPlayer();
    return;
  }

  await loadDataForField();
  renderShell();
  if (state.online && state.outbox.length > 0) {
    runSyncNow({ silent: true });
  }
}

authUi = createAuthUi({
  onAuthSuccess: () => {
    state.offlineBoot = false;
    bootstrap();
  },
  onSignOut: async () => {
    await clearOfflineFieldData();
    await signOut();
    window.location.reload();
  },
  onRetry: () => bootstrap(),
  onToast: showToast
});

window.addEventListener('online', () => {
  state.online = true;
  state.offlineBoot = false;
  updateHeaderStatus();
  if (initializedShell) {
    showToast('Back online — syncing queued items...');
    runSyncNow({ silent: false });
  } else {
    bootstrap();
  }
});

window.addEventListener('offline', () => {
  state.online = false;
  updateHeaderStatus();
  if (initializedShell) renderActivePanel();
  showToast('Offline mode active');
});

window.addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  state.installPrompt = ev;
  updateHeaderStatus();
});

window.addEventListener('appinstalled', () => {
  state.installPrompt = null;
  updateHeaderStatus();
  showToast('Field Mode installed');
});

subscribeAuthChanges((event) => {
  if (event === 'SIGNED_IN' && !initializedShell) {
    state.offlineBoot = false;
    bootstrap();
  }
});

registerServiceWorker();
bootstrap();
