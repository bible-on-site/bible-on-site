# Router configuration validation

For host disk cleanup, retention settings, and the completed November 2026
maintenance, see [proxy disk housekeeping](../housekeeping/README.md).

`404.html` ships beside `router.conf`: copy it to `/var/www/html/404.html`
on the router host so the `error_page 404 /www/404.html` fallback inside
each `location /www/` block can serve it. Place the file **before**
reloading a config that references it — while it is absent a /www/ miss
falls back to nginx's stock 404 page.

Validate the complete installed Nginx configuration with `sudo nginx -t` before
gracefully reloading it. Preserve the live worker user, includes, and temporary
paths. A root-run configuration test can change temporary-directory ownership;
it is not a read-only parser check. Nginx's
[initialization](https://github.com/nginx/nginx/blob/master/src/core/ngx_cycle.c)
calls [directory creation and ownership repair](https://github.com/nginx/nginx/blob/master/src/core/ngx_file.c)
using the tested configuration's worker user, including during a syntax test.

For an isolated candidate test, use a dedicated temporary directory for **every**
temporary path, log, and PID file. Specify the worker user explicitly. Do not
point a minimal standalone configuration at production temporary directories;
omitting the live `user www-data;` directive selects a different default user.

Before activation, compare the installed configuration with the expected
baseline and the candidate with the merged repository file. Stop if either
changed. Keep a backup outside the `*.conf` include pattern, replace the candidate
atomically, and run `sudo nginx -t` against the complete installed configuration.
If validation or graceful reload fails, restore the backup, validate the restored
configuration, and reload it. Transfer scripts as files so their line endings
remain intact.

After activation, verify worker access to the configured temporary directories,
health and warmed readiness, and complete recitation JSON through both the
upstream and public router. Compare full response bytes and parse the JSON;
HTTP 200 alone does not prove a response completed. Inspect the error log and
`release-probes.log`. Keep routing, timeouts, and capacity unchanged when adding
diagnostics.

On 2026-10-06, a standalone candidate check omitted the live worker user. Later
public responses failed with proxy-file permission errors while the upstream
still returned all 411,873 bytes. One public HTTP 200 response ended at 97,791
bytes. The full installed configuration check restored `www-data` ownership,
and the public response again completed and parsed correctly. An isolated
reproduction confirmed that the standalone check changed its own proxy
directory from `www-data` to `nobody` while leaving production paths untouched.
This permission failure is separate from the earlier rollout stalls tracked in
[#2016](https://github.com/bible-on-site/bible-on-site/issues/2016).

## Correlate a website health probe

On the two canonical HTTPS website hosts, nginx generates an `X-Request-ID`
for each `GET` or `HEAD /api/health`. It sends that ID to the website task and
returns it to the client. The health row in `/var/log/nginx/release-probes.log`
records `request_id`, `host`, `method` and the existing request and upstream
timings. These logs omit the query string and client address.

For an approved diagnostic window, run a website task with
`ENABLE_HEALTH_REQUEST_DIAGNOSTICS=1`. After nginx and the website are serving
the candidate, take a sample from the remote vantage and repeat from the
comparison vantage with curl 7.84 or later.

```sh
node devops/latency-baseline.mjs --correlate --origin https://xn--febl3a.co.il --samples 1 > health-ttfb.json
```

Under `monitors["website health"].raw`, each sample reports `request_id`, UTC
timestamps, status, and cumulative DNS, TCP, TLS, TTFB and total durations in
milliseconds. Use this probe to retain the response header. The public
UptimeRobot timeseries only provides a timestamp and a value.

Search the current and rotated router logs for the exact ID. Read
`request_time`, `connect_time`, `header_time` and `response_time` in seconds.
In the `/ecs/bible-on-site-website` CloudWatch log group, find the same ID:

```text
fields @timestamp, @logStream, method, status, started_at, duration_ms
| filter event = "health_request_timing" and request_id = "<request_id>"
```

The task duration covers Node HTTP request dispatch through response finish.
The log stream identifies the task. A longer nginx upstream header time can
include network time and time spent waiting before Node dispatches the request.
Check [event-loop diagnostics](../../../../website/website.md#server-event-loop-diagnostics-2991)
on that task during the same UTC interval to investigate queueing or pauses.
A router-generated error can have an ID without a corresponding task record.
If the client received no headers, the sample has no ID to join.

Unset `ENABLE_HEALTH_REQUEST_DIAGNOSTICS` on the next approved task revision
to stop task-level emission. To roll back the router changes, restore the
previous config and use the validation and reload steps above.
