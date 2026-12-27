# Native app migration progress

The [dashboard](https://bible-on-site.github.io/bible-on-site/) is generated from
the [app specification](../spec/README.md) and the files in this directory by
[`devops/migration-dashboard/build.mjs`](../../../devops/migration-dashboard/build.mjs).
New specs and criteria appear automatically as `unassessed`.

## Updating alongside a migration PR

Edit [`progress.json`](progress.json) in the same PR as the Android (#4169) or
iOS (#4170) work. CI checks PRs that change `app/`, `app-android/`, or
`app-ios/`. If the changes don't affect migration progress, include
`Migration-Dashboard: no-impact — <reason>` on its own line in the PR body.

Each entry applies one state to a list of criteria, named
`<spec file without .md>#AC-<n>`, on one or both platforms:

| Status | Meaning |
| --- | --- |
| `unassessed` | Default; no entry needed. |
| `in-progress` | Partly built, or not yet on `master`. |
| `implemented` | Built on `master`, the whole criterion not yet demonstrated. |
| `verified` | The whole criterion demonstrated by a linked test or PR result. Only this counts toward completion. |

Optional fields: `evidence` (`https://` links), `note` and `blocker`. A
`verified` entry without evidence does not count. A criterion may appear once
per platform. `exclusions` lists criteria that do not apply to a platform, with
the reason. `gates` holds release and store cutover readiness.

## New and changed criteria

[`criteria.lock.json`](criteria.lock.json) records the reviewed wording of each
criterion. Criteria missing from it show as `new`, reworded ones as `changed`,
and a `verified` claim on either stops counting. After reviewing the claims for
the affected criteria, record the current wording:

```sh
node devops/migration-dashboard/build.mjs --accept
```

Removed criteria are listed on the page; delete their `progress.json` entries
when accepting.

## Local preview

```sh
node --test devops/migration-dashboard/build.test.mjs
node devops/migration-dashboard/build.mjs
```

The page is written to `devops/migration-dashboard/dist/index.html`.

## Publishing

[`pages.yml`](../../../.github/workflows/pages.yml) validates pull requests that
touch these inputs, publishes from `master`, and can be run manually. The
repository's Pages source must be set to **GitHub Actions**.
