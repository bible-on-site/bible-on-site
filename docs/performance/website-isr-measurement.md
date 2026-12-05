# Website ISR measurement

Website saves publish invalidations immediately by default. Set the website
process environment variable `WEBSITE_ISR_QUEUE_ENABLED=true` to accept new
edits into the operator's queue. An existing queue can be run in either mode.
A completed website deployment acknowledges queued edits covered by its build
checkpoint, and edits newer than that point remain pending.

HTML lookups check the shared publication ledger so the first origin lookup
after invalidation waits for fresh HTML. When the ledger is unavailable, a
task can serve cached HTML using the expirations it has already observed. If a
render was already in flight when an invalidation was published, Next can
complete that request. The cache write checks the ledger again to keep an older
render from becoming the cached response. The task also checks for matching
expirations before storing data loaded during an older render.

The website logs one `website.isr.v1` invalidation per recorded publication and
one regeneration per successfully stored page regeneration linked to a
publication. Publication IDs are strings so large IDs stay exact. Cache keys
are hashed, and invalidations log the number of distinct effective tags.

## Monthly report

Run from the website directory with read access to the website CloudWatch log
group. Use the Tanahpedia AWS SSO helper from the repository instructions when
the billing and logs profile needs renewal. Set the capture start before the
report range so regenerations early in the range can match older publications.
The report selects events by their application timestamp in UTC.

```powershell
$month = '2026-12'
$captureStart = ([DateTimeOffset]'2026-11-01T00:00:00Z').ToUnixTimeMilliseconds()
$captureEnd = ([DateTimeOffset]'2027-01-01T00:00:00Z').ToUnixTimeMilliseconds()
aws logs filter-log-events `
  --profile AdministratorAccess-250598594267 --region il-central-1 `
  --log-group-name /ecs/bible-on-site-website `
  --start-time $captureStart --end-time $captureEnd `
  --filter-pattern '{ $.event = "website.isr.v1" }' `
  --query 'events[].message' --output json --no-cli-pager |
  Set-Content -Path isr-events.json -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw 'Could not read website ISR logs.' }
node scripts/isr-monthly-report.mjs --input isr-events.json --month $month --batch-minutes 1440
```

For a month starting at deployment, set the capture end to the end of that
month-long interval and pass the start and end timestamps explicitly. The end
is exclusive. A date without a time starts at UTC midnight.

```powershell
node scripts/isr-monthly-report.mjs --input isr-events.json --from 2026-12-15T08:00:00Z --to 2027-01-15T08:00:00Z
```

The report accepts the CloudWatch JSON message array or newline-delimited event
JSON. Keep the export range and batch interval with the report so the result can
be reproduced. The read command includes every results page in the capture.
[AWS CLI pagination](https://docs.aws.amazon.com/cli/latest/reference/logs/filter-log-events.html)

- `immediateEdits` counts queue-eligible edits published immediately.
- `immediateExceptions` includes scheduled and manual invalidations that stay
  immediate. `queuedFlushes` reports observed manual queue runs.
- `unmatched.regenerations` counts successful tracked writes with only one side
  of the log join. Check how far back the log export reaches before comparing
  periods with many unmatched records.
- `regenerationElapsedMs` totals elapsed wall time from the expired cache read
  to the successful replacement write. The same wall-clock interval can
  contribute to multiple writes. Use CloudWatch ECS metrics for task time and
  service CPU, and Cost Explorer for billed usage.

## Shadow batching estimate

The report groups logged immediate edits by the UTC batch window containing the
publication time. The default window is 1,440 minutes and starts at UTC
midnight. Within a window, it counts each tracked page cache key once per
process and cache kind. Additional observed publications that rebuilt that same
key contribute to `potentiallyCoalesced`. Duplicate writes linked to the same
publication remain in both the observed and projected counts.

This estimate uses the recorded immediate workload. Waiting until a flush
changes when readers can trigger a rebuild, and deployments can replace the
cache in between. These effects require live traffic observations to measure.
The estimate excludes unrequested pages, regular cache expiry, first-time
renders, failed regenerations, and writes with no matching publication. A
`null` estimate means the capture contains no qualifying immediate data.

## Check the AWS bill

For the same period, check the website service's running task count and CPU in
CloudWatch. Compare extra task-hours above the configured minimum with the
website's Fargate CPU and memory usage in Cost Explorer. Fargate bills for the
task's provisioned resources while it runs. A reduction in renders can save
reader time and CPU while the task-hour charge stays the same. Check RDS surplus
CPU credits and CloudWatch Logs ingestion separately if they vary with edit
traffic. Use billed usage and the regional rate for each of those comparisons.
[Fargate pricing](https://aws.amazon.com/fargate/pricing/)
