/**
 * Tasks Tools
 * Handles all task-related operations
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { TaskSchema, TaskDetailedSchema, createArrayResponseSchema, trackingUsersIdsSchema, pageSchema, idString } from '../utils/schemas.js';
import { formatPaginatedResponse } from '../utils/paginationHelper.js';
import { toPragueNaive, isPragueDateTime } from '../utils/dateHelper.js';

export function registerTasksTools(server) {
  registerToolWithMetadata(
    server,
    'get_all_tasks',
    'Fetches all tasks across all projects with powerful filtering options. Supports 14 different filters including fulltext search, project/tasklist filtering, label filtering, date ranges, worker assignment, and pagination. This is the primary tool for finding tasks - essential for task management workflows. For tasks in a specific tasklist, use get_tasklist_tasks for simpler queries.',
    {
      filters: z.object({
        search_query: z.string().optional().describe('Fulltext search in task names (case insensitive, e.g., "bug fix" or "feature")'),
        state_id: z.union([z.literal(1), z.literal(5)]).optional().describe('Filter by task state: 1=active only, 5=finished only. Omit it to get tasks in every state (active and finished together). Other values are not supported by this endpoint.'),
        projects_ids: z.array(z.number()).optional().describe('Filter by project IDs (e.g., [197352, 198000]). Get from get_projects or get_all_projects.'),
        tasklists_ids: z.array(z.number()).optional().describe('Filter by tasklist IDs (e.g., [12345, 67890]). Get from get_project_tasklists.'),
        order_by: z.enum(['priority', 'name', 'date_add', 'date_edited_at']).optional().describe('Sort by: "priority" (task priority), "name" (alphabetically), "date_add" (creation date), "date_edited_at" (last modified)'),
        order: z.enum(['asc', 'desc']).optional().describe('Sort direction: "asc" (ascending/A-Z/oldest first) or "desc" (descending/Z-A/newest first)'),
        with_label: z.string().optional().describe('Include only tasks with this label name (case insensitive, e.g., "urgent", "bug"). Get labels from find_available_labels.'),
        without_label: z.string().optional().describe('Exclude tasks with this label name (case insensitive). Useful for filtering out specific categories.'),
        no_due_date: z.boolean().optional().describe('When true, returns only tasks without a due date. Useful for finding unscheduled work. false is the same as omitting it.'),
        due_date_range: z.object({
          date_from: z.string().describe('Start date in format YYYY-MM-DD or YYYY-MM-DD HH:MM:SS (e.g., "2025-10-01")'),
          date_to: z.string().describe('End date in format YYYY-MM-DD or YYYY-MM-DD HH:MM:SS (e.g., "2025-10-31")')
        }).optional().describe('Filter tasks with due dates within this range. Useful for deadline management.'),
        finished_overdue: z.boolean().optional().describe('When true, returns only tasks finished after their due date (late completions). Use with state_id 5. false is the same as omitting it.'),
        finished_date_range: z.object({
          date_from: z.string().describe('Start date in format YYYY-MM-DD or YYYY-MM-DD HH:MM:SS'),
          date_to: z.string().describe('End date in format YYYY-MM-DD or YYYY-MM-DD HH:MM:SS')
        }).optional().describe('Filter by completion date range. Essential for reporting and retrospectives.'),
        worker_id: z.number().optional().describe('Filter by assigned worker ID (numeric, e.g., 12345). Get worker IDs from get_project_workers or get_users.'),
        p: pageSchema.describe('Page number, starts at 0, 100 tasks per page. The response says whether more pages exist.')
      }).optional().describe('Optional filters - combine multiple for precise queries')
    },
    withErrorHandling('get_all_tasks', async ({ filters = {} }) => {
      const apiClient = getApiClient();
      // The API takes these flags as 0/1 and ignores "true"; false means "no filter".
      const params = { ...filters };
      for (const flag of ['no_due_date', 'finished_overdue']) {
        if (params[flag]) params[flag] = 1;
        else delete params[flag];
      }
      const response = await apiClient.get('/all-tasks', { params });
      return formatPaginatedResponse(response.data, formatResponse, 'filters.p');
    }),
    {
      outputSchema: createArrayResponseSchema(TaskSchema)
    }
  );

  registerToolWithMetadata(
    server,
    'get_tasklist_tasks',
    'Fetches tasks from a specific tasklist within a project. Simpler than get_all_tasks when you already know the project and tasklist. Returns tasks sorted by priority by default. Use this when drilling down from project → tasklist → tasks hierarchy. For cross-project task searches or complex filtering, use get_all_tasks instead.',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.'),
      tasklistId: idString.describe('Unique tasklist identifier (numeric string, e.g., "12345"). Get from get_project_tasklists or get_tasklist_details.'),
      orderBy: z.enum(['priority', 'name', 'date_add', 'date_edited_at']).optional().describe('Sort by: "priority" (default, highest first), "name" (alphabetically), "date_add" (creation date), or "date_edited_at" (last modified)'),
      order: z.enum(['asc', 'desc']).optional().describe('Sort direction: "asc" (ascending/A-Z/oldest first) or "desc" (descending/Z-A/newest first). Default: "asc"')
    },
    withErrorHandling('get_tasklist_tasks', async ({ projectId, tasklistId, orderBy = 'priority', order = 'asc' }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/project/${projectId}/tasklist/${tasklistId}/tasks`, {
        params: {
          order_by: orderBy,
          order: order
        }
      });
      return formatResponse(response.data);
    }),
    {
      outputSchema: createArrayResponseSchema(TaskSchema)
    }
  );

  registerToolWithMetadata(
    server,
    'create_task',
    'Creates a new task in a specific tasklist within a project. The task is created in active state by default. You can optionally assign it to a worker, set a due date, and add a description. After creation, use edit_task for modifications, or create_subtask to add subtasks. For creating from templates, use create_task_from_template instead.',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.'),
      tasklistId: idString.describe('Unique tasklist identifier where the task will be created (numeric string, e.g., "12345"). Get from get_project_tasklists.'),
      taskData: z.object({
        name: z.string().describe('Task name - clear and descriptive title (required, e.g., "Fix login bug" or "Design homepage mockup")'),
        description: z.string().optional().describe('Optional: Detailed task description as HTML (Freelo does not render markdown). Use for context, requirements, or acceptance criteria.'),
        worker: z.number().optional().describe('Optional: User ID to assign the task to (numeric, e.g., 12345). Get from get_project_workers. Leave empty for unassigned.'),
        dueDate: z.string().optional().describe('Optional: Due date in format YYYY-MM-DD or YYYY-MM-DD HH:MM:SS (e.g., "2025-10-15" or "2025-10-15 17:00:00")'),
        trackingUsersIds: trackingUsersIdsSchema.optional().describe('Optional: User IDs of followers (tracking users). Freelo adds the author as a follower anyway. Get IDs from get_project_workers. IDs without access to the tasklist are silently dropped, so check tracking_users in the response.')
      }).describe('Task creation data')
    },
    withErrorHandling('create_task', async ({ projectId, tasklistId, taskData }) => {
      const apiClient = getApiClient();

      const { trackingUsersIds, ...taskFields } = taskData;
      const apiData = { ...taskFields };
      if (trackingUsersIds !== undefined) {
        apiData.tracking_users_ids = trackingUsersIds;
      }
      if (taskData.description) {
        apiData.comment = { content: taskData.description };
        delete apiData.description;
      }
      if (taskData.dueDate) {
        apiData.due_date = taskData.dueDate;
        delete apiData.dueDate;
      }

      const response = await apiClient.post(`/project/${projectId}/tasklist/${tasklistId}/tasks`, apiData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'get_task_details',
    'Fetches complete details about a specific task including name, description, assignees, due date, priority, status, labels, custom fields, and metadata. Use this after finding tasks with get_all_tasks or get_tasklist_tasks to get full information before editing or taking action. Essential for understanding task context.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Get from get_all_tasks, get_tasklist_tasks, or after create_task.')
    },
    withErrorHandling('get_task_details', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/task/${taskId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskDetailedSchema
    }
  );

  registerToolWithMetadata(
    server,
    'edit_task',
    'Updates an existing task with new information. You can modify any combination of name, assignment, due date (or range), priority, or followers (tracking users). All fields are optional - only provide the fields you want to change. Get task details with get_task_details first to see current values (followers are in tracking_users). To update task description, use update_task_description.',
    {
      taskId: idString.describe('Unique task identifier to update (numeric string, e.g., "25368707"). Get from get_all_tasks or get_task_details.'),
      taskData: z.object({
        name: z.string().optional().describe('Optional: New task name/title'),
        worker: z.number().int().positive().nullable().optional().describe('Optional: User ID to assign task to (numeric). Get from get_project_workers. null removes the assignee.'),
        dueDate: z.string().min(1).nullable().optional().describe('Optional: New due date (start of the range) in format YYYY-MM-DD or YYYY-MM-DD HH:MM:SS. null removes the deadline. Freelo replaces start and end as a pair: sending only dueDate drops an existing range end, so send dueDateEnd too to keep a range.'),
        dueDateEnd: z.string().min(1).nullable().optional().describe('Optional: End of a due date range, same format as dueDate. Send together with dueDate; sent alone it becomes a single-day deadline on that date.'),
        priority: z.enum(['h', 'm', 'l']).optional().nullable().describe('Priority: h=high, m=medium, l=low, null=clear priority'),
        addTrackingUsersIds: trackingUsersIdsSchema.optional().describe('Optional: User IDs to add as followers (tracking users), keeping the current followers. Get IDs from get_project_workers. Freelo silently drops IDs without access to the task, so check tracking_users in the response.'),
        removeTrackingUsersIds: trackingUsersIdsSchema.optional().describe('Optional: User IDs to remove from followers, keeping the rest.'),
        trackingUsersIds: trackingUsersIdsSchema.optional().describe('Optional: Replaces the whole follower set ([] removes all followers). Cannot be combined with addTrackingUsersIds or removeTrackingUsersIds.')
      }).refine(
        (data) => data.trackingUsersIds === undefined || (data.addTrackingUsersIds === undefined && data.removeTrackingUsersIds === undefined),
        { message: 'Use either trackingUsersIds (replace) or addTrackingUsersIds/removeTrackingUsersIds, not both', path: ['trackingUsersIds'] }
      ).describe('Task update data - only include fields to change')
    },
    withErrorHandling('edit_task', async ({ taskId, taskData }) => {
      const apiClient = getApiClient();
      const { dueDate, dueDateEnd, priority, addTrackingUsersIds, removeTrackingUsersIds, trackingUsersIds, ...rest } = taskData;
      const apiData = { ...rest };
      if (dueDate !== undefined) {
        apiData.due_date = dueDate;
      }
      if (dueDateEnd !== undefined) {
        apiData.due_date_end = dueDateEnd;
      }
      // The API only accepts `priority_enum`. Any other key is silently
      // dropped by its whitelist, so sending `priority` never changed anything.
      if (priority !== undefined) {
        apiData.priority_enum = priority;
      }
      if (addTrackingUsersIds !== undefined) {
        apiData.add_tracking_users_ids = addTrackingUsersIds;
      }
      if (removeTrackingUsersIds !== undefined) {
        apiData.remove_tracking_users_ids = removeTrackingUsersIds;
      }
      if (trackingUsersIds !== undefined) {
        apiData.tracking_users_ids = trackingUsersIds;
      }
      const response = await apiClient.post(`/task/${taskId}`, apiData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'delete_task',
    'Permanently deletes a task from Freelo. WARNING: This is irreversible! All task data including description, comments, attachments, subtasks, and history will be lost. Consider using finish_task instead to mark tasks as complete while preserving history. Only use when you are absolutely certain the task should be removed.',
    {
      taskId: idString.describe('Unique task identifier to permanently delete (numeric string, e.g., "25368707"). WARNING: This is irreversible! Get from get_all_tasks or get_task_details.')
    },
    withErrorHandling('delete_task', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/task/${taskId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'finish_task',
    'Marks a task as finished/completed. The task will be moved to finished state, preserving all data and history. Finished tasks can be reactivated later with activate_task if needed. This is the standard way to complete tasks - much safer than delete_task. Essential for task workflow completion.',
    {
      taskId: idString.describe('Unique task identifier to mark as finished (numeric string, e.g., "25368707"). Get from get_all_tasks or get_tasklist_tasks.')
    },
    withErrorHandling('finish_task', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/task/${taskId}/finish`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'activate_task',
    'Reactivates a finished task, moving it back to active state. Use this when a completed task needs to be reopened or when work needs to continue. The task will become visible in active task lists again. Get finished tasks with get_finished_tasks or filter get_all_tasks with state_id=5.',
    {
      taskId: idString.describe('Unique task identifier to reactivate (numeric string, e.g., "25368707"). Must be a finished task - get from get_finished_tasks.')
    },
    withErrorHandling('activate_task', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/task/${taskId}/activate`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'get_finished_tasks',
    'Fetches completed/finished tasks from a specific tasklist. Returns tasks that have been marked as done with finish_task. Useful for reviewing completed work, generating reports, or finding tasks to reactivate. Optionally filter results with fulltext search. For finished tasks across all projects, use get_all_tasks with state_id=5 instead.',
    {
      tasklistId: idString.describe('Unique tasklist identifier (numeric string, e.g., "12345"). Get from get_project_tasklists.'),
      search_query: z.string().optional().describe('Optional: Fulltext search query to filter finished task names (case insensitive, e.g., "bug fix")'),
      p: pageSchema
    },
    withErrorHandling('get_finished_tasks', async ({ tasklistId, search_query, p }) => {
      const apiClient = getApiClient();
      const params = {};
      if (search_query) params.search_query = search_query;
      if (p !== undefined) params.p = p;
      const response = await apiClient.get(`/tasklist/${tasklistId}/finished-tasks`, { params });
      return formatPaginatedResponse(response.data, formatResponse, 'p');
    }),
    {
      outputSchema: createArrayResponseSchema(TaskSchema)
    }
  );

  registerToolWithMetadata(
    server,
    'move_task',
    'Moves a task from its current tasklist to a different tasklist. The target tasklist can be in the same project or a different project. Task data, comments, attachments, and history are preserved. Use this for reorganizing work or transferring tasks between project phases. The task ID remains the same after moving.',
    {
      taskId: idString.describe('Unique task identifier to move (numeric string, e.g., "25368707"). Get from get_all_tasks or get_tasklist_tasks.'),
      targetTasklistId: idString.describe('Unique identifier of destination tasklist (numeric string, e.g., "12345"). Can be in same or different project. Get from get_project_tasklists.')
    },
    withErrorHandling('move_task', async ({ taskId, targetTasklistId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/task/${taskId}/move/${targetTasklistId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'get_task_description',
    'Fetches only the description content of a task. More lightweight than get_task_details when you only need the description text. Useful for reading task details without fetching full task metadata. Descriptions can contain plain text or markdown formatting with requirements, acceptance criteria, or notes.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Get from get_all_tasks or get_task_details.')
    },
    withErrorHandling('get_task_description', async ({ taskId }) => {
      const apiClient = getApiClient();
      try {
        const response = await apiClient.get(`/task/${taskId}/description`);
        return formatResponse(response.data);
      } catch (error) {
        if (error.response?.status === 404) {
          return formatResponse({ content: '' });
        }
        throw error;
      }
    }),
    {
      outputSchema: TaskDetailedSchema
    }
  );

  registerToolWithMetadata(
    server,
    'update_task_description',
    'Updates only the description of a task without affecting other task properties. More efficient than edit_task when only changing the description. Content is HTML; Freelo does not render markdown. Use this to add context, requirements, acceptance criteria, or technical notes. Previous description is replaced completely.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Get from get_all_tasks or get_task_details.'),
      description: z.string().describe('New description content as HTML (Freelo does not render markdown). Replaces existing description completely. Use empty string to clear description.')
    },
    withErrorHandling('update_task_description', async ({ taskId, description }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/task/${taskId}/description`, { content: description });
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskDetailedSchema
    }
  );

  registerToolWithMetadata(
    server,
    'create_task_reminder',
    'Sets a personal reminder on a task: Freelo notifies you (the API user only, not other people) at the given time. Calling it again on the same task replaces your existing reminder. Delete with delete_task_reminder.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Get from get_all_tasks or get_task_details.'),
      reminderData: z.object({
        date: z.string().refine(isPragueDateTime, { message: 'Use "YYYY-MM-DD HH:MM" (Prague time) or ISO 8601 with an offset' })
          .describe('When to remind: Prague local time "YYYY-MM-DD HH:MM" (e.g., "2025-10-15 14:00"), or ISO 8601 with an offset (e.g., "2025-10-15T12:00:00Z"), which is converted to Prague time.')
      }).describe('Reminder configuration data')
    },
    withErrorHandling('create_task_reminder', async ({ taskId, reminderData }) => {
      const apiClient = getApiClient();
      const apiData = { remind_at: toPragueNaive(reminderData.date) };
      const response = await apiClient.post(`/task/${taskId}/reminder`, apiData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'delete_task_reminder',
    'Removes an existing reminder from a task. Use this to cancel scheduled reminders that are no longer needed or were set incorrectly. The task itself is not affected - only the reminder is removed. Users will no longer receive the scheduled notification.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Must have an existing reminder. Get from get_all_tasks or get_task_details.')
    },
    withErrorHandling('delete_task_reminder', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/task/${taskId}/reminder`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'get_public_link',
    'Returns the public sharing link for a task and CREATES it if the task has none yet, so calling it makes the task publicly viewable. Anyone with the link can view the task without logging into Freelo. The link stays active until deleted with delete_public_link. Do not call it just to check whether a link exists.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Get from get_all_tasks or get_task_details. A public link will be generated if none exists.')
    },
    withErrorHandling('get_public_link', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/public-link/task/${taskId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ url: z.string().url() })
    }
  );

  registerToolWithMetadata(
    server,
    'delete_public_link',
    'Removes the public sharing link for a task. After deletion, the previous link URL will no longer work and task details will no longer be accessible without authentication. Use this when you no longer want to share the task publicly or when project information becomes confidential. The task itself is not deleted.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Must have an existing public link. Get from get_all_tasks or after get_public_link.')
    },
    withErrorHandling('delete_public_link', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/public-link/task/${taskId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ success: z.boolean() })
    }
  );

  registerToolWithMetadata(
    server,
    'create_task_from_template',
    'Copies a task (with subtasks) from a project template into a tasklist. Find template projects with get_template_projects and their tasks with get_project_tasklists + get_tasklist_tasks. There is no idempotency key: if the call fails after the copy, a retry creates a second task, so check the target tasklist first. After creation, you can modify the task with edit_task.',
    {
      templateProjectId: idString.describe('ID of the template project that contains the task (numeric string, e.g., "197352"). Get from get_template_projects.'),
      templateTaskId: idString.describe('ID of the task to copy, inside that template project (numeric string, e.g., "25368707").'),
      projectId: idString.describe('Unique identifier of target project where task will be created (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.'),
      tasklistId: idString.describe('Unique identifier of target tasklist where task will be created (numeric string, e.g., "12345"). Get from get_project_tasklists.')
    },
    withErrorHandling('create_task_from_template', async ({ templateProjectId, templateTaskId, projectId, tasklistId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/task/create-from-template/${templateProjectId}`, {
        task_id: parseInt(templateTaskId, 10),
        target_project_id: parseInt(projectId, 10),
        target_tasklist_id: parseInt(tasklistId, 10)
      });
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'set_total_time_estimate',
    'Sets the total estimated time for completing a task in minutes. This is a PREMIUM FEATURE and may require a paid Freelo plan (returns 402 Payment Required on free plans). Estimates help with project planning, resource allocation, and deadline forecasting. Use set_user_time_estimate for per-user estimates instead. Delete with delete_total_time_estimate.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Get from get_all_tasks or get_task_details.'),
      minutes: z.number().describe('Total estimated time in minutes (e.g., 60 for 1 hour, 480 for 8 hours, 120 for 2 hours). Must be positive number.')
    },
    withErrorHandling('set_total_time_estimate', async ({ taskId, minutes }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/task/${taskId}/total-time-estimate`, { minutes });
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'delete_total_time_estimate',
    'Removes the total time estimate from a task. This is a PREMIUM FEATURE (may return 402 Payment Required on free plans). Use this when estimates are no longer needed or were set incorrectly. The task itself is not affected. Time tracking history is preserved.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Must have an existing total time estimate. Get from get_all_tasks or get_task_details.')
    },
    withErrorHandling('delete_total_time_estimate', async ({ taskId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/task/${taskId}/total-time-estimate`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'set_user_time_estimate',
    'Sets a time estimate for a specific user on a task. This is a PREMIUM FEATURE (may return 402 Payment Required on free plans). Useful for collaborative tasks where different team members contribute different amounts of time. Each user can have their own estimate. Use set_total_time_estimate for overall task estimate instead. Delete with delete_user_time_estimate.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Get from get_all_tasks or get_task_details.'),
      userId: idString.describe('Unique user identifier (numeric string, e.g., "12345"). User should be assigned to task or project. Get from get_project_workers.'),
      minutes: z.number().describe('Estimated time for this specific user in minutes (e.g., 120 for 2 hours, 60 for 1 hour). Must be positive number.')
    },
    withErrorHandling('set_user_time_estimate', async ({ taskId, userId, minutes }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/task/${taskId}/users-time-estimates/${userId}`, { minutes });
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );

  registerToolWithMetadata(
    server,
    'delete_user_time_estimate',
    'Removes a user-specific time estimate from a task. This is a PREMIUM FEATURE (may return 402 Payment Required on free plans). Use this when a user\'s estimate is no longer needed or was set incorrectly. Other users\' estimates and the task itself are not affected.',
    {
      taskId: idString.describe('Unique task identifier (numeric string, e.g., "25368707"). Must have an existing user time estimate. Get from get_all_tasks or get_task_details.'),
      userId: idString.describe('Unique user identifier (numeric string, e.g., "12345"). Must have an existing time estimate on this task. Get from get_project_workers.')
    },
    withErrorHandling('delete_user_time_estimate', async ({ taskId, userId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/task/${taskId}/users-time-estimates/${userId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: TaskSchema
    }
  );
}
