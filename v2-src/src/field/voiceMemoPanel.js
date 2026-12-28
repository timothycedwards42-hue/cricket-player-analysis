import { confirmDialog } from '../ui/dialogs.js';

const QUICK_TAGS = ['Batting', 'Bowling', 'Fielding', 'Game Sense', 'Next Session'];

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

export function createVoiceMemoPanel(container, {
  getState,
  onQueueMemo,
  onSyncNow,
  onDeleteOutboxItem,
  onToast
} = {}) {
  const draft = {
    targetType: 'player', // 'player' | 'team'
    playerName: '',
    teamName: '',
    dateKey: getTodayISO(),
    visibility: 'player', // 'player' | 'coach'
    memoTitle: '',
    memoNote: '',
    noteText: '',
    tags: new Set(),
    previewBlob: null,
    previewMime: '',
    previewDurationSec: 0
  };

  let mediaRecorder = null;
  let mediaStream = null;
  let recordedChunks = [];
  let recording = false;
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
    return { players, teams };
  }

  function getActiveTargetName() {
    return draft.targetType === 'team' ? draft.teamName : draft.playerName;
  }

  async function toggleRecording(clockEl, recBtn) {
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

      mediaRecorder.addEventListener('dataavailable', (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      });
      mediaRecorder.addEventListener('stop', () => {
        stopRecTimer();
        stopTracks();
        recording = false;
        const actualMime = mediaRecorder?.mimeType || mime || 'audio/webm';
        const blob = new Blob(recordedChunks, { type: actualMime });
        const dur = Math.max(1, Math.round((Date.now() - recStartedAt) / 1000));
        if (blob.size > 0) {
          revokePreviewUrl();
          draft.previewBlob = blob;
          draft.previewMime = actualMime;
          draft.previewDurationSec = dur;
          onToast?.(`Recorded ${formatSec(dur)} audio memo`);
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
      onToast?.(err?.message || 'Microphone permission denied.');
    }
  }

  function render() {
    revokeOutboxUrls();
    const st = getState?.() || {};
    const { players, teams } = getTargets();
    const outbox = Array.isArray(st.outbox) ? st.outbox : [];
    const syncItems = outbox
      .filter((it) => it && (it.type === 'voice_memo' || it.type === 'player_note' || it.type === 'team_note' || it.type === 'session_update' || it.type === 'field_plan_save'))
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'field-panel-wrap';

    // Target card
    const targetCard = document.createElement('section');
    targetCard.className = 'card';
    const segRow = document.createElement('div');
    segRow.className = 'card-head';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [val, label] of [['player', 'Player'], ['team', 'Team']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${draft.targetType === val ? ' active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => {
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

    const row = document.createElement('div');
    row.className = 'field-row';

    const tgtLbl = document.createElement('label');
    tgtLbl.className = 'field-label';
    tgtLbl.textContent = draft.targetType === 'team' ? 'Team' : 'Player';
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
    targetCard.append(segRow, row);
    wrap.appendChild(targetCard);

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
    recBtn.addEventListener('click', () => toggleRecording(clockEl, recBtn));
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
        const target = item.teamName || item.playerName || 'Workspace';
        const kindLabel = item.type === 'voice_memo'
          ? `Voice Memo (${formatSec(item.durationSec)})`
          : item.type === 'player_note'
            ? 'Player Note'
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
        if (item.type === 'voice_memo' && item.blob instanceof Blob) {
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
