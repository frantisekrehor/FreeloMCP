/**
 * Helper to unwrap paginated Freelo API responses.
 *
 * Many Freelo endpoints return:
 *   { total, count, page, per_page, data: { <key>: [...] } }
 *
 * This helper extracts the inner array and attaches pagination metadata.
 */

/**
 * Unwrap a paginated API response into a flat array with pagination info.
 * If the response is already an array, returns it as-is.
 *
 * @param {Object|Array} responseData - The raw API response data
 * @returns {Object} - { items: [...], pagination?: { total, count, page, per_page } }
 */
export function unwrapPaginatedResponse(responseData) {
  // Already an array — return directly
  if (Array.isArray(responseData)) {
    return responseData;
  }

  // Paginated response: { total, count, page, per_page, data: { key: [...] } }
  if (responseData && typeof responseData === 'object' && responseData.data && typeof responseData.data === 'object') {
    const dataObj = responseData.data;
    // Find the first array value inside data
    const keys = Object.keys(dataObj);
    for (const key of keys) {
      if (Array.isArray(dataObj[key])) {
        return dataObj[key];
      }
    }
  }

  // Wrapped in a single key: { states: [...] }, { custom_field_types: [...] }
  if (responseData && typeof responseData === 'object') {
    const keys = Object.keys(responseData);
    if (keys.length === 1 && Array.isArray(responseData[keys[0]])) {
      return responseData[keys[0]];
    }
  }

  // Fallback: return as-is
  return responseData;
}

/**
 * Format a list response and keep Freelo's pagination metadata.
 *
 * List endpoints return 100 items per page (0-based `p`). Without the
 * metadata the caller cannot tell that more items exist, so a "list all"
 * silently becomes "list the first 100". The text part tells the agent which
 * parameter fetches the next page.
 *
 * @param {Object} responseData - raw response body
 * @param {Function} formatResponse - the shared response formatter
 * @param {string} pageParam - how the caller passes the page, e.g. "p" or "filters.p"
 */
export function formatPaginatedResponse(responseData, formatResponse, pageParam = 'p') {
  const items = unwrapPaginatedResponse(responseData);
  const { total, count, page, per_page } = (responseData && typeof responseData === 'object' && !Array.isArray(responseData)) ? responseData : {};
  if (!Array.isArray(items) || total === undefined || page === undefined || !per_page) {
    return formatResponse(items);
  }
  const result = formatResponse({ items, pagination: { total, count, page, per_page } });
  const hasNext = (page + 1) * per_page < total;
  result.content.unshift({
    type: 'text',
    text: `Found ${items.length} items (page ${page}, ${total} total, ${per_page} per page). `
      + (hasNext ? `More items exist: call again with ${pageParam} = ${page + 1}.\n\n` : 'This is the last page.\n\n')
  });
  return result;
}
