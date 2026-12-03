/**
 * Work Reports Tools
 * Tools for managing work reports (time entries) in Freelo
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { unwrapPaginatedResponse } from '../utils/paginationHelper.js';
import { WorkReportSchema, createArrayResponseSchema, pageSchema } from '../utils/schemas.js';

/**
 * Convert an amount in currency units (e.g., 87.5) to the Freelo wire format:
 * a string of hundredths (e.g., "8750"). Rounds away IEEE 754 artefacts
 * such as 1.15 * 100 === 114.99999999999999.
 */
const toFreeloAmount = (amount) => String(Math.round(amount * 100));

export function registerWorkReportsTools(server) {
  // Get work reports
  registerToolWithMetadata(
    server,
    'get_work_reports',
    'Fetches work reports with powerful filtering options. Work reports track time spent on tasks - essential for billing, productivity analysis, and project reporting. Supports filtering by projects, users, task labels, and date ranges. Use this for generating timesheets, analyzing team productivity, or preparing client invoices.',
    {
      filters: z.object({
        projects_ids: z.array(z.string()).optional().describe('Filter by project IDs (numeric strings, e.g., ["197352", "198000"]). Get from get_projects or get_all_projects.'),
        users_ids: z.array(z.string()).optional().describe('Filter by user IDs (numeric strings, e.g., ["12345", "67890"]). Get from get_users or get_project_workers.'),
        tasks_labels: z.array(z.string()).optional().describe('Filter by task label UUIDs (not names). Get label UUIDs from find_available_labels.'),
        date_reported_range: z.object({
          date_from: z.string().describe('Start date in format YYYY-MM-DD (e.g., "2025-10-01")'),
          date_to: z.string().describe('End date in format YYYY-MM-DD (e.g., "2025-10-31")')
        }).optional().describe('Filter by date range when work was reported. Essential for monthly/weekly reports.'),
        p: pageSchema
      }).optional().describe('Optional filters - combine multiple for precise queries')
    },
    withErrorHandling('get_work_reports', async ({ filters = {} }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get('/work-reports', { params: filters });
      const items = unwrapPaginatedResponse(response.data);
      const { total, count, page, per_page } = response.data ?? {};
      // Reports come newest first, 100 per page. Without the metadata the
      // caller cannot tell that older reports were left out, so pass it on.
      if (Array.isArray(items) && total !== undefined) {
        const result = formatResponse({ items, pagination: { total, count, page, per_page } });
        const hasNext = (page + 1) * per_page < total;
        result.content.unshift({
          type: 'text',
          text: `Found ${items.length} items (page ${page}, ${total} total, ${per_page} per page). `
            + (hasNext ? `More reports exist: call again with filters.p = ${page + 1}.\n\n` : 'This is the last page.\n\n')
        });
        return result;
      }
      return formatResponse(items);
    }),
    {
      outputSchema: createArrayResponseSchema(WorkReportSchema)
    }
  );

  // Create work report
  registerToolWithMetadata(
    server,
    'create_work_report',
    'Creates a new work report (time entry) for a specific task. Work reports track time spent on tasks for billing, productivity analysis, and project reporting. Use this after completing work on a task or at end of day for timesheet entry. For real-time tracking, use start_time_tracking instead.',
    {
      taskId: z.string().describe('Unique task identifier (numeric string, e.g., "12345"). Get from get_all_tasks, get_tasklist_tasks, or get_task_details.'),
      reportData: z.object({
        minutes: z.number().describe('Number of minutes worked (e.g., 120 for 2 hours, 30 for half hour). Will be converted to hours in reports.'),
        date: z.string().describe('Date of work in format YYYY-MM-DD (e.g., "2025-10-11"), or YYYY-MM-DD HH:MM (e.g., "2025-10-11 09:30") to also set the start time. Usually today\'s date or past date for retroactive entries.'),
        note: z.string().optional().describe('Optional: Note about work performed (e.g., "Fixed login bug", "Client meeting notes"). Useful for detailed billing and reporting.'),
        hourlyRate: z.number().nonnegative().optional().describe('Optional: Hourly rate in the project currency (e.g., 87.5). Freelo computes the price as rate x minutes / 60. Omit it to let Freelo use the worker\'s hourly rate in the project (price 0 when none is set; check hour_rate in get_project_workers). If the worker has no rate in the project yet, Freelo also saves this one as their project rate; an existing rate is not changed.')
      }).describe('Work report data')
    },
    withErrorHandling('create_work_report', async ({ taskId, reportData }) => {
      const apiClient = getApiClient();
      // Freelo expects `date_reported`, not `date`, on this endpoint. Sending
      // `date` is silently ignored: the API drops the unknown field and stamps
      // the entry with the current time, so every retroactive entry lands on
      // today (#17). Translate before send.
      const { date, hourlyRate, ...rest } = reportData;
      const payload = { ...rest, date_reported: date };
      // On create, Freelo treats `cost` as an hourly rate and multiplies it by
      // minutes / 60 (verified against the live API 2026-12-03: 90 min with
      // cost "13125" stored 19688). The OpenAPI spec calls it a total amount.
      if (hourlyRate !== undefined) {
        payload.cost = toFreeloAmount(hourlyRate);
      }
      const response = await apiClient.post(`/task/${taskId}/work-reports`, payload);
      const result = formatResponse(response.data);
      // The rate semantics above contradict the spec, so guard against Freelo
      // aligning the API with it: then the rate would be stored as the total.
      if (hourlyRate !== undefined) {
        const minutes = response.data?.minutes ?? reportData.minutes;
        const expected = Math.round(hourlyRate * 100 * minutes / 60);
        const stored = Number(response.data?.cost?.amount);
        if (Number.isFinite(stored) && Math.abs(stored - expected) > 1) {
          result.content.unshift({
            type: 'text',
            text: `WARNING: expected price ${(expected / 100).toFixed(2)} (hourlyRate x minutes / 60), Freelo stored ${(stored / 100).toFixed(2)}. `
              + `Fix it with update_work_report (workReportId ${response.data?.id}, cost ${(expected / 100).toFixed(2)}).\n\n`
          });
        }
      }
      return result;
    }),
    {
      outputSchema: WorkReportSchema
    }
  );

  // Update work report
  registerToolWithMetadata(
    server,
    'update_work_report',
    'Updates an existing work report. Use this to correct time entries, update descriptions, or change the date of logged work. Useful for fixing mistakes in timesheets or adding details to previously logged work. Get work report IDs from get_work_reports.',
    {
      workReportId: z.string().describe('Unique work report identifier (numeric string, e.g., "12345"). Get from get_work_reports response.'),
      reportData: z.object({
        minutes: z.number().optional().describe('Optional: Updated number of minutes worked (e.g., 120 for 2 hours)'),
        date: z.string().optional().describe('Optional: Updated date in format YYYY-MM-DD (e.g., "2025-10-11"), or YYYY-MM-DD HH:MM (e.g., "2025-10-11 09:30") to also set the start time'),
        note: z.string().optional().describe('Optional: Updated note about work performed'),
        cost: z.number().nonnegative().optional().describe('Optional: Total price of the report in the project currency (e.g., 262.5), not an hourly rate. Changing minutes does not recompute the price, so send cost as well when it should follow.')
      }).describe('Updated work report data - all fields optional, only provide what needs to change')
    },
    withErrorHandling('update_work_report', async ({ workReportId, reportData }) => {
      const apiClient = getApiClient();
      // Same `date` to `date_reported` mapping as create_work_report (#17).
      // Without it the date is silently ignored and the entry keeps its
      // original timestamp.
      const { date, cost, ...rest } = reportData;
      const payload = { ...rest };
      if (date !== undefined) {
        payload.date_reported = date;
      }
      // Unlike create, update stores `cost` as the total amount.
      if (cost !== undefined) {
        payload.cost = toFreeloAmount(cost);
      }
      const response = await apiClient.post(`/work-reports/${workReportId}`, payload);
      return formatResponse(response.data);
    }),
    {
      outputSchema: WorkReportSchema
    }
  );

  // Delete work report
  registerToolWithMetadata(
    server,
    'delete_work_report',
    'Permanently deletes a work report (time entry). WARNING: This action is irreversible! Use this to remove incorrect time entries or duplicate reports. Consider using update_work_report to fix mistakes instead of deleting. Get work report IDs from get_work_reports.',
    {
      workReportId: z.string().describe('Unique work report identifier to permanently delete (numeric string, e.g., "12345"). WARNING: This is irreversible! Get from get_work_reports response.')
    },
    withErrorHandling('delete_work_report', async ({ workReportId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/work-reports/${workReportId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: WorkReportSchema
    }
  );
}
