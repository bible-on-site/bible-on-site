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

#### db-populator redeploy toward SSM endpoint retirement

Bounded live procedure for the one-time gated migration that replaces the live
pre-payload handler with the checked-in dual-contract handler
(`docs/aws/cloudformation/data-deploy/data-deploy-lambda.py`). The deployer has
sent `db_url` inside every invoke payload since #2579, so once the deployed code
matches the checked-in source the function never calls SSM in normal operation
and the SSM interface endpoint `vpce-0dd7903d30e03208c` (hourly cost) can be
deleted. The endpoint must stay until the redeploy is verified: the live
pre-payload handler reads SSM on every invocation, the Lambda is VPC-attached
in a VPC with no NAT, and deleting the endpoint first would break every data
deploy.

Every step needs live AWS access to account `250598594267` in `il-central-1`.
Packaging itself is offline and validated in CI — run it anywhere and carry the
zip to the authenticated workstation.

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

4. Run one real data deploy — the same payload contract the CD uses:

   ```bash
   cd devops
   AWS_REGION=il-central-1 bun run deploy:data
   ```

   The deploy must complete with the usual per-file statement counts. Confirm no
   SSM use from inside the VPC in the deploy window — the handler contract makes
   the SSM branch unreachable when `db_url` is present, and the live evidence is
   the CloudTrail event history: `GetParameters`/`GetParameter` events in the
   window may exist for the deployer's own public-API read of
   `bible-on-site-tanah-db-url`, but none may carry the Lambda execution role in
   `userIdentity`:

   ```bash
   aws cloudtrail lookup-events --region il-central-1 \
     --lookup-attributes AttributeKey=EventName,AttributeValue=GetParameters \
     --start-time <deploy start epoch> --end-time <deploy end epoch>
   ```

   The `DB_URL` environment fallback is **not** recommended: it stores the secret
   in the function configuration, visible to anyone with `lambda:GetFunction`.
   Manual invocations can pass `db_url` in the payload instead — and after step 5
   they must, because the SSM fallback path inside the VPC dies with the endpoint.

5. Delete the endpoint only after step 4 passes and the consumer audit in
   #4021 still holds (ECS tasks resolve secrets at start-up through public IPs,
   the bulletin Lambdas read env, the router has a public IP):

   ```bash
   aws ec2 delete-vpc-endpoints --vpc-endpoint-ids vpce-0dd7903d30e03208c --region il-central-1
   ```

   Verify with one more successful data deploy. Once the deletion is confirmed,
   the reference template `docs/aws/cloudformation/data-deploy/data-deploy.yaml`
   is updated separately so it keeps reflecting live state.

6. Rollback before the endpoint deletion is the original zip:

   ```bash
   aws lambda update-function-code \
     --function-name bible-on-site-db-populator \
     --zip-file fileb://db-populator-original.zip \
     --region il-central-1
   ```

   Rolling the handler back restores the runtime SSM dependency, so the endpoint
   must stay while the old code is deployed. After the endpoint is deleted,
   recreating it is not instantaneous — keep the working handler deployed while
   investigating any failure instead of rolling back.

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

   The unchanged live handler retrieves its credentials from SSM. Do not add
   `db_url` or log credential values. Do not run the full `bun run deploy:data`
   payload for this recovery: it also replaces bootstrap tables and commentary
   data. Remove the temporary SQL object after verifying the invocation result.

Do not replace the live handler wholesale with the repository handler for this
repair. The repository's general deployer passes a private `db_url` payload,
which is a separate credential-contract change requiring separate approval.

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
