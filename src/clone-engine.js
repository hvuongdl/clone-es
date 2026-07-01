import { log, createProgressBar } from './logger.js';

// Settings that should not be copied from source
const EXCLUDED_SETTINGS = new Set([
  'creation_date',
  'uuid',
  'version',
  'provided_name',
  'creation_date_string',
  'store',
  'merge',
  'resize',
  'routing',
  'history',
]);

/**
 * Strip system-managed settings that shouldn't be cloned.
 */
function cleanSettings(settings) {
  const cleaned = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!EXCLUDED_SETTINGS.has(key) && !key.startsWith('verified_')) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

/**
 * Discover indices matching a given prefix pattern.
 * Uses search aggregation (only needs 'read' privilege, no cluster monitor).
 */
export async function discoverIndices(client, prefix) {
  const pattern = prefix.endsWith('*') ? prefix : `${prefix}*`;
  
  try {
    // Use search aggregation - only needs index 'read' privilege
    const response = await client.search({
      index: pattern,
      size: 0,
      body: {
        aggs: {
          indices: {
            terms: {
              field: '_index',
              size: 1000,
            },
          },
        },
      },
    });

    const buckets = response.aggregations?.indices?.buckets || [];
    return buckets
      .map((bucket) => ({
        index: bucket.key,
        health: 'unknown',
        'docs.count': bucket.doc_count,
      }))
      .filter((idx) => !idx.index.startsWith('.'));
  } catch (err) {
    console.error(`[discoverIndices] Search aggregation failed for pattern "${pattern}":`, err.message);
    throw new Error(
      `Cannot discover indices matching "${pattern}". Error: ${err.message}`
    );
  }
}

/**
 * Get the mapping and settings for an index.
 * Gracefully handles read-only API keys that lack view_index_metadata privilege.
 */
export async function getIndexSchema(client, index) {
  let mapping = {};
  let settings = {};

  // Get mapping (requires read or view_index_metadata)
  try {
    const mappingResp = await client.indices.getMapping({ index });
    mapping = mappingResp[index]?.mappings || {};
  } catch (err) {
    console.warn(`[getIndexSchema] Cannot read mapping for "${index}": ${err.message}`);
  }

  // Get settings (requires view_index_metadata or monitor)
  // Read-only API keys often lack this privilege — skip gracefully
  try {
    const settingsResp = await client.indices.getSettings({ index });
    const rawSettings = settingsResp[index]?.settings?.index || {};
    settings = cleanSettings(rawSettings);
  } catch (err) {
    // Security exception for read-only keys — this is OK, settings are optional
    if (err.message?.includes('security_exception') || err.meta?.statusCode === 403) {
      console.warn(`[getIndexSchema] No permission to read settings for "${index}" — using defaults`);
    } else {
      console.warn(`[getIndexSchema] Cannot read settings for "${index}": ${err.message}`);
    }
  }

  return { mapping, settings };
}

/**
 * Compare mappings between source and target for an index.
 * Returns a diff object with added, removed, changed, and unchanged fields.
 */
export async function compareMappings(source, target, index) {
  let sourceSchema, targetSchema;

  try {
    sourceSchema = await getIndexSchema(source, index);
  } catch {
    return { error: 'Cannot read source mapping', exists: { source: false, target: false } };
  }

  const targetExists = await target.indices.exists({ index });

  if (!targetExists) {
    // Target doesn't have this index — everything is "new"
    const sourceFields = flattenMapping(sourceSchema.mapping);
    return {
      exists: { source: true, target: false },
      sourceFields,
      targetFields: {},
      added: Object.keys(sourceFields),
      removed: [],
      changed: [],
      unchanged: [],
      sourceMapping: sourceSchema.mapping,
      sourceSettings: sourceSchema.settings,
    };
  }

  try {
    targetSchema = await getIndexSchema(target, index);
  } catch {
    return { error: 'Cannot read target mapping', exists: { source: true, target: true } };
  }

  const sourceFields = flattenMapping(sourceSchema.mapping);
  const targetFields = flattenMapping(targetSchema.mapping);

  const allKeys = new Set([...Object.keys(sourceFields), ...Object.keys(targetFields)]);
  const added = [];
  const removed = [];
  const changed = [];
  const unchanged = [];

  for (const key of allKeys) {
    const inSource = key in sourceFields;
    const inTarget = key in targetFields;

    if (inSource && !inTarget) {
      added.push(key);
    } else if (!inSource && inTarget) {
      removed.push(key);
    } else if (JSON.stringify(sourceFields[key]) !== JSON.stringify(targetFields[key])) {
      changed.push({ field: key, source: sourceFields[key], target: targetFields[key] });
    } else {
      unchanged.push(key);
    }
  }

  return {
    exists: { source: true, target: true },
    sourceFields,
    targetFields,
    added,
    removed,
    changed,
    unchanged,
    sourceMapping: sourceSchema.mapping,
    sourceSettings: sourceSchema.settings,
  };
}

/**
 * Flatten a mapping object into a flat key-value map.
 * e.g. { properties: { name: { type: "text" } } } → { "name": { type: "text" } }
 */
function flattenMapping(mapping, prefix = '') {
  const result = {};
  const properties = mapping?.properties || {};

  for (const [field, definition] of Object.entries(properties)) {
    const fullPath = prefix ? `${prefix}.${field}` : field;
    const { properties: nested, ...fieldDef } = definition;
    result[fullPath] = fieldDef;

    if (nested) {
      Object.assign(result, flattenMapping({ properties: nested }, fullPath));
    }
  }

  return result;
}

/**
 * Count total documents in an index.
 */
export async function countDocs(client, index) {
  const result = await client.count({ index });
  return result.count;
}

/**
 * Create an index on the target with the given mapping and settings.
 */
export async function createIndex(client, index, { mapping, settings }) {
  const exists = await client.indices.exists({ index });
  if (exists) {
    await client.indices.delete({ index });
  }

  await client.indices.create({
    index,
    body: {
      settings: { index: settings },
      mappings: mapping,
    },
  });
}

/**
 * Get all aliases defined on a source index.
 * Returns array of { alias, filter, routing, ... }
 */
export async function getIndexAliases(client, index) {
  try {
    const resp = await client.indices.getAlias({ index });
    const aliasMap = resp[index]?.aliases || {};
    return Object.entries(aliasMap).map(([alias, config]) => ({
      alias,
      ...config,
    }));
  } catch (err) {
    // 404 = no alias, 403 = no permission — both are non-fatal
    if (err.meta?.statusCode === 404 || err.meta?.statusCode === 403) {
      return [];
    }
    console.warn(`[getIndexAliases] Cannot read aliases for "${index}": ${err.message}`);
    return [];
  }
}

/**
 * Clone aliases from source index to target index,
 * replacing sourcePrefix with targetPrefix in alias names.
 *
 * @param {object} params
 * @param {import('@elastic/elasticsearch').Client} params.source
 * @param {import('@elastic/elasticsearch').Client} params.target
 * @param {string} params.sourceIndex - original index name on source
 * @param {string} params.targetIndex - index name on target
 * @param {string} [params.sourcePrefix] - prefix to replace (e.g. "stage_")
 * @param {string} [params.targetPrefix] - replacement prefix (e.g. "dev_")
 * @returns {Promise<{ cloned: string[], skipped: string[], errors: string[] }>}
 */
export async function cloneAliases({
  source,
  target,
  sourceIndex,
  targetIndex,
  sourcePrefix = '',
  targetPrefix = '',
}) {
  const cloned = [];
  const skipped = [];
  const errors = [];

  const aliases = await getIndexAliases(source, sourceIndex);

  if (aliases.length === 0) {
    return { cloned, skipped, errors };
  }

  const actions = [];

  for (const { alias, filter, index_routing, search_routing, is_write_index } of aliases) {
    // Replace prefix in alias name
    const targetAlias =
      sourcePrefix && alias.startsWith(sourcePrefix)
        ? targetPrefix + alias.slice(sourcePrefix.length)
        : alias;

    const action = {
      add: {
        index: targetIndex,
        alias: targetAlias,
      },
    };

    // Preserve filter, routing configs if present
    if (filter) action.add.filter = filter;
    if (index_routing) action.add.index_routing = index_routing;
    if (search_routing) action.add.search_routing = search_routing;
    if (is_write_index != null) action.add.is_write_index = is_write_index;

    actions.push(action);
    cloned.push(`${alias} → ${targetAlias}`);
  }

  if (actions.length > 0) {
    try {
      await target.indices.updateAliases({ body: { actions } });
    } catch (err) {
      console.error(`[cloneAliases] Failed to apply aliases on "${targetIndex}": ${err.message}`);
      errors.push(err.message);
      return { cloned: [], skipped, errors };
    }
  }

  return { cloned, skipped, errors };
}

/**
 * Delete all documents from an existing index (for data-only mode).
 */
export async function clearIndex(client, index) {
  const exists = await client.indices.exists({ index });
  if (!exists) {
    throw new Error(
      `Index "${index}" does not exist on target. Use "full" mode to create it first.`
    );
  }
  await client.deleteByQuery({
    index,
    body: { query: { match_all: {} } },
    refresh: true,
    conflicts: 'proceed',
  });
}

/**
 * Delete an index entirely from the target (for override mode).
 */
export async function deleteIndex(client, index) {
  const exists = await client.indices.exists({ index });
  if (exists) {
    await client.indices.delete({ index });
    return true;
  }
  return false;
}

/**
 * Clone data from source to target using Scroll + Bulk.
 * Supports both console progress bar and callback-based progress.
 *
 * @param {object} params
 * @param {import('@elastic/elasticsearch').Client} params.source
 * @param {import('@elastic/elasticsearch').Client} params.target
 * @param {string} params.index - source index name
 * @param {string} [params.targetIndex] - target index name (defaults to source index)
 * @param {number} params.batchSize
 * @param {number} params.totalDocs
 * @param {Function} [params.onProgress] - callback(cloned, totalDocs, errors)
 * @param {boolean} [params.useConsole] - use console progress bar (CLI mode)
 * @returns {Promise<{ cloned: number, errors: Array }>}
 */
export async function cloneData({
  source,
  target,
  index,
  targetIndex,
  batchSize = 1000,
  totalDocs,
  onProgress,
  useConsole = false,
}) {
  let cloned = 0;
  const errors = [];
  let bar;
  const targetIdx = targetIndex || index;

  if (useConsole) {
    bar = createProgressBar(totalDocs, index);
  }

  let response = await source.search({
    index,
    scroll: '5m',
    size: batchSize,
    body: { query: { match_all: {} } },
  });

  while (response.hits.hits.length > 0) {
    const hits = response.hits.hits;
    const operations = [];

    for (const hit of hits) {
      operations.push({ index: { _index: targetIdx, _id: hit._id } });
      operations.push(hit._source);
    }

    const bulkResponse = await target.bulk({
      body: operations,
      refresh: false,
    });

    if (bulkResponse.errors) {
      const errorItems = bulkResponse.items
        .filter((item) => item.index?.error)
        .map((item) => ({
          id: item.index._id,
          error: item.index.error.reason,
          type: item.index.error.type,
        }));
      errors.push(...errorItems);
    }

    cloned += hits.length;

    if (bar) bar.update(cloned);
    if (onProgress) onProgress(cloned, totalDocs, errors);

    response = await source.scroll({
      scroll_id: response._scroll_id,
      scroll: '5m',
    });
  }

  if (response._scroll_id) {
    try {
      await source.clearScroll({ scroll_id: response._scroll_id });
    } catch {
      // Ignore
    }
  }

  if (bar) bar.stop();
  await target.indices.refresh({ index: targetIdx });

  return { cloned, errors };
}

/**
 * Clone a single index from source to target.
 * @param {object} params
 * @param {string} params.index - source index name
 * @param {string} [params.targetIndex] - target index name (defaults to source index name)
 * @param {Function} [params.onProgress] - callback for progress updates
 * @param {Function} [params.onLog] - callback for log messages
 */
export async function cloneIndex({ source, target, index, targetIndex, mode, batchSize, sourcePrefix, targetPrefix, cloneAliases: withAliases = true, onProgress, onLog }) {
  const start = Date.now();
  const _log = onLog || ((level, msg) => log[level]?.(msg));
  const targetIdx = targetIndex || index;

  try {
    _log('info', `Cloning "${index}" → "${targetIdx}" [mode: ${mode}]`);

    if (mode === 'override') {
      // Override mode: delete everything on target, recreate from source
      const existed = await target.indices.exists({ index: targetIdx });
      if (existed) {
        _log('warn', `Deleting existing index "${targetIdx}" on target (override mode)...`);
        await target.indices.delete({ index: targetIdx });
        _log('info', `Deleted "${targetIdx}" on target.`);
      }

      _log('info', 'Reading mapping and settings from source...');
      const schema = await getIndexSchema(source, index);
      _log('info', `Recreating index "${targetIdx}" with source mapping...`);
      await createIndex(target, targetIdx, schema);
      _log('success', `Index "${targetIdx}" recreated with source mapping.`);
    } else if (mode === 'full' || mode === 'mapping-only') {
      _log('info', 'Reading mapping and settings from source...');
      const schema = await getIndexSchema(source, index);
      _log('info', `Creating index "${targetIdx}" on target...`);
      await createIndex(target, targetIdx, schema);
      _log('success', `Mapping and settings cloned for "${targetIdx}"`);
    }

    // Clone aliases (skipped for data-only; controlled by withAliases flag)
    if (mode !== 'data-only' && withAliases) {
      _log('info', 'Cloning aliases from source...');
      const aliasResult = await cloneAliases({
        source,
        target,
        sourceIndex: index,
        targetIndex: targetIdx,
        sourcePrefix: sourcePrefix || '',
        targetPrefix: targetPrefix || sourcePrefix || '',
      });

      if (aliasResult.cloned.length > 0) {
        _log('success', `Aliases cloned: ${aliasResult.cloned.join(', ')}`);
      } else {
        _log('info', 'No aliases found on source index.');
      }
      if (aliasResult.errors.length > 0) {
        _log('warn', `Alias errors: ${aliasResult.errors.join('; ')}`);
      }
    }

    if (mode === 'full' || mode === 'data-only' || mode === 'override') {
      if (mode === 'data-only') {
        _log('info', 'Clearing existing data on target...');
        await clearIndex(target, targetIdx);
      }

      const totalDocs = await countDocs(source, index);
      if (totalDocs === 0) {
        _log('info', 'No documents to clone.');
        return { index: targetIdx, docs: 0, errors: [], aliases: [], status: 'success', duration: Date.now() - start };
      }

      _log('info', `Cloning ${totalDocs.toLocaleString()} documents...`);
      const { cloned, errors } = await cloneData({
        source,
        target,
        index,
        targetIndex: targetIdx,
        batchSize,
        totalDocs,
        onProgress,
        useConsole: !onProgress,
      });

      const status = errors.length > 0 ? 'partial' : 'success';
      _log('success', `Cloned ${cloned.toLocaleString()} docs (${errors.length} errors)`);
      return { index: targetIdx, docs: cloned, errors, status, duration: Date.now() - start };
    }

    return { index: targetIdx, docs: 0, errors: [], status: 'success', duration: Date.now() - start };
  } catch (err) {
    _log('error', `Failed: ${err.message}`);
    return { index: targetIdx, docs: 0, errors: [{ error: err.message }], status: 'error', duration: Date.now() - start };
  }
}

/**
 * Clone all indices matching the given prefix.
 */
export async function cloneAll({ source, target, prefix, mode, batchSize, onProgress, onLog }) {
  const indices = await discoverIndices(source, prefix);

  if (indices.length === 0) {
    return [];
  }

  const results = [];
  for (const idx of indices) {
    const result = await cloneIndex({
      source,
      target,
      index: idx.index,
      mode,
      batchSize,
      onProgress,
      onLog,
    });
    results.push(result);
  }

  return results;
}
