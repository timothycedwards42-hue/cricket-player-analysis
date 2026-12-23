import {
  signInWithPassword,
  signInWithMagicLink,
  sendPasswordReset,
  updateCurrentPassword
} from '../data/authSession.js';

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

function createAuthForm({
  idPrefix,
  initialEmail = '',
  headingTag = 'h1',
  headingText = 'Sign in to Cricket Studio',
  subtitleText = 'Owner and invited Coaches sign in with email. Players and parents use a secure share link.',
  showCancel = false,
  onCancel = null,
  onSignedIn = null,
  onToast = null
}) {
  let mode = 'password'; // 'password' | 'magic'
  let busy = false;

  const wrap = document.createElement('div');
  wrap.className = 'auth-card-inner';

  const brandRow = document.createElement('div');
  brandRow.className = 'auth-brand-row';
  const brand = document.createElement('span');
  brand.className = 'brand';
  brand.textContent = 'Cricket Studio';
  const pill = document.createElement('span');
  pill.className = 'preview-pill';
  pill.textContent = 'v2';
  brandRow.append(brand, pill);

  const heading = document.createElement(headingTag);
  heading.id = `${idPrefix}Title`;
  heading.className = 'auth-title';
  heading.textContent = headingText;

  const sub = document.createElement('p');
  sub.className = 'auth-subtitle';
  sub.textContent = subtitleText;

  const modeSeg = document.createElement('div');
  modeSeg.className = 'segmented auth-mode-tabs';
  modeSeg.setAttribute('role', 'tablist');
  modeSeg.setAttribute('aria-label', 'Sign-in method');

  const pwTab = document.createElement('button');
  pwTab.type = 'button';
  pwTab.role = 'tab';
  pwTab.className = 'seg-btn active';
  pwTab.textContent = 'Password';
  pwTab.setAttribute('aria-selected', 'true');

  const magicTab = document.createElement('button');
  magicTab.type = 'button';
  magicTab.role = 'tab';
  magicTab.className = 'seg-btn';
  magicTab.textContent = 'Magic Link';
  magicTab.setAttribute('aria-selected', 'false');

  modeSeg.append(pwTab, magicTab);

  const form = document.createElement('form');
  form.className = 'auth-form';

  const emailField = document.createElement('div');
  emailField.className = 'ai-field';
  const emailLbl = document.createElement('label');
  emailLbl.htmlFor = `${idPrefix}Email`;
  emailLbl.className = 'section-label';
  emailLbl.textContent = 'Email';
  const emailIn = document.createElement('input');
  emailIn.type = 'email';
  emailIn.id = `${idPrefix}Email`;
  emailIn.name = 'email';
  emailIn.className = 'ctrl-input auth-input';
  emailIn.autocomplete = 'username';
  emailIn.spellcheck = false;
  emailIn.setAttribute('enterkeyhint', 'next');
  emailIn.placeholder = 'you@example.com';
  emailIn.required = true;
  if (initialEmail) emailIn.value = initialEmail;
  emailIn.autofocus = true;
  emailField.append(emailLbl, emailIn);

  const pwField = document.createElement('div');
  pwField.className = 'ai-field';
  const pwLbl = document.createElement('label');
  pwLbl.htmlFor = `${idPrefix}Password`;
  pwLbl.className = 'section-label';
  pwLbl.textContent = 'Password';
  const pwRow = document.createElement('div');
  pwRow.className = 'auth-password-row';
  const pwIn = document.createElement('input');
  pwIn.type = 'password';
  pwIn.id = `${idPrefix}Password`;
  pwIn.name = 'password';
  pwIn.className = 'ctrl-input auth-input';
  pwIn.autocomplete = 'current-password';
  pwIn.setAttribute('enterkeyhint', 'done');
  pwIn.placeholder = 'Enter your password';
  pwIn.required = true;
  const togglePwBtn = document.createElement('button');
  togglePwBtn.type = 'button';
  togglePwBtn.className = 'btn';
  togglePwBtn.textContent = 'Show';
  togglePwBtn.setAttribute('aria-label', 'Show password');
  togglePwBtn.addEventListener('click', () => {
    const show = pwIn.type === 'password';
    pwIn.type = show ? 'text' : 'password';
    togglePwBtn.textContent = show ? 'Hide' : 'Show';
    togglePwBtn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  pwRow.append(pwIn, togglePwBtn);
  pwField.append(pwLbl, pwRow);

  const statusBox = document.createElement('div');
  statusBox.className = 'auth-feedback';
  statusBox.setAttribute('role', 'alert');
  statusBox.setAttribute('aria-live', 'polite');
  statusBox.hidden = true;

  const setFeedback = (text, kind = 'error') => {
    if (!text) {
      statusBox.hidden = true;
      statusBox.textContent = '';
      statusBox.className = 'auth-feedback';
      return;
    }
    statusBox.hidden = false;
    statusBox.textContent = text;
    statusBox.className = `auth-feedback ${kind}`;
  };

  const actionsRow = document.createElement('div');
  actionsRow.className = 'auth-actions';
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn btn-primary auth-submit-btn';
  submitBtn.textContent = 'Sign In';

  const linksRow = document.createElement('div');
  linksRow.className = 'auth-links-row';
  const forgotBtn = document.createElement('button');
  forgotBtn.type = 'button';
  forgotBtn.className = 'link-btn';
  forgotBtn.textContent = 'Forgot password?';
  linksRow.appendChild(forgotBtn);

  if (showCancel) {
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => onCancel?.());
    actionsRow.append(cancelBtn, submitBtn);
  } else {
    actionsRow.appendChild(submitBtn);
  }

  const syncModeUi = () => {
    const isPw = mode === 'password';
    pwTab.classList.toggle('active', isPw);
    pwTab.setAttribute('aria-selected', String(isPw));
    magicTab.classList.toggle('active', !isPw);
    magicTab.setAttribute('aria-selected', String(!isPw));
    pwField.style.display = isPw ? '' : 'none';
    pwIn.required = isPw;
    emailIn.setAttribute('enterkeyhint', isPw ? 'next' : 'done');
    forgotBtn.style.display = isPw ? '' : 'none';
    submitBtn.textContent = isPw ? 'Sign In' : 'Send Magic Link';
    setFeedback('');
  };

  pwTab.addEventListener('click', () => { mode = 'password'; syncModeUi(); });
  magicTab.addEventListener('click', () => { mode = 'magic'; syncModeUi(); });

  forgotBtn.addEventListener('click', async () => {
    const email = emailIn.value.trim();
    if (!email) {
      setFeedback('Enter your email address first, then click Forgot password?.', 'error');
      emailIn.focus();
      return;
    }
    if (busy) return;
    busy = true;
    forgotBtn.disabled = true;
    setFeedback('');
    try {
      await sendPasswordReset(email);
      setFeedback(`Password reset email sent to ${email}. Open the link in your inbox to set a new password.`, 'ok');
      onToast?.('Password reset email sent');
    } catch (err) {
      setFeedback(err?.message || 'Could not send password reset email.', 'error');
    } finally {
      busy = false;
      forgotBtn.disabled = false;
    }
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const email = emailIn.value.trim();
    if (!email) {
      emailIn.focus();
      return;
    }
    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = mode === 'password' ? 'Signing in...' : 'Sending...';
    setFeedback('');
    try {
      if (mode === 'password') {
        await signInWithPassword(email, pwIn.value);
        onToast?.('Signed in');
        await onSignedIn?.();
      } else {
        await signInWithMagicLink(email);
        setFeedback(`Magic link sent to ${email}. Check your inbox and open the link to sign in.`, 'ok');
        onToast?.('Magic link sent');
      }
    } catch (err) {
      const msg = String(err?.message || 'Sign-in failed.');
      if (mode === 'magic' && /signups not allowed|user not found/i.test(msg)) {
        setFeedback('No account found for that email yet. Ask the owner to create or invite your user in Supabase Authentication.', 'error');
      } else {
        setFeedback(msg, 'error');
      }
    } finally {
      busy = false;
      submitBtn.disabled = false;
      submitBtn.textContent = mode === 'password' ? 'Sign In' : 'Send Magic Link';
    }
  });

  syncModeUi();
  form.append(emailField, pwField, statusBox, actionsRow, linksRow);
  wrap.append(brandRow, heading, sub, modeSeg, form);
  return { element: wrap, emailIn, pwIn, setFeedback };
}

export function createAuthUi({ onAuthSuccess, onSignOut, onRetry, onToast } = {}) {
  // Modal sign-in dialog (opened from TopBar / Share dialog in Phase 1)
  const signInDialog = document.createElement('dialog');
  signInDialog.id = 'authSignInDialog';
  signInDialog.className = 'cmd-dialog ai-dialog auth-dialog';
  signInDialog.setAttribute('aria-labelledby', 'authModalTitle');
  attachDialogLightDismiss(signInDialog);
  const signInBody = document.createElement('div');
  signInBody.className = 'ai-dialog-body';
  signInDialog.appendChild(signInBody);
  document.body.appendChild(signInDialog);

  // Password recovery dialog
  const pwDialog = document.createElement('dialog');
  pwDialog.id = 'authSetPasswordDialog';
  pwDialog.className = 'cmd-dialog ai-dialog auth-dialog';
  pwDialog.setAttribute('aria-labelledby', 'authResetPwTitle');
  attachDialogLightDismiss(pwDialog);
  const pwBody = document.createElement('div');
  pwBody.className = 'ai-dialog-body';
  pwDialog.appendChild(pwBody);
  document.body.appendChild(pwDialog);

  function closeModals() {
    if (signInDialog.open) signInDialog.close();
    if (pwDialog.open) pwDialog.close();
  }

  function openSignInModal({ initialEmail = '', note = '' } = {}) {
    signInBody.innerHTML = '';
    const built = createAuthForm({
      idPrefix: 'authModal',
      initialEmail,
      headingTag: 'h1',
      headingText: 'Owner & Coach Sign In',
      subtitleText: note || 'Sign in with your Supabase Auth email to manage access, create revocable share links, and stay signed in after lockdown.',
      showCancel: true,
      onCancel: () => signInDialog.close(),
      onSignedIn: async () => {
        signInDialog.close();
        await onAuthSuccess?.();
      },
      onToast
    });
    signInBody.appendChild(built.element);
    if (typeof signInDialog.showModal === 'function') {
      if (!signInDialog.open) signInDialog.showModal();
    } else {
      signInDialog.setAttribute('open', '');
    }
    built.emailIn.focus();
  }

  function openSetPasswordModal() {
    pwBody.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'auth-card-inner';

    const title = document.createElement('h1');
    title.id = 'authResetPwTitle';
    title.className = 'auth-title';
    title.textContent = 'Set a New Password';

    const sub = document.createElement('p');
    sub.className = 'auth-subtitle';
    sub.textContent = 'Choose a strong password for your Cricket Studio account (minimum 8 characters).';

    const form = document.createElement('form');
    form.className = 'auth-form';

    const field = document.createElement('div');
    field.className = 'ai-field';
    const lbl = document.createElement('label');
    lbl.htmlFor = 'authNewPassword';
    lbl.className = 'section-label';
    lbl.textContent = 'New Password';
    const pwRow = document.createElement('div');
    pwRow.className = 'auth-password-row';
    const pwIn = document.createElement('input');
    pwIn.type = 'password';
    pwIn.id = 'authNewPassword';
    pwIn.name = 'new-password';
    pwIn.className = 'ctrl-input auth-input';
    pwIn.autocomplete = 'new-password';
    pwIn.minLength = 8;
    pwIn.required = true;
    pwIn.autofocus = true;
    pwIn.placeholder = 'At least 8 characters';
    const showBtn = document.createElement('button');
    showBtn.type = 'button';
    showBtn.className = 'btn';
    showBtn.textContent = 'Show';
    showBtn.addEventListener('click', () => {
      const show = pwIn.type === 'password';
      pwIn.type = show ? 'text' : 'password';
      showBtn.textContent = show ? 'Hide' : 'Show';
    });
    pwRow.append(pwIn, showBtn);
    field.append(lbl, pwRow);

    const feedback = document.createElement('div');
    feedback.className = 'auth-feedback';
    feedback.setAttribute('role', 'alert');
    feedback.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'auth-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => pwDialog.close());
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn btn-primary auth-submit-btn';
    saveBtn.textContent = 'Save Password';
    actions.append(cancelBtn, saveBtn);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (pwIn.value.length < 8) {
        feedback.hidden = false;
        feedback.className = 'auth-feedback error';
        feedback.textContent = 'Password must be at least 8 characters.';
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      feedback.hidden = true;
      try {
        await updateCurrentPassword(pwIn.value);
        onToast?.('Password updated');
        pwDialog.close();
        await onAuthSuccess?.();
      } catch (err) {
        feedback.hidden = false;
        feedback.className = 'auth-feedback error';
        feedback.textContent = err?.message || 'Could not update password.';
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Password';
      }
    });

    form.append(field, feedback, actions);
    wrap.append(title, sub, form);
    pwBody.appendChild(wrap);
    if (typeof pwDialog.showModal === 'function') {
      if (!pwDialog.open) pwDialog.showModal();
    } else {
      pwDialog.setAttribute('open', '');
    }
    pwIn.focus();
  }

  function renderGate(container, access) {
    container.innerHTML = '';
    const page = document.createElement('main');
    page.className = 'auth-gate';

    const card = document.createElement('section');
    card.className = 'auth-card';
    card.setAttribute('aria-label', 'Cricket Studio access');

    if (access?.status === 'unauthorized_user') {
      const brandRow = document.createElement('div');
      brandRow.className = 'auth-brand-row';
      const brand = document.createElement('span');
      brand.className = 'brand';
      brand.textContent = 'Cricket Studio';
      const pill = document.createElement('span');
      pill.className = 'preview-pill';
      pill.textContent = 'v2';
      brandRow.append(brand, pill);

      const h = document.createElement('h1');
      h.className = 'auth-title';
      h.textContent = 'Account Not Assigned Yet';

      const alert = document.createElement('div');
      alert.className = 'auth-alert warn';
      alert.setAttribute('role', 'alert');
      alert.textContent = access.errorMessage || 'Your account is signed in, but no Cricket Studio role has been assigned yet.';

      const emailMeta = document.createElement('div');
      emailMeta.className = 'kpi-sub';
      emailMeta.textContent = `Signed in as ${access.user?.email || 'unknown account'}.`;

      const acts = document.createElement('div');
      acts.className = 'btn-group auth-gate-btn-row';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-primary';
      retryBtn.textContent = 'Check Access Again';
      retryBtn.addEventListener('click', () => onRetry?.());
      const outBtn = document.createElement('button');
      outBtn.type = 'button';
      outBtn.className = 'btn';
      outBtn.textContent = 'Sign Out';
      outBtn.addEventListener('click', () => onSignOut?.());
      acts.append(retryBtn, outBtn);

      card.append(brandRow, h, alert, emailMeta, acts);
      page.appendChild(card);
      container.appendChild(page);
      return;
    }

    const built = createAuthForm({
      idPrefix: 'cpaGate',
      headingTag: 'h1',
      headingText: access?.status === 'invalid_token' ? 'Share Link Unavailable' : 'Sign in to Cricket Studio',
      subtitleText: access?.status === 'invalid_token'
        ? 'If you are an Owner or Coach, sign in below. Players and parents should request a fresh share link.'
        : 'Owner and invited Coaches sign in below. Players and parents use a secure share link from their coach.',
      onSignedIn: onAuthSuccess,
      onToast
    });

    if (access?.errorMessage) {
      const alert = document.createElement('div');
      alert.className = 'auth-alert error';
      alert.setAttribute('role', 'alert');
      alert.textContent = access.errorMessage;
      built.element.insertBefore(alert, built.element.querySelector('.auth-mode-tabs'));
    }

    card.appendChild(built.element);
    page.appendChild(card);
    container.appendChild(page);
  }

  return {
    renderGate,
    openSignInModal,
    openSetPasswordModal,
    closeModals
  };
}
