/**
 * Access guard for the HTTP and SSE transports.
 *
 * Whoever can reach these endpoints acts in Freelo with the configured API
 * key, so they listen on localhost unless HOST says otherwise, and require
 * `Authorization: Bearer <MCP_AUTH_TOKEN>` when that variable is set.
 */
import { timingSafeEqual } from 'crypto';

export const listenHost = (env = process.env) => env.HOST || '127.0.0.1';

const sameSecret = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const bearerTokenGuard = (env = process.env) => (req, res, next) => {
  const token = env.MCP_AUTH_TOKEN;
  if (!token || req.path === '/health') return next();
  const header = req.headers.authorization || '';
  const match = /^Bearer (.+)$/.exec(header);
  if (match && sameSecret(match[1], token)) return next();
  return res.status(401).json({ error: 'Unauthorized: send Authorization: Bearer <MCP_AUTH_TOKEN>' });
};

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const hostOf = (value) => {
  try { return new URL(value.includes('://') ? value : `http://${value}`).hostname; } catch { return null; }
};
const isLoopbackHost = (env) => LOOPBACK.has(listenHost(env));

/**
 * While the server listens on localhost, accept only localhost Host and
 * Origin headers. A web page can otherwise reach 127.0.0.1 from the browser
 * (Origin check) or rebind its own domain to 127.0.0.1 (Host check).
 */
export const localOriginGuard = (env = process.env) => (req, res, next) => {
  if (!isLoopbackHost(env)) return next();
  const host = req.headers.host ? hostOf(req.headers.host) : null;
  const origin = req.headers.origin ? hostOf(req.headers.origin) : null;
  if ((host && !LOOPBACK.has(host)) || (req.headers.origin && !LOOPBACK.has(origin))) {
    return res.status(403).json({ error: 'Forbidden: only localhost Host and Origin are accepted. Set HOST and MCP_AUTH_TOKEN to serve other hosts.' });
  }
  return next();
};

/** Refuse to serve the network without a token unless explicitly allowed. */
export const assertSafeExposure = (env = process.env) => {
  if (!isLoopbackHost(env) && !env.MCP_AUTH_TOKEN && env.MCP_ALLOW_UNAUTHENTICATED !== '1') {
    throw new Error(`HOST=${listenHost(env)} exposes your Freelo account to the network: set MCP_AUTH_TOKEN (or MCP_ALLOW_UNAUTHENTICATED=1 to accept the risk).`);
  }
};
