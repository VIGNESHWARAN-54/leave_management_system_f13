import React, { useMemo, useState } from 'react';
import StatusBadge from './StatusBadge';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function pad(n) {
  return String(n).padStart(2, '0');
}

function buildCalendarDays(year, month) {
  const firstDay = new Date(year, month, 1);
  const startDow = firstDay.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [];

  for (let i = 0; i < startDow; i++) {
    const d = new Date(year, month, i - startDow + 1);
    cells.push({
      dateStr: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      day: d.getDate(),
      inMonth: false
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      dateStr: `${year}-${pad(month + 1)}-${pad(day)}`,
      day,
      inMonth: true
    });
  }

  while (cells.length % 7 !== 0) {
    const nextOffset = cells.length - startDow - daysInMonth + 1;
    const d = new Date(year, month + 1, nextOffset);
    cells.push({
      dateStr: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      day: d.getDate(),
      inMonth: false
    });
  }

  return cells;
}

export default function ManagerHrDashboard({
  user,
  leaveConfig,
  allRequests,
  onDecide,
  onUpdateConfig,
  onRunCarryForward
}) {
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [showPendingOnCal, setShowPendingOnCal] = useState(true);
  const [typeFilter, setTypeFilter] = useState('all');
  const [reportStatusFilter, setReportStatusFilter] = useState('all');
  const [busyId, setBusyId] = useState(null);
  const [banner, setBanner] = useState(null);
  const [editingQuota, setEditingQuota] = useState({});

  const isManagerOrHr = user.role === 'manager' || user.role === 'hr_admin';
  const isHrAdmin = user.role === 'hr_admin';

  const colorByType = useMemo(() => {
    const map = {};
    leaveConfig.forEach((c) => {
      map[c.leave_type] = c.color || '#3b82f6';
    });
    return map;
  }, [leaveConfig]);

  const pendingRequests = useMemo(() => {
    if (!isManagerOrHr) return [];
    return allRequests.filter((r) => {
      if (user.role === 'manager') return r.status === 'PENDING_MANAGER';
      return r.status === 'PENDING_HR' || r.status === 'PENDING_MANAGER';
    });
  }, [allRequests, user.role, isManagerOrHr]);

  const calendarCells = useMemo(() => buildCalendarDays(calYear, calMonth), [calYear, calMonth]);

  const calendarEventsByDate = useMemo(() => {
    const map = {};
    const eligible = allRequests.filter((r) => {
      if (typeFilter !== 'all' && r.leave_type !== typeFilter) return false;
      if (r.status === 'APPROVED') return true;
      if (showPendingOnCal && (r.status === 'PENDING_MANAGER' || r.status === 'PENDING_HR')) return true;
      return false;
    });

    calendarCells.forEach((cell) => {
      map[cell.dateStr] = eligible.filter(
        (r) => cell.dateStr >= r.start_date && cell.dateStr <= r.end_date
      );
    });
    return map;
  }, [allRequests, calendarCells, showPendingOnCal, typeFilter]);

  function changeMonth(delta) {
    const d = new Date(calYear, calMonth + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  }

  async function handleAction(req, action) {
    let comment = '';
    if (action === 'reject') {
      comment = window.prompt(`Optional rejection reason for ${req.request_id}:`, 'Team capacity conflict') || '';
    }
    setBusyId(req.request_id);
    setBanner(null);
    try {
      const updated = await onDecide({
        request_id: req.request_id,
        employee_id: req.employee_id,
        action,
        reviewer_role: user.role,
        comment
      });
      setBanner({
        type: action === 'approve' ? 'success' : 'warning',
        text: `${updated.request_id} updated → Status: ${updated.status}`
      });
    } catch (err) {
      setBanner({ type: 'danger', text: err.message });
    } finally {
      setBusyId(null);
    }
  }

  function downloadCsvReport() {
    const rows = allRequests.filter(
      (r) => reportStatusFilter === 'all' || r.status === reportStatusFilter
    );

    const headers = [
      'request_id',
      'employee_id',
      'employee_name',
      'leave_type',
      'start_date',
      'end_date',
      'days',
      'status',
      'requires_hr_approval',
      'manager_decision',
      'hr_decision',
      'reason',
      'rejection_reason'
    ];

    const escapeCsv = (val) => {
      const str = String(val ?? '');
      return `"${str.replace(/"/g, '""')}"`;
    };

    const csvContent = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leave-report-${calYear}-${pad(calMonth + 1)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function saveQuota(cfg) {
    const raw = editingQuota[cfg.leave_type];
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return;
    try {
      await onUpdateConfig(cfg.leave_type, { annual_quota: num });
      setEditingQuota((prev) => {
        const next = { ...prev };
        delete next[cfg.leave_type];
        return next;
      });
      setBanner({
        type: 'success',
        text: `Updated ${cfg.display_name} annual quota to ${num} days in leave_config.`
      });
    } catch (err) {
      setBanner({ type: 'danger', text: err.message });
    }
  }

  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      {banner && <div className={`alert alert-${banner.type}`}>{banner.text}</div>}

      {/* Top Action Bar & Downloadable Report */}
      <div className="card">
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 className="card-title">
              {isManagerOrHr ? 'Manager & HR Operations Console' : 'Team Absence Calendar'}
            </h2>
            <p className="card-subtitle">
              Signed in as <strong>{user.name}</strong> ({user.role.toUpperCase()})
            </p>
          </div>

          {isManagerOrHr && (
            <div className="stack-row">
              <select
                className="select"
                style={{ width: 'auto' }}
                value={reportStatusFilter}
                onChange={(e) => setReportStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="APPROVED">Approved Only</option>
                <option value="PENDING_MANAGER">Pending Manager</option>
                <option value="PENDING_HR">Pending HR</option>
                <option value="REJECTED">Rejected</option>
                <option value="AUTO_REJECTED">Auto-Rejected</option>
              </select>
              <button className="btn btn-primary" onClick={downloadCsvReport}>
                Download Leave Report (CSV)
              </button>
              {isHrAdmin && (
                <button
                  className="btn btn-outline"
                  onClick={async () => {
                    try {
                      const res = await onRunCarryForward();
                      setBanner({
                        type: 'info',
                        text: `Weekly carry-forward job ran (${res.creditedCount} eligible record(s) processed).`
                      });
                    } catch (err) {
                      setBanner({ type: 'danger', text: err.message });
                    }
                  }}
                >
                  Trigger Weekly Carry-Forward
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Pending Approvals List (Manager & HR Admin only) */}
      {isManagerOrHr && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Pending Approvals Queue ({pendingRequests.length})</h2>
              <p className="card-subtitle">
                Leaves &gt; 5 days escalate from Manager to HR Admin via AWS Step Functions
              </p>
            </div>
          </div>

          {pendingRequests.length === 0 ? (
            <p className="muted-text">No pending approvals in your queue right now.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Request</th>
                    <th>Employee</th>
                    <th>Type & Dates</th>
                    <th>Days</th>
                    <th>Stage</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingRequests.map((req) => {
                    const canAct =
                      user.role === 'hr_admin'
                        ? req.status === 'PENDING_HR' || req.status === 'PENDING_MANAGER'
                        : req.status === 'PENDING_MANAGER';
                    return (
                      <tr key={req.request_id}>
                        <td>
                          <strong>{req.request_id}</strong>
                          <div className="muted-text">{req.reason}</div>
                        </td>
                        <td>
                          <strong>{req.employee_name}</strong>
                          <div className="muted-text">{req.employee_id}</div>
                        </td>
                        <td>
                          <span style={{ textTransform: 'capitalize', fontWeight: 600 }}>
                            {req.leave_type}
                          </span>
                          <div className="muted-text">
                            {req.start_date} → {req.end_date}
                          </div>
                        </td>
                        <td>
                          <strong>{req.days}d</strong>
                          {req.requires_hr_approval && (
                            <div style={{ fontSize: '0.72rem', color: '#7c3aed', fontWeight: 600 }}>
                              &gt;5d (Mgr + HR)
                            </div>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={req.status} />
                        </td>
                        <td>
                          <div className="stack-row">
                            <button
                              className="btn btn-success btn-sm"
                              disabled={!canAct || busyId === req.request_id}
                              onClick={() => handleAction(req, 'approve')}
                            >
                              Approve
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              disabled={!canAct || busyId === req.request_id}
                              onClick={() => handleAction(req, 'reject')}
                            >
                              Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Live Team Absence Calendar */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              Team Absence Calendar — {MONTH_NAMES[calMonth]} {calYear}
            </h2>
            <p className="card-subtitle">
              Shows who is on leave each day across the organization
            </p>
          </div>

          <div className="stack-row">
            <label className="stack-row muted-text" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showPendingOnCal}
                onChange={(e) => setShowPendingOnCal(e.target.checked)}
              />
              Show Pending
            </label>
            <select
              className="select"
              style={{ width: 'auto', padding: '0.35rem 0.6rem', fontSize: '0.82rem' }}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="all">All Leave Types</option>
              {leaveConfig.map((c) => (
                <option key={c.leave_type} value={c.leave_type}>
                  {c.display_name}
                </option>
              ))}
            </select>
            <button className="btn btn-outline btn-sm" onClick={() => changeMonth(-1)}>
              ◀ Prev
            </button>
            <button
              className="btn btn-outline btn-sm"
              onClick={() => {
                setCalYear(today.getFullYear());
                setCalMonth(today.getMonth());
              }}
            >
              Today
            </button>
            <button className="btn btn-outline btn-sm" onClick={() => changeMonth(1)}>
              Next ▶
            </button>
          </div>
        </div>

        <div className="calendar-grid">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dow) => (
            <div className="calendar-dow" key={dow}>
              {dow}
            </div>
          ))}
          {calendarCells.map((cell) => {
            const events = calendarEventsByDate[cell.dateStr] || [];
            const isToday = cell.dateStr === todayStr;
            return (
              <div
                key={cell.dateStr}
                className={`calendar-cell ${cell.inMonth ? '' : 'muted'}`}
              >
                <div className={`calendar-day-num ${isToday ? 'today' : ''}`}>{cell.day}</div>
                {events.map((ev) => {
                  const isPending = ev.status !== 'APPROVED';
                  return (
                    <div
                      key={`${cell.dateStr}-${ev.request_id}`}
                      className={`cal-chip ${isPending ? 'pending' : ''}`}
                      style={{ background: colorByType[ev.leave_type] || '#3b82f6' }}
                      title={`${ev.employee_name} — ${ev.leave_type} (${ev.status})`}
                    >
                      {ev.employee_name.split(' ')[0]} · {ev.leave_type}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Dynamic Leave Rules Configuration Table (HR Admin only editable) */}
      {isHrAdmin && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Leave Type Rules (DynamoDB leave_config)</h2>
              <p className="card-subtitle">
                HR Admin can adjust annual quotas without any code changes
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Leave Type</th>
                  <th>Annual Quota (Days)</th>
                  <th>Carry Forward</th>
                  <th>HR Escalation Threshold</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {leaveConfig.map((cfg) => (
                  <tr key={cfg.leave_type}>
                    <td>
                      <strong>{cfg.display_name}</strong>
                      <div className="muted-text">{cfg.description}</div>
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        className="input"
                        style={{ width: '90px' }}
                        value={editingQuota[cfg.leave_type] ?? cfg.annual_quota}
                        onChange={(e) =>
                          setEditingQuota((prev) => ({
                            ...prev,
                            [cfg.leave_type]: e.target.value
                          }))
                        }
                      />
                    </td>
                    <td>
                      {cfg.carry_forward_allowed
                        ? `Yes (max ${cfg.max_carry_forward}d)`
                        : 'No'}
                    </td>
                    <td>&gt; {cfg.requires_hr_over_days} days</td>
                    <td>
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={() => saveQuota(cfg)}
                      >
                        Save Rule
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
