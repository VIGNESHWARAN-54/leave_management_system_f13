import React, { useCallback, useEffect, useState } from 'react';
import Navbar from './components/Navbar';
import EmployeeDashboard from './components/EmployeeDashboard';
import ManagerHrDashboard from './components/ManagerHrDashboard';
import AwsSettingsModal from './components/AwsSettingsModal';
import { apiService } from './services/apiService';
import {
  getCurrentSession,
  handleCognitoCallbackIfPresent,
  loginWithCognitoPassword,
  logoutCognito,
  startCognitoLogin
} from './services/authService';
import { getAwsConfig } from './config/awsConfig';

export default function App() {
  const [session, setSession] = useState(() => getCurrentSession());
  const [activeTab, setActiveTab] = useState('employee');
  const [leaveConfig, setLeaveConfig] = useState([]);
  const [balances, setBalances] = useState([]);
  const [myRequests, setMyRequests] = useState([]);
  const [allRequests, setAllRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showAwsModal, setShowAwsModal] = useState(false);

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const awsConfig = getAwsConfig();
  const isConfigured = Boolean(awsConfig.apiBaseUrl && awsConfig.clientId && awsConfig.cognitoRegion);
  const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

  const loadData = useCallback(async (currentSession) => {
    const activeSess = currentSession || getCurrentSession();
    setSession(activeSess);

    if (!activeSess?.user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [cfg, bals, empReqs, everyReq] = await Promise.all([
        apiService.getLeaveConfig(),
        apiService.getEmployeeBalances(activeSess.user.employee_id),
        apiService.getEmployeeRequests(activeSess.user.employee_id),
        apiService.getAllRequests()
      ]);
      setLeaveConfig(cfg);
      setBalances(bals);
      setMyRequests(empReqs);
      setAllRequests(everyReq);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    async function init() {
      try {
        const callbackSession = await handleCognitoCallbackIfPresent();
        const active = callbackSession || getCurrentSession();
        if (active?.user?.role === 'manager' || active?.user?.role === 'hr_admin') {
          setActiveTab('manager');
        }
        await loadData(active);
      } catch (err) {
        setError(err.message);
        setLoading(false);
      }
    }
    init();
  }, [loadData]);

  async function handlePasswordSignIn(e) {
    e.preventDefault();
    setSigningIn(true);
    setError(null);
    try {
      const nextSession = await loginWithCognitoPassword(loginEmail, loginPassword);
      if (nextSession?.user?.role === 'manager' || nextSession?.user?.role === 'hr_admin') {
        setActiveTab('manager');
      } else {
        setActiveTab('employee');
      }
      setLoginPassword('');
      await loadData(nextSession);
    } catch (err) {
      setError(err.message);
    } finally {
      setSigningIn(false);
    }
  }

  async function handleApplyLeave(payload) {
    const result = await apiService.applyForLeave(session.user, payload);
    await loadData(session);
    return result;
  }

  async function handleDecide(params) {
    const result = await apiService.decideLeaveRequest(params);
    await loadData(session);
    return result;
  }

  async function handleUpdateConfig(leaveType, updates) {
    await apiService.updateLeaveConfig(leaveType, updates);
    await loadData(session);
  }

  async function handleRunCarryForward() {
    const res = await apiService.runWeeklyCarryForwardJob();
    await loadData(session);
    return res;
  }

  return (
    <div className="app-shell">
      <Navbar
        session={session}
        activeTab={activeTab}
        setActiveTab={(tab) => {
          setActiveTab(tab);
          loadData(session);
        }}
        onOpenSettings={() => setShowAwsModal(true)}
        onCognitoLogin={() => startCognitoLogin().catch((e) => setError(e.message))}
        onLogout={() => {
          logoutCognito();
          setSession(null);
        }}
      />

      <main className="main-content">
        {error && (
          <div className="alert alert-danger">
            <strong>Error:</strong> {error}
          </div>
        )}

        {!session?.user ? (
          <div className="card" style={{ maxWidth: '460px', margin: '3rem auto' }}>
            <h2 className="card-title">Sign In — LeaveFlow (AWS Cognito)</h2>
            <p className="card-subtitle" style={{ marginBottom: '1.1rem' }}>
              Sign in with your Cognito email and password to access your portal.
            </p>

            {!isConfigured && (
              <div className="alert alert-warning">
                API Gateway URL or Cognito settings are not configured yet. Update{' '}
                <code>frontend/.env</code> or click <strong>AWS Config</strong>.
              </div>
            )}

            <form onSubmit={handlePasswordSignIn}>
              <div className="form-group">
                <label className="form-label">Email</label>
                <input
                  type="email"
                  className="input"
                  placeholder="name@company.com"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Password</label>
                <input
                  type="password"
                  className="input"
                  placeholder="Enter your Cognito password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  required
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={signingIn}
              >
                {signingIn ? 'Signing In...' : 'Sign In'}
              </button>
            </form>

            <div className="stack-row" style={{ marginTop: '0.9rem', justifyContent: 'space-between' }}>
              {isLocalhost && awsConfig.cognitoDomain && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => startCognitoLogin().catch((e) => setError(e.message))}
                >
                  Use Hosted UI
                </button>
              )}
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setShowAwsModal(true)}
              >
                AWS Config
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="card">Loading LeaveFlow data from AWS...</div>
        ) : activeTab === 'employee' ? (
          <EmployeeDashboard
            user={session.user}
            leaveConfig={leaveConfig}
            balances={balances}
            requests={myRequests}
            onApplyLeave={handleApplyLeave}
          />
        ) : (
          <ManagerHrDashboard
            user={session.user}
            leaveConfig={leaveConfig}
            allRequests={allRequests}
            onDecide={handleDecide}
            onUpdateConfig={handleUpdateConfig}
            onRunCarryForward={handleRunCarryForward}
          />
        )}
      </main>

      {showAwsModal && (
        <AwsSettingsModal
          onClose={() => setShowAwsModal(false)}
          onSaved={() => loadData(getCurrentSession())}
        />
      )}
    </div>
  );
}
