/**
 * Reusable dark-slate (and Sunlight-aware) native <dialog> helpers
 * replacing blocking window.confirm() and window.prompt() calls.
 * Zero emojis, keyboard accessible (Enter confirms, Escape cancels).
 */

let dialogCounter = 0;

function ensureDialogStyles() {
  if (document.getElementById('cpa-dialog-styles')) return;
  const style = document.createElement('style');
  style.id = 'cpa-dialog-styles';
  style.textContent = `
dialog.cpa-modal {
  padding: 0;
  border: 1px solid var(--border-strong, rgba(148, 163, 184, 0.3));
  border-radius: 12px;
  background: var(--surface, #111827);
  color: var(--text, #f1f5f9);
  max-width: min(440px, calc(100vw - 2rem));
  width: 100%;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
  font-family: var(--font, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif);
}
dialog.cpa-modal::backdrop {
  background: rgba(5, 9, 15, 0.68);
  backdrop-filter: blur(4px);
}
.cpa-modal-body {
  padding: 18px 20px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cpa-modal-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.cpa-modal-msg {
  margin: 0;
  font-size: 0.88rem;
  line-height: 1.45;
  color: var(--muted, #94a3b8);
}
.cpa-modal-input {
  width: 100%;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--border-strong, rgba(148, 163, 184, 0.3));
  background: var(--surface-2, #182234);
  color: var(--text, #f1f5f9);
  font: inherit;
  font-size: 0.9rem;
}
.cpa-modal-input:focus-visible {
  outline: 2px solid var(--accent, #38bdf8);
  outline-offset: 1px;
}
.cpa-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 20px 16px;
}
.cpa-modal-btn {
  padding: 7px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-strong, rgba(148, 163, 184, 0.28));
  background: var(--surface-2, #182234);
  color: var(--text, #f1f5f9);
  font: inherit;
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  min-height: 36px;
}
.cpa-modal-btn:hover {
  background: var(--surface-3, #1f2b42);
}
.cpa-modal-btn.primary {
  background: var(--accent, #38bdf8);
  border-color: var(--accent, #38bdf8);
  color: #06121d;
}
.cpa-modal-btn.primary:hover {
  filter: brightness(1.06);
}
.cpa-modal-btn.danger {
  background: rgba(239, 68, 68, 0.16);
  border-color: rgba(239, 68, 68, 0.55);
  color: var(--danger, #ef4444);
}
.cpa-modal-btn.danger:hover {
  background: rgba(239, 68, 68, 0.24);
}
`;
  document.head.appendChild(style);
}

/**
 * Show a styled confirmation modal dialog.
 * @param {string} message
 * @param {{ title?: string, confirmLabel?: string, cancelLabel?: string, danger?: boolean }} [opts]
 * @returns {Promise<boolean>}
 */
export function confirmDialog(message, opts = {}) {
  const {
    title = opts.danger ? 'Confirm delete' : 'Confirm action',
    confirmLabel = opts.danger ? 'Delete' : 'Confirm',
    cancelLabel = 'Cancel',
    danger = false
  } = opts;

  ensureDialogStyles();

  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'cpa-modal';
    const titleId = `cpa-dlg-title-${++dialogCounter}`;
    dlg.setAttribute('aria-labelledby', titleId);

    const body = document.createElement('div');
    body.className = 'cpa-modal-body';
    const h = document.createElement('h3');
    h.id = titleId;
    h.className = 'cpa-modal-title';
    h.textContent = title;
    const p = document.createElement('p');
    p.className = 'cpa-modal-msg';
    p.textContent = String(message || '');
    body.append(h, p);

    const actions = document.createElement('div');
    actions.className = 'cpa-modal-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'cpa-modal-btn';
    cancelBtn.textContent = cancelLabel;
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = `cpa-modal-btn ${danger ? 'danger' : 'primary'}`;
    okBtn.textContent = confirmLabel;
    actions.append(cancelBtn, okBtn);

    dlg.append(body, actions);
    document.body.appendChild(dlg);

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      try { dlg.close(); } catch {}
      dlg.remove();
      resolve(val);
    };

    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click', () => finish(true));
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      finish(false);
    });
    dlg.addEventListener('click', (ev) => {
      if (ev.target === dlg) finish(false);
    });

    try {
      dlg.showModal();
      if (danger) cancelBtn.focus();
      else okBtn.focus();
    } catch {
      finish(false);
    }
  });
}

/**
 * Show a styled prompt modal dialog.
 * @param {string} message
 * @param {string} [defaultValue]
 * @param {{ title?: string, placeholder?: string, confirmLabel?: string, cancelLabel?: string }} [opts]
 * @returns {Promise<string|null>}
 */
export function promptDialog(message, defaultValue = '', opts = {}) {
  const {
    title = 'Enter value',
    placeholder = '',
    confirmLabel = 'Save',
    cancelLabel = 'Cancel'
  } = opts;

  ensureDialogStyles();

  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'cpa-modal';
    const titleId = `cpa-dlg-title-${++dialogCounter}`;
    dlg.setAttribute('aria-labelledby', titleId);

    const form = document.createElement('form');
    form.method = 'dialog';

    const body = document.createElement('div');
    body.className = 'cpa-modal-body';
    const h = document.createElement('h3');
    h.id = titleId;
    h.className = 'cpa-modal-title';
    h.textContent = title;
    const p = document.createElement('p');
    p.className = 'cpa-modal-msg';
    p.textContent = String(message || '');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'cpa-modal-input';
    input.value = String(defaultValue ?? '');
    if (placeholder) input.placeholder = placeholder;
    input.setAttribute('aria-label', String(message || title));
    body.append(h, p, input);

    const actions = document.createElement('div');
    actions.className = 'cpa-modal-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'cpa-modal-btn';
    cancelBtn.textContent = cancelLabel;
    const okBtn = document.createElement('button');
    okBtn.type = 'submit';
    okBtn.className = 'cpa-modal-btn primary';
    okBtn.textContent = confirmLabel;
    actions.append(cancelBtn, okBtn);

    form.append(body, actions);
    dlg.appendChild(form);
    document.body.appendChild(dlg);

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      try { dlg.close(); } catch {}
      dlg.remove();
      resolve(val);
    };

    cancelBtn.addEventListener('click', () => finish(null));
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      finish(input.value);
    });
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      finish(null);
    });
    dlg.addEventListener('click', (ev) => {
      if (ev.target === dlg) finish(null);
    });

    try {
      dlg.showModal();
      input.focus();
      input.select();
    } catch {
      finish(null);
    }
  });
}
