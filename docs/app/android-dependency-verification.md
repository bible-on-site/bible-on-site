# Android dependency verification

Gradle verifies every plugin, build-tool and application artifact that
`app-android` resolves, including POM and module metadata, against
`app-android/gradle/verification-metadata.xml`. It applies to local builds, CI
and dependency submission with no extra flag. Lock state pins which versions
resolve; verification pins which bytes are accepted for them. See
[Gradle dependency verification](https://docs.gradle.org/current/userguide/dependency_verification.html).

## Trust policy

- A signed artifact must carry a valid PGP signature from a key that
  `trusted-keys` allows for its group or coordinate.
- An artifact with no published signature is pinned by SHA-256 and marked
  `Artifact is not signed`. That is trust-on-first-use: it proves the bytes have
  not changed since review, not who published them. A large part of the AndroidX,
  Google Play services and Firebase graph is in this class.
- Public keys are committed in `gradle/verification-keyring.keys`. Key servers
  are disabled, so verification does not depend on a third-party service.
- No `ignored-keys`, `trusted-artifacts` or checksum fallback for a key that
  failed to download. `DependencyVerificationPolicyTest` enforces this.

IDE source and Javadoc downloads are verified too, and are not exempted.
`--offline` directly after the first build in an empty Gradle home can report
missing checksums for plugin marker POMs; one more online build clears it.

The Gradle distribution is outside this file. `distributionSha256Sum` and CI's
wrapper validation cover it.

## Bootstrap provenance

A signature only says that the holder of a key signed the artifact. Which key
belongs to which publisher was first learned from the artifacts themselves,
except for these, which have an independent published reference:

| Key fingerprint (signing key or its primary) | Publisher | Reference |
| --- | --- | --- |
| `EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796` | Google (AGP, `aapt2`, parts of AndroidX) | [Google Linux package signing keys](https://www.google.com/linuxrepositories/) |
| `E2879931BCA1A42E55F2D64DD9B2DFBD9F3298BA` | Gradle (dependency graph plugin) | [`gradle/actions` dependency verification](https://github.com/gradle/actions/blob/main/docs/setup-gradle.md#dependency-verification) |
| `57527E3F3147878F2E45803E53DDC53A45CFDF8C` | DoradSoft (`io.github.doradsoft:flip-book` only) | [Flip Book signing key](https://github.com/doradsoft/flip-book/tree/kotlin-v0.1.0#android-installation) |

All other keys are trust-on-first-use. Unsigned checksums were compared at
bootstrap with a fresh download from Google Maven, a Maven Central mirror or the
Plugin Portal.

## Reviewing a change

- A new or changed `trusted-key` needs a reason: confirm the key against the
  publisher's site, repository or release notes, and keep its scope no wider
  than the publisher's groups.
- A new `sha256` entry must be for an artifact with no `.asc` file upstream.
  Download it again from the publishing repository and compare. If there is an
  `.asc` file, or the entry has no `reason`, remove the entry and let the
  signature verify. Keep it only if Gradle still demands it, after checking the
  signature by hand: `streamex-*.multi-release-jar` (a variant name for the
  signed jar with no `.asc` of its own) and the `bc-jdk18on-bom` POM (signed on
  Maven Central, reported as unsigned by Gradle) are such entries.
- A changed checksum for an unchanged version, or a signature failure, is an
  incident. Do not regenerate over it.
- An entry recording `A key couldn't be downloaded` means the key is missing
  from the keyring. Fix the keyring, do not commit the entry.

## Regeneration

Any version change (catalog, AGP, a security floor) needs new lock state and
verification metadata in the same change. Use JDK 25, as CI does.

1. In `verification-metadata.xml`, temporarily remove `enabled="false"` from
   `key-servers` so that new public keys can be fetched.
2. Regenerate, without tests, because the policy tests read the files on disk:

   ```text
   cd app-android
   ./gradlew --no-daemon validateDependencyResolution lintDebug lintInternal lintProduction assembleDebug assembleInternal assembleProduction assembleAndroidTest --write-locks --write-verification-metadata pgp,sha256 --export-keys
   ```

3. Restore `enabled="false"`, delete the binary `verification-keyring.gpg` that
   the export also writes, and review the diff as above. If a key could not be
   downloaded, append its armored public key from a key server to
   `verification-keyring.keys`, remove the generated `ignored-key` and checksum
   fallback entries, and run step 2 again.
4. Validate from an empty Gradle home, so that every artifact is downloaded and
   checked:

   ```text
   ./gradlew --no-daemon -g <empty-directory> test lintDebug lintInternal lintProduction assembleDebug assembleInternal assembleProduction assembleAndroidTest
   ```

AGP resolves its device-test tooling only when a connected test runs. After an
AGP update, also run `./gradlew --no-daemon connectedInternalAndroidTest` on an
emulator, and add any artifact it rejects with the flags from step 2.

Gradle only adds entries. Remove those for the versions you replaced. Do not
delete the whole file and regenerate it: that trusts every current download
again and discards the review.

The dependency graph plugin that `gradle/actions/dependency-submission` injects
is verified too. Its `org.gradle` key is trusted for the group, so a plugin
update signed with that key needs no change. A new signing key fails the
`submit-nuget` check until it is reviewed and added.

## Hosted updaters

The Mend-hosted Renovate app cannot execute the Gradle wrapper, and Dependabot
(security updates only here) is not relied on to run it either. Their Gradle
pull requests change the catalog alone, so strict locking and verification fail
them by design. Finish such a pull request with the regeneration above; do not
disable verification (`--dependency-verification off` or `lenient`) to pass it.
