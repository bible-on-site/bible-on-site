# GitHub Actions production access

`GitHubActionsECRDeployRole` grants the existing production packaging and
deployment permissions to `bible-on-site/bible-on-site` workflows on `master`.
The trust policy requires the AWS STS audience and the exact `master` OIDC
subject in [the IAM reference](cloudformation/github-oidc.yaml). The API release
and production database backup use their own roles.

| Production job | Trigger using the shared role |
| --- | --- |
| Package Website | `master` push or manual CI run from `master` that triggers website packaging |
| Website and admin deployment | `repository_dispatch` on the default branch |
| Bulletin and database deployment | `repository_dispatch` on the default branch |
| Calendar PDF publication | `master` push or a manual publication from `master` |
| RDS build access cleanup | Completion of a `master` push or dispatch CI run, or a manual run from `master` |

Same-repository pull requests and merge groups build the website against local
MySQL fixture data. The candidate job has no AWS OIDC permission. The full
release build uses production data only on `master`.

## Manual corrected-recitation upload boundary

The manual corrected-recitation workflow does **not** use
`AWS_DEPLOY_ROLE_ARN`. Its only AWS credential is the dedicated
`AWS_MANUAL_RECITATION_UPLOAD_ROLE_ARN` secret in the
`manual-recitation-upload-production` GitHub Environment. That environment is
configured with these protections:

- `doradsoft` is the sole required reviewer;
- repository administrators cannot bypass deployment protection;
- only the `master` branch may deploy to the environment; and
- self-review is allowed only because the same owner is both the sole
  authorized dispatcher and the sole required reviewer. The approval remains an
  additional explicit click after dispatch.

The workflow additionally refuses to run unless the event is
`workflow_dispatch`, the repository is `bible-on-site/bible-on-site` with
immutable repository id `810119373` and owner id `171557592`, the selected ref
is exactly `master`, the executing actor is `doradsoft` with immutable actor id
`5598420`, the triggering actor is `doradsoft`, and the run is the first
attempt. The first-attempt check means GitHub's re-run button cannot reuse a
prior operator-approved attempt; a retry requires a fresh explicit dispatch and
fresh environment approval. These workflow checks are defense in depth; they do
not replace the environment approval boundary.

### Pre-dispatch prerequisites

Do not treat the presence of the workflow on `master` as permission or readiness
to upload. All of these prerequisites must be true first:

1. The corrected-edition consumption contract from #4177, or an equivalent
   successor contract, is merged on `master`. Until then current consumers do
   not understand `recordings/corrected/{audioSha256}/{perekId}_record.mp3`;
   the workflow intentionally checks the contract and stops before downloading
   the payload or assuming AWS credentials.
2. Human listening acceptance for the מלכים א ז donor transition is recorded in
   #3753. Machine evidence alone does not authorize publication.
3. Dorad creates the live `GitHubActionsManualRecitationUploadRole` in IAM.
   This live IAM step is intentionally manual and is not performed by the
   repository automation. The role must match the reference in
   [github-oidc.yaml](cloudformation/github-oidc.yaml):
   - trust audience `sts.amazonaws.com`;
   - exact trust subjects
     `repo:bible-on-site/bible-on-site:environment:manual-recitation-upload-production`
     and the equivalent immutable-subject form
     `repo:bible-on-site@171557592/bible-on-site@810119373:environment:manual-recitation-upload-production`,
     so opting into immutable OIDC subjects does not strand the one-time role;
   - trust ref exactly `refs/heads/master`, since an environment subject does
     not itself name a branch;
   - immutable trust repository id `810119373` and repository owner id
     `171557592`;
   - trust actor id exactly `5598420` (`doradsoft`'s immutable GitHub user id);
   - `sts:GetCallerIdentity` for account verification;
   - `s3:GetObject` only on the two exact corrected MP3 and Opus keys; and
   - `s3:PutObject` only on the same two keys with `s3:if-none-match` exactly
     `*`, so even these keys are create-only at the IAM layer. `ListBucket` is
     intentionally absent.
4. Dorad stores that role ARN as the
   `AWS_MANUAL_RECITATION_UPLOAD_ROLE_ARN` **environment** secret in
   `manual-recitation-upload-production`. A repository secret or the shared
   deploy role is not a substitute. Before touching S3, the uploader verifies
   both the production account id and the assumed dedicated role name, so a
   mistakenly stored shared-role ARN fails closed.
5. The draft release `temp-audio-upload-3974-20261214` still contains exactly
   the two expected assets with their expected sizes, MIME types and SHA-256
   digests. The workflow verifies that manifest and the downloaded bytes before
   any AWS call.

The first workflow input requires the operator to type the corrected MP3
SHA-256. `dry_run` defaults to `true`; that mode validates the payload and
performs read-only exact-key remote inspection, but never calls `PutObject`.
Only explicitly setting `dry_run` to `false` allows the conditional create.
Even then the uploader uses S3 object bytes, SHA-256, size, MIME type and cache
metadata as the authoritative mutation decision. Public S3/CloudFront reads are
a separate non-mutating verification stage, so a negative edge response cannot
make an already exact additive object appear unrecoverable or justify an
overwrite.

The draft release is visible only to push-capable tokens. For that reason the
job that downloads the draft assets requires `contents: write`; this is a
GitHub draft-visibility constraint rather than a need to mutate the repository.
Checkout disables credential persistence, `GH_TOKEN` is exposed only to the
download step, and the payload-manifest/hash verification steps run without
`GH_TOKEN`.

## Cutover

1. Confirm GitHub's default branch is `master`. Verify the candidate build and
   its required CI gate on a normal same-repository pull request and merge group.
   Check that the candidate build uses local MySQL and skips all AWS steps.
2. Verify the AWS account with the authorized operator profile. Read the live
   trust policy and confirm the shared role ARN, OIDC provider and exact subject
   in a recent successful `master` role assumption in CloudTrail. Save the
   current trust document outside the repository for comparison and recovery.
3. Obtain approval for the live IAM change. Wait for the workflow change to land
   on `master` and let any role-backed packaging and deployment jobs finish.
   In IAM, edit the shared role's trust relationship using the reference
   `StringEquals` condition and the verified provider. Preserve its managed and
   inline permissions, session duration and role ARN. This role is managed
   directly in IAM.
4. Read back the trust policy and verify the exact `master` condition and AWS
   audience. Confirm the next normal `master` release build still completes
   production SSG and releases temporary RDS access. Follow regular deployments
   as they run and use CloudTrail to verify successful new assumptions use the
   expected `master` subject.

The trust update governs new role sessions. Earlier sessions retain their
remaining lifetime. If immediate revocation is required, coordinate it with
any running production job. [AWS role session revocation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_revoke-sessions.html)

## Recovery

If a `master` job loses AWS access, pause affected releases and compare its
GitHub event and CloudTrail records with the saved policy. Correct the
`master` trust entry or the workflow invocation, then retry the affected job.
Keep the scoped trust in place if reverting the CI packaging change. The
running services continue to use their current deployed revisions while the
release pipeline is recovered.

If the manual corrected-recitation upload fails after a conditional create,
do not overwrite either object. Dispatch a fresh workflow run later rather than
using GitHub's re-run button: exact S3 bytes and metadata make the upload
idempotently skip mutation, while any occupied key whose content cannot be
proven exact remains a fail-closed operator incident. A fresh dispatch can
therefore retry the separate public propagation stage after CloudFront
propagation without changing the overwrite decision.
