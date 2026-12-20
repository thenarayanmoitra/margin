// Margin widget feed. GET /api/widget?t=<token>
// Asks the database function margin_widget_feed for one person's small snapshot and passes it on.
// It uses only the public project URL and the publishable key. There is no secret key anywhere.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../../js/config.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' };
const empty = (status, extra = {}) => new Response(null, { status, headers: { ...CORS, 'Cache-Control': 'no-store', ...extra } });

export default async (request) => {
  if (request.method === 'OPTIONS') return empty(204);
  if (request.method !== 'GET' && request.method !== 'HEAD') return empty(405, { Allow: 'GET' });

  const token = new URL(request.url).searchParams.get('t') || '';
  // Anything that cannot be a token is turned away without asking the database.
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return empty(404);

  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/margin_widget_feed`, {
      method: 'POST',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token })
    });
  } catch (err) {
    return empty(502);   // the database could not be reached, so widgets keep their last values
  }
  if (res.status >= 500) return empty(502);
  if (!res.ok) return empty(404);

  let data = null;
  try { data = await res.json(); } catch (err) { data = null; }
  if (!data || typeof data !== 'object') return empty(404);   // missing, wrong or old token

  return new Response(request.method === 'HEAD' ? null : JSON.stringify(data), {
    status: 200,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600' }
  });
};

export const config = { path: '/api/widget' };
