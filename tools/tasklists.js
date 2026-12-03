/**
 * Tasklists Tools
 * Tools for managing tasklists in Freelo
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { formatPaginatedResponse } from '../utils/paginationHelper.js';
import { TasklistSchema, UserSchema, createArrayResponseSchema, pageSchema, idString } from '../utils/schemas.js';

export function registerTasklistsTools(server) {
  // Get project tasklists
  registerToolWithMetadata(
    server,
    'get_project_tasklists',
    'Fetches all tasklists within a project, 100 per page. Tasklists organize tasks into logical groups or phases (e.g., "To Do", "In Progress", "Done" or "Design", "Development", "Testing"). Essential for understanding project structure before creating or finding tasks. Use this after get_project_details to drill down into project organization.',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects, get_all_projects, or get_project_details.'),
      p: pageSchema
    },
    withErrorHandling('get_project_tasklists', async ({ projectId, p }) => {
      const apiClient = getApiClient();
      const params = { projects_ids: [projectId] };
      if (p !== undefined) params.p = p;
      const response = await apiClient.get('/all-tasklists', { params });
      return formatPaginatedResponse(response.data, formatResponse, 'p');
    }),
    {
      outputSchema: createArrayResponseSchema(TasklistSchema)
    }
  );

  // Create tasklist
  registerToolWithMetadata(
    server,
    'create_tasklist',
    'Creates a new tasklist (task group) within a project. Tasklists help organize tasks into phases, sprints, or categories. Common examples: "Backlog", "Sprint 1", "Design Phase", "Bug Fixes". Without position it is placed first. After creation, use create_task to add tasks. For creating from templates, use create_tasklist_from_template instead.',
    {
      projectId: idString.describe('Unique project identifier where tasklist will be created (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.'),
      tasklistData: z.object({
        name: z.string().describe('Tasklist name - clear and descriptive (e.g., "Sprint 1", "Design Phase")'),
        budget: z.number().nonnegative().optional().describe('Optional: Budget in the project currency (e.g., 1000 or 1250.50)'),
        position: z.number().int().positive().optional().describe('Optional: Position among the project\'s tasklists, 1 = first (default). Later tasklists shift down.')
      }).describe('Tasklist creation data')
    },
    withErrorHandling('create_tasklist', async ({ projectId, tasklistData }) => {
      const apiClient = getApiClient();
      const { name, budget, position } = tasklistData;
      const body = { name };
      // Budget is a string in hundredths ("100000" = 1000.00); position is called priority.
      if (budget !== undefined) body.budget = String(Math.round(budget * 100));
      if (position !== undefined) body.priority = position;
      const response = await apiClient.post(`/project/${projectId}/tasklists`, body);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TasklistSchema
    }
  );

  // Get tasklist details
  registerToolWithMetadata(
    server,
    'get_tasklist_details',
    'Fetches detailed information about a specific tasklist including name, description, color, workers, and settings. Use this after get_project_tasklists to understand tasklist configuration before creating tasks or managing workers. Essential for understanding tasklist structure and permissions.',
    {
      tasklistId: idString.describe('Unique tasklist identifier (numeric string, e.g., "12345"). Get from get_project_tasklists or get_all_projects.')
    },
    withErrorHandling('get_tasklist_details', async ({ tasklistId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/tasklist/${tasklistId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TasklistSchema
    }
  );

  // Get assignable workers
  registerToolWithMetadata(
    server,
    'get_assignable_workers',
    'Fetches the list of users who can be assigned to tasks in a specific tasklist. This considers project permissions and tasklist worker restrictions. Use this before creating or assigning tasks to ensure the assignee has access. Returns user details including names, IDs, and availability.',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.'),
      tasklistId: idString.describe('Unique tasklist identifier (numeric string, e.g., "12345"). Get from get_project_tasklists.')
    },
    withErrorHandling('get_assignable_workers', async ({ projectId, tasklistId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/project/${projectId}/tasklist/${tasklistId}/assignable-workers`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: createArrayResponseSchema(UserSchema)
    }
  );

  // Create tasklist from template
  registerToolWithMetadata(
    server,
    'create_tasklist_from_template',
    'Copies a tasklist with its tasks from a project template into a project. Much faster than creating tasklists manually when you have standardized workflows. Find template projects with get_template_projects and their tasklists with get_project_tasklists.',
    {
      templateProjectId: idString.describe('ID of the template project that contains the tasklist (numeric string, e.g., "197352"). Get from get_template_projects.'),
      templateTasklistId: idString.describe('ID of the tasklist to copy, inside that template project (numeric string, e.g., "12345").'),
      projectId: idString.describe('Unique identifier of target project where tasklist will be created (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.')
    },
    withErrorHandling('create_tasklist_from_template', async ({ templateProjectId, templateTasklistId, projectId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/tasklist/create-from-template/${templateProjectId}`, {
        tasklist_id: parseInt(templateTasklistId, 10),
        target_project_id: parseInt(projectId, 10)
      });
      return formatResponse(response.data);
    }),
    {
      outputSchema: TasklistSchema
    }
  );
}
