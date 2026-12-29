import { confirmDialog } from '../ui/dialogs.js';
import { getTeamPlayerPlan } from '../data/coachingData.js';
import { resolveRecordingPlaybackUrl } from '../data/supabaseClient.js';
import { fetchTeamSeasonRoster } from './liveFeedEngine.js';

const QUICK_TAGS = ['Batting', 'Bowling', 'Fielding', 'Game Sense', 'Next Session'];
const ROSTER_CACHE_PREFIX = 'cpa_gd_season_roster_v1:';

function getTodayISO() {
  return new Date().toISOString().slice(0, 10);
}

function formatSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function pickAudioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {}
  }
  return '';
}

function extFromMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  return 'webm';
}

function readCachedRoster(teamName) {
  const key = String(teamName || '').trim().toLowerCase();
  if (!key) return [];
  try {
    const raw = localStorage.getItem(`${ROSTER_CACHE_PREFIX}${key}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function createVoiceMemoPanel(container, {
  getState,
  onQueueMemo,
  onSyncNow,
  onDeleteOutboxItem,
  onToast
} = {}) {
  const draft = {
    targetType: 'team_players', // 'team_players' | 'team' | 'player'
    playerName: '',
    teamName: '',
    selectedSquadPlayer: '',
    squadFilter: '',
    dateKey: getTodayISO(),
    visibility: 'player', // 'player' | 'coach' (Player Portal mode only)
    memoTitle: '',
    memoNote: '',
    noteText: '',
    tags: new Set(),
    previewBlob: null,
    previewMime: '',
    previewDurationSec: 0,
    previewForPlayer: '' // tracks which squad player the preview blob belongs to
  };

  const seasonRosterByTeam = new Map();
  let rosterLoadingKey = '';

  let mediaRecorder = null;
  let mediaStream = null;
  let recordedChunks = [];
  let recording = false;
  let recordingPlayer = '';
  let recStartedAt = 0;
  let recTimer = null;
  let previewUrl = '';
  let outboxUrls = [];

  function revokeOutboxUrls() {
    for (const u of outboxUrls) {
      try { URL.revokeObjectURL(u); } catch {}
    }
    outboxUrls = [];
  }

  function revokePreviewUrl() {
    if (previewUrl) {
      try { URL.revokeObjectURL(previewUrl); } catch {}
      previewUrl = '';
    }
  }

  function stopTracks() {
    if (mediaStream) {
      for (const t of mediaStream.getTracks()) {
        try { t.stop(); } catch {}
      }
      mediaStream = null;
    }
  }

  function stopRecTimer() {
    if (recTimer) {
      window.clearInterval(recTimer);
      recTimer = null;
    }
  }

  function getTargets() {
    const st = getState?.() || {};
    const players = Array.isArray(st.players) ? st.players : [];
    const teams = Array.isArray(st.teams) ? st.teams : [];
    if (!draft.playerName && players.length) draft.playerName = players[0].name || '';
    if (st.activeTeamName && teams.some((t) => t?.name === st.activeTeamName)) {
      draft.teamName = st.activeTeamName;
    } else if (!draft.teamName && teams.length) {
      const fav = teams.find((t) => t?.isFavorite);
      draft.teamName = (fav || teams[0]).name || '';
    }
    const activeTeam = teams.find((t) => t && t.name === draft.teamName) || teams[0] || null;
    return { players, teams, activeTeam };
  }

  function ensureSeasonRoster(team) {
    const name = String(team?.name || '').trim();
    const key = name.toLowerCase();
    if (!key || seasonRosterByTeam.has(key) || rosterLoadingKey === key) return;
    const cached = readCachedRoster(name);
    const st = getState?.() || {};
    if (!st.online) {
      seasonRosterByTeam.set(key, cached);
      return;
    }
    rosterLoadingKey = key;
    fetchTeamSeasonRoster(name)
      .then((names) => {
        const list = Array.isArray(names) && names.length ? names : cached;
        seasonRosterByTeam.set(key, list);
        if (list.length) {
          try { localStorage.setItem(`${ROSTER_CACHE_PREFIX}${key}`, JSON.stringify(list)); } catch {}
        }
      })
      .catch(() => {
        seasonRosterByTeam.set(key, cached);
      })
      .finally(() => {
        if (rosterLoadingKey === key) rosterLoadingKey = '';
        if (draft.targetType === 'team_players') render();
      });
  }

  function getTeamSquadNames(team) {
    if (!team) return [];
    const key = String(team.name || '').trim().toLowerCase();
    const fromTeam = Array.isArray(team.players) ? team.players : [];
    const fromSeason = seasonRosterByTeam.has(key)
      ? (seasonRosterByTeam.get(key) || [])
      : readCachedRoster(team.name);
    const fromGameDays = [];
    if (Array.isArray(team.gameDays)) {
      for (const m of team.gameDays) {
        if (Array.isArray(m?.selectedPlayers)) fromGameDays.push(...m.selectedPlayers);
        if (Array.isArray(m?.customPlayers)) fromGameDays.push(...m.customPlayers);
      }
    }
    const fromPlans = Object.values(team.playerPlans || {}).map((p) => p?.name).filter(Boolean);
    ensureSeasonRoster(team);

    const seen = new Set();
    const out = [];
    for (const nm of [...fromTeam, ...fromSeason, ...fromGameDays, ...fromPlans]) {
      const clean = String(nm || '').trim();
      const low = clean.toLowerCase();
      if (!clean || seen.has(low)) continue;
      seen.add(low);
      out.push(clean);
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  function getActiveTargetName() {
    if (draft.targetType === 'team_players') return draft.selectedSquadPlayer;
    return draft.targetType === 'team' ? draft.teamName : draft.playerName;
  }

  async function toggleRecording(clockEl, recBtn, forPlayer = '') {
    if (recording) {
      try { mediaRecorder?.stop(); } catch {}
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast?.('Audio recording is not supported in this browser.');
      return;
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickAudioMime();
      const opts = mime ? { mimeType: mime } : undefined;
      mediaRecorder = new MediaRecorder(mediaStream, opts);
      recordedChunks = [];
      recStartedAt = Date.now();
      recording = true;
      recordingPlayer = forPlayer;

      mediaRecorder.addEventListener('dataavailable', (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      });
      mediaRecorder.addEventListener('stop', () => {
        stopRecTimer();
        stopTracks();
        const savedFor = recordingPlayer;
        recording = false;
        recordingPlayer = '';
        const actualMime = mediaRecorder?.mimeType || mime || 'audio/webm';
        const blob = new Blob(recordedChunks, { type: actualMime });
        const dur = Math.max(1, Math.round((Date.now() - recStartedAt) / 1000));
        if (blob.size > 0) {
          revokePreviewUrl();
          draft.previewBlob = blob;
          draft.previewMime = actualMime;
          draft.previewDurationSec = dur;
          draft.previewForPlayer = savedFor;
          onToast?.(`Recorded ${formatSec(dur)} voice note`);
        }
        render();
      });

      mediaRecorder.start(250);
      if (recBtn) {
        recBtn.textContent = 'Stop Recording';
        recBtn.className = 'btn btn-danger-soft';
      }
      if (clockEl) {
        clockEl.classList.add('active');
        clockEl.textContent = '00:00';
      }
      recTimer = window.setInterval(() => {
        if (clockEl) clockEl.textContent = formatSec((Date.now() - recStartedAt) / 1000);
      }, 250);
    } catch (err) {
      stopTracks();
      recording = false;
      recordingPlayer = '';
      onToast?.(err?.message || 'Microphone permission denied.');
    }
  }

  function renderTeamPlayersMode(wrap, st, activeTeam, outbox) {
    if (!activeTeam) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'Select a team above to record per-player voice and text notes.';
      wrap.appendChild(emp);
      return;
    }

    const squad = getTeamSquadNames(activeTeam);
    if (draft.selectedSquadPlayer && !squad.some((n) => n.toLowerCase() === draft.selectedSquadPlayer.toLowerCase())) {
      draft.selectedSquadPlayer = '';
    }

    const headerCard = document.createElement('section');
    headerCard.className = 'card';
    const hRow = document.createElement('div');
    hRow.className = 'card-head';
    const hTitle = document.createElement('span');
    hTitle.className = 'section-label';
    hTitle.textContent = `${activeTeam.name} · Player Notes (${squad.length})`;
    const dateIn = document.createElement('input');
    dateIn.type = 'date';
    dateIn.className = 'ctrl-input';
    dateIn.style.maxWidth = '150px';
    dateIn.setAttribute('aria-label', 'Note date');
    dateIn.value = draft.dateKey;
    dateIn.addEventListener('change', () => { draft.dateKey = dateIn.value || getTodayISO(); });
    hRow.append(hTitle, dateIn);

    const searchIn = document.createElement('input');
    searchIn.type = 'search';
    searchIn.className = 'ctrl-input';
    searchIn.placeholder = 'Filter squad players...';
    searchIn.value = draft.squadFilter;
    searchIn.addEventListener('input', () => {
      draft.squadFilter = searchIn.value;
      render();
    });

    const sub = document.createElement('div');
    sub.className = 'muted';
    sub.textContent = 'Tap any player to record a voice note or jot a quick text note — syncs straight to their Coach Portal team profile.';
    headerCard.append(hRow, searchIn, sub);
    wrap.appendChild(headerCard);

    if (!squad.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = rosterLoadingKey === activeTeam.name.toLowerCase()
        ? `Loading ${activeTeam.name} squad roster...`
        : 'No players found for this team yet. Add players in Coach Portal or GameDay.';
      wrap.appendChild(emp);
      return;
    }

    const q = draft.squadFilter.trim().toLowerCase();
    const visible = q ? squad.filter((n) => n.toLowerCase().includes(q)) : squad;

    const listWrap = document.createElement('div');
    listWrap.className = 'field-player-notes-list';

    for (const pName of visible) {
      const pKey = pName.toLowerCase();
      const isOpen = draft.selectedSquadPlayer.toLowerCase() === pKey;
      const plan = getTeamPlayerPlan(activeTeam, pName);
      const queuedForPlayer = outbox.filter((it) => (
        it
        && (it.type === 'team_player_note' || it.type === 'team_player_voice_memo')
        && String(it.teamName || '').toLowerCase() === activeTeam.name.toLowerCase()
        && String(it.playerName || '').toLowerCase() === pKey
      ));
      const voiceCount = plan.notes.filter((n) => n.kind === 'voice').length
        + queuedForPlayer.filter((it) => it.type === 'team_player_voice_memo').length;
      const totalNotes = plan.notes.length + queuedForPlayer.length;
      const activeDrills = plan.drills.filter((d) => d.status !== 'done');

      const card = document.createElement('section');
      card.className = `card field-player-note-card${isOpen ? ' active' : ''}`;

      const headBtn = document.createElement('button');
      headBtn.type = 'button';
      headBtn.className = 'field-player-note-head';
      headBtn.setAttribute('aria-expanded', String(isOpen));

      const left = document.createElement('span');
      left.className = 'field-player-note-title';
      const chev = document.createElement('span');
      chev.className = 'muted';
      chev.textContent = isOpen ? '▾' : '▸';
      const nm = document.createElement('strong');
      nm.textContent = pName;
      left.append(chev, nm);

      const badges = document.createElement('span');
      badges.className = 'field-player-note-badges';
      if (totalNotes > 0) {
        const np = document.createElement('span');
        np.className = 'pill pill-ok';
        np.textContent = voiceCount > 0 ? `${totalNotes} (${voiceCount} voice)` : `${totalNotes} note${totalNotes === 1 ? '' : 's'}`;
        badges.appendChild(np);
      }
      if (activeDrills.length > 0) {
        const dp = document.createElement('span');
        dp.className = 'pill';
        dp.textContent = `${activeDrills.length} drill${activeDrills.length === 1 ? '' : 's'}`;
        badges.appendChild(dp);
      }
      if (plan.focusAreas.length > 0) {
        const fp = document.createElement('span');
        fp.className = 'pill';
        fp.textContent = `${plan.focusAreas.length} focus`;
        badges.appendChild(fp);
      }
      if (!totalNotes && !activeDrills.length && !plan.focusAreas.length) {
        const ep = document.createElement('span');
        ep.className = 'muted';
        ep.style.fontSize = '0.78rem';
        ep.textContent = 'Tap to record';
        badges.appendChild(ep);
      }
      headBtn.append(left, badges);
      headBtn.addEventListener('click', () => {
        if (recording && recordingPlayer.toLowerCase() !== pKey) {
          onToast?.('Stop the current recording first.');
          return;
        }
        if (isOpen) {
          draft.selectedSquadPlayer = '';
        } else {
          draft.selectedSquadPlayer = pName;
          draft.noteText = '';
          draft.memoTitle = '';
          draft.memoNote = '';
          draft.tags.clear();
          if (draft.previewForPlayer.toLowerCase() !== pKey) {
            revokePreviewUrl();
            draft.previewBlob = null;
            draft.previewMime = '';
            draft.previewDurationSec = 0;
            draft.previewForPlayer = '';
          }
        }
        render();
      });
      card.appendChild(headBtn);

      if (isOpen) {
        const body = document.createElement('div');
        body.className = 'field-player-note-body';

        // Glance at Coach Portal Focus Areas & Drills if present
        if (plan.focusAreas.length || activeDrills.length) {
          const glance = document.createElement('div');
          glance.className = 'field-player-glance';
          if (plan.focusAreas.length) {
            const fl = document.createElement('div');
            fl.className = 'muted';
            fl.innerHTML = '';
            const b = document.createElement('strong');
            b.textContent = 'Focus: ';
            fl.append(b, document.createTextNode(plan.focusAreas.map((f) => f.text).filter(Boolean).join(' · ')));
            glance.appendChild(fl);
          }
          if (activeDrills.length) {
            const dl = document.createElement('div');
            dl.className = 'muted';
            const b = document.createElement('strong');
            b.textContent = 'Drills: ';
            dl.append(b, document.createTextNode(activeDrills.map((d) => d.title).filter(Boolean).join(' · ')));
            glance.appendChild(dl);
          }
          body.appendChild(glance);
        }

        // Voice Note recorder for this player
        const isRecThis = recording && recordingPlayer.toLowerCase() === pKey;
        const hasPreviewThis = Boolean(draft.previewBlob && draft.previewForPlayer.toLowerCase() === pKey && !recording);
        const vBox = document.createElement('div');
        vBox.className = 'field-player-subbox';
        const vHead = document.createElement('div');
        vHead.className = 'card-head';
        const vLbl = document.createElement('span');
        vLbl.className = 'section-label';
        vLbl.textContent = `Voice Note · ${pName.split(' ')[0]}`;
        const clockEl = document.createElement('span');
        clockEl.className = `rec-clock${isRecThis ? ' active' : ''}`;
        clockEl.textContent = isRecThis
          ? formatSec((Date.now() - recStartedAt) / 1000)
          : (hasPreviewThis ? formatSec(draft.previewDurationSec) : '00:00');
        vHead.append(vLbl, clockEl);

        const vBtns = document.createElement('div');
        vBtns.className = 'btn-group';
        const recBtn = document.createElement('button');
        recBtn.type = 'button';
        recBtn.className = isRecThis ? 'btn btn-danger-soft' : 'btn btn-primary';
        recBtn.textContent = isRecThis ? 'Stop Recording' : (hasPreviewThis ? 'Record Again' : 'Record Voice Note');
        recBtn.addEventListener('click', () => toggleRecording(clockEl, recBtn, pName));
        vBtns.appendChild(recBtn);

        if (hasPreviewThis) {
          const discBtn = document.createElement('button');
          discBtn.type = 'button';
          discBtn.className = 'btn';
          discBtn.textContent = 'Discard';
          discBtn.addEventListener('click', () => {
            revokePreviewUrl();
            draft.previewBlob = null;
            draft.previewMime = '';
            draft.previewDurationSec = 0;
            draft.previewForPlayer = '';
            render();
          });
          vBtns.appendChild(discBtn);
        }
        vBox.append(vHead, vBtns);

        if (hasPreviewThis) {
          if (!previewUrl) previewUrl = URL.createObjectURL(draft.previewBlob);
          const audio = document.createElement('audio');
          audio.className = 'memo-audio';
          audio.controls = true;
          audio.src = previewUrl;
          vBox.appendChild(audio);

          const vTitleIn = document.createElement('input');
          vTitleIn.type = 'text';
          vTitleIn.className = 'ctrl-input';
          vTitleIn.placeholder = 'Optional title (e.g. Batting reflection)';
          vTitleIn.value = draft.memoTitle;
          vTitleIn.addEventListener('input', () => { draft.memoTitle = vTitleIn.value; });

          const saveVBtn = document.createElement('button');
          saveVBtn.type = 'button';
          saveVBtn.className = 'btn btn-emerald';
          saveVBtn.textContent = `Save Voice Note for ${pName.split(' ')[0]}`;
          saveVBtn.addEventListener('click', async () => {
            if (!draft.previewBlob) return;
            const ext = extFromMime(draft.previewMime || draft.previewBlob.type);
            const recId = `vo_tp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            await onQueueMemo?.({
              type: 'team_player_voice_memo',
              teamName: activeTeam.name,
              playerName: pName,
              dateKey: draft.dateKey || getTodayISO(),
              recordingId: recId,
              fileName: `${recId}.${ext}`,
              mimeType: draft.previewMime || draft.previewBlob.type || 'audio/webm',
              durationSec: draft.previewDurationSec || 1,
              title: draft.memoTitle.trim() || `${pName.split(' ')[0]} Voice Note`,
              note: draft.memoNote.trim(),
              tags: Array.from(draft.tags),
              author: st.access?.user?.displayName || 'Field Voice',
              blob: draft.previewBlob
            });
            revokePreviewUrl();
            draft.previewBlob = null;
            draft.previewMime = '';
            draft.previewDurationSec = 0;
            draft.previewForPlayer = '';
            draft.memoTitle = '';
            draft.memoNote = '';
            render();
          });
          vBox.append(vTitleIn, saveVBtn);
        }
        body.appendChild(vBox);

        // Quick Text Note for this player
        const tBox = document.createElement('div');
        tBox.className = 'field-player-subbox';
        const tLbl = document.createElement('span');
        tLbl.className = 'section-label';
        tLbl.textContent = `Text Note · ${pName.split(' ')[0]}`;
        const ta = document.createElement('textarea');
        ta.className = 'ctrl-textarea';
        ta.rows = 3;
        ta.placeholder = `Jot a quick note for ${pName.split(' ')[0]} (what worked, feel, next focus)...`;
        ta.value = draft.noteText;
        ta.addEventListener('input', () => { draft.noteText = ta.value; });

        const chipRow = document.createElement('div');
        chipRow.className = 'chip-grid';
        for (const tag of QUICK_TAGS) {
          const chip = document.createElement('button');
          chip.type = 'button';
          const active = draft.tags.has(tag);
          chip.className = `tap-chip${active ? ' selected' : ''}`;
          chip.setAttribute('aria-pressed', String(active));
          chip.textContent = tag;
          chip.addEventListener('click', () => {
            if (draft.tags.has(tag)) draft.tags.delete(tag);
            else draft.tags.add(tag);
            render();
          });
          chipRow.appendChild(chip);
        }

        const saveTBtn = document.createElement('button');
        saveTBtn.type = 'button';
        saveTBtn.className = 'btn btn-primary';
        saveTBtn.textContent = `Save Text Note for ${pName.split(' ')[0]}`;
        saveTBtn.addEventListener('click', async () => {
          const text = draft.noteText.trim();
          if (!text) {
            onToast?.('Enter a note first.');
            ta.focus();
            return;
          }
          await onQueueMemo?.({
            type: 'team_player_note',
            noteId: `tn_field_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            teamName: activeTeam.name,
            playerName: pName,
            dateKey: draft.dateKey || getTodayISO(),
            tags: Array.from(draft.tags),
            text,
            author: st.access?.user?.displayName || 'Field Note'
          });
          draft.noteText = '';
          draft.tags.clear();
          render();
        });
        tBox.append(tLbl, ta, chipRow, saveTBtn);
        body.appendChild(tBox);

        // Saved & Queued Notes for this player
        if (plan.notes.length || queuedForPlayer.length) {
          const histBox = document.createElement('div');
          histBox.className = 'field-player-subbox';
          const hLbl = document.createElement('span');
          hLbl.className = 'section-label';
          hLbl.textContent = `Saved Notes (${plan.notes.length + queuedForPlayer.length})`;
          histBox.appendChild(hLbl);

          for (const qItem of queuedForPlayer) {
            const row = document.createElement('div');
            row.className = 'outbox-item';
            const top = document.createElement('div');
            top.className = 'card-head';
            const stEl = document.createElement('strong');
            stEl.textContent = qItem.type === 'team_player_voice_memo'
              ? `${qItem.title || 'Voice Note'} (${formatSec(qItem.durationSec)})`
              : (qItem.dateKey || 'Today');
            const pb = document.createElement('span');
            pb.className = 'pill pill-warn';
            pb.textContent = 'Queued Offline';
            top.append(stEl, pb);
            row.appendChild(top);
            if (qItem.text) {
              const tx = document.createElement('div');
              tx.className = 'muted';
              tx.textContent = qItem.text;
              row.appendChild(tx);
            }
            if (qItem.type === 'team_player_voice_memo' && qItem.blob instanceof Blob) {
              const u = URL.createObjectURL(qItem.blob);
              outboxUrls.push(u);
              const aud = document.createElement('audio');
              aud.className = 'memo-audio';
              aud.controls = true;
              aud.src = u;
              row.appendChild(aud);
            }
            histBox.appendChild(row);
          }

          for (const note of plan.notes.slice(0, 8)) {
            const row = document.createElement('div');
            row.className = 'outbox-item';
            const top = document.createElement('div');
            top.className = 'card-head';
            const stEl = document.createElement('strong');
            stEl.textContent = note.kind === 'voice'
              ? `${note.title || 'Voice Note'}${note.durationSec ? ` (${formatSec(note.durationSec)})` : ''}`
              : (note.dateKey || 'Note');
            const pb = document.createElement('span');
            pb.className = 'pill';
            pb.textContent = note.kind === 'voice' ? 'Voice' : (note.author || 'Note');
            top.append(stEl, pb);
            row.appendChild(top);
            if (note.text) {
              const tx = document.createElement('div');
              tx.className = 'muted';
              tx.textContent = note.text;
              row.appendChild(tx);
            }
            if (note.kind === 'voice') {
              const slot = document.createElement('div');
              const pBtn = document.createElement('button');
              pBtn.type = 'button';
              pBtn.className = 'btn';
              pBtn.textContent = 'Play Voice Note';
              pBtn.addEventListener('click', async () => {
                pBtn.disabled = true;
                pBtn.textContent = 'Loading...';
                try {
                  const res = await resolveRecordingPlaybackUrl(note);
                  const url = res?.url || note.url || '';
                  if (!url) throw new Error('Audio unavailable offline');
                  const aud = document.createElement('audio');
                  aud.className = 'memo-audio';
                  aud.controls = true;
                  aud.autoplay = true;
                  aud.src = url;
                  slot.innerHTML = '';
                  slot.appendChild(aud);
                } catch (err) {
                  pBtn.disabled = false;
                  pBtn.textContent = 'Play Voice Note';
                  onToast?.(err?.message || 'Could not play audio');
                }
              });
              slot.appendChild(pBtn);
              row.appendChild(slot);
            }
            histBox.appendChild(row);
          }
          body.appendChild(histBox);
        }

        card.appendChild(body);
      }

      listWrap.appendChild(card);
    }

    wrap.appendChild(listWrap);
  }

  function render() {
    revokeOutboxUrls();
    const st = getState?.() || {};
    const { players, teams, activeTeam } = getTargets();
    const outbox = Array.isArray(st.outbox) ? st.outbox : [];
    const syncItems = outbox
      .filter((it) => it && (
        it.type === 'team_player_note'
        || it.type === 'team_player_voice_memo'
        || it.type === 'voice_memo'
        || it.type === 'player_note'
        || it.type === 'team_note'
        || it.type === 'session_update'
        || it.type === 'field_plan_save'
      ))
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'field-panel-wrap';

    // Mode Switcher Card
    const targetCard = document.createElement('section');
    targetCard.className = 'card';
    const segRow = document.createElement('div');
    segRow.className = 'card-head';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [val, label] of [['team_players', 'Team Players'], ['team', 'Team Note'], ['player', 'Player Portal']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${draft.targetType === val ? ' active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => {
        if (recording) {
          onToast?.('Stop the current recording first.');
          return;
        }
        draft.targetType = val;
        render();
      });
      seg.appendChild(b);
    }

    const visLbl = document.createElement('div');
    visLbl.className = 'btn-group';
    if (draft.targetType === 'player') {
      const visSeg = document.createElement('div');
      visSeg.className = 'segmented';
      for (const [vVal, vLbl] of [['player', 'Player & Coach'], ['coach', 'Coach Only']]) {
        const vb = document.createElement('button');
        vb.type = 'button';
        vb.className = `seg-btn${draft.visibility === vVal ? ' active' : ''}`;
        vb.textContent = vLbl;
        vb.addEventListener('click', () => {
          draft.visibility = vVal;
          render();
        });
        visSeg.appendChild(vb);
      }
      visLbl.appendChild(visSeg);
    }
    segRow.append(seg, visLbl);
    targetCard.appendChild(segRow);

    if (draft.targetType !== 'team_players') {
      const row = document.createElement('div');
      row.className = 'field-row';

      const tgtLbl = document.createElement('label');
      tgtLbl.className = 'field-label';
      tgtLbl.textContent = draft.targetType === 'team' ? 'Team' : 'Player Portal';
      const tgtSel = document.createElement('select');
      tgtSel.className = 'ctrl-select';
      tgtSel.setAttribute('aria-label', 'Memo target');
      const items = draft.targetType === 'team' ? teams : players;
      if (!items.length) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = `No cached ${draft.targetType}s`;
        tgtSel.appendChild(o);
        tgtSel.disabled = true;
      } else {
        for (const it of items) {
          const o = document.createElement('option');
          o.value = it.name;
          o.textContent = draft.targetType === 'team' && it.isFavorite ? `★ ${it.name}` : it.name;
          if (it.name === getActiveTargetName()) o.selected = true;
          tgtSel.appendChild(o);
        }
      }
      tgtSel.addEventListener('change', () => {
        if (draft.targetType === 'team') draft.teamName = tgtSel.value;
        else draft.playerName = tgtSel.value;
      });
      tgtLbl.appendChild(tgtSel);

      const dateLbl = document.createElement('label');
      dateLbl.className = 'field-label';
      dateLbl.textContent = 'Session Date';
      const dateIn = document.createElement('input');
      dateIn.type = 'date';
      dateIn.className = 'ctrl-input';
      dateIn.value = draft.dateKey;
      dateIn.addEventListener('change', () => { draft.dateKey = dateIn.value || getTodayISO(); });
      dateLbl.appendChild(dateIn);

      row.append(tgtLbl, dateLbl);
      targetCard.appendChild(row);
    }
    wrap.appendChild(targetCard);

    if (draft.targetType === 'team_players') {
      renderTeamPlayersMode(wrap, st, activeTeam, outbox);
    } else {
      const grid = document.createElement('div');
      grid.className = 'memo-grid';

      // Voice Recorder card
      const recCard = document.createElement('section');
      recCard.className = 'card';
      const recHead = document.createElement('div');
      recHead.className = 'card-head';
      const recTitle = document.createElement('span');
      recTitle.className = 'section-label';
      recTitle.textContent = 'Voice Memo';
      const clockEl = document.createElement('span');
      clockEl.className = `rec-clock${recording ? ' active' : ''}`;
      clockEl.textContent = recording ? formatSec((Date.now() - recStartedAt) / 1000) : (draft.previewDurationSec ? formatSec(draft.previewDurationSec) : '00:00');
      recHead.append(recTitle, clockEl);

      const recBtnRow = document.createElement('div');
      recBtnRow.className = 'btn-group';
      const recBtn = document.createElement('button');
      recBtn.type = 'button';
      recBtn.className = recording ? 'btn btn-danger-soft' : 'btn btn-primary';
      recBtn.textContent = recording ? 'Stop Recording' : (draft.previewBlob ? 'Record Again' : 'Start Recording');
      recBtn.addEventListener('click', () => toggleRecording(clockEl, recBtn, ''));
      recBtnRow.appendChild(recBtn);

      if (draft.previewBlob && !recording) {
        const clearRecBtn = document.createElement('button');
        clearRecBtn.type = 'button';
        clearRecBtn.className = 'btn';
        clearRecBtn.textContent = 'Discard';
        clearRecBtn.addEventListener('click', () => {
          revokePreviewUrl();
          draft.previewBlob = null;
          draft.previewMime = '';
          draft.previewDurationSec = 0;
          draft.previewForPlayer = '';
          render();
        });
        recBtnRow.appendChild(clearRecBtn);
      }

      recCard.append(recHead, recBtnRow);

      if (draft.previewBlob && !recording) {
        if (!previewUrl) previewUrl = URL.createObjectURL(draft.previewBlob);
        const audio = document.createElement('audio');
        audio.className = 'memo-audio';
        audio.controls = true;
        audio.src = previewUrl;
        recCard.appendChild(audio);
      }

      const titleIn = document.createElement('input');
      titleIn.type = 'text';
      titleIn.className = 'ctrl-input';
      titleIn.placeholder = 'Optional memo title (e.g. Front-foot balance)';
      titleIn.value = draft.memoTitle;
      titleIn.addEventListener('input', () => { draft.memoTitle = titleIn.value; });

      const noteIn = document.createElement('input');
      noteIn.type = 'text';
      noteIn.className = 'ctrl-input';
      noteIn.placeholder = 'Short caption (optional)';
      noteIn.value = draft.memoNote;
      noteIn.addEventListener('input', () => { draft.memoNote = noteIn.value; });

      const saveMemoBtn = document.createElement('button');
      saveMemoBtn.type = 'button';
      saveMemoBtn.className = 'btn btn-emerald';
      saveMemoBtn.textContent = 'Save Voice Memo';
      saveMemoBtn.disabled = !draft.previewBlob || recording || !getActiveTargetName();
      saveMemoBtn.addEventListener('click', async () => {
        const targetName = getActiveTargetName();
        if (!draft.previewBlob || !targetName) return;
        const ext = extFromMime(draft.previewMime || draft.previewBlob.type);
        const recId = `vo_field_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await onQueueMemo?.({
          type: 'voice_memo',
          targetType: draft.targetType,
          playerName: draft.targetType === 'player' ? targetName : '',
          teamName: draft.targetType === 'team' ? targetName : '',
          dateKey: draft.dateKey || getTodayISO(),
          visibility: draft.targetType === 'player' ? draft.visibility : 'coach',
          recordingId: recId,
          fileName: `${recId}.${ext}`,
          mimeType: draft.previewMime || draft.previewBlob.type || 'audio/webm',
          durationSec: draft.previewDurationSec || 1,
          title: draft.memoTitle.trim() || 'Field Voice Memo',
          note: draft.memoNote.trim(),
          blob: draft.previewBlob
        });
        revokePreviewUrl();
        draft.previewBlob = null;
        draft.previewMime = '';
        draft.previewDurationSec = 0;
        draft.previewForPlayer = '';
        draft.memoTitle = '';
        draft.memoNote = '';
        render();
      });

      recCard.append(titleIn, noteIn, saveMemoBtn);

      // Quick Note card
      const noteCard = document.createElement('section');
      noteCard.className = 'card';
      const noteLbl = document.createElement('span');
      noteLbl.className = 'section-label';
      noteLbl.textContent = 'Quick Field Note';
      const ta = document.createElement('textarea');
      ta.className = 'ctrl-textarea';
      ta.placeholder = 'Log quick observations at the oval — syncs automatically when back online.';
      ta.value = draft.noteText;
      ta.addEventListener('input', () => { draft.noteText = ta.value; });

      const chipRow = document.createElement('div');
      chipRow.className = 'chip-grid';
      for (const tag of QUICK_TAGS) {
        const chip = document.createElement('button');
        chip.type = 'button';
        const active = draft.tags.has(tag);
        chip.className = `tap-chip${active ? ' selected' : ''}`;
        chip.setAttribute('aria-pressed', String(active));
        chip.textContent = tag;
        chip.addEventListener('click', () => {
          if (draft.tags.has(tag)) draft.tags.delete(tag);
          else draft.tags.add(tag);
          render();
        });
        chipRow.appendChild(chip);
      }

      const saveNoteBtn = document.createElement('button');
      saveNoteBtn.type = 'button';
      saveNoteBtn.className = 'btn btn-primary';
      saveNoteBtn.textContent = 'Save Note';
      saveNoteBtn.disabled = !getActiveTargetName();
      saveNoteBtn.addEventListener('click', async () => {
        const targetName = getActiveTargetName();
        const text = draft.noteText.trim();
        if (!targetName || !text) {
          onToast?.('Enter a note first.');
          ta.focus();
          return;
        }
        const tags = Array.from(draft.tags);
        if (draft.targetType === 'team') {
          await onQueueMemo?.({
            type: 'team_note',
            teamName: targetName,
            dateKey: draft.dateKey || getTodayISO(),
            tags,
            text
          });
        } else {
          await onQueueMemo?.({
            type: 'player_note',
            commentId: `c_field_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            playerName: targetName,
            dateKey: draft.dateKey || getTodayISO(),
            tags,
            text,
            author: st.access?.user?.displayName || 'Coach'
          });
        }
        draft.noteText = '';
        draft.tags.clear();
        render();
      });

      noteCard.append(noteLbl, ta, chipRow, saveNoteBtn);
      grid.append(recCard, noteCard);
      wrap.appendChild(grid);
    }

    // Sync Queue / Local Memos card
    const qCard = document.createElement('section');
    qCard.className = 'card';
    const qHead = document.createElement('div');
    qHead.className = 'card-head';
    const qTitle = document.createElement('span');
    qTitle.className = 'section-label';
    qTitle.textContent = `Sync Queue (${syncItems.length})`;
    const qSyncBtn = document.createElement('button');
    qSyncBtn.type = 'button';
    qSyncBtn.className = 'btn';
    qSyncBtn.textContent = 'Sync Now';
    qSyncBtn.disabled = !syncItems.length || !st.online || Boolean(st.syncing);
    qSyncBtn.addEventListener('click', () => onSyncNow?.());
    qHead.append(qTitle, qSyncBtn);
    qCard.appendChild(qHead);

    if (!syncItems.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'All notes, voice memos, timer updates, and field plans are synced.';
      qCard.appendChild(emp);
    } else {
      const list = document.createElement('div');
      list.className = 'outbox-list';
      for (const item of syncItems) {
        const el = document.createElement('div');
        el.className = 'outbox-item';
        const top = document.createElement('div');
        top.className = 'card-head';

        const titleTxt = document.createElement('strong');
        const target = item.playerName && item.teamName
          ? `${item.playerName} (${item.teamName})`
          : (item.teamName || item.playerName || 'Workspace');
        const kindLabel = item.type === 'team_player_voice_memo'
          ? `Player Voice (${formatSec(item.durationSec)})`
          : item.type === 'team_player_note'
            ? 'Player Text Note'
            : item.type === 'voice_memo'
              ? `Voice Memo (${formatSec(item.durationSec)})`
              : item.type === 'player_note'
                ? 'Portal Note'
                : item.type === 'team_note'
                  ? 'Team Note'
                  : item.type === 'field_plan_save'
                    ? 'Field Plan'
                    : item.type === 'gameday_save'
                      ? 'GameDay Match'
                      : item.type === 'session_delete'
                        ? 'Session Delete'
                        : 'Session Update';
        titleTxt.textContent = `${kindLabel} · ${target}`;

        const badge = document.createElement('span');
        badge.className = `pill ${item.status === 'failed' ? 'pill-err' : 'pill-warn'}`;
        badge.textContent = item.status === 'failed'
          ? `Sync Failed${item.lastError ? `: ${item.lastError}` : ''}`
          : 'Queued Offline';
        top.append(titleTxt, badge);
        el.appendChild(top);

        if (item.title || item.text || item.note) {
          const body = document.createElement('div');
          body.className = 'muted';
          body.textContent = item.text || [item.title, item.note].filter(Boolean).join(' — ');
          el.appendChild(body);
        }

        let downloadUrl = '';
        if ((item.type === 'voice_memo' || item.type === 'team_player_voice_memo') && item.blob instanceof Blob) {
          downloadUrl = URL.createObjectURL(item.blob);
          outboxUrls.push(downloadUrl);
          const aud = document.createElement('audio');
          aud.className = 'memo-audio';
          aud.controls = true;
          aud.src = downloadUrl;
          el.appendChild(aud);
        }

        const acts = document.createElement('div');
        acts.className = 'btn-group';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn';
        retryBtn.textContent = 'Retry Sync';
        retryBtn.disabled = !st.online || Boolean(st.syncing);
        retryBtn.addEventListener('click', () => onSyncNow?.());
        acts.appendChild(retryBtn);

        if (downloadUrl) {
          const dl = document.createElement('a');
          dl.className = 'btn';
          dl.href = downloadUrl;
          dl.download = item.fileName || 'field-memo.webm';
          dl.textContent = 'Download';
          acts.appendChild(dl);
        }

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn btn-danger-soft';
        rmBtn.textContent = 'Remove';
        rmBtn.addEventListener('click', async () => {
          if (!(await confirmDialog('Remove this queued item?', { danger: true, title: 'Remove Queued Item', confirmLabel: 'Remove' }))) return;
          await onDeleteOutboxItem?.(item.id);
        });
        acts.appendChild(rmBtn);
        el.appendChild(acts);
        list.appendChild(el);
      }
      qCard.appendChild(list);
    }

    wrap.appendChild(qCard);
    container.appendChild(wrap);
  }

  function destroy() {
    stopRecTimer();
    stopTracks();
    revokePreviewUrl();
    revokeOutboxUrls();
  }

  return { render, destroy };
}
