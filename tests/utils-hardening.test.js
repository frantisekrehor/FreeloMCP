/**
 * Hardening of the shared HTTP client and error handler (2026-12-03 review):
 * no credentials in logs, safe path IDs, longer timeout for writes, and error
 * messages that tell the agent what to do next.
 */
import { jest } from '@jest/globals';
import nock from 'nock';
import { createApiClient, FILE_TIMEOUT_MS } from '../utils/apiClient.js';
import { handleToolError } from '../utils/errorHandler.js';
import { toPragueNaive } from '../utils/dateHelper.js';
import { TEST_ENV, setupNock, cleanupNock } from './test-helpers.js';

const client = () => createApiClient({ email: TEST_ENV.FREELO_EMAIL, apiKey: TEST_ENV.FREELO_API_KEY, userAgent: 'test' });
const api = () => nock(TEST_ENV.FREELO_API_BASE_URL);
const token = Buffer.from(`${TEST_ENV.FREELO_EMAIL}:${TEST_ENV.FREELO_API_KEY}`).toString('base64');

describe('apiClient', () => {
  let errorSpy;
  beforeEach(() => {
    setupNock();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    cleanupNock();
  });

  const logged = () => errorSpy.mock.calls.map((args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n');

  it('does not log the Authorization header or API key when no response arrives', async () => {
    api().get('/projects').replyWithError('socket hang up');
    await expect(client().get('/projects')).rejects.toThrow();
    expect(logged()).not.toContain(token);
    expect(logged()).not.toContain(TEST_ENV.FREELO_API_KEY);
    expect(logged()).toMatch(/GET .*\/projects/);
  });

  it('does not log credentials on an HTTP error either', async () => {
    api().post('/task/1').reply(500, { errors: ['boom'] });
    await expect(client().post('/task/1', {})).rejects.toThrow();
    expect(logged()).not.toContain(token);
    expect(logged()).toMatch(/500/);
  });

  it('refuses path IDs that would change the endpoint', async () => {
    for (const bad of ['/task/1/../../projects', '/task/1?x=1', '/task/1#x', '/task/%2e%2e/x', '/task/ 1', '/task/1%2F..%2Fprojects', '/task/1%3Fx=1']) {
      await expect(client().get(bad)).rejects.toThrow(/Invalid ID in request path/);
    }
  });

  it('allows numeric IDs and UUIDs in paths', async () => {
    api().get('/file/3fa85f64-5717-4562-b3fc-2c963f66afa6').reply(200, {});
    api().get('/task/25368707/description').reply(200, {});
    api().get('/dashboard/custom-filter/by-name/Moje%20%C3%BAkoly/tasks').reply(200, {});
    await client().get(`/dashboard/custom-filter/by-name/${encodeURIComponent('Moje úkoly')}/tasks`);
    // encodeURIComponent leaves ! ' ( ) * ~ unescaped
    const odd = "Klient (2026) it's done!*~";
    api().get(`/dashboard/custom-filter/by-name/${encodeURIComponent(odd)}/tasks`).reply(200, {});
    await client().get(`/dashboard/custom-filter/by-name/${encodeURIComponent(odd)}/tasks`);
    await client().get('/file/3fa85f64-5717-4562-b3fc-2c963f66afa6');
    await client().get('/task/25368707/description');
  });

  it('gives writes a longer timeout than reads', async () => {
    api().get('/projects').reply(200, {});
    api().post('/projects').reply(200, {});
    const c = client();
    const get = await c.get('/projects');
    const post = await c.post('/projects', {});
    expect(get.config.timeout).toBe(10000);
    expect(post.config.timeout).toBe(30000);
  });

  it('keeps a longer timeout set by the caller (file transfers up to 100 MB)', async () => {
    api().get('/file/3fa85f64-5717-4562-b3fc-2c963f66afa6').reply(200, 'x');
    const r = await client().get('/file/3fa85f64-5717-4562-b3fc-2c963f66afa6', { timeout: FILE_TIMEOUT_MS });
    expect(r.config.timeout).toBe(FILE_TIMEOUT_MS);
    expect(FILE_TIMEOUT_MS).toBeGreaterThanOrEqual(120000);
  });

  it('gives POST /search the read timeout (it is a query, not a write)', async () => {
    api().post('/search').reply(200, {});
    const r = await client().post('/search', { search_query: 'xy' });
    expect(r.config.timeout).toBe(10000);
  });
});

describe('handleToolError', () => {
  let errorSpy;
  beforeEach(() => { errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => errorSpy.mockRestore());

  const parse = (r) => JSON.parse(r.content[0].text);
  const httpError = (status, headers = {}, method = 'get') => Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { errors: ['x'] }, headers },
    config: { method }
  });

  it('tells 401 (bad credentials) apart from 403 (no permission)', () => {
    expect(parse(handleToolError(httpError(401), 't')).message).toMatch(/credentials/i);
    const forbidden = parse(handleToolError(httpError(403), 't')).message;
    expect(forbidden).toMatch(/permission/i);
    expect(forbidden).not.toMatch(/credentials/i);
  });

  it('passes Retry-After on 429', () => {
    const body = parse(handleToolError(httpError(429, { 'retry-after': '17' }), 't'));
    expect(body.retry_after_seconds).toBe(17);
    expect(body.message).toMatch(/17 seconds/);
  });

  it('warns that a timed-out write may have been applied', () => {
    const timeout = Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED', request: {}, config: { method: 'post' } });
    expect(parse(handleToolError(timeout, 'create_task')).message).toMatch(/may still have been (applied|created).*check/i);
  });

  it('treats POST /search as a read: no duplicate warning on timeout', () => {
    const timeout = Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED', request: {}, config: { method: 'post', url: '/search' } });
    expect(parse(handleToolError(timeout, 'search_elasticsearch')).message).not.toMatch(/may still have been/i);
  });

  it('does not warn about duplicates for a timed-out read', () => {
    const timeout = Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED', request: {}, config: { method: 'get' } });
    expect(parse(handleToolError(timeout, 'get_task_details')).message).not.toMatch(/may still have been/i);
  });
});

describe('toPragueNaive', () => {
  it('rejects dates and times that do not exist', () => {
    for (const bad of ['2026-13-45 25:99', '2026-02-30 10:00', '2026-12-10 24:00', '2026-12-10 09:60']) {
      expect(() => toPragueNaive(bad)).toThrow(/Invalid date-time/);
    }
  });
  it('keeps valid naive times, including a leap day', () => {
    expect(toPragueNaive('2028-02-29 09:00')).toBe('2028-02-29T09:00:00');
    expect(toPragueNaive('2026-12-10T23:59:59')).toBe('2026-12-10T23:59:59');
  });
});
