package com.tanah.daily929.dev.content

import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.locks.ReentrantLock

/** Renames a fully written temporary file over its destination in the same directory. */
fun interface AtomicFileRename {
    /** Atomically replaces [destination] with [source], or throws [IOException]. */
    @Throws(IOException::class)
    fun rename(source: File, destination: File)
}

/** Parser and writer for the MAUI-compatible `.srcver` packaged-copy marker shape. */
object SourceVersionMarker {
    /** Sidecar suffix written beside a refreshed packaged database copy. */
    const val SUFFIX = ".srcver"

    /** .NET ticks at the Unix epoch, matching MAUI `DateTime.UtcTicks` semantics. */
    const val UNIX_EPOCH_DOTNET_TICKS = 621_355_968_000_000_000L

    private const val DOTNET_TICKS_PER_MILLISECOND = 10_000L
    private val UNSIGNED_INTEGER = Regex("[0-9]+")

    /** Converts a Java epoch-millisecond timestamp to the .NET UTC ticks used by the MAUI marker. */
    fun dotnetUtcTicks(epochMilliseconds: Long): Long =
        UNIX_EPOCH_DOTNET_TICKS + epochMilliseconds * DOTNET_TICKS_PER_MILLISECOND

    /** Atomically writes `{version}+{build}:{size}:{mtimeUtcTicks}` using the copy's current local stat. */
    @Throws(IOException::class)
    fun write(marker: File, sourceVersion: String, copiedFile: File, atomicRename: AtomicFileRename) {
        val text = "$sourceVersion:${copiedFile.length()}:${dotnetUtcTicks(copiedFile.lastModified())}"
        val temporary = File(marker.parentFile, ".${marker.name}.tmp")
        try {
            temporary.outputStream().use { output ->
                output.write(text.toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            atomicRename.rename(temporary, marker)
        } finally {
            if (temporary.isFile && !temporary.delete()) {
                temporary.deleteOnExit()
            }
        }
    }

    /** Returns true only when [marker] names [sourceVersion] and exactly matches the copy stat. */
    fun matches(
        marker: File,
        copiedFile: File,
        sourceVersion: String,
        diagnostic: (String) -> Unit = {},
    ): Boolean {
        val stamp = read(marker, diagnostic)
        return stamp != null &&
            stamp.version == sourceVersion &&
            copiedFile.length() == stamp.length &&
            dotnetUtcTicks(copiedFile.lastModified()) == stamp.writeTimeUtcTicks
    }

    private fun read(marker: File, diagnostic: (String) -> Unit): Stamp? {
        val text = try {
            marker.readText(Charsets.UTF_8).trim()
        } catch (ex: IOException) {
            diagnostic("Unreadable packaged database marker '${marker.name}': ${ex.message}")
            null
        }
        return text?.let(::parseStamp)
    }

    private fun parseStamp(text: String): Stamp? {
        val ticksSeparator = text.lastIndexOf(':')
        val lengthSeparator = if (ticksSeparator > 0) text.lastIndexOf(':', ticksSeparator - 1) else -1
        val hasShape = lengthSeparator > 0 && ticksSeparator > lengthSeparator
        val lengthText = if (hasShape) text.substring(lengthSeparator + 1, ticksSeparator) else ""
        val ticksText = if (hasShape) text.substring(ticksSeparator + 1) else ""
        val length = lengthText.takeIf(UNSIGNED_INTEGER::matches)?.toLongOrNull()
        val ticks = ticksText.takeIf(UNSIGNED_INTEGER::matches)?.toLongOrNull()
        return if (hasShape && length != null && ticks != null) {
            Stamp(text.substring(0, lengthSeparator), length, ticks)
        } else {
            null
        }
    }

    private data class Stamp(val version: String, val length: Long, val writeTimeUtcTicks: Long)
}

/**
 * Host-testable packaged database refresher implementing the MAUI copy contract:
 * a matching `.srcver` marker is trusted only for the same app source version and exact copy stat;
 * otherwise both copies are hash-verified and a changed package replaces the working copy through
 * a same-directory temporary file plus atomic rename. A caller-validated replacement candidate is
 * rejected before rename when it cannot be trusted, retaining the existing copy. If the package is
 * absent, an existing working copy is retained for offline use.
 */
class BundledSqliteInstaller(
    private val workingDirectory: File,
    private val atomicRename: AtomicFileRename,
    private val diagnostic: (String) -> Unit = {},
    /** Returns true when a temporary replacement candidate may atomically replace an existing copy. */
    private val validatePackagedCandidate: (File) -> Boolean = { true },
) {
    /**
     * Refreshes [fileName] from [packagedSource] and returns the working copy.
     * The caller owns interpreting a missing/unreadable source as content unavailability.
     */
    @Throws(IOException::class)
    fun refresh(
        fileName: String,
        packagedSource: PackagedBinarySource,
        sourceVersion: String?,
    ): File {
        require(fileName.isNotBlank()) { "Database file name must not be blank" }
        require(!fileName.contains('/') && !fileName.contains('\\')) {
            "Database file name must not contain path separators"
        }
        val destination = File(workingDirectory, fileName)
        val marker = File(destination.path + SourceVersionMarker.SUFFIX)
        val gate = LOCKS.computeIfAbsent(destination.absolutePath) { ReentrantLock() }
        gate.lock()
        try {
            if (!destination.isFile) {
                copyPackage(packagedSource, destination)
                writeMarker(marker, sourceVersion, destination)
            } else if (!matchesCurrentMarker(marker, destination, sourceVersion)) {
                refreshExistingCopy(packagedSource, destination, marker, sourceVersion)
            }
            return destination
        } finally {
            gate.unlock()
        }
    }

    private fun matchesCurrentMarker(marker: File, destination: File, sourceVersion: String?): Boolean =
        sourceVersion != null && SourceVersionMarker.matches(marker, destination, sourceVersion, diagnostic)

    private fun refreshExistingCopy(
        packagedSource: PackagedBinarySource,
        destination: File,
        marker: File,
        sourceVersion: String?,
    ) {
        val packagedHash = packagedHashOrNull(packagedSource, destination.name) ?: return
        if (sha256(destination) == packagedHash) {
            writeMarker(marker, sourceVersion, destination)
        } else if (copyPackage(packagedSource, destination, packagedHash)) {
            writeMarker(marker, sourceVersion, destination)
        }
    }

    private fun packagedHashOrNull(packagedSource: PackagedBinarySource, fileName: String): String? = try {
        sha256(packagedSource)
    } catch (ex: IOException) {
        diagnostic("Packaged database '$fileName' unavailable; retaining the offline copy: ${ex.message}")
        null
    }

    private fun copyPackage(
        packagedSource: PackagedBinarySource,
        destination: File,
        expectedHash: String? = null,
    ): Boolean {
        ensureWorkingDirectory()
        val replacingExistingCopy = destination.isFile
        val temporary = File(workingDirectory, ".${destination.name}.tmp")
        try {
            packagedSource.open().use { input ->
                temporary.outputStream().use { output ->
                    input.copyTo(output, COPY_BUFFER_SIZE)
                    output.fd.sync()
                }
            }
            if (expectedHash != null && sha256(temporary) != expectedHash) {
                throw IOException("Packaged database changed while being copied")
            }
            if (replacingExistingCopy && !validatePackagedCandidate(temporary)) {
                diagnostic("Packaged database '${destination.name}' failed validation; retaining the offline copy")
                return false
            }
            atomicRename.rename(temporary, destination)
            return true
        } finally {
            if (temporary.isFile && !temporary.delete()) {
                temporary.deleteOnExit()
            }
        }
    }

    private fun writeMarker(marker: File, sourceVersion: String?, destination: File) {
        if (sourceVersion != null) {
            try {
                SourceVersionMarker.write(marker, sourceVersion, destination, atomicRename)
            } catch (ex: IOException) {
                diagnostic("Packaged database marker write failed for '${marker.name}': ${ex.message}")
            }
        }
    }

    private fun ensureWorkingDirectory() {
        if (!workingDirectory.isDirectory && !workingDirectory.mkdirs()) {
            throw IOException("Could not create database directory '${workingDirectory.path}'")
        }
    }

    private companion object {
        private const val COPY_BUFFER_SIZE = 64 * 1024
        private val LOCKS = ConcurrentHashMap<String, ReentrantLock>()

        private fun sha256(source: PackagedBinarySource): String = source.open().use { input ->
            sha256(input)
        }

        private fun sha256(file: File): String = file.inputStream().use { input ->
            sha256(input)
        }

        private fun sha256(input: java.io.InputStream): String {
            val digest = MessageDigest.getInstance("SHA-256")
            val buffer = ByteArray(COPY_BUFFER_SIZE)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
            return digest.digest().joinToString("") { byte -> "%02x".format(byte) }
        }
    }
}
