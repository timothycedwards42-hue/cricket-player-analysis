export function renderLiveBar(container, live, handlers) {
  container.innerHTML = '';
  if (!live || !live.active) return;

  const bar = document.createElement('div');
  bar.className = 'live-bar';

  // Left: live indicator, room code, participants
  const left = document.createElement('div');
  left.className = 'live-bar-group';

  const dot = document.createElement('span');
  dot.className = `live-dot${live.connected ? '' : ' connecting'}`;

  const codePill = document.createElement('span');
  codePill.className = 'live-code';
  codePill.textContent = live.connected
    ? `LIVE · ${live.roomCode.toUpperCase()}`
    : `CONNECTING · ${live.roomCode.toUpperCase()}`;

  left.append(dot, codePill);

  const peersWrap = document.createElement('div');
  peersWrap.className = 'live-peers';
  const peers = Array.isArray(live.peers) ? live.peers : [];
  for (const p of peers) {
    const chip = document.createElement('span');
    chip.className = `pill${p.voice ? ' pill-batting' : ''}`;
    const roleTag = p.role === 'host' ? ' (Host)' : '';
    const micTag = p.voice ? ' · Mic' : '';
    chip.textContent = `${p.name || 'Coach'}${roleTag}${micTag}`;
    peersWrap.appendChild(chip);
  }
  if (!peers.length) {
    const wait = document.createElement('span');
    wait.className = 'finding-meta';
    wait.textContent = 'Waiting for viewers...';
    peersWrap.appendChild(wait);
  }
  left.appendChild(peersWrap);

  // Right: actions & voice controls
  const right = document.createElement('div');
  right.className = 'live-bar-group';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'btn';
  copyBtn.textContent = 'Copy Invite Link';
  copyBtn.addEventListener('click', () => handlers.onCopyLiveLink());
  right.appendChild(copyBtn);

  const laserBtn = document.createElement('button');
  laserBtn.type = 'button';
  laserBtn.className = `btn${live.laserMode ? ' btn-primary' : ''}`;
  laserBtn.textContent = live.laserMode ? 'Laser: On' : 'Laser';
  laserBtn.title = 'Point on the video frame — visible live to everyone in the room';
  laserBtn.addEventListener('click', () => handlers.onToggleLaser());
  right.appendChild(laserBtn);

  if (live.role === 'host') {
    const coBtn = document.createElement('button');
    coBtn.type = 'button';
    coBtn.className = `btn${live.coControl ? ' btn-primary' : ''}`;
    coBtn.textContent = live.coControl ? 'Co-Control: On' : 'Allow Co-Control';
    coBtn.title = 'Let viewers scrub frames, switch views, and draw live';
    coBtn.addEventListener('click', () => handlers.onToggleCoControl());
    right.appendChild(coBtn);
  } else {
    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'btn';
    syncBtn.textContent = 'Sync to Host';
    syncBtn.addEventListener('click', () => handlers.onRequestSync());
    right.appendChild(syncBtn);
  }

  if (!live.voiceActive) {
    const voiceBtn = document.createElement('button');
    voiceBtn.type = 'button';
    voiceBtn.className = 'btn btn-primary';
    voiceBtn.textContent = 'Join Voice';
    voiceBtn.title = 'Start live browser-to-browser microphone audio';
    voiceBtn.addEventListener('click', () => handlers.onJoinVoice());
    right.appendChild(voiceBtn);
  } else {
    const vPill = document.createElement('span');
    vPill.className = `pill ${live.voiceMuted ? '' : (live.voiceStatus === 'connected' ? 'pill-batting' : 'pill-bowling')}`;
    vPill.textContent = live.voiceMuted
      ? 'Muted'
      : (live.voiceStatus === 'connected'
          ? 'Voice Live'
          : (live.voiceStatus === 'error' ? 'Voice Blocked' : 'Voice Connecting...'));
    right.appendChild(vPill);

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = `btn${live.voiceMuted ? ' btn-active' : ''}`;
    muteBtn.textContent = live.voiceMuted ? 'Unmute' : 'Mute';
    muteBtn.addEventListener('click', () => handlers.onToggleMute());
    right.appendChild(muteBtn);

    const leaveVoiceBtn = document.createElement('button');
    leaveVoiceBtn.type = 'button';
    leaveVoiceBtn.className = 'btn';
    leaveVoiceBtn.textContent = 'Leave Voice';
    leaveVoiceBtn.addEventListener('click', () => handlers.onLeaveVoice());
    right.appendChild(leaveVoiceBtn);
  }

  const endBtn = document.createElement('button');
  endBtn.type = 'button';
  endBtn.className = 'btn btn-active';
  endBtn.textContent = live.role === 'host' ? 'End Live' : 'Leave';
  endBtn.addEventListener('click', () => handlers.onEndLive());
  right.appendChild(endBtn);

  bar.append(left, right);
  container.appendChild(bar);
}
