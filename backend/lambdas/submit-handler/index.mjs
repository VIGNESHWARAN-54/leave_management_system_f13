import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import crypto from 'node:crypto';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sfn = new SFNClient({});
const ses = new SESClient({});

const REQUESTS_TABLE = process.env.REQUESTS_TABLE;
const BALANCES_TABLE = process.env.BALANCES_TABLE;
const CONFIG_TABLE = process.env.CONFIG_TABLE;
const STATE_MACHINE_ARN = process.env.STATE_MACHINE_ARN;
const FROM_EMAIL = process.env.FROM_EMAIL;

function response(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
}

function calcDays(startDate, endDate) {
  const s = new Date(`${startDate}T00:00:00Z`);
  const e = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
  const diff = Math.round((e - s) / 86400000) + 1;
  return diff > 0 ? diff : 0;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart <= bEnd && aEnd >= bStart;
}

async function sendSesEmail(to, subject, text) {
  if (!FROM_EMAIL || !to) return;
  try {
    await ses.send(
      new SendEmailCommand({
        Source: FROM_EMAIL,
        Destination: { ToAddresses: [to] },
        Message: {
          Subject: { Data: subject },
          Body: { Text: { Data: text } }
        }
      })
    );
  } catch (err) {
    console.warn('SES email failed (non-fatal):', err.message);
  }
}

export const handler = async (event) => {
  try {
    const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body || {};
    const claims = event.requestContext?.authorizer?.jwt?.claims || {};
    const employeeId = body.employee_id || claims['custom:employee_id'] || claims.sub;
    const employeeName = body.employee_name || claims.name || claims.email || employeeId;
    const employeeEmail = body.employee_email || claims.email;
    const { leave_type, start_date, end_date, reason } = body;

    if (!employeeId || !leave_type || !start_date || !end_date) {
      return response(400, { message: 'Missing required fields: leave_type, start_date, end_date.' });
    }

    const days = calcDays(start_date, end_date);
    if (days <= 0) {
      return response(400, { message: 'End date must be on or after start date.' });
    }

    // 1. Load leave rule dynamically from leave_config
    const cfgRes = await ddb.send(new GetCommand({ TableName: CONFIG_TABLE, Key: { leave_type } }));
    const cfg = cfgRes.Item;
    if (!cfg) {
      return response(400, { message: `Invalid leave_type "${leave_type}" not found in leave_config.` });
    }

    const year = new Date(`${start_date}T00:00:00Z`).getUTCFullYear();
    const balanceKey = `${leave_type}#${year}`;
    const now = new Date().toISOString();
    const requestId = `REQ-${year}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    // 2. Conflict Detection: check overlapping APPROVED requests for same employee
    const existingReqs = await ddb.send(
      new QueryCommand({
        TableName: REQUESTS_TABLE,
        KeyConditionExpression: 'employee_id = :eid',
        ExpressionAttributeValues: { ':eid': employeeId }
      })
    );

    const conflict = (existingReqs.Items || []).find(
      (r) => r.status === 'APPROVED' && overlaps(start_date, end_date, r.start_date, r.end_date)
    );

    if (conflict) {
      const autoRejected = {
        employee_id: employeeId,
        employee_name: employeeName,
        employee_email: employeeEmail,
        request_id: requestId,
        leave_type,
        start_date,
        end_date,
        days,
        reason: reason || '',
        status: 'AUTO_REJECTED',
        requires_hr_approval: false,
        manager_decision: 'SKIPPED',
        hr_decision: 'SKIPPED',
        rejection_reason: `Overlaps with already approved leave ${conflict.request_id} (${conflict.start_date} to ${conflict.end_date}).`,
        created_at: now,
        updated_at: now
      };
      await ddb.send(new PutCommand({ TableName: REQUESTS_TABLE, Item: autoRejected }));
      await sendSesEmail(
        employeeEmail,
        `Leave Request ${requestId} Auto-Rejected (Date Conflict)`,
        autoRejected.rejection_reason
      );
      return response(200, autoRejected);
    }

    // 3. Quota Enforcement: ensure leave_balances exists and has sufficient remaining days
    const balRes = await ddb.send(
      new GetCommand({
        TableName: BALANCES_TABLE,
        Key: { employee_id: employeeId, balance_key: balanceKey }
      })
    );

    let balance = balRes.Item;
    if (!balance) {
      balance = {
        employee_id: employeeId,
        employee_email: employeeEmail || '',
        balance_key: balanceKey,
        leave_type,
        year,
        allocated: cfg.annual_quota,
        carry_forward: 0,
        used: 0,
        remaining: cfg.annual_quota
      };
      await ddb.send(new PutCommand({ TableName: BALANCES_TABLE, Item: balance }));
    } else if (Number(balance.allocated) !== Number(cfg.annual_quota)) {
      balance.allocated = Number(cfg.annual_quota);
      balance.remaining = Math.max(
        0,
        balance.allocated + Number(balance.carry_forward || 0) - Number(balance.used || 0)
      );
      await ddb.send(
        new UpdateCommand({
          TableName: BALANCES_TABLE,
          Key: { employee_id: employeeId, balance_key: balanceKey },
          UpdateExpression: 'SET allocated = :a, remaining = :r',
          ExpressionAttributeValues: { ':a': balance.allocated, ':r': balance.remaining }
        })
      );
    }

    if (balance.remaining < days) {
      const autoRejected = {
        employee_id: employeeId,
        employee_name: employeeName,
        employee_email: employeeEmail,
        request_id: requestId,
        leave_type,
        start_date,
        end_date,
        days,
        reason: reason || '',
        status: 'AUTO_REJECTED',
        requires_hr_approval: false,
        manager_decision: 'SKIPPED',
        hr_decision: 'SKIPPED',
        rejection_reason: `Insufficient ${cfg.display_name} balance: requested ${days} day(s), available ${balance.remaining} day(s).`,
        created_at: now,
        updated_at: now
      };
      await ddb.send(new PutCommand({ TableName: REQUESTS_TABLE, Item: autoRejected }));
      await sendSesEmail(
        employeeEmail,
        `Leave Request ${requestId} Auto-Rejected (Insufficient Balance)`,
        autoRejected.rejection_reason
      );
      return response(200, autoRejected);
    }

    // 4. Valid request: persist PENDING_MANAGER (balance NOT decremented until final approval)
    const requiresHr = days > (cfg.requires_hr_over_days ?? 5);
    const item = {
      employee_id: employeeId,
      employee_name: employeeName,
      employee_email: employeeEmail,
      request_id: requestId,
      leave_type,
      start_date,
      end_date,
      days,
      reason: reason || '',
      status: 'PENDING_MANAGER',
      requires_hr_approval: requiresHr,
      manager_decision: 'PENDING',
      hr_decision: requiresHr ? 'PENDING' : 'NOT_REQUIRED',
      rejection_reason: null,
      created_at: now,
      updated_at: now
    };

    await ddb.send(new PutCommand({ TableName: REQUESTS_TABLE, Item: item }));

    // 5. Start Step Functions workflow
    const exec = await sfn.send(
      new StartExecutionCommand({
        stateMachineArn: STATE_MACHINE_ARN,
        name: `${requestId}-${Date.now()}`,
        input: JSON.stringify(item)
      })
    );

    await ddb.send(
      new UpdateCommand({
        TableName: REQUESTS_TABLE,
        Key: { employee_id: employeeId, request_id: requestId },
        UpdateExpression: 'SET step_function_execution_id = :arn',
        ExpressionAttributeValues: { ':arn': exec.executionArn }
      })
    );

    item.step_function_execution_id = exec.executionArn;

    await sendSesEmail(
      employeeEmail,
      `Leave Request ${requestId} Submitted`,
      `Your ${days}-day ${cfg.display_name} request (${start_date} to ${end_date}) has been submitted and is pending Manager approval.`
    );

    return response(201, item);
  } catch (err) {
    console.error('submit-handler error:', err);
    return response(500, { message: err.message || 'Internal Server Error' });
  }
};
