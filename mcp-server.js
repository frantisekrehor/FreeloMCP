/**
 * MCP Server for Freelo API
 * This server implements the Model Context Protocol for Freelo API integration
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import dotenv from 'dotenv';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Load environment variables
dotenv.config();

// Read version from package.json
const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf-8'));

// Validate environment variables
if (!process.env.FREELO_EMAIL || !process.env.FREELO_API_KEY || !process.env.FREELO_USER_AGENT) {
  console.error('Warning: Missing FREELO_EMAIL, FREELO_API_KEY, or FREELO_USER_AGENT environment variables. Tools will fail.');
}

// Import tool registrations
import { registerProjectsTools } from './tools/projects.js';
import { registerTasksTools } from './tools/tasks.js';
import { registerTasklistsTools } from './tools/tasklists.js';
import { registerSubtasksTools } from './tools/subtasks.js';
import { registerCommentsTools } from './tools/comments.js';
import { registerFilesTools } from './tools/files.js';
import { registerUsersTools } from './tools/users.js';
import { registerTimeTrackingTools } from './tools/time-tracking.js';
import { registerWorkReportsTools } from './tools/work-reports.js';
import { registerCustomFieldsTools } from './tools/custom-fields.js';
import { registerInvoicesTools } from './tools/invoices.js';
import { registerNotificationsTools } from './tools/notifications.js';
import { registerNotesTools } from './tools/notes.js';
import { registerEventsTools } from './tools/events.js';
import { registerFiltersTools } from './tools/filters.js';
import { registerLabelsTools } from './tools/labels.js';
import { registerPinnedItemsTools } from './tools/pinned-items.js';
import { registerStatesTools } from './tools/states.js';
import { registerSearchTools } from './tools/search.js';

/**
 * Rules that span many tools. The client puts them into the model's system
 * prompt; per-tool details stay in the tool descriptions.
 */
export const SERVER_INSTRUCTIONS = `Freelo project management (tasks, comments, work reports, files). Verified API behaviour:
- Input is strict: an unknown or misplaced parameter is an error. Fix the key named in the error, do not drop it.
- IDs are numeric strings ("25368707"); files, task labels and custom fields use UUIDs. Take them from earlier results.
- Comment, task description and note content is HTML, not markdown: <b>, <br>, <a href>. Attach files by uploading with upload_file and passing { uuid, name } in fileUuids of create_comment or edit_comment. When editing a comment, keep its existing <a data-freelo-file> links or the attachments disappear.
- Task labels are identified by UUID. add_labels_to_task and remove_labels_from_task also accept names; a name without a color reuses a label of that name already used on some task (otherwise a grey one is created), with a color Freelo reuses only a label with the same name and color.
- Task state_id: 1 active, 5 finished. get_all_tasks without state_id returns every state.
- Lists are paginated from page 0, 100 per page. The result has pagination and says which parameter loads the next page.
- Reminders take Prague local time ("2026-12-10 09:00"); a time with an offset is converted.
- Flags such as no_due_date only filter when true.
- Freelo URLs: https://app.freelo.io/task/{taskId}, https://app.freelo.io/tasklist/{tasklistId} (no project ID in the URL).
- create_work_report: in projects where Freelo does not compute the price, the returned cost is 0; set it with update_work_report (reportData.cost = total price in the project currency).`;

// Function to initialize the server and register tools
export function initializeMcpServer() {
  const server = new McpServer({
    name: 'freelo-mcp',
    version: pkg.version,
    description: 'MCP Server for Freelo API v1'
  }, {
    instructions: SERVER_INSTRUCTIONS
  });

  // Register all tool categories
  registerProjectsTools(server);
  registerTasksTools(server);
  registerTasklistsTools(server);
  registerSubtasksTools(server);
  registerCommentsTools(server);
  registerFilesTools(server);
  registerUsersTools(server);
  registerTimeTrackingTools(server);
  registerWorkReportsTools(server);
  registerCustomFieldsTools(server);
  registerInvoicesTools(server);
  registerNotificationsTools(server);
  registerNotesTools(server);
  registerEventsTools(server);
  registerFiltersTools(server);
  registerLabelsTools(server);
  registerPinnedItemsTools(server);
  registerStatesTools(server);
  registerSearchTools(server);

  return server;
}

// Function to start stdio server (for bin/npx usage)
/** Version and number of tools, for the HTTP/SSE banners and /health. */
export function serverInfo() {
  const server = initializeMcpServer();
  return { version: pkg.version, toolCount: Object.keys(server._registeredTools || {}).length };
}

export async function startStdioServer() {
  const serverInstance = initializeMcpServer();
  const transport = new StdioServerTransport();

  try {
    await serverInstance.connect(transport);
    // MCP komunikuje přes stdio - nepoužívat console.log()!
  } catch (error) {
    // Log pouze do stderr v případě kritické chyby
    console.error('Failed to start MCP server:', error);
    process.exit(1);
  }
}

// Auto-start only when run directly (not imported)
const isMainModule = process.argv[1] === fileURLToPath(import.meta.url);

if (isMainModule) {
  startStdioServer();
}
