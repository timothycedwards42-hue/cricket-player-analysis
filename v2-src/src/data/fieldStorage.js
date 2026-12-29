import {
  getFieldSnapshotItem,
  putFieldSnapshotItem,
  clearFieldSnapshotStore,
  getAllFieldOutboxItems,
  putFieldOutboxItem,
  deleteFieldOutboxItem,
  clearFieldOutboxStore
} from './localCache.js';
import {
  fetchPlayerWorkspace,
  saveSessionComments,
  saveSessionVoiceovers,
  uploadRecordingMedia
} from './supabaseClient.js';
import {
  saveTeamTrainingPlan,
  saveTeamFieldPlans,
  saveTeamGameDays,
  saveTeamPlayerPlans,
  normalizePlayerPlans
} from './coachingData.js';

export function makeOutboxId(prefix = 'ob') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function loadFieldSnapshot(key) {
  return getFieldSnapshotItem(key);
}

export async function saveFieldSnapshot(key, value) {
  return putFieldSnapshotItem(key, value);
}

export async function clearOfflineFieldData() {
  await Promise.all([clearFieldSnapshotStore(), clearFieldOutboxStore()]);
}

export async function listOutbox() {
  return getAllFieldOutboxItems();
}

export async function enqueueOutbox(item) {
  const entry = {
    id: item?.id || makeOutboxId(item?.type || 'ob'),
    status: 'pending',
    retryCount: 0,
    lastError: '',
    lastAttemptAt: '',
    createdAt: item?.createdAt || new Date().toISOString(),
    ...item
  };
  await putFieldOutboxItem(entry);
  return entry;
}

export async function removeOutboxItem(id) {
  return deleteFieldOutboxItem(id);
}

let flushingPromise = null;

/**
 * Flushes queued offline items oldest-first with a concurrency lock so
 * simultaneous online events / Sync Now clicks never double-submit.
 */
export async function flushOutboxQueue({
  listItems = getAllFieldOutboxItems,
  updateItem = putFieldOutboxItem,
  removeItem = deleteFieldOutboxItem,
  executors = {},
  onProgress = null
} = {}) {
  if (flushingPromise) return flushingPromise;

  flushingPromise = (async () => {
    const rawItems = await listItems();
    const items = (Array.isArray(rawItems) ? rawItems : [])
      .slice()
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

    let synced = 0;
    let failed = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.id) continue;
      onProgress?.({ index: i + 1, total: items.length, item });
      const exec = executors[item.type];
      if (typeof exec !== 'function') {
        failed += 1;
        await updateItem({
          ...item,
          status: 'failed',
          retryCount: Number(item.retryCount || 0) + 1,
          lastError: `No sync handler for type "${item.type}"`,
          lastAttemptAt: new Date().toISOString()
        });
        continue;
      }
      try {
        await exec(item);
        await removeItem(item.id);
        synced += 1;
      } catch (err) {
        failed += 1;
        await updateItem({
          ...item,
          status: 'failed',
          retryCount: Number(item.retryCount || 0) + 1,
          lastError: err?.message || 'Sync failed',
          lastAttemptAt: new Date().toISOString()
        });
      }
    }

    const after = await listItems();
    return {
      synced,
      failed,
      remaining: Array.isArray(after) ? after.length : failed
    };
  })();

  try {
    return await flushingPromise;
  } finally {
    flushingPromise = null;
  }
}

function findTeamInCache(teamsCache, teamName) {
  const needle = String(teamName || '').trim().toLowerCase();
  if (!needle || !Array.isArray(teamsCache)) return null;
  return teamsCache.find((t) => t && String(t.name || '').trim().toLowerCase() === needle) || null;
}

function mergeSavedTeam(teamsCache, saved, fallbackTeam) {
  if (!Array.isArray(teamsCache) || !saved) return saved;
  const key = String(saved.name || fallbackTeam?.name || '').trim().toLowerCase();
  const idx = teamsCache.findIndex((t) => t && (t.name.toLowerCase() === key || (saved.id && t.id === saved.id)));
  const merged = idx >= 0
    ? {
        ...teamsCache[idx],
        ...saved,
        seasons: teamsCache[idx].seasons || [],
        latestSeason: teamsCache[idx].latestSeason || '',
        matchCount: teamsCache[idx].matchCount || 0,
        playerCount: Math.max(saved.players?.length || 0, teamsCache[idx].playerCount || 0),
        rosterLoaded: Boolean(teamsCache[idx].rosterLoaded || saved.players?.length),
        isFavorite: teamsCache[idx].isFavorite,
        fieldPlans: Array.isArray(saved.fieldPlans) ? saved.fieldPlans : (teamsCache[idx].fieldPlans || []),
        gameDays: Array.isArray(saved.gameDays) ? saved.gameDays : (teamsCache[idx].gameDays || []),
        playerPlans: saved.playerPlans ? normalizePlayerPlans(saved.playerPlans) : normalizePlayerPlans(teamsCache[idx].playerPlans)
      }
    : saved;
  if (idx >= 0) teamsCache[idx] = merged;
  else teamsCache.unshift(merged);
  return merged;
}

function formatSecShort(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export async function syncFieldOutbox({ teamsCache = [], onTeamUpdated = null, onProgress = null } = {}) {
  const executors = {
    session_update: async (item) => {
      const team = findTeamInCache(teamsCache, item.teamName);
      if (!team) throw new Error(`Team "${item.teamName}" not found in workspace.`);
      const nextSession = item.session;
      if (!nextSession || !nextSession.id) throw new Error('Missing session payload.');
      const existingList = Array.isArray(team.trainingSessions) ? [...team.trainingSessions] : [];
      const idx = existingList.findIndex((s) => s && s.id === nextSession.id);
      if (idx >= 0) existingList[idx] = nextSession;
      else existingList.unshift(nextSession);
      existingList.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      const saved = await saveTeamTrainingPlan(team, existingList, team.scratchpad);
      const merged = mergeSavedTeam(teamsCache, saved, team);
      onTeamUpdated?.(merged);
    },

    session_delete: async (item) => {
      const team = findTeamInCache(teamsCache, item.teamName);
      if (!team) throw new Error(`Team "${item.teamName}" not found in workspace.`);
      const targetId = String(item.sessionId || '').trim();
      if (!targetId) return;
      const existingList = Array.isArray(team.trainingSessions) ? [...team.trainingSessions] : [];
      const nextList = existingList.filter((s) => s && s.id !== targetId);
      if (nextList.length === existingList.length) return;
      const saved = await saveTeamTrainingPlan(team, nextList, team.scratchpad);
      const merged = mergeSavedTeam(teamsCache, saved, team);
      onTeamUpdated?.(merged);
    },

    team_note: async (item) => {
      const team = findTeamInCache(teamsCache, item.teamName);
      if (!team) throw new Error(`Team "${item.teamName}" not found in workspace.`);
      const text = String(item.text || '').trim();
      if (!text) return;
      const dateStr = item.dateKey || new Date().toISOString().slice(0, 10);
      const tags = Array.isArray(item.tags) && item.tags.length ? ` [${item.tags.join(', ')}]` : '';
      const line = `[${dateStr}]${tags} ${text}`;
      const existing = String(team.scratchpad || '').trim();
      if (existing.includes(line)) return;
      const nextScratchpad = existing ? `${existing}\n${line}` : line;
      const saved = await saveTeamTrainingPlan(team, team.trainingSessions || [], nextScratchpad);
      const merged = mergeSavedTeam(teamsCache, saved, team);
      onTeamUpdated?.(merged);
    },

    player_note: async (item) => {
      const playerName = String(item.playerName || '').trim();
      const dateKey = String(item.dateKey || new Date().toISOString().slice(0, 10)).trim();
      const text = String(item.text || '').trim();
      if (!playerName || !text) return;
      const ws = await fetchPlayerWorkspace(playerName);
      const existingRec = (ws.coachingSessions || []).find(
        (s) => (s.sessionMeta?.dateKey || s.dateKey) === dateKey
      ) || null;
      const existingComments = Array.isArray(existingRec?.sessionMeta?.comments)
        ? existingRec.sessionMeta.comments
        : [];
      if (existingComments.some((c) => c && c.id === item.commentId)) return;
      const tags = Array.isArray(item.tags) && item.tags.length ? `[${item.tags.join(', ')}] ` : '';
      const nextComments = [
        ...existingComments,
        {
          id: item.commentId || item.id,
          author: item.author || 'Coach',
          text: `${tags}${text}`,
          frameIdx: null,
          timestampSec: null,
          createdAt: item.createdAt || new Date().toISOString()
        }
      ];
      await saveSessionComments(playerName, dateKey, existingRec, nextComments);
    },

    voice_memo: async (item) => {
      if (!(item.blob instanceof Blob)) {
        throw new Error('Voice memo audio blob is missing.');
      }
      const recId = item.recordingId || `vo_field_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const dateKey = String(item.dateKey || new Date().toISOString().slice(0, 10)).trim();
      const isTeam = item.targetType === 'team';
      const targetName = String(isTeam ? item.teamName : item.playerName).trim();
      if (!targetName) throw new Error('Missing voice memo target.');

      const storageInfo = await uploadRecordingMedia(recId, item.blob, {
        playerName: targetName,
        clipId: '',
        dateKey,
        fileName: item.fileName || `${recId}.webm`
      });

      if (isTeam) {
        const team = findTeamInCache(teamsCache, targetName);
        if (!team) throw new Error(`Team "${targetName}" not found in workspace.`);
        const durLabel = formatSecShort(item.durationSec);
        const title = String(item.title || 'Voice Memo').trim();
        const extra = String(item.note || '').trim();
        const line = `[Voice Memo ${dateKey} · ${title} (${durLabel})]${extra ? ` ${extra}` : ''}`;
        const existing = String(team.scratchpad || '').trim();
        if (!existing.includes(line)) {
          const nextScratchpad = existing ? `${existing}\n${line}` : line;
          const saved = await saveTeamTrainingPlan(team, team.trainingSessions || [], nextScratchpad);
          const merged = mergeSavedTeam(teamsCache, saved, team);
          onTeamUpdated?.(merged);
        }
        return;
      }

      const ws = await fetchPlayerWorkspace(targetName);
      const existingRec = (ws.coachingSessions || []).find(
        (s) => (s.sessionMeta?.dateKey || s.dateKey) === dateKey
      ) || null;
      const existingList = Array.isArray(existingRec?.sessionMeta?.coachVoiceovers)
        ? [...existingRec.sessionMeta.coachVoiceovers]
        : [];
      if (existingList.some((vo) => vo && vo.id === recId)) return;
      const newEntry = {
        id: recId,
        clipId: '',
        clipTag: 'Field Memo',
        title: String(item.title || 'Field Voice Memo').trim(),
        fileName: item.fileName || `${recId}.webm`,
        mimeType: item.mimeType || item.blob.type || 'audio/webm',
        withAudio: true,
        isAudioOnly: true,
        durationSec: Number(item.durationSec || 0),
        sizeBytes: item.blob.size,
        visibility: item.visibility === 'coach' ? 'coach' : 'player',
        author: item.author || 'Coach',
        dateKey,
        createdAt: item.createdAt || new Date().toISOString(),
        ...storageInfo
      };
      await saveSessionVoiceovers(targetName, dateKey, existingRec, [newEntry, ...existingList]);
    },

    field_plan_save: async (item) => {
      const team = findTeamInCache(teamsCache, item.teamName);
      if (!team) throw new Error(`Team "${item.teamName}" not found in workspace.`);
      const plan = item.plan;
      if (!plan || !plan.id) throw new Error('Missing field plan payload.');
      const existing = Array.isArray(team.fieldPlans) ? [...team.fieldPlans] : [];
      const nextList = item.action === 'delete'
        ? existing.filter((p) => p && p.id !== plan.id)
        : (() => {
            const idx = existing.findIndex((p) => p && p.id === plan.id);
            if (idx >= 0) existing[idx] = plan;
            else existing.unshift(plan);
            return existing;
          })();
      const saved = await saveTeamFieldPlans(team, nextList);
      const merged = mergeSavedTeam(teamsCache, saved, team);
      onTeamUpdated?.(merged);
    },

    gameday_save: async (item) => {
      const team = findTeamInCache(teamsCache, item.teamName);
      if (!team) throw new Error(`Team "${item.teamName}" not found in workspace.`);
      const match = item.match;
      if (!match || !match.id) throw new Error('Missing game day payload.');
      const existing = Array.isArray(team.gameDays) ? [...team.gameDays] : [];
      const nextList = item.action === 'delete'
        ? existing.filter((m) => m && m.id !== match.id)
        : (() => {
            const idx = existing.findIndex((m) => m && m.id === match.id);
            if (idx >= 0) existing[idx] = match;
            else existing.unshift(match);
            existing.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
            return existing;
          })();
      const saved = await saveTeamGameDays(team, nextList);
      const merged = mergeSavedTeam(teamsCache, saved, team);
      onTeamUpdated?.(merged);
    },

    team_player_note: async (item) => {
      const team = findTeamInCache(teamsCache, item.teamName);
      if (!team) throw new Error(`Team "${item.teamName}" not found in workspace.`);
      const playerName = String(item.playerName || '').trim();
      const text = String(item.text || '').trim();
      if (!playerName || !text) return;
      const pKey = playerName.toLowerCase();
      const plans = normalizePlayerPlans(team.playerPlans);
      const cur = plans[pKey] || { name: playerName, focusAreas: [], drills: [], notes: [] };
      const noteId = item.noteId || item.id;
      const nextNotes = cur.notes.filter((n) => n && n.id !== noteId);
      nextNotes.unshift({
        id: noteId,
        kind: 'text',
        text,
        tags: Array.isArray(item.tags) ? item.tags : [],
        dateKey: String(item.dateKey || new Date().toISOString().slice(0, 10)).trim(),
        author: String(item.author || 'Field Note').trim(),
        createdAt: item.createdAt || new Date().toISOString()
      });
      plans[pKey] = { ...cur, name: cur.name || playerName, notes: nextNotes };
      const saved = await saveTeamPlayerPlans(team, plans);
      const merged = mergeSavedTeam(teamsCache, saved, team);
      onTeamUpdated?.(merged);
    },

    team_player_voice_memo: async (item) => {
      if (!(item.blob instanceof Blob)) {
        throw new Error('Voice note audio blob is missing.');
      }
      const team = findTeamInCache(teamsCache, item.teamName);
      if (!team) throw new Error(`Team "${item.teamName}" not found in workspace.`);
      const playerName = String(item.playerName || '').trim();
      if (!playerName) throw new Error('Missing player name for voice note.');
      const recId = item.recordingId || `vo_tp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const dateKey = String(item.dateKey || new Date().toISOString().slice(0, 10)).trim();
      const storageInfo = await uploadRecordingMedia(recId, item.blob, {
        playerName,
        clipId: '',
        dateKey,
        fileName: item.fileName || `${recId}.webm`
      });
      const pKey = playerName.toLowerCase();
      const plans = normalizePlayerPlans(team.playerPlans);
      const cur = plans[pKey] || { name: playerName, focusAreas: [], drills: [], notes: [] };
      const nextNotes = cur.notes.filter((n) => n && n.id !== recId);
      nextNotes.unshift({
        id: recId,
        kind: 'voice',
        title: String(item.title || 'Voice Note').trim(),
        text: String(item.note || '').trim(),
        tags: Array.isArray(item.tags) ? item.tags : [],
        fileName: item.fileName || `${recId}.webm`,
        mimeType: item.mimeType || item.blob.type || 'audio/webm',
        durationSec: Number(item.durationSec || 0),
        sizeBytes: item.blob.size,
        dateKey,
        author: String(item.author || 'Field Voice').trim(),
        createdAt: item.createdAt || new Date().toISOString(),
        ...storageInfo
      });
      plans[pKey] = { ...cur, name: cur.name || playerName, notes: nextNotes };
      const saved = await saveTeamPlayerPlans(team, plans);
      const merged = mergeSavedTeam(teamsCache, saved, team);
      onTeamUpdated?.(merged);
    }
  };

  return flushOutboxQueue({ executors, onProgress });
}
