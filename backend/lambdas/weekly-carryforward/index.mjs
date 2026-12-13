import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ses = new SESClient({});

const BALANCES_TABLE = process.env.BALANCES_TABLE;
const CONFIG_TABLE = process.env.CONFIG_TABLE;
const FROM_EMAIL = process.env.FROM_EMAIL;

export const handler = async () => {
  const now = new Date().toISOString();
  const currentYear = new Date().getUTCFullYear();
  const cfgScan = await ddb.send(new ScanCommand({ TableName: CONFIG_TABLE }));
  const balScan = await ddb.send(new ScanCommand({ TableName: BALANCES_TABLE }));

  const cfgMap = Object.fromEntries((cfgScan.Items || []).map((c) => [c.leave_type, c]));
  const allBalances = balScan.Items || [];
  const balIndex = Object.fromEntries(allBalances.map((b) => [`${b.employee_id}::${b.balance_key}`, b]));
  const byEmployee = {};
  let creditedCount = 0;

  for (const bal of allBalances) {
    const cfg = cfgMap[bal.leave_type];

    // Re-credit carry-forward balances from prior year up to max_carry_forward (once per year)
    if (
      bal.year === currentYear &&
      cfg?.carry_forward_allowed &&
      !bal.carry_forward_applied
    ) {
      const prevKey = `${bal.employee_id}::${bal.leave_type}#${currentYear - 1}`;
      const prevBal = balIndex[prevKey];
      const maxCf = Number(cfg.max_carry_forward || 0);
      const eligibleCf = prevBal ? Math.min(Math.max(0, prevBal.remaining || 0), maxCf) : 0;
      const delta = Math.max(0, eligibleCf - (bal.carry_forward || 0));

      if (delta > 0) {
        bal.carry_forward = (bal.carry_forward || 0) + delta;
        bal.remaining = (bal.remaining || 0) + delta;
        creditedCount += 1;
      }

      bal.carry_forward_applied = true;
      await ddb.send(
        new UpdateCommand({
          TableName: BALANCES_TABLE,
          Key: { employee_id: bal.employee_id, balance_key: bal.balance_key },
          UpdateExpression:
            'SET carry_forward = :cf, remaining = remaining + :delta, carry_forward_applied = :applied, last_carry_forward_check = :now',
          ExpressionAttributeValues: {
            ':cf': bal.carry_forward || 0,
            ':delta': delta,
            ':applied': true,
            ':now': now
          }
        })
      );
    }

    if (bal.year === currentYear) {
      if (!byEmployee[bal.employee_id]) byEmployee[bal.employee_id] = [];
      byEmployee[bal.employee_id].push(bal);
    }
  }

  let emailsSent = 0;
  for (const [empId, items] of Object.entries(byEmployee)) {
    const email = items.find((i) => i.employee_email)?.employee_email;
    if (FROM_EMAIL && email) {
      const summary = items
        .map((i) => `- ${i.leave_type}: ${i.remaining} remaining (${i.used} used, ${i.carry_forward || 0} carry-forward)`)
        .join('\n');
      try {
        await ses.send(
          new SendEmailCommand({
            Source: FROM_EMAIL,
            Destination: { ToAddresses: [email] },
            Message: {
              Subject: { Data: `Weekly Leave Balance Summary (${empId})` },
              Body: { Text: { Data: `Here is your weekly leave balance summary for ${currentYear}:\n\n${summary}` } }
            }
          })
        );
        emailsSent += 1;
      } catch (err) {
        console.warn('SES summary skipped:', err.message);
      }
    }
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creditedCount, emailsSent, timestamp: now })
  };
};
