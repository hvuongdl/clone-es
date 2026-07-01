import { useState, useEffect, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';

const COMMON_PREFIXES = ['stage_', 'prod_'];

/** Version regex: matches both _v2 and -v2 at end of string */
const VERSION_REGEX = /[-_]v(\d+)$/;

/**
 * Compute the target index name from a source index, applying prefix replacement and version stripping.
 */
function computeTargetName(sourceIndex, sourcePrefix, targetPrefix, stripVersion) {
  let name = sourceIndex;
  if (sourcePrefix) {
    name = name.replace(new RegExp(`^${sourcePrefix}`), targetPrefix);
  }
  if (stripVersion) {
    name = name.replace(VERSION_REGEX, '');
  }
  return name;
}

/**
 * Extract version number from index name. Returns 0 if no version found.
 */
function getVersion(indexName) {
  const match = indexName.match(VERSION_REGEX);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * Given a list of index names, compute which is the "latest" for each target name.
 * Returns a Set of source index names that are the highest version for their target.
 */
function computeLatestVersions(indexNames, sourcePrefix, targetPrefix) {
  const groups = {};
  for (const name of indexNames) {
    const target = computeTargetName(name, sourcePrefix, targetPrefix, true);
    const ver = getVersion(name);
    if (!groups[target] || ver > groups[target].version) {
      groups[target] = { source: name, version: ver };
    }
  }
  return new Set(Object.values(groups).map((g) => g.source));
}

export default function IndexSelector({ credentials, onSelect, onBack }) {
  const [indices, setIndices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [prefix, setPrefix] = useState('');
  const [customPrefix, setCustomPrefix] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [mode, setMode] = useState('full');

  // Rename config
  const [targetPrefix, setTargetPrefix] = useState('dev_');
  const [stripVersion, setStripVersion] = useState(false);
  const [cloneAliases, setCloneAliases] = useState(true);

  const activePrefix = prefix || customPrefix || '*';

  useEffect(() => {
    fetchIndices(activePrefix);
  }, [prefix]);

  const fetchIndices = async (p) => {
    setLoading(true);
    setError(null);
    try {
      const data = await invoke('get_indices', {
        sourceUrl: credentials.sourceUrl,
        apiKey: credentials.apiKey,
        targetUrl: credentials.targetUrl,
        prefix: p
      });
      setIndices(data.indices || []);
    } catch (err) {
      setError(err || 'Failed to fetch indices');
    } finally {
      setLoading(false);
    }
  };

  const handleCustomSearch = (e) => {
    e.preventDefault();
    if (customPrefix) {
      setPrefix('');
      fetchIndices(customPrefix);
    }
  };

  // Current source prefix for preview
  const currentSourcePrefix = activePrefix !== '*' ? activePrefix : '';

  // Compute latest versions and conflict map
  const { latestSet, conflictMap } = useMemo(() => {
    const allNames = indices.map((i) => i.index);
    const latest = stripVersion
      ? computeLatestVersions(allNames, currentSourcePrefix, targetPrefix)
      : new Set(allNames);

    // Build conflict map: targetName → [sourceNames]
    const targetGroups = {};
    for (const name of allNames) {
      const target = computeTargetName(name, currentSourcePrefix, targetPrefix, stripVersion);
      if (!targetGroups[target]) targetGroups[target] = [];
      targetGroups[target].push(name);
    }
    // Only keep groups with more than 1 source
    const conflicts = {};
    for (const [target, sources] of Object.entries(targetGroups)) {
      if (sources.length > 1) {
        for (const s of sources) {
          conflicts[s] = { target, count: sources.length, isLatest: latest.has(s) };
        }
      }
    }

    return { latestSet: latest, conflictMap: conflicts };
  }, [indices, currentSourcePrefix, targetPrefix, stripVersion]);

  const toggleIndex = (name) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const selectLatestOnly = () => {
    setSelected(new Set(latestSet));
  };

  const toggleAll = () => {
    if (selected.size === indices.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(indices.map((i) => i.index)));
    }
  };

  const handleContinue = () => {
    const renameConfig = {
      sourcePrefix: currentSourcePrefix,
      targetPrefix,
      stripVersion,
      cloneAliases,
    };
    onSelect(Array.from(selected), mode, renameConfig);
  };

  const hasConflicts = Object.keys(conflictMap).length > 0;

  return (
    <div className="card slide-up">
      <h2 className="card-title">Select Indices</h2>
      <p className="card-subtitle">
        Choose which indices to clone and the clone mode
      </p>

      <div className="toolbar">
        <div className="prefix-filter">
          {COMMON_PREFIXES.map((p) => (
            <button
              key={p}
              className={`prefix-btn ${prefix === p ? 'active' : ''}`}
              onClick={() => { setPrefix(p); setCustomPrefix(''); }}
            >
              {p}*
            </button>
          ))}
          <button
            className={`prefix-btn ${!prefix && !customPrefix ? 'active' : ''}`}
            onClick={() => { setPrefix(''); setCustomPrefix(''); fetchIndices('*'); }}
          >
            All
          </button>
        </div>

        <form onSubmit={handleCustomSearch} style={{ display: 'flex', gap: '0.4rem' }}>
          <input
            className="form-input"
            style={{ width: '180px', padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
            placeholder="Custom prefix..."
            value={customPrefix}
            onChange={(e) => setCustomPrefix(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary" style={{ padding: '0.35rem 0.65rem' }}>
            Search
          </button>
        </form>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Mode:</label>
          <select className="mode-select" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="full">Full (mapping + data)</option>
            <option value="data-only">Data only</option>
            <option value="mapping-only">Mapping only</option>
            <option value="override">⚠ Override (delete local → replace all)</option>
          </select>
        </div>
      </div>

      {/* ── Rename Configuration ── */}
      <div className="rename-config">
        <div className="rename-config-title">
          <span className="rename-icon">🔀</span>
          Index Rename
        </div>
        <div className="rename-config-body">
          <div className="rename-field">
            <label>Target Prefix</label>
            <input
              className="form-input"
              style={{ padding: '0.35rem 0.65rem', fontSize: '0.82rem' }}
              placeholder="dev_"
              value={targetPrefix}
              onChange={(e) => setTargetPrefix(e.target.value)}
            />
          </div>
          <div className="rename-field">
            <label className="checkbox-label">
              <input
                type="checkbox"
                className="checkbox"
                checked={stripVersion}
                onChange={(e) => setStripVersion(e.target.checked)}
              />
              Strip version suffix <code>_v1</code>, <code>-v2</code>, ...
            </label>
          </div>
          <div className="rename-field">
            <label className="checkbox-label">
              <input
                type="checkbox"
                className="checkbox"
                checked={cloneAliases}
                onChange={(e) => setCloneAliases(e.target.checked)}
              />
              Clone aliases <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>(replace prefix in alias names)</span>
            </label>
          </div>
          {selected.size > 0 && (
            <div className="rename-preview">
              <div className="rename-preview-title">Preview:</div>
              {Array.from(selected).slice(0, 5).map((idx) => {
                const target = computeTargetName(idx, currentSourcePrefix, targetPrefix, stripVersion);
                const changed = idx !== target;
                return (
                  <div className="rename-preview-item" key={idx}>
                    <span className="rename-source">{idx}</span>
                    <span className="rename-arrow">→</span>
                    <span className={`rename-target ${changed ? 'changed' : ''}`}>{target}</span>
                  </div>
                );
              })}
              {selected.size > 5 && (
                <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', paddingLeft: '0.5rem' }}>
                  ... and {selected.size - 5} more
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="connection-status error">
          <span className="dot" />
          {error}
        </div>
      )}

      {loading && (
        <div className="loading-overlay">
          <span className="spinner" />
          Loading indices...
        </div>
      )}

      {!loading && indices.length > 0 && (
        <>
          <div className="select-all-row">
            <input
              type="checkbox"
              className="checkbox"
              checked={selected.size === indices.length && indices.length > 0}
              onChange={toggleAll}
            />
            <span>
              Select all ({indices.length} indices)
              {selected.size > 0 && ` — ${selected.size} selected`}
            </span>
            {stripVersion && hasConflicts && (
              <button
                className="btn btn-accent"
                style={{ marginLeft: 'auto', padding: '0.3rem 0.7rem', fontSize: '0.78rem' }}
                onClick={selectLatestOnly}
              >
                ⚡ Select latest versions only
              </button>
            )}
          </div>

          <table className="index-table">
            <thead>
              <tr>
                <th style={{ width: '40px' }}></th>
                <th>Index</th>
                <th>Target Name</th>
                <th>Docs</th>
                <th>Size</th>
                <th>Health</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              {indices.map((idx) => {
                const target = computeTargetName(idx.index, currentSourcePrefix, targetPrefix, stripVersion);
                const renamed = idx.index !== target;
                const conflict = conflictMap[idx.index];
                const isOldVersion = conflict && !conflict.isLatest;

                return (
                  <tr key={idx.index} className={isOldVersion && selected.has(idx.index) ? 'row-warn' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        className="checkbox"
                        checked={selected.has(idx.index)}
                        onChange={() => toggleIndex(idx.index)}
                      />
                    </td>
                    <td className="index-name">
                      {idx.index}
                      {conflict && conflict.isLatest && (
                        <span className="badge badge-latest" title={`Latest of ${conflict.count} versions`}>latest</span>
                      )}
                      {isOldVersion && (
                        <span className="badge badge-old" title="Older version — a newer version exists">old</span>
                      )}
                    </td>
                    <td>
                      <span className={`index-target-name ${renamed ? 'renamed' : ''}`}>
                        {target}
                      </span>
                      {isOldVersion && selected.has(idx.index) && (
                        <span className="conflict-warn" title="Another selected index will also write to this target">⚠ conflict</span>
                      )}
                    </td>
                    <td>{Number(idx['docs.count'] || 0).toLocaleString()}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{idx['store.size'] || '—'}</td>
                    <td>
                      <span className={`health-dot ${idx.health}`} />
                      {idx.health}
                    </td>
                    <td>
                      {idx.existsOnTarget ? (
                        <span className="badge badge-exists">exists</span>
                      ) : (
                        <span className="badge badge-new">new</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {!loading && indices.length === 0 && !error && (
        <div className="loading-overlay" style={{ color: 'var(--text-dim)' }}>
          No indices found matching this prefix
        </div>
      )}

      <div className="btn-group">
        <button className="btn btn-secondary" onClick={onBack}>
          ← Back
        </button>
        <button
          className="btn btn-primary"
          disabled={selected.size === 0}
          onClick={handleContinue}
        >
          Preview Changes ({selected.size}) →
        </button>
      </div>
    </div>
  );
}
