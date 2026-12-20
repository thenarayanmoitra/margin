// Sign in and the connection to Supabase. Margin works fully without any of this. Sync is optional.
// Only the project URL and the publishable key are used. There is no secret key in this app.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js';
import { getSupabaseLib } from '../lib.js';
import { getMeta, setMeta } from '../db.js';
import { bus } from '../bus.js';

// status: off, signedout, idle, syncing, offline, setup (the SQL file has not been run), error
export const cloud = { on: false, userId: null, email: '', status: 'off', error: '', lastSyncAt: null, pendingEmail: '', pendingAt: 0, ready: false };
const tell = () => bus.emit('cloud', cloud);
export function setStatus(status, error = '') { cloud.status = status; cloud.error = error; tell(); }

let client = null;
let session = null;
export const getSession = () => session;

export async function getClient() {
  if (client) return client;
  const lib = await getSupabaseLib();
  client = lib.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'margin-auth' }
  });
  client.auth.onAuthStateChange((event, next) => {
    session = next || null;
    cloud.userId = session ? session.user.id : null;
    if (session && session.user.email) cloud.email = session.user.email;
    if (event === 'SIGNED_OUT' && cloud.on) setStatus('signedout');
  });
  return client;
}

const saveMeta = () => setMeta('cloud', { on: cloud.on, email: cloud.email, pendingEmail: cloud.pendingEmail, pendingAt: cloud.pendingAt });

// A sign in link opened in this browser lands back here with tokens after the #.
// They are taken out of the address at once, before the router or anything else can see them.
let arrived = null;
export function catchAuthReturn() {
  const raw = location.hash.replace(/^#\/?/, '');
  if (!/(^|&)(access_token|error_description)=/.test(raw)) return;
  const p = new URLSearchParams(raw);
  arrived = p.get('access_token') && p.get('refresh_token')
    ? { access_token: p.get('access_token'), refresh_token: p.get('refresh_token') }
    : { error: p.get('error_description') || p.get('error') || 'failed' };
  history.replaceState(null, '', location.pathname + location.search + '#/library');
}

async function adopt(next) {
  session = next;
  cloud.userId = next.user.id;
  cloud.email = next.user.email || cloud.email;
  cloud.on = true; cloud.pendingEmail = ''; cloud.pendingAt = 0;
  await saveMeta();
  setStatus('idle');
  bus.emit('signed-in');
}

// Called once at start. Returns a short message for the reader when a link was just used.
export async function initCloud() {
  const saved = (await getMeta('cloud', null)) || {};
  cloud.on = !!saved.on; cloud.email = saved.email || ''; cloud.pendingEmail = saved.pendingEmail || ''; cloud.pendingAt = saved.pendingAt || 0;
  let message = '';
  try {
    if (arrived && arrived.error) {
      message = 'That sign in link has expired or was already used. Ask for a new one in settings.';
    } else if (arrived) {
      const c = await getClient();
      const { data, error } = await c.auth.setSession(arrived);
      if (error || !data.session) message = 'That sign in link did not work. Ask for a new one in settings.';
      else { await adopt(data.session); message = 'You are signed in. Sync is on.'; }
    } else if (cloud.on) {
      const c = await getClient();
      const { data } = await c.auth.getSession();
      if (data && data.session) { session = data.session; cloud.userId = session.user.id; cloud.email = session.user.email || cloud.email; cloud.status = 'idle'; }
      else cloud.status = 'signedout';
    }
  } catch (err) {
    console.warn('Cloud start', err);
    if (cloud.on) cloud.status = 'offline';
  }
  arrived = null;
  cloud.ready = true;
  tell();
  return message;
}

export const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());

export async function sendLink(email) {
  const address = String(email || '').trim();
  if (!validEmail(address)) throw new Error('Type your email address first.');
  if (navigator.onLine === false) throw new Error('You are offline. Connect to the internet and try again.');
  const c = await getClient();
  const { error } = await c.auth.signInWithOtp({ email: address, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: true } });
  if (error) {
    if (error.status === 429 || /rate limit|security purposes/i.test(error.message || '')) throw new Error('Too many emails were asked for. Wait a minute, then try again.');
    // No answer at all means the network, not the address. The browser can say it is online when it is not.
    if (!error.status || /fetch/i.test(error.name || '')) throw new Error('Margin could not reach the sync service. Check your connection and try again.');
    throw new Error('The email could not be sent. Check the address and try again.');
  }
  cloud.pendingEmail = address; cloud.pendingAt = Date.now();
  await saveMeta();
  tell();
}

// Finishes sign in from what the reader pastes: the link from the email, or the code in it.
// This is how an iPad Home Screen app signs in, because email links open in Safari instead.
export async function finishSignIn(pasted) {
  const text = String(pasted || '').trim();
  if (!text) throw new Error('Paste the link from the email first.');
  if (navigator.onLine === false) throw new Error('You are offline. Connect to the internet and try again.');
  const c = await getClient();
  let result = null;
  if (/access_token=/.test(text) && /refresh_token=/.test(text)) {
    const p = new URLSearchParams(text.slice(text.indexOf('#') + 1).replace(/^\/?/, ''));
    result = await c.auth.setSession({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token') });
  } else if (/^\d{6,10}$/.test(text.replace(/\s+/g, ''))) {
    if (!cloud.pendingEmail) throw new Error('Ask for a new email first, then type the code from it.');
    result = await c.auth.verifyOtp({ email: cloud.pendingEmail, token: text.replace(/\s+/g, ''), type: 'email' });
  } else {
    let url = null;
    try { url = new URL(text); } catch (err) { url = null; }
    const hash = url && (url.searchParams.get('token_hash') || url.searchParams.get('token'));
    if (!hash) throw new Error('That does not look like the link from the email. Copy the whole link and paste it again.');
    const type = url.searchParams.get('type') || 'email';
    result = await c.auth.verifyOtp({ token_hash: hash, type });
    if (result.error && type !== 'email') {
      const second = await c.auth.verifyOtp({ token_hash: hash, type: 'email' });
      if (!second.error) result = second;
    }
  }
  if (!result || result.error || !result.data || !result.data.session) throw new Error('That link has expired or was already used. Ask for a new email and try again.');
  await adopt(result.data.session);
}

// Signing out keeps everything on this device. It only stops the syncing.
export async function signOut() {
  try { const c = await getClient(); await c.auth.signOut({ scope: 'local' }); } catch (err) { console.warn(err); }
  session = null;
  cloud.on = false; cloud.userId = null; cloud.pendingEmail = ''; cloud.pendingAt = 0;
  await saveMeta();
  setStatus('off');
}

export async function forgetPending() {
  cloud.pendingEmail = ''; cloud.pendingAt = 0;
  await saveMeta();
  tell();
}
