/**
 * Regression tests for silent API mismatches found in the 2026-12-03 full-repo
 * review: the tool reported success while Freelo ignored or misread the request.
 * Each case was confirmed on the live API or against freelo-api.yaml.
 *
 * Wire payloads and query strings are matched exactly; afterEach fails the test
 * when a mocked request was not made.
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

import { TEST_ENV, setupTestEnv, setupNock, cleanupNock, mockFreeloApi } from './test-helpers.js';
import { getAnnotations } from '../utils/toolAnnotations.js';

setupTestEnv();
const { initializeMcpServer } = await import('../mcp-server.js');

const api = () => nock(TEST_ENV.FREELO_API_BASE_URL);
const UUID_A = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const UUID_B = '9b2f1c3e-1111-4222-8333-944455556666';

describe('Silent API mismatches', () => {
  let tools;
  const schemaOf = (name) => {
    const s = tools[name].config.inputSchema;
    return s instanceof z.ZodType ? s : z.object(s);
  };
  const parse = (name, input) => schemaOf(name).safeParse(input);

  beforeAll(() => {
    initializeMcpServer();
    tools = mockToolsRegistry;
  });
  beforeEach(() => setupNock());
  afterEach(() => {
    const pending = nock.pendingMocks();
    cleanupNock();
    expect(pending).toEqual([]);
  });

  // ---------------------------------------------------------------- labels
  describe('labels', () => {
    it('find_available_labels lists task labels by default', async () => {
      api().get('/task-labels/find-available').query({}).reply(200, { labels: [{ uuid: UUID_A, name: 'bug' }] });
      const r = await tools.find_available_labels.handler({});
      expect(r.isError).toBeUndefined();
      expect(r.structuredContent.items[0].uuid).toBe(UUID_A);
    });

    it('find_available_labels filters task labels by project', async () => {
      api().get('/task-labels/find-available').query({ project_id: '197352' }).reply(200, { labels: [] });
      const r = await tools.find_available_labels.handler({ projectId: '197352' });
      expect(r.isError).toBeUndefined();
    });

    it('find_available_labels can still list project labels', async () => {
      api().get('/project-labels/find-available').query({}).reply(200, { labels: [{ id: 18560, name: 'klient' }] });
      const r = await tools.find_available_labels.handler({ type: 'project' });
      expect(r.structuredContent.items[0].id).toBe(18560);
    });

    it('add_labels_to_task sends label UUIDs (task labels have no numeric id)', async () => {
      mockFreeloApi('POST', '/task-labels/add-to-task/123', 200, { result: 'success' },
        { labels: [{ uuid: UUID_A }, { uuid: UUID_B }] });
      const r = await tools.add_labels_to_task.handler({ taskId: '123', labelUuids: [UUID_A, UUID_B] });
      expect(r.isError).toBeUndefined();
    });

    it('add_labels_to_task by name reuses the one existing label with that name, whatever its color', async () => {
      // Freelo itself reuses a label only when name AND color match (color defaults to grey),
      // so sending {name} for an aqua "bug" would mint a grey duplicate. Resolve the name first.
      api().get('/task-labels/find-available').query({}).reply(200, { labels: [
        { uuid: UUID_B, name: 'bug', color: '#15acc0' }, { uuid: UUID_A, name: 'Bug', color: '#77787a' }
      ] });
      mockFreeloApi('POST', '/task-labels/add-to-task/123', 200, { result: 'success' }, { labels: [{ uuid: UUID_B }] });
      const r = await tools.add_labels_to_task.handler({ taskId: '123', labelNames: [{ name: 'bug' }] });
      expect(r.isError).toBeUndefined();
    });

    it('add_labels_to_task by name creates the label when none has that name', async () => {
      api().get('/task-labels/find-available').query({}).reply(200, { labels: [] });
      mockFreeloApi('POST', '/task-labels/add-to-task/123', 200, { result: 'success' }, { labels: [{ name: 'later' }] });
      const r = await tools.add_labels_to_task.handler({ taskId: '123', labelNames: [{ name: 'later' }] });
      expect(r.isError).toBeUndefined();
    });

    it('add_labels_to_task by name refuses to guess between labels of the same name', async () => {
      api().get('/task-labels/find-available').query({}).reply(200, { labels: [
        { uuid: UUID_A, name: 'bug', color: '#15acc0' }, { uuid: UUID_B, name: 'bug', color: '#77787a' }
      ] });
      const r = await tools.add_labels_to_task.handler({ taskId: '123', labelNames: [{ name: 'bug' }] });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(new RegExp(UUID_A));
    });

    it('add_labels_to_task with name and color lets Freelo match or create that exact label', async () => {
      mockFreeloApi('POST', '/task-labels/add-to-task/123', 200, { result: 'success' },
        { labels: [{ uuid: UUID_A }, { name: 'bug', color: '#e9483a' }] });
      const r = await tools.add_labels_to_task.handler({ taskId: '123', labelUuids: [UUID_A], labelNames: [{ name: 'bug', color: '#e9483a' }] });
      expect(r.isError).toBeUndefined();
    });

    it('remove_labels_from_task by name removes the matching labels on the task', async () => {
      api().get('/task/123').reply(200, { id: 123, labels: [
        { uuid: UUID_A, name: 'bug', color: '#15acc0' }, { uuid: UUID_B, name: 'later', color: '#77787a' }
      ] });
      mockFreeloApi('POST', '/task-labels/remove-from-task/123', 200, { result: 'success' }, { labels: [{ uuid: UUID_A }] });
      const r = await tools.remove_labels_from_task.handler({ taskId: '123', labelNames: [{ name: 'bug' }] });
      expect(r.isError).toBeUndefined();
    });

    it('remove_labels_from_task by a name not on the task changes nothing and says so', async () => {
      api().get('/task/123').reply(200, { id: 123, labels: [] });
      const r = await tools.remove_labels_from_task.handler({ taskId: '123', labelNames: [{ name: 'bug' }] });
      expect(r.isError).toBeUndefined();
      expect(r.content.map((c) => c.text).join('')).toMatch(/not on the task/);
    });

    it('remove_labels_from_task reports names it did not find even when others matched (typo)', async () => {
      api().get('/task/123').reply(200, { id: 123, labels: [{ uuid: UUID_A, name: 'bug', color: '#15acc0' }] });
      mockFreeloApi('POST', '/task-labels/remove-from-task/123', 200, { id: 123 }, { labels: [{ uuid: UUID_A }] });
      const r = await tools.remove_labels_from_task.handler({ taskId: '123', labelNames: [{ name: 'bug' }, { name: 'bgu' }] });
      expect(r.isError).toBeUndefined();
      expect(r.structuredContent.not_on_task).toEqual(['bgu']);
      expect(r.content.map((c) => c.text).join('')).toMatch(/not on the task: bgu/);
    });

    it('find_available_labels does not tell agents to pass UUIDs to with_label (it takes a name)', () => {
      const desc = tools.find_available_labels.config.description;
      expect(desc).not.toMatch(/get_all_tasks \(with_label\) and/);
      expect(desc).toMatch(/names in get_all_tasks \(with_label\)/);
    });

    it('add_labels_to_task rejects the old numeric labelIds and an empty call', () => {
      expect(parse('add_labels_to_task', { taskId: '1', labelIds: [28279] }).success).toBe(false);
      expect(parse('add_labels_to_task', { taskId: '1' }).success).toBe(false);
      expect(parse('add_labels_to_task', { taskId: '1', labelUuids: ['not-a-uuid'] }).success).toBe(false);
    });

    it('remove_labels_from_task sends label UUIDs', async () => {
      mockFreeloApi('POST', '/task-labels/remove-from-task/123', 200, { result: 'success' }, { labels: [{ uuid: UUID_A }] });
      const r = await tools.remove_labels_from_task.handler({ taskId: '123', labelUuids: [UUID_A] });
      expect(r.isError).toBeUndefined();
    });

    it('create_task_labels sends only name and color, color from the palette', async () => {
      mockFreeloApi('POST', '/task-labels', 200, { result: 'success' }, { labels: [{ name: 'bug', color: '#e9483a' }] });
      const r = await tools.create_task_labels.handler({ labelData: { name: 'bug', color: '#e9483a' } });
      expect(r.isError).toBeUndefined();
      expect(parse('create_task_labels', { labelData: { name: 'x', color: '#FF0000' } }).success).toBe(false);
    });

    it('edit_label does not make a private label public when is_private is omitted', async () => {
      mockFreeloApi('POST', '/project-labels/18560', 200, { result: 'success' }, { name: 'renamed' });
      const r = await tools.edit_label.handler({ labelId: '18560', labelData: { name: 'renamed' } });
      expect(r.isError).toBeUndefined();
    });

    it('add_label_to_project does not force is_private=false', async () => {
      mockFreeloApi('POST', '/project-labels/add-to-project/1', 200, { result: 'success' }, { id: 18560 });
      const r = await tools.add_label_to_project.handler({ projectId: '1', labelData: { id: 18560 } });
      expect(r.isError).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------- invoices
  describe('invoices', () => {
    it('get_issued_invoices filters by projects_ids[] and date_range, pages with p', async () => {
      api().get('/issued-invoices')
        .query({ 'projects_ids[]': '200255', 'date_range[date_from]': '2026-10-01', 'date_range[date_to]': '2026-10-31', p: '1' })
        .reply(200, { total: 120, count: 20, page: 1, per_page: 100, data: { issued_invoices: [{ id: 1 }] } });
      const r = await tools.get_issued_invoices.handler({
        filters: { projects_ids: [200255], date_range: { date_from: '2026-10-01', date_to: '2026-10-31' }, p: 1 }
      });
      expect(r.isError).toBeUndefined();
      expect(r.structuredContent.pagination).toEqual({ total: 120, count: 20, page: 1, per_page: 100 });
    });

    it('get_issued_invoices rejects the old ignored filter names', () => {
      expect(parse('get_issued_invoices', { filters: { project_id: '1' } }).success).toBe(false);
      expect(parse('get_issued_invoices', { filters: { date_from: '2026-10-01' } }).success).toBe(false);
    });

    it('mark_as_invoiced sends the required url and subject', async () => {
      mockFreeloApi('POST', '/issued-invoice/77/mark-as-invoiced', 200, { result: 'success' },
        { url: 'https://app.fakturoid.cz/x/invoices/1', subject: 'FA 2026001' });
      const r = await tools.mark_as_invoiced.handler({
        invoiceId: '77', invoiceData: { url: 'https://app.fakturoid.cz/x/invoices/1', subject: 'FA 2026001' }
      });
      expect(r.isError).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------- tasks
  describe('get_all_tasks', () => {
    it('sends state_id 5 for finished tasks and rejects 2 (archived, ignored by this endpoint)', async () => {
      api().get('/all-tasks').query({ state_id: '5' }).reply(200, { total: 0, count: 0, page: 0, per_page: 100, data: { tasks: [] } });
      const r = await tools.get_all_tasks.handler({ filters: { state_id: 5 } });
      expect(r.isError).toBeUndefined();
      expect(parse('get_all_tasks', { filters: { state_id: 2 } }).success).toBe(false);
    });

    it('sends no_due_date and finished_overdue as 1, which is all the API accepts', async () => {
      api().get('/all-tasks').query({ no_due_date: '1', finished_overdue: '1' })
        .reply(200, { total: 0, count: 0, page: 0, per_page: 100, data: { tasks: [] } });
      const r = await tools.get_all_tasks.handler({ filters: { no_due_date: true, finished_overdue: true } });
      expect(r.isError).toBeUndefined();
    });

    it('omits no_due_date when false', async () => {
      api().get('/all-tasks').query({}).reply(200, { total: 0, count: 0, page: 0, per_page: 100, data: { tasks: [] } });
      const r = await tools.get_all_tasks.handler({ filters: { no_due_date: false } });
      expect(r.isError).toBeUndefined();
    });

    it('returns pagination metadata', async () => {
      api().get('/all-tasks').query(true)
        .reply(200, { total: 250, count: 100, page: 0, per_page: 100, data: { tasks: [{ id: 1 }] } });
      const r = await tools.get_all_tasks.handler({});
      expect(r.structuredContent.items).toEqual([{ id: 1 }]);
      expect(r.structuredContent.pagination.total).toBe(250);
      expect(r.content[0].text).toMatch(/p = 1/);
    });
  });

  describe('edit_task', () => {
    it('accepts worker null to unassign', async () => {
      mockFreeloApi('POST', '/task/123', 200, { id: 123 }, { worker: null });
      const r = await tools.edit_task.handler({ taskId: '123', taskData: { worker: null } });
      expect(r.isError).toBeUndefined();
      expect(parse('edit_task', { taskId: '123', taskData: { worker: null } }).success).toBe(true);
    });
  });

  describe('create_task_reminder', () => {
    it('sends only remind_at, converted to naive Europe/Prague time', async () => {
      mockFreeloApi('POST', '/task/123/reminder', 200, { result: 'success' }, { remind_at: '2026-12-10T10:00:00' });
      const r = await tools.create_task_reminder.handler({ taskId: '123', reminderData: { date: '2026-12-10T09:00:00Z' } });
      expect(r.isError).toBeUndefined();
    });

    it('passes a naive local time through, normalised to ISO', async () => {
      mockFreeloApi('POST', '/task/123/reminder', 200, { result: 'success' }, { remind_at: '2026-07-01T09:30:00' });
      const r = await tools.create_task_reminder.handler({ taskId: '123', reminderData: { date: '2026-07-01 09:30' } });
      expect(r.isError).toBeUndefined();
    });

    it('converts summer-time offsets correctly', async () => {
      mockFreeloApi('POST', '/task/123/reminder', 200, { result: 'success' }, { remind_at: '2026-07-01T11:00:00' });
      const r = await tools.create_task_reminder.handler({ taskId: '123', reminderData: { date: '2026-07-01T09:00:00Z' } });
      expect(r.isError).toBeUndefined();
    });

    it('no longer offers user_ids (reminders are personal)', () => {
      expect(parse('create_task_reminder', { taskId: '1', reminderData: { date: '2026-12-10 09:00', user_ids: ['1'] } }).success).toBe(false);
    });
  });

  describe('templates', () => {
    it('create_task_from_template sends the template project in the path and the task in the body', async () => {
      mockFreeloApi('POST', '/task/create-from-template/900', 200, { id: 1 },
        { task_id: 901, target_project_id: 10, target_tasklist_id: 11 });
      const r = await tools.create_task_from_template.handler({ templateProjectId: '900', templateTaskId: '901', projectId: '10', tasklistId: '11' });
      expect(r.isError).toBeUndefined();
    });

    it('create_tasklist_from_template sends the template project in the path and the tasklist in the body', async () => {
      mockFreeloApi('POST', '/tasklist/create-from-template/900', 200, { id: 1 },
        { tasklist_id: 902, target_project_id: 10 });
      const r = await tools.create_tasklist_from_template.handler({ templateProjectId: '900', templateTasklistId: '902', projectId: '10' });
      expect(r.isError).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------- tasklists, pins, time tracking
  describe('create_tasklist', () => {
    it('sends budget (hundredths) and position, not the ignored description and color', async () => {
      mockFreeloApi('POST', '/project/1/tasklists', 200, { id: 5 }, { name: 'Sprint', budget: '100000', priority: 2 });
      const r = await tools.create_tasklist.handler({ projectId: '1', tasklistData: { name: 'Sprint', budget: 1000, position: 2 } });
      expect(r.isError).toBeUndefined();
      expect(parse('create_tasklist', { projectId: '1', tasklistData: { name: 'x', description: 'y' } }).success).toBe(false);
    });
  });

  describe('pin_item', () => {
    it('pins a link with a title', async () => {
      mockFreeloApi('POST', '/project/1/pinned-items', 200, { id: 9 }, { link: 'https://example.com/spec', title: 'Spec' });
      const r = await tools.pin_item.handler({ projectId: '1', itemData: { link: 'https://example.com/spec', title: 'Spec' } });
      expect(r.isError).toBeUndefined();
    });

    it('pins a task by building its Freelo URL', async () => {
      mockFreeloApi('POST', '/project/1/pinned-items', 200, { id: 9 }, { link: 'https://app.freelo.io/task/123' });
      const r = await tools.pin_item.handler({ projectId: '1', itemData: { taskId: '123' } });
      expect(r.isError).toBeUndefined();
    });

    it('needs exactly one of link or taskId', () => {
      expect(parse('pin_item', { projectId: '1', itemData: {} }).success).toBe(false);
      expect(parse('pin_item', { projectId: '1', itemData: { link: 'https://x.cz', taskId: '1' } }).success).toBe(false);
      expect(parse('pin_item', { projectId: '1', itemData: { type: 'task', item_id: '1' } }).success).toBe(false);
    });
  });

  describe('time tracking', () => {
    it('edit_time_tracking sends note (not description) and an integer task_id', async () => {
      mockFreeloApi('POST', '/timetracking/edit', 200, { result: 'success' }, { task_id: 123, note: 'Working on X' });
      const r = await tools.edit_time_tracking.handler({ trackingData: { taskId: '123', note: 'Working on X' } });
      expect(r.isError).toBeUndefined();
      expect(parse('edit_time_tracking', { trackingData: { description: 'x' } }).success).toBe(false);
    });

    it('start_time_tracking can set the note', async () => {
      mockFreeloApi('POST', '/timetracking/start', 200, { result: 'success' }, { task_id: 123, note: 'Call' });
      const r = await tools.start_time_tracking.handler({ taskId: '123', note: 'Call' });
      expect(r.isError).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------- users, projects
  describe('users and projects', () => {
    it('invite_users by email sends projects_ids (required) as integers', async () => {
      mockFreeloApi('POST', '/users/manage-workers', 200, { result: 'success' }, { projects_ids: [197352], emails: ['a@example.com'] });
      const r = await tools.invite_users.handler({ projectId: '197352', emails: ['a@example.com'] });
      expect(r.isError).toBeUndefined();
    });

    it('invite_users by id sends integer ids', async () => {
      mockFreeloApi('POST', '/users/manage-workers', 200, { result: 'success' }, { projects_ids: [197352], users_ids: [5, 6] });
      const r = await tools.invite_users.handler({ projectId: '197352', userIds: ['5', '6'] });
      expect(r.isError).toBeUndefined();
    });

    it('remove_workers removes by ids and by emails when both are given', async () => {
      mockFreeloApi('POST', '/project/1/remove-workers/by-ids', 200, { result: 'success' }, { users_ids: [5] });
      mockFreeloApi('POST', '/project/1/remove-workers/by-emails', 200, { result: 'success' }, { users_emails: ['a@example.com'] });
      const r = await tools.remove_workers.handler({ projectId: '1', userIds: ['5'], emails: ['a@example.com'] });
      expect(r.isError).toBeUndefined();
    });

    it('remove_workers says the removal by ids was applied when removal by emails then fails', async () => {
      mockFreeloApi('POST', '/project/1/remove-workers/by-ids', 200, { result: 'success' }, { users_ids: [5] });
      mockFreeloApi('POST', '/project/1/remove-workers/by-emails', 500, { errors: ['x'] }, { users_emails: ['a@example.com'] });
      const r = await tools.remove_workers.handler({ projectId: '1', userIds: ['5'], emails: ['a@example.com'] });
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(/by IDs was applied/);
    });

    it('remove_workers without ids and emails is an error, not a success', async () => {
      const r = await tools.remove_workers.handler({ projectId: '1' });
      expect(r.isError).toBe(true);
    });

    it('set_out_of_office sends only the dates', async () => {
      mockFreeloApi('POST', '/user/5/out-of-office', 200, { result: 'success' },
        { out_of_office: { date_from: '2026-12-20', date_to: '2026-12-31' } });
      const r = await tools.set_out_of_office.handler({ userId: '5', outOfOfficeData: { date_from: '2026-12-20', date_to: '2026-12-31' } });
      expect(r.isError).toBeUndefined();
    });

    it('create_project sends project_owner_id as an integer', async () => {
      mockFreeloApi('POST', '/projects', 200, { id: 1 }, { name: 'P', currency_iso: 'EUR', project_owner_id: 39682 });
      const r = await tools.create_project.handler({ projectData: { name: 'P', currency_iso: 'EUR', project_owner_id: '39682' } });
      expect(r.isError).toBeUndefined();
    });

    it('get_all_projects can filter by state and page, and returns pagination', async () => {
      api().get('/all-projects').query({ 'states_ids[]': ['1', '2'], p: '1' })
        .reply(200, { total: 149, count: 49, page: 1, per_page: 100, data: { projects: [{ id: 1 }] } });
      const r = await tools.get_all_projects.handler({ filters: { states_ids: [1, 2], p: 1 } });
      expect(r.structuredContent.pagination.total).toBe(149);
      expect(r.content[0].text).toMatch(/last page/);
    });

    it('get_user_projects only accepts real project states (1-3)', () => {
      expect(parse('get_user_projects', { userId: '1', filters: { states_ids: [4] } }).success).toBe(false);
      expect(parse('get_user_projects', { userId: '1', filters: { states_ids: [1, 3] } }).success).toBe(true);
    });

    it('get_users pages with p and returns pagination', async () => {
      api().get('/users').query({ p: '0' }).reply(200, { total: 3, count: 3, page: 0, per_page: 100, data: { users: [{ id: 1 }] } });
      const r = await tools.get_users.handler({ p: 0 });
      expect(r.structuredContent.pagination.total).toBe(3);
    });
  });

  // ---------------------------------------------------------------- custom fields, notes, search
  describe('custom fields, notes, search', () => {
    it('create_custom_field sends the type UUID and no is_required', async () => {
      mockFreeloApi('POST', '/custom-field/create/1', 200, { uuid: UUID_A }, { name: 'Client', type: UUID_B });
      const r = await tools.create_custom_field.handler({ projectId: '1', fieldData: { name: 'Client', type: UUID_B } });
      expect(r.isError).toBeUndefined();
      expect(parse('create_custom_field', { projectId: '1', fieldData: { name: 'x', type: 'text' } }).success).toBe(false);
    });

    it('create_enum_option sends only value', async () => {
      mockFreeloApi('POST', `/custom-field-enum/create/${UUID_A}`, 200, { uuid: UUID_B }, { value: 'High' });
      const r = await tools.create_enum_option.handler({ customFieldUuid: UUID_A, optionData: { name: 'High' } });
      expect(r.isError).toBeUndefined();
    });

    it('add_or_edit_field_value sends task_id as an integer and value as a string', async () => {
      mockFreeloApi('POST', '/custom-field/add-or-edit-value', 200, { result: 'success' },
        { task_id: 123, custom_field_uuid: UUID_A, value: '42' });
      const r = await tools.add_or_edit_field_value.handler({ valueData: { task_id: '123', custom_field_uuid: UUID_A, value: 42 } });
      expect(r.isError).toBeUndefined();
    });

    it('add_or_edit_enum_value sends task_id as an integer', async () => {
      mockFreeloApi('POST', '/custom-field/add-or-edit-enum-value', 200, { result: 'success' },
        { task_id: 123, custom_field_uuid: UUID_A, value: UUID_B });
      const r = await tools.add_or_edit_enum_value.handler({ valueData: { task_id: '123', custom_field_uuid: UUID_A, enum_option_uuid: UUID_B } });
      expect(r.isError).toBeUndefined();
    });

    it('update_note requires name, which the API requires', () => {
      expect(parse('update_note', { noteId: '1', noteData: { content: 'x' } }).success).toBe(false);
      expect(parse('update_note', { noteId: '1', noteData: { name: 'N', content: 'x' } }).success).toBe(true);
    });

    it('search_elasticsearch only accepts real state names', () => {
      expect(parse('search_elasticsearch', { searchData: { search_query: 'xy', state_ids: ['open'] } }).success).toBe(false);
      expect(parse('search_elasticsearch', { searchData: { search_query: 'xy', state_ids: ['finished'], entity_type: 'taskcheck' } }).success).toBe(true);
      expect(parse('search_elasticsearch', { searchData: { search_query: 'x' } }).success).toBe(false); // API: 2-200 chars
    });
  });

  // ---------------------------------------------------------------- pagination on the other list tools
  describe('pagination metadata on list tools', () => {
    const page = (key) => ({ total: 300, count: 100, page: 0, per_page: 100, data: { [key]: [{ id: 1 }] } });
    const cases = [
      ['get_all_comments', '/all-comments', 'comments', {}],
      ['get_project_tasklists', '/all-tasklists', 'tasklists', { projectId: '1' }],
      ['get_all_files', '/all-docs-and-files', 'files', {}],
      ['get_project_workers', '/project/1/workers', 'workers', { projectId: '1' }],
      ['get_all_notifications', '/all-notifications', 'notifications', {}],
      ['get_user_projects', '/user/1/all-projects', 'projects', { userId: '1' }],
      ['get_events', '/events', 'events', {}],
      ['get_finished_tasks', '/tasklist/5/finished-tasks', 'finished_tasks', { tasklistId: '5' }],
      ['get_subtasks', '/task/5/subtasks', 'subtasks', { taskId: '5' }],
      ['get_invited_projects', '/invited-projects', 'projects', {}],
      ['get_archived_projects', '/archived-projects', 'projects', {}],
      ['get_template_projects', '/template-projects', 'projects', {}],
    ];
    it.each(cases)('%s returns pagination', async (name, path, key, args) => {
      api().get(path).query(true).reply(200, page(key));
      const r = await tools[name].handler(args);
      expect(r.isError).toBeUndefined();
      expect(r.structuredContent.items).toEqual([{ id: 1 }]);
      expect(r.structuredContent.pagination).toEqual({ total: 300, count: 100, page: 0, per_page: 100 });
    });
  });

  // ---------------------------------------------------------------- search
  describe('search_elasticsearch', () => {
    it('returns pagination and says how to load the next page', async () => {
      api().post('/search').reply(200, { total: 250, count: 100, page: 0, per_page: 100, data: { items: [{ id: 1 }] } });
      const r = await tools.search_elasticsearch.handler({ searchData: { search_query: 'xy' } });
      expect(r.structuredContent.pagination).toEqual({ total: 250, count: 100, page: 0, per_page: 100 });
      expect(r.content[0].text).toMatch(/searchData\.page = 1/);
    });
  });

  // ---------------------------------------------------------------- upload_file
  describe('upload_file filePath', () => {
    it('is refused on the HTTP/SSE transports (remote callers must not read server files)', async () => {
      process.env.FREELO_MCP_REMOTE = '1';
      try {
        const r = await tools.upload_file.handler({ filePath: '/etc/hosts' });
        expect(r.isError).toBe(true);
        expect(r.content[0].text).toMatch(/filePath is not available/);
      } finally {
        delete process.env.FREELO_MCP_REMOTE;
      }
    });

    it('refuses files in hidden folders or hidden files (~/.ssh, .env)', async () => {
      const os = await import('os');
      const path = await import('path');
      for (const bad of [path.join(os.homedir(), '.ssh', 'id_rsa'), path.join(os.homedir(), 'proj', '.env'), path.join(os.homedir(), '.aws', 'credentials')]) {
        const r = await tools.upload_file.handler({ filePath: bad });
        expect(r.isError).toBe(true);
        expect(r.content[0].text).toMatch(/hidden/);
      }
    });
  });

  // ---------------------------------------------------------------- download_file
  describe('download_file', () => {
    it('saves to savePath instead of returning the whole file as base64', async () => {
      const fs = await import('fs');
      const os = await import('os');
      const path = await import('path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freelo-dl-'));
      const target = path.join(dir, 'report.pdf');
      api().get(`/file/${UUID_A}`).reply(200, Buffer.from('PDFDATA'), { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="report.pdf"' });
      const r = await tools.download_file.handler({ fileUuid: UUID_A, savePath: target });
      expect(r.isError).toBeUndefined();
      expect(fs.readFileSync(target, 'utf8')).toBe('PDFDATA');
      expect(r.structuredContent).toEqual({ filename: 'report.pdf', contentType: 'application/pdf', savedTo: fs.realpathSync(target), size: 7 });
      fs.rmSync(dir, { recursive: true });
    });

    it('refuses savePath on the HTTP/SSE transports (remote callers must not write local files)', async () => {
      process.env.FREELO_MCP_REMOTE = '1';
      try {
        const r = await tools.download_file.handler({ fileUuid: UUID_A, savePath: '/tmp/freelo-remote-test.pdf' });
        expect(r.isError).toBe(true);
        expect(r.content[0].text).toMatch(/savePath/);
      } finally {
        delete process.env.FREELO_MCP_REMOTE;
      }
    });

    it('writes only into the download folders, never into home config or hidden dirs', async () => {
      const os = await import('os');
      const path = await import('path');
      for (const bad of [
        path.join(os.homedir(), 'Library', 'LaunchAgents', 'x.plist'),
        path.join(os.homedir(), '.ssh', 'authorized_keys'),
        path.join(os.homedir(), 'x.sh'),
        path.join(os.tmpdir(), '..', 'escape.pdf'),
        path.join(os.tmpdir(), '.hidden', 'x.pdf'),
        '/etc/x.conf',
      ]) {
        const r = await tools.download_file.handler({ fileUuid: UUID_A, savePath: bad });
        expect(r.isError).toBe(true);
        expect(r.content[0].text).toMatch(/savePath must be inside/);
      }
    });

    it('accepts FREELO_DOWNLOAD_DIR as the allowed folder', async () => {
      const fs = await import('fs');
      const os = await import('os');
      const path = await import('path');
      const dir = fs.mkdtempSync(path.join(os.homedir(), '.freelo-dl-test-'));
      process.env.FREELO_DOWNLOAD_DIR = dir;
      try {
        api().get(`/file/${UUID_A}`).reply(200, Buffer.from('X'));
        const r = await tools.download_file.handler({ fileUuid: UUID_A, savePath: path.join(dir, 'a.pdf') });
        expect(r.isError).toBeUndefined();
        const r2 = await tools.download_file.handler({ fileUuid: UUID_A, savePath: path.join(os.tmpdir(), 'b.pdf') });
        expect(r2.isError).toBe(true);
        expect(r2.content[0].text).toMatch(/savePath must be inside/);
      } finally {
        delete process.env.FREELO_DOWNLOAD_DIR;
        fs.rmSync(dir, { recursive: true });
      }
    });

    it('refuses a relative savePath and does not overwrite an existing file', async () => {
      expect(parse('download_file', { fileUuid: UUID_A, savePath: 'relative/x.pdf' }).success).toBe(false);
      const fs = await import('fs');
      const os = await import('os');
      const path = await import('path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freelo-dl-'));
      const target = path.join(dir, 'exists.pdf');
      fs.writeFileSync(target, 'OLD');
      api().get(`/file/${UUID_A}`).reply(200, Buffer.from('NEW'));
      const r = await tools.download_file.handler({ fileUuid: UUID_A, savePath: target });
      expect(r.isError).toBe(true);
      expect(fs.readFileSync(target, 'utf8')).toBe('OLD');
      fs.rmSync(dir, { recursive: true });
    });
  });

  // ---------------------------------------------------------------- id validation
  describe('IDs are validated, so a crafted ID cannot change the endpoint or become null', () => {
    it.each([
      ['edit_task', { taskId: '5/finish', taskData: { name: 'x' } }],
      ['get_task_details', { taskId: '5?x=1' }],
      ['start_time_tracking', { taskId: 'abc' }],
      ['create_tasklist_from_template', { templateProjectId: '1', templateTasklistId: '12x', projectId: '2' }],
      ['delete_project', { projectId: '' }],
      ['remove_workers', { projectId: '1', userIds: ['5a'] }],
      ['download_file', { fileUuid: '../../x' }],
      ['delete_enum_option', { enumUuid: 'nope' }],
    ])('%s rejects a malformed ID', (name, args) => {
      expect(parse(name, args).success).toBe(false);
    });

    it('accepts numeric IDs and UUIDs', () => {
      expect(parse('get_task_details', { taskId: '25368707' }).success).toBe(true);
      expect(parse('download_file', { fileUuid: UUID_A }).success).toBe(true);
    });
  });

  // ---------------------------------------------------------------- strict input
  describe('strict input validation', () => {
    it('rejects unknown top-level keys instead of silently dropping them', () => {
      // A filter sent without its `filters` wrapper used to return all work reports unfiltered.
      expect(parse('get_work_reports', { projects_ids: ['1'] }).success).toBe(false);
    });

    it('rejects unknown nested keys', () => {
      expect(parse('create_work_report', { taskId: '1', reportData: { minutes: 5, date: '2026-12-01', description: 'x' } }).success).toBe(false);
      expect(parse('edit_task', { taskId: '1', taskData: { priority_enum: 'h' } }).success).toBe(false);
    });

    it('still accepts valid input', () => {
      expect(parse('create_work_report', { taskId: '1', reportData: { minutes: 5, date: '2026-12-01', note: 'x' } }).success).toBe(true);
      expect(parse('get_work_reports', { filters: { projects_ids: ['1'] } }).success).toBe(true);
      expect(parse('get_work_reports', {}).success).toBe(true);
    });
  });

  // ---------------------------------------------------------------- annotations
  describe('annotations', () => {
    it('get_public_link is not read-only: the first call creates a public link', () => {
      expect(getAnnotations('get_public_link').readOnlyHint).toBe(false);
    });
    it('stop_time_tracking is not marked idempotent: a retry after a new timer started stops that one', () => {
      expect(getAnnotations('stop_time_tracking').idempotentHint).toBe(false);
    });
    it('download_file is not read-only: with savePath it writes to the local disk', () => {
      expect(getAnnotations('download_file').readOnlyHint).toBe(false);
    });
    it('mark_as_invoiced is destructive: it overwrites the attached external invoice link', () => {
      expect(getAnnotations('mark_as_invoiced').destructiveHint).toBe(true);
    });
  });
});
