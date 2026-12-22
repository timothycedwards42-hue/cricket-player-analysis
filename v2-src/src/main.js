import './styles/studio.css';
import { getLocalItem, setLocalItem } from './config.js';
import {
  fetchDirectoryIndex,
  fetchPlayerWorkspace,
  fetchClipFrames,
  fetchPlayerRecentMatches,
  fetchModelClips,
  saveSessionComments,
  saveClipAiReport,
  saveSessionAiSummary
} from './data/supabaseClient.js';
import {
  analyzeSingleClip,
  generateSessionSummary,
  hasGeminiApiKey
} from './data/aiAnalysis.js';
import { renderTopBar } from './ui/topBar.js';
import { renderLiveBar } from './ui/liveBar.js';
import { renderCoachBrief } from './ui/coachBrief.js';
import { createVideoWorkbench } from './ui/videoWorkbench.js';
import { createSplitView } from './ui/splitView.js';
import { createIdealLibrary } from './ui/idealLibrary.js';
import { createCaptureView } from './ui/captureView.js';
import { createCommandPalette } from './ui/commandPalette.js';
import { createAiSettingsDialog } from './ui/aiSettingsDialog.js';
import { createLiveSession } from './data/liveSession.js';
import {
  gatherSessionMessageContext,
  buildDraftMessage,
  generateAiPlayerMessage
} from './data/playerMessage.js';

const app = document.getElementById('app');

const topMount = document.createElement('div');
const liveMount = document.createElement('div');
const shell = document.createElement('main');
shell.className = 'shell';
const briefMount = document.createElement('div');
const workbenchMount = document.createElement('div');
const splitMount = document.createElement('div');
const idealMount = document.createElement('div');
const captureMount = document.createElement('div');
shell.append(briefMount, workbenchMount, splitMount, idealMount, captureMount);

const toastEl = document.createElement('div');
toastEl.className = 'toast';
app.append(topMount, liveMount, shell, toastEl);

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
}

const state = {
  activeView: 'studio', // 'studio' | 'split' | 'capture' | 'ideal'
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
  selectedSummaryDate: '',
  aiBusyClipId: '',
  aiClipStatus: '',
  aiSessionBusy: false,
  aiSessionStatus: '',
  batchAutoSummary: true,
  batchAi: {
    active: false,
    stopRequested: false,
    current: 0,
    total: 0,
    currentClipId: '',
    status: '',
    done: 0,
    failed: 0
  },
  hasAiKey: hasGeminiApiKey(),
  expandSessionNotes: false,
  selectedNotesDate: '',
  expandPlayerMessage: false,
  playerMessageStyle: 'short',
  playerMessageDate: '',
  playerMessageDraft: '',
  playerMessageBusy: false,
  selectedSummarySessionId: '',
  statsSeason: 'latest',
  loadingIndex: true,
  loadingWorkspace: false,
  loadingMatches: false,
  syncError: '',
  live: {
    active: false,
    roomCode: '',
    role: 'viewer',
    connected: false,
    peers: [],
    coControl: false,
    laserMode: false,
    voiceActive: false,
    voiceMuted: false,
    voiceStatus: 'off'
  }
};

let pendingJumpTimestamp = '';
let cachedActiveFrames = [];
let applyingRemoteNav = false;

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  const params = new URLSearchParams(raw);
  return {
    view: params.get('view') || '',
    player: params.get('player') || '',
    clip: params.get('clip') || '',
    room: params.get('room') || ''
  };
}

function updateHash() {
  const params = new URLSearchParams();
  if (state.activeView && state.activeView !== 'studio') params.set('view', state.activeView);
  if (state.selectedPlayer) params.set('player', state.selectedPlayer);
  if (state.activeClipId) params.set('clip', state.activeClipId);
  if (state.live.active && state.live.roomCode) params.set('room', state.live.roomCode);
  const str = params.toString();
  window.history.replaceState(null, '', str ? `#${str}` : window.location.pathname + window.location.search);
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
  const isCapture = state.activeView === 'capture';
  const isIdeal = state.activeView === 'ideal';

  briefMount.style.display = isStudio ? '' : 'none';
  workbenchMount.style.display = isStudio ? '' : 'none';
  splitMount.style.display = isSplit ? '' : 'none';
  captureMount.style.display = isCapture ? '' : 'none';
  idealMount.style.display = isIdeal ? '' : 'none';

  if (!isStudio) workbench.pause?.();
  if (!isSplit) splitView.pause?.();
  if (!isCapture) captureView.pause?.();
  if (!isIdeal) idealLibrary.pause?.();
}

const workbench = createVideoWorkbench(workbenchMount, {
  onToast: showToast,
  getPlayers: () => state.players,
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
  },
  onFrameFlagsSaved: (clipId, updatedReport) => {
    const clip = (state.workspace?.clips || []).find((c) => c.id === clipId);
    if (clip) {
      clip.report = updatedReport;
    }
    const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
    if (active && active.id === clipId) {
      workbench.setClip({ clip: active, frames: cachedActiveFrames, modelClips: state.modelClips, loadingFrames: false });
    }
  },
  onClipMetaSaved: (clipId, updated) => {
    const clips = state.workspace?.clips || [];
    const idx = clips.findIndex((c) => c.id === clipId);
    if (idx < 0) return;
    const clip = clips[idx];
    if (updated.playerName !== state.selectedPlayer) {
      clips.splice(idx, 1);
      const curPlayer = state.players.find((p) => p.name === state.selectedPlayer);
      if (curPlayer) curPlayer.clipCount = Math.max(0, (curPlayer.clipCount || 0) - 1);
      const targetPlayer = state.players.find((p) => p.name.toLowerCase() === updated.playerName.toLowerCase());
      if (targetPlayer) {
        targetPlayer.clipCount = (targetPlayer.clipCount || 0) + 1;
      } else {
        state.players.push({ name: updated.playerName, clipCount: 1, lastSavedAt: clip.savedAt || new Date().toISOString() });
      }
      state.players.sort((a, b) => (b.clipCount !== a.clipCount ? b.clipCount - a.clipCount : a.name.localeCompare(b.name)));
      cachedActiveFrames = [];
      recomputeFilters();
      renderChromeAndBrief();
      captureView.setContext({ state });
      loadActiveClipFrames(state.activeClipId);
      return;
    }

    clip.role = updated.role;
    clip.dateKey = updated.dateKey;
    clip.fileStamp = updated.fileStamp;
    clip.sessionTag = updated.sessionTag;
    clip.report = updated.report;
    clip.clipType = String(updated.report?.clipType || updated.sessionTag || '').trim();
    if (state.discipline !== 'all' && state.discipline !== clip.role) {
      state.discipline = 'all';
    }
    if (state.selectedDate !== 'all' && state.selectedDate !== clip.dateKey) {
      state.selectedDate = 'all';
    }
    recomputeFilters();
    renderChromeAndBrief();
    workbench.setClip({ clip, frames: cachedActiveFrames, modelClips: state.modelClips, loadingFrames: false });
  },
  onClipDeleted: (clipId) => {
    const clips = state.workspace?.clips || [];
    const idx = clips.findIndex((c) => c.id === clipId);
    if (idx >= 0) clips.splice(idx, 1);
    const curPlayer = state.players.find((p) => p.name === state.selectedPlayer);
    if (curPlayer) curPlayer.clipCount = Math.max(0, (curPlayer.clipCount || 0) - 1);
    if (state.activeClipId === clipId) {
      cachedActiveFrames = [];
    }
    recomputeFilters();
    renderChromeAndBrief();
    captureView.setContext({ state });
    loadActiveClipFrames(state.activeClipId);
    showToast('Clip deleted');
  },
  onRunClipAI: async (clip, frames) => {
    await runSingleClipAi(clip, frames);
  },
  onLiveFrame: (data) => {
    if (!applyingRemoteNav && liveSession.canControl()) liveSession.sendStudioFrame(data);
  },
  onLiveDraw: (data, immediate) => {
    if (!applyingRemoteNav && liveSession.canControl()) liveSession.sendStudioDraw(data, immediate);
  },
  onLiveLaser: (data) => {
    if (state.live.active) liveSession.sendLaser(data);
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
  onLiveSplitChange: (splitState, immediate) => {
    if (!applyingRemoteNav && liveSession.canControl()) liveSession.sendSplitSync(splitState, immediate);
  },
  onLiveLaser: (data) => {
    if (state.live.active) liveSession.sendLaser(data);
  },
  onToast: showToast
});

function buildFullSnapshot() {
  return {
    view: state.activeView,
    player: state.selectedPlayer,
    discipline: state.discipline,
    date: state.selectedDate,
    activeClipId: state.activeClipId,
    studio: workbench.getLiveState(),
    split: splitView.getLiveState(),
    coControl: state.live.coControl
  };
}

function broadcastSnapshotIfHost() {
  if (!applyingRemoteNav && liveSession.canControl()) {
    liveSession.sendSnapshot(buildFullSnapshot());
  }
}

const liveSession = createLiveSession({
  onStatusChange: (status) => {
    state.live = status;
    renderTopBar(topMount, state, handlers);
    renderLiveBar(liveMount, status, handlers);
    workbench.setLaserMode(status.laserMode);
    splitView.setLaserMode(status.laserMode);
  },
  onSyncRequest: () => {
    liveSession.sendSnapshot(buildFullSnapshot());
  },
  onStateSnapshot: async (snap) => {
    if (!snap) return;
    applyingRemoteNav = true;
    try {
      if (snap.player && snap.player !== state.selectedPlayer && state.players.some((p) => p.name === snap.player)) {
        state.selectedPlayer = snap.player;
        state.selectedDate = snap.date || 'all';
        state.discipline = snap.discipline || 'all';
        await loadPlayerData(snap.player, snap.activeClipId || '');
      } else {
        if (snap.discipline) state.discipline = snap.discipline;
        if (snap.date) state.selectedDate = snap.date;
        recomputeFilters();
        if (snap.activeClipId && snap.activeClipId !== state.activeClipId) {
          state.activeClipId = snap.activeClipId;
          await loadActiveClipFrames(snap.activeClipId);
        }
      }
      if (snap.view && ['studio', 'split', 'ideal'].includes(snap.view)) {
        state.activeView = snap.view;
      }
      syncViewVisibility();
      updateHash();
      renderChromeAndBrief();
      if (state.activeView === 'studio' && snap.studio) {
        workbench.applyRemoteFrame({ frameIdx: snap.studio.frameIdx, zoom: snap.studio.zoom });
        if (Array.isArray(snap.studio.drawings)) {
          workbench.applyRemoteDrawings({ drawings: snap.studio.drawings, draftShape: null });
        }
      } else if (state.activeView === 'split') {
        splitView.setContext({ state, leftClipId: snap.split?.leftId || state.activeClipId, rightClipId: snap.split?.rightId || '' });
        if (snap.split) splitView.applyRemoteState(snap.split);
      }
    } finally {
      applyingRemoteNav = false;
    }
  },
  onStudioFrame: async (data) => {
    applyingRemoteNav = true;
    try {
      if (state.activeView !== 'studio') {
        state.activeView = 'studio';
        syncViewVisibility();
        renderTopBar(topMount, state, handlers);
      }
      if (data.clipId && data.clipId !== state.activeClipId) {
        state.activeClipId = data.clipId;
        recomputeFilters();
        renderChromeAndBrief();
        await loadActiveClipFrames(data.clipId);
      }
      workbench.applyRemoteFrame(data);
    } finally {
      applyingRemoteNav = false;
    }
  },
  onStudioDraw: (data) => {
    if (!data.clipId || data.clipId === state.activeClipId) {
      workbench.applyRemoteDrawings(data);
    }
  },
  onSplitSync: (data) => {
    applyingRemoteNav = true;
    try {
      if (state.activeView !== 'split') {
        state.activeView = 'split';
        syncViewVisibility();
        renderTopBar(topMount, state, handlers);
        splitView.setContext({ state, leftClipId: data.splitState?.leftId || state.activeClipId, rightClipId: data.splitState?.rightId || '' });
      }
      splitView.applyRemoteState(data.splitState);
    } finally {
      applyingRemoteNav = false;
    }
  },
  onLaser: (data) => {
    if (data.surface === 'studio') workbench.setRemoteLaser(data);
    else splitView.setRemoteLaser(data);
  },
  onRoomEnded: () => {
    workbench.setRemoteLaser(null);
    splitView.setRemoteLaser(null);
    updateHash();
    showToast('Live session ended by host');
  },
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

async function runSingleClipAi(clip, frames) {
  if (!clip) return;
  if (!hasGeminiApiKey()) {
    aiSettings.open();
    showToast('Add your Gemini API key to run AI analysis');
    return;
  }
  if (!Array.isArray(frames) || !frames.length) {
    showToast('This clip has no frames available to analyze.');
    return;
  }
  state.aiBusyClipId = clip.id;
  state.aiClipStatus = 'Analyzing...';
  workbench.setAiBusy(true, state.aiClipStatus);
  renderCoachBrief(briefMount, state, handlers);
  try {
    const aiReport = await analyzeSingleClip({
      clip,
      frames,
      profile: state.workspace?.profile || null,
      workspaceClips: state.workspace?.clips || [],
      onStatus: (msg) => {
        state.aiClipStatus = msg;
        workbench.setAiBusy(true, msg);
      }
    });
    const updatedReport = await saveClipAiReport(clip.id, clip.report, aiReport);
    const target = (state.workspace?.clips || []).find((c) => c.id === clip.id);
    if (target) {
      target.report = updatedReport;
      target.hasAnalysis = true;
      target.rating = typeof updatedReport.overallRating === 'number' && Number.isFinite(updatedReport.overallRating)
        ? updatedReport.overallRating
        : null;
      if (updatedReport.clipType) target.clipType = String(updatedReport.clipType).trim();
      target.footwork = updatedReport.footwork && updatedReport.footwork !== 'n/a' ? String(updatedReport.footwork) : '';
      target.cameraAngle = String(updatedReport.cameraAngle || '').trim();
    }
    recomputeFilters();
    renderChromeAndBrief();
    const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
    if (active && active.id === clip.id) {
      workbench.setClip({ clip: active, frames: cachedActiveFrames, modelClips: state.modelClips, loadingFrames: false });
    }
    showToast('AI analysis saved to Supabase');
  } catch (err) {
    if (err?.code === 'MISSING_API_KEY') aiSettings.open();
    showToast(`AI analysis failed: ${err.message}`);
  } finally {
    state.aiBusyClipId = '';
    state.aiClipStatus = '';
    workbench.setAiBusy(false, '');
    renderCoachBrief(briefMount, state, handlers);
  }
}

const captureView = createCaptureView(captureMount, {
  onClipSaved: async (clip, frames, { runAi = false, silent = false } = {}) => {
    const existingPlayer = state.players.find(
      (p) => p.name.toLowerCase() === String(clip.playerName || '').toLowerCase()
    );
    if (existingPlayer) {
      existingPlayer.clipCount += 1;
      existingPlayer.lastSavedAt = clip.savedAt;
    } else if (clip.playerName) {
      state.players.push({ name: clip.playerName, clipCount: 1, lastSavedAt: clip.savedAt });
      state.players.sort((a, b) => (b.clipCount !== a.clipCount ? b.clipCount - a.clipCount : a.name.localeCompare(b.name)));
    }

    const isCurrentPlayer = clip.playerName === state.selectedPlayer;
    if (isCurrentPlayer && state.workspace) {
      const list = Array.isArray(state.workspace.clips) ? state.workspace.clips : [];
      if (!list.some((c) => c.id === clip.id)) {
        list.unshift(clip);
        state.workspace.clips = list;
      }
      if (!silent || runAi) {
        if (state.discipline !== 'all' && state.discipline !== clip.role) state.discipline = 'all';
        if (state.selectedDate !== 'all' && state.selectedDate !== clip.dateKey) state.selectedDate = 'all';
        state.activeClipId = clip.id;
        cachedActiveFrames = frames.map((f, idx) => ({
          dataUrl: f.dataUrl,
          timestampSec: Number.isFinite(Number(f.timestampSec ?? f.time)) ? Number(f.timestampSec ?? f.time) : idx,
          label: f.label || `F${idx + 1}`,
          clipIndex: 1
        }));
      }
      recomputeFilters();
      renderChromeAndBrief();
      if (!silent || runAi) {
        workbench.setClip({ clip, frames: cachedActiveFrames, modelClips: state.modelClips, loadingFrames: false });
      }
    } else {
      renderTopBar(topMount, state, handlers);
    }

    if (runAi) {
      state.activeView = 'studio';
      syncViewVisibility();
      if (!isCurrentPlayer) {
        state.selectedPlayer = clip.playerName;
        state.selectedDate = 'all';
        state.discipline = 'all';
        setLocalItem('last_player', clip.playerName);
        await loadPlayerData(clip.playerName, clip.id);
      }
      updateHash();
      renderChromeAndBrief();
      const targetClip = (state.workspace?.clips || []).find((c) => c.id === clip.id) || clip;
      await runSingleClipAi(targetClip, cachedActiveFrames.length ? cachedActiveFrames : frames);
    }
  },
  onModelClipSaved: (modelClip) => {
    if (!modelClip) return;
    if (!state.modelClips.some((m) => m.id === modelClip.id)) {
      state.modelClips.unshift(modelClip);
    }
    renderTopBar(topMount, state, handlers);
    if (state.activeView === 'ideal') {
      idealLibrary.setModelClips(state.modelClips);
    }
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
  broadcastSnapshotIfHost();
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
    const next = ['studio', 'split', 'capture', 'ideal'].includes(view) ? view : 'studio';
    state.activeView = next;
    syncViewVisibility();
    updateHash();
    renderTopBar(topMount, state, handlers);
    if (next === 'split') {
      splitView.setContext({ state, leftClipId: state.activeClipId });
    } else if (next === 'capture') {
      captureView.setContext({ state });
    } else if (next === 'ideal') {
      idealLibrary.setModelClips(state.modelClips);
    }
    broadcastSnapshotIfHost();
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
    state.selectedSummaryDate = '';
    state.expandSessionNotes = false;
    state.selectedNotesDate = '';
    state.expandPlayerMessage = false;
    state.playerMessageDate = '';
    state.playerMessageDraft = '';
    state.playerMessageBusy = false;
    state.selectedSummarySessionId = '';
    state.statsSeason = 'latest';
    setLocalItem('last_player', name);
    updateHash();
    await loadPlayerData(name);
    broadcastSnapshotIfHost();
  },
  onSelectDiscipline: (disc) => {
    state.discipline = disc;
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    loadActiveClipFrames(state.activeClipId);
    if (state.activeView === 'split') splitView.setContext({ state, leftClipId: state.activeClipId });
    broadcastSnapshotIfHost();
  },
  onSelectDate: (dk) => {
    state.selectedDate = dk;
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    loadActiveClipFrames(state.activeClipId);
    if (state.activeView === 'split') splitView.setContext({ state, leftClipId: state.activeClipId });
    broadcastSnapshotIfHost();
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
    broadcastSnapshotIfHost();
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
    if (state.expandSummary && !state.selectedSummaryDate) {
      const activeClipDate = (state.workspace?.clips || []).find((c) => c.id === state.activeClipId)?.dateKey;
      state.selectedSummaryDate = state.selectedDate !== 'all'
        ? state.selectedDate
        : (activeClipDate && activeClipDate !== 'unknown' ? activeClipDate : (state.availableDates[0] || ''));
    }
    renderCoachBrief(briefMount, state, handlers);
  },
  onSelectSummaryDate: (dk) => {
    state.selectedSummaryDate = dk || '';
    state.expandSummary = true;
    renderCoachBrief(briefMount, state, handlers);
  },
  onSelectSummarySession: (sessionId) => {
    state.selectedSummarySessionId = sessionId || '';
    state.expandSummary = true;
    renderCoachBrief(briefMount, state, handlers);
  },
  onGenerateSessionSummary: async (dateKey) => {
    if (!hasGeminiApiKey()) {
      aiSettings.open();
      showToast('Add your Gemini API key to generate a Session Summary');
      return;
    }
    const cleanDate = dateKey || state.selectedDate || state.availableDates[0] || new Date().toISOString().slice(0, 10);
    state.aiSessionBusy = true;
    state.aiSessionStatus = 'Summarizing...';
    state.expandSummary = true;
    state.selectedSummaryDate = cleanDate;
    renderCoachBrief(briefMount, state, handlers);
    try {
      const existingRec = (state.workspace?.coachingSessions || []).find(
        (s) => (s.sessionMeta?.dateKey || s.dateKey) === cleanDate
      ) || null;
      const aiSummary = await generateSessionSummary({
        playerName: state.selectedPlayer,
        dateKey: cleanDate,
        sessionRec: existingRec,
        clips: state.workspace?.clips || [],
        profile: state.workspace?.profile || null,
        activeDrills: state.workspace?.trainingPlan || [],
        onStatus: (msg) => {
          state.aiSessionStatus = msg;
          renderCoachBrief(briefMount, state, handlers);
        }
      });
      const updated = await saveSessionAiSummary(state.selectedPlayer, cleanDate, existingRec, aiSummary);
      const list = Array.isArray(state.workspace?.coachingSessions) ? [...state.workspace.coachingSessions] : [];
      const idx = list.findIndex((s) => s.id === updated.id || (s.sessionMeta?.dateKey || s.dateKey) === cleanDate);
      if (idx >= 0) list[idx] = updated;
      else list.unshift(updated);
      if (state.workspace) state.workspace.coachingSessions = list;
      state.selectedSummarySessionId = updated.id;
      showToast(`Session Summary saved for ${cleanDate}`);
    } catch (err) {
      if (err?.code === 'MISSING_API_KEY') aiSettings.open();
      showToast(`Summary failed: ${err.message}`);
    } finally {
      state.aiSessionBusy = false;
      state.aiSessionStatus = '';
      renderCoachBrief(briefMount, state, handlers);
    }
  },
  onOpenAiSettings: () => aiSettings.open(),
  onToggleBatchAutoSummary: (val) => {
    state.batchAutoSummary = Boolean(val);
  },
  onStopBatchAI: () => {
    if (!state.batchAi.active) return;
    state.batchAi.stopRequested = true;
    state.batchAi.status = 'Stopping...';
    renderCoachBrief(briefMount, state, handlers);
  },
  onRunBatchAI: async (mode = 'unanalyzed') => {
    if (!hasGeminiApiKey()) {
      aiSettings.open();
      showToast('Add your Gemini API key to run batch AI');
      return;
    }
    if (state.batchAi.active || state.aiBusyClipId || state.aiSessionBusy) {
      showToast('Wait for the current AI task to finish first.');
      return;
    }
    const targets = state.filteredClips.filter((c) => !c.framesArchived && (mode === 'all' || !c.hasAnalysis));
    if (!targets.length) {
      showToast(mode === 'all' ? 'No clips with stored frames in this view.' : 'All clips in this view are already analyzed.');
      return;
    }
    if (mode === 'all' && (state.selectedDate === 'all' || targets.length > 15)) {
      const scopeDesc = state.selectedDate === 'all' ? 'across ALL DATES' : `for ${state.selectedDate}`;
      const ok = window.confirm(`Re-run AI analysis on ${targets.length} clips ${scopeDesc}? This will make ${targets.length} Gemini requests.`);
      if (!ok) return;
    }

    state.batchAi = {
      active: true,
      stopRequested: false,
      current: 0,
      total: targets.length,
      currentClipId: '',
      status: 'Starting...',
      done: 0,
      failed: 0
    };
    renderCoachBrief(briefMount, state, handlers);

    const touchedDates = new Set();
    let abortedForKey = false;

    for (let i = 0; i < targets.length; i++) {
      if (state.batchAi.stopRequested) break;
      const clip = targets[i];
      state.batchAi.current = i + 1;
      state.batchAi.currentClipId = clip.id;
      state.batchAi.status = 'Loading frames...';
      renderCoachBrief(briefMount, state, handlers);

      try {
        const frames = await fetchClipFrames(clip.id);
        if (!frames.length) {
          state.batchAi.failed += 1;
          continue;
        }
        if (state.batchAi.stopRequested) break;
        const aiReport = await analyzeSingleClip({
          clip,
          frames,
          profile: state.workspace?.profile || null,
          workspaceClips: state.workspace?.clips || [],
          onStatus: (msg) => {
            state.batchAi.status = msg;
            renderCoachBrief(briefMount, state, handlers);
          }
        });
        const updatedReport = await saveClipAiReport(clip.id, clip.report, aiReport);
        const wsClip = (state.workspace?.clips || []).find((c) => c.id === clip.id);
        if (wsClip) {
          wsClip.report = updatedReport;
          wsClip.hasAnalysis = true;
          wsClip.rating = typeof updatedReport.overallRating === 'number' && Number.isFinite(updatedReport.overallRating)
            ? updatedReport.overallRating
            : null;
          if (updatedReport.clipType) wsClip.clipType = String(updatedReport.clipType).trim();
          wsClip.footwork = updatedReport.footwork && updatedReport.footwork !== 'n/a' ? String(updatedReport.footwork) : '';
          wsClip.cameraAngle = String(updatedReport.cameraAngle || '').trim();
        }
        if (clip.dateKey && clip.dateKey !== 'unknown') touchedDates.add(clip.dateKey);
        state.batchAi.done += 1;

        if (clip.id === state.activeClipId && wsClip) {
          cachedActiveFrames = frames;
          workbench.setClip({ clip: wsClip, frames, modelClips: state.modelClips, loadingFrames: false });
        }
      } catch (err) {
        if (err?.code === 'MISSING_API_KEY') {
          abortedForKey = true;
          aiSettings.open();
          showToast('Add your Gemini API key to continue');
          break;
        }
        state.batchAi.failed += 1;
        console.warn(`Batch AI failed for ${clip.id}:`, err);
      }
    }

    const { done, failed, stopRequested } = state.batchAi;
    state.batchAi = {
      active: false,
      stopRequested: false,
      current: 0,
      total: 0,
      currentClipId: '',
      status: '',
      done: 0,
      failed: 0
    };
    recomputeFilters();
    renderChromeAndBrief();

    if (!abortedForKey) {
      const msg = stopRequested
        ? `Batch stopped: ${done} updated${failed ? `, ${failed} failed` : ''}`
        : `Batch complete: ${done} clip${done === 1 ? '' : 's'} analyzed${failed ? ` (${failed} failed)` : ''}`;
      showToast(msg);
    }

    if (state.batchAutoSummary && done > 0 && !stopRequested && !abortedForKey) {
      const targetDate = state.selectedDate !== 'all'
        ? state.selectedDate
        : (touchedDates.size === 1 ? Array.from(touchedDates)[0] : '');
      if (targetDate) {
        await handlers.onGenerateSessionSummary(targetDate);
      } else if (touchedDates.size > 1) {
        showToast('Multiple session dates updated — open Session Summary to regenerate each date.');
      }
    }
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
      showToast('Session note saved');
    } catch (err) {
      showToast(`Failed to save session note: ${err.message}`);
      throw err;
    }
  },
  onTogglePlayerMessage: () => {
    state.expandPlayerMessage = !state.expandPlayerMessage;
    if (state.expandPlayerMessage && !state.playerMessageDraft) {
      const ctx = resolveMessageContext();
      state.playerMessageDate = ctx.dateKey;
      state.playerMessageDraft = buildDraftMessage(ctx, state.playerMessageStyle);
    }
    renderCoachBrief(briefMount, state, handlers);
  },
  onSelectMessageDate: (dk) => {
    state.playerMessageDate = dk || '';
    state.playerMessageDraft = buildDraftMessage(resolveMessageContext(), state.playerMessageStyle);
    renderCoachBrief(briefMount, state, handlers);
  },
  onSelectMessageStyle: (style) => {
    state.playerMessageStyle = style === 'full' ? 'full' : 'short';
    state.playerMessageDraft = buildDraftMessage(resolveMessageContext(), state.playerMessageStyle);
    renderCoachBrief(briefMount, state, handlers);
  },
  onEditPlayerMessage: (val) => {
    state.playerMessageDraft = val;
  },
  onRebuildPlayerMessage: () => {
    state.playerMessageDraft = buildDraftMessage(resolveMessageContext(), state.playerMessageStyle);
    renderCoachBrief(briefMount, state, handlers);
    showToast('Draft rebuilt from latest notes');
  },
  onRegeneratePlayerMessageAI: async () => {
    state.playerMessageBusy = true;
    renderCoachBrief(briefMount, state, handlers);
    try {
      const ctx = resolveMessageContext();
      state.playerMessageDraft = await generateAiPlayerMessage(ctx, state.playerMessageStyle);
      showToast('AI message ready');
    } catch (err) {
      showToast(err.message || 'AI message generation failed');
    } finally {
      state.playerMessageBusy = false;
      renderCoachBrief(briefMount, state, handlers);
    }
  },
  onSharePlayerMessage: async () => {
    if (!navigator.share) return;
    try {
      await navigator.share({
        title: `${state.selectedPlayer || 'Player'} — Session Recap`,
        text: state.playerMessageDraft || ''
      });
    } catch (err) {
      if (err?.name !== 'AbortError') showToast('Could not open share sheet');
    }
  },
  onStartLive: async () => {
    const code = await liveSession.startRoom();
    if (!code) return;
    updateHash();
    const inviteUrl = `${window.location.origin}${window.location.pathname}#room=${code}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast(`Live room ${code.toUpperCase()} started — invite link copied!`);
    } catch {
      showToast(`Live room ${code.toUpperCase()} started — click Copy Invite Link to share.`);
    }
  },
  onCopyLiveLink: async () => {
    if (!state.live.roomCode) return;
    const inviteUrl = `${window.location.origin}${window.location.pathname}#room=${state.live.roomCode}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast('Live invite link copied');
    } catch {
      showToast(inviteUrl);
    }
  },
  onToggleLaser: () => {
    liveSession.setLaserMode(!state.live.laserMode);
  },
  onToggleCoControl: () => {
    liveSession.setCoControl(!state.live.coControl);
  },
  onRequestSync: () => {
    liveSession.requestSync();
    showToast('Synced to host view');
  },
  onJoinVoice: () => liveSession.joinVoice(),
  onToggleMute: () => liveSession.toggleMute(),
  onLeaveVoice: () => liveSession.leaveVoice(),
  onEndLive: async () => {
    await liveSession.leaveRoom();
    workbench.setRemoteLaser(null);
    splitView.setRemoteLaser(null);
    updateHash();
    showToast('Left live room');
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

const aiSettings = createAiSettingsDialog({
  onSaved: () => {
    state.hasAiKey = hasGeminiApiKey();
    renderTopBar(topMount, state, handlers);
  },
  onToast: showToast
});

function resolveMessageContext() {
  const activeClipDate = (state.workspace?.clips || []).find((c) => c.id === state.activeClipId)?.dateKey;
  const targetDate = state.playerMessageDate
    || (state.selectedDate !== 'all' ? state.selectedDate : '')
    || (activeClipDate && activeClipDate !== 'unknown' ? activeClipDate : '')
    || state.availableDates[0]
    || new Date().toISOString().slice(0, 10);
  const sessionRec = (state.workspace?.coachingSessions || []).find(
    (s) => (s.sessionMeta?.dateKey || s.dateKey) === targetDate
  ) || null;
  return gatherSessionMessageContext({
    playerName: state.selectedPlayer,
    dateKey: targetDate,
    sessionRec,
    clips: state.workspace?.clips || [],
    activeDrills: state.workspace?.trainingPlan || [],
    discipline: state.discipline
  });
}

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
  captureView.setContext({ state });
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
  if (!isRefresh && ['studio', 'split', 'capture', 'ideal'].includes(hash.view)) {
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
  captureView.setContext({ state });
  if (target) {
    setLocalItem('last_player', target);
    await loadPlayerData(target, isRefresh ? state.activeClipId : hash.clip);
  } else {
    renderChromeAndBrief();
    workbench.setClip({ clip: null, frames: [], modelClips: state.modelClips, loadingFrames: false });
  }
  if (!isRefresh && hash.room && !state.live.active) {
    showToast(`Joining live room ${hash.room.toUpperCase()}...`);
    await liveSession.joinRoom(hash.room);
  }
}

bootstrap(false);
