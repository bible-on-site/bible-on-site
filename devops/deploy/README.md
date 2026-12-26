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

#### Database credentials and network access

Every production caller, including manual recovery, must supply `db_url`.
Read the SecureString on the caller side and pass it in memory in the
invocation payload. Never log the URL or payload or save them in artifacts.
The database Lambda has no NAT gateway or configured `DB_URL`. The legacy
SSM lookup in its code requires separate network access and cannot support
production recovery. Use the [pinned connection check](#mention-decoration-schema-recovery)
below before recovery. Use the S3 gateway for SQL file downloads.

Website, API and admin tasks use their execution role to retrieve secrets
over HTTPS from the regional SSM API. Keep public IP assignment, outbound
HTTPS, DNS, subnet routes and the required Parameter Store and KMS permissions
working for replacement tasks. Do not add a private endpoint requirement to
the task execution role.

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
   and redeploy the rollback zip (step 5) before investigating.

4. Check an authorized data deployment for successful per-file statement
   counts. Correlate the Lambda invocation window with CloudTrail events for
   `ssm.amazonaws.com`. Distinguish the deployer's parameter read from calls
   made by the Lambda execution role. A normal deployment should only need
   the former. A full production deployment replaces data, so avoid running
   one solely to exercise network access.

5. Verify the original handler accepts `db_url` before rollback. Repeat step 3
   with the original zip and the latest verified revision ID. Confirm the
   restored hash matches the original.

#### SSM connectivity and rollback

Keep the S3 gateway and its route table association intact. In account
`250598594267`, region `il-central-1`, the [cost audit](../cost-audit.mjs)
checks the gateway independently of any SSM interface endpoint.

1. Check running services and active releases. For each service, start one
   isolated Fargate task with the current task definition, subnets, security
   groups and public IP setting. Verify the image supports an immediate
   `/bin/true` override before launching. Leave serving tasks untouched.
2. Check that each task exits successfully and match its task ID to a
   successful execution-role `GetParameters` event in CloudTrail. Check
   the caller and endpoint ID. Run the version-pinned, empty-file database
   probe below. Only the caller should read the parameter.
3. If the public path fails during cutover, restore private DNS on the
   existing SSM endpoint. After deletion, first check for an existing
   replacement. If none exists, use the private pre-cutover snapshot in
   EC2 create-vpc-endpoint input format. Verify the account, region, VPC,
   regional SSM service, subnets, security groups, endpoint policy, IP and
   DNS options against the approved snapshot. Use private DNS enabled.
   Set `SNAPSHOT` to the private JSON file. Check for `DryRunOperation`
   before running the same command without `--dry-run` for authorized rollback.

   ```bash
   aws ec2 create-vpc-endpoint --region il-central-1 --dry-run \
     --cli-input-json "file://$SNAPSHOT"
   ```

4. Record the new ID. Wait for the endpoint to become available, verify
   the VPC resolver returns its private interface addresses, and repeat
   startup, connectivity and service health checks. If keeping the
   replacement, update the reference inventory and audit with its new ID.
   Run the hosted cost audit and report any regression on
   [#4021](https://github.com/bible-on-site/bible-on-site/issues/4021).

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

Use the manual, single-file path for recovery. The full `bun run deploy:data`
command replaces other tables and commentary data. Never use it to check
connectivity or to repair just this table.

1. Use a published numeric version of `bible-on-site-db-populator` in account
   `250598594267`, region `il-central-1`. Inspect the archive for that version
   and verify its SHA-256 digest against the version's `CodeSha256` (base64).
   Avoid aliases and `$LATEST` because they can change between review and use.
   Reuse an existing reviewed version. Publishing a new version is a separate
   production write. Before publishing, confirm Dorad's AWS authorization covers
   that write, its scope and rollback. If it does not, stop for approval.
   Use both `CodeSha256` and `RevisionId` preconditions and verify the new
   version without changing aliases or traffic. Check that `preprocess_sql`
   and `execute_sql_streaming` both preserve `CREATE TABLE IF NOT EXISTS`
   without injecting a drop. Check that the handler uses a supplied `db_url` before
   its SSM fallback and skips SQL for an empty file list. If any check fails,
   stop and review the handler separately. This recovery needs no code update.
2. From the trusted operator workstation, replace the version and hash
   placeholders below with the reviewed values. Run the probe with Python
   and Boto3 using the approved AWS session. Keep debug logging off. The
   probe opens a connection and sends no SQL files. No database credential
   goes into the shell, a file or the Lambda configuration.

```python
import json
import boto3
from botocore.config import Config

session = boto3.Session(profile_name="AdministratorAccess-250598594267", region_name="il-central-1")
if session.client("sts").get_caller_identity()["Account"] != "250598594267":
    raise SystemExit("Wrong AWS account")
target = "bible-on-site-db-populator"
client = session.client("lambda", config=Config(retries={"total_max_attempts": 1}))
version = "<reviewed numeric version>"
if not version.isascii() or not version.isdecimal() or version.startswith("0"):
    raise SystemExit("Use a published version number")
config = client.get_function_configuration(FunctionName=target, Qualifier=version)
if (config["Version"] != version or config["State"] != "Active"
        or config["CodeSha256"] != "<reviewed CodeSha256>"):
    raise SystemExit("Verify the live handler before continuing")

def check_connection():
    param = session.client("ssm").get_parameter(Name="bible-on-site-tanah-db-url", WithDecryption=True)
    url = param["Parameter"]["Value"]
    if not url:
        raise ValueError("Missing database URL")
    payload = {"sql_files": [], "s3_prefix": "", "db_url": url}
    response = client.invoke(FunctionName=target, Qualifier=version, Payload=json.dumps(payload).encode())
    if (response.get("FunctionError") or response["StatusCode"] != 200
            or response.get("ExecutedVersion") != version):
        return False
    result = json.loads(response["Payload"].read())
    return result["statusCode"] == 200 and json.loads(result["body"])["results"] == []

try:
    ok = check_connection()
except Exception:
    ok = False
if not ok:
    raise SystemExit("Database probe failed. Do not proceed.")
print("Connected without executing SQL.")
```

**Applying the migration**

For an approved recovery only, upload the reviewed
`tanahpedia_alter_mention_decoration.sql` to `bible-on-site-data-deploy`
under a new `sql/schema-recovery/<reviewed-commit>/<execution-id>/`
prefix. Verify the uploaded bytes against the reviewed file. Use the same
caller-side parameter read and synchronous invocation as the probe. Keep
the same numeric `Qualifier` and check `ExecutedVersion`. Supply
the single filename in `sql_files` and the exact prefix in `s3_prefix`.
Replace the empty-results check with a check for exactly one result for
that file with `status == "success"` and the reviewed statement count.
If the response is ambiguous, check the database before attempting another
invocation. Remove the temporary SQL object after verification.

Verify the table and reader query, then invalidate `tanahpedia-mention-refs` to
clear empty results cached before the schema existed. Use the existing website
`POST /api/revalidate?tag=tanahpedia-mention-refs` contract, with the credential in
the `x-revalidate-secret` header, never in the URL or logs. Verify every active
website instance was invalidated, then check a fresh chapter render and logs.
Repeating the migration must preserve existing annotations.

If application rollback is needed, leave the additive table and its rows in
place. Preserve the parser safeguards for every subsequent deployment.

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
