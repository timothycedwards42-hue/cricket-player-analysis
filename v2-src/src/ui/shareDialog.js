import { buildShareUrl } from '../data/audience.js';
import { confirmDialog } from './dialogs.js';
import {
  createShareToken,
  listShareTokens,
  revokeShareToken,
  listUserRoles,
  upsertUserRole,
  deleteUserRole
} from '../data/authSession.js';
import step1SqlRaw from '../../sql/01_option_g_install.sql?raw';
import step2SqlRaw from '../../sql/02_option_g_lockdown.sql?raw';

function attachDialogLightDismiss(dialog) {
  dialog.setAttribute('closedby', 'any');
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (ev) => {
      const r = dialog.getBoundingClientRect();
      return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (ev) => {
      pressedOutside = isOutside(ev);
    });
    dialog.addEventListener('pointerup', (ev) => {
      if (pressedOutside && isOutside(ev)) dialog.close();
      pressedOutside = false;
    });
  }
}

function formatDateShort(iso) {
  if (!iso) return 'Never';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  return dt.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function createShareDialog({ getState, onPreviewMode, onOpenSignIn, onRefreshAccess, onToast }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'shareAudienceDialog';
  dialog.className = 'cmd-dialog ai-dialog share-dialog';
  dialog.setAttribute('aria-labelledby', 'shareDialogTitle');
  attachDialogLightDismiss(dialog);

  const body = document.createElement('div');
  body.className = 'ai-dialog-body';
  dialog.appendChild(body);
  document.body.appendChild(dialog);

  const local = {
    tab: 'links', // 'links' | 'access' | 'sql'
    tokens: [],
    loadingTokens: false,
    tokensError: '',
    lastCreatedUrl: '',
    lastCreatedLabel: '',
    roles: [],
    loadingRoles: false,
    rolesError: '',
    ownerEmailDraft: '',
    playerLinkLabel: '',
    playerLinkExpiry: '90',
    coachLinkLabel: '',
    coachLinkExpiry: '90'
  };

  function isOwnerAuth(st) {
    return st?.access?.source === 'auth' && st?.access?.role === 'owner';
  }

  function hasStep1(st) {
    return st?.access?.backendMode === 'phase1' || st?.access?.backendMode === 'hardened';
  }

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

  async function copyText(text, toastLabel) {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      onToast?.(toastLabel);
    } catch {
      onToast?.('Copied text ready in preview');
    }
  }

  async function copyLegacyShareLink(shareMode, label) {
    const st = getState();
    const url = buildShareUrl({
      shareMode,
      playerName: st.selectedPlayer || '',
      view: st.activeView === 'capture' ? 'studio' : st.activeView
    });
    await copyText(url, `${label} copied`);
  }

  async function loadTokens() {
    const st = getState();
    if (!isOwnerAuth(st) || !hasStep1(st)) return;
    local.loadingTokens = true;
    local.tokensError = '';
    render();
    try {
      local.tokens = await listShareTokens();
    } catch (err) {
      local.tokensError = err?.message || 'Could not load share links.';
    } finally {
      local.loadingTokens = false;
      render();
    }
  }

  async function loadRoles() {
    const st = getState();
    if (!isOwnerAuth(st) || !hasStep1(st)) return;
    local.loadingRoles = true;
    local.rolesError = '';
    render();
    try {
      local.roles = await listUserRoles();
    } catch (err) {
      local.rolesError = err?.message || 'Could not load team access list.';
    } finally {
      local.loadingRoles = false;
      render();
    }
  }

  async function handleGenerateToken(role, label, expiryDays, view = 'studio') {
    const st = getState();
    const playerName = role === 'player' ? (st.selectedPlayer || '') : '';
    if (role === 'player' && !playerName) {
      onToast?.('Select a player first.');
      return;
    }
    const cleanDays = expiryDays === 'never' ? null : Number(expiryDays);
    try {
      const created = await createShareToken({
        role,
        playerName,
        label: String(label || '').trim() || (role === 'player' ? `${playerName} link` : 'Coach link'),
        expiresInDays: cleanDays
      });
      const url = buildShareUrl({
        shareMode: role,
        token: created.token,
        playerName: role === 'coach' ? (st.selectedPlayer || '') : '',
        view
      });
      local.lastCreatedUrl = url;
      local.lastCreatedLabel = `${role === 'player' ? 'Player' : 'Coach'} link (${created.label || created.token_prefix})`;
      await copyText(url, 'Secure share link generated & copied');
      await loadTokens();
    } catch (err) {
      onToast?.(`Could not create link: ${err.message}`);
    }
  }

  function renderAuthCallout(st) {
    const box = document.createElement('div');
    box.className = 'auth-alert warn share-callout';
    const msg = document.createElement('span');
    if (!hasStep1(st)) {
      msg.textContent = 'Server-side security SQL (Step 1) is not installed yet. Legacy URL view-scoping is shown below. Open Security SQL to upgrade.';
    } else if (!isOwnerAuth(st)) {
      msg.textContent = 'Sign in with your Owner email to generate revocable share tokens and manage Team Access.';
    }
    box.appendChild(msg);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary';
    if (!hasStep1(st)) {
      btn.textContent = 'Open Security SQL';
      btn.addEventListener('click', () => {
        local.tab = 'sql';
        render();
      });
    } else {
      btn.textContent = 'Owner Sign In';
      btn.addEventListener('click', () => {
        dialog.close();
        onOpenSignIn?.();
      });
    }
    box.appendChild(btn);
    return box;
  }

  function renderLinksTab(st) {
    const frag = document.createDocumentFragment();
    const playerName = st.selectedPlayer || 'Selected Player';
    const ownerReady = isOwnerAuth(st) && hasStep1(st);
    const hardened = st?.access?.backendMode === 'hardened';

    if (!ownerReady) {
      frag.appendChild(renderAuthCallout(st));
    }

    if (local.lastCreatedUrl) {
      const reveal = document.createElement('div');
      reveal.className = 'token-reveal-box';
      const rTop = document.createElement('div');
      rTop.className = 'finding-top';
      const rLbl = document.createElement('strong');
      rLbl.textContent = `Ready to share: ${local.lastCreatedLabel}`;
      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'link-btn';
      dismissBtn.textContent = 'Dismiss';
      dismissBtn.addEventListener('click', () => {
        local.lastCreatedUrl = '';
        local.lastCreatedLabel = '';
        render();
      });
      rTop.append(rLbl, dismissBtn);
      const rSub = document.createElement('div');
      rSub.className = 'kpi-sub';
      rSub.textContent = 'Copy this link now — only a SHA-256 hash is stored in Supabase, so the full token cannot be retrieved later.';
      const rRow = document.createElement('div');
      rRow.className = 'token-reveal-row';
      const rIn = document.createElement('input');
      rIn.type = 'text';
      rIn.readOnly = true;
      rIn.className = 'ctrl-input';
      rIn.value = local.lastCreatedUrl;
      const rCopy = document.createElement('button');
      rCopy.type = 'button';
      rCopy.className = 'btn btn-primary';
      rCopy.textContent = 'Copy Link';
      rCopy.addEventListener('click', () => copyText(local.lastCreatedUrl, 'Secure share link copied'));
      rRow.append(rIn, rCopy);
      reveal.append(rTop, rSub, rRow);
      frag.appendChild(reveal);
    }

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
    pDesc.textContent = `Scoped strictly to ${playerName} with server-side JSONB redaction.`;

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
    pHiddenLbl.textContent = 'Blocked Server-Side';
    const pHidden = makeList([
      'Other players & Coaching Hub tables/stats',
      'Coach Only drills & Coach Only recordings',
      'Session Notes, Plan, Outcomes & Message Player',
      'Capture & Cut, AI Key, Batch Jobs & Edit/Delete Clip'
    ], 'hidden');

    pCard.append(pHead, pDesc, pShownLbl, pShown, pHiddenLbl, pHidden);

    if (ownerReady) {
      const pOpts = document.createElement('div');
      pOpts.className = 'token-opts-row';
      const pLab = document.createElement('input');
      pLab.type = 'text';
      pLab.className = 'ctrl-input';
      pLab.placeholder = 'Label (e.g. Parent WhatsApp)';
      pLab.value = local.playerLinkLabel;
      pLab.addEventListener('input', () => { local.playerLinkLabel = pLab.value; });
      const pExp = document.createElement('select');
      pExp.className = 'ctrl-select';
      pExp.setAttribute('aria-label', 'Player link expiry');
      for (const [val, txt] of [['30', '30 days'], ['90', '90 days'], ['7', '7 days'], ['365', '1 year'], ['never', 'Never expires']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (val === local.playerLinkExpiry) o.selected = true;
        pExp.appendChild(o);
      }
      pExp.addEventListener('change', () => { local.playerLinkExpiry = pExp.value; });
      pOpts.append(pLab, pExp);
      pCard.appendChild(pOpts);
    }

    const pActs = document.createElement('div');
    pActs.className = 'btn-group share-card-actions';
    if (ownerReady) {
      const genPBtn = document.createElement('button');
      genPBtn.type = 'button';
      genPBtn.className = 'btn btn-primary';
      genPBtn.textContent = 'Generate & Copy Secure Link';
      genPBtn.addEventListener('click', () => {
        const view = st.activeView === 'capture' || st.activeView === 'coaching' ? 'studio' : st.activeView;
        handleGenerateToken('player', local.playerLinkLabel, local.playerLinkExpiry, view);
      });
      pActs.appendChild(genPBtn);
    } else if (!hardened) {
      const copyPBtn = document.createElement('button');
      copyPBtn.type = 'button';
      copyPBtn.className = 'btn btn-primary';
      copyPBtn.textContent = 'Copy Legacy Player Link';
      copyPBtn.addEventListener('click', () => copyLegacyShareLink('player', 'Legacy Player link'));
      pActs.appendChild(copyPBtn);
    }
    const prevPBtn = document.createElement('button');
    prevPBtn.type = 'button';
    prevPBtn.className = 'btn';
    prevPBtn.textContent = 'Preview as Player';
    prevPBtn.addEventListener('click', () => {
      dialog.close();
      onPreviewMode?.('player');
    });
    pActs.appendChild(prevPBtn);
    pCard.appendChild(pActs);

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
    cDesc.textContent = 'Optional revocable link for coaches without creating a login (or invite them in Team Access).';

    const cShownLbl = document.createElement('span');
    cShownLbl.className = 'section-label';
    cShownLbl.textContent = 'Allowed';
    const cShown = makeList([
      'Coaching Hub (Teams, Plans, Drill Library & Philosophy)',
      'All players, Session Notes, Clip Notes & Message Player',
      'Frame Flags, Correct AI, Coach Only drills & Go Live',
      'Full Training Plan editing & Ideal Library tagging'
    ], 'shown');

    const cHiddenLbl = document.createElement('span');
    cHiddenLbl.className = 'section-label';
    cHiddenLbl.textContent = 'Blocked Server-Side';
    const cHidden = makeList([
      'Share Token & Team Access management (Owner Auth only)',
      'Editing clip player/discipline/frames (trigger-guarded)',
      'Deleting player clips, Capture & Cut & AI Key'
    ], 'hidden');

    cCard.append(cHead, cDesc, cShownLbl, cShown, cHiddenLbl, cHidden);

    if (ownerReady) {
      const cOpts = document.createElement('div');
      cOpts.className = 'token-opts-row';
      const cLab = document.createElement('input');
      cLab.type = 'text';
      cLab.className = 'ctrl-input';
      cLab.placeholder = 'Label (e.g. Assistant Coach)';
      cLab.value = local.coachLinkLabel;
      cLab.addEventListener('input', () => { local.coachLinkLabel = cLab.value; });
      const cExp = document.createElement('select');
      cExp.className = 'ctrl-select';
      cExp.setAttribute('aria-label', 'Coach link expiry');
      for (const [val, txt] of [['30', '30 days'], ['90', '90 days'], ['7', '7 days'], ['365', '1 year'], ['never', 'Never expires']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (val === local.coachLinkExpiry) o.selected = true;
        cExp.appendChild(o);
      }
      cExp.addEventListener('change', () => { local.coachLinkExpiry = cExp.value; });
      cOpts.append(cLab, cExp);
      cCard.appendChild(cOpts);
    }

    const cActs = document.createElement('div');
    cActs.className = 'btn-group share-card-actions';
    if (ownerReady) {
      const genCBtn = document.createElement('button');
      genCBtn.type = 'button';
      genCBtn.className = 'btn btn-primary';
      genCBtn.textContent = 'Generate & Copy Secure Link';
      genCBtn.addEventListener('click', () => {
        const view = st.activeView === 'capture' ? 'studio' : st.activeView;
        handleGenerateToken('coach', local.coachLinkLabel, local.coachLinkExpiry, view);
      });
      const genHubBtn = document.createElement('button');
      genHubBtn.type = 'button';
      genHubBtn.className = 'btn';
      genHubBtn.textContent = 'Secure Hub Link';
      genHubBtn.addEventListener('click', () => {
        handleGenerateToken('coach', local.coachLinkLabel || 'Coaching Hub', local.coachLinkExpiry, 'coaching');
      });
      cActs.append(genCBtn, genHubBtn);
    } else if (!hardened) {
      const copyCBtn = document.createElement('button');
      copyCBtn.type = 'button';
      copyCBtn.className = 'btn btn-primary';
      copyCBtn.textContent = 'Copy Legacy Coach Link';
      copyCBtn.addEventListener('click', () => copyLegacyShareLink('coach', 'Legacy Coach link'));
      cActs.appendChild(copyCBtn);
    }
    const prevCBtn = document.createElement('button');
    prevCBtn.type = 'button';
    prevCBtn.className = 'btn';
    prevCBtn.textContent = 'Preview as Coach';
    prevCBtn.addEventListener('click', () => {
      dialog.close();
      onPreviewMode?.('coach');
    });
    cActs.appendChild(prevCBtn);
    cCard.appendChild(cActs);

    grid.append(pCard, cCard);
    frag.appendChild(grid);

    if (ownerReady) {
      const listSection = document.createElement('div');
      listSection.className = 'access-section';
      const lHead = document.createElement('div');
      lHead.className = 'finding-top';
      const lTitle = document.createElement('strong');
      lTitle.textContent = 'Active & Revoked Share Links';
      const refBtn = document.createElement('button');
      refBtn.type = 'button';
      refBtn.className = 'btn';
      refBtn.textContent = local.loadingTokens ? 'Refreshing...' : 'Refresh';
      refBtn.disabled = local.loadingTokens;
      refBtn.addEventListener('click', loadTokens);
      lHead.append(lTitle, refBtn);
      listSection.appendChild(lHead);

      if (local.tokensError) {
        const errEl = document.createElement('div');
        errEl.className = 'auth-feedback error';
        errEl.textContent = local.tokensError;
        listSection.appendChild(errEl);
      } else if (!local.tokens.length && !local.loadingTokens) {
        const empty = document.createElement('div');
        empty.className = 'kpi-sub';
        empty.textContent = 'No share links generated yet. Create one above to share securely.';
        listSection.appendChild(empty);
      } else {
        const tbl = document.createElement('div');
        tbl.className = 'access-table';
        for (const t of local.tokens) {
          const row = document.createElement('div');
          row.className = `access-row${t.revoked_at ? ' revoked' : ''}`;
          const info = document.createElement('div');
          info.className = 'access-row-main';
          const top = document.createElement('div');
          top.className = 'access-row-top';
          const rPill = document.createElement('span');
          rPill.className = `pill ${t.role === 'player' ? 'pill-batting' : 'pill-accent'}`;
          rPill.textContent = t.role === 'player' ? 'Player' : 'Coach';
          const name = document.createElement('strong');
          name.textContent = t.label || t.player_name || t.token_prefix;
          const pref = document.createElement('span');
          pref.className = 'mono-chip';
          pref.textContent = `${t.token_prefix}...`;
          top.append(rPill, name, pref);
          if (t.revoked_at) {
            const rv = document.createElement('span');
            rv.className = 'pill pill-bowling';
            rv.textContent = 'Revoked';
            top.appendChild(rv);
          }
          const meta = document.createElement('div');
          meta.className = 'kpi-sub';
          const parts = [
            t.player_name ? `Player: ${t.player_name}` : 'All players',
            `Expires: ${formatDateShort(t.expires_at)}`,
            `Uses: ${Number(t.use_count || 0)}`
          ];
          if (t.last_used_at) parts.push(`Last used: ${formatDateShort(t.last_used_at)}`);
          meta.textContent = parts.join(' · ');
          info.append(top, meta);
          row.appendChild(info);

          if (!t.revoked_at) {
            const revBtn = document.createElement('button');
            revBtn.type = 'button';
            revBtn.className = 'btn btn-danger-soft';
            revBtn.textContent = 'Revoke';
            revBtn.addEventListener('click', async () => {
              if (!(await confirmDialog(`Revoke share link "${t.label || t.token_prefix}"? Anyone using it will lose access immediately.`, { danger: true, title: 'Revoke Share Link', confirmLabel: 'Revoke' }))) return;
              revBtn.disabled = true;
              try {
                await revokeShareToken(t.id);
                onToast?.('Share link revoked');
                await loadTokens();
              } catch (err) {
                revBtn.disabled = false;
                onToast?.(`Revoke failed: ${err.message}`);
              }
            });
            row.appendChild(revBtn);
          }
          tbl.appendChild(row);
        }
        listSection.appendChild(tbl);
      }
      frag.appendChild(listSection);
    }

    const note = document.createElement('div');
    note.className = 'share-footnote';
    note.textContent = hardened
      ? 'Server-side RLS lockdown is active. Legacy unsigned #share= links are disabled; only authenticated accounts and valid revocable #token= links can access Supabase.'
      : 'Phase 1 / Migration mode: legacy unsigned links remain active until you run 02_option_g_lockdown.sql. Secure #token= links enforce server-side JSONB redaction immediately once Step 1 is installed.';
    frag.appendChild(note);

    return frag;
  }

  function renderAccessTab(st) {
    const frag = document.createDocumentFragment();
    if (!isOwnerAuth(st) || !hasStep1(st)) {
      frag.appendChild(renderAuthCallout(st));
      return frag;
    }

    const intro = document.createElement('div');
    intro.className = 'kpi-sub';
    intro.textContent = 'Assign roles to Supabase Auth emails. Invited users can sign in with Password or Magic Link; create their account in Supabase Authentication -> Users if you want them to use a password immediately.';
    frag.appendChild(intro);

    const form = document.createElement('form');
    form.className = 'access-add-form';

    const emailIn = document.createElement('input');
    emailIn.type = 'email';
    emailIn.className = 'ctrl-input';
    emailIn.placeholder = 'coach@example.com';
    emailIn.required = true;
    emailIn.setAttribute('aria-label', 'User email');

    const nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.className = 'ctrl-input';
    nameIn.placeholder = 'Display name';
    nameIn.setAttribute('aria-label', 'Display name');

    const roleSel = document.createElement('select');
    roleSel.className = 'ctrl-select';
    roleSel.setAttribute('aria-label', 'Role');
    for (const [val, lbl] of [['coach', 'Coach'], ['owner', 'Owner'], ['player', 'Player']]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      roleSel.appendChild(o);
    }

    const allowedIn = document.createElement('input');
    allowedIn.type = 'text';
    allowedIn.className = 'ctrl-input';
    allowedIn.placeholder = 'Allowed player names (comma-separated)';
    allowedIn.style.display = 'none';
    allowedIn.setAttribute('aria-label', 'Allowed players');
    roleSel.addEventListener('change', () => {
      allowedIn.style.display = roleSel.value === 'player' ? '' : 'none';
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'submit';
    addBtn.className = 'btn btn-primary';
    addBtn.textContent = 'Save Access';

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      addBtn.disabled = true;
      try {
        const allowedPlayers = roleSel.value === 'player'
          ? allowedIn.value.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
        await upsertUserRole({
          email: emailIn.value.trim(),
          role: roleSel.value,
          displayName: nameIn.value.trim(),
          allowedPlayers
        });
        onToast?.(`Saved ${roleSel.value} access for ${emailIn.value.trim()}`);
        emailIn.value = '';
        nameIn.value = '';
        allowedIn.value = '';
        await loadRoles();
      } catch (err) {
        onToast?.(`Failed to save role: ${err.message}`);
      } finally {
        addBtn.disabled = false;
      }
    });

    form.append(emailIn, nameIn, roleSel, allowedIn, addBtn);
    frag.appendChild(form);

    const listWrap = document.createElement('div');
    listWrap.className = 'access-section';
    const head = document.createElement('div');
    head.className = 'finding-top';
    const title = document.createElement('strong');
    title.textContent = 'Assigned Accounts';
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'btn';
    refBtn.textContent = local.loadingRoles ? 'Refreshing...' : 'Refresh';
    refBtn.disabled = local.loadingRoles;
    refBtn.addEventListener('click', loadRoles);
    head.append(title, refBtn);
    listWrap.appendChild(head);

    if (local.rolesError) {
      const errEl = document.createElement('div');
      errEl.className = 'auth-feedback error';
      errEl.textContent = local.rolesError;
      listWrap.appendChild(errEl);
    } else if (!local.roles.length && !local.loadingRoles) {
      const empty = document.createElement('div');
      empty.className = 'kpi-sub';
      empty.textContent = 'No accounts loaded yet.';
      listWrap.appendChild(empty);
    } else {
      const tbl = document.createElement('div');
      tbl.className = 'access-table';
      for (const r of local.roles) {
        const row = document.createElement('div');
        row.className = 'access-row';
        const main = document.createElement('div');
        main.className = 'access-row-main';
        const top = document.createElement('div');
        top.className = 'access-row-top';
        const pill = document.createElement('span');
        pill.className = `pill ${r.role === 'owner' ? 'pill-accent' : (r.role === 'player' ? 'pill-batting' : 'pill-bowling')}`;
        pill.textContent = r.role;
        const em = document.createElement('strong');
        em.textContent = r.email;
        top.append(pill, em);
        if (r.display_name) {
          const dn = document.createElement('span');
          dn.className = 'kpi-sub';
          dn.textContent = r.display_name;
          top.appendChild(dn);
        }
        const meta = document.createElement('div');
        meta.className = 'kpi-sub';
        const linkTxt = r.user_id ? 'Auth linked' : 'Waiting for first confirmed sign-in';
        const scopeTxt = r.role === 'player' && Array.isArray(r.allowed_players) && r.allowed_players.length
          ? `Players: ${r.allowed_players.join(', ')}`
          : (r.role === 'player' ? 'No players assigned' : 'All players');
        meta.textContent = `${linkTxt} · ${scopeTxt}`;
        main.append(top, meta);
        row.appendChild(main);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger-soft';
        delBtn.textContent = 'Remove';
        delBtn.addEventListener('click', async () => {
          if (!(await confirmDialog(`Remove access for ${r.email}?`, { danger: true, title: 'Remove Access', confirmLabel: 'Remove' }))) return;
          delBtn.disabled = true;
          try {
            await deleteUserRole(r.id);
            onToast?.(`Removed ${r.email}`);
            await loadRoles();
          } catch (err) {
            delBtn.disabled = false;
            onToast?.(`Could not remove: ${err.message}`);
          }
        });
        row.appendChild(delBtn);
        tbl.appendChild(row);
      }
      listWrap.appendChild(tbl);
    }

    frag.appendChild(listWrap);
    return frag;
  }

  function renderSqlTab(st) {
    const frag = document.createDocumentFragment();
    const step1Installed = hasStep1(st);
    const hardened = st?.access?.backendMode === 'hardened';
    const signedEmail = st?.access?.source === 'auth' ? (st.access.user?.email || '') : '';

    if (!local.ownerEmailDraft && signedEmail) {
      local.ownerEmailDraft = signedEmail;
    }

    const statusGrid = document.createElement('div');
    statusGrid.className = 'sql-status-grid';

    const makeStatusCard = (label, value, tone) => {
      const c = document.createElement('div');
      c.className = 'sql-status-card';
      const l = document.createElement('span');
      l.className = 'section-label';
      l.textContent = label;
      const v = document.createElement('span');
      v.className = `pill ${tone}`;
      v.textContent = value;
      c.append(l, v);
      return c;
    };

    statusGrid.append(
      makeStatusCard('Step 1 Install', step1Installed ? 'Installed' : 'Not Installed', step1Installed ? 'pill-batting' : 'pill-bowling'),
      makeStatusCard('Step 2 Lockdown', hardened ? 'Active (Hardened)' : 'Open (v1 Compatible)', hardened ? 'pill-batting' : 'pill-bowling'),
      makeStatusCard('Current Session', signedEmail ? `Signed in (${st.access.role})` : (st?.access?.source === 'token' ? 'Share Token' : 'Not signed in'), signedEmail ? 'pill-accent' : '')
    );
    frag.appendChild(statusGrid);

    const step1Card = document.createElement('div');
    step1Card.className = 'sql-step-card';
    const s1Title = document.createElement('strong');
    s1Title.textContent = '1. Safe Install SQL (keeps legacy v1 working)';
    const s1Desc = document.createElement('div');
    s1Desc.className = 'kpi-sub';
    s1Desc.textContent = 'Creates app_user_roles, share_tokens, server-side player redaction RPCs, coach update guard, and seeds your Owner email without dropping legacy anon policies.';

    const emailWrap = document.createElement('label');
    emailWrap.className = 'ai-field';
    const emailLbl = document.createElement('span');
    emailLbl.className = 'section-label';
    emailLbl.textContent = 'Owner Email (injected into Step 1 SQL)';
    const emailIn = document.createElement('input');
    emailIn.type = 'email';
    emailIn.className = 'ctrl-input';
    emailIn.placeholder = 'you@example.com';
    emailIn.value = local.ownerEmailDraft;
    emailIn.addEventListener('input', () => { local.ownerEmailDraft = emailIn.value.trim(); });
    emailWrap.append(emailLbl, emailIn);

    const s1Acts = document.createElement('div');
    s1Acts.className = 'btn-group';
    const copy1Btn = document.createElement('button');
    copy1Btn.type = 'button';
    copy1Btn.className = 'btn btn-primary';
    copy1Btn.textContent = 'Copy Step 1 SQL (Safe Install)';
    copy1Btn.addEventListener('click', () => {
      const targetEmail = local.ownerEmailDraft.trim().toLowerCase();
      const sql = targetEmail
        ? step1SqlRaw.replaceAll('YOUR_OWNER_EMAIL@EXAMPLE.COM', targetEmail)
        : step1SqlRaw;
      copyText(sql, targetEmail ? `Step 1 SQL copied (Owner: ${targetEmail})` : 'Step 1 SQL copied — replace YOUR_OWNER_EMAIL@EXAMPLE.COM before running');
    });
    const recheckBtn = document.createElement('button');
    recheckBtn.type = 'button';
    recheckBtn.className = 'btn';
    recheckBtn.textContent = 'Re-check Status';
    recheckBtn.addEventListener('click', () => onRefreshAccess?.());
    s1Acts.append(copy1Btn, recheckBtn);
    step1Card.append(s1Title, s1Desc, emailWrap, s1Acts);

    const step2Card = document.createElement('div');
    step2Card.className = 'sql-step-card';
    const s2Title = document.createElement('strong');
    s2Title.textContent = '2. Full Anon Lockdown SQL (run after testing Owner sign-in)';
    const s2Desc = document.createElement('div');
    s2Desc.className = 'kpi-sub';
    s2Desc.textContent = 'Includes a pre-flight lockout guard that refuses to run unless an Owner row has a linked user_id. Locks down cricket_analyses, PlayCricket tables/views, run_readonly_query, and makes coach-recordings private.';
    const s2Warn = document.createElement('div');
    s2Warn.className = 'kpi-sub';
    s2Warn.textContent = 'Note: Legacy v1 (index.html) will lose Supabase access once Step 2 runs.';
    const copy2Btn = document.createElement('button');
    copy2Btn.type = 'button';
    copy2Btn.className = 'btn';
    copy2Btn.textContent = 'Copy Step 2 SQL (Lock Down Anon)';
    copy2Btn.addEventListener('click', () => copyText(step2SqlRaw, 'Step 2 Lockdown SQL copied'));
    step2Card.append(s2Title, s2Desc, s2Warn, copy2Btn);

    const checklist = document.createElement('div');
    checklist.className = 'share-footnote';
    checklist.textContent = 'Rollout: (1) Copy & run Step 1 SQL in Supabase SQL Editor. (2) Sign in via Email + Password or Magic Link in v2 so your user_id links automatically. (3) Copy & run Step 2 SQL to lock down anon access.';

    frag.append(step1Card, step2Card, checklist);
    return frag;
  }

  function render() {
    const st = getState();
    body.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    const title = document.createElement('h1');
    title.id = 'shareDialogTitle';
    title.className = 'ai-dialog-title';
    title.textContent = 'Share & Access Control';
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    sub.textContent = 'Manage revocable Player/Coach share links, invited accounts, and Supabase RLS rollout.';
    titleWrap.append(title, sub);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => dialog.close());
    head.append(titleWrap, closeBtn);
    body.appendChild(head);

    const tabs = document.createElement('div');
    tabs.className = 'segmented share-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Access control sections');
    for (const [val, label] of [
      ['links', 'Share Links'],
      ['access', 'Team Access'],
      ['sql', 'Security SQL']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'tab';
      b.className = `seg-btn${local.tab === val ? ' active' : ''}`;
      b.setAttribute('aria-selected', String(local.tab === val));
      b.textContent = label;
      b.addEventListener('click', () => {
        local.tab = val;
        render();
        if (val === 'links') loadTokens();
        if (val === 'access') loadRoles();
      });
      tabs.appendChild(b);
    }
    body.appendChild(tabs);

    if (local.tab === 'links') body.appendChild(renderLinksTab(st));
    else if (local.tab === 'access') body.appendChild(renderAccessTab(st));
    else body.appendChild(renderSqlTab(st));
  }

  function open(initialTab = 'links') {
    local.tab = initialTab;
    render();
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    if (local.tab === 'links') loadTokens();
    if (local.tab === 'access') loadRoles();
  }

  return { open, close: () => dialog.close(), refresh: render };
}
