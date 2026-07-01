import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';

function computeTargetName(sourceIndex, sourcePrefix, targetPrefix, stripVersion) {
  let name = sourceIndex;
  if (sourcePrefix) {
    name = name.replace(new RegExp(`^${sourcePrefix}`), targetPrefix);
  }
  if (stripVersion) {
    name = name.replace(/[-_]v\d+$/, '');
  }
  return name;
}

export default function PreviewPanel({ credentials, indices, mode, renameConfig, onConfirm, onBack }) {
  const [previews, setPreviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(new Set());

  const { sourcePrefix = '', targetPrefix = '', stripVersion = false } = renameConfig || {};

  useEffect(() => {
    fetchPreviews();
  }, []);

  const fetchPreviews = async () => {
    try {
      const data = await invoke('preview_indices', {
        sourceUrl: credentials.sourceUrl,
        apiKey: credentials.apiKey,
        targetUrl: credentials.targetUrl,
        indices: indices,
        renameConfig: renameConfig,
      });
      setPreviews(data || []);
      // Expand first by default
      if (data?.length) {
        setExpanded(new Set([data[0].index]));
      }
    } catch (err) {
      setError(err || 'Failed to fetch previews');
    } finally {
      setLoading(false);
    }
  };

  const toggleExpand = (name) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const modeLabel = {
    full: 'Delete & recreate with source mapping + data',
    'data-only': 'Clear existing data, insert source data (keep local mapping)',
    'mapping-only': 'Recreate with source mapping (no data)',
    override: 'Delete all local indices & data → replace entirely from source',
  };

  if (loading) {
    return (
      <div className="card slide-up">
        <div className="loading-overlay">
          <span className="spinner" />
          Analyzing mapping differences...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="card slide-up">
        <div className="connection-status error">
          <span className="dot" />
          {error}
        </div>
        <div className="btn-group">
          <button className="btn btn-secondary" onClick={onBack}>← Back</button>
        </div>
      </div>
    );
  }

  const totalSourceDocs = previews.reduce((s, p) => s + p.sourceDocs, 0);
  const totalTargetDocs = previews.reduce((s, p) => s + p.targetDocs, 0);

  return (
    <div className="slide-up">
      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 className="card-title">Preview Changes</h2>
        <p className="card-subtitle">
          Mode: <strong>{mode}</strong> — {modeLabel[mode]}
        </p>

        <div className="data-summary">
          <div className="data-summary-item">
            <div className="value">{indices.length}</div>
            <div className="label">Indices</div>
          </div>
          <div className="data-summary-item">
            <div className="value" style={{ color: 'var(--accent)' }}>
              {totalSourceDocs.toLocaleString()}
            </div>
            <div className="label">Source Docs</div>
          </div>
          <div className="data-summary-item">
            <div className="value" style={{ color: 'var(--text-secondary)' }}>
              {totalTargetDocs.toLocaleString()}
            </div>
            <div className="label">Target Docs</div>
          </div>
        </div>
      </div>

      {mode === 'override' && (
        <div className="override-warning">
          <div style={{ fontSize: '1.5rem' }}>⚠️</div>
          <div>
            <strong>Override Mode</strong>
            <p style={{ margin: '0.25rem 0 0', opacity: 0.85, fontSize: '0.82rem' }}>
              All selected indices on <strong>local</strong> will be <strong>permanently deleted</strong> and
              recreated with mapping + data from <strong>source</strong>. This action cannot be undone.
            </p>
          </div>
        </div>
      )}

      <div className="preview-list">
        {previews.map((p) => {
          const diff = p.mappingDiff || {};
          const isExpanded = expanded.has(p.index);
          const isNew = diff.exists && !diff.exists.target;
          const targetName = computeTargetName(p.index, sourcePrefix, targetPrefix, stripVersion);
          const isRenamed = p.index !== targetName;

          return (
            <div className="preview-card fade-in" key={p.index}>
              <div className="preview-header" onClick={() => toggleExpand(p.index)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                  <span style={{ color: 'var(--text-dim)', fontSize: '0.85rem' }}>
                    {isExpanded ? '▼' : '▶'}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <h3>{p.index}</h3>
                    {isRenamed && (
                      <div className="rename-target-line">
                        → <span className="rename-target changed">{targetName}</span>
                      </div>
                    )}
                  </div>
                  {isNew && <span className="badge badge-new">new index</span>}
                </div>
                <div className="preview-stats">
                  <span className="preview-stat">
                    <span className="count" style={{ color: 'var(--accent)' }}>
                      {p.sourceDocs.toLocaleString()}
                    </span>{' '}
                    source docs
                  </span>
                  {!isNew && (
                    <>
                      <span className="preview-stat">
                        <span className="count">{p.targetDocs.toLocaleString()}</span> target docs
                      </span>
                      {diff.added?.length > 0 && (
                        <span className="preview-stat" style={{ color: 'var(--added)' }}>
                          +{diff.added.length} fields
                        </span>
                      )}
                      {diff.changed?.length > 0 && (
                        <span className="preview-stat" style={{ color: 'var(--changed)' }}>
                          ~{diff.changed.length} changed
                        </span>
                      )}
                      {diff.removed?.length > 0 && (
                        <span className="preview-stat" style={{ color: 'var(--removed)' }}>
                          -{diff.removed.length} removed
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="preview-body">
                  {isNew ? (
                    <div className="diff-empty">
                      ✨ This index does not exist on target — it will be created with source mapping
                    </div>
                  ) : (
                    <>
                      {(mode === 'full' || mode === 'mapping-only' || mode === 'override') && (
                        <div className="diff-section">
                          <h4>Mapping Differences</h4>
                          {(!diff.added?.length && !diff.removed?.length && !diff.changed?.length) ? (
                            <div className="diff-empty">No mapping differences — mappings are identical</div>
                          ) : (
                            <>
                              {diff.added?.map((f) => (
                                <div className="diff-item added" key={f}>
                                  <span className="diff-icon">+</span>
                                  <span>{f}</span>
                                  <span style={{ marginLeft: 'auto', opacity: 0.6, fontSize: '0.75rem' }}>
                                    {diff.sourceFields?.[f]?.type || 'object'}
                                  </span>
                                </div>
                              ))}
                              {diff.removed?.map((f) => (
                                <div className="diff-item removed" key={f}>
                                  <span className="diff-icon">−</span>
                                  <span>{f}</span>
                                </div>
                              ))}
                              {diff.changed?.map((c) => (
                                <div className="diff-item changed" key={c.field}>
                                  <span className="diff-icon">~</span>
                                  <span>{c.field}</span>
                                  <span style={{ marginLeft: 'auto', opacity: 0.7, fontSize: '0.72rem', fontFamily: 'var(--font-mono)' }}>
                                    {c.target?.type || '?'} → {c.source?.type || '?'}
                                  </span>
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      )}

                      {(mode === 'full' || mode === 'data-only' || mode === 'override') && (
                        <div className="data-summary" style={{ marginTop: '1rem' }}>
                          <div className="data-summary-item">
                            <div className="value" style={{ color: 'var(--accent)' }}>
                              {p.sourceDocs.toLocaleString()}
                            </div>
                            <div className="label">Source Docs</div>
                          </div>
                          <div className="data-summary-item">
                            <div className="value">{p.targetDocs.toLocaleString()}</div>
                            <div className="label">Target Docs</div>
                          </div>
                          <div className="data-summary-item">
                            <div className="value" style={{
                              color: p.sourceDocs > p.targetDocs ? 'var(--added)' : p.sourceDocs < p.targetDocs ? 'var(--warning)' : 'var(--text-dim)'
                            }}>
                              {p.sourceDocs >= p.targetDocs ? '+' : ''}
                              {(p.sourceDocs - p.targetDocs).toLocaleString()}
                            </div>
                            <div className="label">Difference</div>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="btn-group" style={{ marginTop: '1.5rem' }}>
        <button className="btn btn-secondary" onClick={onBack}>
          ← Back
        </button>
        <button className="btn btn-danger" onClick={() => onConfirm(previews)}>
          🚀 Start Clone ({indices.length} indices)
        </button>
      </div>
    </div>
  );
}
