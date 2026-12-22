// The security headers Margin is served with. One list, used by the local server and by the Netlify build.
// The policy only lets the page load its own files, the pinned libraries on jsDelivr, the free dictionary,
// the natural voices and the Supabase project. Book files can never pull anything from the wider web.
export function contentSecurityPolicy({ local = false } = {}) {
  // blob: and data: are files already on the device, such as the pictures inside an EPUB while it is imported.
  const connect = ["'self'", 'blob:', 'data:', 'https://cdn.jsdelivr.net', 'https://*.supabase.co', 'https://api.dictionaryapi.dev',
    'https://huggingface.co', 'https://*.hf.co'];   // the natural voices, fetched once when they are asked for
  if (local) connect.push('http://localhost:*');   // for tests against a stand in server on this machine
  return [
    "default-src 'self'",
    "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "worker-src 'self' blob: https://cdn.jsdelivr.net",
    "media-src 'self' blob: data:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
}

export function securityHeaders(opts) {
  return {
    'Content-Security-Policy': contentSecurityPolicy(opts),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()'
  };
}
