import React, { useState } from 'react';
import {
  clearRuntimeAwsConfig,
  getAwsConfig,
  saveRuntimeAwsConfig
} from '../config/awsConfig';

export default function AwsSettingsModal({ onClose, onSaved }) {
  const initial = getAwsConfig();
  const [form, setForm] = useState(initial);

  function handleSave(e) {
    e.preventDefault();
    saveRuntimeAwsConfig(form);
    onSaved();
    onClose();
  }

  function handleReset() {
    clearRuntimeAwsConfig();
    onSaved();
    onClose();
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="card-header">
          <div>
            <h2 className="card-title">AWS Production Configuration</h2>
            <p className="card-subtitle">
              Configure your live API Gateway Invoke URL and Amazon Cognito endpoints
            </p>
          </div>
          <button className="btn btn-outline btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <form onSubmit={handleSave}>
          <div className="form-group">
            <label className="form-label">API Gateway Base Invoke URL</label>
            <input
              className="input"
              placeholder="https://abc123.execute-api.us-east-1.amazonaws.com"
              value={form.apiBaseUrl}
              onChange={(e) => setForm({ ...form, apiBaseUrl: e.target.value })}
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Cognito Region</label>
              <input
                className="input"
                placeholder="us-east-1"
                value={form.cognitoRegion}
                onChange={(e) => setForm({ ...form, cognitoRegion: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Cognito User Pool ID</label>
              <input
                className="input"
                placeholder="us-east-1_XXXXXXXXX"
                value={form.userPoolId}
                onChange={(e) => setForm({ ...form, userPoolId: e.target.value })}
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Cognito App Client ID</label>
            <input
              className="input"
              placeholder="1a2b3c4d5e6f7g8h9i0j"
              value={form.clientId}
              onChange={(e) => setForm({ ...form, clientId: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Cognito Hosted UI Domain</label>
            <input
              className="input"
              placeholder="https://leaveflow-auth.auth.us-east-1.amazoncognito.com"
              value={form.cognitoDomain}
              onChange={(e) => setForm({ ...form, cognitoDomain: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">OAuth Redirect URI</label>
            <input
              className="input"
              placeholder="http://localhost:5173/"
              value={form.redirectUri}
              onChange={(e) => setForm({ ...form, redirectUri: e.target.value })}
            />
          </div>

          <div className="stack-row" style={{ justifyContent: 'space-between', marginTop: '1rem' }}>
            <button type="button" className="btn btn-outline" onClick={handleReset}>
              Reset to .env Defaults
            </button>
            <div className="stack-row">
              <button type="button" className="btn btn-outline" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save Configuration
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
