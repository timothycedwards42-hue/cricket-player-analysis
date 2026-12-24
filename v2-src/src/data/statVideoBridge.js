const CLIP_DISCIPLINES = new Set(['batting', 'bowling', 'lbw', 'fielding']);
const GENERIC_PLAYER_NAMES = new Set([
  '',
  'model / reference',
  'pro reference',
  'ideal reference',
  'unassigned',
  'test',
  'demo'
]);

export function normalizeDateKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const dmy = s.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().slice(0, 10);
  }
  return '';
}

function parseIsoUtcMs(iso) {
  const norm = normalizeDateKey(iso);
  if (!norm) return null;
  const [y, m, d] = norm.split('-').map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

/**
 * Signed integer day difference: dateA - dateB.
 * Positive means dateA (e.g. clip upload/session date) is after dateB (match date).
 */
export function daysBetweenIso(dateA, dateB) {
  const a = parseIsoUtcMs(dateA);
  const b = parseIsoUtcMs(dateB);
  if (a === null || b === null) return null;
  return Math.round((a - b) / 86400000);
}

function normalizeClipRole(rawDisc) {
  const d = String(rawDisc || '').trim().toLowerCase();
  if (d.includes('bowl')) return 'bowling';
  if (d === 'lbw') return 'lbw';
  if (d === 'fielding') return 'fielding';
  return 'batting';
}

function parseNameParts(raw) {
  const parts = String(raw || '').trim().replace(/\./g, '').split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { first: parts[0] || '', last: '', isInitial: false };
  return { first: parts[0], last: parts[parts.length - 1], isInitial: parts[0].length === 1 };
}

export function resolveStudioPlayerName(rawName, allPlayerNames = []) {
  const clean = String(rawName || '').trim();
  if (!clean || !Array.isArray(allPlayerNames) || !allPlayerNames.length) return '';

  const exact = new Map();
  for (const nm of allPlayerNames) {
    const cleanNm = String(nm || '').trim();
    if (cleanNm) exact.set(cleanNm.toLowerCase(), cleanNm);
  }
  const direct = exact.get(clean.toLowerCase());
  if (direct) return direct;

  const target = parseNameParts(clean);
  if (!target.last) return '';

  const tFirst = target.first.toLowerCase();
  const tLast = target.last.toLowerCase();
  const candidates = [];
  const seen = new Set();

  for (const nm of allPlayerNames) {
    const cleanNm = String(nm || '').trim();
    if (!cleanNm) continue;
    const key = cleanNm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const cand = parseNameParts(cleanNm);
    if (!cand.last || cand.last.toLowerCase() !== tLast) continue;

    // Match initial -> full ("R Edwards" -> "Roman Edwards")
    if (target.isInitial && !cand.isInitial && cand.first.toLowerCase().startsWith(tFirst)) {
      candidates.push(cleanNm);
    } else if (!target.isInitial && cand.isInitial && tFirst.startsWith(cand.first.toLowerCase())) {
      // Match full -> initial ("Roman Edwards" -> "R Edwards")
      candidates.push(cleanNm);
    }
  }

  return candidates.length === 1 ? candidates[0] : '';
}

export function buildClipIndex(rowsOrClips = []) {
  const byPlayerLower = new Map();
  const byDate = new Map();
  const nameSet = new Map();
  let totalClips = 0;

  for (const raw of Array.isArray(rowsOrClips) ? rowsOrClips : []) {
    if (!raw || typeof raw !== 'object') continue;
    const playerName = String(raw.player_name ?? raw.playerName ?? '').trim();
    const pLow = playerName.toLowerCase();
    if (GENERIC_PLAYER_NAMES.has(pLow)) continue;

    const rawDisc = String(raw.discipline ?? raw.role ?? 'batting').trim().toLowerCase();
    if (!CLIP_DISCIPLINES.has(rawDisc)) continue;

    const id = String(raw.id || '').trim();
    if (!id) continue;

    const role = normalizeClipRole(rawDisc);
    const savedAt = String(raw.saved_at ?? raw.savedAt ?? '').trim();
    const fileStamp = String(raw.file_stamp ?? raw.fileStamp ?? '').trim();
    const dateKey = normalizeDateKey(raw.dateKey || fileStamp || savedAt);

    const ref = {
      id,
      playerName,
      role,
      dateKey: dateKey || 'unknown',
      fileStamp,
      savedAt,
      sessionTag: String(raw.session_tag ?? raw.sessionTag ?? raw.clipType ?? '').trim()
    };

    if (!nameSet.has(pLow)) nameSet.set(pLow, playerName);
    if (!byPlayerLower.has(pLow)) byPlayerLower.set(pLow, []);
    byPlayerLower.get(pLow).push(ref);

    if (dateKey) {
      if (!byDate.has(dateKey)) byDate.set(dateKey, []);
      byDate.get(dateKey).push(ref);
    }
    totalClips += 1;
  }

  const sortNewest = (a, b) => {
    if (a.dateKey !== b.dateKey) return String(b.dateKey).localeCompare(String(a.dateKey));
    return String(b.savedAt).localeCompare(String(a.savedAt));
  };
  for (const arr of byPlayerLower.values()) arr.sort(sortNewest);
  for (const arr of byDate.values()) arr.sort(sortNewest);

  return {
    byPlayerLower,
    allPlayerNames: Array.from(nameSet.values()).sort((a, b) => a.localeCompare(b)),
    byDate,
    totalClips
  };
}

function summarizeBridge(clips, { matchedPlayer, matchKind, dateKey, dayDiff, requestedDiscipline }) {
  const batCount = clips.filter((c) => c.role === 'batting').length;
  const bowlCount = clips.filter((c) => c.role === 'bowling').length;
  const hasReq = requestedDiscipline && requestedDiscipline !== 'all'
    && clips.some((c) => c.role === requestedDiscipline);
  const targetDiscipline = hasReq ? requestedDiscipline : 'all';
  const scoped = targetDiscipline === 'all' ? clips : clips.filter((c) => c.role === targetDiscipline);
  const count = scoped.length;

  let label = '';
  if (matchKind === 'exact') {
    const noun = targetDiscipline === 'batting' ? 'bat' : (targetDiscipline === 'bowling' ? 'bowl' : (count === 1 ? 'clip' : 'clips'));
    label = `${count} ${noun}`;
  } else if (matchKind === 'nearby') {
    const diffTag = dayDiff > 0 ? `+${dayDiff}d` : `${dayDiff}d`;
    label = `${count} ${count === 1 ? 'clip' : 'clips'} (${diffTag})`;
  } else {
    label = `${count} in library`;
  }

  return {
    matchedPlayer,
    matchKind,
    dateKey,
    dayDiff,
    discipline: targetDiscipline,
    clips: scoped,
    count,
    batCount,
    bowlCount,
    firstClipId: scoped[0]?.id || clips[0]?.id || '',
    label
  };
}

export function findClipsForStat({
  clipIndex,
  playerName = '',
  matchDate = '',
  discipline = 'all',
  windowDays = 3
} = {}) {
  if (!clipIndex || !clipIndex.totalClips) return null;
  const matchedPlayer = resolveStudioPlayerName(playerName, clipIndex.allPlayerNames);
  if (!matchedPlayer) return null;

  const pClips = clipIndex.byPlayerLower.get(matchedPlayer.toLowerCase()) || [];
  if (!pClips.length) return null;

  const normMatch = normalizeDateKey(matchDate);
  const reqDisc = discipline === 'batting' || discipline === 'bowling' ? discipline : 'all';

  if (normMatch) {
    // Tier 1: Exact date match
    const exact = pClips.filter((c) => c.dateKey === normMatch);
    if (exact.length) {
      return summarizeBridge(exact, {
        matchedPlayer,
        matchKind: 'exact',
        dateKey: normMatch,
        dayDiff: 0,
        requestedDiscipline: reqDisc
      });
    }

    // Tier 2: Nearest date within +/- windowDays (prefer smaller |diff|, then post-match uploads diff >= 0)
    const maxW = Math.max(0, Number(windowDays) || 0);
    let bestDate = '';
    let bestDiff = null;
    const seenDates = new Set();
    for (const c of pClips) {
      if (!c.dateKey || c.dateKey === 'unknown' || seenDates.has(c.dateKey)) continue;
      seenDates.add(c.dateKey);
      const diff = daysBetweenIso(c.dateKey, normMatch);
      if (diff === null || Math.abs(diff) > maxW) continue;
      const better = bestDiff === null
        || Math.abs(diff) < Math.abs(bestDiff)
        || (Math.abs(diff) === Math.abs(bestDiff) && diff > bestDiff);
      if (better) {
        bestDiff = diff;
        bestDate = c.dateKey;
      }
    }

    if (bestDate) {
      const nearby = pClips.filter((c) => c.dateKey === bestDate);
      return summarizeBridge(nearby, {
        matchedPlayer,
        matchKind: 'nearby',
        dateKey: bestDate,
        dayDiff: bestDiff,
        requestedDiscipline: reqDisc
      });
    }
  }

  // Tier 3: Player library fallback
  return summarizeBridge(pClips, {
    matchedPlayer,
    matchKind: 'player',
    dateKey: 'all',
    dayDiff: null,
    requestedDiscipline: reqDisc
  });
}

export function findClipsForMatchDate({
  clipIndex,
  matchDate = '',
  rosterNames = [],
  windowDays = 7
} = {}) {
  if (!clipIndex || !clipIndex.totalClips) return null;
  const normMatch = normalizeDateKey(matchDate);
  if (!normMatch) return null;

  const rosterSet = Array.isArray(rosterNames) && rosterNames.length
    ? new Set(
        rosterNames
          .map((nm) => resolveStudioPlayerName(nm, clipIndex.allPlayerNames) || String(nm || '').trim())
          .map((nm) => nm.toLowerCase())
          .filter(Boolean)
      )
    : null;

  const matchesRoster = (c) => !rosterSet || rosterSet.has(c.playerName.toLowerCase());
  const maxW = Math.max(0, Number(windowDays) || 0);

  // Exact date first
  const exact = (clipIndex.byDate.get(normMatch) || []).filter(matchesRoster);
  if (exact.length) {
    return {
      matchedPlayer: exact[0].playerName,
      matchKind: 'exact',
      dateKey: normMatch,
      dayDiff: 0,
      discipline: 'all',
      clips: exact,
      count: exact.length,
      firstClipId: exact[0].id,
      label: exact.length === 1 ? '1 clip' : `${exact.length} clips`
    };
  }

  // Nearby dates within window
  let bestDate = '';
  let bestDiff = null;
  let bestClips = [];
  for (const [dk, arr] of clipIndex.byDate.entries()) {
    const diff = daysBetweenIso(dk, normMatch);
    if (diff === null || Math.abs(diff) > maxW) continue;
    const filtered = arr.filter(matchesRoster);
    if (!filtered.length) continue;
    const better = bestDiff === null
      || Math.abs(diff) < Math.abs(bestDiff)
      || (Math.abs(diff) === Math.abs(bestDiff) && diff > bestDiff);
    if (better) {
      bestDiff = diff;
      bestDate = dk;
      bestClips = filtered;
    }
  }

  if (bestDate) {
    const diffTag = bestDiff > 0 ? `+${bestDiff}d` : `${bestDiff}d`;
    return {
      matchedPlayer: bestClips[0].playerName,
      matchKind: 'nearby',
      dateKey: bestDate,
      dayDiff: bestDiff,
      discipline: 'all',
      clips: bestClips,
      count: bestClips.length,
      firstClipId: bestClips[0].id,
      label: `${bestClips.length} (${diffTag})`
    };
  }

  return null;
}

const PLAYER_COL_PRIORITY = ['player_name', 'batter_name', 'bowler_name', 'player', 'batter', 'bowler', 'name'];
const DATE_COL_PRIORITY = ['match_date', 'date', 'date_key', 'latest_match_date'];

export function findClipsForMatchRow({ clipIndex, row } = {}) {
  if (!clipIndex || !clipIndex.totalClips || !row || typeof row !== 'object') return null;
  const keys = Object.keys(row);
  const keyMap = new Map(keys.map((k) => [k.toLowerCase(), k]));

  let sourcePlayerCol = '';
  let playerVal = '';
  for (const candidate of PLAYER_COL_PRIORITY) {
    const realKey = keyMap.get(candidate);
    if (realKey && row[realKey]) {
      sourcePlayerCol = realKey;
      playerVal = String(row[realKey]).trim();
      break;
    }
  }

  let dateVal = '';
  for (const candidate of DATE_COL_PRIORITY) {
    const realKey = keyMap.get(candidate);
    if (realKey && row[realKey]) {
      dateVal = normalizeDateKey(row[realKey]);
      if (dateVal) break;
    }
  }

  const lowerKeys = new Set(keys.map((k) => k.toLowerCase()));
  const hasBatHints = lowerKeys.has('batter_name') || lowerKeys.has('batter') || lowerKeys.has('runs') || lowerKeys.has('dismissal') || lowerKeys.has('dismissal_type') || lowerKeys.has('balls_faced');
  const hasBowlHints = lowerKeys.has('bowler_name') || lowerKeys.has('bowler') || lowerKeys.has('wickets') || lowerKeys.has('overs') || lowerKeys.has('economy') || lowerKeys.has('runs_conceded');

  let discipline = 'all';
  if (hasBowlHints && !hasBatHints) discipline = 'bowling';
  else if (hasBatHints && !hasBowlHints) discipline = 'batting';
  else if (sourcePlayerCol.toLowerCase().includes('bowler')) discipline = 'bowling';
  else if (sourcePlayerCol.toLowerCase().includes('batter')) discipline = 'batting';

  if (playerVal) {
    const res = findClipsForStat({
      clipIndex,
      playerName: playerVal,
      matchDate: dateVal,
      discipline
    });
    if (res) return { ...res, sourcePlayerCol };
  }

  if (dateVal) {
    const dateRes = findClipsForMatchDate({ clipIndex, matchDate: dateVal });
    if (dateRes) return { ...dateRes, sourcePlayerCol: '' };
  }

  return null;
}

function classifyDismissalTextLocal(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'not out' || s === 'dnb' || s === 'retired hurt' || s === 'retired not out') return '';
  if (s.includes('lbw')) return 'LBW';
  if (s.includes('run out')) return 'Run Out';
  if (s.includes('stumped') || /^st\b/.test(s)) return 'Stumped';
  if (s.includes('hit wicket')) return 'Hit Wicket';
  if (s.includes('c & b') || s.includes('c&b') || s.includes('caught & bowled') || s.includes('caught and bowled')) return 'Caught & Bowled';
  if (s.includes('caught behind') || s.includes('wk')) return 'Caught Behind';
  if (s.includes('caught') || /^c\s/.test(s)) return 'Caught';
  if (s.includes('bowled') || /^b\s/.test(s)) return 'Bowled';
  return 'Other';
}

export function findClipsForDismissal({
  clips = [],
  matches = [],
  dismissalLabel = '',
  windowDays = 3
} = {}) {
  const targetNorm = String(dismissalLabel || '').trim().toLowerCase();
  if (!targetNorm || !Array.isArray(clips) || !clips.length) return null;

  const batClips = clips.filter((c) => c && (c.role === 'batting' || String(c.discipline || '').toLowerCase() === 'batting'));
  if (!batClips.length) return null;

  const matchDates = [];
  for (const m of Array.isArray(matches) ? matches : []) {
    if (!m || !m.batted || m.not_out) continue;
    const rawType = String(m.dismissal_type || m.dismissal || '').trim();
    const label = classifyDismissalTextLocal(rawType) || rawType;
    const normalized = label.toLowerCase();
    const rawLower = rawType.toLowerCase().replace(/_/g, ' ');
    if (normalized === targetNorm || rawLower === targetNorm || (targetNorm === 'c&b' && normalized === 'caught & bowled')) {
      const dk = normalizeDateKey(m.match_date);
      if (dk) matchDates.push(dk);
    }
  }
  matchDates.sort((a, b) => b.localeCompare(a));

  if (matchDates.length) {
    // Exact matches first
    const exactIds = [];
    let bestExactDate = '';
    for (const dk of matchDates) {
      const hits = batClips.filter((c) => normalizeDateKey(c.dateKey || c.fileStamp) === dk);
      if (hits.length) {
        if (!bestExactDate) bestExactDate = dk;
        for (const h of hits) {
          if (!exactIds.includes(h.id)) exactIds.push(h.id);
        }
      }
    }
    if (exactIds.length) {
      return {
        matchKind: 'exact',
        dateKey: bestExactDate,
        clipIds: exactIds,
        count: exactIds.length,
        latestMatchDate: matchDates[0]
      };
    }

    // Nearby window match
    const maxW = Math.max(0, Number(windowDays) || 0);
    for (const dk of matchDates) {
      let bestDate = '';
      let bestDiff = null;
      for (const c of batClips) {
        const cdk = normalizeDateKey(c.dateKey || c.fileStamp);
        const diff = daysBetweenIso(cdk, dk);
        if (diff === null || Math.abs(diff) > maxW) continue;
        if (bestDiff === null || Math.abs(diff) < Math.abs(bestDiff) || (Math.abs(diff) === Math.abs(bestDiff) && diff > bestDiff)) {
          bestDiff = diff;
          bestDate = cdk;
        }
      }
      if (bestDate) {
        const hits = batClips.filter((c) => normalizeDateKey(c.dateKey || c.fileStamp) === bestDate);
        return {
          matchKind: 'nearby',
          dateKey: bestDate,
          clipIds: hits.map((h) => h.id),
          count: hits.length,
          latestMatchDate: dk
        };
      }
    }
  }

  return null;
}
