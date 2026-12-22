import { getGeminiConfig } from '../data/playerMessage.js';
import { saveGeminiConfig, getBatchConcurrency, getThinkingLevel } from '../data/aiAnalysis.js';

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

  // Batch Parallel Speed
  const concField = document.createElement('label');
  concField.className = 'ai-field';
  const concLbl = document.createElement('span');
  concLbl.className = 'section-label';
  concLbl.textContent = 'Batch Parallel Speed (Live API)';
  const concSel = document.createElement('select');
  concSel.className = 'ctrl-select';
  for (const [val, txt] of [
    ['1', '1x Sequential (Safest for Free Tier)'],
    ['2', '2x Parallel'],
    ['3', '3x Parallel (Recommended — Default)'],
    ['4', '4x Parallel (Fast — Paid API key)'],
    ['5', '5x Parallel (Turbo — High quota)']
  ]) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = txt;
    concSel.appendChild(o);
  }
  concField.append(concLbl, concSel);

  // AI Thinking Depth
  const thinkField = document.createElement('label');
  thinkField.className = 'ai-field';
  const thinkLbl = document.createElement('span');
  thinkLbl.className = 'section-label';
  thinkLbl.textContent = 'AI Thinking Depth';
  const thinkSel = document.createElement('select');
  thinkSel.className = 'ctrl-select';
  for (const [val, txt] of [
    ['minimal', 'Minimal (Fastest & lowest cost)'],
    ['low', 'Low (Routine net clips)'],
    ['medium', 'Medium (Recommended — Default)'],
    ['high', 'High (Deepest reasoning)'],
    ['default', 'Model Default (omit thinkingConfig)']
  ]) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = txt;
    thinkSel.appendChild(o);
  }
  thinkField.append(thinkLbl, thinkSel);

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
    saveGeminiConfig({
      apiKey: keyIn.value.trim(),
      model: nextModel,
      batchConcurrency: concSel.value,
      thinkingLevel: thinkSel.value
    });
    onSaved?.();
    onToast?.(keyIn.value.trim() ? `AI settings saved (${nextModel} · ${concSel.value}x · ${thinkSel.value})` : 'Gemini API key cleared');
    dialog.close();
  });
  foot.append(cancelBtn, saveBtn);

  body.append(head, hint, keyField, modelField, concField, thinkField, foot);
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
    concSel.value = String(getBatchConcurrency());
    thinkSel.value = getThinkingLevel() || 'medium';
    if (!dialog.open) dialog.showModal();
    keyIn.focus();
  }

  return { open };
}
