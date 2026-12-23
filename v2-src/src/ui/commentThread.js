import { getLocalItem, setLocalItem, getLocalJson, setLocalJson } from '../config.js';

const PRESET_AUTHORS = ['Tim', 'Coach', 'Player'];
const AUTHOR_KEY = 'comment_author';
const AUTHORS_LIST_KEY = 'comment_authors';
const CUSTOM_SENTINEL = '__custom__';

export function getCommentAuthor() {
  const saved = String(getLocalItem(AUTHOR_KEY, '')).trim();
  return saved || PRESET_AUTHORS[0];
}

export function getAuthorOptions() {
  const custom = getLocalJson(AUTHORS_LIST_KEY, []);
  const seen = new Set();
  const out = [];
  for (const raw of [...PRESET_AUTHORS, ...(Array.isArray(custom) ? custom : [])]) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  const active = getCommentAuthor();
  if (active && !seen.has(active.toLowerCase())) out.push(active);
  return out;
}

export function setCommentAuthor(name) {
  const clean = String(name || '').trim();
  if (!clean) return getCommentAuthor();
  setLocalItem(AUTHOR_KEY, clean);
  const isPreset = PRESET_AUTHORS.some((p) => p.toLowerCase() === clean.toLowerCase());
  if (!isPreset) {
    const existing = getLocalJson(AUTHORS_LIST_KEY, []);
    const list = Array.isArray(existing) ? existing : [];
    if (!list.some((x) => String(x || '').trim().toLowerCase() === clean.toLowerCase())) {
      list.push(clean);
      setLocalJson(AUTHORS_LIST_KEY, list.slice(-20));
    }
  }
  return clean;
}

export function createCommentId() {
  return `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatCommentTime(iso) {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (diffSec >= 0 && diffSec < 45) return 'Just now';
  if (diffSec >= 45 && diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec >= 3600 && diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const day = dt.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
  const time = dt.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time}`;
}

export function buildCoachNotesMirror(comments) {
  if (!Array.isArray(comments) || !comments.length) return '';
  return comments
    .filter((c) => c && String(c.text || '').trim())
    .map((c) => {
      const author = String(c.author || 'Coach').trim();
      const text = String(c.text || '').trim();
      if (c.frameIdx !== null && c.frameIdx !== undefined && Number.isFinite(Number(c.frameIdx))) {
        const tsPart = c.timestampSec !== null && c.timestampSec !== undefined && Number.isFinite(Number(c.timestampSec))
          ? ` (${Number(c.timestampSec).toFixed(2)}s)`
          : '';
        return `[${author} @ F${Number(c.frameIdx) + 1}${tsPart}]: ${text}`;
      }
      return `[${author}]: ${text}`;
    })
    .join('\n');
}

export function extractLegacyClipNotes(report) {
  if (!report || typeof report !== 'object') return [];
  if (Array.isArray(report._comments) && report._comments.length > 0) return [];
  const out = [];
  const mainNote = String(report._meta?.coachNotes || report._note || '').trim();
  if (mainNote) {
    out.push({ label: 'Previous Note', text: mainNote, frameIdx: null });
  }
  if (report._frameNotes && typeof report._frameNotes === 'object') {
    for (const [k, v] of Object.entries(report._frameNotes)) {
      const text = String(v || '').trim();
      const idx = Number(k);
      if (text && Number.isFinite(idx)) {
        out.push({ label: `Previous Frame Note (F${idx + 1})`, text, frameIdx: idx });
      }
    }
  }
  return out;
}

export function renderCommentThread({
  comments = [],
  legacyNotes = [],
  emptyText = 'No comments yet.',
  placeholder = 'Write a coaching note...',
  framePin = null,
  readOnly = false,
  onJumpFrame = null,
  onAdd,
  onEdit,
  onDelete
}) {
  const root = document.createElement('div');
  root.className = 'comment-thread';

  // Legacy v1 notes (shown only when passed and no threaded comments overwrite them)
  if (Array.isArray(legacyNotes) && legacyNotes.length) {
    const legList = document.createElement('div');
    legList.className = 'comment-legacy-list';
    for (const ln of legacyNotes) {
      if (!ln || !String(ln.text || '').trim()) continue;
      const item = document.createElement('div');
      item.className = 'comment-item legacy';
      const head = document.createElement('div');
      head.className = 'comment-item-head';
      const lbl = document.createElement('span');
      lbl.className = 'comment-author legacy';
      lbl.textContent = ln.label || 'Note';
      head.appendChild(lbl);
      if (ln.frameIdx !== null && ln.frameIdx !== undefined && onJumpFrame) {
        const jBtn = document.createElement('button');
        jBtn.type = 'button';
        jBtn.className = 'evidence-btn';
        jBtn.textContent = `F${Number(ln.frameIdx) + 1}`;
        jBtn.addEventListener('click', () => onJumpFrame(Number(ln.frameIdx)));
        head.appendChild(jBtn);
      }
      const body = document.createElement('div');
      body.className = 'comment-body';
      body.textContent = String(ln.text).trim();
      item.append(head, body);
      legList.appendChild(item);
    }
    if (legList.children.length) root.appendChild(legList);
  }

  // Comments list
  const list = document.createElement('div');
  list.className = 'comment-list';
  const safeComments = Array.isArray(comments) ? comments : [];

  if (!safeComments.length) {
    const empty = document.createElement('div');
    empty.className = 'kpi-sub';
    empty.textContent = emptyText;
    list.appendChild(empty);
  } else {
    for (const c of safeComments) {
      const card = document.createElement('div');
      card.className = 'comment-item';

      const head = document.createElement('div');
      head.className = 'comment-item-head';

      const left = document.createElement('div');
      left.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap; min-width:0;';

      const authorBadge = document.createElement('span');
      authorBadge.className = 'comment-author';
      authorBadge.textContent = c.author || 'Coach';
      left.appendChild(authorBadge);

      if (c.frameIdx !== null && c.frameIdx !== undefined && Number.isFinite(Number(c.frameIdx))) {
        const fIdx = Number(c.frameIdx);
        const tsPart = c.timestampSec !== null && c.timestampSec !== undefined && Number.isFinite(Number(c.timestampSec))
          ? ` · ${Number(c.timestampSec).toFixed(2)}s`
          : '';
        if (onJumpFrame) {
          const jBtn = document.createElement('button');
          jBtn.type = 'button';
          jBtn.className = 'evidence-btn';
          jBtn.textContent = `F${fIdx + 1}${tsPart}`;
          jBtn.title = 'Jump video to this pinned frame';
          jBtn.addEventListener('click', () => onJumpFrame(fIdx));
          left.appendChild(jBtn);
        } else {
          const fp = document.createElement('span');
          fp.className = 'pill';
          fp.textContent = `F${fIdx + 1}${tsPart}`;
          left.appendChild(fp);
        }
      }

      const timeEl = document.createElement('span');
      timeEl.className = 'comment-time';
      timeEl.textContent = `${formatCommentTime(c.createdAt)}${c.editedAt ? ' (edited)' : ''}`;
      left.appendChild(timeEl);

      const actions = document.createElement('div');
      actions.className = 'comment-actions';

      const body = document.createElement('div');
      body.className = 'comment-body';
      body.textContent = String(c.text || '');

      if (!readOnly && onEdit) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'link-btn';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', () => {
          body.innerHTML = '';
          const editTa = document.createElement('textarea');
          editTa.className = 'comment-textarea';
          editTa.rows = 2;
          editTa.value = String(c.text || '');
          const eRow = document.createElement('div');
          eRow.className = 'btn-group';
          eRow.style.marginTop = '6px';
          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'btn btn-primary';
          saveBtn.textContent = 'Save';
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'btn';
          cancelBtn.textContent = 'Cancel';

          cancelBtn.addEventListener('click', () => {
            body.textContent = String(c.text || '');
          });
          saveBtn.addEventListener('click', async () => {
            const nextText = editTa.value.trim();
            if (!nextText) return;
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving...';
            try {
              await onEdit(c.id, nextText);
            } catch {
              saveBtn.disabled = false;
              saveBtn.textContent = 'Save';
            }
          });
          eRow.append(saveBtn, cancelBtn);
          body.append(editTa, eRow);
          editTa.focus();
        });
        actions.appendChild(editBtn);
      }

      if (!readOnly && onDelete) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'link-btn comment-del-btn';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          try {
            await onDelete(c.id);
          } catch {
            delBtn.disabled = false;
          }
        });
        actions.appendChild(delBtn);
      }

      head.append(left, actions);
      card.append(head, body);
      list.appendChild(card);
    }
  }
  root.appendChild(list);

  if (readOnly) {
    return { element: root, refreshFramePin: () => {} };
  }

  // Composer
  const composer = document.createElement('div');
  composer.className = 'comment-composer';

  const topRow = document.createElement('div');
  topRow.className = 'comment-composer-top';

  const authorWrap = document.createElement('div');
  authorWrap.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
  const asLbl = document.createElement('span');
  asLbl.className = 'finding-meta';
  asLbl.textContent = 'Posting as';

  const authorSel = document.createElement('select');
  authorSel.className = 'mini-select';
  authorSel.setAttribute('aria-label', 'Comment author');

  const rebuildAuthorSelect = (selectedName) => {
    authorSel.innerHTML = '';
    for (const name of getAuthorOptions()) {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = name;
      if (name === selectedName) o.selected = true;
      authorSel.appendChild(o);
    }
    const custOpt = document.createElement('option');
    custOpt.value = CUSTOM_SENTINEL;
    custOpt.textContent = '+ Custom name...';
    authorSel.appendChild(custOpt);
  };
  rebuildAuthorSelect(getCommentAuthor());

  const customWrap = document.createElement('div');
  customWrap.className = 'comment-custom-author';
  customWrap.style.display = 'none';
  const customInput = document.createElement('input');
  customInput.type = 'text';
  customInput.className = 'ctrl-input';
  customInput.placeholder = 'Enter name...';
  const customSetBtn = document.createElement('button');
  customSetBtn.type = 'button';
  customSetBtn.className = 'btn';
  customSetBtn.textContent = 'Set';

  const applyCustomAuthor = () => {
    const val = customInput.value.trim();
    if (!val) return;
    const saved = setCommentAuthor(val);
    rebuildAuthorSelect(saved);
    customWrap.style.display = 'none';
    customInput.value = '';
  };

  customSetBtn.addEventListener('click', applyCustomAuthor);
  customInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      applyCustomAuthor();
    } else if (ev.key === 'Escape') {
      customWrap.style.display = 'none';
      rebuildAuthorSelect(getCommentAuthor());
    }
  });
  customWrap.append(customInput, customSetBtn);

  authorSel.addEventListener('change', () => {
    if (authorSel.value === CUSTOM_SENTINEL) {
      customWrap.style.display = 'inline-flex';
      customInput.focus();
    } else {
      customWrap.style.display = 'none';
      setCommentAuthor(authorSel.value);
    }
  });

  authorWrap.append(asLbl, authorSel, customWrap);
  topRow.appendChild(authorWrap);

  let pinActive = Boolean(framePin && framePin.enabledByDefault !== false);
  let pinBtn = null;

  const refreshFramePin = () => {
    if (!framePin || !pinBtn) return;
    const info = framePin.getFrameInfo();
    const hasFrames = Number(info?.totalFrames || 0) > 0;
    pinBtn.disabled = !hasFrames;
    if (!hasFrames) {
      pinBtn.classList.remove('btn-primary');
      pinBtn.textContent = 'Whole clip';
      return;
    }
    if (pinActive) {
      const tsStr = info.timestampSec !== null && info.timestampSec !== undefined && Number.isFinite(Number(info.timestampSec))
        ? ` · ${Number(info.timestampSec).toFixed(2)}s`
        : '';
      pinBtn.classList.add('btn-primary');
      pinBtn.textContent = `Pin to F${Number(info.frameIdx) + 1}${tsStr}`;
    } else {
      pinBtn.classList.remove('btn-primary');
      pinBtn.textContent = 'Whole clip';
    }
  };

  if (framePin) {
    pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'btn';
    pinBtn.title = 'Toggle pinning this comment to the current video frame';
    pinBtn.addEventListener('click', () => {
      pinActive = !pinActive;
      refreshFramePin();
    });
    topRow.appendChild(pinBtn);
    refreshFramePin();
  }

  composer.appendChild(topRow);

  const ta = document.createElement('textarea');
  ta.className = 'comment-textarea';
  ta.rows = 2;
  ta.placeholder = placeholder;

  const footRow = document.createElement('div');
  footRow.className = 'comment-composer-foot';
  const hint = document.createElement('span');
  hint.className = 'finding-meta';
  hint.textContent = 'Cmd/Ctrl+Enter to post';

  const postBtn = document.createElement('button');
  postBtn.type = 'button';
  postBtn.className = 'btn btn-primary';
  postBtn.textContent = 'Post Note';

  const submit = async () => {
    const text = ta.value.trim();
    if (!text) return;
    if (customWrap.style.display !== 'none' && customInput.value.trim()) {
      applyCustomAuthor();
    }
    const author = getCommentAuthor();
    const info = framePin ? framePin.getFrameInfo() : null;
    const pinned = Boolean(framePin && pinActive && Number(info?.totalFrames || 0) > 0);
    postBtn.disabled = true;
    postBtn.textContent = 'Saving...';
    try {
      await onAdd({
        author,
        text,
        frameIdx: pinned ? Number(info.frameIdx) : null,
        timestampSec: pinned && info.timestampSec !== null && info.timestampSec !== undefined ? Number(info.timestampSec) : null
      });
      ta.value = '';
    } finally {
      postBtn.disabled = false;
      postBtn.textContent = 'Post Note';
    }
  };

  postBtn.addEventListener('click', submit);
  ta.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
      ev.preventDefault();
      submit();
    }
  });

  footRow.append(hint, postBtn);
  composer.append(ta, footRow);
  root.appendChild(composer);

  return { element: root, refreshFramePin };
}
