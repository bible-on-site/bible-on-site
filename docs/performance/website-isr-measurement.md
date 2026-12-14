# Website ISR measurement

Website saves publish invalidations and start regenerating affected static
routes immediately by default. Set the website
process environment variable `WEBSITE_ISR_QUEUE_ENABLED=true` to accept new
edits into the operator's queue. A queue run regenerates the union of affected
routes. An existing queue can be run in either mode.
A completed website deployment acknowledges queued edits covered by its build
checkpoint, and edits newer than that point remain pending.

The publication and the regeneration work are recorded together. Each website
task reads the shared work and makes on-demand requests to its own Next.js
server. The worker starts on publication and checks for work from other tasks
every five seconds. It runs up to two regenerations concurrently per task and
retries failures. A replacement task replays publications newer than its build
checkpoint. The build includes an index of concrete static routes and their
cache tags. Each task adds newly generated routes to that index.

A successful warm requires a fresh cache write. Redirected and retired routes
and responses without a static cache entry have separate outcomes. Page and
data cache writes check for intervening invalidations so an older render in
flight cannot overwrite a fresh cached response.

The website logs a `website.isr.v2` publication and a planned or terminal
result for each eager target on each participating replica. Target events use
hashed paths and record the cache kind where known, including `APP_ROUTE` for
the cached sitemap. Publication IDs are strings so large IDs stay exact.
Cache-handler regeneration records report tracked successful writes using hashed
cache keys. Invalidations log the number of distinct effective tags.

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
  --filter-pattern '{ ($.event = "website.isr.v1") || ($.event = "website.isr.v2") }' `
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
  `immediateExceptions` includes scheduled and manual invalidations that stay
  immediate. `queuedFlushes` reports observed manual queue runs.
- `plannedTargets` and `attemptedTargets` count distinct publication, route,
  and replica combinations. `attempts` also counts retries. `outcomes.written`
  counts attempts that confirmed a fresh cache write, with `warmWritesByKind`
  showing the written cache kinds. Already-fresh targets, retired paths,
  failures, superseded attempts, and non-cacheable responses have separate
  outcome counts.
- `regenerations` reports tracked cache-handler writes. An eager warm outcome
  can describe the same write, so use each counter on its own. `unmatched`
  contains records whose publication log was outside the export or missing.
- `attemptElapsedMs` sums warm attempt wall time. `regenerationElapsedMs` sums
  wall time from an expired cache read to a successful replacement write.
  Concurrent requests can contribute overlapping time. Use CloudWatch ECS
  metrics for task time and service CPU, and Cost Explorer for billed usage.

## Shadow batching estimate

The report uses eager observations when the export contains eager data in the
requested time range. It groups queue-eligible immediate publications by their
UTC publication time. The default window is 1,440 minutes and starts at UTC
midnight. Within each window, the estimate retains one target operation per
distinct path and replica. Repeated planned operations contribute to
`potentiallyCoalesced`. A recorded attempt can establish a target when its plan
record is missing. `observedAttemptedOnlyTargets` shows how often that happens.

`projectedTargets` estimates target operations for the captured plans. Actual
cache writes depend on warm outcomes, task replacement, deployments that cover
queue entries, and concurrent public requests. Coverage depends on the concrete
routes and replicas the warmer planned. A `null` estimate indicates that the
capture contains no eligible eager target observations.

An export with eager and legacy data reports legacy results under `lazy`.
Legacy-only exports use the original estimator, which groups actual observed
immediate regenerations by cache key and process for each batch window. It
excludes first-time and unrequested renders. Eager outcomes and legacy cache
writes measure different workloads.

## Check the AWS bill

For the same period, check the website service's running task count and CPU in
CloudWatch. Compare extra task-hours above the configured minimum with the
website's Fargate CPU and memory usage in Cost Explorer. Fargate bills for the
task's provisioned resources while it runs. A reduction in renders can save
reader time and CPU while the task-hour charge stays the same. Check RDS surplus
CPU credits and CloudWatch Logs ingestion separately if they vary with edit
traffic. Use billed usage and the regional rate for each of those comparisons.
[Fargate pricing](https://aws.amazon.com/fargate/pricing/)
