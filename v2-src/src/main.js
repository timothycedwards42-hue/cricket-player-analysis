import './styles/studio.css';
import { getLocalItem, setLocalItem } from './config.js';
import {
  fetchDirectoryIndex,
  fetchPlayerWorkspace,
  fetchClipFrames,
  fetchPlayerRecentMatches,
  fetchModelClips,
  saveSessionComments,
  saveSessionVoiceovers,
  uploadRecordingMedia,
  deleteRecordingMedia,
  saveClipAiReport,
  saveSessionAiSummary,
  savePlayerTrainingPlan,
  logDrillPractice,
  fetchClipRowForBatch,
  bulkUpdateClipDates
} from './data/supabaseClient.js';
import {
  resolveAccessSession,
  setCurrentAccess,
  clearActiveShareToken,
  isSupabaseAuthCallbackHash,
  signOut as authSignOut,
  subscribeAuthChanges
} from './data/authSession.js';
import {
  analyzeSingleClip,
  generateSessionSummary,
  hasGeminiApiKey,
  getBatchConcurrency,
  getThinkingLevel,
  loadSavedBatchJobs,
  removeBatchJobRecord,
  clearFinishedBatchJobs,
  countPendingBatchJobs,
  submitGeminiBatchJob,
  checkAndImportGeminiBatchJob
} from './data/aiAnalysis.js';
import { renderTopBar } from './ui/topBar.js';
import { renderLiveBar } from './ui/liveBar.js';
import { renderAiStatusBar } from './ui/aiStatusBar.js';
import { createBatchJobsController } from './ui/batchJobsDialog.js';
import { renderCoachBrief } from './ui/coachBrief.js';
import { createVideoWorkbench } from './ui/videoWorkbench.js';
import { createSplitView } from './ui/splitView.js';
import { createIdealLibrary } from './ui/idealLibrary.js';
import { createCaptureView } from './ui/captureView.js';
import { createClipExplorer } from './ui/clipExplorer.js';
import { createCoachingHub } from './ui/coachingHub.js';
import { createShareDialog } from './ui/shareDialog.js';
import { createAuthUi } from './ui/authGate.js';
import { buildDrillFromSuggested } from './ui/trainingPlanPanel.js';
import { getAudienceCapabilities } from './data/audience.js';
import { buildClipIndex } from './data/statVideoBridge.js';
import { createCommandPalette } from './ui/commandPalette.js';
import { createAiSettingsDialog } from './ui/aiSettingsDialog.js';
import { createPlayerReportView } from './ui/playerReportView.js';
import { createLiveSession } from './data/liveSession.js';
import {
  gatherSessionMessageContext,
  buildDraftMessage,
  generateAiPlayerMessage
} from './data/playerMessage.js';

const app = document.getElementById('app');

const authGateMount = document.createElement('div');
const topMount = document.createElement('div');
const audienceBannerMount = document.createElement('div');
const liveMount = document.createElement('div');
const aiBarMount = document.createElement('div');
const shell = document.createElement('main');
shell.className = 'shell';
const briefMount = document.createElement('div');
const workbenchMount = document.createElement('div');
const explorerMount = document.createElement('div');
const reportMount = document.createElement('div');
const coachingMount = document.createElement('div');
const splitMount = document.createElement('div');
const idealMount = document.createElement('div');
const captureMount = document.createElement('div');
shell.append(briefMount, workbenchMount, explorerMount, reportMount, coachingMount, splitMount, idealMount, captureMount);

const toastEl = document.createElement('div');
toastEl.className = 'toast';
app.append(authGateMount, topMount, audienceBannerMount, liveMount, aiBarMount, shell, toastEl);

let toastTimer = null;
function showToast(msg, opts = {}) {
  const { actionLabel = '', onAction = null, duration = actionLabel ? 5500 : 2800 } = opts || {};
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
      toastEl.classList.remove('show');
      if (toastTimer) clearTimeout(toastTimer);
      onAction();
    });
    toastEl.appendChild(btn);
  }
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
}

const state = {
  activeView: 'studio', // 'studio' | 'explorer' | 'report' | 'coaching' | 'split' | 'capture' | 'ideal'
  lastPlayerView: 'studio',
  activeReportId: '',
  activeShareToken: '',
  access: {
    status: 'loading',
    backendMode: 'legacy',
    source: 'legacy_open',
    role: 'owner',
    user: null,
    tokenInfo: null,
    hasOwnerSession: false,
    errorMessage: ''
  },
  lockedShareMode: '', // '' | 'player' | 'coach' (from server role or legacy URL #share=)
  previewAudienceMode: '', // '' | 'player' | 'coach' (temporary owner preview)
  audience: getAudienceCapabilities('owner'),
  players: [],
  directoryRows: [],
  clipIndex: buildClipIndex([]),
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
  briefCollapsed: true,
  expandDrills: false,
  expandTrainingPlan: false,
  expandRecordings: false,
  trainingPlanStatusFilter: 'active',
  trainingPlanDiscFilter: 'all',
  trainingPlanVisFilter: 'all',
  trainingPlanAdding: false,
  trainingPlanEditingId: '',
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
  pendingBatchJobs: countPendingBatchJobs(),
  aiBar: {
    mode: 'hide',
    title: '',
    subtitle: '',
    pct: null,
    showStop: false,
    stopping: false,
    errors: [],
    retryContext: null,
    summaryDate: ''
  },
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
let pendingJumpFrameIdx = null;
let cachedActiveFrames = [];
let cachedActiveFramesClipId = '';
let playerLoadSeq = 0;
let framesLoadSeq = 0;
let userSelectedPlayerExplicitly = false;
let applyingRemoteNav = false;

function getCachedFramesForClip(clipId) {
  return clipId && cachedActiveFramesClipId === clipId ? cachedActiveFrames : [];
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  if (isSupabaseAuthCallbackHash(raw)) {
    return { isAuthCallback: true, view: '', player: '', clip: '', report: '', room: '', share: '', token: '' };
  }
  const params = new URLSearchParams(raw);
  const rawShare = (params.get('share') || '').toLowerCase();
  return {
    isAuthCallback: false,
    view: params.get('view') || '',
    player: params.get('player') || '',
    clip: params.get('clip') || '',
    report: params.get('report') || '',
    room: params.get('room') || '',
    share: rawShare === 'player' || rawShare === 'coach' ? rawShare : '',
    token: (params.get('token') || '').trim()
  };
}

function updateHash() {
  if (isSupabaseAuthCallbackHash(window.location.hash || '')) return;
  const params = new URLSearchParams();
  if (state.activeShareToken) {
    params.set('token', state.activeShareToken);
  } else if (state.lockedShareMode && state.access?.source === 'legacy_open') {
    params.set('share', state.lockedShareMode);
  }
  if (state.activeView && state.activeView !== 'studio') params.set('view', state.activeView);
  if (state.selectedPlayer && !(state.activeShareToken && state.access?.role === 'player')) {
    params.set('player', state.selectedPlayer);
  }
  if (state.activeClipId && state.activeView !== 'report') params.set('clip', state.activeClipId);
  if (state.activeView === 'report' && state.activeReportId) params.set('report', state.activeReportId);
  if (state.live.active && state.live.roomCode) params.set('room', state.live.roomCode);
  const str = params.toString();
  window.history.replaceState(null, '', str ? `#${str}` : window.location.pathname + window.location.search);
}

function renderAudienceBanner() {
  audienceBannerMount.innerHTML = '';

  if (state.access?.source === 'token' && state.access?.hasOwnerSession) {
    const isPlayer = state.access.role === 'player';
    const banner = document.createElement('div');
    banner.className = `audience-banner${isPlayer ? ' player' : ''}`;
    const msg = document.createElement('span');
    msg.textContent = isPlayer
      ? `Viewing via Share Token (Player View${state.access.tokenInfo?.playerName ? ` — ${state.access.tokenInfo.playerName}` : ''}) — server-side redaction is active.`
      : 'Viewing via Share Token (Coach View) — owner controls are hidden.';
    const acts = document.createElement('div');
    acts.className = 'btn-group';
    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'btn btn-primary';
    exitBtn.textContent = 'Exit to Owner Session';
    exitBtn.addEventListener('click', async () => {
      clearActiveShareToken();
      state.activeShareToken = '';
      state.lockedShareMode = '';
      state.previewAudienceMode = '';
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      await bootstrap(false);
    });
    acts.appendChild(exitBtn);
    banner.append(msg, acts);
    audienceBannerMount.appendChild(banner);
    return;
  }

  if (!state.previewAudienceMode || state.lockedShareMode) return;
  const isPlayer = state.previewAudienceMode === 'player';
  const banner = document.createElement('div');
  banner.className = `audience-banner${isPlayer ? ' player' : ''}`;
  const msg = document.createElement('span');
  msg.textContent = isPlayer
    ? `Previewing Player View for ${state.selectedPlayer || 'this player'} — other players, Coach Only drills, Session Notes, AI & Capture controls are hidden.`
    : 'Previewing Coach View — AI Key, Capture & Cut, Batch Jobs & Clip Delete are hidden.';
  const acts = document.createElement('div');
  acts.className = 'btn-group';
  const swapBtn = document.createElement('button');
  swapBtn.type = 'button';
  swapBtn.className = 'btn';
  swapBtn.textContent = isPlayer ? 'Switch to Coach Preview' : 'Switch to Player Preview';
  swapBtn.addEventListener('click', () => setPreviewAudienceMode(isPlayer ? 'coach' : 'player'));
  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'btn btn-primary';
  exitBtn.textContent = 'Exit Preview';
  exitBtn.addEventListener('click', () => setPreviewAudienceMode(''));
  acts.append(swapBtn, exitBtn);
  banner.append(msg, acts);
  audienceBannerMount.appendChild(banner);
}

function syncAudience() {
  const accessRole = state.access?.role;
  let mode = 'owner';
  if (accessRole === 'player' || accessRole === 'coach') {
    mode = accessRole;
    state.previewAudienceMode = '';
  } else {
    mode = state.lockedShareMode || state.previewAudienceMode || 'owner';
  }
  state.audience = getAudienceCapabilities(mode);
  if (!state.audience.canUseCapture && state.activeView === 'capture') {
    state.activeView = 'studio';
  }
  if (!state.audience.canSeeCoachingHub && state.activeView === 'coaching') {
    state.activeView = 'studio';
  }
  if (!state.audience.canSeeSessionNotes) {
    state.expandSessionNotes = false;
  }
  if (!state.audience.canMessagePlayer) {
    state.expandPlayerMessage = false;
  }
  if (!state.audience.canManageDrills) {
    state.trainingPlanAdding = false;
    state.trainingPlanEditingId = '';
  }
  renderAudienceBanner();
}

function getAllWorkspaceRecordings() {
  const out = [];
  for (const s of (state.workspace?.coachingSessions || [])) {
    const dk = s.sessionMeta?.dateKey || s.dateKey || '';
    const vos = Array.isArray(s.sessionMeta?.coachVoiceovers) ? s.sessionMeta.coachVoiceovers : [];
    for (const vo of vos) {
      if (!vo || typeof vo !== 'object') continue;
      out.push({ ...vo, dateKey: vo.dateKey || dk, sessionId: s.id });
    }
  }
  out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return out;
}

function setPreviewAudienceMode(mode) {
  if (state.access?.role === 'player' || state.access?.role === 'coach') return;
  state.previewAudienceMode = mode === 'player' || mode === 'coach' ? mode : '';
  syncAudience();
  syncViewVisibility();
  renderChromeAndBrief();
  const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
  workbench.setClip({
    clip: active,
    frames: getCachedFramesForClip(active?.id),
    modelClips: state.modelClips,
    sessionRecordings: getAllWorkspaceRecordings(),
    audience: state.audience,
    loadingFrames: false
  });
  if (state.activeView === 'explorer') clipExplorer.setContext({ state });
  if (state.activeView === 'report') playerReportView.update(state);
  if (state.activeView === 'split') splitView.setContext({ state, leftClipId: state.activeClipId });
  if (state.activeView === 'ideal') idealLibrary.setModelClips(state.modelClips, state.audience);
}

function preparePlayerSwitch(targetName, { resetDiscipline = true, switchFromIdeal = false } = {}) {
  playerLoadSeq += 1;
  framesLoadSeq += 1;
  state.selectedPlayer = targetName;
  if (resetDiscipline) state.discipline = 'all';
  state.selectedDate = 'all';
  state.availableDates = [];
  state.workspace = null;
  state.filteredClips = [];
  state.activeClipId = '';
  state.activeReportId = '';
  state.matchStats = null;
  state.loadingWorkspace = Boolean(targetName);
  state.loadingMatches = Boolean(targetName);
  state.syncError = '';
  state.expandDrills = false;
  state.expandTrainingPlan = false;
  state.expandRecordings = false;
  state.trainingPlanAdding = false;
  state.trainingPlanEditingId = '';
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
  cachedActiveFrames = [];
  cachedActiveFramesClipId = '';
  workbench.pause?.();
  splitView.pause?.();
  if (switchFromIdeal && state.activeView === 'ideal') {
    state.activeView = 'studio';
    state.lastPlayerView = 'studio';
    syncViewVisibility();
  }
  workbench.setClip({
    clip: null,
    frames: [],
    modelClips: state.modelClips,
    sessionRecordings: [],
    audience: state.audience,
    loadingFrames: Boolean(targetName),
    loadingMessage: targetName ? `Loading ${targetName}...` : ''
  });
  if (state.activeView === 'explorer') clipExplorer.setContext({ state });
  if (state.activeView === 'report') playerReportView.update(state);
  if (state.activeView === 'split') splitView.setContext({ state, leftClipId: '' });
  captureView.setContext({ state });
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
  const isExplorer = state.activeView === 'explorer';
  const isReport = state.activeView === 'report';
  const isCoaching = state.activeView === 'coaching';
  const isSplit = state.activeView === 'split';
  const isCapture = state.activeView === 'capture';
  const isIdeal = state.activeView === 'ideal';

  briefMount.style.display = isStudio ? '' : 'none';
  workbenchMount.style.display = isStudio ? '' : 'none';
  explorerMount.style.display = isExplorer ? '' : 'none';
  reportMount.style.display = isReport ? '' : 'none';
  coachingMount.style.display = isCoaching ? '' : 'none';
  splitMount.style.display = isSplit ? '' : 'none';
  captureMount.style.display = isCapture ? '' : 'none';
  idealMount.style.display = isIdeal ? '' : 'none';

  if (!isStudio) workbench.pause?.();
  if (!isSplit) {
    splitView.pause?.();
    splitView.stopRecording?.();
  }
  if (!isCapture) captureView.pause?.();
  if (!isIdeal) idealLibrary.pause?.();
}

const playerReportView = createPlayerReportView(reportMount, {
  onReportsChanged: (entry, action) => {
    if (!state.workspace) return;
    if (!Array.isArray(state.workspace.playerReports)) state.workspace.playerReports = [];
    if (action === 'delete') {
      state.workspace.playerReports = state.workspace.playerReports.filter((r) => r.id !== entry.id);
      if (state.activeReportId === entry.id) {
        state.activeReportId = state.workspace.playerReports[0]?.id || '';
      }
    } else if (entry) {
      const idx = state.workspace.playerReports.findIndex((r) => r.id === entry.id);
      if (idx >= 0) state.workspace.playerReports[idx] = entry;
      else state.workspace.playerReports.unshift(entry);
      state.activeReportId = entry.id;
    }
    updateHash();
    playerReportView.update(state);
  },
  onSelectReportId: (reportId) => {
    state.activeReportId = reportId || '';
    updateHash();
    playerReportView.update(state);
  },
  onOpenClipInStudio: (clipId) => {
    state.activeView = 'studio';
    syncViewVisibility();
    handlers.onSelectClip(clipId);
    workbenchMount.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  onBaselineChanged: (nextProfile) => {
    if (state.workspace) {
      state.workspace.profile = nextProfile;
      playerReportView.update(state);
    }
  },
  onSetVoiceoverVisibility: async (sessionId, recId, nextVis) => {
    const existingRec = (state.workspace?.coachingSessions || []).find((s) => s.id === sessionId) || null;
    if (!existingRec || !state.selectedPlayer) return;
    const list = Array.isArray(existingRec.sessionMeta?.coachVoiceovers) ? existingRec.sessionMeta.coachVoiceovers : [];
    const nextList = list.map((item) => (item?.id === recId ? { ...item, visibility: nextVis } : item));
    try {
      const updated = await saveSessionVoiceovers(state.selectedPlayer, existingRec.sessionMeta?.dateKey || existingRec.dateKey, existingRec, nextList);
      const sessions = [...state.workspace.coachingSessions];
      const idx = sessions.findIndex((s) => s.id === updated.id);
      if (idx >= 0) sessions[idx] = updated;
      state.workspace.coachingSessions = sessions;
      workbench.setSessionRecordings(getAllWorkspaceRecordings());
      playerReportView.update(state);
      showToast('Walkthrough is now visible to player/parents');
    } catch (err) {
      showToast(`Could not update visibility: ${err.message}`);
    }
  },
  onToast: (msg) => showToast(msg)
});

const clipExplorer = createClipExplorer(explorerMount, {
  onOpenClip: (clipId, { frameIdx = null, timestamp = '' } = {}) => {
    pendingJumpFrameIdx = frameIdx;
    pendingJumpTimestamp = timestamp || '';
    state.activeView = 'studio';
    syncViewVisibility();
    handlers.onSelectClip(clipId);
    workbenchMount.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  onCompareSplit: (leftClipId, rightClipId) => {
    openSplitView(leftClipId, rightClipId);
  },
  onSelectDiscipline: (disc) => {
    handlers.onSelectDiscipline(disc);
  },
  onBulkUpdateClipDates: async (clipsToUpdate, newDateKey) => {
    const caps = getAudienceCapabilities(state.audienceMode);
    if (!caps.canEditMetadata) {
      showToast('Switch to Coach mode to edit clip dates.');
      return;
    }
    try {
      const updatedList = await bulkUpdateClipDates(clipsToUpdate, newDateKey);
      const byId = new Map(updatedList.map((u) => [u.id, u]));
      for (const c of (state.workspace?.clips || [])) {
        const hit = byId.get(c.id);
        if (hit) {
          c.dateKey = hit.dateKey;
          c.fileStamp = hit.fileStamp;
        }
      }
      if (state.selectedDate && state.selectedDate !== 'all') {
        const stillHas = (state.workspace?.clips || []).some((c) => c.dateKey === state.selectedDate);
        if (!stillHas) state.selectedDate = newDateKey;
      }
      recomputeFilteredClips();
      renderAll();
      showToast(`Updated recorded date to ${newDateKey} on ${updatedList.length} clip${updatedList.length === 1 ? '' : 's'}`);
    } catch (err) {
      showToast(`Failed to update clip dates: ${err?.message || err}`);
    }
  },
  onToast: (msg) => showToast(msg)
});

function syncDirectoryClip(clipObj) {
  if (!clipObj || !clipObj.id) return;
  const rows = Array.isArray(state.directoryRows) ? [...state.directoryRows] : [];
  const row = {
    id: clipObj.id,
    saved_at: clipObj.savedAt || new Date().toISOString(),
    file_stamp: clipObj.fileStamp || clipObj.dateKey || '',
    player_name: clipObj.playerName || '',
    discipline: clipObj.role || 'batting',
    session_tag: clipObj.sessionTag || clipObj.clipType || ''
  };
  const idx = rows.findIndex((r) => r && r.id === clipObj.id);
  if (idx >= 0) rows[idx] = row;
  else rows.unshift(row);
  state.directoryRows = rows;
  state.clipIndex = buildClipIndex(rows);
}

function removeDirectoryClip(clipId) {
  if (!clipId) return;
  const rows = Array.isArray(state.directoryRows) ? state.directoryRows.filter((r) => r && r.id !== clipId) : [];
  state.directoryRows = rows;
  state.clipIndex = buildClipIndex(rows);
}

const coachingHub = createCoachingHub(coachingMount, {
  onJumpToPlayer: async (playerName) => {
    const match = state.players.find((p) => p.name.toLowerCase() === String(playerName || '').toLowerCase());
    if (!match) {
      showToast(`No clips found for ${playerName} yet.`);
      return;
    }
    state.activeView = 'studio';
    syncViewVisibility();
    await handlers.onSelectPlayer(match.name);
  },
  onJumpToVideo: (opts) => handlers.onJumpStatToVideo(opts),
  onAssignDrillToPlayer: async (drillObj, discipline) => {
    if (!state.selectedPlayer || !state.workspace) {
      showToast('Select a player in Studio first.');
      return;
    }
    await handlers.onAddSuggestedDrill(drillObj, discipline);
  },
  onOpenAiSettings: () => aiSettings.open(),
  onToast: showToast
});

const workbench = createVideoWorkbench(workbenchMount, {
  onToast: showToast,
  getPlayers: () => state.players,
  onCompareSplit: (leftClipId, rightClipId) => {
    openSplitView(leftClipId, rightClipId);
  },
  onSaveRecording: (payload) => handlers.onSaveRecording(payload),
  onToggleRecordingVisibility: (rec) => handlers.onToggleRecordingVisibility(rec),
  onDeleteRecording: (rec) => handlers.onDeleteRecording(rec),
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
      workbench.setClip({ clip: active, frames: getCachedFramesForClip(active.id), modelClips: state.modelClips, loadingFrames: false });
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
      workbench.setClip({ clip: active, frames: getCachedFramesForClip(active.id), modelClips: state.modelClips, loadingFrames: false });
    }
  },
  onFrameFlagsSaved: (clipId, updatedReport) => {
    const clip = (state.workspace?.clips || []).find((c) => c.id === clipId);
    if (clip) {
      clip.report = updatedReport;
    }
    const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
    if (active && active.id === clipId) {
      workbench.setClip({ clip: active, frames: getCachedFramesForClip(active.id), modelClips: state.modelClips, loadingFrames: false });
    }
  },
  onClipMetaSaved: (clipId, updated) => {
    const clips = state.workspace?.clips || [];
    const idx = clips.findIndex((c) => c.id === clipId);
    if (idx < 0) return;
    const clip = clips[idx];
    if (updated.playerName !== state.selectedPlayer) {
      clips.splice(idx, 1);
      syncDirectoryClip({ ...clip, ...updated });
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
      cachedActiveFramesClipId = '';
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
    syncDirectoryClip(clip);
    if (state.discipline !== 'all' && state.discipline !== clip.role) {
      state.discipline = 'all';
    }
    if (state.selectedDate !== 'all' && state.selectedDate !== clip.dateKey) {
      state.selectedDate = 'all';
    }
    recomputeFilters();
    renderChromeAndBrief();
    workbench.setClip({ clip, frames: getCachedFramesForClip(clip.id), modelClips: state.modelClips, loadingFrames: false });
  },
  onClipDeleted: (clipId) => {
    const clips = state.workspace?.clips || [];
    const idx = clips.findIndex((c) => c.id === clipId);
    if (idx >= 0) clips.splice(idx, 1);
    removeDirectoryClip(clipId);
    const curPlayer = state.players.find((p) => p.name === state.selectedPlayer);
    if (curPlayer) curPlayer.clipCount = Math.max(0, (curPlayer.clipCount || 0) - 1);
    if (state.activeClipId === clipId) {
      cachedActiveFrames = [];
      cachedActiveFramesClipId = '';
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
  onSaveRecording: (payload) => handlers.onSaveRecording(payload),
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
        preparePlayerSwitch(snap.player, { resetDiscipline: false });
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
      if (state.activeView === 'studio' && state.activeClipId && cachedActiveFramesClipId !== state.activeClipId) {
        await loadActiveClipFrames(state.activeClipId);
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
      workbench.setClip({ clip: active, frames: getCachedFramesForClip(active.id), modelClips: state.modelClips, loadingFrames: false });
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
  const clipLabel = clip.clipType || clip.sessionTag || clip.dateKey || 'Clip';
  state.aiBusyClipId = clip.id;
  state.aiClipStatus = 'Analyzing...';
  workbench.setAiBusy(true, state.aiClipStatus);
  setAiBar({
    mode: 'running',
    title: `Analyzing "${clipLabel}"...`,
    subtitle: 'Preparing frames for Gemini...',
    pct: null,
    showStop: false,
    stopping: false,
    errors: [],
    retryContext: null
  });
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
        setAiBar({ subtitle: msg });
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
      workbench.setClip({ clip: active, frames: getCachedFramesForClip(active.id), modelClips: state.modelClips, loadingFrames: false });
    }
    setAiBar({
      mode: 'done',
      title: `Analysis saved for "${clipLabel}"`,
      subtitle: target?.rating !== null && target?.rating !== undefined ? `Rating: ${target.rating.toFixed(1)}/10` : 'Saved to Supabase',
      pct: 100,
      showStop: false,
      errors: [],
      retryContext: null
    });
    showToast('AI analysis saved to Supabase');
  } catch (err) {
    if (err?.code === 'MISSING_API_KEY') aiSettings.open();
    setAiBar({
      mode: 'error',
      title: `AI analysis failed for "${clipLabel}"`,
      subtitle: err.message || 'Unknown error',
      pct: null,
      showStop: false,
      errors: [{ label: clipLabel, message: err.message || 'Unknown error' }],
      retryContext: null
    });
    showToast(`AI analysis failed: ${err.message}`);
  } finally {
    state.aiBusyClipId = '';
    state.aiClipStatus = '';
    workbench.setAiBusy(false, '');
    renderCoachBrief(briefMount, state, handlers);
  }
}

function setAiBar(patch) {
  const next = { ...state.aiBar, ...patch };
  if (patch.mode === 'running' && patch.summaryDate === undefined) {
    next.summaryDate = '';
  }
  state.aiBar = next;
  renderAiStatusBar(aiBarMount, state.aiBar, state.pendingBatchJobs, handlers);
}

function syncBatchJobsCount() {
  state.pendingBatchJobs = countPendingBatchJobs();
  renderTopBar(topMount, state, handlers);
  renderAiStatusBar(aiBarMount, state.aiBar, state.pendingBatchJobs, handlers);
  batchDialogs.refreshJobsManager();
}

function formatBatchEta(doneCount, total, startMs) {
  if (!doneCount || doneCount <= 0 || doneCount >= total) return '';
  const elapsedSec = (Date.now() - startMs) / 1000;
  const remainingSec = Math.max(1, Math.round((elapsedSec / doneCount) * (total - doneCount)));
  if (remainingSec < 60) return ` · ~${remainingSec}s left`;
  return ` · ~${Math.ceil(remainingSec / 60)}m left`;
}

async function runLiveBatchAI({ targets = [], autoSummarize = false, concurrency = 3, thinkingLevel = '' } = {}) {
  const list = (Array.isArray(targets) ? targets : []).filter((c) => c && !c.framesArchived);
  if (!list.length) return;
  if (!hasGeminiApiKey()) {
    aiSettings.open();
    showToast('Add your Gemini API key to run batch AI');
    return;
  }
  if (state.batchAi.active || state.aiBusyClipId || state.aiSessionBusy) {
    showToast('Wait for the current AI task to finish first.');
    return;
  }

  const workerCount = Math.max(1, Math.min(5, Math.min(list.length, Number(concurrency) || getBatchConcurrency() || 3)));
  const effectiveThinking = thinkingLevel || getThinkingLevel() || 'medium';
  const total = list.length;
  const startMs = Date.now();
  const touchedDates = new Set();
  const failedItems = [];
  let cursor = 0;
  let done = 0;
  let failed = 0;
  let inFlight = 0;
  let abortedForKey = false;

  state.batchAi = {
    active: true,
    stopRequested: false,
    current: 0,
    total,
    currentClipId: '',
    status: `Starting ${workerCount}x parallel...`,
    done: 0,
    failed: 0
  };
  renderCoachBrief(briefMount, state, handlers);

  const pushBar = (extraSub = '') => {
    const processed = done + failed;
    const pct = total > 0 ? Math.round((processed / total) * 100) : 0;
    const eta = formatBatchEta(processed, total, startMs);
    state.batchAi.current = Math.min(total, processed + inFlight);
    state.batchAi.done = done;
    state.batchAi.failed = failed;
    state.batchAi.status = `${done}/${total} done${failed ? ` · ${failed} failed` : ''}`;
    setAiBar({
      mode: 'running',
      title: `Batch AI (${done}/${total} done · ${inFlight} running · ${workerCount}x${eta})`,
      subtitle: extraSub || `Thinking: ${effectiveThinking}${failed ? ` · ${failed} failed` : ''}`,
      pct,
      showStop: true,
      stopping: state.batchAi.stopRequested,
      errors: failedItems.map((x) => ({ label: x.label, message: x.message })),
      retryContext: null
    });
    renderCoachBrief(briefMount, state, handlers);
  };

  pushBar(`Launching ${workerCount} parallel worker${workerCount > 1 ? 's' : ''}...`);

  const runWorker = async () => {
    while (!state.batchAi.stopRequested && !abortedForKey) {
      const idx = cursor++;
      if (idx >= total) break;
      const clip = list[idx];
      const clipLabel = clip.clipType || clip.sessionTag || clip.dateKey || `Clip ${idx + 1}`;
      inFlight += 1;
      state.batchAi.currentClipId = clip.id;
      pushBar(`Analyzing "${clipLabel}"...`);
      try {
        const frames = await fetchClipFrames(clip.id);
        if (!frames.length) {
          throw new Error('No stored frames found for this clip.');
        }
        if (state.batchAi.stopRequested) {
          inFlight -= 1;
          break;
        }
        const aiReport = await analyzeSingleClip({
          clip,
          frames,
          profile: state.workspace?.profile || null,
          workspaceClips: state.workspace?.clips || [],
          thinkingLevel: effectiveThinking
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
        done += 1;
        if (clip.id === state.activeClipId && wsClip) {
          cachedActiveFrames = frames;
          cachedActiveFramesClipId = clip.id;
          workbench.setClip({ clip: wsClip, frames, modelClips: state.modelClips, loadingFrames: false });
        }
      } catch (err) {
        if (err?.code === 'MISSING_API_KEY') {
          abortedForKey = true;
          aiSettings.open();
          showToast('Add your Gemini API key to continue');
          inFlight -= 1;
          break;
        }
        failed += 1;
        failedItems.push({ clip, label: clipLabel, message: err.message || 'Analysis failed' });
        console.warn(`Batch AI failed for ${clip.id}:`, err);
      }
      inFlight -= 1;
      pushBar();
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  const stopRequested = state.batchAi.stopRequested;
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

  if (abortedForKey) {
    setAiBar({
      mode: 'error',
      title: 'Batch AI stopped — API key missing',
      subtitle: `${done} clip(s) saved before stopping.`,
      pct: null,
      showStop: false,
      stopping: false,
      errors: failedItems.map((x) => ({ label: x.label, message: x.message })),
      retryContext: null
    });
    return;
  }

  const retryContext = failedItems.length > 0
    ? { clips: failedItems.map((x) => x.clip), autoSummarize, concurrency: workerCount, thinkingLevel: effectiveThinking }
    : null;
  const sortedTouched = Array.from(touchedDates).sort((a, b) => b.localeCompare(a));
  const singleDate = state.selectedDate !== 'all'
    ? state.selectedDate
    : (sortedTouched.length === 1 ? sortedTouched[0] : '');
  const fallbackSummaryDate = singleDate || sortedTouched[0] || '';

  if (failed > 0) {
    setAiBar({
      mode: done === 0 ? 'error' : 'warn',
      title: stopRequested
        ? `Batch stopped: ${done} analyzed, ${failed} failed`
        : `Batch finished with errors: ${done} analyzed, ${failed} failed`,
      subtitle: 'Click Retry Failed to re-run only the failed clips.',
      pct: 100,
      showStop: false,
      stopping: false,
      errors: failedItems.map((x) => ({ label: x.label, message: x.message })),
      retryContext,
      summaryDate: done > 0 ? fallbackSummaryDate : ''
    });
    return;
  }

  setAiBar({
    mode: 'done',
    title: stopRequested
      ? `Batch stopped — ${done} clip${done === 1 ? '' : 's'} analyzed`
      : `Batch complete — ${done} clip${done === 1 ? '' : 's'} analyzed`,
    subtitle: 'All results saved to Supabase.',
    pct: 100,
    showStop: false,
    stopping: false,
    errors: [],
    retryContext: null,
    summaryDate: (!autoSummarize && done > 0) || sortedTouched.length > 1 ? fallbackSummaryDate : ''
  });

  if (autoSummarize && done > 0 && !stopRequested) {
    if (singleDate) {
      await handlers.onGenerateSessionSummary(singleDate);
    } else if (sortedTouched.length > 1) {
      showToast('Multiple session dates updated — click Generate Summary or open Session Summary.');
    }
  }
}

async function submitAsyncBatchAI({ targets = [], autoSummarize = false, playerName = '', dateKey = '', thinkingLevel = '' } = {}) {
  try {
    const job = await submitGeminiBatchJob({
      clips: targets,
      fetchFrames: fetchClipFrames,
      profile: state.workspace?.profile || null,
      workspaceClips: state.workspace?.clips || [],
      playerName: playerName || state.selectedPlayer,
      dateKey: dateKey || state.selectedDate,
      autoSummarize,
      thinkingLevel,
      onProgress: (prog) => {
        setAiBar({
          mode: 'running',
          title: prog.title,
          subtitle: prog.subtitle,
          pct: prog.pct,
          showStop: false,
          stopping: false,
          errors: [],
          retryContext: null
        });
      }
    });
    syncBatchJobsCount();
    setAiBar({
      mode: 'done',
      title: `Batch Job submitted (${job.clipCount} clips · 50% Off)`,
      subtitle: 'Safe to close tab — click Batch Jobs in the top bar later to check & import results.',
      pct: 100,
      showStop: false,
      errors: [],
      retryContext: null
    });
    showToast(`Batch Job submitted (${job.clipCount} clips at 50% off)`);
  } catch (err) {
    if (err?.code === 'MISSING_API_KEY') aiSettings.open();
    setAiBar({
      mode: 'error',
      title: 'Gemini Batch API submission failed',
      subtitle: err.message || 'Unknown error',
      pct: null,
      showStop: false,
      errors: [{ label: 'Batch Submit', message: err.message || 'Unknown error' }],
      retryContext: null
    });
    showToast(`Batch API error: ${err.message}`);
  }
}

async function checkImportBatchJob(jobId) {
  try {
    const res = await checkAndImportGeminiBatchJob({
      jobId,
      fetchClipMeta: fetchClipRowForBatch,
      saveReport: saveClipAiReport,
      onProgress: (prog) => {
        setAiBar({
          mode: 'running',
          title: prog.title,
          subtitle: prog.subtitle,
          pct: prog.pct,
          showStop: false,
          errors: [],
          retryContext: null
        });
      }
    });
    syncBatchJobsCount();

    if (res.status === 'failed') {
      setAiBar({
        mode: 'error',
        title: `Batch Job ${String(res.job.state || 'FAILED').replace('JOB_STATE_', '')}`,
        subtitle: res.errorMessage,
        pct: null,
        showStop: false,
        errors: [{ label: res.job.displayName || 'Job', message: res.errorMessage }],
        retryContext: null
      });
      return;
    }

    if (res.status === 'pending') {
      const nice = String(res.job.state || 'pending').replace('JOB_STATE_', '').toLowerCase();
      setAiBar({
        mode: 'done',
        title: `Batch Job is ${nice}${res.job.statsText ? ` (${res.job.statsText})` : ''}`,
        subtitle: `${res.job.displayName || res.job.jobName} — check again in a few minutes.`,
        pct: null,
        showStop: false,
        errors: [],
        retryContext: null
      });
      return;
    }

    // Imported!
    const isActivePlayer = Boolean(res.job.playerName && res.job.playerName === state.selectedPlayer);
    if (isActivePlayer) {
      await loadPlayerData(state.selectedPlayer, state.activeClipId, { preserveExisting: true });
    }
    let summaryDate = res.job.autoSummarizeDate && res.job.autoSummarizeDate !== 'all'
      ? res.job.autoSummarizeDate
      : '';
    if (!summaryDate && isActivePlayer && Array.isArray(res.job.clipIds)) {
      const idSet = new Set(res.job.clipIds);
      const importedDates = Array.from(
        new Set(
          (state.workspace?.clips || [])
            .filter((c) => idSet.has(c.id))
            .map((c) => c.dateKey)
            .filter((d) => d && d !== 'unknown')
        )
      ).sort((a, b) => b.localeCompare(a));
      summaryDate = importedDates[0] || '';
    }
    const shouldAutoSummary = res.okCount > 0
      && res.failCount === 0
      && isActivePlayer
      && Boolean(summaryDate)
      && (Boolean(res.job.autoSummarizePlayer) || state.batchAutoSummary);

    setAiBar({
      mode: res.failCount > 0 ? 'warn' : 'done',
      title: `Imported ${res.okCount} clip${res.okCount === 1 ? '' : 's'} from Batch Job${res.failCount ? ` (${res.failCount} failed)` : ''}`,
      subtitle: res.job.displayName || '',
      pct: 100,
      showStop: false,
      errors: res.errors || [],
      retryContext: null,
      summaryDate: (res.okCount > 0 && isActivePlayer && !shouldAutoSummary) ? summaryDate : ''
    });
    if (shouldAutoSummary) {
      await handlers.onGenerateSessionSummary(summaryDate);
    }
  } catch (err) {
    if (err?.code === 'MISSING_API_KEY') aiSettings.open();
    setAiBar({
      mode: 'error',
      title: 'Batch Job check/import failed',
      subtitle: err.message || 'Unknown error',
      pct: null,
      showStop: false,
      errors: [{ label: 'Batch Check', message: err.message || 'Unknown error' }],
      retryContext: null
    });
    showToast(`Batch error: ${err.message}`);
  }
}

const batchDialogs = createBatchJobsController({
  onRunLive: (opts) => runLiveBatchAI(opts),
  onSubmitAsync: (opts) => submitAsyncBatchAI(opts),
  onCheckJob: (jobId) => checkImportBatchJob(jobId),
  onCheckAll: async () => {
    const pending = loadSavedBatchJobs().filter((j) => (
      !j.importedAt
      && j.state !== 'JOB_STATE_FAILED'
      && j.state !== 'JOB_STATE_CANCELLED'
      && j.state !== 'JOB_STATE_EXPIRED'
    ));
    if (!pending.length) {
      showToast('No pending Gemini Batch jobs to check.');
      return;
    }
    for (const j of pending) {
      await checkImportBatchJob(j.id);
    }
  },
  onRemoveJob: (jobId) => {
    removeBatchJobRecord(jobId);
    syncBatchJobsCount();
  },
  onClearDone: () => {
    clearFinishedBatchJobs();
    syncBatchJobsCount();
  }
});

const captureView = createCaptureView(captureMount, {
  onClipSaved: async (clip, frames, { runAi = false, silent = false } = {}) => {
    syncDirectoryClip(clip);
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
        cachedActiveFramesClipId = clip.id;
      }
      recomputeFilters();
      renderChromeAndBrief();
      if (!silent || runAi) {
        workbench.setClip({ clip, frames: getCachedFramesForClip(clip.id), modelClips: state.modelClips, loadingFrames: false });
      }
    } else {
      renderTopBar(topMount, state, handlers);
    }

    if (runAi) {
      state.activeView = 'studio';
      syncViewVisibility();
      if (!isCurrentPlayer) {
        preparePlayerSwitch(clip.playerName, { resetDiscipline: true });
        setLocalItem('last_player', clip.playerName);
        await loadPlayerData(clip.playerName, clip.id);
      }
      updateHash();
      renderChromeAndBrief();
      const targetClip = (state.workspace?.clips || []).find((c) => c.id === clip.id) || clip;
      const activeFrames = getCachedFramesForClip(clip.id);
      await runSingleClipAi(targetClip, activeFrames.length ? activeFrames : frames);
    }
  },
  onModelClipSaved: (modelClip) => {
    if (!modelClip) return;
    if (!state.modelClips.some((m) => m.id === modelClip.id)) {
      state.modelClips.unshift(modelClip);
    }
    renderTopBar(topMount, state, handlers);
    if (state.activeView === 'ideal') {
      idealLibrary.setModelClips(state.modelClips, state.audience);
    }
    const active = state.filteredClips.find((c) => c.id === state.activeClipId) || null;
    if (active) {
      workbench.setClip({ clip: active, frames: getCachedFramesForClip(active.id), modelClips: state.modelClips, loadingFrames: false });
    }
  },
  onToast: showToast
});

function openSplitView(leftClipId = '', rightClipId = '') {
  state.activeView = 'split';
  syncViewVisibility();
  updateHash();
  renderTopBar(topMount, state, handlers);
  splitView.setContext({
    state,
    leftClipId: leftClipId || state.activeClipId,
    rightClipId,
    clearRightIfEmpty: !rightClipId
  });
  broadcastSnapshotIfHost();
}

async function loadActiveClipFrames(clipId, jumpTimestamp = '', jumpFrameIdx = null) {
  const reqSeq = ++framesLoadSeq;
  const expectedLoadSeq = playerLoadSeq;
  const expectedPlayer = state.selectedPlayer;
  const clip = state.filteredClips.find((c) => c.id === clipId) || null;
  if (!clip) {
    cachedActiveFrames = [];
    cachedActiveFramesClipId = '';
    workbench.setClip({ clip: null, frames: [], modelClips: state.modelClips, audience: state.audience, loadingFrames: false });
    return;
  }
  cachedActiveFrames = [];
  cachedActiveFramesClipId = '';
  workbench.setClip({ clip, frames: [], modelClips: state.modelClips, audience: state.audience, loadingFrames: true });
  try {
    const frames = await fetchClipFrames(clip.id);
    if (reqSeq !== framesLoadSeq || expectedLoadSeq !== playerLoadSeq || state.selectedPlayer !== expectedPlayer || state.activeClipId !== clip.id) return;
    cachedActiveFrames = frames;
    cachedActiveFramesClipId = clip.id;
    workbench.setClip({
      clip,
      frames,
      modelClips: state.modelClips,
      sessionRecordings: getAllWorkspaceRecordings(),
      audience: state.audience,
      loadingFrames: false,
      jumpTimestamp,
      jumpFrameIdx
    });
  } catch (err) {
    if (reqSeq !== framesLoadSeq || expectedLoadSeq !== playerLoadSeq || state.selectedPlayer !== expectedPlayer || state.activeClipId !== clip.id) return;
    workbench.setClip({ clip, frames: [], modelClips: state.modelClips, audience: state.audience, loadingFrames: false });
    showToast(`Could not load clip frames: ${err.message}`);
  }
}

const handlers = {
  onSelectPortal: (portal) => {
    if (portal === 'coach') {
      if (state.audience.canSeeCoachingHub) handlers.onSelectView('coaching');
    } else {
      handlers.onSelectView(state.lastPlayerView || 'studio');
    }
  },
  onSelectView: (view) => {
    const allowed = ['studio', 'explorer', 'report', 'split', 'ideal'];
    if (state.audience.canSeeCoachingHub) allowed.push('coaching');
    if (state.audience.canUseCapture) allowed.push('capture');
    const next = allowed.includes(view) ? view : 'studio';
    if (['studio', 'explorer', 'report', 'split', 'ideal'].includes(next)) {
      state.lastPlayerView = next;
    }
    state.activeView = next;
    syncViewVisibility();
    updateHash();
    renderTopBar(topMount, state, handlers);
    if (next === 'studio') {
      if (!state.loadingWorkspace && state.activeClipId && cachedActiveFramesClipId !== state.activeClipId) {
        loadActiveClipFrames(state.activeClipId);
      }
    } else if (next === 'explorer') {
      clipExplorer.setContext({ state });
    } else if (next === 'report') {
      playerReportView.update(state);
    } else if (next === 'coaching') {
      coachingHub.setContext({ state });
    } else if (next === 'split') {
      splitView.setContext({ state, leftClipId: state.activeClipId });
    } else if (next === 'capture') {
      captureView.setContext({ state });
    } else if (next === 'ideal') {
      idealLibrary.setModelClips(state.modelClips, state.audience);
    }
    broadcastSnapshotIfHost();
  },
  onCompareInSplit: (leftClipId, rightClipId) => {
    openSplitView(leftClipId, rightClipId);
  },
  onSelectPlayer: async (name) => {
    const raw = String(name || '').trim();
    if (!raw) return;
    const exactMatch = state.players.find((p) => p.name === raw);
    const ciMatch = exactMatch || state.players.find((p) => p.name.toLowerCase() === raw.toLowerCase());
    const targetName = ciMatch ? ciMatch.name : raw;
    if (targetName === state.selectedPlayer && state.workspace && !state.loadingWorkspace) return;
    userSelectedPlayerExplicitly = true;
    preparePlayerSwitch(targetName, { resetDiscipline: true, switchFromIdeal: true });
    setLocalItem('last_player', targetName);
    updateHash();
    renderChromeAndBrief();
    await loadPlayerData(targetName, '', { defaultToLatestDate: true });
    broadcastSnapshotIfHost();
  },
  onSelectDiscipline: (disc) => {
    if (state.loadingWorkspace) return;
    state.discipline = disc;
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    loadActiveClipFrames(state.activeClipId);
    if (state.activeView === 'explorer') clipExplorer.setContext({ state });
    if (state.activeView === 'split') splitView.setContext({ state, leftClipId: state.activeClipId });
    broadcastSnapshotIfHost();
  },
  onSelectDate: (dk) => {
    if (state.loadingWorkspace) return;
    state.selectedDate = dk;
    state.selectedSummaryDate = dk && dk !== 'all' ? dk : '';
    state.selectedNotesDate = dk && dk !== 'all' ? dk : '';
    if (dk && dk !== 'all') state.selectedSummarySessionId = '';
    recomputeFilters();
    updateHash();
    renderChromeAndBrief();
    loadActiveClipFrames(state.activeClipId);
    if (state.activeView === 'explorer') clipExplorer.setContext({ state });
    if (state.activeView === 'split') splitView.setContext({ state, leftClipId: state.activeClipId });
    broadcastSnapshotIfHost();
  },
  onSelectClip: (clipId) => {
    if (!clipId || state.loadingWorkspace) return;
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
    const fIdx = pendingJumpFrameIdx;
    pendingJumpTimestamp = '';
    pendingJumpFrameIdx = null;
    loadActiveClipFrames(clipId, ts, fIdx);
    broadcastSnapshotIfHost();
  },
  onJumpToClip: (clipId, timestamp) => {
    pendingJumpTimestamp = timestamp || '';
    state.activeView = 'studio';
    syncViewVisibility();
    handlers.onSelectClip(clipId);
    workbenchMount.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  onJumpStatToVideo: async ({ playerName = '', dateKey = 'all', discipline = 'all', clipId = '', contextLabel = '' } = {}) => {
    state.activeView = 'studio';
    state.lastPlayerView = 'studio';
    syncViewVisibility();

    const cleanPlayer = String(playerName || '').trim();
    const targetPlayer = cleanPlayer && state.audience.canSwitchPlayers
      ? (state.players.find((p) => p.name.toLowerCase() === cleanPlayer.toLowerCase())?.name || cleanPlayer)
      : state.selectedPlayer;

    if (targetPlayer && targetPlayer !== state.selectedPlayer && state.audience.canSwitchPlayers) {
      userSelectedPlayerExplicitly = true;
      preparePlayerSwitch(targetPlayer, { resetDiscipline: true });
      setLocalItem('last_player', targetPlayer);
      await loadPlayerData(targetPlayer, clipId, { defaultToLatestDate: false });
      if (state.selectedPlayer !== targetPlayer) return;
    }

    const wsClips = state.workspace?.clips || [];
    const reqDisc = discipline === 'batting' || discipline === 'bowling' ? discipline : 'all';
    if (reqDisc !== 'all' && wsClips.some((c) => c.role === reqDisc)) {
      state.discipline = reqDisc;
    } else {
      state.discipline = 'all';
    }
    recomputeFilters();

    const cleanDate = dateKey && dateKey !== 'all' ? dateKey : 'all';
    if (cleanDate !== 'all' && state.availableDates.includes(cleanDate)) {
      state.selectedDate = cleanDate;
    } else {
      state.selectedDate = 'all';
    }
    recomputeFilters();

    if (clipId && state.filteredClips.some((c) => c.id === clipId)) {
      state.activeClipId = clipId;
    } else if (!state.filteredClips.some((c) => c.id === state.activeClipId)) {
      state.activeClipId = state.filteredClips[0]?.id || '';
    }

    if (state.selectedDate !== 'all') {
      state.selectedSummaryDate = state.selectedDate;
      state.selectedNotesDate = state.selectedDate;
    }
    updateHash();
    renderChromeAndBrief();
    await loadActiveClipFrames(state.activeClipId);
    workbenchMount.scrollIntoView({ behavior: 'smooth', block: 'start' });
    broadcastSnapshotIfHost();
    if (contextLabel) {
      showToast(`Opened ${contextLabel}`);
    } else if (targetPlayer) {
      showToast(`Opened ${targetPlayer}${state.selectedDate !== 'all' ? ` · ${state.selectedDate}` : ''}`);
    }
  },
  onOpenMatchExplorer: () => {
    if (!state.audience.canSeeCoachingHub) return;
    state.activeView = 'coaching';
    syncViewVisibility();
    updateHash();
    renderTopBar(topMount, state, handlers);
    coachingHub.setContext({ state });
    coachingHub.openSubTab('explorer');
  },
  onOpenCoachSettingsTab: (subTab) => {
    if (!state.audience.canSeeCoachingHub) return;
    state.activeView = 'coaching';
    syncViewVisibility();
    updateHash();
    renderTopBar(topMount, state, handlers);
    coachingHub.setContext({ state });
    coachingHub.openSubTab(subTab === 'library' ? 'library' : 'philosophy');
  },
  onRefresh: async () => {
    await bootstrap(true);
    showToast('Synced with Supabase');
  },
  onOpenPalette: () => palette.open(),
  onToggleBrief: () => {
    state.briefCollapsed = !state.briefCollapsed;
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleDrills: () => {
    state.expandDrills = !state.expandDrills;
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleTrainingPlan: () => {
    state.expandTrainingPlan = !state.expandTrainingPlan;
    if (!state.expandTrainingPlan) {
      state.trainingPlanAdding = false;
      state.trainingPlanEditingId = '';
    }
    renderCoachBrief(briefMount, state, handlers);
  },
  onToggleRecordings: () => {
    state.expandRecordings = !state.expandRecordings;
    renderCoachBrief(briefMount, state, handlers);
  },
  onToast: showToast,
  onSaveRecording: async ({ clip, blob, fileName, mimeType, withAudio, durationSec, title, visibility, author }) => {
    if (!state.selectedPlayer || !state.workspace) throw new Error('Select a player first.');
    const dateKey = (clip?.dateKey && clip.dateKey !== 'unknown')
      ? clip.dateKey
      : (state.selectedDate && state.selectedDate !== 'all'
          ? state.selectedDate
          : new Date().toISOString().slice(0, 10));
    const recId = `vo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const storageInfo = await uploadRecordingMedia(recId, blob, {
      playerName: state.selectedPlayer,
      clipId: clip?.id || '',
      dateKey,
      fileName
    });
    const existingRec = (state.workspace.coachingSessions || []).find(
      (s) => (s.sessionMeta?.dateKey || s.dateKey) === dateKey
    ) || null;
    const existingList = Array.isArray(existingRec?.sessionMeta?.coachVoiceovers)
      ? [...existingRec.sessionMeta.coachVoiceovers]
      : [];
    const newEntry = {
      id: recId,
      clipId: clip?.id || '',
      clipTag: clip?.clipType || (clip?.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip'),
      title: String(title || '').trim() || (withAudio ? 'Voiceover' : 'Screen Record'),
      fileName,
      mimeType,
      withAudio: Boolean(withAudio),
      durationSec: Number(durationSec || 0),
      sizeBytes: blob.size,
      visibility: visibility === 'coach' ? 'coach' : 'player',
      author: author || 'Coach',
      dateKey,
      createdAt: new Date().toISOString(),
      ...storageInfo
    };
    const nextList = [newEntry, ...existingList];
    const updated = await saveSessionVoiceovers(state.selectedPlayer, dateKey, existingRec, nextList);
    const sessions = Array.isArray(state.workspace.coachingSessions) ? [...state.workspace.coachingSessions] : [];
    const idx = sessions.findIndex((s) => s.id === updated.id || (s.sessionMeta?.dateKey || s.dateKey) === dateKey);
    if (idx >= 0) sessions[idx] = updated;
    else sessions.unshift(updated);
    state.workspace.coachingSessions = sessions;
    renderCoachBrief(briefMount, state, handlers);
    workbench.setSessionRecordings(getAllWorkspaceRecordings());
    if (storageInfo.storageMode === 'storage' || storageInfo.storageMode === 'cloud_row') {
      showToast('Recording saved & synced to cloud — playable on shared links!');
    } else {
      showToast('Recording saved locally on this device (file > 8 MB without Storage bucket).');
    }
  },
  onToggleRecordingVisibility: async (rec) => {
    if (!rec || !state.workspace || !state.selectedPlayer) return;
    const dateKey = rec.dateKey || '';
    const existingRec = (state.workspace.coachingSessions || []).find(
      (s) => s.id === rec.sessionId || (s.sessionMeta?.dateKey || s.dateKey) === dateKey
    ) || null;
    if (!existingRec) return;
    const list = Array.isArray(existingRec.sessionMeta?.coachVoiceovers) ? existingRec.sessionMeta.coachVoiceovers : [];
    const nextVis = String(rec.visibility || 'player').toLowerCase() === 'coach' ? 'player' : 'coach';
    const nextList = list.map((item) => (item?.id === rec.id ? { ...item, visibility: nextVis } : item));
    try {
      const updated = await saveSessionVoiceovers(state.selectedPlayer, existingRec.sessionMeta?.dateKey || existingRec.dateKey, existingRec, nextList);
      const sessions = [...state.workspace.coachingSessions];
      const idx = sessions.findIndex((s) => s.id === updated.id);
      if (idx >= 0) sessions[idx] = updated;
      state.workspace.coachingSessions = sessions;
      renderCoachBrief(briefMount, state, handlers);
      workbench.setSessionRecordings(getAllWorkspaceRecordings());
      showToast(nextVis === 'coach' ? 'Recording set to Coach Only' : 'Recording shared with Player View');
    } catch (err) {
      showToast(`Update failed: ${err.message}`);
    }
  },
  onDeleteRecording: async (rec) => {
    if (!rec || !state.workspace || !state.selectedPlayer) return;
    const dateKey = rec.dateKey || '';
    const existingRec = (state.workspace.coachingSessions || []).find(
      (s) => s.id === rec.sessionId || (s.sessionMeta?.dateKey || s.dateKey) === dateKey
    ) || null;
    if (!existingRec) return;
    try {
      await deleteRecordingMedia(rec);
      const list = Array.isArray(existingRec.sessionMeta?.coachVoiceovers) ? existingRec.sessionMeta.coachVoiceovers : [];
      const nextList = list.filter((item) => item?.id !== rec.id);
      const updated = await saveSessionVoiceovers(state.selectedPlayer, existingRec.sessionMeta?.dateKey || existingRec.dateKey, existingRec, nextList);
      const sessions = [...state.workspace.coachingSessions];
      const idx = sessions.findIndex((s) => s.id === updated.id);
      if (idx >= 0) sessions[idx] = updated;
      state.workspace.coachingSessions = sessions;
      renderCoachBrief(briefMount, state, handlers);
      workbench.setSessionRecordings(getAllWorkspaceRecordings());
      showToast('Recording deleted');
    } catch (err) {
      showToast(`Delete failed: ${err.message}`);
    }
  },
  onTrainingPlanFilterChange: (patch = {}) => {
    Object.assign(state, patch);
    renderCoachBrief(briefMount, state, handlers);
  },
  onSaveTrainingPlan: async (nextDrills, toastMsg = 'Training plan saved', extraPatch = {}) => {
    if (!state.selectedPlayer || !state.workspace) return;
    const prev = Array.isArray(state.workspace.trainingPlan) ? state.workspace.trainingPlan : [];
    const legacyIds = Array.isArray(state.workspace.trainingPlanLegacyIds) ? state.workspace.trainingPlanLegacyIds : [];
    state.workspace.trainingPlan = nextDrills;
    Object.assign(state, extraPatch);
    renderCoachBrief(briefMount, state, handlers);
    try {
      await savePlayerTrainingPlan(state.selectedPlayer, nextDrills, legacyIds);
      state.workspace.trainingPlanLegacyIds = [];
      showToast(
        toastMsg,
        toastMsg === 'Drill deleted'
          ? {
              actionLabel: 'Undo',
              duration: 6000,
              onAction: () => handlers.onSaveTrainingPlan(prev, 'Drill restored')
            }
          : {}
      );
    } catch (err) {
      state.workspace.trainingPlan = prev;
      renderCoachBrief(briefMount, state, handlers);
      showToast(`Could not save training plan: ${err.message}`);
    }
  },
  onLogDrillPractice: async (drill, rawIdx, today) => {
    if (!state.selectedPlayer || !state.workspace || !drill) return;
    const isPlayerRpc = state.access?.role === 'player' && state.access?.backendMode !== 'legacy';
    const current = Array.isArray(state.workspace.trainingPlan) ? state.workspace.trainingPlan : [];
    const label = drill.name || drill.title || 'drill';
    if (!isPlayerRpc) {
      const nextDrills = current.map((item, i) => (
        i === rawIdx
          ? {
              ...item,
              practiceCount: Number(item.practiceCount || 0) + 1,
              lastPracticedAt: today
            }
          : item
      ));
      await handlers.onSaveTrainingPlan(nextDrills, `Logged practice for ${label}`);
      return;
    }

    const drillKey = drill.id || `${drill.title || drill.name || ''}|${drill.addedAt || ''}`;
    const prev = current;
    const optimistic = current.map((item, i) => (
      i === rawIdx
        ? {
            ...item,
            practiceCount: Number(item.practiceCount || 0) + 1,
            lastPracticedAt: today
          }
        : item
    ));
    state.workspace.trainingPlan = optimistic;
    renderCoachBrief(briefMount, state, handlers);
    try {
      const updatedDrill = await logDrillPractice(state.selectedPlayer, drillKey, today);
      if (updatedDrill && typeof updatedDrill === 'object') {
        state.workspace.trainingPlan = current.map((item, i) => (i === rawIdx ? updatedDrill : item));
        renderCoachBrief(briefMount, state, handlers);
      }
      showToast(`Logged practice for ${label}`);
    } catch (err) {
      state.workspace.trainingPlan = prev;
      renderCoachBrief(briefMount, state, handlers);
      showToast(`Could not log practice: ${err.message}`);
    }
  },
  onAddSuggestedDrill: async (drillObj, discipline = '') => {
    if (!state.selectedPlayer || !state.workspace || !drillObj) return;
    const current = Array.isArray(state.workspace.trainingPlan) ? state.workspace.trainingPlan : [];
    const newDrill = buildDrillFromSuggested(drillObj, discipline);
    const nextDrills = [newDrill, ...current];
    await handlers.onSaveTrainingPlan(nextDrills, `Added "${newDrill.title}" to Training Plan`);
  },
  onOpenShare: () => shareDialog.open(),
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
    const cleanDate = (dateKey && dateKey !== 'all')
      ? dateKey
      : (state.selectedDate && state.selectedDate !== 'all'
          ? state.selectedDate
          : (state.availableDates[0] || new Date().toISOString().slice(0, 10)));
    state.aiSessionBusy = true;
    state.aiSessionStatus = 'Summarizing...';
    state.expandSummary = true;
    state.selectedSummaryDate = cleanDate;
    renderCoachBrief(briefMount, state, handlers);
    setAiBar({
      mode: 'running',
      title: `Generating Session Summary (${cleanDate})...`,
      subtitle: state.selectedPlayer || '',
      pct: null,
      showStop: false,
      errors: [],
      retryContext: null
    });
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
          setAiBar({ subtitle: msg });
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
      setAiBar({
        mode: 'done',
        title: `Session Summary saved for ${cleanDate}`,
        subtitle: state.selectedPlayer || '',
        pct: 100,
        showStop: false,
        errors: [],
        retryContext: null
      });
      showToast(`Session Summary saved for ${cleanDate}`);
    } catch (err) {
      if (err?.code === 'MISSING_API_KEY') aiSettings.open();
      setAiBar({
        mode: 'error',
        title: `Session Summary failed (${cleanDate})`,
        subtitle: err.message || 'Unknown error',
        pct: null,
        showStop: false,
        errors: [{ label: `Summary ${cleanDate}`, message: err.message || 'Unknown error' }],
        retryContext: null
      });
      showToast(`Summary failed: ${err.message}`);
    } finally {
      state.aiSessionBusy = false;
      state.aiSessionStatus = '';
      renderCoachBrief(briefMount, state, handlers);
    }
  },
  onOpenAiSettings: () => aiSettings.open(),
  onOpenBatchJobs: () => batchDialogs.openJobsManager(),
  onGenerateSummaryFromBar: (dk) => handlers.onGenerateSessionSummary(dk),
  onDismissAiBar: () => setAiBar({ mode: 'hide', errors: [], retryContext: null, summaryDate: '' }),
  onRetryFailedBatch: () => {
    const ctx = state.aiBar.retryContext;
    if (!ctx || !Array.isArray(ctx.clips) || !ctx.clips.length) return;
    runLiveBatchAI({
      targets: ctx.clips,
      autoSummarize: ctx.autoSummarize,
      concurrency: ctx.concurrency,
      thinkingLevel: ctx.thinkingLevel
    });
  },
  onToggleBatchAutoSummary: (val) => {
    state.batchAutoSummary = Boolean(val);
  },
  onStopBatchAI: () => {
    if (!state.batchAi.active) return;
    state.batchAi.stopRequested = true;
    state.batchAi.status = 'Stopping...';
    setAiBar({ stopping: true, subtitle: 'Stopping after in-flight clips finish...' });
    renderCoachBrief(briefMount, state, handlers);
  },
  onRunBatchAI: (mode = 'unanalyzed') => {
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
    const scopeDesc = state.selectedDate === 'all' ? 'All Dates' : state.selectedDate;
    batchDialogs.openModeChooser({
      title: mode === 'all'
        ? `Re-run AI on ${targets.length} clip${targets.length === 1 ? '' : 's'}`
        : `Analyze ${targets.length} unanalyzed clip${targets.length === 1 ? '' : 's'}`,
      subtitle: `${state.selectedPlayer} · ${scopeDesc}`,
      targets,
      autoSummarize: state.batchAutoSummary,
      playerName: state.selectedPlayer,
      dateKey: state.selectedDate
    });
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
    const params = new URLSearchParams();
    if (state.activeShareToken) params.set('token', state.activeShareToken);
    params.set('room', code);
    const inviteUrl = `${window.location.origin}${window.location.pathname}#${params.toString()}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast(`Live room ${code.toUpperCase()} started — invite link copied!`);
    } catch {
      showToast(`Live room ${code.toUpperCase()} started — click Copy Invite Link to share.`);
    }
  },
  onCopyLiveLink: async () => {
    if (!state.live.roomCode) return;
    const params = new URLSearchParams();
    if (state.activeShareToken) params.set('token', state.activeShareToken);
    params.set('room', state.live.roomCode);
    const inviteUrl = `${window.location.origin}${window.location.pathname}#${params.toString()}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast('Live invite link copied');
    } catch {
      showToast(inviteUrl);
    }
  },
  onOpenSignIn: () => {
    authUi.openSignInModal();
  },
  onSignOut: async () => {
    await handleSignOut();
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

const shareDialog = createShareDialog({
  getState: () => state,
  onPreviewMode: (mode) => setPreviewAudienceMode(mode),
  onOpenSignIn: () => authUi.openSignInModal(),
  onRefreshAccess: async () => {
    await bootstrap(false);
    shareDialog.refresh();
  },
  onToast: showToast
});

let lastAuthUserId = '';
let pendingSignedInUid = '';
let bootstrapping = false;
let pendingRebootstrap = false;

function clearSensitiveClientState() {
  playerLoadSeq += 1;
  framesLoadSeq += 1;
  userSelectedPlayerExplicitly = false;
  state.players = [];
  state.directoryRows = [];
  state.clipIndex = buildClipIndex([]);
  state.selectedPlayer = '';
  state.discipline = 'all';
  state.selectedDate = 'all';
  state.availableDates = [];
  state.workspace = null;
  state.filteredClips = [];
  state.activeClipId = '';
  state.modelClips = [];
  state.matchStats = null;
  state.lockedShareMode = '';
  state.previewAudienceMode = '';
  state.activeShareToken = '';
  state.briefCollapsed = true;
  state.expandDrills = false;
  state.expandTrainingPlan = false;
  state.expandRecordings = false;
  state.expandFocus = false;
  state.expandMatches = false;
  state.expandSummary = false;
  state.expandSessionNotes = false;
  state.expandPlayerMessage = false;
  state.playerMessageDraft = '';
  cachedActiveFrames = [];
  cachedActiveFramesClipId = '';
  workbench.pause?.();
  splitView.pause?.();
  splitView.stopRecording?.();
  captureView.pause?.();
  idealLibrary.pause?.();
  coachingHub.reset?.();
  workbench.setClip({ clip: null, frames: [], modelClips: [], sessionRecordings: [], audience: state.audience, loadingFrames: false });
}

function setAppChromeVisible(visible) {
  const disp = visible ? '' : 'none';
  topMount.style.display = disp;
  audienceBannerMount.style.display = disp;
  liveMount.style.display = disp;
  aiBarMount.style.display = disp;
  shell.style.display = disp;
  authGateMount.style.display = visible ? 'none' : '';
  if (visible) authGateMount.innerHTML = '';
}

async function handleSignOut() {
  try {
    if (state.live.active) await liveSession.leaveRoom();
  } catch {}
  try {
    await authSignOut();
  } catch (err) {
    showToast(`Sign out issue: ${err.message}`);
  }
  clearSensitiveClientState();
  lastAuthUserId = '';
  authUi.closeModals();
  showToast('Signed out');
  await bootstrap(false);
}

const authUi = createAuthUi({
  onAuthSuccess: async () => {
    await bootstrap(false);
  },
  onSignOut: handleSignOut,
  onRetry: async () => {
    await bootstrap(false);
  },
  onToast: showToast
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

async function loadPlayerData(playerName, preferredClipId = '', { defaultToLatestDate = false, preserveExisting = false } = {}) {
  const loadSeq = ++playerLoadSeq;
  if (!preserveExisting) framesLoadSeq += 1;
  state.loadingWorkspace = true;
  state.loadingMatches = true;
  state.syncError = '';
  renderChromeAndBrief();

  // Fetch PlayCricket stats concurrently without blocking clips or video playback.
  fetchPlayerRecentMatches(playerName)
    .then((res) => {
      if (loadSeq !== playerLoadSeq || state.selectedPlayer !== playerName) return;
      state.matchStats = res;
      state.loadingMatches = false;
      renderCoachBrief(briefMount, state, handlers);
    })
    .catch((err) => {
      if (loadSeq !== playerLoadSeq || state.selectedPlayer !== playerName) return;
      state.matchStats = { matches: [], error: err?.message || 'Unavailable' };
      state.loadingMatches = false;
      renderCoachBrief(briefMount, state, handlers);
    });

  let wsValue = null;
  let wsError = null;
  try {
    wsValue = await fetchPlayerWorkspace(playerName);
  } catch (err) {
    wsError = err;
  }

  if (loadSeq !== playerLoadSeq || state.selectedPlayer !== playerName) return;

  if (!wsError) {
    state.workspace = wsValue;
    if (state.access?.role === 'player') {
      const pEntry = state.players.find((p) => p.name === playerName);
      if (pEntry) pEntry.clipCount = (wsValue?.clips || []).length;
    }
  } else {
    state.syncError = wsError?.message || 'Workspace load failed';
    state.workspace = { profile: null, trainingPlan: [], coachingSessions: [], clips: [], modelClipCount: 0 };
    showToast(`Failed to load ${playerName}: ${state.syncError}`);
  }
  state.loadingWorkspace = false;

  if (defaultToLatestDate) {
    const wsClips = state.workspace?.clips || [];
    const prefClip = preferredClipId ? wsClips.find((c) => c.id === preferredClipId) : null;
    if (prefClip && prefClip.dateKey && prefClip.dateKey !== 'unknown') {
      state.selectedDate = prefClip.dateKey;
    } else {
      const latestDates = Array.from(
        new Set(wsClips.map((c) => c.dateKey).filter((d) => d && d !== 'unknown'))
      ).sort((a, b) => b.localeCompare(a));
      state.selectedDate = latestDates[0] || 'all';
    }
    state.selectedSummaryDate = state.selectedDate !== 'all' ? state.selectedDate : '';
    state.selectedNotesDate = state.selectedDate !== 'all' ? state.selectedDate : '';
    state.selectedSummarySessionId = '';
  }

  recomputeFilters();
  if (preferredClipId && state.filteredClips.some((c) => c.id === preferredClipId)) {
    state.activeClipId = preferredClipId;
  }
  updateHash();
  renderChromeAndBrief();
  if (state.activeView === 'explorer') {
    clipExplorer.setContext({ state });
  }
  if (state.activeView === 'report') {
    playerReportView.update(state);
  }
  if (state.activeView === 'split') {
    splitView.setContext({ state, leftClipId: state.activeClipId });
  }
  captureView.setContext({ state });
  if (state.activeView === 'studio') {
    await loadActiveClipFrames(state.activeClipId);
  } else if (!state.activeClipId) {
    workbench.setClip({
      clip: null,
      frames: [],
      modelClips: state.modelClips,
      sessionRecordings: getAllWorkspaceRecordings(),
      audience: state.audience,
      loadingFrames: false,
      loadingMessage: ''
    });
  }
}

async function bootstrap(isRefresh = false) {
  if (bootstrapping) {
    pendingRebootstrap = true;
    return;
  }
  bootstrapping = true;
  try {
    const hash = parseHash();
    const access = await resolveAccessSession({
      hashToken: hash.token,
      hashShare: hash.share
    });
    state.access = access;
    setCurrentAccess(access);
    lastAuthUserId = access.user?.id || '';
    state.activeShareToken = access.source === 'token' ? hash.token : '';

    if (access.status !== 'ready') {
      clearSensitiveClientState();
      state.access = access;
      setAppChromeVisible(false);
      authUi.renderGate(authGateMount, access);
      return;
    }

    setAppChromeVisible(true);

    if (access.role === 'player') {
      state.lockedShareMode = 'player';
      state.previewAudienceMode = '';
    } else if (access.role === 'coach') {
      state.lockedShareMode = 'coach';
      state.previewAudienceMode = '';
    } else if (!isRefresh && hash.share && access.source === 'legacy_open') {
      state.lockedShareMode = hash.share;
      state.previewAudienceMode = '';
    } else if (!isRefresh && access.source === 'auth' && access.role === 'owner') {
      state.lockedShareMode = '';
    }
    syncAudience();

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

    const { players, rows } = dirRes.value;
    state.players = players;
    state.directoryRows = Array.isArray(rows) ? rows : [];
    state.clipIndex = buildClipIndex(state.directoryRows);
    state.loadingIndex = false;

    if (!isRefresh && ['studio', 'explorer', 'report', 'coaching', 'split', 'capture', 'ideal'].includes(hash.view)) {
      if (hash.view === 'capture' && !state.audience.canUseCapture) state.activeView = 'studio';
      else if (hash.view === 'coaching' && !state.audience.canSeeCoachingHub) state.activeView = 'studio';
      else state.activeView = hash.view;
    }
    if (!isRefresh && hash.report) {
      state.activeReportId = hash.report;
    }
    syncViewVisibility();
    if (state.activeView === 'coaching') coachingHub.setContext({ state });

    let target = '';
    if (access.role === 'player') {
      target = access.tokenInfo?.playerName || access.user?.allowedPlayers?.[0] || players[0]?.name || '';
    } else {
      const savedPlayer = getLocalItem('last_player', '');
      target = state.selectedPlayer;
      if (!isRefresh && !(userSelectedPlayerExplicitly && target && players.some((p) => p.name === target))) {
        if (hash.player && players.some((p) => p.name === hash.player)) target = hash.player;
        else if (savedPlayer && players.some((p) => p.name === savedPlayer)) target = savedPlayer;
      }
      if (!target || !players.some((p) => p.name === target)) {
        target = players[0]?.name || '';
      }
    }
    state.selectedPlayer = target;

    if (state.activeView === 'ideal') {
      await idealLibrary.setModelClips(state.modelClips, state.audience);
    }
    captureView.setContext({ state });
    if (target) {
      if (access.role !== 'player') setLocalItem('last_player', target);
      await loadPlayerData(target, isRefresh ? state.activeClipId : hash.clip, { defaultToLatestDate: !isRefresh, preserveExisting: isRefresh });
    } else {
      renderChromeAndBrief();
      workbench.setClip({ clip: null, frames: [], modelClips: state.modelClips, audience: state.audience, loadingFrames: false });
    }
    if (!isRefresh && hash.room && !state.live.active) {
      showToast(`Joining live room ${hash.room.toUpperCase()}...`);
      await liveSession.joinRoom(hash.room);
    }
  } finally {
    bootstrapping = false;
    if (pendingRebootstrap) {
      const skipSameUser = Boolean(pendingSignedInUid && lastAuthUserId && pendingSignedInUid === lastAuthUserId);
      pendingRebootstrap = false;
      pendingSignedInUid = '';
      if (!skipSameUser) bootstrap(false);
    }
  }
}

subscribeAuthChanges((event, session) => {
  if (event === 'PASSWORD_RECOVERY') {
    authUi.openSetPasswordModal();
    return;
  }
  if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') {
    return;
  }
  if (event === 'SIGNED_OUT') {
    if (!lastAuthUserId && state.access?.source !== 'auth') return;
    clearSensitiveClientState();
    lastAuthUserId = '';
    bootstrap(false);
    return;
  }
  if (event === 'SIGNED_IN') {
    const nextUid = session?.user?.id || '';
    if (nextUid && nextUid === lastAuthUserId) return;
    if (bootstrapping) {
      pendingSignedInUid = nextUid;
      pendingRebootstrap = true;
      return;
    }
    lastAuthUserId = nextUid;
    bootstrap(false);
  }
});

bootstrap(false);
