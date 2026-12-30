# Testing Practices

## Overview

This project follows a "catch things early" philosophy—issues should be detected as early as possible in the development lifecycle. Testing is structured to provide multiple layers of verification, and coverage measurement gives confidence in how representative the tests are.

## Testing Strategy

**Prefer unit tests over e2e tests.** When implementing features:

1. **Extract pure business logic** into separate, testable functions that don't depend on framework-specific APIs (e.g., Next.js `headers()`, React hooks).
2. **Write unit tests first** for the extracted logic - they run faster, are more reliable, and provide better error isolation.
3. **Add e2e tests** for integration verification - confirming the full stack works together (e.g., HTTP endpoints, rendered pages).
4. **Design for testability** - if a function can only be tested via e2e, refactor it to separate pure logic from side effects.

Example pattern:

```typescript
// ❌ Hard to unit test - depends on Next.js headers
export default async function sitemap() {
  const headers = await headers();
  // ... all logic mixed with framework code
}

// ✅ Testable - pure logic extracted
export function generateSitemapEntries(config: SitemapConfig) {
  // ... pure business logic, easily unit tested
}

export default async function sitemap() {
  const headersList = await headers();
  return generateSitemapEntries({ baseUrl: ..., lastModified: new Date() });
}
```

## Test Description Conventions

When writing tests, follow this naming convention for `describe` and `it`/`test` blocks:

- **Top-level `describe` blocks**: Use the subject being tested (e.g., component name, function name, module name)
- **Nested `describe` blocks**: Use contextual descriptions or scenarios (e.g., "when user is authenticated", "with invalid input")
- **Leaf `it`/`test` blocks**: Use expectation verbs describing the expected behavior (e.g., "returns the correct value", "throws an error", "renders the component")

Example:

```typescript
describe('UserService', () => {
  describe('getUser', () => {
    describe('when user exists', () => {
      it('returns the user object', () => { ... });
    });
    describe('when user does not exist', () => {
      it('throws UserNotFoundError', () => { ... });
    });
  });
});
```

## Test Types

Ideally, all modules should have unit tests, E2E tests, and performance tests. The table below shows the current implementation status:

| Module   | Unit Tests | E2E Tests | Performance Tests |
| -------- | ---------- | --------- | ----------------- |
| Website  | ✅         | ✅        | ✅                |
| API      | ✅         | ✅        | ❌                |
| Admin    | ✅         | ✅        | ❌                |
| Bulletin | ✅         | ❌        | ❌                |
| App      | ✅         | ✅        | ❌                |
| Data     | ✅         | ❌ (integration) | ❌         |

### Unit Tests

Unit tests verify individual functions, components, and modules in isolation. They run quickly and provide fast feedback during development.

- **Website**: Uses Jest with SWC transformation
- **API**: Uses Cargo test with inline `#[cfg(test)]` modules. Run with `cargo make test-unit`
- **App**: Uses xUnit with FluentAssertions and Moq (tests in `BibleOnSite.Tests`)
- See: [Website Coverage Documentation](../tests/website/coverage/coverage.md), [App Coverage Documentation](../tests/app/coverage/coverage.md)

### End-to-End (E2E) Tests

E2E tests verify complete user flows through the application, testing the integration between components, services, and external systems.

- **Website**: Uses Playwright with Monocart reporter
- **Admin**: Uses Playwright (tests in `web/admin/tests`)
- **API**: Uses Playwright with cargo-make orchestration
- **App**: Windows UI Automation via xUnit + FlaUI (`BibleOnSite.Tests.E2E`), plus the native mobile suite `BibleOnSite.Tests.MobileE2E` driven by Appium on Android emulators and iOS simulators (`app/mobile-e2e/`). Between the portable unit suite and Appium sits `app/BibleOnSite.DeviceTests` (#3349): an in-process XHarness layer that runs tests inside a dedicated test app on the Android emulator — real MAUI handlers, XAML inflation, RTL layout, platform services and UI-thread behavior. Packaged-app journeys stay on Appium.
- See: [Website Coverage Documentation](../tests/website/coverage/coverage.md), [API Coverage Documentation](../tests/api/coverage/coverage.md), [App Coverage Documentation](../tests/app/coverage/coverage.md), [Mobile E2E impact selection](../tests/app/e2e-impact.md)

### Performance & Benchmarking

Performance tests measure application behavior under load and track metrics over time.

- **Website**: Performance tests run via Playwright with the `perf` configuration
- Benchmarks are collected and tracked via [Bencher](https://bencher.dev/)
- Results are reported on PRs and tracked on the master branch

## Running Tests Locally

### Website (web/bible-on-site)

| Task | Command |
| ---- | ------- |
| Unit Tests | `bun run test:unit` |
| E2E Tests (Desktop only, faster) | `bun run test:e2e` |
| E2E Tests (Desktop + Mobile) | `bun run test:e2e:all` |
| Performance Tests | `bun run test:perf` |
| Unit Coverage | `bun run coverage:unit` |
| E2E Coverage | `bun run coverage:e2e` |
| Merge Coverage | `bun run coverage:merge` |

#### Android hardware OSK verification

The standard website E2E suite runs in desktop Chromium. Chromium viewport emulation can reproduce CSS pixel dimensions and browser-controlled visual-viewport behavior, but it cannot expose the platform Android input method editor (IME): there is no Gboard process, no IME window token, no Android compositor decision, and no Android Chrome viewport integration. Desktop emulation therefore remains useful for deterministic layout regression coverage, but it is not evidence that a real Android keyboard resizes the page.

For hardware-truthful local verification, boot a dedicated disposable tablet-class Android emulator with Chrome and Gboard installed. Emulator serials are boot-order aliases rather than stable AVD identities, so verify the target with `adb -s <device-serial> emu avd name` before running; phone-class landscape hardware can put the IME into extract mode and is not a substitute for the tablet-width reader. Do not use a daily-use device: the suite force-stops Chrome, marks it as the debug app so its documented command-line file can suppress first-run/notification setup UI, and closes restored browser tabs. Build the standalone production server artifact, then run the explicit non-CI suite from `web/bible-on-site`:

```bash
bun x dotenv -e .test.env -- bun run build
ANDROID_SERIAL=<device-serial> bun run test:android-osk
```

`ANDROID_ADB` may point at a non-PATH adb executable. The suite uses `adb reverse` so Android Chrome reaches the Playwright-managed standalone website through loopback. Because Playwright cannot install request interception inside an already-running Android Chrome instance, a local fixture proxy binds the deterministic recitation manifest, generated-sefer availability payload and checked-in silent audio bytes to the same loopback origin while forwarding every unrelated request to the E2E server. The proxy preserves the browser-visible host so production Server Actions validate the same origin the browser used.

Chrome startup, first hydration, route warmup and recitation decoding run in Playwright global setup outside the unchanged 20s interaction deadline. Test workers reconnect to the prepared tabs; playback itself starts only inside the measured tests.

Foldable verification uses the same suite on a Pixel Fold-class emulator. `adb emu fold`/`unfold` and `cmd device_state` prove the hinge transition, but the committed posture is asynchronous evidence rather than completion of the physical display migration; `wm size` or an explicit active-display frame is the physical completion signal. Android Chrome can move the web target to the cover display without media-query/resize/visibility events and can foreground a display-specific new-tab page. On reopen the original CDP target may remain at cover-display metrics even after target activation. That browser-shell behavior is not a page layout signal, so the foldable test's reopen assertion is continuous same-source WebAudio playback plus physical-display evidence; the same-renderer narrow-to-wide layout restoration contract is proved by the real split-window transition.

The tests drive Android Chrome over CDP, but that is only the control channel. Their keyboard assertions require the platform IME state from `dumpsys input_method` (`mInputShown`) in addition to viewport shrinkage, so desktop viewport emulation cannot satisfy them. They capture real device frames through binary-safe `adb exec-out screencap`; foldable captures select the active internal viewport's physical display id from `dumpsys input` because the default display can otherwise be a powered-off black inner screen. Measured heights, posture state, Chrome target inventory and Web Audio playback positions are attached to the Playwright report rather than committing evidence files to Git. The suite is intentionally explicit and local-only: absence of `ANDROID_SERIAL`, an IME, Chrome, or adb fails loudly instead of silently degrading to emulation.

### API (web/api)

| Task | Command |
| ---- | ------- |
| E2E Tests | `cargo make test-e2e` |
| E2E Coverage | `cargo make coverage-e2e` |

### App (app/)

| Task | Command |
| ---- | ------- |
| All Tests | `dotnet run --project devops -- Test` |
| Unit Tests Only | `dotnet run --project devops -- TestUnit` |
| Integration Tests | `dotnet run --project devops -- TestIntegration` |
| E2E Tests (Windows) | `dotnet run --project devops -- TestE2E` |
| Mobile E2E (build) | `MOBILE_PLATFORM=Android MOBILE_E2E_COVERAGE=1 dotnet run --project devops -- CompileMobileE2E` |
| Mobile E2E (run) | `bun run --cwd app/mobile-e2e test` |
| Mobile E2E Coverage | `MOBILE_PLATFORM=Android dotnet run --project devops -- CoverageMobileE2E` |
| Device tests (Android, build) | `dotnet run --project devops -- CompileDeviceTests` |
| Device tests (Android, run — needs a booted emulator) | `MOBILE_UDID=emulator-5554 dotnet run --project devops -- TestDeviceAndroid` |
| Unit Coverage | `dotnet run --project devops -- CoverageUnit` |
| Integration Coverage | `dotnet run --project devops -- CoverageIntegration` |

**Note**: Integration tests use `[Trait("Category", "Integration")]` to distinguish from unit tests. The API server must be running at `http://127.0.0.1:3003` for integration tests.

### Data (data/)

| Task | Command |
| ---- | ------- |
| Unit Tests | `cargo make test-unit` |
| Integration Tests | `cargo make test-integration` |
| Unit Coverage | `cargo make coverage-unit` |
| Integration Coverage | `cargo make coverage-integration` |
| Merge Coverage | `cargo make coverage-merge` |
| Find Coverage Gaps | `node devops/coverage-gaps.mjs [filter...]` |

**Note**: Integration tests need MongoDB with the Sefaria dump loaded — see [Data Integration Tests](../tests/data/integration-tests.md).

## Coverage Reporting

Coverage data is collected during test runs and reported to external services for tracking and analysis.

### Istanbul Ignore Comments

Use `/* istanbul ignore next */` comments to exclude defensive/unreachable code from coverage:

```typescript
/* istanbul ignore next: should never happen */
if (!data) {
  throw new Error("Unexpected null data");
}
```

**Important**: The SWC coverage instrumentation plugin used by Next.js doesn't natively respect `/* istanbul ignore next */` comments. We implement custom handling in `tests/util/coverage/sanitize-coverage.mjs` that:

1. Parses source files for `/* istanbul ignore next */` comments
2. Marks statements, branches, and functions on the following line as covered

This workaround ensures defensive error-handling code doesn't artificially lower coverage metrics.

### Coverage Services

| Service | Scope        | Purpose                                    |
| ------- | ------------ | ------------------------------------------ |
| Codecov | Per-module   | Tracks coverage per module (website, api)  |
| Codacy  | Cross-module | Tracks overall project coverage and trends |

### Coverage Flags

Codecov uses flags to separate coverage by module:

- `website` - Coverage from web/bible-on-site
- `api` - Coverage from web/api
- `app` - Coverage from app/BibleOnSite — unit + integration + mobile E2E merged hits-only (see [App coverage](../tests/app/coverage/coverage.md))
- `admin` - Coverage from web/admin — unit (canonical universe) + E2E hits merged hits-only into one report
- `bulletin` - Coverage from web/bulletin
- `data` - Coverage from data/

See [codecov.yml](../../codecov.yml) for configuration details.

## CI/CD Integration

Tests run automatically in GitHub Actions:

1. **Unit tests** run first for fast feedback
2. **E2E tests** run in parallel when unit tests pass
3. **Performance tests** run in parallel to E2E tests
4. **Coverage merge** combines all coverage data
5. **Coverage upload** sends data to Codecov and Codacy

For workflow details, see [GitHub Workflows Documentation](../github/workflows/).
