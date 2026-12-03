/**
 * The HTTP and SSE servers as they really run: middleware order (CORS, then
 * Host/Origin guard, then token), /health, and refusing to start on the
 * network without a token. Each server is started as a child process.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Run outside the repo so a developer's .env cannot change the result.
const CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'freelo-http-test-'));
const BASE_ENV = { PATH: process.env.PATH, FREELO_EMAIL: 'a@example.com', FREELO_API_KEY: 'x', FREELO_USER_AGENT: 't' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function start(script, env) {
  const child = spawn(process.execPath, [path.join(ROOT, script)], { cwd: CWD, env: { ...BASE_ENV, ...env } });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, exited, log: () => log };
}

async function waitForHealth(base) {
  for (let i = 0; i < 100; i++) {
    try { return await fetch(`${base}/health`); } catch { await wait(100); }
  }
  throw new Error(`server at ${base} did not start`);
}

const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
const mcpHeaders = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

afterAll(() => fs.rmSync(CWD, { recursive: true, force: true }));

describe.each([
  ['mcp-server-http.js', 39231, '/mcp/v1/endpoint'],
  ['mcp-server-sse.js', 39232, '/sse'],
])('%s', (script, port, endpoint) => {
  let server;
  const base = `http://127.0.0.1:${port}`;
  const call = (headers = {}) => (endpoint === '/sse'
    ? fetch(`${base}${endpoint}`, { headers: { Accept: 'text/event-stream', ...headers }, signal: AbortSignal.timeout(1500) })
    : fetch(`${base}${endpoint}`, { method: 'POST', headers: { ...mcpHeaders, ...headers }, body: JSON.stringify(init) }));

  beforeAll(async () => {
    server = start(script, { PORT: String(port), MCP_AUTH_TOKEN: 'tok' });
    await waitForHealth(base);
  }, 15000);
  afterAll(() => server.child.kill());

  it('listens on 127.0.0.1 and keeps /health open', async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect(server.log()).toMatch(/127\.0\.0\.1/);
  });

  it('reports the real version and tool count', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect((await (await fetch(`${base}/health`)).json()).version).toBe(pkg.version);
    expect(server.log()).toMatch(/104 MCP tools/);
  });

  it('rejects a request without the token', async () => {
    expect((await call()).status).toBe(401);
  });

  it('rejects a foreign Origin even with the token (browser page)', async () => {
    expect((await call({ Authorization: 'Bearer tok', Origin: 'https://evil.example' })).status).toBe(403);
  });

  it('rejects a CORS preflight from a foreign Origin', async () => {
    const r = await fetch(`${base}${endpoint}`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    expect(r.status).toBe(403);
  });

  it('accepts the token from localhost', async () => {
    const r = await call({ Authorization: 'Bearer tok' });
    expect(r.status).toBe(200);
    await r.body?.cancel().catch(() => {});
  });

  it('refuses to start on the network without a token', async () => {
    const unsafe = start(script, { PORT: String(port + 100), HOST: '0.0.0.0' });
    const code = await Promise.race([unsafe.exited, wait(5000).then(() => 'still running')]);
    if (code === 'still running') unsafe.child.kill();
    expect(code).toBe(1);
    expect(unsafe.log()).toMatch(/MCP_AUTH_TOKEN/);
  }, 10000);
});
