import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export default function CloneExecutor({ credentials, indices, mode, renameConfig, results, onDone, onReset }) {
  const [indexStates, setIndexStates] = useState({});
  const [logs, setLogs] = useState([]);
  const [completed, setCompleted] = useState(false);
  const [summary, setSummary] = useState(null);
  const startedRef = useRef(false);
  const logRef = useRef(null);

  const addLog = (level, message) => {
    setLogs((prev) => [...prev, { level, message, time: new Date().toLocaleTimeString() }]);
  };

  const startClone = async () => {
    const { sourcePrefix = '', targetPrefix = '', stripVersion = false, cloneAliases = true } = renameConfig || {};
    const unlistens = [];

    // Register event listeners
    unlistens.push(await listen('start', (e) => {
      const data = e.payload;
      addLog('info', `Starting clone: ${data.indices.length} indices, mode: ${data.mode}`);
    }));

    unlistens.push(await listen('index_start', (e) => {
      const data = e.payload;
      setIndexStates((prev) => ({
        ...prev,
        [data.index]: { status: 'running', cloned: 0, totalDocs: 0, errors: 0 },
      }));
      addLog('info', `[${data.current}/${data.total}] Starting "${data.index}"...`);
    }));

    unlistens.push(await listen('progress', (e) => {
      const data = e.payload;
      setIndexStates((prev) => ({
        ...prev,
        [data.index]: { ...prev[data.index], cloned: data.cloned, totalDocs: data.totalDocs, errors: data.errors },
      }));
    }));

    unlistens.push(await listen('log', (e) => {
      const data = e.payload;
      addLog(data.level, `[${data.index}] ${data.message}`);
    }));

    unlistens.push(await listen('index_done', (e) => {
      const data = e.payload;
      setIndexStates((prev) => ({
        ...prev,
        [data.index]: { ...prev[data.index], status: data.status, cloned: data.docs, duration: data.duration, errorDetails: data.errors },
      }));
    }));

    unlistens.push(await listen('complete', (e) => {
      const data = e.payload;
      setSummary(data);
      setCompleted(true);
      onDone(data);
      for (const unlisten of unlistens) unlisten();
      addLog('success', `✅ Clone complete! ${data.totalDocs.toLocaleString()} docs, ${data.totalErrors} errors`);
    }));

    try {
      await invoke('clone_indices', {
        sourceUrl: credentials.sourceUrl,
        apiKey: credentials.apiKey,
        targetUrl: credentials.targetUrl,
        indices,
        mode,
        batchSize: 1000,
        renameConfig: {
          sourcePrefix: sourcePrefix || null,
          targetPrefix: targetPrefix || null,
          stripVersion: stripVersion,
          cloneAliases: cloneAliases
        }
      });
    } catch (err) {
      addLog('error', err || 'Clone failed');
      setCompleted(true);
      for (const unlisten of unlistens) unlisten();
    }
  };

  useEffect(() => {
    if (!startedRef.current && !results) {
      startClone();
      startedRef.current = true;
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Auto-scroll logs
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs]);

  const getIcon = (level) => {
    switch (level) {
      case 'success': return '✔';
      case 'error': return '✖';
      case 'warn': return '⚠';
      default: return 'ℹ';
    }
  };

  if (results && completed) {
    // Show final summary
    return (
      <div className="slide-up">
        <div className="summary-card">
          <h2 style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>
            {summary?.totalErrors === 0 ? '✅' : '⚠️'} Clone Complete
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
            {summary?.totalErrors === 0
              ? 'All indices cloned successfully!'
              : `Completed with ${summary.totalErrors} error(s)`}
          </p>

          <div className="summary-stats">
            <div className="summary-stat">
              <div className="value" style={{ color: 'var(--accent)' }}>
                {summary?.results?.length || 0}
              </div>
              <div className="label">Indices</div>
            </div>
            <div className="summary-stat">
              <div className="value" style={{ color: 'var(--success)' }}>
                {(summary?.totalDocs || 0).toLocaleString()}
              </div>
              <div className="label">Documents</div>
            </div>
            <div className="summary-stat">
              <div className="value" style={{ color: summary?.totalErrors ? 'var(--error)' : 'var(--text-dim)' }}>
                {summary?.totalErrors || 0}
              </div>
              <div className="label">Errors</div>
            </div>
            <div className="summary-stat">
              <div className="value">
                {((summary?.totalDuration || 0) / 1000).toFixed(1)}s
              </div>
              <div className="label">Duration</div>
            </div>
          </div>
        </div>

        {/* Per-index results */}
        <div className="clone-progress" style={{ marginTop: '1rem' }}>
          {summary?.results?.map((r) => (
            <IndexResultCard key={r.index} result={r} />
          ))}
        </div>

        <div className="log-stream" ref={logRef} style={{ marginTop: '1rem' }}>
          {logs.map((l, i) => (
            <div className={`log-entry ${l.level}`} key={i}>
              <span className="log-icon">{getIcon(l.level)}</span>
              <span style={{ color: 'var(--text-dim)', fontSize: '0.7rem' }}>{l.time}</span>
              <span>{l.message}</span>
            </div>
          ))}
        </div>

        <div className="btn-group" style={{ marginTop: '1.5rem' }}>
          <button className="btn btn-primary" onClick={onReset}>
            ← Start New Clone
          </button>
        </div>
      </div>
    );
  }

  // In-progress view
  return (
    <div className="slide-up">
      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 className="card-title">Cloning in progress...</h2>
        <p className="card-subtitle">
          Mode: <strong>{mode}</strong> — {indices.length} indices
        </p>
      </div>

      <div className="clone-progress">
        {indices.map((idx) => {
          const state = indexStates[idx];
          if (!state) {
            return (
              <div className="clone-index-card" key={idx}>
                <div className="clone-index-header">
                  <span className="name">{idx}</span>
                  <span className="status pending">pending</span>
                </div>
                <div className="progress-bar">
                  <div className="progress-bar-fill" style={{ width: '0%' }} />
                </div>
              </div>
            );
          }

          const pct = state.totalDocs > 0
            ? Math.round((state.cloned / state.totalDocs) * 100)
            : state.status !== 'running' ? 100 : 0;

          const fillClass = state.status === 'success'
            ? 'done'
            : state.status === 'error'
              ? 'error'
              : '';

          return (
            <div className="clone-index-card" key={idx}>
              <div className="clone-index-header">
                <span className="name">{idx}</span>
                <span className={`status ${state.status}`}>
                  {state.status === 'running' && <span className="spinner" style={{ marginRight: '0.4rem' }} />}
                  {state.status}
                </span>
              </div>
              <div className="progress-bar">
                <div
                  className={`progress-bar-fill ${fillClass}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="progress-info">
                <span>{state.cloned.toLocaleString()} / {state.totalDocs.toLocaleString()} docs</span>
                <span>{pct}%</span>
                {state.errors > 0 && (
                  <span style={{ color: 'var(--error)' }}>{state.errors} errors</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="log-stream" ref={logRef}>
        {logs.map((l, i) => (
          <div className={`log-entry ${l.level}`} key={i}>
            <span className="log-icon">{getIcon(l.level)}</span>
            <span style={{ color: 'var(--text-dim)', fontSize: '0.7rem' }}>{l.time}</span>
            <span>{l.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function IndexResultCard({ result }) {
  const [showErrors, setShowErrors] = useState(false);
  const hasErrors = result.errors?.length > 0;

  return (
    <div className="clone-index-card">
      <div className="clone-index-header">
        <span className="name">{result.index}</span>
        <span className={`status ${result.status}`}>{result.status}</span>
      </div>
      <div className="progress-bar">
        <div
          className={`progress-bar-fill ${result.status === 'success' ? 'done' : result.status === 'error' ? 'error' : ''}`}
          style={{ width: '100%' }}
        />
      </div>
      <div className="progress-info">
        <span>{result.docs.toLocaleString()} docs cloned</span>
        <span>{(result.duration / 1000).toFixed(1)}s</span>
        {hasErrors && (
          <button
            onClick={() => setShowErrors(!showErrors)}
            style={{
              background: 'none', border: 'none', color: 'var(--error)',
              cursor: 'pointer', fontSize: '0.75rem', textDecoration: 'underline'
            }}
          >
            {result.errors.length} error(s) {showErrors ? '▲' : '▼'}
          </button>
        )}
      </div>
      {showErrors && hasErrors && (
        <div className="error-list">
          {result.errors.slice(0, 20).map((err, i) => (
            <div className="error-item" key={i}>
              {err.id && <strong>[{err.id}]</strong>}
              {err.error || err.reason || JSON.stringify(err)}
            </div>
          ))}
          {result.errors.length > 20 && (
            <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', padding: '0.4rem 0.6rem' }}>
              ... and {result.errors.length - 20} more errors
            </div>
          )}
        </div>
      )}
    </div>
  );
}
