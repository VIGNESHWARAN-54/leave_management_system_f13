import { getAwsConfig } from '../config/awsConfig';
import { getCurrentSession } from './authService';

async function awsFetch(path, options = {}) {
  const config = getAwsConfig();
  if (!config.apiBaseUrl) {
    throw new Error('API Gateway Base URL is not configured. Open AWS Config or set VITE_API_BASE_URL.');
  }

  const session = getCurrentSession();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  if (session?.idToken) {
    headers.Authorization = `Bearer ${session.idToken}`;
  }

  const res = await fetch(`${config.apiBaseUrl}${path}`, {
    cache: 'no-store',
    ...options,
    headers
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `API request failed (${res.status})`);
  }
  return data;
}

export const apiService = {
  getLeaveConfig() {
    return awsFetch('/config');
  },

  updateLeaveConfig(leaveType, updates) {
    return awsFetch(`/config/${encodeURIComponent(leaveType)}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  },

  getEmployeeBalances(employeeId) {
    return awsFetch(`/balances?employee_id=${encodeURIComponent(employeeId)}`);
  },

  getEmployeeRequests(employeeId) {
    return awsFetch(`/leaves?employee_id=${encodeURIComponent(employeeId)}`);
  },

  getAllRequests() {
    return awsFetch('/leaves/all');
  },

  applyForLeave(user, payload) {
    return awsFetch('/leaves', {
      method: 'POST',
      body: JSON.stringify({
        employee_id: user.employee_id,
        employee_name: user.name,
        employee_email: user.email,
        ...payload
      })
    });
  },

  decideLeaveRequest(params) {
    return awsFetch(`/leaves/${encodeURIComponent(params.request_id)}/decision`, {
      method: 'POST',
      body: JSON.stringify(params)
    });
  },

  runWeeklyCarryForwardJob() {
    return awsFetch('/admin/carry-forward', { method: 'POST' });
  }
};
