import { supabase } from './supabaseClient.js';
import { getCommentAuthor } from '../ui/commentThread.js';

const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }
];

function generateRoomCode() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

function makeThrottle(fn, delayMs) {
  let last = 0;
  let timer = null;
  let latestArgs = null;
  return (...args) => {
    latestArgs = args;
    const now = Date.now();
    const rem = delayMs - (now - last);
    if (rem <= 0) {
      if (timer) { clearTimeout(timer); timer = null; }
      last = now;
      fn(...latestArgs);
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        fn(...latestArgs);
      }, rem);
    }
  };
}

export function createLiveSession({
  onStatusChange,
  onSyncRequest,
  onStateSnapshot,
  onStudioFrame,
  onStudioDraw,
  onSplitSync,
  onLaser,
  onRoomEnded,
  onToast
}) {
  const peerId = `p_${Math.random().toString(36).slice(2, 9)}`;
  let channel = null;
  let active = false;
  let roomCode = '';
  let role = 'viewer'; // 'host' | 'viewer'
  let coControl = false;
  let laserMode = false;
  let connected = false;
  let peers = [];

  // WebRTC voice state
  let voiceActive = false;
  let voiceMuted = false;
  let voiceStatus = 'off'; // 'off' | 'connecting' | 'connected' | 'error'
  let localStream = null;
  const pcs = new Map(); // remotePeerId -> { pc, audioEl, iceQueue: [] }

  function getStatus() {
    return {
      active,
      roomCode,
      role,
      peerId,
      connected,
      peers: [...peers],
      coControl,
      laserMode,
      voiceActive,
      voiceMuted,
      voiceStatus
    };
  }

  function emitStatus() {
    onStatusChange?.(getStatus());
  }

  function canControl() {
    return active && (role === 'host' || coControl);
  }

  function sendBroadcast(event, payload) {
    if (!channel || !connected) return;
    try {
      channel.send({ type: 'broadcast', event, payload });
    } catch {}
  }

  const sendStudioFrameThrottled = makeThrottle((data) => {
    sendBroadcast('studio_frame', { ...data, from: peerId });
  }, 45);

  const sendStudioDrawThrottled = makeThrottle((data) => {
    sendBroadcast('studio_draw', { ...data, from: peerId });
  }, 60);

  const sendSplitSyncThrottled = makeThrottle((splitState) => {
    sendBroadcast('split_sync', { splitState, from: peerId });
  }, 50);

  const sendLaserThrottled = makeThrottle((data) => {
    sendBroadcast('laser', { ...data, from: peerId, author: getCommentAuthor() });
  }, 40);

  async function updatePresence() {
    if (!channel || !connected) return;
    try {
      await channel.track({
        peerId,
        name: getCommentAuthor(),
        role,
        voice: voiceActive
      });
    } catch {}
  }

  function recomputeVoiceStatus() {
    if (!voiceActive) {
      voiceStatus = 'off';
      emitStatus();
      return;
    }
    const entries = Array.from(pcs.values());
    if (!entries.length) {
      voiceStatus = 'connecting';
      emitStatus();
      return;
    }
    if (entries.some((e) => e.pc.iceConnectionState === 'connected' || e.pc.iceConnectionState === 'completed')) {
      voiceStatus = 'connected';
    } else if (entries.some((e) => e.pc.iceConnectionState === 'failed')) {
      voiceStatus = 'error';
    } else {
      voiceStatus = 'connecting';
    }
    emitStatus();
  }

  function closePeer(remoteId) {
    const entry = pcs.get(remoteId);
    if (!entry) return;
    pcs.delete(remoteId);
    try { entry.pc.close(); } catch {}
    if (entry.audioEl) {
      try { entry.audioEl.srcObject = null; } catch {}
      try { entry.audioEl.remove(); } catch {}
    }
  }

  function closeAllPeers() {
    for (const id of Array.from(pcs.keys())) closePeer(id);
  }

  function ensurePeerConnection(remoteId) {
    if (pcs.has(remoteId)) return pcs.get(remoteId);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);

    const entry = { pc, audioEl, iceQueue: [] };
    pcs.set(remoteId, entry);

    if (localStream) {
      localStream.getTracks().forEach((track) => {
        try { pc.addTrack(track, localStream); } catch {}
      });
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendBroadcast('rtc_signal', {
          kind: 'voice_ice',
          from: peerId,
          to: remoteId,
          candidate: ev.candidate
        });
      }
    };

    pc.ontrack = (ev) => {
      if (ev.streams && ev.streams[0]) {
        audioEl.srcObject = ev.streams[0];
        audioEl.play().catch(() => {});
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        onToast?.('Voice connection blocked by network — visual sync still active. Try phone/FaceTime for audio.');
      }
      recomputeVoiceStatus();
    };

    return entry;
  }

  async function initiateOffer(remoteId) {
    if (!voiceActive || !localStream || remoteId === peerId) return;
    const entry = ensurePeerConnection(remoteId);
    try {
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      sendBroadcast('rtc_signal', {
        kind: 'voice_offer',
        from: peerId,
        to: remoteId,
        sdp: entry.pc.localDescription
      });
    } catch {}
  }

  async function handleRtcSignal(payload) {
    if (!payload || payload.from === peerId) return;
    if (payload.to && payload.to !== peerId) return;
    const remoteId = payload.from;

    if (payload.kind === 'voice_leave') {
      closePeer(remoteId);
      recomputeVoiceStatus();
      return;
    }

    if (!voiceActive || !localStream) return;

    if (payload.kind === 'voice_join') {
      if (peerId > remoteId) {
        await initiateOffer(remoteId);
      } else {
        sendBroadcast('rtc_signal', { kind: 'voice_ready', from: peerId, to: remoteId });
      }
      return;
    }

    if (payload.kind === 'voice_ready') {
      if (peerId > remoteId) {
        await initiateOffer(remoteId);
      }
      return;
    }

    if (payload.kind === 'voice_offer' && payload.sdp) {
      const entry = ensurePeerConnection(remoteId);
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        while (entry.iceQueue.length) {
          const cand = entry.iceQueue.shift();
          try { await entry.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
        }
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        sendBroadcast('rtc_signal', {
          kind: 'voice_answer',
          from: peerId,
          to: remoteId,
          sdp: entry.pc.localDescription
        });
        recomputeVoiceStatus();
      } catch {}
      return;
    }

    if (payload.kind === 'voice_answer' && payload.sdp) {
      const entry = pcs.get(remoteId);
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        while (entry.iceQueue.length) {
          const cand = entry.iceQueue.shift();
          try { await entry.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
        }
        recomputeVoiceStatus();
      } catch {}
      return;
    }

    if (payload.kind === 'voice_ice' && payload.candidate) {
      const entry = pcs.get(remoteId);
      if (!entry) return;
      if (entry.pc.remoteDescription) {
        try { await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch {}
      } else {
        entry.iceQueue.push(payload.candidate);
      }
    }
  }

  async function joinVoice() {
    if (!active || !connected) {
      onToast?.('Wait for the live room to connect first.');
      return;
    }
    if (voiceActive) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast?.('Microphone audio is not supported in this browser.');
      return;
    }
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    } catch (err) {
      onToast?.(`Microphone access denied: ${err.message}`);
      return;
    }
    voiceActive = true;
    voiceMuted = false;
    voiceStatus = 'connecting';
    await updatePresence();
    emitStatus();

    sendBroadcast('rtc_signal', { kind: 'voice_join', from: peerId });
    for (const p of peers) {
      if (p.peerId !== peerId && p.voice && peerId > p.peerId) {
        await initiateOffer(p.peerId);
      }
    }
    onToast?.('Voice joined — invitees can tap Join Voice to talk');
  }

  function toggleMute() {
    if (!voiceActive || !localStream) return;
    voiceMuted = !voiceMuted;
    localStream.getAudioTracks().forEach((t) => { t.enabled = !voiceMuted; });
    emitStatus();
  }

  async function leaveVoice() {
    if (voiceActive) {
      sendBroadcast('rtc_signal', { kind: 'voice_leave', from: peerId });
    }
    voiceActive = false;
    voiceMuted = false;
    voiceStatus = 'off';
    closeAllPeers();
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    if (connected) await updatePresence();
    emitStatus();
  }

  async function cleanupChannel() {
    await leaveVoice();
    if (channel) {
      try { await supabase.removeChannel(channel); } catch {}
      channel = null;
    }
    active = false;
    roomCode = '';
    role = 'viewer';
    coControl = false;
    laserMode = false;
    connected = false;
    peers = [];
    emitStatus();
  }

  async function connectRoom(code, nextRole) {
    await cleanupChannel();
    const cleanCode = String(code || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!cleanCode) return '';

    roomCode = cleanCode;
    role = nextRole;
    active = true;
    connected = false;
    coControl = false;
    laserMode = false;
    peers = [{ peerId, name: getCommentAuthor(), role, voice: false }];
    emitStatus();

    const ch = supabase.channel(`cpa_live_${cleanCode}`, {
      config: {
        broadcast: { self: false },
        presence: { key: peerId }
      }
    });
    channel = ch;

    ch.on('presence', { event: 'sync' }, () => {
      const stateMap = ch.presenceState() || {};
      const nextPeers = [];
      const presentIds = new Set();
      for (const [key, list] of Object.entries(stateMap)) {
        const meta = Array.isArray(list) && list.length ? list[list.length - 1] : {};
        const id = meta.peerId || key;
        presentIds.add(id);
        nextPeers.push({
          peerId: id,
          name: meta.name || 'Coach',
          role: meta.role || 'viewer',
          voice: Boolean(meta.voice)
        });
      }
      // Host sorted first
      nextPeers.sort((a, b) => (a.role === 'host' ? -1 : (b.role === 'host' ? 1 : a.name.localeCompare(b.name))));
      peers = nextPeers;
      for (const remoteId of Array.from(pcs.keys())) {
        if (!presentIds.has(remoteId)) closePeer(remoteId);
      }
      recomputeVoiceStatus();
      emitStatus();
    });

    ch.on('broadcast', { event: 'sync_request' }, ({ payload }) => {
      if (role === 'host') onSyncRequest?.(payload?.from);
    });
    ch.on('broadcast', { event: 'state_snapshot' }, ({ payload }) => {
      if (!payload) return;
      if (role !== 'host' && payload.coControl !== undefined) {
        coControl = Boolean(payload.coControl);
        emitStatus();
      }
      onStateSnapshot?.(payload);
    });
    ch.on('broadcast', { event: 'co_control' }, ({ payload }) => {
      coControl = Boolean(payload?.enabled);
      emitStatus();
      onToast?.(coControl ? 'Co-control enabled — anyone can control view & drawings' : 'Host locked control');
    });
    ch.on('broadcast', { event: 'studio_frame' }, ({ payload }) => {
      if (payload) onStudioFrame?.(payload);
    });
    ch.on('broadcast', { event: 'studio_draw' }, ({ payload }) => {
      if (payload) onStudioDraw?.(payload);
    });
    ch.on('broadcast', { event: 'split_sync' }, ({ payload }) => {
      if (payload?.splitState) onSplitSync?.(payload);
    });
    ch.on('broadcast', { event: 'laser' }, ({ payload }) => {
      if (payload) onLaser?.(payload);
    });
    ch.on('broadcast', { event: 'room_ended' }, async () => {
      if (role !== 'host') {
        await cleanupChannel();
        onRoomEnded?.();
      }
    });
    ch.on('broadcast', { event: 'rtc_signal' }, ({ payload }) => {
      handleRtcSignal(payload);
    });

    ch.subscribe(async (status) => {
      if (ch !== channel) return;
      if (status === 'SUBSCRIBED') {
        connected = true;
        await updatePresence();
        emitStatus();
        if (role === 'viewer') {
          sendBroadcast('sync_request', { from: peerId });
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        connected = false;
        emitStatus();
        onToast?.('Live room connection issue — check internet connection.');
      }
    });

    return cleanCode;
  }

  async function startRoom() {
    const code = generateRoomCode();
    return connectRoom(code, 'host');
  }

  async function joinRoom(code) {
    return connectRoom(code, 'viewer');
  }

  async function leaveRoom() {
    if (role === 'host' && connected) {
      sendBroadcast('room_ended', { from: peerId });
    }
    await cleanupChannel();
  }

  function setCoControl(enabled) {
    if (role !== 'host') return;
    coControl = Boolean(enabled);
    sendBroadcast('co_control', { enabled: coControl, from: peerId });
    emitStatus();
  }

  function setLaserMode(enabled) {
    laserMode = Boolean(enabled);
    emitStatus();
  }

  function sendSnapshot(snapshot) {
    if (!canControl()) return;
    sendBroadcast('state_snapshot', { ...snapshot, coControl, from: peerId });
  }

  function sendStudioFrame(data) {
    if (!canControl()) return;
    sendStudioFrameThrottled(data);
  }

  function sendStudioDraw(data, immediate = false) {
    if (!canControl()) return;
    if (immediate) sendBroadcast('studio_draw', { ...data, from: peerId });
    else sendStudioDrawThrottled(data);
  }

  function sendSplitSync(splitState, immediate = false) {
    if (!canControl()) return;
    if (immediate) sendBroadcast('split_sync', { splitState, from: peerId });
    else sendSplitSyncThrottled(splitState);
  }

  function sendLaser(data) {
    if (!active || !connected) return;
    if (data && data.active === false) {
      sendBroadcast('laser', { ...data, from: peerId, author: getCommentAuthor() });
    } else {
      sendLaserThrottled(data);
    }
  }

  function requestSync() {
    if (!active || !connected) return;
    sendBroadcast('sync_request', { from: peerId });
  }

  return {
    getStatus,
    canControl,
    startRoom,
    joinRoom,
    leaveRoom,
    joinVoice,
    toggleMute,
    leaveVoice,
    setCoControl,
    setLaserMode,
    sendSnapshot,
    sendStudioFrame,
    sendStudioDraw,
    sendSplitSync,
    sendLaser,
    requestSync
  };
}
