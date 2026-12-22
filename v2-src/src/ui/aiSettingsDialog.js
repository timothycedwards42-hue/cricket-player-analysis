import { getGeminiConfig } from '../data/playerMessage.js';
import { saveGeminiConfig } from '../data/aiAnalysis.js';

const PRESET_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.8-flash'];

export function createAiSettingsDialog({ onSaved, onToast } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'cmd-dialog ai-dialog';
  dialog.setAttribute('aria-label', 'AI Settings');

  const body = document.createElement('div');
  body.className = 'ai-dialog-body';

  const head = document.createElement('div');
  head.className = 'expand-top-row';
  const title = document.createElement('strong');
  title.textContent = 'AI Settings (Gemini)';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'link-btn';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => dialog.close());
  head.append(title, closeBtn);

  const hint = document.createElement('div');
  hint.className = 'kpi-sub';
  hint.textContent = 'Used directly in your browser for Run AI, Session Summary, and Message Player. If you already added a key in v1, it is read automatically.';

  // API Key field
  const keyField = document.createElement('label');
  keyField.className = 'ai-field';
  const keyLbl = document.createElement('span');
  keyLbl.className = 'section-label';
  keyLbl.textContent = 'Gemini API Key';
  const keyRow = document.createElement('div');
  keyRow.style.cssText = 'display:flex; gap:6px; align-items:center;';
  const keyIn = document.createElement('input');
  keyIn.type = 'password';
  keyIn.className = 'ctrl-input';
  keyIn.style.flex = '1';
  keyIn.placeholder = 'AIza...';
  keyIn.autocomplete = 'off';
  const showBtn = document.createElement('button');
  showBtn.type = 'button';
  showBtn.className = 'btn';
  showBtn.textContent = 'Show';
  showBtn.addEventListener('click', () => {
    const show = keyIn.type === 'password';
    keyIn.type = show ? 'text' : 'password';
    showBtn.textContent = show ? 'Hide' : 'Show';
  });
  keyRow.append(keyIn, showBtn);
  keyField.append(keyLbl, keyRow);

  // Model selector
  const modelField = document.createElement('label');
  modelField.className = 'ai-field';
  const modelLbl = document.createElement('span');
  modelLbl.className = 'section-label';
  modelLbl.textContent = 'Model';
  const modelSel = document.createElement('select');
  modelSel.className = 'ctrl-select';
  for (const m of PRESET_MODELS) {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = m;
    modelSel.appendChild(o);
  }
  const custOpt = document.createElement('option');
  custOpt.value = '__custom__';
  custOpt.textContent = 'Custom model ID...';
  modelSel.appendChild(custOpt);

  const customModelIn = document.createElement('input');
  customModelIn.type = 'text';
  customModelIn.className = 'ctrl-input';
  customModelIn.placeholder = 'e.g. gemini-2.5-flash-preview-05-20';
  customModelIn.style.display = 'none';

  modelSel.addEventListener('change', () => {
    customModelIn.style.display = modelSel.value === '__custom__' ? '' : 'none';
    if (modelSel.value === '__custom__') customModelIn.focus();
  });
  modelField.append(modelLbl, modelSel, customModelIn);

  // Actions
  const foot = document.createElement('div');
  foot.className = 'player-msg-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => dialog.close());
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Save Settings';
  saveBtn.addEventListener('click', () => {
    const nextModel = modelSel.value === '__custom__'
      ? (customModelIn.value.trim() || 'gemini-2.5-flash')
      : modelSel.value;
    saveGeminiConfig({ apiKey: keyIn.value.trim(), model: nextModel });
    onSaved?.();
    onToast?.(keyIn.value.trim() ? `AI settings saved (${nextModel})` : 'Gemini API key cleared');
    dialog.close();
  });
  foot.append(cancelBtn, saveBtn);

  body.append(head, hint, keyField, modelField, foot);
  dialog.appendChild(body);
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) dialog.close();
  });
  document.body.appendChild(dialog);

  function open() {
    const cfg = getGeminiConfig();
    keyIn.type = 'password';
    showBtn.textContent = 'Show';
    keyIn.value = cfg.apiKey || '';
    if (PRESET_MODELS.includes(cfg.model)) {
      modelSel.value = cfg.model;
      customModelIn.style.display = 'none';
      customModelIn.value = '';
    } else {
      modelSel.value = '__custom__';
      customModelIn.style.display = '';
      customModelIn.value = cfg.model || '';
    }
    if (!dialog.open) dialog.showModal();
    keyIn.focus();
  }

  return { open };
}
