import { confirmDialog, promptDialog } from './dialogs.js';
import {
  loadExplorerMetaAndCatalog,
  runExplorerReadonlySql,
  loadExplorerSpeed,
  saveExplorerSpeed,
  loadLocalExplorerSessions,
  saveLocalExplorerSessions,
  loadLocalSavedQueries,
  saveLocalSavedQueries,
  buildInstantPresets,
  buildAiStarters,
  downloadRowsAsCsv,
  askMatchExplorerAI
} from '../data/matchExplorerData.js';
import { hasGeminiApiKey } from '../data/aiAnalysis.js';
import { findClipsForMatchRow } from '../data/statVideoBridge.js';
import { createTeamAnalyticsPanel } from './teamAnalyticsPanel.js';

function makeSessionId() {
  return `exp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function createFreshSession(mode = 'stateful') {
  return {
    id: makeSessionId(),
    title: 'Current Query',
    mode,
    messages: [],
    updatedAt: new Date().toISOString()
  };
}

function formatCellValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const json = JSON.stringify(v);
    return json.length > 110 ? `${json.slice(0, 107)}...` : json;
  }
  const s = String(v);
  return s.length > 110 ? `${s.slice(0, 107)}...` : s;
}

function isNumericColValues(rows, col) {
  let seen = 0;
  for (const r of rows.slice(0, 12)) {
    const v = r?.[col];
    if (v === null || v === undefined || v === '') continue;
    seen += 1;
    if (typeof v === 'number') continue;
    if (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v.trim())) continue;
    return false;
  }
  return seen > 0;
}

export function createMatchExplorerPanel({
  getAppState,
  getActiveTeamContext,
  onJumpToVideo,
  onOpenAiSettings,
  onSendToPrepNotes,
  onToast
}) {
  const mx = {
    surface: 'visual', // 'visual' | 'ai'
    metaLoaded: false,
    loadingMeta: false,
    counts: { matches: 0, innings: 0, deliveries: 0 },
    catalogText: '',
    catalogSummary: '',
    cloudTags: [],
    cloudSavedQueries: [],
    localSavedQueries: loadLocalSavedQueries(),
    sessions: loadLocalExplorerSessions(),
    activeSession: createFreshSession('stateful'),
    activeSessionId: null,
    mode: 'stateful',
    speed: loadExplorerSpeed(),
    rawSqlMode: false,
    busy: false,
    busyStatus: '',
    abortController: null,
    draftInput: '',
    onStateChange: null
  };

  let mountNode = null;

  function rerenderInPlace() {
    if (typeof mx.onStateChange === 'function') {
      mx.onStateChange();
    } else if (mountNode) {
      const next = render();
      mountNode.replaceWith(next);
      mountNode = next;
    }
  }

  const analyticsPanel = createTeamAnalyticsPanel({
    getActiveTeamContext,
    onSendToPrepNotes,
    onToast
  });
  analyticsPanel.setOnStateChange(() => rerenderInPlace());

  async function refreshMeta({ showFeedback = false } = {}) {
    if (mx.loadingMeta) return;
    mx.loadingMeta = true;
    rerenderInPlace();
    try {
      const meta = await loadExplorerMetaAndCatalog();
      mx.counts = meta.counts;
      mx.catalogText = meta.catalogText;
      mx.catalogSummary = meta.catalogSummary;
      mx.cloudTags = meta.cloudTags;
      mx.cloudSavedQueries = meta.cloudSavedQueries;
      mx.metaLoaded = true;
      if (showFeedback) onToast?.('Refreshed Match Explorer catalog & counts');
    } catch (err) {
      onToast?.(`Match Explorer refresh failed: ${err.message}`);
    } finally {
      mx.loadingMeta = false;
      rerenderInPlace();
    }
  }

  function ensureLoaded() {
    if (!mx.metaLoaded && !mx.loadingMeta) {
      refreshMeta({ showFeedback: false });
    }
  }

  function buildCountsBadgeText() {
    if (mx.loadingMeta && !mx.metaLoaded) return 'Loading library...';
    const mc = Number(mx.counts.matches || 0);
    const ic = Number(mx.counts.innings || 0);
    const dc = Number(mx.counts.deliveries || 0);
    if (!mc && !ic && !dc) return mx.metaLoaded ? 'Explorer Ready' : 'Not synced yet';
    const parts = [`${mc.toLocaleString()} matches`];
    if (ic) parts.push(`~${ic.toLocaleString()} inn`);
    if (dc) parts.push(`~${dc.toLocaleString()} balls`);
    if (mx.catalogText) parts.push('Catalog cached');
    return parts.join(' · ');
  }

  async function executeDirectSql(sql, label = 'Direct SQL') {
    if (mx.busy) return;
    const sess = mx.activeSession || createFreshSession(mx.mode);
    mx.activeSession = sess;
    if (!sess.messages.length) sess.title = label.slice(0, 40);
    sess.messages.push({ role: 'user', text: label === 'Raw SQL' ? sql : `${label}` });
    mx.busy = true;
    mx.busyStatus = 'Running SQL...';
    rerenderInPlace();

    const t0 = Date.now();
    try {
      const rows = await runExplorerReadonlySql(sql, 500);
      sess.messages.push({
        role: 'assistant',
        text: `${label} — returned ${rows.length} row${rows.length === 1 ? '' : 's'}.`,
        sql,
        rows,
        modelLabel: 'Direct SQL',
        elapsedSec: ((Date.now() - t0) / 1000).toFixed(1)
      });
    } catch (err) {
      sess.messages.push({
        role: 'assistant',
        text: `Query error: ${err.message}`,
        sql,
        isError: true
      });
    } finally {
      mx.busy = false;
      mx.busyStatus = '';
      rerenderInPlace();
    }
  }

  async function submitPrompt(rawText) {
    const q = String(rawText ?? mx.draftInput ?? '').trim();
    if (!q || mx.busy) return;
    mx.draftInput = '';

    if (mx.rawSqlMode) {
      await executeDirectSql(q, 'Raw SQL');
      return;
    }

    if (!hasGeminiApiKey()) {
      onToast?.('Add a Gemini API key for AI queries, or use Instant Reports / Raw SQL.');
      onOpenAiSettings?.();
      rerenderInPlace();
      return;
    }

    if (mx.mode === 'stateless') {
      mx.activeSession = createFreshSession('stateless');
      mx.activeSessionId = null;
    }
    const sess = mx.activeSession;
    sess.mode = mx.mode;
    if (!sess.messages.length) sess.title = q.slice(0, 42);
    const priorMessages = sess.messages.slice();
    sess.messages.push({ role: 'user', text: q });

    mx.busy = true;
    mx.busyStatus = 'Querying...';
    mx.abortController = new AbortController();
    rerenderInPlace();

    try {
      const res = await askMatchExplorerAI({
        question: q,
        mode: mx.mode,
        speed: mx.speed,
        priorMessages,
        catalogText: mx.catalogText,
        signal: mx.abortController.signal,
        onStep: (label) => {
          mx.busyStatus = label;
          rerenderInPlace();
        }
      });
      sess.messages.push({
        role: 'assistant',
        text: res.text,
        sql: res.sql,
        rows: res.rows,
        steps: res.steps,
        modelLabel: res.modelLabel,
        elapsedSec: res.elapsedSec
      });
    } catch (err) {
      if (err?.code === 'MISSING_API_KEY') onOpenAiSettings?.();
      sess.messages.push({
        role: 'assistant',
        text: `Error: ${err.message}`,
        isError: true
      });
    } finally {
      mx.busy = false;
      mx.busyStatus = '';
      mx.abortController = null;
      rerenderInPlace();
    }
  }

  function renderResultTable(rows, clipIndex) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const cols = Object.keys(rows[0]);
    const displayRows = rows.slice(0, 80);

    // Precompute stat-to-video matches for visible rows
    const rowHits = displayRows.map((row) => findClipsForMatchRow({ clipIndex, row }));
    const anyVideo = rowHits.some(Boolean);

    const wrap = document.createElement('div');
    wrap.className = 'mx-table-wrap';
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Query results table');

    const tbl = document.createElement('table');
    tbl.className = 'coaching-stats-table mx-table';

    const numericFlags = cols.map((c) => isNumericColValues(displayRows, c));

    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    if (anyVideo) {
      const thV = document.createElement('th');
      thV.textContent = 'Video';
      hr.appendChild(thV);
    }
    cols.forEach((c, idx) => {
      const th = document.createElement('th');
      if (numericFlags[idx]) th.className = 'num';
      th.textContent = c;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    displayRows.forEach((row, rIdx) => {
      const tr = document.createElement('tr');
      const hit = rowHits[rIdx];
      if (anyVideo) {
        const tdV = document.createElement('td');
        if (hit) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `video-bridge-btn ${hit.matchKind === 'exact' ? 'exact' : (hit.matchKind === 'nearby' ? 'nearby' : 'library')}`;
          btn.textContent = `${hit.label} →`;
          btn.title = hit.matchKind === 'exact'
            ? `Open ${hit.matchedPlayer} · ${hit.dateKey} in Studio`
            : (hit.matchKind === 'nearby'
                ? `Open nearest session (${hit.dateKey}) for ${hit.matchedPlayer} in Studio`
                : `Open ${hit.matchedPlayer}'s clips in Studio`);
          btn.addEventListener('click', () => {
            onJumpToVideo?.({
              playerName: hit.matchedPlayer,
              dateKey: hit.dateKey,
              discipline: hit.discipline,
              clipId: hit.firstClipId,
              contextLabel: `${hit.matchedPlayer}${hit.dateKey !== 'all' ? ` · ${hit.dateKey}` : ''}`
            });
          });
          tdV.appendChild(btn);
        } else {
          tdV.textContent = '—';
          tdV.style.color = 'var(--subtle)';
        }
        tr.appendChild(tdV);
      }

      cols.forEach((c, idx) => {
        const td = document.createElement('td');
        if (numericFlags[idx]) td.className = 'num';
        td.textContent = formatCellValue(row[c]);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    tbl.appendChild(tbody);
    wrap.appendChild(tbl);

    const container = document.createElement('div');
    container.style.cssText = 'display:flex; flex-direction:column; gap:5px;';
    container.appendChild(wrap);
    if (rows.length > displayRows.length) {
      const note = document.createElement('span');
      note.className = 'kpi-sub';
      note.textContent = `Showing first ${displayRows.length} of ${rows.length} rows — click Export CSV for the full dataset.`;
      container.appendChild(note);
    }
    return container;
  }

  function renderSidebar(teamCtx) {
    const side = document.createElement('aside');
    side.className = 'mx-sidebar';

    // 1. Instant Zero-API-Key Reports
    const presetsGroup = document.createElement('div');
    presetsGroup.className = 'mx-side-group';
    const pLbl = document.createElement('span');
    pLbl.className = 'section-label';
    pLbl.textContent = teamCtx?.teamName ? `Instant Reports · ${teamCtx.teamName}` : 'Instant Reports';
    presetsGroup.appendChild(pLbl);
    const pNote = document.createElement('span');
    pNote.className = 'finding-meta';
    pNote.textContent = 'Zero AI key required.';
    presetsGroup.appendChild(pNote);

    const presets = buildInstantPresets({ teamName: teamCtx?.teamName || '', season: teamCtx?.season || '' });
    for (const pr of presets) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mx-side-btn';
      b.title = pr.description;
      const t = document.createElement('span');
      t.className = 'mx-side-title';
      t.textContent = pr.label;
      const arrow = document.createElement('span');
      arrow.className = 'finding-meta';
      arrow.textContent = '→';
      b.append(t, arrow);
      b.disabled = mx.busy;
      b.addEventListener('click', () => executeDirectSql(pr.sql, pr.label));
      presetsGroup.appendChild(b);
    }
    side.appendChild(presetsGroup);

    // 2. Match Tags
    const tagGroup = document.createElement('div');
    tagGroup.className = 'mx-side-group';
    const tLbl = document.createElement('span');
    tLbl.className = 'section-label';
    tLbl.textContent = 'Match Tags';
    tagGroup.appendChild(tLbl);
    if (!mx.cloudTags.length) {
      const empty = document.createElement('span');
      empty.className = 'finding-meta';
      empty.textContent = 'No match tags loaded yet.';
      tagGroup.appendChild(empty);
    } else {
      for (const tg of mx.cloudTags.slice(0, 20)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mx-side-btn';
        const nm = document.createElement('span');
        nm.className = 'mx-side-title';
        nm.textContent = tg.tag;
        const cnt = document.createElement('span');
        cnt.className = 'pill';
        cnt.textContent = String(tg.count);
        b.append(nm, cnt);
        b.disabled = mx.busy;
        b.addEventListener('click', () => {
          const safe = tg.tag.replace(/'/g, "''");
          executeDirectSql(
            `select m.match_date, m.season, m.team, m.opponent, m.result, mt.confidence, mt.reason from match_tags mt join matches m on m.id = mt.match_key where mt.tag = '${safe}' order by m.match_date desc limit 100`,
            `Tag: ${tg.tag}`
          );
        });
        tagGroup.appendChild(b);
      }
    }
    side.appendChild(tagGroup);

    // 3. Saved Queries (Cloud + Local)
    const sqGroup = document.createElement('div');
    sqGroup.className = 'mx-side-group';
    const sqLbl = document.createElement('span');
    sqLbl.className = 'section-label';
    sqLbl.textContent = 'Saved Queries';
    sqGroup.appendChild(sqLbl);
    const allSaved = [
      ...mx.cloudSavedQueries,
      ...mx.localSavedQueries.map((q, idx) => ({ name: q.name, sql: q.sql, source: 'local', localIdx: idx }))
    ];
    if (!allSaved.length) {
      const empty = document.createElement('span');
      empty.className = 'finding-meta';
      empty.textContent = 'Save any result query to re-run it here.';
      sqGroup.appendChild(empty);
    } else {
      for (const q of allSaved) {
        const row = document.createElement('div');
        row.className = 'mx-side-row';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mx-side-btn';
        b.title = q.sql;
        const t = document.createElement('span');
        t.className = 'mx-side-title';
        t.textContent = q.name;
        b.appendChild(t);
        b.disabled = mx.busy;
        b.addEventListener('click', () => executeDirectSql(q.sql, `Saved: ${q.name}`));
        row.appendChild(b);
        if (q.source === 'local') {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'link-btn mx-del-btn';
          del.textContent = '×';
          del.title = 'Remove saved query';
          del.addEventListener('click', () => {
            mx.localSavedQueries.splice(q.localIdx, 1);
            saveLocalSavedQueries(mx.localSavedQueries);
            rerenderInPlace();
          });
          row.appendChild(del);
        }
        sqGroup.appendChild(row);
      }
    }
    side.appendChild(sqGroup);

    // 4. Saved Chats
    const chGroup = document.createElement('div');
    chGroup.className = 'mx-side-group';
    const chHead = document.createElement('div');
    chHead.className = 'finding-top';
    const chLbl = document.createElement('span');
    chLbl.className = 'section-label';
    chLbl.textContent = 'Saved Chats';
    chHead.appendChild(chLbl);
    if (mx.sessions.length) {
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'link-btn';
      clr.textContent = 'Clear all';
      clr.addEventListener('click', async () => {
        if (!(await confirmDialog('Clear all locally saved Match Explorer chats?', { danger: true, title: 'Clear Saved Chats', confirmLabel: 'Clear all' }))) return;
        mx.sessions = [];
        mx.activeSessionId = null;
        saveLocalExplorerSessions(mx.sessions);
        rerenderInPlace();
      });
      chHead.appendChild(clr);
    }
    chGroup.appendChild(chHead);
    if (!mx.sessions.length) {
      const empty = document.createElement('span');
      empty.className = 'finding-meta';
      empty.textContent = 'Click Save Chat to keep a conversation.';
      chGroup.appendChild(empty);
    } else {
      mx.sessions.forEach((s, idx) => {
        const row = document.createElement('div');
        row.className = 'mx-side-row';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `mx-side-btn${s.id === mx.activeSessionId ? ' active' : ''}`;
        const t = document.createElement('span');
        t.className = 'mx-side-title';
        t.textContent = s.title || 'Saved Chat';
        const cnt = document.createElement('span');
        cnt.className = 'finding-meta';
        cnt.textContent = String(Math.ceil((s.messages || []).length / 2));
        b.append(t, cnt);
        b.addEventListener('click', () => {
          mx.activeSession = {
            ...s,
            messages: (s.messages || []).map((m) => ({ ...m }))
          };
          mx.activeSessionId = s.id;
          rerenderInPlace();
        });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'link-btn mx-del-btn';
        del.textContent = '×';
        del.title = 'Delete saved chat';
        del.addEventListener('click', () => {
          mx.sessions.splice(idx, 1);
          if (mx.activeSessionId === s.id) mx.activeSessionId = null;
          saveLocalExplorerSessions(mx.sessions);
          rerenderInPlace();
        });
        row.append(b, del);
        chGroup.appendChild(row);
      });
    }
    side.appendChild(chGroup);

    return side;
  }

  function render() {
    const appState = getAppState?.() || {};
    const clipIndex = appState.clipIndex;
    const teamCtx = getActiveTeamContext?.() || {};

    const root = document.createElement('div');
    root.className = 'mx-shell';

    // Header Controls
    const head = document.createElement('div');
    head.className = 'mx-header';
    const hLeft = document.createElement('div');
    hLeft.className = 'mx-header-group';
    const title = document.createElement('strong');
    title.className = 'mx-title';
    title.textContent = 'Match Explorer';

    const surfaceSeg = document.createElement('div');
    surfaceSeg.className = 'segmented';
    for (const [val, lbl] of [['visual', 'Visual Insights'], ['ai', 'AI SQL Search']]) {
      const sb = document.createElement('button');
      sb.type = 'button';
      sb.className = `seg-btn${mx.surface === val ? ' active' : ''}`;
      sb.textContent = lbl;
      sb.addEventListener('click', () => {
        if (mx.surface === val) return;
        mx.surface = val;
        if (val === 'visual') analyticsPanel.ensureLoaded();
        else ensureLoaded();
        rerenderInPlace();
      });
      surfaceSeg.appendChild(sb);
    }

    hLeft.append(title, surfaceSeg);
    if (mx.surface === 'ai') {
      const badge = document.createElement('span');
      badge.className = `pill${mx.catalogText ? ' pill-accent' : ''}`;
      badge.textContent = buildCountsBadgeText();
      if (mx.catalogSummary) badge.title = mx.catalogSummary;
      const refBtn = document.createElement('button');
      refBtn.type = 'button';
      refBtn.className = 'btn';
      refBtn.textContent = mx.loadingMeta ? 'Syncing...' : 'Refresh';
      refBtn.disabled = mx.loadingMeta;
      refBtn.addEventListener('click', () => refreshMeta({ showFeedback: true }));
      hLeft.append(badge, refBtn);
    }

    if (mx.surface === 'visual') {
      const hRightVis = document.createElement('div');
      hRightVis.className = 'mx-header-group';
      if (teamCtx.teamName) {
        const ctxPill = document.createElement('span');
        ctxPill.className = 'pill pill-accent';
        ctxPill.textContent = `${teamCtx.teamName}${teamCtx.season && teamCtx.season !== 'all' ? ` · ${teamCtx.season}` : ''}`;
        hRightVis.appendChild(ctxPill);
      }
      head.append(hLeft, hRightVis);
      root.append(head, analyticsPanel.render());
      mountNode = root;
      return root;
    }

    const hRight = document.createElement('div');
    hRight.className = 'mx-header-group';

    const speedSel = document.createElement('select');
    speedSel.className = 'ctrl-select';
    speedSel.setAttribute('aria-label', 'AI query speed');
    for (const [val, txt] of [['fast', 'Fast (Flash)'], ['deep', 'Deep (Settings Model)']]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      if (mx.speed === val) o.selected = true;
      speedSel.appendChild(o);
    }
    speedSel.addEventListener('change', () => {
      mx.speed = speedSel.value === 'deep' ? 'deep' : 'fast';
      saveExplorerSpeed(mx.speed);
    });

    const modeSeg = document.createElement('div');
    modeSeg.className = 'segmented';
    for (const [val, lbl] of [['stateful', 'Stateful'], ['stateless', 'Stateless']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${mx.mode === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.title = val === 'stateful'
        ? 'Remembers follow-up context within this conversation'
        : 'Runs each question independently';
      b.addEventListener('click', () => {
        mx.mode = val;
        rerenderInPlace();
      });
      modeSeg.appendChild(b);
    }

    const sqlBtn = document.createElement('button');
    sqlBtn.type = 'button';
    sqlBtn.className = `btn${mx.rawSqlMode ? ' btn-primary' : ''}`;
    sqlBtn.textContent = 'Raw SQL';
    sqlBtn.addEventListener('click', () => {
      mx.rawSqlMode = !mx.rawSqlMode;
      rerenderInPlace();
    });

    const saveChatBtn = document.createElement('button');
    saveChatBtn.type = 'button';
    saveChatBtn.className = 'btn';
    saveChatBtn.textContent = 'Save Chat';
    saveChatBtn.addEventListener('click', async () => {
      const sess = mx.activeSession;
      if (!sess.messages.length) {
        onToast?.('Run a query or ask a question before saving.');
        return;
      }
      const existingIdx = mx.sessions.findIndex((x) => x.id === sess.id);
      const def = sess.title && sess.title !== 'Current Query' ? sess.title : (sess.messages[0]?.text || 'Saved Query').slice(0, 42);
      const nm = await promptDialog(existingIdx >= 0 ? 'Update saved chat name:' : 'Name this saved chat (stored in this browser):', def, { title: existingIdx >= 0 ? 'Rename Saved Chat' : 'Save Chat' });
      if (!nm || !nm.trim()) return;
      const snap = {
        ...sess,
        title: nm.trim(),
        updatedAt: new Date().toISOString(),
        messages: sess.messages.map((m) => ({ ...m }))
      };
      if (existingIdx >= 0) mx.sessions[existingIdx] = snap;
      else mx.sessions.unshift(snap);
      mx.activeSessionId = snap.id;
      saveLocalExplorerSessions(mx.sessions);
      onToast?.(`Saved "${snap.title}"`);
      rerenderInPlace();
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => {
      mx.activeSession = createFreshSession(mx.mode);
      mx.activeSessionId = null;
      rerenderInPlace();
    });

    hRight.append(speedSel, modeSeg, sqlBtn, saveChatBtn, clearBtn);
    head.append(hLeft, hRight);
    root.appendChild(head);

    // Main 2-column Layout
    const layout = document.createElement('div');
    layout.className = 'mx-layout';
    layout.appendChild(renderSidebar(teamCtx));

    const main = document.createElement('div');
    main.className = 'mx-main';

    // Starter prompt chips
    const startersWrap = document.createElement('div');
    startersWrap.className = 'mx-starters';
    for (const st of buildAiStarters({ teamName: teamCtx?.teamName || '' })) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-chip mini-chip-link';
      btn.textContent = st.label;
      btn.title = st.q;
      btn.disabled = mx.busy;
      btn.addEventListener('click', () => {
        mx.rawSqlMode = false;
        submitPrompt(st.q);
      });
      startersWrap.appendChild(btn);
    }
    main.appendChild(startersWrap);

    // Feed
    const feed = document.createElement('div');
    feed.className = 'mx-feed';
    const messages = mx.activeSession?.messages || [];
    if (!messages.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-box mx-empty';
      const strong = document.createElement('strong');
      strong.style.color = 'var(--text)';
      strong.textContent = 'Ball-by-Ball Query Lab & Video Bridge';
      const p1 = document.createElement('p');
      p1.className = 'kpi-sub';
      p1.style.margin = '6px auto 0';
      p1.style.maxWidth = '560px';
      p1.textContent = 'Run Instant Reports on the left (zero API key needed), write read-only PostgreSQL in Raw SQL mode, or ask natural-language questions powered by Gemini. Rows matching players or match dates automatically include a Video button that jumps straight into Studio.';
      empty.append(strong, p1);
      feed.appendChild(empty);
    } else {
      for (const msg of messages) {
        const card = document.createElement('div');
        card.className = `mx-msg ${msg.role}${msg.isError ? ' error' : ''}`;
        if (msg.role === 'user') {
          card.textContent = msg.text;
          feed.appendChild(card);
          continue;
        }

        const metaBits = [];
        if (msg.modelLabel) metaBits.push(msg.modelLabel);
        if (Array.isArray(msg.steps) && msg.steps.length) {
          metaBits.push(`${msg.steps.length} SQL step${msg.steps.length === 1 ? '' : 's'}`);
        }
        if (msg.elapsedSec) metaBits.push(`${msg.elapsedSec}s`);
        if (metaBits.length) {
          const metaEl = document.createElement('div');
          metaEl.className = 'finding-meta';
          metaEl.textContent = metaBits.join(' · ');
          card.appendChild(metaEl);
        }

        const bodyTxt = document.createElement('div');
        bodyTxt.className = 'mx-msg-text';
        bodyTxt.textContent = msg.text || '';
        card.appendChild(bodyTxt);

        if (msg.sql) {
          const acts = document.createElement('div');
          acts.className = 'btn-group';
          const saveQBtn = document.createElement('button');
          saveQBtn.type = 'button';
          saveQBtn.className = 'btn';
          saveQBtn.textContent = 'Save Query';
          saveQBtn.addEventListener('click', async () => {
            const nm = await promptDialog('Name this saved query:', (mx.activeSession?.title || 'Saved Query').slice(0, 40), { title: 'Save Query' });
            if (!nm || !nm.trim()) return;
            mx.localSavedQueries.unshift({ name: nm.trim(), sql: msg.sql });
            saveLocalSavedQueries(mx.localSavedQueries);
            onToast?.(`Saved "${nm.trim()}"`);
            rerenderInPlace();
          });

          const rerunBtn = document.createElement('button');
          rerunBtn.type = 'button';
          rerunBtn.className = 'btn';
          rerunBtn.textContent = 'Re-Run';
          rerunBtn.disabled = mx.busy;
          rerunBtn.addEventListener('click', () => executeDirectSql(msg.sql, 'Re-run SQL'));

          acts.append(saveQBtn, rerunBtn);
          if (Array.isArray(msg.rows) && msg.rows.length) {
            const csvBtn = document.createElement('button');
            csvBtn.type = 'button';
            csvBtn.className = 'btn';
            csvBtn.textContent = `Export CSV (${msg.rows.length})`;
            csvBtn.addEventListener('click', () => downloadRowsAsCsv(msg.rows));
            acts.appendChild(csvBtn);
          }
          card.appendChild(acts);

          const det = document.createElement('details');
          det.className = 'mx-sql-details';
          const sum = document.createElement('summary');
          sum.textContent = `View SQL (${Array.isArray(msg.rows) ? msg.rows.length : 0} rows)`;
          const pre = document.createElement('pre');
          pre.className = 'mx-sql-pre';
          pre.textContent = msg.sql;
          det.append(sum, pre);
          card.appendChild(det);
        }

        const tblNode = renderResultTable(msg.rows, clipIndex);
        if (tblNode) card.appendChild(tblNode);

        feed.appendChild(card);
      }
    }
    main.appendChild(feed);

    // Input bar
    const inputBar = document.createElement('div');
    inputBar.className = 'mx-input-bar';
    const ta = document.createElement('textarea');
    ta.className = 'comment-textarea mx-textarea';
    ta.rows = 2;
    ta.value = mx.draftInput;
    ta.placeholder = mx.rawSqlMode
      ? 'Enter a read-only PostgreSQL SELECT or WITH query (no semicolons)...'
      : 'Ask anything across your PlayCricket matches & ball-by-ball data (Enter to run, Shift+Enter for newline)...';
    ta.addEventListener('input', () => { mx.draftInput = ta.value; });
    ta.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        submitPrompt(ta.value);
      }
    });

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'btn btn-primary mx-send-btn';
    sendBtn.disabled = mx.busy;
    sendBtn.textContent = mx.busy
      ? (mx.busyStatus || 'Running...')
      : (mx.rawSqlMode ? 'Run SQL' : 'Ask');
    sendBtn.addEventListener('click', () => submitPrompt(ta.value));

    inputBar.append(ta, sendBtn);
    if (mx.busy) {
      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'btn btn-danger-soft mx-send-btn';
      stopBtn.textContent = 'Stop';
      stopBtn.addEventListener('click', () => {
        mx.abortController?.abort();
        stopBtn.disabled = true;
      });
      inputBar.appendChild(stopBtn);
    }

    main.appendChild(inputBar);
    layout.appendChild(main);
    root.appendChild(layout);

    mountNode = root;
    // Scroll feed to bottom after render when messages exist
    if (messages.length) {
      requestAnimationFrame(() => {
        feed.scrollTop = feed.scrollHeight;
      });
    }
    return root;
  }

  function setPrompt(text, autoRun = false) {
    mx.surface = 'ai';
    mx.draftInput = String(text || '');
    mx.rawSqlMode = false;
    if (autoRun && mx.draftInput.trim()) {
      ensureLoaded();
      submitPrompt(mx.draftInput);
    } else {
      rerenderInPlace();
    }
  }

  function reset() {
    mx.abortController?.abort();
    analyticsPanel.reset();
    mx.metaLoaded = false;
    mx.loadingMeta = false;
    mx.counts = { matches: 0, innings: 0, deliveries: 0 };
    mx.catalogText = '';
    mx.catalogSummary = '';
    mx.cloudTags = [];
    mx.cloudSavedQueries = [];
    mx.activeSession = createFreshSession(mx.mode);
    mx.activeSessionId = null;
    mx.busy = false;
    mx.busyStatus = '';
    mx.draftInput = '';
  }

  return {
    render,
    ensureLoaded,
    setPrompt,
    reset,
    setOnStateChange: (fn) => { mx.onStateChange = fn; }
  };
}
