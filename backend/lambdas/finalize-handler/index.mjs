import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ses = new SESClient({});

const REQUESTS_TABLE = process.env.REQUESTS_TABLE;
const BALANCES_TABLE = process.env.BALANCES_TABLE;
const FROM_EMAIL = process.env.FROM_EMAIL;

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
  const { action, reason, request } = event;
  const now = new Date().toISOString();
  const year = new Date(`${request.start_date}T00:00:00Z`).getUTCFullYear();
  const balanceKey = `${request.leave_type}#${year}`;

  if (action === 'APPROVE') {
    // Decrement leave_balances atomically ONLY upon FINAL approval
    try {
      const balUpdate = await ddb.send(
        new UpdateCommand({
          TableName: BALANCES_TABLE,
          Key: { employee_id: request.employee_id, balance_key: balanceKey },
          UpdateExpression: 'SET used = used + :d, remaining = remaining - :d',
          ConditionExpression: 'remaining >= :d',
          ExpressionAttributeValues: { ':d': request.days },
          ReturnValues: 'ALL_NEW'
        })
      );

      await ddb.send(
        new UpdateCommand({
          TableName: REQUESTS_TABLE,
          Key: { employee_id: request.employee_id, request_id: request.request_id },
          UpdateExpression:
            'SET #st = :st, manager_decision = :mgr, hr_decision = :hr, updated_at = :now REMOVE task_token',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: {
            ':st': 'APPROVED',
            ':mgr': 'APPROVED',
            ':hr': request.requires_hr_approval ? 'APPROVED' : 'NOT_REQUIRED',
            ':now': now
          }
        })
      );

      await sendSesEmail(
        request.employee_email,
        `Leave Request ${request.request_id} Approved`,
        `Your ${request.days}-day ${request.leave_type} leave (${request.start_date} to ${request.end_date}) has been approved. Remaining balance: ${balUpdate.Attributes?.remaining} day(s).`
      );

      return { status: 'APPROVED', remaining: balUpdate.Attributes?.remaining };
    } catch (err) {
      const failReason = 'Insufficient remaining balance at final approval time.';
      await ddb.send(
        new UpdateCommand({
          TableName: REQUESTS_TABLE,
          Key: { employee_id: request.employee_id, request_id: request.request_id },
          UpdateExpression: 'SET #st = :st, rejection_reason = :r, updated_at = :now REMOVE task_token',
          ExpressionAttributeNames: { '#st': 'status' },
          ExpressionAttributeValues: { ':st': 'REJECTED', ':r': failReason, ':now': now }
        })
      );
      await sendSesEmail(request.employee_email, `Leave Request ${request.request_id} Rejected`, failReason);
      return { status: 'REJECTED', reason: failReason };
    }
  }

  const rejectionReason =
    request?.hrResult?.comment ||
    request?.managerResult?.comment ||
    reason ||
    'Leave request was rejected.';

  await ddb.send(
    new UpdateCommand({
      TableName: REQUESTS_TABLE,
      Key: { employee_id: request.employee_id, request_id: request.request_id },
      UpdateExpression: 'SET #st = :st, rejection_reason = :r, updated_at = :now REMOVE task_token',
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: {
        ':st': 'REJECTED',
        ':r': rejectionReason,
        ':now': now
      }
    })
  );

  await sendSesEmail(
    request.employee_email,
    `Leave Request ${request.request_id} Rejected`,
    `Your ${request.days}-day ${request.leave_type} leave (${request.start_date} to ${request.end_date}) was not approved. Reason: ${rejectionReason}`
  );

  return { status: 'REJECTED', reason: rejectionReason };
};
