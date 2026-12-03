/**
 * Time Tracking Tools
 * Tools for starting, stopping, and editing time tracking sessions in Freelo
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { WorkReportSchema, idString } from '../utils/schemas.js';

export function registerTimeTrackingTools(server) {
  // Start time tracking
  registerToolWithMetadata(
    server,
    'start_time_tracking',
    'Starts real-time time tracking for a task or general work. Creates an active timer that runs until stopped with stop_time_tracking. Use this for live time tracking during work - when stopped, it automatically creates a work report. For manual time entry after work is done, use create_work_report instead.',
    {
      taskId: idString.optional().describe('Optional: Task ID to track time for (numeric string, e.g., "12345"). If not provided, tracks general work time. Get from get_all_tasks or get_tasklist_tasks.'),
      note: z.string().optional().describe('Optional: Note for the work report created when the timer stops (e.g., "Client call")')
    },
    withErrorHandling('start_time_tracking', async ({ taskId, note }) => {
      const apiClient = getApiClient();
      const body = {};
      if (taskId) body.task_id = parseInt(taskId, 10);
      if (note !== undefined) body.note = note;
      const response = await apiClient.post('/timetracking/start', body);
      return formatResponse(response.data);
    }),
    {
      outputSchema: WorkReportSchema
    }
  );

  // Stop time tracking
  registerToolWithMetadata(
    server,
    'stop_time_tracking',
    'Stops the currently active time tracking session. Calculates elapsed time since start_time_tracking was called and automatically creates a work report with the tracked time. Use this when finishing work on a task. If no timer is running, this will return an error.',
    {},
    withErrorHandling('stop_time_tracking', async () => {
      const apiClient = getApiClient();
      const response = await apiClient.post('/timetracking/stop');
      return formatResponse(response.data);
    }),
    {
      outputSchema: WorkReportSchema
    }
  );

  // Edit time tracking
  registerToolWithMetadata(
    server,
    'edit_time_tracking',
    'Edits the currently active time tracking session: switch the task, change the note, or change the date the work is reported on, while the timer is still running. Only works with an active timer.',
    {
      trackingData: z.object({
        taskId: idString.optional().describe('Optional: New task ID to track time for (numeric string, e.g., "12345"). Use to switch task while timer runs.'),
        note: z.string().optional().describe('Optional: Note for the work report created when the timer stops (e.g., "Working on feature X")'),
        dateReported: z.string().optional().describe('Optional: Date the work is reported on, YYYY-MM-DD')
      }).refine((d) => Object.keys(d).length > 0, { message: 'Provide at least one of taskId, note, dateReported' }).describe('Data to edit in current time tracking')
    },
    withErrorHandling('edit_time_tracking', async ({ trackingData }) => {
      const apiClient = getApiClient();
      const { taskId, note, dateReported } = trackingData;
      const body = {};
      if (taskId !== undefined) body.task_id = parseInt(taskId, 10);
      if (note !== undefined) body.note = note;
      if (dateReported !== undefined) body.date_reported = dateReported;
      const response = await apiClient.post('/timetracking/edit', body);
      return formatResponse(response.data);
    }),
    {
      outputSchema: WorkReportSchema
    }
  );
}
