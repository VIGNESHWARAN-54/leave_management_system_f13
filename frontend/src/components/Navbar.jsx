import React from 'react';

export default function Navbar({
  session,
  activeTab,
  setActiveTab,
  onOpenSettings,
  onCognitoLogin,
  onLogout
}) {
  const user = session?.user;
  const isManagerOrHr = user?.role === 'manager' || user?.role === 'hr_admin';

  return (
    <header className="navbar">
      <div className="brand">
        <div className="brand-icon">LF</div>
        <div>
          <div className="brand-title">LeaveFlow</div>
          <div className="brand-sub">Leave Management System (S3 + Cognito + Step Functions)</div>
        </div>
      </div>

      {user && (
        <div className="nav-tabs">
          <button
            className={`tab-btn ${activeTab === 'employee' ? 'active' : ''}`}
            onClick={() => setActiveTab('employee')}
          >
            Employee Portal
          </button>
          <button
            className={`tab-btn ${activeTab === 'manager' ? 'active' : ''}`}
            onClick={() => setActiveTab('manager')}
          >
            {isManagerOrHr ? 'Manager & HR Console' : 'Team Calendar'}
          </button>
        </div>
      )}

      <div className="nav-controls">
        <span className="mode-pill aws">AWS Production</span>

        {user && (
          <div className="stack-row">
            <span className="muted-text">
              <strong>{user.name}</strong> ({user.role.toUpperCase()})
            </span>
            <button className="btn btn-outline btn-sm" onClick={onLogout}>
              Sign Out
            </button>
          </div>
        )}

        <button className="btn btn-outline btn-sm" onClick={onOpenSettings}>
          AWS Config
        </button>
      </div>
    </header>
  );
}
