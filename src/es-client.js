import { Client } from "@elastic/elasticsearch";

/**
 * Create an Elasticsearch client for the source (cloud) cluster.
 * @param {{ url: string, apiKey: string }} config
 * @returns {Client}
 */
export function createSourceClient({ url, apiKey }) {
  return new Client({
    node: url,
    auth: { apiKey },
    tls: { rejectUnauthorized: false },
  });
}

/**
 * Create an Elasticsearch client for the target (local) cluster.
 * @param {{ url: string }} config
 * @returns {Client}
 */
export function createTargetClient({ url }) {
  return new Client({
    node: url,
  });
}

/**
 * Verify connectivity to an ES cluster and return version info.
 * Falls back to cat.indices if client.info() is blocked (read-only API key).
 * @param {Client} client
 * @param {string} label
 */
export async function verifyConnection(client, label) {
  // Strategy 1: client.info() — requires cluster:monitor privilege
  try {
    const info = await client.info();
    return {
      ok: true,
      version: info.version.number,
      cluster: info.cluster_name,
    };
  } catch (infoErr) {
    // If it's a security/auth error, try fallback
    const isSecurityError =
      infoErr.message?.includes('security_exception') ||
      infoErr.meta?.statusCode === 403;

    if (!isSecurityError) {
      // Real connection error (network, auth, etc.)
      return { ok: false, error: infoErr.message };
    }

    // Strategy 2: cat.indices — works with read/view_index_metadata privilege
    try {
      await client.cat.indices({ format: 'json', h: 'index', s: 'index' });
      return {
        ok: true,
        version: 'unknown (read-only key)',
        cluster: `${label} (read-only access)`,
      };
    } catch (catErr) {
      // Strategy 3: simple search — only needs read privilege
      try {
        await client.search({ index: '_all', size: 0 });
        return {
          ok: true,
          version: 'unknown (read-only key)',
          cluster: `${label} (read-only access)`,
        };
      } catch (searchErr) {
        return { ok: false, error: `All verification methods failed. Last error: ${searchErr.message}` };
      }
    }
  }
}
