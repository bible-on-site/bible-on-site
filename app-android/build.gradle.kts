import org.gradle.api.artifacts.Configuration
import org.gradle.api.artifacts.result.UnresolvedDependencyResult

buildscript {
    val buildToolSecurityConstraints = libs.bundles.buildtool.security.get()

    configurations.classpath {
        resolutionStrategy {
            activateDependencyLocking()
            dependencySubstitution {
                substitute(module("org.lz4:lz4-java"))
                    .using(module("at.yawk.lz4:lz4-java:${libs.versions.lz4.get()}"))
                    .because(
                        "Use the maintained drop-in lz4 continuation; " +
                            "the org.lz4 line is unmaintained and vulnerable.",
                    )
            }
        }
    }
    dependencies {
        constraints {
            for (dependencyConstraint in buildToolSecurityConstraints) {
                classpath(dependencyConstraint) {
                    because(
                        "Raise vulnerable upstream build-tool transitives to the reviewed secure floor " +
                            "without adding them as direct dependencies.",
                    )
                }
            }
        }
    }
    dependencyLocking.lockMode.set(LockMode.STRICT)
}

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.detekt) apply false
    alias(libs.plugins.kotlin.compose.compiler) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}

/**
 * Dependency-graph metadata resolution omits unresolved edges without failing.
 * This validation scans that metadata explicitly so strict-lock drift cannot
 * produce a green but incomplete graph; it intentionally does not resolve artifacts.
 */
tasks.register("validateDependencyResolution") {
    group = "verification"
    description = "Fails when resolved dependency metadata contains unresolved dependencies."

    doLast {
        val canSafelyBeResolvedMethod = runCatching {
            Class.forName("org.gradle.internal.deprecation.DeprecatableConfiguration")
                .getMethod("canSafelyBeResolved")
        }.getOrNull()
        fun canSafelyBeResolved(configuration: Configuration): Boolean =
            canSafelyBeResolvedMethod?.invoke(configuration) as? Boolean ?: configuration.isCanBeResolved

        fun unresolvedDependencies(configuration: Configuration): List<String> =
            configuration.incoming.resolutionResult.allDependencies
                .filterIsInstance<UnresolvedDependencyResult>()
                .map { dependency ->
                    val failure = dependency.failure.message?.lineSequence()?.firstOrNull().orEmpty()
                    "${dependency.attempted.displayName} ($failure)"
                }

        val failures = mutableListOf<String>()
        for (project in rootProject.allprojects) {
            val resolvableConfigurations = project.configurations.filter { configuration ->
                canSafelyBeResolved(configuration)
            }
            for (configuration in resolvableConfigurations) {
                val location = "${project.path}:${configuration.name}"
                val unresolved = unresolvedDependencies(configuration)
                if (unresolved.isNotEmpty()) {
                    failures += "$location has unresolved dependencies: ${unresolved.joinToString("; ")}"
                }
            }
        }

        check(failures.isEmpty()) {
            failures.joinToString(
                prefix = "Dependency metadata resolution produced unresolved dependencies:\n",
                separator = "\n",
            ) { failure -> "- $failure" }
        }
    }
}
