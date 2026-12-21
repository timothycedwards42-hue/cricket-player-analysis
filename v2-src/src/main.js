import './styles/studio.css';
import { getLocalItem, setLocalItem } from './config.js';
import {
  fetchDirectoryIndex,
  fetchPlayerWorkspace,
  fetchClipFrames,
  fetchPlayerRecentMatches
} from './data/supabaseClient.js';
import { renderTopBar } from './ui/topBar.js';
import { renderCoachBrief } from './ui/coachBrief.js';
import { createVideoWorkbench } from './ui/videoWorkbench.js';
import { createCommandPalette } from './ui/commandPalette.js';

const app = document.getElementById('app');

const topMount = document.createElement('div');
const shell = document.createElement('main');
shell.className = 'shell';
const briefMount = document.createElement('div');
const workbenchMount = document.createElement('div');
shell.append(briefMount, workbenchMount);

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
  players: [],
  selectedPlayer: '',
  discipline: 'all',
  selectedDate: 'all',
  availableDates: [],
  workspace: null,
  filteredClips: [],
  activeClipId: '',
  matchStats: null,
  briefCollapsed: getLocalItem('brief_collapsed', '0') === '1',
  expandDrills: false,
  expandFocus: false,
  expandMatches: false,
  expandSummary: false,
  selectedSummarySessionId: '',
  statsSeason: 'latest',
  loadingIndex: true,
  loadingWorkspace: false,
  loadingMatches: false,
  syncError: ''
};

let pendingJumpTimestamp = '';

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  const params = new URLSearchParams(raw);
  return {
    player: params.get('player') || '',
    clip: params.get('clip') || ''
  };
}

function updateHash() {
  const params = new URLSearchParams();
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

const workbench = createVideoWorkbench(workbenchMount, {
  onToast: showToast,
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
      workbench.setClip({ clip: active, frames: cachedActiveFrames, loadingFrames: false });
    }
  }
});

let cachedActiveFrames = [];

async function loadActiveClipFrames(clipId, jumpTimestamp = '') {
  const clip = state.filteredClips.find((c) => c.id === clipId) || null;
  if (!clip) {
    cachedActiveFrames = [];
    workbench.setClip({ clip: null, frames: [], loadingFrames: false });
    return;
  }
  cachedActiveFrames = [];
  workbench.setClip({ clip, frames: [], loadingFrames: true });
  try {
    const frames = await fetchClipFrames(clip.id);
    if (state.activeClipId !== clip.id) return; // stale fetch
    cachedActiveFrames = frames;
    workbench.setClip({ clip, frames, loadingFrames: false, jumpTimestamp });
  } catch (err) {
    if (state.activeClipId !== clip.id) return;
    workbench.setClip({ clip, frames: [], loadingFrames: false });
    showToast(`Could not load clip frames: ${err.message}`);
  }
}

const handlers = {
  onSelectPlayer: async (name) => {
    if (!name || name === state.selectedPlayer) return;
    state.selectedPlayer = name;
    state.selectedDate = 'all';
    state.activeClipId = '';
    state.expandDrills = false;
    state.expandFocus = false;
    state.expandMatches = false;
    state.expandSummary = false;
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
  },
  onSelectDate: (dk) => {
    state.selectedDate = dk;
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    loadActiveClipFrames(state.activeClipId);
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
}

async function bootstrap(isRefresh = false) {
  state.loadingIndex = true;
  state.syncError = '';
  renderChromeAndBrief();
  try {
    const { players } = await fetchDirectoryIndex();
    state.players = players;
    state.loadingIndex = false;

    const hash = parseHash();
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
    if (target) {
      setLocalItem('last_player', target);
      await loadPlayerData(target, isRefresh ? state.activeClipId : hash.clip);
    } else {
      renderChromeAndBrief();
      workbench.setClip({ clip: null, frames: [], loadingFrames: false });
    }
  } catch (err) {
    state.loadingIndex = false;
    state.syncError = err.message || 'Supabase connection failed';
    renderChromeAndBrief();
    showToast(`Supabase error: ${state.syncError}`);
  }
}

bootstrap(false);
