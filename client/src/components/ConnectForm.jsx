import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

export default function ConnectForm({ onConnect }) {
  const [sourceUrl, setSourceUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [targetUrl, setTargetUrl] = useState('http://localhost:9200');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const data = await invoke('connect', { sourceUrl, apiKey, targetUrl });
      
      const payload = {
        credentials: { sourceUrl, apiKey, targetUrl },
        ...data
      };

      setResult(payload);

      // Auto-advance after a brief delay to show success
      setTimeout(() => onConnect(payload), 800);
    } catch (err) {
      setError(err.message || 'Network error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card slide-up">
      <h2 className="card-title">Connect to Elasticsearch</h2>
      <p className="card-subtitle">
        Enter your cloud ES credentials and local target URL
      </p>

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="sourceUrl">Source URL (Cloud)</label>
          <input
            id="sourceUrl"
            className="form-input"
            type="url"
            placeholder="https://your-cloud-es.example.com:9200"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="apiKey">API Key</label>
          <input
            id="apiKey"
            className="form-input"
            type="password"
            placeholder="Enter your Elasticsearch API key"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="targetUrl">Target URL (Local)</label>
          <input
            id="targetUrl"
            className="form-input"
            type="url"
            placeholder="http://localhost:9200"
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            required
          />
        </div>

        {error && (
          <div className="connection-status error">
            <span className="dot" />
            {error}
          </div>
        )}

        {result && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <div className="connection-status success">
              <span className="dot" />
              Source: {result.source.cluster} (ES {result.source.version})
            </div>
            <div className="connection-status success">
              <span className="dot" />
              Target: {result.target.cluster} (ES {result.target.version})
            </div>
          </div>
        )}

        <div className="btn-group">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading || !sourceUrl || !apiKey}
          >
            {loading && <span className="spinner" />}
            {loading ? 'Connecting...' : 'Connect'}
          </button>
        </div>
      </form>
    </div>
  );
}
