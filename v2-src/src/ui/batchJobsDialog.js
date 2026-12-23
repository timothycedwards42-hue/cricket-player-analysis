import { getGeminiConfig } from '../data/playerMessage.js';
import {
  getBatchConcurrency,
  getThinkingLevel,
  loadSavedBatchJobs
} from '../data/aiAnalysis.js';

function formatJobState(job) {
  if (job.importedAt) return { label: 'Imported', cls: 'pill-batting' };
  const st = String(job.state || 'JOB_STATE_PENDING');
  if (st === 'JOB_STATE_SUCCEEDED') return { label: 'Ready to Import', cls: 'pill-accent' };
  if (st === 'JOB_STATE_FAILED') return { label: 'Failed', cls: 'pill-risk' };
  if (st === 'JOB_STATE_CANCELLED') return { label: 'Cancelled', cls: 'pill-risk' };
  if (st === 'JOB_STATE_EXPIRED') return { label: 'Expired', cls: 'pill-risk' };
  if (st === 'JOB_STATE_RUNNING') return { label: 'Running', cls: 'pill-bowling' };
  return { label: 'Pending', cls: 'pill-bowling' };
}

function formatJobTime(iso) {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function createBatchJobsController({
  onRunLive,
  onSubmitAsync,
  onCheckJob,
  onCheckAll,
  onRemoveJob,
  onClearDone
} = {}) {
  // --- MODE CHOOSER DIALOG ---
  const modeDlg = document.createElement('dialog');
  modeDlg.className = 'cmd-dialog batch-dialog';
  modeDlg.setAttribute('aria-label', 'Choose AI batch mode');

  let pendingReq = null;

  const modeBody = document.createElement('div');
  modeBody.className = 'ai-dialog-body';
  const modeHead = document.createElement('div');
  modeHead.className = 'expand-top-row';
  const modeTitle = document.createElement('strong');
  const modeClose = document.createElement('button');
  modeClose.type = 'button';
  modeClose.className = 'link-btn';
  modeClose.textContent = 'Close';
  modeClose.addEventListener('click', () => { pendingReq = null; modeDlg.close(); });
  modeHead.append(modeTitle, modeClose);

  const modeSub = document.createElement('div');
  modeSub.className = 'kpi-sub';

  const optsRow = document.createElement('div');
  optsRow.className = 'clip-edit-grid';

  const thinkWrap = document.createElement('label');
  thinkWrap.className = 'ai-field';
  const thinkLbl = document.createElement('span');
  thinkLbl.className = 'section-label';
  thinkLbl.textContent = 'Thinking Depth';
  const thinkSel = document.createElement('select');
  thinkSel.className = 'ctrl-select';
  for (const [val, txt] of [
    ['minimal', 'Minimal (Fastest)'],
    ['low', 'Low'],
    ['medium', 'Medium (Default)'],
    ['high', 'High'],
    ['default', 'Model Default']
  ]) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = txt;
    thinkSel.appendChild(o);
  }
  thinkWrap.append(thinkLbl, thinkSel);

  const concWrap = document.createElement('label');
  concWrap.className = 'ai-field';
  const concLbl = document.createElement('span');
  concLbl.className = 'section-label';
  concLbl.textContent = 'Parallel Speed (Live)';
  const concSel = document.createElement('select');
  concSel.className = 'ctrl-select';
  for (const [val, txt] of [
    ['1', '1x Sequential'],
    ['2', '2x Parallel'],
    ['3', '3x Parallel (Default)'],
    ['4', '4x Parallel'],
    ['5', '5x Parallel']
  ]) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = txt;
    concSel.appendChild(o);
  }
  concWrap.append(concLbl, concSel);

  const modelWrap = document.createElement('div');
  modelWrap.className = 'ai-field';
  const modelLbl = document.createElement('span');
  modelLbl.className = 'section-label';
  modelLbl.textContent = 'Model';
  const modelBadge = document.createElement('span');
  modelBadge.className = 'pill pill-accent';
  modelBadge.style.alignSelf = 'flex-start';
  modelWrap.append(modelLbl, modelBadge);

  optsRow.append(modelWrap, thinkWrap, concWrap);

  const cards = document.createElement('div');
  cards.className = 'batch-mode-grid';

  const liveBtn = document.createElement('button');
  liveBtn.type = 'button';
  liveBtn.className = 'batch-mode-card live';
  const liveTitle = document.createElement('strong');
  liveTitle.textContent = 'Run Live Now (Fast)';
  const liveDesc = document.createElement('span');
  liveDesc.className = 'kpi-sub';
  liveDesc.textContent = 'Runs parallel workers right now with a global progress bar, ETA, Stop, and Retry Failed on any errors.';
  liveBtn.append(liveTitle, liveDesc);
  liveBtn.addEventListener('click', () => {
    const req = pendingReq;
    const conc = Math.min(5, Math.max(1, parseInt(concSel.value, 10) || 3));
    const think = thinkSel.value || 'medium';
    pendingReq = null;
    modeDlg.close();
    if (req) onRunLive?.({ ...req, concurrency: conc, thinkingLevel: think });
  });

  const asyncBtn = document.createElement('button');
  asyncBtn.type = 'button';
  asyncBtn.className = 'batch-mode-card async';
  const asyncTitle = document.createElement('strong');
  asyncTitle.textContent = 'Gemini Batch API (50% Off · Async)';
  const asyncDesc = document.createElement('span');
  asyncDesc.className = 'kpi-sub';
  asyncDesc.textContent = 'Submits one job at half price (~10-45 min, up to 24h). Safe to close tab and import results later in Batch Jobs.';
  asyncBtn.append(asyncTitle, asyncDesc);
  asyncBtn.addEventListener('click', () => {
    const req = pendingReq;
    const think = thinkSel.value || 'medium';
    pendingReq = null;
    modeDlg.close();
    if (req) onSubmitAsync?.({ ...req, thinkingLevel: think });
  });

  cards.append(liveBtn, asyncBtn);

  const modeFoot = document.createElement('div');
  modeFoot.className = 'player-msg-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => { pendingReq = null; modeDlg.close(); });
  modeFoot.appendChild(cancelBtn);

  modeBody.append(modeHead, modeSub, optsRow, cards, modeFoot);
  modeDlg.appendChild(modeBody);
  modeDlg.addEventListener('click', (ev) => {
    if (ev.target === modeDlg) { pendingReq = null; modeDlg.close(); }
  });
  document.body.appendChild(modeDlg);

  // --- BATCH JOBS MANAGER DIALOG ---
  const jobsDlg = document.createElement('dialog');
  jobsDlg.className = 'cmd-dialog batch-dialog';
  jobsDlg.setAttribute('aria-label', 'Gemini Batch Jobs');

  const jobsBody = document.createElement('div');
  jobsBody.className = 'ai-dialog-body';
  const jobsHead = document.createElement('div');
  jobsHead.className = 'expand-top-row';
  const jobsTitle = document.createElement('strong');
  jobsTitle.textContent = 'Gemini Batch API Jobs (50% Off)';
  const jobsClose = document.createElement('button');
  jobsClose.type = 'button';
  jobsClose.className = 'link-btn';
  jobsClose.textContent = 'Close';
  jobsClose.addEventListener('click', () => jobsDlg.close());
  jobsHead.append(jobsTitle, jobsClose);

  const jobsHint = document.createElement('div');
  jobsHint.className = 'kpi-sub';
  jobsHint.textContent = 'Track and import asynchronous Gemini Batch API jobs (50% off standard pricing).';

  const jobsTopBar = document.createElement('div');
  jobsTopBar.className = 'btn-group';
  const checkAllBtn = document.createElement('button');
  checkAllBtn.type = 'button';
  checkAllBtn.className = 'btn btn-primary';
  checkAllBtn.textContent = 'Check All Pending';
  checkAllBtn.addEventListener('click', () => onCheckAll?.());
  const clearDoneBtn = document.createElement('button');
  clearDoneBtn.type = 'button';
  clearDoneBtn.className = 'btn';
  clearDoneBtn.textContent = 'Clear Done / Failed';
  clearDoneBtn.addEventListener('click', () => onClearDone?.());
  jobsTopBar.append(checkAllBtn, clearDoneBtn);

  const jobsList = document.createElement('div');
  jobsList.className = 'batch-jobs-list';

  jobsBody.append(jobsHead, jobsHint, jobsTopBar, jobsList);
  jobsDlg.appendChild(jobsBody);
  jobsDlg.addEventListener('click', (ev) => {
    if (ev.target === jobsDlg) jobsDlg.close();
  });
  document.body.appendChild(jobsDlg);

  function refreshJobsManager() {
    jobsList.innerHTML = '';
    const jobs = loadSavedBatchJobs();
    if (!jobs.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      empty.textContent = 'No Gemini Batch API jobs yet. Run Analyze Unanalyzed or Re-run All and pick Batch API (50% Off).';
      jobsList.appendChild(empty);
      return;
    }

    for (const j of jobs) {
      const row = document.createElement('div');
      row.className = 'batch-job-row';
      const top = document.createElement('div');
      top.className = 'expand-top-row';
      const nameEl = document.createElement('strong');
      nameEl.style.fontSize = '0.82rem';
      nameEl.textContent = j.displayName || j.jobName;
      const st = formatJobState(j);
      const pill = document.createElement('span');
      pill.className = `pill ${st.cls}`;
      pill.textContent = st.label;
      top.append(nameEl, pill);

      const meta = document.createElement('div');
      meta.className = 'kpi-sub';
      meta.textContent = [
        `${j.clipCount || j.clipIds?.length || 0} clips`,
        j.model || '',
        j.thinkingLevel ? `thinking: ${j.thinkingLevel}` : '',
        j.statsText || '',
        formatJobTime(j.createdAt)
      ].filter(Boolean).join(' · ');

      row.append(top, meta);

      if (j.errorMessage) {
        const errEl = document.createElement('div');
        errEl.className = 'kpi-sub';
        errEl.style.color = '#fca5a5';
        errEl.textContent = j.errorMessage;
        row.appendChild(errEl);
      }

      const acts = document.createElement('div');
      acts.className = 'btn-group';
      if (!j.importedAt && j.state !== 'JOB_STATE_FAILED' && j.state !== 'JOB_STATE_CANCELLED' && j.state !== 'JOB_STATE_EXPIRED') {
        const chkBtn = document.createElement('button');
        chkBtn.type = 'button';
        chkBtn.className = 'btn btn-primary';
        chkBtn.textContent = j.state === 'JOB_STATE_SUCCEEDED' ? 'Import Results' : 'Check / Import';
        chkBtn.addEventListener('click', () => onCheckJob?.(j.id));
        acts.appendChild(chkBtn);
      }
      const remBtn = document.createElement('button');
      remBtn.type = 'button';
      remBtn.className = 'btn';
      remBtn.textContent = 'Remove';
      remBtn.addEventListener('click', () => onRemoveJob?.(j.id));
      acts.appendChild(remBtn);

      row.appendChild(acts);
      jobsList.appendChild(row);
    }
  }

  function openModeChooser({ title, subtitle, targets, autoSummarize, playerName, dateKey }) {
    pendingReq = { targets, autoSummarize, playerName, dateKey };
    const cfg = getGeminiConfig();
    modeTitle.textContent = title || `Analyze ${targets.length} Clip${targets.length === 1 ? '' : 's'}`;
    modeSub.textContent = subtitle || `Choose how to send ${targets.length} clip${targets.length === 1 ? '' : 's'} to Gemini.`;
    modelBadge.textContent = cfg.model || 'gemini-2.5-flash';
    thinkSel.value = getThinkingLevel() || 'medium';
    concSel.value = String(getBatchConcurrency());
    if (!modeDlg.open) modeDlg.showModal();
  }

  function openJobsManager() {
    refreshJobsManager();
    if (!jobsDlg.open) jobsDlg.showModal();
  }

  return { openModeChooser, openJobsManager, refreshJobsManager };
}
