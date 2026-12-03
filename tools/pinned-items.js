/**
 * PinnedItems Tools
 * Handles pinned item operations
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { createArrayResponseSchema, idString } from '../utils/schemas.js';

export function registerPinnedItemsTools(server) {
  registerToolWithMetadata(
    server,
    'get_pinned_items',
    'Fetches all pinned items in a project. Pinned items are shortcuts to important tasks, notes, or files displayed prominently for quick access. Use this to see what team members have pinned as important or frequently accessed. Essential for understanding project priorities.',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.')
    },
    withErrorHandling('get_pinned_items', async ({ projectId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/project/${projectId}/pinned-items`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: createArrayResponseSchema(z.object({ id: z.number(), link: z.string().optional(), title: z.string().nullable().optional() }))
    }
  );

  registerToolWithMetadata(
    server,
    'pin_item',
    'Pins a link to the top of a project for quick access by all members. Pass a URL (link, e.g. a spec document or a Freelo note or file URL) or a taskId to pin that task. Freelo stores pins as links with an optional title.',
    {
      projectId: idString.describe('Unique project identifier (numeric string, e.g., "197352"). Get from get_projects or get_all_projects.'),
      itemData: z.object({
        link: z.string().url().optional().describe('URL to pin (e.g., "https://docs.example.com/spec")'),
        taskId: idString.optional().describe('ID of a task to pin (numeric string, e.g., "12345"); its Freelo URL is pinned'),
        title: z.string().optional().describe('Optional: Title shown for the pin')
      }).refine((d) => Boolean(d.link) !== Boolean(d.taskId), { message: 'Provide exactly one of link or taskId' }).describe('What to pin')
    },
    withErrorHandling('pin_item', async ({ projectId, itemData }) => {
      const apiClient = getApiClient();
      const apiData = { link: itemData.link || `https://app.freelo.io/task/${itemData.taskId}` };
      if (itemData.title) apiData.title = itemData.title;
      const response = await apiClient.post(`/project/${projectId}/pinned-items`, apiData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ success: z.boolean() })
    }
  );

  registerToolWithMetadata(
    server,
    'delete_pinned_item',
    'Removes a pinned item from a project. Use this to unpin tasks, notes, or files that are no longer priority or frequently accessed. Does not delete the underlying item (task/note/file), only removes the pin. Get pinned item IDs from get_pinned_items.',
    {
      pinnedItemId: idString.describe('Unique pinned item identifier (numeric string, e.g., "12345"). Get from get_pinned_items response.')
    },
    withErrorHandling('delete_pinned_item', async ({ pinnedItemId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.delete(`/pinned-item/${pinnedItemId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ success: z.boolean() })
    }
  );
}
