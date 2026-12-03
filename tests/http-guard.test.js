/**
 * The HTTP and SSE transports act with the configured Freelo API key, so they
 * listen on localhost by default and can require a bearer token.
 */
import { jest } from '@jest/globals';
import { listenHost, bearerTokenGuard, localOriginGuard, assertSafeExposure } from '../utils/httpGuard.js';

const run = (guard, { path = '/mcp/v1/endpoint', auth, headers = {} } = {}) => {
  const req = { path, headers: { ...(auth ? { authorization: auth } : {}), ...headers } };
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const next = jest.fn();
  guard(req, res, next);
  return { res, next };
};

describe('listenHost', () => {
  it('defaults to localhost', () => expect(listenHost({})).toBe('127.0.0.1'));
  it('can be opened explicitly', () => expect(listenHost({ HOST: '0.0.0.0' })).toBe('0.0.0.0'));
});

describe('bearerTokenGuard', () => {
  it('lets everything through when no token is configured', () => {
    expect(run(bearerTokenGuard({})).next).toHaveBeenCalled();
  });
  it('rejects a missing or wrong token', () => {
    const guard = bearerTokenGuard({ MCP_AUTH_TOKEN: 's3cret' });
    for (const auth of [undefined, 'Bearer nope', 's3cret', 'Bearer s3cret2']) {
      const { res, next } = run(guard, { auth });
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(401);
    }
  });
  it('accepts the right token', () => {
    expect(run(bearerTokenGuard({ MCP_AUTH_TOKEN: 's3cret' }), { auth: 'Bearer s3cret' }).next).toHaveBeenCalled();
  });
  it('keeps /health open', () => {
    expect(run(bearerTokenGuard({ MCP_AUTH_TOKEN: 's3cret' }), { path: '/health' }).next).toHaveBeenCalled();
  });
});

describe('localOriginGuard (DNS rebinding, browser pages)', () => {
  const guard = localOriginGuard({});
  it('accepts localhost Host without Origin (CLI clients)', () => {
    expect(run(guard, { headers: { host: '127.0.0.1:3000' } }).next).toHaveBeenCalled();
    expect(run(guard, { headers: { host: 'localhost:3000' } }).next).toHaveBeenCalled();
  });
  it('rejects a foreign Host (DNS rebinding)', () => {
    const { res, next } = run(guard, { headers: { host: 'evil.example:3000' } });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });
  it('rejects a foreign Origin (web page in the browser)', () => {
    const { res, next } = run(guard, { headers: { host: '127.0.0.1:3000', origin: 'https://evil.example' } });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });
  it('accepts a localhost Origin', () => {
    expect(run(guard, { headers: { host: '127.0.0.1:3000', origin: 'http://localhost:5173' } }).next).toHaveBeenCalled();
  });
  it('is off when the server is opened to the network on purpose', () => {
    expect(run(localOriginGuard({ HOST: '0.0.0.0' }), { headers: { host: 'mcp.example:3000', origin: 'https://n8n.example' } }).next).toHaveBeenCalled();
  });
});

describe('assertSafeExposure', () => {
  it('allows localhost without a token', () => expect(() => assertSafeExposure({})).not.toThrow());
  it('refuses to listen on the network without a token', () => expect(() => assertSafeExposure({ HOST: '0.0.0.0' })).toThrow(/MCP_AUTH_TOKEN/));
  it('allows the network with a token, or with an explicit opt-out', () => {
    expect(() => assertSafeExposure({ HOST: '0.0.0.0', MCP_AUTH_TOKEN: 'x' })).not.toThrow();
    expect(() => assertSafeExposure({ HOST: '0.0.0.0', MCP_ALLOW_UNAUTHENTICATED: '1' })).not.toThrow();
  });
});
