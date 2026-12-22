package com.tanah.daily929.dev.content

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Host-JVM atomic rename edge for contract tests. `java.nio.file.Files.move` is
 * unavailable below Android API 26, so this edge deliberately lives in the test
 * source set beside the JDBC database edge rather than in the Android artifact.
 * The legacy `File.renameTo` cannot replace an existing destination on Windows,
 * so it never satisfied the replace contract on Windows hosts.
 */
internal object JavaAtomicFileRename : AtomicFileRename {
    override fun rename(source: File, destination: File) {
        try {
            Files.move(
                source.toPath(),
                destination.toPath(),
                StandardCopyOption.ATOMIC_MOVE,
                StandardCopyOption.REPLACE_EXISTING,
            )
        } catch (ex: IOException) {
            throw IOException("Could not replace '${destination.path}' with '${source.path}'", ex)
        }
    }
}
