# Asset CDN migration to CloudFront Pro

Migrate distribution `E1WMX9UV9D2726` in AWS account `250598594267` in place. Keep `https://dpcnux643agl3.cloudfront.net`, the public S3 origin in `il-central-1`, and `Managed-CachingDisabled`. The migration has two stages. Validate the configuration while delivery is still on pay-as-you-go, then start the paid subscription after approval. Follow root `AGENTS.md` for live AWS authorization.

## Compatibility

- Pro supports the managed `CORS-S3Origin` policy. It forwards the same three CORS headers as the current custom policy. It drops query strings before S3. CloudFront handles valid byte ranges separately. [Plan features](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html) · [Managed policy](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html#managed-origin-request-policy-cors-s3origin) · [Byte ranges](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RangeGETs.html)
- Native build downloads are full GETs to bare MP3 and Opus paths and verify their hashes. Website and admin asset delivery is gated by `BROWSER_ASSETS_BASE_URL`. Keep it unset. Keep `ASSETS_BASE_URL` pointing to the CDN for native packaging. Legacy S3 links and S3 uploads remain direct. [Native downloader](../../app/devops/prepare_recitation_assets.py) · [Browser rollout gate](assets-cdn-browser-rollout-2026-11-17.md)
- The website and admin can emit `?v=<ETag>` in legacy portrait URLs. It still distinguishes URLs in the browser when CloudFront drops it from the origin request. A direct CDN request with `?versionId=` or an S3 signed query uses the plain path at the origin once the policy changes. The `versionId` compatibility probe should therefore return the same successful portrait metadata as a plain request. Callers requiring S3 version selection or signed response overrides must use a direct S3 URL and the appropriate permissions. [Website snapshot](../../web/bible-on-site/scripts/stage-author-portraits.mjs) · [Admin asset URLs](../../web/admin/src/server/s3.ts)

## Stage 1. Validate on pay-as-you-go

Use Bash from the repository root, Node.js, Python, and an AWS CLI v2 build that includes `pricing-plan-manager`. Use the configured AWS SSO profile. Check that `aws sts get-caller-identity --profile AdministratorAccess-250598594267` returns account `250598594267`. Confirm authorization for the live WAF and forwarding-policy writes before running any write command in this stage.

1. Review the current price, usage and recent billed charges. Pro is $15 per month with monthly allowances of 10 million requests and 50 TB. Confirm the distribution is deployed on pay-as-you-go and there is no unexpected existing or pending subscription. Save `aws cloudfront get-distribution-config --id E1WMX9UV9D2726` including its `ETag`, bucket policy and CORS, and current GitHub variable values outside the repository. Run the asset checker with the same `--candidate` as in step 4 and omit `--mode`. [CloudFront plan features and eligibility](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html)
2. Create or verify the dedicated WAFv2 web ACL `bible-on-site-assets-pro` with scope `CLOUDFRONT` in `us-east-1`. Use default `Allow`, zero rules and no logging. The ACL must be exclusive to this distribution. Save its ARN as `acl`. If no matching ACL exists, create it with the command below. Standalone pay-as-you-go WAF charges can apply during this stage. [AWS WAF pricing](https://aws.amazon.com/waf/pricing/)

```bash
cdn_profile=AdministratorAccess-250598594267
acl=$(aws wafv2 create-web-acl --name bible-on-site-assets-pro --scope CLOUDFRONT --region us-east-1 \
  --default-action 'Allow={}' --rules '[]' \
  --visibility-config SampledRequestsEnabled=false,CloudWatchMetricsEnabled=true,MetricName=bible-on-site-assets-pro \
  --query Summary.ARN --output text --profile "$cdn_profile")
```

3. Check the ACL associations before generating the update. An existing association must reference only E1WMX9UV9D2726.

```bash
aws cloudfront list-distributions-by-web-acl-id --web-acl-id "$acl" --profile "$cdn_profile"
```

Generate the update from the current distribution.

```bash
cdn_profile=AdministratorAccess-250598594267
cdn_work=$(mktemp -d)
if command -v cygpath >/dev/null; then cdn_work=$(cygpath -am "$cdn_work"); fi
node devops/assets-cdn.mjs --kind pro-migration --web-acl-arn "$acl" --profile "$cdn_profile" > "$cdn_work/update.json"
```

Compare the generated `DistributionConfig` with the saved configuration. Expect only `DefaultCacheBehavior.OriginRequestPolicyId` and `WebACLId` to change. After reviewing them, submit with the generator's `IfMatch` and wait for `Deployed`. If AWS rejects a stale `IfMatch`, reread the configuration and compare it with the baseline before regenerating the request.

```bash
aws cloudfront update-distribution --cli-input-json "file://$cdn_work/update.json" --profile "$cdn_profile" &&
  aws cloudfront wait distribution-deployed --id E1WMX9UV9D2726 --profile "$cdn_profile"
```

4. Verify the deployed configuration, enabled status, exact hostname, GET/HEAD/OPTIONS, caching and error TTLs, and the dedicated ACL's default action and rules. Run the managed-policy checker and verify representative website and direct S3 asset URLs. Check CloudFront 4xx and 5xx rates for an unexpected change.

```bash
node devops/assets-cdn-check.mjs --candidate https://dpcnux643agl3.cloudfront.net --mode managed-s3-cors
```

5. Run the regular native preparation script with empty caches and temporary output. Use Android and Windows to cover both Opus and MP3. Verify that every checked-in audio identity passes the script's SHA-256 checks and that catalogs and pack hashes match the same revision prepared with direct S3. The prepare command performs no store publication. Use temporary `--app-directory` paths for both runs.

```bash
(
  set -e
  for cdn_platform in Android Windows; do
    RECITATION_ASSETS_ORIGIN=https://dpcnux643agl3.cloudfront.net \
      python app/devops/prepare_recitation_assets.py --platform "$cdn_platform" \
      --cache "$cdn_work/cdn-cache-$cdn_platform" --app-directory "$cdn_work/cdn-$cdn_platform"
    RECITATION_ASSETS_ORIGIN= python app/devops/prepare_recitation_assets.py \
      --platform "$cdn_platform" --cache "$cdn_work/s3-cache-$cdn_platform" \
      --app-directory "$cdn_work/s3-$cdn_platform"
    cmp "$cdn_work/cdn-$cdn_platform/Resources/Raw/recitation-catalog.json" \
      "$cdn_work/s3-$cdn_platform/Resources/Raw/recitation-catalog.json"
  done
)
```

## Stage 2. Activate after billing approval

Proceed after the pay-as-you-go checks pass and the live subscription is authorized. Verify account, Pro eligibility and price again. Use the same CloudFront distribution and dedicated WAF ARN as the only subscription resources. A pending subscription incurs no plan charge. [AWS activation and billing](https://docs.aws.amazon.com/PricingPlanManager/latest/UserGuide/plan-management.html)

```bash
node devops/assets-cdn.mjs --kind pro-subscription --web-acl-arn "$acl" --profile "$cdn_profile" > "$cdn_work/subscription.json" &&
  aws pricing-plan-manager create-subscription --region us-east-1 \
    --cli-input-json "file://$cdn_work/subscription.json" --profile "$cdn_profile"
```

Record the subscription ARN as `subscription`. Verify `PENDING_APPROVAL`, `CloudFront`, `PRO` and the exact resource pair via `get-subscription`. Before retrying creation, look for the distribution and ACL in `list-subscriptions`. Use the current subscription `eTag` for approval. Billing starts when the paid subscription is approved and is prorated for the remainder of the billing month. [Pricing Plan Manager operations](https://docs.aws.amazon.com/PricingPlanManager/latest/UserGuide/getting-started-pricingplanmanager-api.html)

```bash
aws pricing-plan-manager approve-paid-subscription --region us-east-1 \
  --arn "$subscription" --if-match "$subscription_etag" --profile "$cdn_profile"
```

Confirm that `get-subscription` reaches `ACTIVE`, CloudFront shows Pro for the same distribution, and the managed-policy probe still passes. After billing data refreshes, verify the plan charge and watch requests, bytes and errors. Existing pay-as-you-go charges accrued before activation can still appear on the invoice. [AWS invoice treatment](https://docs.aws.amazon.com/PricingPlanManager/latest/UserGuide/understanding-bill.html)

## Rollback

- **Before approval.** Cancel a pending subscription with `cancel-subscription` and its current `eTag`. Pending cancellation is immediate. Use a fresh distribution `ETag` to restore the two saved settings from Stage 1, preserving any separately reviewed edits. Wait for deployment and rerun the baseline probe. Remove the dedicated ACL if created for this change and confirmed detached.
- **After approval.** `cancel-subscription` schedules return to pay-as-you-go at the billing month boundary. Check its effective date and keep the dedicated ACL attached and the managed policy in place until AWS confirms the switch. For urgent native build recovery, remove the build-only `ASSETS_BASE_URL` variable so rerun jobs fetch the original S3 URLs. Keep the CDN enabled to serve existing links. Once pay-as-you-go is effective, restore the saved policy and ACL settings, wait for deployment, run the baseline probe, and remove the detached ACL. Restore the build variable once delivery passes. [Cancellation behavior](https://docs.aws.amazon.com/cli/latest/reference/pricing-plan-manager/cancel-subscription.html) · [Plan WAF requirement](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html)
