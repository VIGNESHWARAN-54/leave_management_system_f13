import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { SFNClient, SendTaskSuccessCommand } from '@aws-sdk/client-sfn';
import crypto from 'node:crypto';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sns = new SNSClient({});
const sfn = new SFNClient({});

const REQUESTS_TABLE = process.env.REQUESTS_TABLE;
const MANAGER_TOPIC_ARN = process.env.MANAGER_TOPIC_ARN;
const HR_TOPIC_ARN = process.env.HR_TOPIC_ARN;
const TOKEN_SECRET = process.env.TOKEN_SECRET;
const API_BASE_URL = process.env.API_BASE_URL;

function response(statusCode, body, isHtml = false) {
  return {
    statusCode,
    headers: { 'Content-Type': isHtml ? 'text/html; charset=utf-8' : 'application/json' },
    body: isHtml ? body : JSON.stringify(body)
  };
}

function signPayload(employeeId, requestId, stage) {
  return crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${employeeId}:${requestId}:${stage}`)
    .digest('hex');
}

function verifyToken(employeeId, requestId, stage, provided) {
  const expected = signPayload(employeeId, requestId, stage);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(provided || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export const handler = async (event) => {
  try {
    // Branch 1: Invoked by Step Functions waitForTaskToken
    if (event.mode === 'NOTIFY_APPROVER') {
      const { stage, taskToken, request } = event;
      const now = new Date().toISOString();
      const newStatus = stage === 'HR' ? 'PENDING_HR' : 'PENDING_MANAGER';

      await ddb.send(
        new UpdateCommand({
          TableName: REQUESTS_TABLE,
          Key: { employee_id: request.employee_id, request_id: request.request_id },
          UpdateExpression:
            'SET task_token = :tok, #st = :st, updated_at = :now' +
            (stage === 'HR' ? ', manager_decision = :mgrApp' : ''),
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: {
            ':tok': taskToken,
            ':st': newStatus,
            ':now': now,
            ...(stage === 'HR' ? { ':mgrApp': 'APPROVED' } : {})
          }
        })
      );

      const sig = signPayload(request.employee_id, request.request_id, stage);
      const base = `${API_BASE_URL}/leaves/email-action?employee_id=${encodeURIComponent(
        request.employee_id
      )}&request_id=${encodeURIComponent(request.request_id)}&stage=${stage}&token=${sig}`;

      const topicArn = stage === 'HR' ? HR_TOPIC_ARN : MANAGER_TOPIC_ARN;
      const subject =
        stage === 'HR'
          ? `HR Approval Needed (>5d): ${request.employee_name} (${request.request_id})`
          : `Leave Approval Needed: ${request.employee_name} (${request.request_id})`;

      const message = [
        `Leave Request: ${request.request_id}`,
        `Employee: ${request.employee_name} (${request.employee_id})`,
        `Type: ${request.leave_type} | Duration: ${request.days} day(s)`,
        `Dates: ${request.start_date} to ${request.end_date}`,
        `Reason: ${request.reason || 'N/A'}`,
        '',
        `APPROVE: ${base}&action=approve`,
        `REJECT:  ${base}&action=reject`
      ].join('\n');

      await sns.send(
        new PublishCommand({
          TopicArn: topicArn,
          Subject: subject.slice(0, 100),
          Message: message
        })
      );

      return { notified: stage };
    }

    // Branch 2: Invoked by API Gateway (signed email link OR authenticated UI)
    const isEmailGet = event.requestContext?.http?.method === 'GET' || Boolean(event.queryStringParameters?.token);
    const qs = event.queryStringParameters || {};
    const body = typeof event.body === 'string' && event.body ? JSON.parse(event.body) : event.body || {};

    const employeeId = isEmailGet ? qs.employee_id : body.employee_id;
    const requestId = isEmailGet ? qs.request_id : event.pathParameters?.request_id || body.request_id;
    const action = (isEmailGet ? qs.action : body.action || '').toLowerCase();
    const comment = body.comment || '';

    if (!employeeId || !requestId || !['approve', 'reject'].includes(action)) {
      return response(400, { message: 'Invalid parameters: employee_id, request_id, and action (approve|reject) required.' });
    }

    const reqRes = await ddb.send(
      new GetCommand({
        TableName: REQUESTS_TABLE,
        Key: { employee_id: employeeId, request_id: requestId }
      })
    );
    const req = reqRes.Item;
    if (!req) {
      return response(404, { message: `Request ${requestId} not found.` });
    }

    if (req.status !== 'PENDING_MANAGER' && req.status !== 'PENDING_HR') {
      return response(409, { message: `Request ${requestId} is already finalized (${req.status}).` }, isEmailGet);
    }

    const currentStage = req.status === 'PENDING_HR' ? 'HR' : 'MANAGER';
    if (isEmailGet) {
      const stageParam = qs.stage || currentStage;
      if (stageParam !== currentStage || !verifyToken(employeeId, requestId, stageParam, qs.token)) {
        return response(403, '<h3>Invalid or expired signed approval token.</h3>', true);
      }
    }

    if (!req.task_token) {
      return response(409, { message: 'Workflow task token is missing or already consumed.' });
    }

    const decision = action === 'approve' ? 'APPROVED' : 'REJECTED';

    await sfn.send(
      new SendTaskSuccessCommand({
        taskToken: req.task_token,
        output: JSON.stringify({
          decision,
          comment,
          stage: currentStage
        })
      })
    );

    const nextStatus =
      decision === 'REJECTED'
        ? 'REJECTED'
        : currentStage === 'MANAGER' && req.requires_hr_approval
        ? 'PENDING_HR'
        : 'APPROVED';

    if (isEmailGet) {
      return response(
        200,
        `<html><body style="font-family:sans-serif;padding:2rem;"><h2>Leave Request ${requestId}: ${decision}</h2><p>Stage: ${currentStage}. Workflow updated (Next status: <strong>${nextStatus}</strong>).</p></body></html>`,
        true
      );
    }

    return response(200, {
      ...req,
      status: nextStatus,
      manager_decision: currentStage === 'MANAGER' ? decision : req.manager_decision,
      hr_decision: currentStage === 'HR' ? decision : req.hr_decision
    });
  } catch (err) {
    console.error('decision-handler error:', err);
    return response(500, { message: err.message || 'Internal Server Error' });
  }
};
