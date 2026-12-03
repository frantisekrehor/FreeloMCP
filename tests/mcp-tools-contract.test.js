/**
 * Contract test: every MCP tool, called with all of its parameters filled in,
 * must send a request that freelo-api.yaml accepts: known endpoint, known
 * query parameters, known body keys with the right types, required keys present.
 *
 * Freelo silently ignores unknown keys, so this is the only place where a
 * misspelt parameter (e.g. `priority` instead of `priority_enum`) shows up.
 */
import { jest } from '@jest/globals';
import nock from 'nock';
import { z } from 'zod';

const mockToolsRegistry = {};

jest.unstable_mockModule('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: jest.fn().mockImplementation(() => ({
    tool: (name, schema, handler) => { mockToolsRegistry[name] = { schema, handler }; },
    registerTool: (name, config, handler) => { mockToolsRegistry[name] = { config, handler }; },
    getTools: () => mockToolsRegistry,
  }))
}));

import { TEST_ENV, setupTestEnv } from './test-helpers.js';
import { checkRequest } from './contract/spec-contract.js';
import { sampleFor } from './contract/sample-input.js';

setupTestEnv();
const { initializeMcpServer } = await import('../mcp-server.js');

// Tools whose request cannot be checked against the JSON body schema.
const SKIP = {
  upload_file: 'multipart/form-data upload, not JSON',
};

// Endpoints that exist on the live API but are missing from the spec
// (verified 2026-12-03: GET /dashboard/custom-filters returns 200).
const NOT_IN_SPEC_OK = [/^GET \/dashboard\/custom-filter/];

// Sample inputs that differ from "every field filled in", where the schema forbids that.
const OVERRIDES = {
  // trackingUsersIds (replace) cannot be combined with add/remove
  edit_task: (args) => { delete args.taskData.trackingUsersIds; return args; },
  // reminder needs a time, not just a date
  create_task_reminder: (args) => { args.reminderData.date = '2026-12-01 09:00'; return args; },
  // pin a link or a task, not both
  pin_item: (args) => { delete args.itemData.taskId; return args; },
  // savePath only writes a local file, it does not change the request
  download_file: (args) => { delete args.savePath; return args; },
};

const toSchema = (inputSchema) => (inputSchema instanceof z.ZodType ? inputSchema : z.object(inputSchema || {}));

async function captureRequests(handler, args) {
  const captured = [];
  const scope = nock(TEST_ENV.FREELO_API_BASE_URL).persist();
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    scope.intercept(/.*/, method.toUpperCase()).reply(function (uri, body) {
      const url = new URL(uri, 'https://x');
      const isJson = String(this.req.headers['content-type'] || '').includes('application/json');
      let parsed = body;
      if (isJson && typeof body === 'string' && body) {
        try { parsed = JSON.parse(body); } catch { /* keep raw */ }
      }
      captured.push({
        method: method.toUpperCase(),
        path: url.pathname.replace(/^\/v1/, ''),
        query: [...url.searchParams.entries()],
        body: parsed,
        isJson
      });
      return [200, {}];
    });
  }
  try {
    await handler(args);
  } finally {
    nock.cleanAll();
  }
  return captured;
}

describe('Contract: tool requests match freelo-api.yaml', () => {
  let tools;

  beforeAll(() => {
    initializeMcpServer();
    tools = mockToolsRegistry;
  });

  afterEach(() => nock.cleanAll());

  it('registers tools to check', () => {
    expect(Object.keys(tools).length).toBeGreaterThan(100);
  });

  it('every tool sends only parameters the API knows, with the right types', async () => {
    const problems = [];
    for (const [name, tool] of Object.entries(tools).sort()) {
      if (SKIP[name]) continue;
      const schema = toSchema(tool.config.inputSchema);
      const args = OVERRIDES[name] ? OVERRIDES[name](sampleFor(schema)) : sampleFor(schema);
      const parsed = schema.safeParse(args);
      if (!parsed.success) {
        problems.push(`${name}: generated sample input does not pass its own schema: ${parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')}`);
        continue;
      }
      const requests = await captureRequests(tool.handler, parsed.data);
      if (requests.length === 0) problems.push(`${name}: made no HTTP request`);
      for (const req of requests) {
        if (NOT_IN_SPEC_OK.some((re) => re.test(`${req.method} ${req.path}`))) continue;
        for (const p of checkRequest(req)) problems.push(`${name}: ${p}`);
      }
    }
    expect(problems).toEqual([]);
  }, 60000);
});
