// The Sync part of the settings sheet: sign in, sync state, PDF originals and the widget address.
import { html, toast, switchHtml, confirmDialog } from '../ui.js';
import { getSettings, saveSettings } from '../db.js';
import { fmtDayShort, fmtClock } from '../util.js';
import { cloud, getSession, sendLink, finishSignIn, signOut, forgetPending, validEmail } from './cloud.js';
import { syncNow, renewWidgetToken } from './sync.js';
import { widgetAddress } from './widget.js';

let asking = false;   // the reader has flipped the switch on and is being asked for an email

export function syncedLabel(iso, now = new Date()) {
  if (!iso) return 'Not synced yet.';
  const then = new Date(iso);
  const mins = Math.floor((now - then) / 60000);
  if (mins < 1) return 'Synced just now.';
  if (mins < 60) return `Synced ${mins} ${mins === 1 ? 'minute' : 'minutes'} ago.`;
  if (then.toDateString() === now.toDateString()) return `Synced today at ${fmtClock(then.getHours(), then.getMinutes())}.`;
  return `Synced ${fmtDayShort(then)}.`;
}

function stateLine() {
  switch (cloud.status) {
    case 'syncing': return 'Syncing now.';
    case 'offline': return 'You are offline. Changes wait on this device and sync when you are back online.';
    case 'setup': return 'The cloud is not ready yet. Paste the file supabase/margin_setup.sql into the Supabase SQL editor, run it, then tap Sync now.';
    case 'error': return 'The last sync did not finish. Nothing was lost. Tap Sync now to try again.';
    default: return syncedLabel(cloud.lastSyncAt);
  }
}

export function cloudSection(s = getSettings()) {
  const signedIn = cloud.on && !!getSession();
  const needsSignIn = !signedIn && (asking || cloud.on || !!cloud.pendingEmail);
  let rows;
  if (signedIn) {
    const token = s.widgetToken;
    rows = html`
      <div class="set-row"><div class="set-row-main"><p class="set-row-title">Sync across devices</p><p class="set-row-sub">Signed in as ${cloud.email}. <span data-sync-state>${stateLine()}</span></p></div>
        <div class="set-row-actions"><button type="button" class="btn btn-ghost" data-sync-now ${cloud.status === 'syncing' ? 'disabled' : ''}>Sync now</button>${switchHtml('Sync across devices', true, 'data-sync-switch')}</div></div>
      <div class="set-row"><div class="set-row-main"><p class="set-row-title">Keep PDF originals</p><p class="set-row-sub">Sends PDF files to the cloud as well as their text. Leave it off to save space. A scanned PDF only opens on other devices when this is on.</p></div>${switchHtml('Keep PDF originals', !!s.keepPdfOriginals, 'data-keep-pdf')}</div>
      <div class="set-row set-stack"><div class="set-row-main"><p class="set-row-title">Widget address</p><p class="set-row-sub">Paste this into the widget prompts. Keep it private, because anyone who has it can see your reading numbers.</p></div>
        ${token && cloud.status !== 'setup' ? html`<p class="mono-box" data-widget-address>${widgetAddress(token)}</p>` : html`<p class="set-row-sub" data-widget-address>${cloud.status === 'setup' ? 'Your address appears here once the cloud is ready.' : 'Your address appears here after the first sync.'}</p>`}
        <div class="set-row-actions"><button type="button" class="btn btn-ink" data-widget-copy ${token ? '' : 'disabled'}>Copy</button><button type="button" class="btn btn-ghost" data-widget-new ${token ? '' : 'disabled'}>Make a new address</button></div></div>
      <div class="set-row"><div class="set-row-main"><p class="set-row-title">Sign out</p><p class="set-row-sub">Everything stays on this device. Syncing stops until you sign in again.</p></div>
        <div class="set-row-actions"><button type="button" class="btn btn-ghost" data-sign-out>Sign out</button></div></div>`;
  } else if (needsSignIn && cloud.pendingEmail) {
    rows = html`
      <div class="set-row"><div class="set-row-main"><p class="set-row-title">Sync across devices</p><p class="set-row-sub">Almost there. Finish signing in below.</p></div>${switchHtml('Sync across devices', true, 'data-sync-switch')}</div>
      <div class="set-row set-stack"><div class="set-row-main"><p class="set-row-title">Check your email</p><p class="set-row-sub">A sign in link is on its way to ${cloud.pendingEmail}. Open it on this device and Margin signs in.</p>
        <p class="set-row-sub">If Margin is on your Home Screen the link opens in Safari instead. In that case press and hold the link in the email, choose Copy Link, and paste it here.</p></div>
        <label class="sr-only" for="cloud-paste">Link or code from the email</label>
        <input class="field" id="cloud-paste" data-paste type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the link, or type the code from the email">
        <p class="set-error" data-cloud-error role="alert" hidden></p>
        <div class="set-row-actions"><button type="button" class="btn btn-ink" data-finish>Sign in</button><button type="button" class="btn btn-ghost" data-resend>Send again</button><button type="button" class="btn btn-ghost" data-other-email>Use another email</button></div></div>`;
  } else if (needsSignIn) {
    rows = html`
      <div class="set-row"><div class="set-row-main"><p class="set-row-title">Sync across devices</p><p class="set-row-sub">${cloud.on ? 'You were signed out. Sign in again to keep syncing. Everything is still on this device.' : 'Sign in to turn it on.'}</p></div>${switchHtml('Sync across devices', true, 'data-sync-switch')}</div>
      <div class="set-row set-stack"><div class="set-row-main"><p class="set-row-title">Sign in with your email</p><p class="set-row-sub">Margin emails you a link. There is no password to remember. A copy of your library is kept on this device before the first sync.</p></div>
        <label class="sr-only" for="cloud-email">Email address</label>
        <input class="field" id="cloud-email" data-email type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="you@example.com" value="${cloud.email || ''}">
        <p class="set-error" data-cloud-error role="alert" hidden></p>
        <div class="set-row-actions"><button type="button" class="btn btn-ink" data-send>Send sign in link</button></div></div>`;
  } else {
    rows = html`
      <div class="set-row"><div class="set-row-main"><p class="set-row-title">Sync across devices</p><p class="set-row-sub">Keeps your books, highlights, notes, words and progress the same on every device you sign in on, and feeds your Home Screen widgets. Margin works fully without it.</p></div>${switchHtml('Sync across devices', false, 'data-sync-switch')}</div>`;
  }
  return html`<section class="set-section" data-section="sync"><span class="label">Sync</span><div class="set-group">${rows}</div></section>`;
}

// Draws the Sync part again without touching the rest of the sheet. Skipped while the reader is typing in it.
export function repaintCloud(body, redraw) {
  const section = body.querySelector('[data-section="sync"]');
  if (!section) return;
  const active = document.activeElement;
  if (active && section.contains(active) && /^(INPUT|TEXTAREA)$/.test(active.tagName)) {
    const line = section.querySelector('[data-sync-state]');
    if (line) line.textContent = stateLine();
    return;
  }
  const focusOn = active && section.contains(active) ? [...active.attributes].map((a) => a.name).find((n) => n.startsWith('data-')) : null;
  const holder = document.createElement('div');
  holder.innerHTML = cloudSection();
  section.replaceWith(holder.firstElementChild);
  wireCloud(body, redraw);
  if (focusOn) { const again = body.querySelector(`[data-section="sync"] [${focusOn}]`); if (again && !again.disabled) again.focus({ preventScroll: true }); }
}

export function wireCloud(body, redraw) {
  const section = body.querySelector('[data-section="sync"]');
  if (!section) return;
  const q = (sel) => section.querySelector(sel);
  const again = () => repaintCloud(body, redraw);
  const fail = (err) => { const box = q('[data-cloud-error]'); if (box) { box.textContent = (err && err.message) || 'That did not work. Please try again.'; box.hidden = false; } };
  const busy = async (btn, label, fn) => {
    const old = btn.textContent;
    btn.disabled = true; btn.textContent = label;
    try { await fn(); } catch (err) { fail(err); btn.disabled = false; btn.textContent = old; }
  };

  const sw = q('[data-sync-switch]');
  if (sw) sw.addEventListener('click', async () => {
    const on = sw.getAttribute('aria-checked') === 'true';
    if (!on) { asking = true; again(); const email = body.querySelector('[data-email]'); if (email) email.focus(); return; }
    if (cloud.on && getSession()) {
      if (!(await confirmDialog({ title: 'Turn off sync?', body: 'Everything stays on this device. Your other devices keep what they have, and syncing stops until you sign in again.', confirm: 'Turn off', cancel: 'Keep syncing' }))) return;
    }
    asking = false;
    await signOut();
    again();
  });

  const send = q('[data-send]');
  if (send) {
    const email = q('[data-email]');
    const go = () => busy(send, 'Sending', async () => { if (!validEmail(email.value)) throw new Error('Type your email address first.'); await sendLink(email.value); });
    send.addEventListener('click', go);
    email.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  }
  const finish = q('[data-finish]');
  if (finish) {
    const paste = q('[data-paste]');
    const go = () => busy(finish, 'Signing in', async () => { await finishSignIn(paste.value); asking = false; toast('You are signed in. Sync is on.'); again(); });
    finish.addEventListener('click', go);
    paste.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    q('[data-resend]').addEventListener('click', (e) => busy(e.currentTarget, 'Sending', async () => { await sendLink(cloud.pendingEmail); toast('A new link is on its way'); }));
    q('[data-other-email]').addEventListener('click', async () => { asking = true; await forgetPending(); });
  }

  const now = q('[data-sync-now]');
  if (now) now.addEventListener('click', () => { syncNow(); });
  const keep = q('[data-keep-pdf]');
  if (keep) keep.addEventListener('click', async () => {
    const on = keep.getAttribute('aria-checked') !== 'true';
    keep.setAttribute('aria-checked', String(on));
    await saveSettings({ keepPdfOriginals: on });
  });
  const copy = q('[data-widget-copy]');
  if (copy) copy.addEventListener('click', async () => {
    const address = widgetAddress(getSettings().widgetToken);
    try { await navigator.clipboard.writeText(address); toast('Widget address copied'); }
    catch (err) { const box = q('[data-widget-address]'); const range = document.createRange(); range.selectNodeContents(box); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); toast('Copy the selected address'); }
  });
  const fresh = q('[data-widget-new]');
  if (fresh) fresh.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Make a new widget address?', body: 'The old address stops working, so widgets that use it go blank until you give them the new one.', confirm: 'Make a new address' }))) return;
    fresh.disabled = true;
    await renewWidgetToken();
    toast(cloud.status === 'idle' ? 'New widget address made. The old one no longer works.' : 'New address made. It starts working after the next sync.');
    again();
  });
  const out = q('[data-sign-out]');
  if (out) out.addEventListener('click', async () => { asking = false; await signOut(); toast('Signed out. Everything is still on this device.'); again(); });
}
