/**
 * Helper function to register MCP tools with automatic annotations
 */

import { z } from 'zod';
import { getAnnotations, getToolTitle } from './toolAnnotations.js';

/**
 * Make every object in a schema reject unknown keys.
 *
 * Zod strips unknown keys by default, so a misspelt or misplaced parameter
 * (e.g. `description` instead of `note`, or a filter sent without its
 * `filters` wrapper) used to vanish before the handler ran, and the tool
 * reported success. With strict objects the caller gets a validation error
 * that names the key. Objects that opted into passthrough are left alone.
 */
export function deepStrict(schema) {
  if (!schema || !schema._def) return schema;
  const def = schema._def;
  const Ctor = schema.constructor;
  switch (def.typeName) {
    case 'ZodObject': {
      const shape = Object.fromEntries(Object.entries(def.shape()).map(([k, v]) => [k, deepStrict(v)]));
      return new Ctor({ ...def, shape: () => shape, unknownKeys: def.unknownKeys === 'strip' ? 'strict' : def.unknownKeys });
    }
    case 'ZodOptional':
    case 'ZodNullable':
    case 'ZodDefault':
    case 'ZodReadonly':
    case 'ZodCatch':
      return new Ctor({ ...def, innerType: deepStrict(def.innerType) });
    case 'ZodArray':
      return new Ctor({ ...def, type: deepStrict(def.type) });
    case 'ZodEffects':
      return new Ctor({ ...def, schema: deepStrict(def.schema) });
    case 'ZodUnion':
      return new Ctor({ ...def, options: def.options.map(deepStrict) });
    default:
      return schema;
  }
}

/** Accept a raw shape or a Zod schema and return a deep-strict Zod schema. */
export function toStrictInputSchema(inputSchema) {
  if (!inputSchema) return deepStrict(z.object({}));
  const schema = inputSchema instanceof z.ZodType || inputSchema?._def ? inputSchema : z.object(inputSchema);
  return deepStrict(schema);
}

// Detect array-style output schemas created by createArrayResponseSchema
const isArrayOutputSchema = (schema) => Boolean(schema?._def?.freeloArrayResponse);

/**
 * Normalize tool results so they match the registered outputSchema.
 * Structured content must always be an object, so array payloads are wrapped.
 */
const normalizeResultForOutputSchema = (result, outputSchema) => {
  if (!outputSchema || !result || result.isError) {
    return result;
  }

  const normalizedResult = { ...result };
  const expectsArrayWrapper = isArrayOutputSchema(outputSchema);
  let structuredContent = normalizedResult.structuredContent;

  if (expectsArrayWrapper) {
    if (Array.isArray(structuredContent)) {
      structuredContent = { items: structuredContent };
    } else if (structuredContent && typeof structuredContent === 'object' && !Array.isArray(structuredContent)) {
      if (Array.isArray(structuredContent.items)) {
        // Already normalized
      } else if (Array.isArray(structuredContent.data)) {
        structuredContent = { items: structuredContent.data };
      }
    }

    if (!structuredContent || typeof structuredContent !== 'object' || Array.isArray(structuredContent)) {
      structuredContent = { items: [] };
    }
  }

  if (structuredContent) {
    normalizedResult.structuredContent = structuredContent;
  }

  if ((!normalizedResult.content || normalizedResult.content.length === 0) && structuredContent) {
    normalizedResult.content = [{ type: 'text', text: JSON.stringify(structuredContent, null, 2) }];
  }

  return normalizedResult;
};

/**
 * Registers a tool with automatic annotations based on tool name
 *
 * This is a wrapper around server.registerTool() that automatically adds:
 * - annotations (readOnlyHint, destructiveHint, idempotentHint, openWorldHint)
 * - title (auto-generated from tool name)
 *
 * @param {McpServer} server - MCP server instance
 * @param {string} name - Tool name (e.g., "get_projects")
 * @param {string} description - Tool description
 * @param {object} inputSchema - Zod schema for input parameters
 * @param {function} callback - Tool implementation function
 * @param {object} [options] - Optional overrides
 * @param {object} [options.annotations] - Override auto-generated annotations
 * @param {string} [options.title] - Override auto-generated title
 * @param {object} [options.outputSchema] - Optional output schema
 * @returns {RegisteredTool} Registered tool object
 *
 * @example
 * // Simple read-only tool
 * registerToolWithMetadata(
 *   server,
 *   'get_projects',
 *   'Fetches all projects',
 *   {},
 *   async () => { ... }
 * );
 *
 * @example
 * // With custom annotations
 * registerToolWithMetadata(
 *   server,
 *   'custom_tool',
 *   'Does something custom',
 *   { param: z.string() },
 *   async ({ param }) => { ... },
 *   {
 *     annotations: { readOnlyHint: true, customField: 'value' },
 *     title: 'Custom Tool Name'
 *   }
 * );
 */
export function registerToolWithMetadata(
  server,
  name,
  description,
  inputSchema,
  callback,
  options = {}
) {
  // Get automatic annotations based on tool name
  const autoAnnotations = getAnnotations(name);

  // Get automatic title
  const autoTitle = getToolTitle(name);

  // Input schemas can be passed either as raw shapes or Zod schemas; both
  // become one strict Zod schema (unknown keys are an error, not dropped).
  const processedInputSchema = toStrictInputSchema(inputSchema);
  const processedOutputSchema = options.outputSchema;

  // Build config object for registerTool
  const config = {
    title: options.title || autoTitle,
    description: description,
    inputSchema: processedInputSchema,
    annotations: {
      ...autoAnnotations,
      ...(options.annotations || {})
    }
  };

  // Add outputSchema if provided and strict output validation is enabled.
  // Disabled by default because several Freelo API responses don't match the
  // declared schemas (e.g. project "state" is returned as an object, not a
  // string), which causes MCP SDK output validation errors (-32602).
  // Set FREELO_MCP_STRICT_OUTPUT=1 to re-enable schema validation.
  if (processedOutputSchema && process.env.FREELO_MCP_STRICT_OUTPUT === '1') {
    config.outputSchema = processedOutputSchema;
  }

  // Register the tool
  return server.registerTool(
    name,
    config,
    async (...cbArgs) => normalizeResultForOutputSchema(
      await callback(...cbArgs),
      processedOutputSchema
    )
  );
}

/**
 * Registers a tool using the old server.tool() syntax
 * This is a compatibility wrapper that converts old-style calls to new registerTool
 *
 * @deprecated Use registerToolWithMetadata instead
 */
export function registerToolLegacy(server, name, description, inputSchema, callback) {
  return registerToolWithMetadata(server, name, description, inputSchema, callback);
}
