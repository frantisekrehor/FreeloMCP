/**
 * Tests for parameters added to existing tools against the 2026-12 Freelo API:
 * - edit_task: priority mapped to priority_enum, tracking users (followers)
 * - create_task: tracking users
 * - create_work_report: hourlyRate (sent as `cost`, which Freelo treats as a rate on create)
 * - update_work_report: cost (total amount)
 * - get_work_reports: pagination (`p`) and pagination metadata in the result
 * - get_finished_tasks, get_subtasks: pagination (`p`)
 *
 * Wire payloads are matched exactly (nock fails the request on any mismatch),
 * so every test also proves that no unexpected keys reach the API.
 */
import { jest } from '@jest/globals';
import nock from 'nock';

const mockToolsRegistry = {};

jest.unstable_mockModule('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: jest.fn().mockImplementation(() => ({
    tool: (name, schema, handler) => { mockToolsRegistry[name] = { schema, handler }; },
    registerTool: (name, config, handler) => { mockToolsRegistry[name] = { config, handler }; },
    getTools: () => mockToolsRegistry,
  }))
}));

import {
  TEST_DATA, TEST_ENV, setupTestEnv, isValidResponse, getResponseData,
  setupNock, cleanupNock, mockFreeloApi
} from './test-helpers.js';
import { z } from 'zod';

setupTestEnv();
const { initializeMcpServer } = await import('../mcp-server.js');

/** Parse tool input against the tool's registered Zod input schema. */
const parseInput = (tools, name, input) => tools[name].config.inputSchema.safeParse(input);

describe('API coverage 2026-12', () => {
  let tools;

  beforeAll(() => {
    initializeMcpServer();
    tools = mockToolsRegistry;
  });

  beforeEach(() => { setupNock(); });
  afterEach(() => {
    // Every mocked request must have been consumed, otherwise the tool did not call what we expect.
    const pending = nock.pendingMocks();
    cleanupNock();
    expect(pending).toEqual([]);
  });

  const taskId = TEST_DATA.taskId;

  // ---------------------------------------------------------------------------
  describe('edit_task', () => {
    it('sends priority as priority_enum (the API silently ignores `priority`)', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId), priority_enum: 'h' }, { priority_enum: 'h' });

      const result = await tools.edit_task.handler({ taskId, taskData: { priority: 'h' } });

      expect(result.isError).toBeUndefined();
      expect(getResponseData(result)).toHaveProperty('priority_enum', 'h');
    });

    it('sends priority null as priority_enum null to clear the priority', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId), priority_enum: null }, { priority_enum: null });

      const result = await tools.edit_task.handler({ taskId, taskData: { priority: null } });

      expect(result.isError).toBeUndefined();
    });

    it('adds followers via add_tracking_users_ids', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId) }, { add_tracking_users_ids: [111, 222] });

      const result = await tools.edit_task.handler({ taskId, taskData: { addTrackingUsersIds: [111, 222] } });

      expect(result.isError).toBeUndefined();
    });

    it('removes followers via remove_tracking_users_ids', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId) }, { remove_tracking_users_ids: [111] });

      const result = await tools.edit_task.handler({ taskId, taskData: { removeTrackingUsersIds: [111] } });

      expect(result.isError).toBeUndefined();
    });

    it('replaces the follower set via tracking_users_ids, [] included', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId) }, { tracking_users_ids: [] });

      const result = await tools.edit_task.handler({ taskId, taskData: { trackingUsersIds: [] } });

      expect(result.isError).toBeUndefined();
    });

    it('combines renamed fields with name, worker and dueDate in one payload', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId) }, {
        name: 'Renamed', worker: 5, due_date: '2026-12-31', priority_enum: 'l', add_tracking_users_ids: [7]
      });

      const result = await tools.edit_task.handler({
        taskId,
        taskData: { name: 'Renamed', worker: 5, dueDate: '2026-12-31', priority: 'l', addTrackingUsersIds: [7] }
      });

      expect(result.isError).toBeUndefined();
    });

    it('sends a date range as due_date + due_date_end', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId) }, {
        due_date: '2026-12-10', due_date_end: '2026-12-12'
      });

      const result = await tools.edit_task.handler({ taskId, taskData: { dueDate: '2026-12-10', dueDateEnd: '2026-12-12' } });

      expect(result.isError).toBeUndefined();
    });

    it('sends dueDate null to clear the deadline', async () => {
      mockFreeloApi('POST', `/task/${taskId}`, 200, { id: Number(taskId), due_date: null }, { due_date: null });

      const result = await tools.edit_task.handler({ taskId, taskData: { dueDate: null } });

      expect(result.isError).toBeUndefined();
    });

    it('keeps dueDate null and dueDateEnd through schema parsing', () => {
      const parsed = parseInput(tools, 'edit_task', { taskId, taskData: { dueDate: null, dueDateEnd: null } });
      expect(parsed.success).toBe(true);
      expect(parsed.data.taskData).toEqual({ dueDate: null, dueDateEnd: null });
    });

    it('rejects an empty dueDate string', () => {
      expect(parseInput(tools, 'edit_task', { taskId, taskData: { dueDate: '' } }).success).toBe(false);
    });

    it('rejects mixing the replace shape with add/remove (final state would be undefined)', () => {
      const parsed = parseInput(tools, 'edit_task', {
        taskId, taskData: { trackingUsersIds: [1], addTrackingUsersIds: [2] }
      });
      expect(parsed.success).toBe(false);
    });

    it('rejects non-integer follower IDs', () => {
      expect(parseInput(tools, 'edit_task', { taskId, taskData: { addTrackingUsersIds: ['abc'] } }).success).toBe(false);
      expect(parseInput(tools, 'edit_task', { taskId, taskData: { addTrackingUsersIds: [1.5] } }).success).toBe(false);
    });

    it('accepts add and remove together', () => {
      const parsed = parseInput(tools, 'edit_task', {
        taskId, taskData: { addTrackingUsersIds: [1], removeTrackingUsersIds: [2] }
      });
      expect(parsed.success).toBe(true);
      expect(parsed.data.taskData).toEqual({ addTrackingUsersIds: [1], removeTrackingUsersIds: [2] });
    });

    it('keeps priority null through schema parsing', () => {
      const parsed = parseInput(tools, 'edit_task', { taskId, taskData: { priority: null } });
      expect(parsed.success).toBe(true);
      expect(parsed.data.taskData).toHaveProperty('priority', null);
    });
  });

  // ---------------------------------------------------------------------------
  describe('create_task', () => {
    const { projectId, tasklistId } = TEST_DATA;

    it('sends trackingUsersIds as tracking_users_ids', async () => {
      mockFreeloApi('POST', `/project/${projectId}/tasklist/${tasklistId}/tasks`, 200, { id: 1 }, {
        name: 'T', tracking_users_ids: [111, 222]
      });

      const result = await tools.create_task.handler({
        projectId, tasklistId, taskData: { name: 'T', trackingUsersIds: [111, 222] }
      });

      expect(result.isError).toBeUndefined();
    });

    it('keeps trackingUsersIds through schema parsing', () => {
      const parsed = parseInput(tools, 'create_task', { projectId, tasklistId, taskData: { name: 'T', trackingUsersIds: [1] } });
      expect(parsed.success).toBe(true);
      expect(parsed.data.taskData.trackingUsersIds).toEqual([1]);
    });

    it('omits tracking_users_ids when not given (Freelo defaults to author + assignee)', async () => {
      mockFreeloApi('POST', `/project/${projectId}/tasklist/${tasklistId}/tasks`, 200, { id: 1 }, { name: 'T' });

      const result = await tools.create_task.handler({ projectId, tasklistId, taskData: { name: 'T' } });

      expect(result.isError).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  describe('create_work_report', () => {
    const url = `/task/${taskId}/work-reports`;

    it('sends hourlyRate as cost in hundredths (Freelo multiplies it by minutes/60)', async () => {
      mockFreeloApi('POST', url, 200, { id: 1, cost: { amount: '13125', currency: 'EUR' } }, {
        minutes: 90, date_reported: '2026-12-01', cost: '8750'
      });

      const result = await tools.create_work_report.handler({
        taskId, reportData: { minutes: 90, date: '2026-12-01', hourlyRate: 87.5 }
      });

      expect(result.isError).toBeUndefined();
      expect(getResponseData(result).cost).toEqual({ amount: '13125', currency: 'EUR' });
    });

    it('warns when the stored price does not match rate x minutes (API changed to the spec semantics)', async () => {
      // If Freelo starts treating `cost` on create as the total, as its spec says,
      // 180 min at 87.5 would be stored as 87.50 instead of 262.50.
      mockFreeloApi('POST', url, 200, { id: 1, minutes: 180, cost: { amount: '8750', currency: 'EUR' } }, {
        minutes: 180, date_reported: '2026-12-01', cost: '8750'
      });

      const result = await tools.create_work_report.handler({
        taskId, reportData: { minutes: 180, date: '2026-12-01', hourlyRate: 87.5 }
      });

      expect(result.isError).toBeUndefined();
      expect(result.content[0].text).toMatch(/WARNING.*262\.50.*87\.50.*update_work_report/s);
    });

    it('does not warn when the stored price matches, half-hundredths rounded', async () => {
      // 90 min x 131.25 = 196.875, Freelo stores 19688
      mockFreeloApi('POST', url, 200, { id: 1, minutes: 90, cost: { amount: '19688', currency: 'EUR' } }, {
        minutes: 90, date_reported: '2026-12-01', cost: '13125'
      });

      const result = await tools.create_work_report.handler({
        taskId, reportData: { minutes: 90, date: '2026-12-01', hourlyRate: 131.25 }
      });

      expect(result.content.map(c => c.text).join('')).not.toMatch(/WARNING/);
    });

    it('does not warn when hourlyRate is omitted', async () => {
      mockFreeloApi('POST', url, 200, { id: 1, minutes: 60, cost: { amount: '0', currency: 'EUR' } }, {
        minutes: 60, date_reported: '2026-12-01'
      });

      const result = await tools.create_work_report.handler({ taskId, reportData: { minutes: 60, date: '2026-12-01' } });

      expect(result.content.map(c => c.text).join('')).not.toMatch(/WARNING/);
    });

    it('rounds float artefacts to whole hundredths', async () => {
      // 1.15 * 100 === 114.99999999999999 in IEEE 754
      mockFreeloApi('POST', url, 200, { id: 1 }, { minutes: 60, date_reported: '2026-12-01', cost: '115' });

      const result = await tools.create_work_report.handler({
        taskId, reportData: { minutes: 60, date: '2026-12-01', hourlyRate: 1.15 }
      });

      expect(result.isError).toBeUndefined();
    });

    it('does not send cost when hourlyRate is omitted', async () => {
      mockFreeloApi('POST', url, 200, { id: 1 }, { minutes: 60, date_reported: '2026-12-01' });

      const result = await tools.create_work_report.handler({
        taskId, reportData: { minutes: 60, date: '2026-12-01' }
      });

      expect(result.isError).toBeUndefined();
    });

    it('keeps hourlyRate through schema parsing', () => {
      const parsed = parseInput(tools, 'create_work_report', { taskId, reportData: { minutes: 60, date: '2026-12-01', hourlyRate: 87.5 } });
      expect(parsed.success).toBe(true);
      expect(parsed.data.reportData.hourlyRate).toBe(87.5);
    });

    it('rejects a negative hourlyRate', () => {
      const parsed = parseInput(tools, 'create_work_report', {
        taskId, reportData: { minutes: 60, date: '2026-12-01', hourlyRate: -1 }
      });
      expect(parsed.success).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  describe('update_work_report', () => {
    const workReportId = '5001';
    const url = `/work-reports/${workReportId}`;

    it('sends cost (total amount) in hundredths', async () => {
      mockFreeloApi('POST', url, 200, { id: 5001, cost: { amount: '26250', currency: 'EUR' } }, { cost: '26250' });

      const result = await tools.update_work_report.handler({ workReportId, reportData: { cost: 262.5 } });

      expect(result.isError).toBeUndefined();
      expect(getResponseData(result).cost.amount).toBe('26250');
    });

    it('allows cost 0 to clear the price', async () => {
      mockFreeloApi('POST', url, 200, { id: 5001 }, { cost: '0' });

      const result = await tools.update_work_report.handler({ workReportId, reportData: { cost: 0 } });

      expect(result.isError).toBeUndefined();
    });

    it('sends cost together with minutes and date', async () => {
      mockFreeloApi('POST', url, 200, { id: 5001 }, { minutes: 120, date_reported: '2026-12-02', cost: '17500' });

      const result = await tools.update_work_report.handler({
        workReportId, reportData: { minutes: 120, date: '2026-12-02', cost: 175 }
      });

      expect(result.isError).toBeUndefined();
    });

    it('keeps cost through schema parsing', () => {
      const parsed = parseInput(tools, 'update_work_report', { workReportId, reportData: { cost: 10 } });
      expect(parsed.success).toBe(true);
      expect(parsed.data.reportData.cost).toBe(10);
    });

    it('rejects a negative cost', () => {
      expect(parseInput(tools, 'update_work_report', { workReportId, reportData: { cost: -5 } }).success).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  describe('get_work_reports', () => {
    const paginated = (reports, page, total) => ({
      total, count: reports.length, page, per_page: 100, data: { reports }
    });

    it('forwards p as the page number', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get('/work-reports')
        .query({ 'users_ids[]': '39682', p: '2' })
        .reply(200, paginated([{ id: 1 }], 2, 201));

      const result = await tools.get_work_reports.handler({ filters: { users_ids: ['39682'], p: 2 } });

      expect(result.isError).toBeUndefined();
    });

    it('returns pagination metadata so the caller knows more pages exist', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get('/work-reports')
        .query(true)
        .reply(200, paginated([{ id: 1 }, { id: 2 }], 0, 5460));

      const result = await tools.get_work_reports.handler({});

      expect(result.structuredContent.items).toEqual([{ id: 1 }, { id: 2 }]);
      expect(result.structuredContent.pagination).toEqual({ total: 5460, count: 2, page: 0, per_page: 100 });
      expect(result.content[0].text).toMatch(/page 0.*5460/s);
    });

    it('says it is the last page instead of pointing to a next one', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get('/work-reports')
        .query(true)
        .reply(200, paginated([{ id: 1 }], 2, 201));

      const result = await tools.get_work_reports.handler({ filters: { p: 2 } });

      expect(result.content[0].text).toMatch(/last page/);
      expect(result.content[0].text).not.toMatch(/next page/);
    });

    it('points to the next page when more reports exist', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get('/work-reports')
        .query(true)
        .reply(200, paginated([{ id: 1 }], 1, 201));

      const result = await tools.get_work_reports.handler({ filters: { p: 1 } });

      expect(result.content[0].text).toMatch(/filters\.p = 2/);
    });

    it('still returns plain items for a non-paginated array response', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL).get('/work-reports').query(true).reply(200, [{ id: 9 }]);

      const result = await tools.get_work_reports.handler({});

      expect(getResponseData(result)).toEqual([{ id: 9 }]);
    });

    it('rejects a negative page', () => {
      expect(parseInput(tools, 'get_work_reports', { filters: { p: -1 } }).success).toBe(false);
    });

    it('keeps p through schema parsing (unknown keys would be stripped by the MCP SDK)', () => {
      const parsed = parseInput(tools, 'get_work_reports', { filters: { p: 3 } });
      expect(parsed.success).toBe(true);
      expect(parsed.data.filters).toEqual({ p: 3 });
    });
  });

  // ---------------------------------------------------------------------------
  describe('get_finished_tasks', () => {
    const { tasklistId } = TEST_DATA;

    it('forwards p together with search_query', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get(`/tasklist/${tasklistId}/finished-tasks`)
        .query({ search_query: 'bug', p: '1' })
        .reply(200, { total: 120, count: 20, page: 1, per_page: 100, data: { finished_tasks: [] } });

      const result = await tools.get_finished_tasks.handler({ tasklistId, search_query: 'bug', p: 1 });

      expect(result.isError).toBeUndefined();
    });

    it('keeps p through schema parsing', () => {
      const parsed = parseInput(tools, 'get_finished_tasks', { tasklistId, p: 1 });
      expect(parsed.success).toBe(true);
      expect(parsed.data.p).toBe(1);
    });

    it('sends no query when neither is given', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get(`/tasklist/${tasklistId}/finished-tasks`)
        .query({})
        .reply(200, { data: { finished_tasks: [] } });

      const result = await tools.get_finished_tasks.handler({ tasklistId });

      expect(result.isError).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  describe('get_subtasks', () => {
    it('forwards p', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get(`/task/${taskId}/subtasks`)
        .query({ p: '1' })
        .reply(200, { total: 150, count: 50, page: 1, per_page: 100, data: { subtasks: [] } });

      const result = await tools.get_subtasks.handler({ taskId, p: 1 });

      expect(result.isError).toBeUndefined();
    });

    it('keeps p through schema parsing', () => {
      const parsed = parseInput(tools, 'get_subtasks', { taskId, p: 1 });
      expect(parsed.success).toBe(true);
      expect(parsed.data.p).toBe(1);
    });

    it('sends no query by default', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get(`/task/${taskId}/subtasks`)
        .query({})
        .reply(200, { data: { subtasks: [] } });

      const result = await tools.get_subtasks.handler({ taskId });

      expect(result.isError).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  describe('get_all_notifications', () => {
    it('forwards page 0 (the API counts pages from 0, like p)', async () => {
      nock(TEST_ENV.FREELO_API_BASE_URL)
        .get('/all-notifications')
        .query({ page: '0' })
        .reply(200, { total: 2598, count: 100, page: 0, per_page: 100, data: { notifications: [] } });

      const result = await tools.get_all_notifications.handler({ filters: { page: 0 } });

      expect(result.isError).toBeUndefined();
    });

    it('rejects a negative page', () => {
      expect(parseInput(tools, 'get_all_notifications', { filters: { page: -1 } }).success).toBe(false);
    });

    it('does not offer limit, which the API ignores (always 100 per page)', () => {
      // Unknown keys are now rejected (strict input) instead of silently dropped.
      const parsed = parseInput(tools, 'get_all_notifications', { filters: { page: 0, limit: 5 } });
      expect(parsed.success).toBe(false);
      expect(parsed.error.issues[0].code).toBe('unrecognized_keys');
    });
  });
});
