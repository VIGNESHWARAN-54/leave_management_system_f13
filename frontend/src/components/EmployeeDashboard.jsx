import React, { useEffect, useMemo, useState } from 'react';
import StatusBadge from './StatusBadge';
import { calculateInclusiveDays } from '../utils/dateUtils';

export default function EmployeeDashboard({
  user,
  leaveConfig,
  balances,
  requests,
  onApplyLeave
}) {
  const [leaveType, setLeaveType] = useState(leaveConfig[0]?.leave_type || 'sick');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (leaveConfig.length > 0 && !leaveConfig.some((c) => c.leave_type === leaveType)) {
      setLeaveType(leaveConfig[0].leave_type);
    }
  }, [leaveConfig, leaveType]);

  const selectedConfig = useMemo(
    () => leaveConfig.find((c) => c.leave_type === leaveType) || leaveConfig[0],
    [leaveConfig, leaveType]
  );

  const requestedDays = useMemo(() => {
    if (!startDate || !endDate) return 0;
    return calculateInclusiveDays(startDate, endDate);
  }, [startDate, endDate]);

  const hrThreshold = selectedConfig?.requires_hr_over_days ?? 5;
  const needsHrApproval = requestedDays > hrThreshold;

  async function handleSubmit(e) {
    e.preventDefault();
    setFeedback(null);

    if (!startDate || !endDate) {
      setFeedback({ type: 'danger', text: 'Please select both start and end dates.' });
      return;
    }
    if (requestedDays <= 0) {
      setFeedback({ type: 'danger', text: 'End date must be on or after the start date.' });
      return;
    }
    if (!reason.trim()) {
      setFeedback({ type: 'danger', text: 'Please enter a brief reason for your leave.' });
      return;
    }

    setSubmitting(true);
    try {
      const result = await onApplyLeave({
        leave_type: leaveType,
        start_date: startDate,
        end_date: endDate,
        reason: reason.trim()
      });

      if (result.status === 'AUTO_REJECTED') {
        setFeedback({
          type: 'danger',
          text: `Request ${result.request_id} Auto-Rejected: ${result.rejection_reason}`
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Request ${result.request_id} submitted (${result.days} day(s)). Status: ${result.status}. Balance will only decrement upon final approval.`
        });
        setReason('');
      }
    } catch (err) {
      setFeedback({ type: 'danger', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {/* Balance Cards per Leave Type */}
      <div className="grid-4">
        {balances.map((bal) => {
          const total = bal.allocated + (bal.carry_forward || 0);
          const usedPct = total > 0 ? Math.min(100, Math.round((bal.used / total) * 100)) : 0;
          return (
            <div className="card balance-card" key={bal.leave_type}>
              <div className="balance-accent" style={{ background: bal.color || '#3b82f6' }} />
              <div className="balance-top">
                <span className="balance-type">{bal.display_name}</span>
                <span className="muted-text">{bal.year}</span>
              </div>
              <div className="balance-number">
                {bal.remaining}{' '}
                <span style={{ fontSize: '0.9rem', fontWeight: 500, color: '#64748b' }}>days left</span>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${usedPct}%`, background: bal.color || '#3b82f6' }}
                />
              </div>
              <div className="balance-meta">
                <span>Used: {bal.used} / {total}</span>
                <span>Pending: {bal.pending_days || 0}d</span>
              </div>
              {bal.carry_forward > 0 && (
                <div className="muted-text" style={{ marginTop: '0.25rem' }}>
                  Includes +{bal.carry_forward}d carry-forward
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="grid-2">
        {/* Apply for Leave Form */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Apply for Leave</h2>
              <p className="card-subtitle">
                Signed in as <strong>{user.name}</strong> ({user.employee_id})
              </p>
            </div>
          </div>

          {feedback && (
            <div className={`alert alert-${feedback.type}`}>{feedback.text}</div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label">Leave Type</label>
              <select
                className="select"
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value)}
                disabled={leaveConfig.length === 0}
              >
                {leaveConfig.map((cfg) => (
                  <option key={cfg.leave_type} value={cfg.leave_type}>
                    {cfg.display_name} ({cfg.annual_quota}d/yr)
                  </option>
                ))}
              </select>
              {selectedConfig?.description && (
                <div className="muted-text" style={{ marginTop: '0.3rem' }}>
                  {selectedConfig.description}
                </div>
              )}
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Start Date</label>
                <input
                  type="date"
                  className="input"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">End Date</label>
                <input
                  type="date"
                  className="input"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  required
                />
              </div>
            </div>

            {requestedDays > 0 && (
              <div className={`alert ${needsHrApproval ? 'alert-warning' : 'alert-info'}`}>
                <strong>Duration: {requestedDays} day(s)</strong> —{' '}
                {needsHrApproval
                  ? `Exceeds ${hrThreshold} days: Step Functions routes to Manager → HR Admin multi-level approval.`
                  : 'Standard workflow: Manager approval only.'}
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Reason</label>
              <textarea
                className="textarea"
                rows={3}
                placeholder="Briefly describe the reason for your leave..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%' }}
              disabled={submitting || leaveConfig.length === 0}
            >
              {submitting ? 'Submitting to Workflow...' : 'Submit Leave Request'}
            </button>
          </form>
        </div>

        {/* Leave History with Status Badges */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">My Leave History</h2>
              <p className="card-subtitle">
                Balances are decremented only after final approval
              </p>
            </div>
          </div>

          {requests.length === 0 ? (
            <p className="muted-text">No leave requests found yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Request</th>
                    <th>Type & Dates</th>
                    <th>Days</th>
                    <th>Workflow Stage</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((req) => (
                    <tr key={req.request_id}>
                      <td>
                        <strong>{req.request_id}</strong>
                        <div className="muted-text">{req.reason}</div>
                        {req.rejection_reason && (
                          <div style={{ color: '#dc2626', fontSize: '0.77rem', marginTop: '0.2rem' }}>
                            {req.rejection_reason}
                          </div>
                        )}
                      </td>
                      <td>
                        <span style={{ textTransform: 'capitalize', fontWeight: 600 }}>
                          {req.leave_type}
                        </span>
                        <div className="muted-text">
                          {req.start_date} → {req.end_date}
                        </div>
                      </td>
                      <td>{req.days}d</td>
                      <td>
                        <div className="muted-text">Mgr: {req.manager_decision}</div>
                        <div className="muted-text">HR: {req.hr_decision}</div>
                      </td>
                      <td>
                        <StatusBadge status={req.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
