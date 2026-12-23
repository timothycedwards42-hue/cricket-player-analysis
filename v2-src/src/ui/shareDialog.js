import { buildShareUrl } from '../data/audience.js';

export function createShareDialog({ getState, onPreviewMode, onToast }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'shareAudienceDialog';
  dialog.className = 'cmd-dialog ai-dialog share-dialog';

  const body = document.createElement('div');
  body.className = 'ai-dialog-body';
  dialog.appendChild(body);
  document.body.appendChild(dialog);

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  function makeList(items, kind) {
    const ul = document.createElement('ul');
    ul.className = `share-list ${kind}`;
    for (const txt of items) {
      const li = document.createElement('li');
      li.textContent = txt;
      ul.appendChild(li);
    }
    return ul;
  }

  async function copyShareLink(shareMode, label) {
    const st = getState();
    const url = buildShareUrl({
      shareMode,
      playerName: shareMode === 'player' ? st.selectedPlayer : (st.selectedPlayer || ''),
      view: st.activeView === 'capture' ? 'studio' : st.activeView
    });
    try {
      await navigator.clipboard.writeText(url);
      onToast?.(`${label} copied`);
    } catch {
      onToast?.(url);
    }
  }

  function render() {
    const st = getState();
    const playerName = st.selectedPlayer || 'Selected Player';
    body.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.className = 'ai-dialog-title';
    title.textContent = 'Share & Audience Views';
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    sub.textContent = `Generate clean, role-scoped links for ${playerName} or preview what each person sees.`;
    titleWrap.append(title, sub);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => dialog.close());
    head.append(titleWrap, closeBtn);
    body.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'share-grid';

    // Card 1: Player / Parent Link
    const pCard = document.createElement('div');
    pCard.className = 'share-card';
    const pHead = document.createElement('div');
    pHead.className = 'finding-top';
    const pTitle = document.createElement('strong');
    pTitle.textContent = 'Player / Parent Link';
    const pBadge = document.createElement('span');
    pBadge.className = 'pill pill-batting';
    pBadge.textContent = 'Player View';
    pHead.append(pTitle, pBadge);

    const pDesc = document.createElement('div');
    pDesc.className = 'kpi-sub';
    pDesc.textContent = `Scoped strictly to ${playerName}.`;

    const pShownLbl = document.createElement('span');
    pShownLbl.className = 'section-label';
    pShownLbl.textContent = 'Shown';
    const pShown = makeList([
      `Locked to ${playerName} only`,
      'Player-visible Training Plan drills + Practiced Today check-in',
      'Clips, playback, drawing, Frame Flags & Ranked Findings',
      'Session Summary, Flag & Clip Explorer, Split View & Ideal Library'
    ], 'shown');

    const pHiddenLbl = document.createElement('span');
    pHiddenLbl.className = 'section-label';
    pHiddenLbl.textContent = 'Hidden';
    const pHidden = makeList([
      'Other players',
      'Coaching Hub (Teams, Session Plans, Philosophy)',
      'Coach Only drills',
      'Session Notes & Message Player',
      'Capture & Cut, AI Key, Batch Jobs & Edit/Delete Clip'
    ], 'hidden');

    const pActs = document.createElement('div');
    pActs.className = 'btn-group share-card-actions';
    const copyPBtn = document.createElement('button');
    copyPBtn.type = 'button';
    copyPBtn.className = 'btn btn-primary';
    copyPBtn.textContent = 'Copy Player Link';
    copyPBtn.addEventListener('click', () => copyShareLink('player', 'Player View link'));
    const prevPBtn = document.createElement('button');
    prevPBtn.type = 'button';
    prevPBtn.className = 'btn';
    prevPBtn.textContent = 'Preview as Player';
    prevPBtn.addEventListener('click', () => {
      dialog.close();
      onPreviewMode?.('player');
    });
    pActs.append(copyPBtn, prevPBtn);
    pCard.append(pHead, pDesc, pShownLbl, pShown, pHiddenLbl, pHidden, pActs);

    // Card 2: Collaborating Coach Link
    const cCard = document.createElement('div');
    cCard.className = 'share-card';
    const cHead = document.createElement('div');
    cHead.className = 'finding-top';
    const cTitle = document.createElement('strong');
    cTitle.textContent = 'Collaborating Coach Link';
    const cBadge = document.createElement('span');
    cBadge.className = 'pill pill-accent';
    cBadge.textContent = 'Coach View';
    cHead.append(cTitle, cBadge);

    const cDesc = document.createElement('div');
    cDesc.className = 'kpi-sub';
    cDesc.textContent = 'Shared coaching workspace across players.';

    const cShownLbl = document.createElement('span');
    cShownLbl.className = 'section-label';
    cShownLbl.textContent = 'Shown';
    const cShown = makeList([
      'Coaching Hub (Teams, Team Training Plans, Drill Library & Philosophy)',
      'All players, Session Notes, Clip Notes & Message Player',
      'Frame Flags, Correct AI & Coach Only drills',
      'Full Training Plan editing & visibility toggles',
      'Flag & Clip Explorer, Split View, Ideal Library & Go Live'
    ], 'shown');

    const cHiddenLbl = document.createElement('span');
    cHiddenLbl.className = 'section-label';
    cHiddenLbl.textContent = 'Hidden';
    const cHidden = makeList([
      'Gemini API Key settings',
      'Capture & Cut ingest tab',
      'Batch Jobs manager',
      'Destructive Edit / Delete Clip & Open v1'
    ], 'hidden');

    const cActs = document.createElement('div');
    cActs.className = 'btn-group share-card-actions';
    const copyCBtn = document.createElement('button');
    copyCBtn.type = 'button';
    copyCBtn.className = 'btn btn-primary';
    copyCBtn.textContent = 'Copy Coach Link';
    copyCBtn.addEventListener('click', () => copyShareLink('coach', 'Coach View link'));
    const copyHubBtn = document.createElement('button');
    copyHubBtn.type = 'button';
    copyHubBtn.className = 'btn';
    copyHubBtn.textContent = 'Copy Coaching Hub Link';
    copyHubBtn.addEventListener('click', async () => {
      const url = buildShareUrl({ shareMode: 'coach', view: 'coaching' });
      try {
        await navigator.clipboard.writeText(url);
        onToast?.('Coaching Hub link copied');
      } catch {
        onToast?.(url);
      }
    });
    const prevCBtn = document.createElement('button');
    prevCBtn.type = 'button';
    prevCBtn.className = 'btn';
    prevCBtn.textContent = 'Preview as Coach';
    prevCBtn.addEventListener('click', () => {
      dialog.close();
      onPreviewMode?.('coach');
    });
    cActs.append(copyCBtn, copyHubBtn, prevCBtn);
    cCard.append(cHead, cDesc, cShownLbl, cShown, cHiddenLbl, cHidden, cActs);

    grid.append(pCard, cCard);
    body.appendChild(grid);

    const note = document.createElement('div');
    note.className = 'share-footnote';
    note.textContent = 'Note: Share links use clean URL view-scoping with zero login friction for trusted players, parents, and coaches. The capability model is built to plug straight into per-role Supabase Auth or signed tokens whenever hard access control is needed.';
    body.appendChild(note);
  }

  function open() {
    render();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  return { open, close: () => dialog.close() };
}
