# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Freelo MCP Server is an unofficial community MCP (Model Context Protocol) server for the [Freelo](https://www.freelo.io/cs) Czech project management API. It exposes two servers:

1. **MCP Server** (`mcp-server.js`) — primary deliverable; uses stdio transport for AI assistant integration
2. **REST API Server** (`server.js`) — Express proxy to the Freelo API

## Commands

```bash
# Install dependencies
npm install

# Run MCP server (production)
npm run mcp

# Run MCP server (development, with auto-reload)
npm run mcp:dev

# Run REST API server
npm start          # production
npm run dev        # development with nodemon

# Tests
npm test                                        # all tests
npm test -- tests/mcp-tools-simple.test.js      # single test file
npm test -- --coverage                          # with coverage report
```

## Architecture

### MCP Server (`mcp-server.js`)
Entry point that initializes the MCP server and registers all tool categories. The `initializeMcpServer()` function is exported for testability; it only connects to stdio transport when run as main module. Version is read from `package.json`.

### Tool Modules (`tools/`)
Tools are organized by domain into 19 category files:

| File | Tools | Domain |
|------|-------|--------|
| `projects.js` | 12 | Projects CRUD, archive, templates |
| `tasks.js` | 21 | Tasks CRUD, finish/activate, time estimates, reminders |
| `tasklists.js` | 5 | Tasklists CRUD, assignable workers, templates |
| `subtasks.js` | 2 | Create/list subtasks |
| `comments.js` | 3 | Create/edit/list comments |
| `files.js` | 3 | List/upload/download files |
| `users.js` | 8 | Users, workers, invitations, out-of-office |
| `labels.js` | 8 | Task labels, project labels CRUD |
| `custom-fields.js` | 14 | Custom field types, values, enum options |
| `time-tracking.js` | 3 | Start/stop/edit time tracking |
| `work-reports.js` | 4 | Work reports CRUD |
| `invoices.js` | 5 | Invoices, reports, mark as invoiced |
| `notifications.js` | 3 | Notifications read/unread |
| `notes.js` | 4 | Notes CRUD |
| `events.js` | 1 | Activity events (audit log) |
| `filters.js` | 3 | Custom filters, tasks by filter |
| `pinned-items.js` | 3 | Pinned items CRUD |
| `states.js` | 1 | Task states |
| `search.js` | 1 | Elasticsearch full-text search |

Each tool follows the pattern:
```js
registerToolWithMetadata(server, 'tool_name', description, zodSchema, withErrorHandling('tool_name', async (args) => {
  const apiClient = getApiClient();
  const response = await apiClient.method('/endpoint', data);
  return formatResponse(response.data);
}), { outputSchema });
```

### Shared Utilities (`utils/`)
- `authHelper.js` — `getApiClient()` creates authenticated axios instance from env vars (eliminates auth boilerplate)
- `errorHandler.js` — `handleToolError()` + `withErrorHandling()` wrapper for standardized error handling
- `responseFormatter.js` — wraps API responses in MCP content format (arrays wrapped in `{ items: [...] }`)
- `schemas.js` — shared Zod schemas for input/output validation; every ID input uses `idString` (digits only) or `uuidString`, so a value like `"5/finish"` or `"abc"` fails validation instead of changing the endpoint or becoming `null` in `parseInt`
- `toolAnnotations.js` — behavioral hints (readOnly, destructive, idempotent) for each tool
- `registerToolWithMetadata.js` — registers tools with annotations and output schemas, and makes every input schema strict (`deepStrict`): unknown keys are a validation error instead of being silently dropped
- `paginationHelper.js` — `formatPaginatedResponse()` keeps `total/count/page/per_page` and tells the caller how to fetch the next page; use it for every list endpoint
- `apiClient.js` — axios client: second line of defence against path IDs that would change the endpoint (`?`, `#`, `..`; the first is `idString`/`uuidString` in `schemas.js`, which every ID parameter uses), 10 s timeout for reads (GET and `POST /search`), 30 s for writes, 5 min for file transfers (`FILE_TIMEOUT_MS`), logs errors without the request object (it carries the Basic auth header)
- `dateHelper.js` — `toPragueNaive()` for timestamps Freelo stores as naive Europe/Prague time
- `httpGuard.js` — HTTP/SSE transports listen on `127.0.0.1` unless `HOST` is set, accept only localhost `Host`/`Origin` while on localhost, require `Authorization: Bearer $MCP_AUTH_TOKEN` when that is set, and refuse a non-local `HOST` without a token (`MCP_ALLOW_UNAUTHENTICATED=1` overrides). They set `FREELO_MCP_REMOTE=1`, which disables `download_file` `savePath`. On stdio `savePath` is limited to `~/Downloads`, the temp folders or `FREELO_DOWNLOAD_DIR` (no hidden segments, no overwrite)

### REST API Server (`server.js`)
Express server with helmet, CORS, rate limiting. Routes are in `routes/`, business logic in `controllers/`. Exported for supertest-based testing.

### Testing
Tests use Jest (ESM mode with `NODE_OPTIONS=--experimental-vm-modules`) and `nock` to mock HTTP requests to `https://api.freelo.io/v1`. No real credentials needed.

- `tests/mcp-tools-simple.test.js` — 20 targeted tool tests
- `tests/mcp-tools.test.js` — 30 comprehensive tests including workflow scenarios
- `tests/test-helpers.js` — shared test utilities, nock setup, mock data
- `tests/mcp-tools-contract.test.js` — calls every tool with all parameters filled in and checks the captured request against `freelo-api.yaml` (endpoint, query and body keys, types, enums, required fields). Freelo ignores unknown keys, so this is what catches a misspelt parameter. A new tool needs no extra test here; add an `OVERRIDES` entry only when its schema forbids "everything filled in".
- `tests/mcp-tools-silent-bugs.test.js` — regressions for tools that reported success while Freelo ignored the request
- `tests/server-instructions.test.js` — `SERVER_INSTRUCTIONS` in `mcp-server.js` reach the client on initialize, cover the cross-tool rules and name only existing tools. Keep them short and in step with the quirks below; per-tool details belong in tool descriptions
- `tests/http-servers.test.js` — starts the HTTP and SSE servers as child processes: token, Host/Origin guard (before CORS), preflight, refusal to start on the network without a token, version and tool count
- Handlers called directly bypass zod. Validate input in tests with `tools[name].config.inputSchema.safeParse(...)` (it is a Zod schema, not a raw shape).
- `tests/<entity>.test.js` (REST proxy, supertest) fail with `require is not defined`; this predates the fork's changes.

Uses `jest.unstable_mockModule` for ESM-compatible mocking of `@modelcontextprotocol/sdk`.

## Authentication

Set these environment variables (via `.env` file or shell):
```
FREELO_EMAIL=your@email.com
FREELO_API_KEY=your_api_key
FREELO_USER_AGENT=freelo-mcp
```

## Known Issues

- `create_subtask` response: `id` is the subtask (taskcheck) ID, `task_id` is the subtask's own task ID, not the parent's. `get_task_details` on it returns `parent_task_id`.
- `edit_comment` strips attachments added through the API `files` array — Freelo API limitation (see #12). `create_comment`/`edit_comment` therefore send `fileUuids` as inline `<a data-freelo-uuid>` links in `content`; Freelo expands them to `<a data-freelo-file=...>` and they survive edits as long as the caller keeps that markup in the new content.

## Freelo API Quirks (verified on the live API, 2026-12-03)

`freelo-api.yaml` is the official spec (`https://api.freelo.io/docs/v1/freelo-api.yaml`, downloaded 2026-12-03) and the contract test runs against it. It is not always right. Verified behaviour:

- **Work report `cost`:** on create it is an **hourly rate** × 100 (Freelo stores rate × minutes / 60), on update it is the **total** × 100. Changing `minutes` does not recompute the price. The first create with `cost` for a worker without a project rate also saves it as their project rate. `create_work_report` exposes it as `hourlyRate` and warns when the stored price does not match.
- **`POST /task/{id}` silently drops unknown keys.** Priority must be sent as `priority_enum`, not `priority`.
- **Due dates are a pair:** sending `due_date` alone drops `due_date_end`. `null` clears the deadline.
- **Followers (`tracking_users`):** Freelo always adds the author on create and silently drops IDs without access. Check `tracking_users` in the response.
- **Pagination:** `p` and `page` are aliases, both start at 0, 100 items per page. `limit` is ignored.
- **Deleting a project is a soft delete:** its work reports stay visible in `GET /work-reports`. Delete test reports explicitly.
- **Task labels have no numeric id, only `uuid`.** `add-to-task` with `{id}` returns success and does nothing. By name, Freelo reuses a label only when name **and** color match (color defaults to grey), so `{name}` alone for an existing coloured label creates a grey duplicate. `add_labels_to_task` therefore resolves a name without color to the existing label's UUID. There is no API to delete a task label (`POST /task-labels/merge` can fold duplicates into one). `GET /task-labels/find-available` lists only labels used on tasks, so an unused label is invisible to the name lookup.
- **Task states:** 1 active, 2 archived, 3 template, 5 finished (no 4). `GET /all-tasks` accepts `state_id` 1 or 5 only; any other value is ignored and, like omitting it, returns tasks in every state.
- **0/1 flags:** `no_due_date` takes `1`, `true` is ignored (verified). The spec defines `finished_overdue` and `my_priorities` the same way.
- **Reminders** are personal (caller only) and `remind_at` is naive Europe/Prague time.
- **Pins** are links (`{link, title}`); a Freelo task URL becomes an internal task pin (`link: null`, title = task name).
- **`GET /issued-invoices`** filters with `projects_ids[]` and `date_range[date_from|date_to]`; `project_id`/`date_from` are ignored.

## Module System

The project uses ESM (`"type": "module"` in package.json). All imports use `.js` extensions. Jest runs with `NODE_OPTIONS=--experimental-vm-modules`.
