# Deployment

This directory contains deployment scripts for the Bible On Site project.

## Deployment Methods

### 1. AWS ECR Deployment (Recommended for production)

Pushes Docker images to AWS Elastic Container Registry (ECR) using IAM Identity Center (SSO) authentication.

**Setup guide:** See [CloudFormation documentation](../../docs/aws/cloudformation/cloudformation.md) for ECR and OIDC configuration.

**Commands:**
```bash
# First, login to SSO
aws sso login --profile bible-on-site-deployer

# Then deploy
cd devops
bun run deploy:ecr -- --module-name website
bun run deploy:ecr -- --module-name api
```

For a manual production website deployment, prefer an archive from the website
packaging workflow. The deployer waits for the released version in ECS and
verifies public content before acknowledging the ISR edits covered by that
archive. It uses the existing AWS SSO access to the website revalidation
parameter in Systems Manager. A fresh local Docker build also needs access to
production RDS and an ARM64-capable Buildx builder. It obtains the database
connection through a BuildKit secret and records the snapshot boundary before
rendering. Older archives without a snapshot boundary preserve pending work.

### 2. Data Deployment (Database Population)

Populates the production database with SQL files from the `data/mysql/` directory.

- **SSM Parameter Store** supplies the database URL as a SecureString. The deployer
  passes it privately to the Lambda invocation and never logs the payload.

**Commands:**
```bash
# From the repository root, validate parser compatibility without changing a database
python devops/deploy/data-deploy/validate_lambda_parser.py --parse-only

cd devops
bun run deploy:data
```

The validator and deployer share `data-deploy/sql-files.json` and use Node to
prepare the canonical reference SQL. That preparation creates missing tables,
loads reference rows and verse counts into temporary tables, and applies the
verified rows to the live tables in one transaction. The validator resolves SQL
paths from its own location, so it also works from other working directories.
Parsing is the default and never selects a database from `DB_URL`. Execution
requires an explicit `--db` URL and the `pymysql` driver; use that mode only with
a disposable local database because the SQL includes injected table/view drops.

An idle VPC Lambda can reject its first invocation with `ResourceNotReadyException`
while AWS restores its resources. The deployer retries only that pre-execution
rejection, allowing 30 waits of 10 seconds before failing. SQL uploads stay in S3
throughout recovery and are cleaned up after invocation completes or fails. Other
invocation errors and function execution failures still fail the deployment.
See [AWS Lambda function states](https://docs.aws.amazon.com/lambda/latest/dg/functions-states.html).
Run `bun run test:deploy-data` from `devops/` to validate recovery without AWS access
or database changes.
Run `python -m unittest discover -s devops/deploy/data-deploy -p "test_*.py"`
from the repository root to verify that additive migrations preserve existing rows.

#### Database credentials and the SSM endpoint

The production database Lambda accepts `db_url` in the invocation payload.
The CD deployer reads it from Parameter Store before invoking the function.
The schema recovery path below omits it and uses SSM from inside the VPC.
Keep this fallback private. Never log the payload or store credentials in a
deployment artifact.

The SSM interface endpoint also serves ECS startup requests through private
DNS. Public task IPs alone do not demonstrate that replacements can start
without the endpoint. Keep it enabled until [#4021](https://github.com/bible-on-site/bible-on-site/issues/4021)
covers all callers, including schema recovery.

#### db-populator redeploy

Use this procedure for an approved handler change in account `250598594267`
in `il-central-1`. Packaging fetches the Python dependencies and RDS CA bundle.

1. Verify the account and capture the rollback artifact before touching anything:

   ```bash
   aws sts get-caller-identity  # account must be 250598594267
   aws lambda get-function --function-name bible-on-site-db-populator --region il-central-1
   ```

   Record `Configuration.CodeSha256` and `Configuration.RevisionId`, then download
   the current zip from the presigned `Code.Location` URL and keep it private:

   ```bash
   curl --fail --silent --show-error --output db-populator-original.zip "<Code.Location>"
   ```

2. Package the checked-in handler. Cross-platform — python is the only requirement
   (already needed for pip); no unix `zip` is involved:

   ```bash
   cd devops
   bun run package:data-lambda
   ```

   The packager pip-installs the pinned requirements, copies the handler as
   `index.py`, downloads the RDS CA bundle for `il-central-1`, archives the zip
   root layout the runtime expects, and verifies the artifact: `index.py` must be
   byte-identical to the checked-in handler, with `rds-ca.pem` and `pymysql/`
   beside it. Record the local zip hash for the post-update comparison:

   ```bash
   openssl dgst -sha256 -binary lambda.zip | openssl base64
   ```

3. Update only the function code, using the recorded `RevisionId` as a concurrency
   guard, then wait for the update and compare the deployed hash:

   ```bash
   aws lambda update-function-code \
     --function-name bible-on-site-db-populator \
     --zip-file fileb://lambda.zip \
     --revision-id <recorded RevisionId> \
     --region il-central-1
   aws lambda wait function-updated-v2 --function-name bible-on-site-db-populator --region il-central-1
   aws lambda get-function-configuration \
     --function-name bible-on-site-db-populator --region il-central-1 --query CodeSha256 --output text
   ```

   The returned `CodeSha256` must equal the local zip hash. If it does not, stop
   and redeploy the rollback zip (step 6) before investigating.

4. Check an authorized data deployment for successful per-file statement
   counts. Correlate the Lambda invocation window with CloudTrail events for
   `ssm.amazonaws.com`. Distinguish the deployer's parameter read from calls
   made by the Lambda execution role. A normal deployment should only need
   the former. A full production deployment replaces data, so avoid running
   one solely to exercise network access.

5. For rollback, repeat step 3 with the original zip and the latest verified
   revision ID. Confirm the restored hash matches the original.

#### Endpoint migration checks

Before changing private DNS, inventory SSM clients by execution role and
endpoint ID in CloudTrail. Test a credential path for schema recovery that
preserves the existing caller contract. Check subnet routes, security groups
and IAM restrictions for all three ECS services.

For an approved migration window, retain the endpoint while testing the
public SSM route. Save its configuration and policy. Pause concurrent
deployments, disable private DNS on this endpoint only, allow DNS caches to
expire, then test fresh isolated tasks for each service. Confirm successful
parameter reads outside the endpoint and verify the database callers. Do
not replace serving tasks during the test. Restore private DNS immediately
on any failure and verify fresh task startup on the original path.

Retire the endpoint only after approval and a successful observation window.
Coordinate the endpoint inventory in `devops/cost-audit.mjs` and the reference
template. Recreating a deleted endpoint takes time and changes its ID.

#### Schema-only releases

Data CI and parser tests still run for migration-only changes. When there is at
least one changed file under data/ and every such file matches
data/mysql/tanahpedia_alter_*.sql or the daily-bulletin/WhatsApp upgrades, the
master release skips the full data CD job. A bulletin upgrade may include its
bootstrap invocation and preservation fixture in db-populator/src/main.rs.
Related deploy-tooling, parser, test, and documentation changes do not turn that
case into a bootstrap deployment. Static/scripture SQL, pipeline data, and mixed
data changes retain the normal full-release path.

This is a routing safeguard, not proof that SQL is additive or approved. Deleted
migration files also take the manual route and must never be invoked. Deliver
each reviewed schema migration separately after explicit AWS approval and record
the production validation; merging a schema-only PR does not apply its SQL.
A tooling-only change retains the existing full-release behavior, so review its
production impact separately.

#### Mention-decoration schema recovery

The schema migration `data/mysql/tanahpedia_alter_mention_decoration.sql` creates
the missing table without replacing existing rows. It does not import annotations
or change scripture, articles, or public URLs.

Before merging, confirm that this change takes the schema-only/manual release
route. A mixed data change still triggers full data CD; do not use that route for
this single-table recovery. Keep the PR unmerged until its current AWS-impacting
changes receive explicit approval. Independently verify the live parser before
any migration execution, even when the repository tests are green.

After explicit approval of the AWS changes, use this bounded recovery procedure:

1. Verify account `250598594267` and region `il-central-1`. Download the currently
   deployed `bible-on-site-db-populator` ZIP, verify its `CodeSha256`, and keep the
   original ZIP as the rollback artifact. Record its current `RevisionId`.
2. Patch only the two table-matching regexes in the downloaded `index.py`, in
   `preprocess_sql` and `execute_sql_streaming`. Replace this exact pattern:

   ```python
   r'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?(\w+)[`"]?'
   ```

   with:

   ```python
   r'CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)[`"]?(\w+)[`"]?'
   ```

   Refuse to package if there are not exactly two expected matches. Preserve
   every other source byte, the existing SSM credential/invocation handler, and
   every bundled dependency. Check that only `index.py` changed in the ZIP and
   run the parser-preservation tests against that actual prepared handler.
3. Update only the Lambda code, using the recorded `RevisionId` as a concurrency
   guard. Wait for a successful update and verify the deployed `CodeSha256`
   matches the prepared archive. Older parsers inject a table drop even before
   `CREATE TABLE IF NOT EXISTS`, so they must not execute this migration.
4. Upload only `tanahpedia_alter_mention_decoration.sql` to
   `bible-on-site-data-deploy`, under a unique prefix such as
   `sql/schema-recovery/<reviewed-commit>/<execution-id>/`. Invoke the preserved
   live handler with exactly this legacy payload shape:

   ```json
   {
     "sql_files": ["tanahpedia_alter_mention_decoration.sql"],
     "s3_prefix": "sql/schema-recovery/<reviewed-commit>/<execution-id>/"
   }
   ```

   This payload relies on the private SSM endpoint for credentials. Do not add
   `db_url` or log credential values. Do not run the full `bun run deploy:data`
   payload for this recovery: it also replaces bootstrap tables and commentary
   data. Remove the temporary SQL object after verifying the invocation result.

Do not replace the live handler wholesale with the repository handler for this
repair. The general deployer passes a private `db_url` and replaces
more data than this recovery requires.

Verify the table and reader query, then invalidate `tanahpedia-mention-refs` to
clear empty results cached before the schema existed. Use the existing website
`POST /api/revalidate?tag=tanahpedia-mention-refs` contract, with the credential in
the `x-revalidate-secret` header, never in the URL or logs. Verify every active
website instance was invalidated, then check a fresh chapter render and logs.
Repeating the migration must preserve existing annotations.

If application rollback is needed, leave the additive table and any rows in
place. Keep the original Lambda ZIP available, but do not restore its destructive
parser while this migration remains in the deployment manifest. A parser
rollback must first exclude the migration from subsequent data deployments.

#### Verified production recovery (2026-10-25)

The bounded recovery was applied in account 250598594267, il-central-1. The live
parser-only package has CodeSha256
lYrF4yIyfwnLBEy40yprsny6jQ8h01GK9rdbiUbU1NU=. Only the two parser expressions in
index.py changed; the credential handler and all 51 dependency entries were
preserved. The original ZIP and its verified hash are retained as private
rollback artifacts.

Only the mention-decoration CREATE TABLE migration was executed, then repeated.
Production checks passed for the 22 columns, declared indexes and foreign-key
support indexes, both foreign keys, article deletion cascade, and zero rows
before and after the repeat. The exact reader SELECT now succeeds. The sole
active website instance's mention-reference cache was invalidated, and both
public domains' health plus fresh chapter requests returned 200.

The router is not permitted to connect to RDS by the existing security groups.
Verification used read-only SQL through the existing Lambda instead; no network
policy was widened. No full bootstrap or commentary payload was run.

**Required Environment Variables (set via OIDC in CI):**
- `AWS_REGION` - AWS region (e.g., `il-central-1`)

**SSM Parameters used:**
- `bible-on-site-tanah-db-url` (SecureString)

## Directory Structure

```
deploy/
├── README.md           # This file
├── deployer-base.mts   # Abstract base deployer class
├── ecr-deploy/         # AWS ECR deployment scripts
│   ├── .env.example    # Template for AWS SSO credentials
│   ├── index.mts       # Entry point
│   ├── ecr-client.mts  # AWS ECR client utilities
│   ├── ecr-deployer-base.mts  # ECR-specific deployer (extends DeployerBase)
│   ├── api-deployer.mts       # API-specific deployer
│   └── website-deployer.mts   # Website-specific deployer
└── data-deploy/        # Database deployment scripts
    ├── .env.example    # Template for environment variables
    ├── index.mts       # DataDeployer (extends DeployerBase)
    ├── sql-files.json  # Shared production SQL deployment manifest
    └── validate_lambda_parser.py  # Lambda-compatible SQL validation
```
