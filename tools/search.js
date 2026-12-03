/**
 * Search Tools
 * Handles all search-related operations
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { formatPaginatedResponse } from '../utils/paginationHelper.js';
import { createArrayResponseSchema, SearchResultSchema } from '../utils/schemas.js';

const SEARCH_STATES = ['active', 'archived', 'finished', 'template', 'not_template', 'archived_finished', 'archived_unfinished'];
const SEARCH_ENTITY_TYPES = ['task', 'subtask', 'taskcheck', 'project', 'tasklist', 'file', 'comment'];

export function registerSearchTools(server) {
  registerToolWithMetadata(
    server,
    'search_elasticsearch',
    'Performs powerful full-text search across Freelo using Elasticsearch. Searches through tasks, subtasks, projects, tasklists, files, and comments with advanced filtering options. Essential for finding content when you don\'t know the exact location. Supports filtering by projects, tasklists, authors, workers, states, entity types, and pagination. Much more powerful than get_all_tasks search_query for cross-entity searches.',
    {
      searchData: z.object({
        search_query: z.string().min(2).max(200).describe('Search query text (e.g., "urgent bug", "client meeting", "API documentation"). Searches across names, descriptions, and content.'),
        projects_ids: z.array(z.number()).optional().describe('Filter by project IDs (numeric array, e.g., [197352, 198000]). Get from get_projects or get_all_projects.'),
        tasklists_ids: z.array(z.number()).optional().describe('Filter by tasklist IDs (numeric array, e.g., [12345, 67890]). Get from get_project_tasklists.'),
        tasks_ids: z.array(z.number()).optional().describe('Filter within specific task IDs (numeric array, e.g., [12345, 67890]). Useful for searching task content and subtasks.'),
        authors_ids: z.array(z.number()).optional().describe('Filter by author/creator user IDs (numeric array, e.g., [12345, 67890]). Get from get_users or get_project_workers.'),
        workers_ids: z.array(z.number()).optional().describe('Filter by assigned worker user IDs (numeric array, e.g., [12345, 67890]). Get from get_users or get_project_workers.'),
        state_ids: z.array(z.enum(SEARCH_STATES)).optional().describe('Lifecycle states to include. Default is ["active"] only, so finished or archived items are NOT found unless listed here (e.g., ["active", "finished"]).'),
        entity_type: z.enum(SEARCH_ENTITY_TYPES).optional().describe('Narrow to one type: "task", "subtask", "taskcheck" (checklist item), "project", "tasklist", "file", or "comment". Omit to search all types.'),
        exclude_entity_types: z.array(z.enum(SEARCH_ENTITY_TYPES)).optional().describe('Exclude these types (same values as entity_type)'),
        is_subtask: z.boolean().optional().describe('When true, only subtasks, checklist items and their comments'),
        due_date: z.object({
          date_from: z.string().optional().describe('YYYY-MM-DD'),
          date_to: z.string().optional().describe('YYYY-MM-DD')
        }).refine((d) => d.date_from || d.date_to, { message: 'Provide date_from or date_to' }).optional().describe('Due date range (tasks and subtasks)'),
        sort: z.object({
          order_by: z.literal('last_updated'),
          order: z.enum(['asc', 'desc']).optional()
        }).optional().describe('Sort by last update; omit for relevance order'),
        page: z.number().optional().describe('Page number for pagination, starts at 0 (default: 0). Use for loading more results.'),
        limit: z.number().optional().describe('Maximum results per page (default: 100). Control response size and performance.')
      }).describe('Search data with query and filters')
    },
    withErrorHandling('search_elasticsearch', async ({ searchData }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post('/search', searchData);
      return formatPaginatedResponse(response.data, formatResponse, 'searchData.page');
    }),
    {
      outputSchema: createArrayResponseSchema(SearchResultSchema)
    }
  );
}
