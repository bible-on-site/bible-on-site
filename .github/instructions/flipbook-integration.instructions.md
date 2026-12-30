---
description: "Web integration with doradsoft/flip-book"
applyTo: "web/bible-on-site/**/929/**, **/Sefer*.tsx, **/FlipBook*, **/copy-local-flip-book*"
---

# Flip Book Integration

## Local development

Build the web packages with `bun run build` in
[doradsoft/flip-book](https://github.com/doradsoft/flip-book). Then run
`USE_LOCAL_FLIP_BOOK=1 bun run postinstall` from `web/bible-on-site`.
A fresh override looks for the sibling `flip-book` checkout first, then
`html-flip-book` for existing clones. Automatic startup tries each in order
until a version meets the registry pin. Explicit opt-in can use an older
checkout. A `file:` dependency selects its own checkout across commits. Subsequent builds refresh a copied override from the recorded
worktree. Use `USE_LOCAL_FLIP_BOOK=0` to disable automatic refresh and
`bun run flip-book:npm` to restore the registry files.

## Web package releases

CI and production consume the published `html-flip-book-react` package.
Merge upstream web changes first and wait for automated npm publication.
The web, Swift and Kotlin packages share a release tag. Never publish manually
or create a GitHub release by hand. See the [library workflow](https://github.com/doradsoft/flip-book/blob/master/.cursor/rules/ci-cd.mdc).

When upgrading, update `html-flip-book-react` in `package.json`,
`NPM_VERSION` in `scripts/toggle-flip-book-dep.mjs` and the exact React and
vanilla version exceptions in `bunfig.toml`, then refresh `bun.lock`.
