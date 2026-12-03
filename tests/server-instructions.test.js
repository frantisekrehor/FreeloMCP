/**
 * Server-level instructions: the MCP client puts them into the model's system
 * prompt, so rules that span many tools reach every client (Claude Code,
 * Claude Desktop, n8n), not only the tool descriptions.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { setupTestEnv } from './test-helpers.js';

setupTestEnv();
const { initializeMcpServer, SERVER_INSTRUCTIONS } = await import('../mcp-server.js');

describe('server instructions', () => {
  let client;
  beforeAll(async () => {
    const server = initializeMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '1' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  });
  afterAll(() => client.close());

  it('are sent to the client on initialize', () => {
    expect(client.getInstructions()).toBe(SERVER_INSTRUCTIONS);
  });

  it.each([
    ['HTML, not markdown', /HTML/],
    ['ID format', /numeric/i],
    ['task labels by UUID', /UUID/],
    ['task states 1 and 5', /state_id.*1.*5/s],
    ['pagination from 0', /page.*0/is],
    ['Prague time for reminders', /Prague/],
    ['strict input', /unknown|unrecognized/i],
  ])('cover %s', (_, pattern) => {
    expect(SERVER_INSTRUCTIONS).toMatch(pattern);
  });

  it('stay short enough for a system prompt', () => {
    expect(SERVER_INSTRUCTIONS.length).toBeLessThan(2500);
  });

  it('name only tools that exist', async () => {
    const { tools } = await client.listTools();
    const names = new Set(tools.map((t) => t.name));
    const mentioned = [...SERVER_INSTRUCTIONS.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((m) => m[0])
      .filter((w) => /^(get|create|edit|update|delete|add|remove|find|search|start|stop|mark|pin|upload|download|finish|activate|archive|invite|set)_/.test(w));
    expect(mentioned.length).toBeGreaterThan(3);
    expect(mentioned.filter((n) => !names.has(n))).toEqual([]);
  });
});
