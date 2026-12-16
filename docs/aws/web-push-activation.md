# Web push activation and AWS scheduling

The website exposes a browser opt-in and an authenticated `POST /api/push/daily` sender. EventBridge Scheduler starts the first automatic attempt at 10:00 Jerusalem time, Sunday through Thursday, and schedules further attempts every 15 minutes through 11:45. The website checks the study calendar and the morning window, claims each subscription once per Jerusalem date, and expires reminders by nightfall.

The schedule stack contains a disabled-by-default schedule, a Lambda sender and scoped execution roles. Lambda reads the existing send credential from SSM at invocation time and calls the canonical HTTPS website without following redirects. The schedule can invoke only this Lambda. The Lambda can read only the named sender parameter and write to its own log group. The sender logs the scheduled time, result and counts without logging the credential or subscription endpoints. No GitHub secret is needed by AWS.

## Existing website prerequisites

- The production website task binds `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `PUSH_SEND_SECRET` from the corresponding SecureStrings in [ecs-services.yaml](cloudformation/ecs-services.yaml), and has `VAPID_SUBJECT` set. The ECS task execution role can read those exact parameters. The sender stack reuses `bible-on-site-push-send-secret` with the AWS-managed SSM key.
- `tanah_web_push_subscription.last_daily_reminder_date` exists and is nullable. For a fresh installation on an existing database, apply the additive update from [tanah_web_push_upgrade.sql](../../data/mysql/tanah_web_push_upgrade.sql) with the instant algorithm and a short metadata-lock wait before enabling the schedule.
- The existing VAPID keys and subscription table are required for continuity. Preserve them and the current website task settings when moving the scheduler.

## Approved production cutover

1. Confirm account `250598594267` and region `il-central-1`, that the website is healthy, and that the sender credential binding and reminder-date column are in place. Record the legacy GitHub workflow and `WEB_PUSH_ENABLED` state for rollback. Obtain approval for this AWS change under [AGENTS.md](../../AGENTS.md).
2. Deploy [web-push-schedule.yaml](cloudformation/web-push-schedule.yaml) with CloudFormation as `bible-on-site-web-push-schedule` using `CAPABILITY_IAM` and `ScheduleState=DISABLED`. Inspect the change set and verify that the schedule is disabled before invoking Lambda.
3. Invoke Lambda synchronously using the verification event below. It sends an empty targeting object and requires the website's authenticated endpoint-validation response. Expect a successful Lambda invocation with `{"verified":true}`; a Lambda `FunctionError` or other result blocks activation.
4. Verify the merged GitHub workflow is manual-only. Turn off the legacy `WEB_PUSH_ENABLED` variable and check for in-flight legacy scheduled jobs before enabling the AWS schedule. The GitHub manual check remains available for a single opted-in test browser and uses the existing repository secret.
5. Set `ScheduleState=ENABLED` through the same CloudFormation stack. Verify the target, Jerusalem timezone, 15-minute slots and Sunday–Thursday weekday restriction. Wait for the next eligible study morning.

```sh
aws lambda invoke \
  --function-name bible-on-site-web-push-sender \
  --cli-binary-format raw-in-base64-out \
  --payload '{"kind":"web-push.verify"}' \
  --region il-central-1 --profile AdministratorAccess-250598594267 \
  web-push-verify.json
```

## Delivery verification

1. For a one-browser check, opt in the test browser and supply its push subscription endpoint to the manual GitHub workflow. Confirm one delivery, the chapter link and opt-out. The manual check does not claim or verify the scheduled broadcast.
2. For scheduled delivery, compare `scheduledAt` and `sentAt` in `/aws/lambda/bible-on-site-web-push-sender`, and record the counts and the chosen chapter. Confirm a later same-day attempt reports duplicates without a second delivery. A completed Lambda invocation with `skipped` means the website did not send a reminder.
3. Check the Lambda `Errors` metric and Scheduler `TargetErrorCount` if an attempt is missing. The sender rejects stale events and HTTP errors. The next 15-minute slot can try eligible subscriptions again, subject to the website's claim and study-day checks.

## Rollback

Set `ScheduleState=DISABLED` through CloudFormation and verify the schedule stopped. Check for an already-invoked sender before restoring the previous GitHub schedule. Restoring that timer requires reverting the workflow's schedule removal and restoring the recorded `WEB_PUSH_ENABLED` value after AWS is disabled. The manual workflow is available with either timer off. Keep the website task, VAPID keys, secret and subscription rows in place.

[AWS EventBridge Scheduler time zones](https://docs.aws.amazon.com/scheduler/latest/UserGuide/schedule-types.html)
