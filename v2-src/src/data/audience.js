export function getAudienceCapabilities(rawMode) {
  const mode = rawMode === 'player' || rawMode === 'coach' ? rawMode : 'owner';
  return {
    mode,
    isOwner: mode === 'owner',
    isCoach: mode === 'owner' || mode === 'coach',
    isPlayer: mode === 'player',
    label: mode === 'player' ? 'Player View' : (mode === 'coach' ? 'Coach View' : 'Owner'),
    canUseCapture: mode === 'owner',
    canRunAi: mode === 'owner',
    canEditClipMeta: mode === 'owner',
    canManageDrills: mode === 'owner' || mode === 'coach',
    canLogPractice: true,
    canSeeCoachOnly: mode === 'owner' || mode === 'coach',
    canSeeCoachingHub: mode === 'owner' || mode === 'coach',
    canSeeSessionNotes: mode === 'owner' || mode === 'coach',
    canMessagePlayer: mode === 'owner' || mode === 'coach',
    canAddNotes: mode === 'owner' || mode === 'coach',
    canAddFlags: mode === 'owner' || mode === 'coach',
    canRecord: mode === 'owner' || mode === 'coach',
    canCorrectAi: mode === 'owner' || mode === 'coach',
    canSwitchPlayers: mode === 'owner' || mode === 'coach',
    canShare: mode === 'owner',
    canGoLive: mode === 'owner' || mode === 'coach',
    canOpenV1: false,
    canManageModels: mode === 'owner' || mode === 'coach',
    canManageAccess: mode === 'owner'
  };
}

export function isDrillVisibleToAudience(drill, audience) {
  if (!drill || typeof drill !== 'object') return false;
  if (!audience || audience.canSeeCoachOnly) return true;
  return String(drill.visibility || 'player').toLowerCase() !== 'coach';
}

export function isRecordingVisibleToAudience(rec, audience) {
  if (!rec || typeof rec !== 'object') return false;
  if (!audience || audience.canSeeCoachOnly) return true;
  return String(rec.visibility || 'player').toLowerCase() !== 'coach';
}

export function buildShareUrl({ shareMode, token = '', playerName = '', view = 'studio', clipId = '', room = '', reportId = '' } = {}) {
  const params = new URLSearchParams();
  const cleanToken = String(token || '').trim();
  if (cleanToken) {
    params.set('token', cleanToken);
    if (view && view !== 'studio') params.set('view', view);
    if (shareMode === 'coach' && playerName) params.set('player', playerName);
    if (clipId) params.set('clip', clipId);
    if (reportId) params.set('report', reportId);
    if (room) params.set('room', room);
  } else {
    if (shareMode === 'player' || shareMode === 'coach') {
      params.set('share', shareMode);
    }
    if (view && view !== 'studio') params.set('view', view);
    if (playerName) params.set('player', playerName);
    if (clipId) params.set('clip', clipId);
    if (reportId) params.set('report', reportId);
    if (room) params.set('room', room);
  }
  const hash = params.toString();
  return `${window.location.origin}${window.location.pathname}${hash ? `#${hash}` : ''}`;
}
