export function renderAiStatusBar(container, barState, pendingJobsCount, handlers) {
  container.innerHTML = '';
  if (!barState || barState.mode === 'hide') return;

  const mode = barState.mode || 'running'; // 'running' | 'done' | 'warn' | 'error'
  const bar = document.createElement('div');
  bar.className = `ai-status-bar mode-${mode}`;
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');

  const topRow = document.createElement('div');
  topRow.className = 'ai-status-top';

  const left = document.createElement('div');
  left.className = 'ai-status-info';
  if (mode === 'running') {
    const spin = document.createElement('span');
    spin.className = 'ai-spinner';
    left.appendChild(spin);
  }
  const textCol = document.createElement('div');
  textCol.className = 'ai-status-text';
  const titleEl = document.createElement('strong');
  titleEl.className = 'ai-status-title';
  titleEl.textContent = barState.title || (mode === 'running' ? 'Running AI...' : 'AI Status');
  textCol.appendChild(titleEl);
  if (barState.subtitle) {
    const subEl = document.createElement('span');
    subEl.className = 'ai-status-sub';
    subEl.textContent = barState.subtitle;
    textCol.appendChild(subEl);
  }
  left.appendChild(textCol);

  const actions = document.createElement('div');
  actions.className = 'btn-group';

  if (mode === 'running' && barState.showStop) {
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn btn-danger-soft';
    stopBtn.textContent = barState.stopping ? 'Stopping...' : 'Stop';
    stopBtn.disabled = Boolean(barState.stopping);
    stopBtn.addEventListener('click', () => handlers.onStopBatchAI?.());
    actions.appendChild(stopBtn);
  }

  const retryCount = Array.isArray(barState.retryContext?.clips) ? barState.retryContext.clips.length : 0;
  if (mode !== 'running' && retryCount > 0) {
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-primary';
    retryBtn.textContent = `Retry Failed (${retryCount})`;
    retryBtn.addEventListener('click', () => handlers.onRetryFailedBatch?.());
    actions.appendChild(retryBtn);
  }

  if (mode !== 'running' && barState.summaryDate) {
    const sumBtn = document.createElement('button');
    sumBtn.type = 'button';
    sumBtn.className = 'btn btn-primary';
    sumBtn.textContent = `Generate Summary (${barState.summaryDate})`;
    sumBtn.addEventListener('click', () => handlers.onGenerateSummaryFromBar?.(barState.summaryDate));
    actions.appendChild(sumBtn);
  }

  if (pendingJobsCount > 0) {
    const jobsBtn = document.createElement('button');
    jobsBtn.type = 'button';
    jobsBtn.className = 'btn';
    jobsBtn.textContent = `Batch Jobs (${pendingJobsCount})`;
    jobsBtn.addEventListener('click', () => handlers.onOpenBatchJobs?.());
    actions.appendChild(jobsBtn);
  }

  if (mode !== 'running') {
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'btn';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', () => handlers.onDismissAiBar?.());
    actions.appendChild(dismissBtn);
  }

  topRow.append(left, actions);
  bar.appendChild(topRow);

  if (mode === 'running') {
    const track = document.createElement('div');
    track.className = 'ai-progress-track';
    const fill = document.createElement('div');
    if (barState.pct === null || barState.pct === undefined || !Number.isFinite(Number(barState.pct))) {
      fill.className = 'ai-progress-fill indeterminate';
    } else {
      fill.className = 'ai-progress-fill';
      fill.style.width = `${Math.max(2, Math.min(100, Number(barState.pct)))}%`;
    }
    track.appendChild(fill);
    bar.appendChild(track);
  }

  const errors = Array.isArray(barState.errors) ? barState.errors : [];
  if (errors.length > 0) {
    const det = document.createElement('details');
    det.className = 'ai-error-details';
    if (errors.length <= 4) det.open = true;
    const sum = document.createElement('summary');
    sum.textContent = `Failed clip details (${errors.length})`;
    det.appendChild(sum);
    const list = document.createElement('ul');
    list.className = 'ai-error-list';
    for (const err of errors) {
      const li = document.createElement('li');
      li.textContent = `${err.label || 'Clip'}: ${err.message || 'Unknown error'}`;
      list.appendChild(li);
    }
    det.appendChild(list);
    bar.appendChild(det);
  }

  container.appendChild(bar);
}
