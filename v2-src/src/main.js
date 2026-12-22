import './styles/studio.css';
import { getLocalItem, setLocalItem } from './config.js';
import {
  fetchDirectoryIndex,
  fetchPlayerWorkspace,
  fetchClipFrames,
  fetchPlayerRecentMatches,
  fetchModelClips,
  saveSessionComments
} from './data/supabaseClient.js';
import { renderTopBar } from './ui/topBar.js';
import { renderCoachBrief } from './ui/coachBrief.js';
import { createVideoWorkbench } from './ui/videoWorkbench.js';
import { createSplitView } from './ui/splitView.js';
import { createIdealLibrary } from './ui/idealLibrary.js';
import { createCommandPalette } from './ui/commandPalette.js';

const app = document.getElementById('app');

const topMount = document.createElement('div');
const shell = document.createElement('main');
shell.className = 'shell';
const briefMount = document.createElement('div');
const workbenchMount = document.createElement('div');
const splitMount = document.createElement('div');
const idealMount = document.createElement('div');
shell.append(briefMount, workbenchMount, splitMount, idealMount);

const toastEl = document.createElement('div');
toastEl.className = 'toast';
app.append(topMount, shell, toastEl);

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
}

const state = {
  activeView: 'studio', // 'studio' | 'split' | 'ideal'
  players: [],
  selectedPlayer: '',
  discipline: 'all',
  selectedDate: 'all',
  availableDates: [],
  workspace: null,
  filteredClips: [],
  activeClipId: '',
  modelClips: [],
  loadingModels: false,
  matchStats: null,
  briefCollapsed: getLocalItem('brief_collapsed', '0') === '1',
  expandDrills: false,
  expandFocus: false,
  expandMatches: false,
  expandSummary: false,
  expandSessionNotes: false,
  selectedNotesDate: '',
  selectedSummarySessionId: '',
  statsSeason: 'latest',
  loadingIndex: true,
  loadingWorkspace: false,
  loadingMatches: false,
  syncError: ''
};

let pendingJumpTimestamp = '';
let cachedActiveFrames = [];

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  const params = new URLSearchParams(raw);
  return {
    view: params.get('view') || '',
    player: params.get('player') || '',
    clip: params.get('clip') || ''
  };
}

function updateHash() {
  const params = new URLSearchParams();
  if (state.activeView && state.activeView !== 'studio') params.set('view', state.activeView);
  if (state.selectedPlayer) params.set('player', state.selectedPlayer);
  if (state.activeClipId) params.set('clip', state.activeClipId);
  const str = params.toString();
  if (str) window.history.replaceState(null, '', `#${str}`);
}

function recomputeFilters() {
  const allClips = state.workspace?.clips || [];
  const disciplineClips = allClips.filter((c) => state.discipline === 'all' || c.role === state.discipline);
  const dates = Array.from(new Set(disciplineClips.map((c) => c.dateKey).filter((d) => d && d !== 'unknown')))
    .sort((a, b) => b.localeCompare(a));
  state.availableDates = dates;
  if (state.selectedDate !== 'all' && !dates.includes(state.selectedDate)) {
    state.selectedDate = 'all';
  }
  state.filteredClips = disciplineClips.filter((c) => {
    if (state.selectedDate !== 'all' && c.dateKey !== state.selectedDate) return false;
    return true;
  });
  if (!state.filteredClips.some((c) => c.id === state.activeClipId)) {
    state.activeClipId = state.filteredClips[0]?.id || '';
  }
}

function syncViewVisibility() {
  const isStudio = state.activeView === 'studio';
  const isSplit = state.activeView === 'split';
  const isIdeal = state.activeView === 'ideal';

  briefMount.style.display = isStudio ? '' : 'none';
  workbenchMount.style.display = isStudio ? '' : 'none';
  splitMount.style.display = isSplit ? '' : 'none';
  idealMount.style.display = isIdeal ? '' : 'none';

  if (!isStudio) workbench.pause?.();
  if (!isSplit) splitView.pause?.();
  if (!isIdeal) idealLibrary.pause?.();
}

const workbench = createVideoWorkbench(workbenchMount, {
  onToast: showToast,
  onCompareSplit: (leftClipId, rightClipId) => {
    openSplitView(leftClipId, rightClipId);
  },
  onCorrectionSaved: (clipId, updatedReport) => {
    const clip = (state.workspace?.clips || []).find((c) => c.id === clipId);
    if (clip) {
      clip.report = updatedReport;
      clip.footwork = updatedReport.footwork && updatedReport.footwork !== 'n/a' ? updatedReport.footwork : '';
      clip.cameraAngle = String(updatedReport.cameraAngle || '');
      clip.hasCorrection = true;
    }
    recomputeFilters();
    renderChromeAndBrief();
    const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
    if (active && active.id === clipId) {
      workbench.setClip({ clip: active, frames: cachedActiveFrames, modelClips: state.modelClips, loadingFrames: false });
    }
  },
  onCommentsSaved: (clipId, updatedReport) => {
    const clip = (state.workspace?.clips || []).find((c) => c.id === clipId);
    if (clip) {
      clip.report = updatedReport;
      clip.commentCount = Array.isArray(updatedReport._comments) ? updatedReport._comments.length : 0;
    }
    renderChromeAndBrief();
    const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
    if (active && active.id === clipId) {
      workbench.setClip({ clip: active, frames: cachedActiveFrames, modelClips: state.modelClips, loadingFrames: false });
    }
  }
});

const splitView = createSplitView(splitMount, {
  fetchFrames: fetchClipFrames,
  onLeftClipChange: (clipId) => {
    if (!clipId) return;
    state.activeClipId = clipId;
    updateHash();
    renderCoachBrief(briefMount, state, handlers);
    loadActiveClipFrames(clipId);
  },
  onBackToStudio: () => handlers.onSelectView('studio'),
  onToast: showToast
});

const idealLibrary = createIdealLibrary(idealMount, {
  fetchFrames: fetchClipFrames,
  onCompareInSplit: (modelClipId) => {
    openSplitView(state.activeClipId, modelClipId);
  },
  onModelClipsMutated: (nextList) => {
    state.modelClips = Array.isArray(nextList) ? nextList : [];
    renderTopBar(topMount, state, handlers);
    const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
    if (active) {
      workbench.setClip({ clip: active, frames: cachedActiveFrames, modelClips: state.modelClips, loadingFrames: false });
    }
  },
  onToast: showToast
});

function openSplitView(leftClipId = '', rightClipId = '') {
  state.activeView = 'split';
  syncViewVisibility();
  updateHash();
  renderTopBar(topMount, state, handlers);
  splitView.setContext({ state, leftClipId: leftClipId || state.activeClipId, rightClipId });
}

async function loadActiveClipFrames(clipId, jumpTimestamp = '') {
  const clip = state.filteredClips.find((c) => c.id === clipId) || null;
  if (!clip) {
    cachedActiveFrames = [];
    workbench.setClip({ clip: null, frames: [], modelClips: state.modelClips, loadingFrames: false });
    return;
  }
  cachedActiveFrames = [];
  workbench.setClip({ clip, frames: [], modelClips: state.modelClips, loadingFrames: true });
  try {
    const frames = await fetchClipFrames(clip.id);
    if (state.activeClipId !== clip.id) return;
    cachedActiveFrames = frames;
    workbench.setClip({ clip, frames, modelClips: state.modelClips, loadingFrames: false, jumpTimestamp });
  } catch (err) {
    if (state.activeClipId !== clip.id) return;
    workbench.setClip({ clip, frames: [], modelClips: state.modelClips, loadingFrames: false });
    showToast(`Could not load clip frames: ${err.message}`);
  }
}

const handlers = {
  onSelectView: (view) => {
    const next = ['studio', 'split', 'ideal'].includes(view) ? view : 'studio';
    state.activeView = next;
    syncViewVisibility();
    updateHash();
    renderTopBar(topMount, state, handlers);
    if (next === 'split') {
      splitView.setContext({ state, leftClipId: state.activeClipId });
    } else if (next === 'ideal') {
      idealLibrary.setModelClips(state.modelClips);
    }
  },
  onCompareInSplit: (leftClipId, rightClipId) => {
    openSplitView(leftClipId, rightClipId);
  },
  onSelectPlayer: async (name) => {
    if (!name || name === state.selectedPlayer) return;
    state.selectedPlayer = name;
    state.selectedDate = 'all';
    state.activeClipId = '';
    state.expandDrills = false;
    state.expandFocus = false;
    state.expandMatches = false;
    state.expandSummary = false;
    state.expandSessionNotes = false;
    state.selectedNotesDate = '';
    state.selectedSummarySessionId = '';
    state.statsSeason = 'latest';
    setLocalItem('last_player', name);
    updateHash();
    await loadPlayerData(name);
  },
  onSelectDiscipline: (disc) => {
    state.discipline = disc;
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    loadActiveClipFrames(state.activeClipId);
    if (state.activeView === 'split') splitView.setContext({ state, leftClipId: state.activeClipId });
  },
  onSelectDate: (dk) => {
    state.selectedDate = dk;
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    loadActiveClipFrames(state.activeClipId);
    if (state.activeView === 'split') splitView.setContext({ state, leftClipId: state.activeClipId });
  },
  onSelectClip: (clipId) => {
    if (!clipId) return;
    const clip = (state.workspace?.clips || []).find((c) => c.id === clipId);
    if (clip && state.discipline !== 'all' && clip.role !== state.discipline) {
      state.discipline = 'all';
    }
    if (clip && state.selectedDate !== 'all' && clip.dateKey !== state.selectedDate) {
      state.selectedDate = 'all';
    }
    state.activeClipId = clipId;
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    const ts = pendingJumpTimestamp;
    pendingJumpTimestamp = '';
    loadActiveClipFrames(clipId, ts);
  },
  onJumpToClip: (clipId, timestamp) => {
    pendingJumpTimestamp = timestamp || '';
    state.activeView = 'studio';
    syncViewVisibility();
    handlers.onSelectClip(clipId);
    workbenchMount.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  onRefresh: async () => {
    await bootstrap(true);
    showToast('Synced with Supabase');
  },
  onOpenPalette: () => palette.open(),
  onToggleBrief: () => {
    state.briefCollapsed = !state.briefCollapsed;
    setLocalItem('brief_collapsed', state.briefCollapsed ? '1' : '0');
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleDrills: () => {
    state.expandDrills = !state.expandDrills;
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleFocus: () => {
    state.expandFocus = !state.expandFocus;
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleMatches: () => {
    state.expandMatches = !state.expandMatches;
    renderCoachBrief(briefMount, state, handlers);
  },
  onSelectStatsSeason: (season) => {
    state.statsSeason = season || 'latest';
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleSummary: () => {
    state.expandSummary = !state.expandSummary;
    renderCoachBrief(briefMount, state, handlers);
  },
  onSelectSummarySession: (sessionId) => {
    state.selectedSummarySessionId = sessionId || '';
    state.expandSummary = true;
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleSessionNotes: () => {
    state.expandSessionNotes = !state.expandSessionNotes;
    renderCoachBrief(briefMount, state, handlers);
  },
  onSelectNotesDate: (dk) => {
    state.selectedNotesDate = dk || '';
    renderCoachBrief(briefMount, state, handlers);
  },
  onSaveSessionComments: async (dateKey, existingRec, nextComments) => {
    try {
      const updated = await saveSessionComments(state.selectedPlayer, dateKey, existingRec, nextComments);
      if (!state.workspace) return;
      const list = Array.isArray(state.workspace.coachingSessions) ? [...state.workspace.coachingSessions] : [];
      const idx = list.findIndex((s) => s.id === updated.id || (s.sessionMeta?.dateKey || s.dateKey) === dateKey);
      if (idx >= 0) list[idx] = updated;
      else list.unshift(updated);
      state.workspace.coachingSessions = list;
      renderCoachBrief(briefMount, state, handlers);
      showToast('Session comment saved');
    } catch (err) {
      showToast(`Failed to save session comment: ${err.message}`);
      throw err;
    }
  },
  onCopyText: async (text, label = 'Copied') => {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      showToast(label);
    } catch {
      showToast('Could not copy to clipboard');
    }
  }
};

const palette = createCommandPalette({
  getState: () => state,
  handlers
});

function renderChromeAndBrief() {
  renderTopBar(topMount, state, handlers);
  renderCoachBrief(briefMount, state, handlers);
}

async function loadPlayerData(playerName, preferredClipId = '') {
  state.loadingWorkspace = true;
  state.loadingMatches = true;
  state.syncError = '';
  renderChromeAndBrief();

  const [wsRes, matchRes] = await Promise.allSettled([
    fetchPlayerWorkspace(playerName),
    fetchPlayerRecentMatches(playerName)
  ]);

  if (state.selectedPlayer !== playerName) return;

  if (wsRes.status === 'fulfilled') {
    state.workspace = wsRes.value;
  } else {
    state.syncError = wsRes.reason?.message || 'Workspace load failed';
    state.workspace = { profile: null, trainingPlan: [], coachingSessions: [], clips: [], modelClipCount: 0 };
    showToast(`Failed to load ${playerName}: ${state.syncError}`);
  }
  state.loadingWorkspace = false;

  if (matchRes.status === 'fulfilled') {
    state.matchStats = matchRes.value;
  } else {
    state.matchStats = { matches: [], error: matchRes.reason?.message || 'Unavailable' };
  }
  state.loadingMatches = false;

  recomputeFilters();
  if (preferredClipId && state.filteredClips.some((c) => c.id === preferredClipId)) {
    state.activeClipId = preferredClipId;
  }
  updateHash();
  renderChromeAndBrief();
  await loadActiveClipFrames(state.activeClipId);
  if (state.activeView === 'split') {
    splitView.setContext({ state, leftClipId: state.activeClipId });
  }
}

async function bootstrap(isRefresh = false) {
  state.loadingIndex = true;
  state.loadingModels = true;
  state.syncError = '';
  syncViewVisibility();
  renderChromeAndBrief();

  const [dirRes, modelsRes] = await Promise.allSettled([
    fetchDirectoryIndex(),
    fetchModelClips()
  ]);

  if (modelsRes.status === 'fulfilled') {
    state.modelClips = modelsRes.value;
  }
  state.loadingModels = false;

  if (dirRes.status === 'rejected') {
    state.loadingIndex = false;
    state.syncError = dirRes.reason?.message || 'Supabase connection failed';
    renderChromeAndBrief();
    showToast(`Supabase error: ${state.syncError}`);
    return;
  }

  const { players } = dirRes.value;
  state.players = players;
  state.loadingIndex = false;

  const hash = parseHash();
  if (!isRefresh && ['studio', 'split', 'ideal'].includes(hash.view)) {
    state.activeView = hash.view;
  }
  syncViewVisibility();

  const savedPlayer = getLocalItem('last_player', '');
  let target = state.selectedPlayer;
  if (!isRefresh) {
    if (hash.player && players.some((p) => p.name === hash.player)) target = hash.player;
    else if (savedPlayer && players.some((p) => p.name === savedPlayer)) target = savedPlayer;
  }
  if (!target || !players.some((p) => p.name === target)) {
    target = players[0]?.name || '';
  }
  state.selectedPlayer = target;

  if (state.activeView === 'ideal') {
    await idealLibrary.setModelClips(state.modelClips);
  }
  if (target) {
    setLocalItem('last_player', target);
    await loadPlayerData(target, isRefresh ? state.activeClipId : hash.clip);
  } else {
    renderChromeAndBrief();
    workbench.setClip({ clip: null, frames: [], modelClips: state.modelClips, loadingFrames: false });
  }
}

bootstrap(false);
