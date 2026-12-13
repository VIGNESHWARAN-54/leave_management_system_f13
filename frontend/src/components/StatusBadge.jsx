import React from 'react';

const STATUS_MAP = {
  APPROVED: { label: 'Approved', cls: 'badge-approved' },
  PENDING_MANAGER: { label: 'Pending Manager', cls: 'badge-pending-manager' },
  PENDING_HR: { label: 'Pending HR Admin', cls: 'badge-pending-hr' },
  REJECTED: { label: 'Rejected', cls: 'badge-rejected' },
  AUTO_REJECTED: { label: 'Auto-Rejected', cls: 'badge-auto-rejected' }
};

export default function StatusBadge({ status }) {
  const info = STATUS_MAP[status] || { label: status, cls: 'badge-pending-manager' };
  return <span className={`badge ${info.cls}`}>{info.label}</span>;
}
