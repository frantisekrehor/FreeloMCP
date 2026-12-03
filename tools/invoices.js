/**
 * Invoices Tools
 * Tools for managing invoices in Freelo
 */

import { z } from 'zod';
import { getApiClient } from '../utils/authHelper.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { formatPaginatedResponse } from '../utils/paginationHelper.js';
import { createArrayResponseSchema, pageSchema, idString } from '../utils/schemas.js';

export function registerInvoicesTools(server) {
  // Get issued invoices
  registerToolWithMetadata(
    server,
    'get_issued_invoices',
    'Fetches invoices issued in Freelo by you (invoices of other users are not returned), newest first, 100 per page. Filter by projects and by issue date range. An invoice can cover several projects; the project of each row is in get_invoice_detail.',
    {
      filters: z.object({
        projects_ids: z.array(z.number().int().positive()).optional().describe('Only invoices with at least one item in these projects (e.g., [197352]). Get from get_projects or get_all_projects.'),
        date_range: z.object({
          date_from: z.string().optional().describe('Issued on or after, YYYY-MM-DD (e.g., "2025-10-01")'),
          date_to: z.string().optional().describe('Issued on or before, YYYY-MM-DD (e.g., "2025-10-31")')
        }).optional().describe('Issue date range'),
        p: pageSchema
      }).optional().describe('Optional filters for invoices')
    },
    withErrorHandling('get_issued_invoices', async ({ filters = {} }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get('/issued-invoices', { params: filters });
      return formatPaginatedResponse(response.data, formatResponse, 'filters.p');
    }),
    {
      outputSchema: createArrayResponseSchema(z.object({ id: z.number(), number: z.string(), amount: z.number() }))
    }
  );

  // Get invoice detail
  registerToolWithMetadata(
    server,
    'get_invoice_detail',
    'Fetches detailed information about a specific invoice, including line items, work reports, amounts, and status. Use this to review invoice details before sending to clients or for detailed accounting records. Get invoice IDs from get_issued_invoices.',
    {
      invoiceId: idString.describe('Unique invoice identifier (numeric string, e.g., "12345"). Get from get_issued_invoices response.')
    },
    withErrorHandling('get_invoice_detail', async ({ invoiceId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/issued-invoice/${invoiceId}`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ id: z.number(), number: z.string(), amount: z.number() })
    }
  );

  // Download invoice reports
  registerToolWithMetadata(
    server,
    'download_invoice_reports',
    'Downloads work reports and time tracking data associated with an invoice. Use this to get detailed breakdown of billable work for client transparency or internal auditing. Returns work report data that was included in the invoice calculation.',
    {
      invoiceId: idString.describe('Unique invoice identifier (numeric string, e.g., "12345"). Get from get_issued_invoices or get_invoice_detail.')
    },
    withErrorHandling('download_invoice_reports', async ({ invoiceId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/issued-invoice/${invoiceId}/reports`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ url: z.string().url() })
    }
  );

  // Get invoice reports as JSON
  registerToolWithMetadata(
    server,
    'get_invoice_reports_json',
    'Fetches work reports associated with an invoice as structured JSON data (unlike download_invoice_reports which returns CSV). Returns detailed work report entries with project, tasklist, and user information. Ideal for programmatic processing of invoice data.',
    {
      invoiceId: idString.describe('Unique invoice identifier (numeric string, e.g., "12345"). Get from get_issued_invoices or get_invoice_detail.')
    },
    withErrorHandling('get_invoice_reports_json', async ({ invoiceId }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get(`/issued-invoice/${invoiceId}/reports-json`);
      return formatResponse(response.data);
    }),
    {
      outputSchema: createArrayResponseSchema(z.object({
        work_report_id: z.number().nullable(),
        project: z.object({ id: z.number(), name: z.string() }).optional(),
        tasklist: z.object({ id: z.number(), name: z.string() }).optional()
      }).passthrough())
    }
  );

  // Mark as invoiced
  registerToolWithMetadata(
    server,
    'mark_as_invoiced',
    'Links a Freelo invoice to the invoice issued in an external accounting tool (Fakturoid, iDoklad, ...): stores its URL and the client name. Work reports are not changed (they are invoiced when the invoice is issued in Freelo). Calling it again overwrites the link already attached, including one created by the Fakturoid/iDoklad integration, and the link cannot be removed via API. Only the invoice author can call it. Get invoice IDs from get_issued_invoices.',
    {
      invoiceId: idString.describe('Unique invoice identifier (numeric string, e.g., "12345"). Get from get_issued_invoices response.'),
      invoiceData: z.object({
        url: z.string().url().describe('URL of the invoice detail in the external tool (e.g., "https://app.fakturoid.cz/firma/invoices/123")'),
        subject: z.string().min(1).describe('Client (company) name shown with the link')
      }).describe('External invoice to attach')
    },
    withErrorHandling('mark_as_invoiced', async ({ invoiceId, invoiceData }) => {
      const apiClient = getApiClient();
      const response = await apiClient.post(`/issued-invoice/${invoiceId}/mark-as-invoiced`, invoiceData);
      return formatResponse(response.data);
    }),
    {
      outputSchema: z.object({ success: z.boolean() })
    }
  );
}
