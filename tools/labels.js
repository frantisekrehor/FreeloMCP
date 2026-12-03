/**
 * Labels Tools
 * Tools for managing task labels in Freelo
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { unwrapPaginatedResponse } from '../utils/paginationHelper.js';
import { LabelSchema, TaskSchema, createArrayResponseSchema, idString } from '../utils/schemas.js';

// The only colors Freelo accepts for task labels (GET /task-label-colors).
export const TASK_LABEL_COLORS = ['#77787a', '#15acc0', '#367fee', '#10aa40', '#f2830b', '#ca3e99', '#9235e4', '#e9483a', '#ffffff', '#e3b51e'];
const taskLabelColor = z.enum(TASK_LABEL_COLORS).describe('Label color, one of: #77787a grey (default), #15acc0 aqua, #367fee blue, #10aa40 green, #f2830b orange, #ca3e99 pink, #9235e4 purple, #e9483a red, #ffffff white, #e3b51e yellow');

const labelRefsSchema = {
  taskId: idString.describe('Unique task identifier (numeric string, e.g., "12345"). Get from get_all_tasks or get_tasklist_tasks.'),
  labelUuids: z.array(z.string().uuid()).optional().describe('UUIDs of existing task labels (e.g., ["3fa85f64-5717-4562-b3fc-2c963f66afa6"]). Task labels have no numeric id. Get UUIDs from find_available_labels or from the task\'s labels in get_task_details.'),
  labelNames: z.array(z.object({
    name: z.string().min(1).describe('Label name'),
    color: taskLabelColor.optional()
  })).optional().describe('Labels by exact (case-sensitive) name. Without color: the one existing label with that name is used whatever its color, a new grey label is created when none exists, and an error lists the UUIDs when several labels share the name. With color: Freelo uses the label with that name and color, or creates it. The lookup only sees labels used on some task; to reuse an unused label pass its color or UUID.')
};
const labelRefsRefine = [(v) => (v.labelUuids?.length || 0) + (v.labelNames?.length || 0) > 0, { message: 'Provide at least one label in labelUuids or labelNames' }];
/**
 * Turn names into label refs for add-to-task. Freelo reuses a label only when
 * name AND color match (color defaults to grey), so {name} for an existing
 * aqua label would create a grey duplicate. A name without color is therefore
 * resolved to the UUID of the existing label first.
 */
async function resolveNamesForAdd(apiClient, labelNames) {
  const needLookup = labelNames.some((l) => !l.color);
  const available = needLookup
    ? unwrapPaginatedResponse((await apiClient.get('/task-labels/find-available')).data) || []
    : [];
  return labelNames.map(({ name, color }) => {
    if (color) return { name, color };
    const matches = available.filter((l) => l.name === name);
    if (matches.length === 1) return { uuid: matches[0].uuid };
    if (matches.length > 1) {
      throw new Error(`Several task labels are named "${name}": ${matches.map((m) => `${m.uuid} (${m.color})`).join(', ')}. Pass the one you mean in labelUuids, or give the color.`);
    }
    return { name };
  });
}


export function registerLabelsTools(server) {
  // Find available labels
  registerToolWithMetadata(
    server,
    'find_available_labels',
    'Lists labels you can use. By default returns task labels (tags on tasks, identified by UUID), optionally only those used in one project; use their UUIDs in add_labels_to_task, remove_labels_from_task and get_work_reports (tasks_labels), and their names in get_all_tasks (with_label). With type "project" it returns project labels instead (tags on projects, numeric id), used by edit_label, delete_label, add_label_to_project and remove_label_from_project.',
    {
      type: z.enum(['task', 'project']).optional().describe('Which labels to list: "task" (default) or "project"'),
      projectId: idString.optional().describe('Optional, task labels only: restrict to labels used in this project (numeric string, e.g., "197352"). Get from get_projects.')
    },
    withErrorHandling('find_available_labels', async ({ type = 'task', projectId }) => {
      const apiClient = getApiClient();
      if (type === 'project') {
        const response = await apiClient.get('/project-labels/find-available');
        return formatResponse(unwrapPaginatedResponse(response.data));
      }
      const params = projectId ? { project_id: parseInt(projectId, 10) } : {};
      const response = await apiClient.get('/task-labels/find-available', { params });
      return formatResponse(unwrapPaginatedResponse(response.data));
    }),
    {
      outputSchema: createArrayResponseSchema(LabelSchema)
    }
  );

  // Add labels to task
  registerToolWithMetadata(
    server,
    'add_labels_to_task',
    'Adds one or more labels to a task, keeping the labels it already has. Pass existing labels by UUID (labelUuids, from find_available_labels) and/or by exact name (labelNames: an existing label with that name is reused, a missing one is created). For removing labels, use remove_labels_from_task.',
    z.object(labelRefsSchema).refine(...labelRefsRefine),
    withErrorHandling('add_labels_to_task', async ({ taskId, labelUuids = [], labelNames = [] }) => {
      const apiClient = getApiClient();
      const requestBody = { labels: [...labelUuids.map((uuid) => ({ uuid })), ...await resolveNamesForAdd(apiClient, labelNames)] };
      const response = await apiClient.post(`/task-labels/add-to-task/${taskId}`, requestBody);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  // Remove labels from task
  registerToolWithMetadata(
    server,
    'remove_labels_from_task',
    'Removes one or more labels from a task, by UUID (labelUuids) and/or by exact name (labelNames, matched against the labels the task has; optional color narrows it). Names not on the task are reported in not_on_task. The label itself is not deleted. For adding labels, use add_labels_to_task.',
    z.object(labelRefsSchema).refine(...labelRefsRefine),
    withErrorHandling('remove_labels_from_task', async ({ taskId, labelUuids = [], labelNames = [] }) => {
      const apiClient = getApiClient();
      const uuids = [...labelUuids];
      const missing = [];
      if (labelNames.length > 0) {
        // Names are matched against the labels the task has now.
        const onTask = (await apiClient.get(`/task/${taskId}`)).data?.labels || [];
        for (const { name, color } of labelNames) {
          const hits = onTask.filter((l) => l.name === name && (!color || l.color === color));
          if (hits.length === 0) missing.push(name);
          hits.forEach((l) => uuids.push(l.uuid));
        }
      }
      if (uuids.length === 0) {
        return formatResponse({ result: 'nothing to remove', message: `Labels not on the task: ${missing.join(', ')}` });
      }
      const requestBody = { labels: [...new Set(uuids)].map((uuid) => ({ uuid })) };
      const response = await apiClient.post(`/task-labels/remove-from-task/${taskId}`, requestBody);
      if (missing.length === 0) return formatResponse(response.data);
      // Do not let a typo in one name disappear behind the success of the others.
      const result = formatResponse({ ...response.data, not_on_task: missing });
      result.content.unshift({ type: 'text', text: `Removed the matching labels. Labels not on the task: ${missing.join(', ')}\n\n` });
      return result;
    }),
    {
      outputSchema: TaskSchema
    }
  );

  // Edit project label
  registerToolWithMetadata(
    server,
    'edit_label',
    'Edits an existing project label (a tag on projects, not on tasks): name, color or visibility. Only the fields you pass change. Get project label IDs from find_available_labels with type "project".',
    {
      labelId: idString.describe('Unique project label identifier (numeric string, e.g., "12345"). Get from find_available_labels with type "project".'),
      labelData: z.object({
        name: z.string().optional().describe('New label name'),
        color: z.string().optional().describe('Label color in hex format from allowed set: #77787a, #15acc0, #367fee, #10aa40, #f2830b, #ca3e99, #9235e4, #e9483a, #ffffff, #e3b51e, #e8384f, #fd612c, #fda41a, #f4bd38, #a4c61a, #62d26f, #37a862, #159ddc, #4186e0, #7a6ff0, #aa62e3, #e362e3, #ea4e9d, #fc91ad, #8da3a6, #e9e9e9'),
        is_private: z.boolean().optional().describe('Whether label is private (visible only to you). Omit to keep the current visibility.')
      }).refine((d) => Object.keys(d).length > 0, { message: 'Provide at least one of name, color, is_private' }).describe('Fields to change')
    },
    withErrorHandling('edit_label', async ({ labelId, labelData }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/project-labels/${labelId}`, labelData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ result: z.string() })
    }
  );

  // Delete project label
  registerToolWithMetadata(
    server,
    'delete_label',
    'Deletes a project label (a tag on projects, not on tasks) permanently. The label is removed from all projects that have it. This cannot be undone. Get project label IDs from find_available_labels with type "project".',
    {
      labelId: idString.describe('Unique project label identifier (numeric string, e.g., "12345"). Get from find_available_labels with type "project".')
    },
    withErrorHandling('delete_label', async ({ labelId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/project-labels/${labelId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ result: z.string() })
    }
  );

  // Add label to project
  registerToolWithMetadata(
    server,
    'add_label_to_project',
    'Adds a project label (a tag on the project itself, not on its tasks) to a project. Pass the id of an existing project label, or a name to reuse or create one.',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects.'),
      labelData: z.object({
        name: z.string().optional().describe('Label name (when not passing id)'),
        color: z.string().optional().describe('Label color in hex format (e.g., "#FF0000")'),
        is_private: z.boolean().optional().describe('Whether label is private'),
        id: z.number().int().positive().optional().describe('ID of an existing project label to add. Get from find_available_labels with type "project".')
      }).refine((d) => d.id !== undefined || d.name, { message: 'Provide id or name' }).describe('Label data to add to the project')
    },
    withErrorHandling('add_label_to_project', async ({ projectId, labelData }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/project-labels/add-to-project/${projectId}`, labelData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ result: z.string() })
    }
  );

  // Remove label from project
  registerToolWithMetadata(
    server,
    'remove_label_from_project',
    'Removes a project label from a project. The label itself still exists. Get project label IDs from find_available_labels with type "project".',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects.'),
      labelData: z.object({
        id: z.number().int().positive().describe('ID of the project label to remove. Get from find_available_labels with type "project".'),
        name: z.string().optional().describe('Label name (for reference)'),
        color: z.string().optional().describe('Label color (for reference)')
      }).describe('Label data to remove from the project')
    },
    withErrorHandling('remove_label_from_project', async ({ projectId, labelData }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/project-labels/remove-from-project/${projectId}`, labelData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ result: z.string() })
    }
  );

  // Create task labels
  registerToolWithMetadata(
    server,
    'create_task_labels',
    'Creates a task label (tag) for categorizing tasks (e.g., "urgent", "bug"). Task labels are not tied to a project. Usually not needed: add_labels_to_task with labelNames creates missing labels on the fly. Use find_available_labels to see existing labels first.',
    {
      labelData: z.object({
        name: z.string().min(1).describe('Name of the label (e.g., "urgent", "bug", "feature", "design")'),
        color: taskLabelColor.optional()
      }).describe('Label data')
    },
    withErrorHandling('create_task_labels', async ({ labelData }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post('/task-labels', { labels: [labelData] });
      return formatResponse(response.data);
    }),
    {
      outputSchema: LabelSchema
    }
  );
}
