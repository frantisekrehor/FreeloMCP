/**
 * Files Tools
 * Tools for managing files in Freelo
 */

import { z } from 'zod';
import fs from 'fs';
import path from 'path';
import os from 'os';
import FormData from 'form-data';
import { getApiClient } from '../utils/authHelper.js';
import { FILE_TIMEOUT_MS } from '../utils/apiClient.js';
import { formatResponse } from '../utils/responseFormatter.js';
import { withErrorHandling } from '../utils/errorHandler.js';
import { registerToolWithMetadata } from '../utils/registerToolWithMetadata.js';
import { formatPaginatedResponse } from '../utils/paginationHelper.js';
import { FileSchema, DownloadFileResponseSchema, createArrayResponseSchema, idString, uuidString } from '../utils/schemas.js';

/**
 * Folders download_file may write into: FREELO_DOWNLOAD_DIR (list separated by
 * the OS path delimiter), otherwise ~/Downloads and the temp folders. A file
 * from Freelo is untrusted, so it must not land in ~/Library/LaunchAgents,
 * ~/.ssh and the like even if the agent is talked into it.
 */
const allowedDownloadRoots = () => {
  const configured = (process.env.FREELO_DOWNLOAD_DIR || '').split(path.delimiter).filter(Boolean);
  const roots = configured.length ? configured : [path.join(os.homedir(), 'Downloads'), os.tmpdir(), '/tmp'];
  return roots.flatMap((root) => {
    try { return [fs.realpathSync(root)]; } catch { return []; }
  });
};

const resolveSavePath = (savePath) => {
  const roots = allowedDownloadRoots();
  const refuse = () => new Error(`savePath must be inside one of: ${roots.join(', ')} (set FREELO_DOWNLOAD_DIR to change), outside hidden folders`);
  let parent;
  try {
    parent = fs.realpathSync(path.dirname(path.resolve(savePath)));
  } catch {
    throw refuse();
  }
  const target = path.join(parent, path.basename(savePath));
  const root = roots.find((r) => parent === r || parent.startsWith(r + path.sep));
  if (!root) throw refuse();
  const inside = path.relative(root, target).split(path.sep);
  if (inside.some((segment) => segment.startsWith('.'))) throw refuse();
  return target;
};

export function registerFilesTools(server) {
  // Get all files
  registerToolWithMetadata(
    server,
    'get_all_files',
    'Fetches all files and documents across projects with filtering options. Returns files, directories, links, and documents attached to tasks or uploaded to projects. Supports pagination for large file sets. Use this to find attachments, browse project files, or locate specific documents before downloading with download_file.',
    {
      filters: z.object({
        projects_ids: z.array(z.number()).optional().describe('Filter by project IDs (e.g., [197352, 198000]). Get from get_projects. Omit to search all projects.'),
        type: z.enum(['directory', 'link', 'file', 'document']).optional().describe('Filter by item type: "directory" (folders), "link" (URL links), "file" (uploaded files), "document" (documents). Omit for all types.'),
        p: z.number().int().nonnegative().optional().describe('Page number for pagination, starts at 0 (default: 0), 100 per page; the response says whether more pages exist. Use for large file collections to avoid token limits.')
      }).optional().describe('Optional filters - combine to narrow results')
    },
    withErrorHandling('get_all_files', async ({ filters = {} }) => {
      const apiClient = getApiClient();
      const response = await apiClient.get('/all-docs-and-files', { params: filters });
      return formatPaginatedResponse(response.data, formatResponse, 'filters.p');
    }),
    {
      outputSchema: createArrayResponseSchema(FileSchema)
    }
  );

  // Upload file
  registerToolWithMetadata(
    server,
    'upload_file',
    'Uploads a file to Freelo (max 100MB). Supports two modes: (1) filePath — reads file directly from disk, best for large files and avoids base64 overhead; (2) fileData — accepts base64-encoded content, useful when file data is already in memory. Provide either filePath or fileData (not both). After upload, attach the file to a comment by passing the returned UUID (ideally as { uuid, name }) in fileUuids of create_comment or edit_comment.',
    {
      filePath: z.string().optional().describe('Absolute path to a local file to upload (e.g., "/Users/me/docs/report.pdf"). Preferred for large files — reads directly from disk with no base64 overhead. Hidden files and folders are refused; not available on the HTTP/SSE transports. Mutually exclusive with fileData.'),
      fileData: z.string().optional().describe('File content encoded as base64 string. Use for small files or when file data is already in memory. Mutually exclusive with filePath.'),
      fileName: z.string().optional().describe('Filename with extension (e.g., "report.pdf"). Required when using fileData. Optional when using filePath — defaults to the original filename from the path.')
    },
    withErrorHandling('upload_file', async ({ filePath, fileData, fileName }) => {
      // Validate: exactly one of filePath or fileData must be provided
      if (!filePath && !fileData) {
        throw new Error('Either filePath or fileData must be provided.');
      }
      if (filePath && fileData) {
        throw new Error('Provide either filePath or fileData, not both.');
      }

      const apiClient = getApiClient();
      const form = new FormData();

      if (filePath) {
        if (process.env.FREELO_MCP_REMOTE === '1') {
          throw new Error('filePath is not available on the HTTP/SSE transports: remote callers must not read files on the server. Send fileData instead.');
        }
        // File path mode: read directly from disk (streaming, no base64 overhead)
        let resolvedPath = path.resolve(filePath);
        // Hidden files and folders hold keys and secrets (~/.ssh, .env, ~/.aws):
        // never send them to Freelo, even if the agent was talked into it.
        const hidden = (p) => p.split(path.sep).some((segment) => segment.startsWith('.') && segment.length > 1);
        if (hidden(resolvedPath)) {
          throw new Error(`Refusing to upload a hidden file or a file from a hidden folder: ${resolvedPath}`);
        }
        if (!fs.existsSync(resolvedPath)) {
          throw new Error(`File not found: ${resolvedPath}`);
        }
        resolvedPath = fs.realpathSync(resolvedPath);
        if (hidden(resolvedPath)) {
          throw new Error(`Refusing to upload a hidden file or a file from a hidden folder (via symlink): ${resolvedPath}`);
        }
        const stat = fs.statSync(resolvedPath);
        if (stat.size > 100 * 1024 * 1024) {
          throw new Error(`File exceeds 100MB limit: ${(stat.size / 1024 / 1024).toFixed(1)}MB`);
        }
        const resolvedFileName = fileName || path.basename(resolvedPath);
        form.append('file', fs.createReadStream(resolvedPath), {
          filename: resolvedFileName,
          contentType: 'application/octet-stream'
        });
      } else {
        // Base64 mode: decode and upload (backward compatible)
        if (!fileName) {
          throw new Error('fileName is required when using fileData.');
        }
        const fileBuffer = Buffer.from(fileData, 'base64');
        if (fileBuffer.length > 100 * 1024 * 1024) {
          throw new Error(`File exceeds 100MB limit: ${(fileBuffer.length / 1024 / 1024).toFixed(1)}MB`);
        }
        form.append('file', fileBuffer, {
          filename: fileName,
          contentType: 'application/octet-stream'
        });
      }

      const response = await apiClient.post('/file/upload', form, {
        headers: form.getHeaders(),
        timeout: FILE_TIMEOUT_MS,
        maxContentLength: 105 * 1024 * 1024,
        maxBodyLength: 105 * 1024 * 1024
      });
      return formatResponse(response.data);
    }),
    {
      outputSchema: FileSchema
    }
  );

  // Download file
  registerToolWithMetadata(
    server,
    'download_file',
    'Downloads a file from Freelo by its UUID. Returns the file content which can be saved locally or processed. Use this after finding files with get_all_files to retrieve the actual file data. The UUID is returned when uploading files or found in file listings.',
    {
      fileUuid: uuidString.describe('Unique file identifier (UUID format, e.g., "a1b2c3d4-e5f6-7890-abcd-ef1234567890"). Get from get_all_files or after upload_file.'),
      savePath: z.string().refine((p) => path.isAbsolute(p), { message: 'savePath must be an absolute path' }).optional()
        .describe('Optional: absolute local path to save the file to (e.g., "/Users/me/Downloads/report.pdf"). The response then has only the path and size instead of the whole file as base64, which saves a lot of context. Allowed folders: ~/Downloads and the temp folder, or FREELO_DOWNLOAD_DIR. An existing file is not overwritten. Not available on the HTTP/SSE transports.')
    },
    withErrorHandling('download_file', async ({ fileUuid, savePath }) => {
      if (savePath && process.env.FREELO_MCP_REMOTE === '1') {
        throw new Error('savePath is not available on the HTTP/SSE transports: remote callers must not write files on the server');
      }
      const target = savePath ? resolveSavePath(savePath) : null;
      const apiClient = getApiClient();

      // Set responseType to arraybuffer to get binary data
      const response = await apiClient.get(`/file/${fileUuid}`, {
        responseType: 'arraybuffer',
        timeout: FILE_TIMEOUT_MS
      });

      const bytes = Buffer.from(response.data);

      // Get content type from response headers
      const contentType = response.headers['content-type'] || 'application/octet-stream';

      // Get filename from content-disposition header if available
      let filename = fileUuid;
      const contentDisposition = response.headers['content-disposition'];
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename="(.+)"/i);
        if (filenameMatch && filenameMatch[1]) {
          filename = filenameMatch[1];
        }
      }

      if (savePath) {
        // 'wx' fails when the file exists, so nothing is overwritten.
        await fs.promises.writeFile(target, bytes, { flag: 'wx' });
        return formatResponse({ filename, contentType, savedTo: target, size: bytes.length });
      }

      return formatResponse({
        filename,
        contentType,
        data: bytes.toString('base64')
      });
    }),
    {
      outputSchema: DownloadFileResponseSchema
    }
  );
}
