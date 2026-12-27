import { resolveRecordingPlaybackUrl } from '../data/supabaseClient.js';
import { isRecordingVisibleToAudience } from '../data/audience.js';
import { confirmDialog } from './dialogs.js';

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (!b || b <= 0) return '';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (!s) return '';
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${String(r).padStart(2, '0')}` : `${r}s`;
}

function triggerDownload(url, fileName) {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'recording.webm';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function renderRecordingsList({
  recordings = [],
  audience,
  showClipLink = false,
  emptyText = 'No saved voiceovers or screen recordings yet.',
  onJumpToClip = null,
  onToggleVisibility = null,
  onDelete = null,
  onToast = null
}) {
  const visible = (Array.isArray(recordings) ? recordings : [])
    .filter((r) => isRecordingVisibleToAudience(r, audience));

  const wrap = document.createElement('div');
  wrap.className = 'recording-list';

  if (!visible.length) {
    const empty = document.createElement('div');
    empty.className = 'kpi-sub';
    empty.textContent = emptyText;
    wrap.appendChild(empty);
    return wrap;
  }

  for (const r of visible) {
    const card = document.createElement('div');
    card.className = 'recording-card';

    const top = document.createElement('div');
    top.className = 'finding-top';

    const title = document.createElement('span');
    title.className = 'drill-name';
    title.textContent = r.title || r.clipTag || (r.withAudio === false ? 'Screen Record' : 'Voiceover');

    const badges = document.createElement('span');
    badges.className = 'finding-top-meta';

    const typePill = document.createElement('span');
    typePill.className = `pill ${r.withAudio === false ? '' : 'pill-accent'}`;
    typePill.textContent = r.withAudio === false ? 'Screen Record' : 'Voiceover';
    badges.appendChild(typePill);

    const isCloud = Boolean(r.storageUrl || r.cloudBlobRowId);
    const syncPill = document.createElement('span');
    syncPill.className = `pill ${isCloud ? 'pill-batting' : ''}`;
    syncPill.textContent = isCloud ? 'Cloud' : 'Local';
    syncPill.title = isCloud
      ? 'Synced to cloud — playable on shared links and other devices'
      : 'Stored in this browser only';
    badges.appendChild(syncPill);

    if (audience?.canSeeCoachOnly && onToggleVisibility) {
      const vis = String(r.visibility || 'player').toLowerCase() === 'coach' ? 'coach' : 'player';
      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = `pill pill-clickable ${vis === 'coach' ? 'pill-bowling' : 'pill-batting'}`;
      visBtn.textContent = vis === 'coach' ? 'Coach Only' : 'Player';
      visBtn.title = 'Click to toggle between Player-visible and Coach Only';
      visBtn.addEventListener('click', () => onToggleVisibility(r));
      badges.appendChild(visBtn);
    }

    top.append(title, badges);
    card.appendChild(top);

    const metaParts = [
      formatDuration(r.durationSec),
      formatBytes(r.sizeBytes),
      r.dateKey && r.dateKey !== 'unknown' ? r.dateKey : '',
      r.author ? `by ${r.author}` : ''
    ].filter(Boolean);
    if (metaParts.length) {
      const meta = document.createElement('div');
      meta.className = 'finding-meta';
      meta.textContent = metaParts.join(' · ');
      card.appendChild(meta);
    }

    const playerSlot = document.createElement('div');
    playerSlot.style.display = 'none';
    let activeObjUrl = '';
    let isOpen = false;

    const closePlayer = () => {
      const vid = playerSlot.querySelector('video');
      if (vid) {
        try { vid.pause(); } catch {}
        vid.removeAttribute('src');
      }
      if (activeObjUrl) {
        URL.revokeObjectURL(activeObjUrl);
        activeObjUrl = '';
      }
      playerSlot.innerHTML = '';
      playerSlot.style.display = 'none';
      isOpen = false;
      playBtn.textContent = 'Play';
      playBtn.classList.remove('btn-primary');
    };

    const actions = document.createElement('div');
    actions.className = 'recording-actions';
    const leftActs = document.createElement('div');
    leftActs.className = 'btn-group';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn';
    playBtn.textContent = 'Play';
    playBtn.addEventListener('click', async () => {
      if (isOpen) {
        closePlayer();
        return;
      }
      playBtn.disabled = true;
      playBtn.textContent = 'Loading...';
      const resolved = await resolveRecordingPlaybackUrl(r);
      playBtn.disabled = false;
      if (!resolved || !resolved.url) {
        playBtn.textContent = 'Play';
        onToast?.('This recording was saved locally on another device.');
        return;
      }
      if (resolved.revoke) activeObjUrl = resolved.url;
      const vid = document.createElement('video');
      vid.className = 'recording-video';
      vid.controls = true;
      vid.playsInline = true;
      vid.autoplay = true;
      vid.src = resolved.url;
      playerSlot.innerHTML = '';
      playerSlot.appendChild(vid);
      playerSlot.style.display = '';
      isOpen = true;
      playBtn.textContent = 'Hide Player';
      playBtn.classList.add('btn-primary');
    });

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn';
    dlBtn.textContent = 'Download';
    dlBtn.addEventListener('click', async () => {
      dlBtn.disabled = true;
      const resolved = await resolveRecordingPlaybackUrl(r);
      dlBtn.disabled = false;
      if (!resolved || !resolved.url) {
        onToast?.('This recording was saved locally on another device.');
        return;
      }
      triggerDownload(resolved.url, r.fileName || 'recording.webm');
      if (resolved.revoke) setTimeout(() => URL.revokeObjectURL(resolved.url), 4000);
    });

    leftActs.append(playBtn, dlBtn);
    if (showClipLink && r.clipId && onJumpToClip) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn';
      jumpBtn.textContent = 'Jump to Clip';
      jumpBtn.addEventListener('click', () => onJumpToClip(r.clipId));
      leftActs.appendChild(jumpBtn);
    }
    actions.appendChild(leftActs);

    if (audience?.canRecord && onDelete) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger-soft';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        const lbl = r.title || r.clipTag || 'this recording';
        if (!(await confirmDialog(`Delete "${lbl}"?`, { danger: true, title: 'Delete Recording' }))) return;
        closePlayer();
        onDelete(r);
      });
      actions.appendChild(delBtn);
    }

    card.append(actions, playerSlot);
    wrap.appendChild(card);
  }

  return wrap;
}
