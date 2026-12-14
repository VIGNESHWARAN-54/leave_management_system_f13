# Serverless Leave Management System

A full-cycle, event-driven leave management system built on AWS. Employees submit leave requests through a web portal, managers and HR review requests via tokenized email links orchestrated by AWS Step Functions, leave quotas and date conflicts are validated automatically, and HR tracks team availability through a live absence calendar.

---

## Architecture Overview

```text
[Static Web Frontend (S3 + Cognito)]
                │
                ▼
         [API Gateway]
         ├──► [Submit Leave Lambda] ──► [DynamoDB: leave_balances & leave_requests]
         │            │
         │            ├──► [SES: Submission Confirmation]
         │            └──► [AWS Step Functions: Approval Workflow]
         │                         │
         │                         ├──► [SNS: Manager Notification (Signed Link)]
         │                         ├──► (If > 5 days) [SNS: HR Admin Notification]
         │                         └──► [Finalize Leave Lambda] ──► [Decrement Balance + SES Status]
         │
         └──► [Approval Action Lambda] ──► [Verify Signed Token & Resume Step Functions]

[EventBridge Weekly Rule] ──► [Carry-Forward & Summary Lambda] ──► [DynamoDB + SES]
```

---

## Key Features

- **Dynamic Leave Configuration:** Supports `SICK`, `CASUAL`, `EARNED`, and `UNPAID` leave types with annual quotas and rules stored in DynamoDB—allowing HR to update policies without code changes.
- **Automated Validation & Conflict Detection:**
  - Checks available balance in `leave_balances` upon submission and auto-rejects insufficient requests with an explicit reason.
  - Scans existing approved leaves for date overlaps to prevent duplicate submissions.
  - Decrements leave balances only upon final approval to prevent double-counting.
- **Multi-Level Approval Workflow:**
  - Orchestrated via **AWS Step Functions**.
  - Leaves `<= 5` days require **Manager** approval; leaves `> 5` days automatically escalate to **HR Admin** approval after manager sign-off.
  - Approvers act directly via signed URL tokens delivered through **Amazon SNS** and handled by **API Gateway**.
- **Lifecycle Notifications & Scheduled Summaries:**
  - **Amazon SES** sends real-time email updates to employees on submission, approval, and rejection.
  - **Amazon EventBridge** triggers a weekly scheduled job to process carry-forward credits and email balance summaries.
- **Role-Based Web Frontend:**
  - **Employee View:** Leave application form, real-time balance breakdown by leave type, and request history with status badges.
  - **Manager / HR View:** Live team absence calendar, pending approval queue, and downloadable leave reports.

---

## Tech Stack

| Layer | AWS Service / Technology |
| :--- | :--- |
| **Frontend & Auth** | Amazon S3 (Static Website Hosting), Amazon Cognito |
| **API & Compute** | Amazon API Gateway, AWS Lambda (Python 3.12) |
| **Workflow & Scheduling** | AWS Step Functions, Amazon EventBridge |
| **Database** | Amazon DynamoDB |
| **Messaging & Email** | Amazon SNS, Amazon SES |

---

## DynamoDB Data Model

### 1. `leave_requests`
Stores all leave applications and their approval states.
- **Partition Key (`PK`):** `employee_id` (String)
- **Sort Key (`SK`):** `request_id` (String)
- **Key Attributes:** `leave_type`, `start_date`, `end_date`, `days_requested`, `status` (`PENDING`, `MANAGER_APPROVED`, `APPROVED`, `REJECTED`), `rejection_reason`, `created_at`

### 2. `leave_balances`
Tracks annual leave allocations and usage per employee and leave type.
- **Partition Key (`PK`):** `employee_id` (String)
- **Sort Key (`SK`):** `leave_type_year` (String, e.g., `CASUAL#2026`)
- **Key Attributes:** `total_allocated`, `used_days`, `remaining_days`, `carry_forward_days`

### 3. `leave_types_config`
Stores configurable leave rules managed by HR without code deployments.
- **Partition Key (`PK`):** `leave_type` (String, e.g., `SICK`, `CASUAL`, `EARNED`, `UNPAID`)
- **Key Attributes:** `annual_quota`, `requires_hr_above_days`, `carry_forward_allowed`, `max_carry_forward`

---

## Setup & Deployment

### Prerequisites
- AWS Account with permissions for DynamoDB, Lambda, Step Functions, API Gateway, SNS, SES, EventBridge, Cognito, and S3
- Verified sender/recipient email addresses in **Amazon SES**
- Python 3.12+ for packaging and testing Lambda functions

### Deployment Steps
1. **Create DynamoDB Tables:**
   - Provision `leave_requests`, `leave_balances`, and `leave_types_config` with the key schemas defined above, and seed `leave_types_config` with initial leave policies.
2. **Configure SES & SNS:**
   - Verify sender identities in Amazon SES.
   - Create SNS topics for Manager and HR Admin approval notifications and confirm email subscriptions.
3. **Deploy Lambda Functions & IAM Roles:**
   - Package and deploy the backend Lambda functions with an execution role granting least-privilege access to DynamoDB, Step Functions (`SendTaskSuccess` / `SendTaskFailure`), SNS, and SES.
   - Configure the required environment variables (`LEAVE_REQUESTS_TABLE`, `LEAVE_BALANCES_TABLE`, `CONFIG_TABLE`, `STATE_MACHINE_ARN`, `TOKEN_SECRET`, `SENDER_EMAIL`).
4. **Create Step Functions State Machine:**
   - Import the state machine definition (ASL JSON) and map the corresponding Lambda function and SNS topic ARNs.
5. **Configure API Gateway:**
   - Create endpoints for leave submission (`POST /leaves`), approval callbacks (`GET /approvals/action`), and balance/calendar queries.
6. **Configure EventBridge Rule:**
   - Create a weekly scheduled rule targeting the carry-forward and balance summary Lambda function.
7. **Deploy Frontend & Cognito:**
   - Set up a Cognito User Pool for employee and manager/HR authentication, update frontend configuration values, and upload static assets to an S3 bucket configured for static website hosting.

---

## Edge Cases Handled

- **Insufficient Leave Balance:** Validated prior to workflow initiation; auto-rejected immediately with a descriptive reason without deducting quota.
- **Overlapping Leave Dates:** Submission handler checks existing approved requests for the employee across the requested date range and blocks conflicting entries.
- **Manager Inaction (48-Hour Timeout):** Step Functions wait states enforce a 48-hour timeout window to handle stalled approvals gracefully.

---

## Contributing

1. Fork the repository and create a feature or documentation branch (`git checkout -b feature/your-change`).
2. Keep changes focused and ensure any new Lambda or state machine updates are reflected in the documentation.
3. Open a Pull Request describing the changes and verification steps.
