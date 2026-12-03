/**
 * API Client for making requests to the Freelo API
 */

import axios from 'axios';

// Base URL for Freelo API
const API_BASE_URL = 'https://api.freelo.io/v1';

export const READ_TIMEOUT_MS = 10000;
export const WRITE_TIMEOUT_MS = 30000;
/** File upload and download (up to 100 MB). */
export const FILE_TIMEOUT_MS = 300000;

/** Read requests: GET, and POST /search (a query sent as a JSON body). */
export const isReadRequest = (config = {}) => {
  const method = (config.method || 'get').toLowerCase();
  return method === 'get' || (method === 'post' && /^\/?search\/?$/.test(String(config.url || '').replace(/^https?:\/\/[^/]+\/v1/, '')));
};

// Raw path: letters, digits, "-", "_", ".", "/", the characters
// encodeURIComponent leaves as they are (! ' ( ) * ~) and percent-escapes
// (an encoded filter name). No "?", "#" or spaces.
const SAFE_PATH = /^\/?(?:[A-Za-z0-9\-_./!'()*~]|%[0-9A-Fa-f]{2})*$/;

const isSafePath = (url) => {
  if (!SAFE_PATH.test(url)) return false;
  return url.split('/').every((segment) => {
    let decoded;
    try { decoded = decodeURIComponent(segment); } catch { return false; }
    // An escaped "/" or a dot segment would still change the endpoint.
    return decoded !== '.' && decoded !== '..' && (decoded === segment || !/[/?#\\]/.test(decoded));
  });
};

/**
 * Create an API client with authentication
 * @param {Object} auth - Authentication details
 * @param {string} auth.email - User email
 * @param {string} auth.apiKey - API key
 * @param {string} auth.userAgent - User agent string
 * @returns {Object} - Axios instance configured for Freelo API
 */
const createApiClient = (auth) => {
  const { email, apiKey, userAgent } = auth;

  // Create basic auth token
  const token = Buffer.from(`${email}:${apiKey}`).toString('base64');

  // Create axios instance with default config
  const apiClient = axios.create({
    baseURL: API_BASE_URL,
    headers: {
      'Authorization': `Basic ${token}`,
      'User-Agent': userAgent,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    timeout: READ_TIMEOUT_MS
  });

  // Reject IDs that would change the endpoint. Tools interpolate IDs into the
  // path (`/task/${taskId}`), so "1/../../projects" or "1?x=y" would otherwise
  // reach a different endpoint than the tool claims.
  apiClient.interceptors.request.use((config) => {
    const url = config.url || '';
    if (!isSafePath(url)) {
      return Promise.reject(new Error(`Invalid ID in request path "${url}": it may not contain "?", "#", spaces or "." / ".." segments`));
    }
    // Writes get more time: a slow create that times out on our side may
    // still be applied by Freelo, and the caller would then retry it.
    if (!isReadRequest(config) && config.timeout === READ_TIMEOUT_MS) {
      config.timeout = WRITE_TIMEOUT_MS;
    }
    return config;
  });

  // Log failures without the request object: it carries the Authorization
  // header (Basic auth = email + API key) and ended up in the MCP server log.
  apiClient.interceptors.response.use(
    response => response,
    error => {
      const where = `${(error.config?.method || '').toUpperCase()} ${error.config?.url || ''}`.trim();
      if (error.response) {
        console.error(`API Error: ${error.response.status} ${where}`, JSON.stringify(error.response.data ?? null).slice(0, 2000));
      } else {
        console.error(`API Error: ${error.code || 'no response'} ${where}: ${error.message}`);
      }
      return Promise.reject(error);
    }
  );

  return apiClient;
};

export {
  createApiClient
};
