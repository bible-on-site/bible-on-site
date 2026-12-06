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
