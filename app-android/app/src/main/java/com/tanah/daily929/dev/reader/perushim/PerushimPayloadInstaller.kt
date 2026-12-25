package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.content.PackagedBinarySource
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.PushbackInputStream
import java.util.zip.GZIPInputStream

/** Outcome of staging and atomically installing one notes payload. */
enum class PerushimPayloadInstallOutcome {
    /** The complete payload replaced the destination atomically. */
    INSTALLED,

    /** The caller cancelled before completion; no partial destination was exposed. */
    CANCELLED,

    /** IO or packaged-source failure; no partial destination was exposed. */
    FAILED,
}

/**
 * Materializes the offline development payload. The internal/debug lanes carry
 * the gzip-compressed notes SQLite bytes as an asset because a 104 MB raw
 * database would make every validation APK needlessly large; production PAD
 * delivery is deliberately outside this native slice.
 */
class PerushimPayloadInstaller(
    private val packagedPayloadSource: PackagedBinarySource?,
    private val atomicRename: AtomicFileRename,
) {
    @Volatile
    private var failureDetail: String? = null

    /** Latest install failure diagnostic, or null when the last outcome was not an IO failure. */
    fun lastFailureDetail(): String? = failureDetail

    /** Installs the payload into [destination], decompressing gzip bytes when needed. */
    fun install(destination: File, isCancelled: () -> Boolean): PerushimPayloadInstallOutcome {
        val source = packagedPayloadSource
        return if (source == null) {
            failureDetail = "No packaged perushim payload source is available in this build lane"
            PerushimPayloadInstallOutcome.FAILED
        } else {
            installFromSource(source, destination, isCancelled)
        }
    }

    private fun installFromSource(
        source: PackagedBinarySource,
        destination: File,
        isCancelled: () -> Boolean,
    ): PerushimPayloadInstallOutcome {
        destination.parentFile?.mkdirs()
        val staged = File(destination.path + STAGED_SUFFIX)
        deleteQuietly(staged)
        val stagedOutcome = stageSafely(source, staged, isCancelled)
        if (stagedOutcome != PerushimPayloadInstallOutcome.INSTALLED) {
            deleteQuietly(staged)
            return stagedOutcome
        }
        return renameStagedPayload(staged, destination)
    }

    private fun stageSafely(
        source: PackagedBinarySource,
        staged: File,
        isCancelled: () -> Boolean,
    ): PerushimPayloadInstallOutcome = try {
        stagePayload(source, staged, isCancelled)
    } catch (ex: IOException) {
        failureDetail = "Could not stage the notes payload: ${ex.message ?: ex.javaClass.simpleName}"
        PerushimPayloadInstallOutcome.FAILED
    }

    private fun renameStagedPayload(staged: File, destination: File): PerushimPayloadInstallOutcome = try {
        atomicRename.rename(staged, destination)
        failureDetail = null
        PerushimPayloadInstallOutcome.INSTALLED
    } catch (ex: IOException) {
        deleteQuietly(staged)
        failureDetail = "Could not atomically install the notes payload: ${ex.message ?: ex.javaClass.simpleName}"
        PerushimPayloadInstallOutcome.FAILED
    }

    private fun stagePayload(
        source: PackagedBinarySource,
        staged: File,
        isCancelled: () -> Boolean,
    ): PerushimPayloadInstallOutcome {
        source.open().use { rawStream ->
            val pushback = PushbackInputStream(rawStream, GZIP_MAGIC_BYTES)
            val input = if (isGzip(pushback)) GZIPInputStream(pushback) else pushback
            input.use { payloadInput ->
                FileOutputStream(staged).use { output ->
                    val copyOutcome = copyPayload(payloadInput, output, isCancelled)
                    if (copyOutcome != null) {
                        return copyOutcome
                    }
                    output.fd.sync()
                }
            }
        }
        return PerushimPayloadInstallOutcome.INSTALLED
    }

    private fun copyPayload(
        input: InputStream,
        output: FileOutputStream,
        isCancelled: () -> Boolean,
    ): PerushimPayloadInstallOutcome? {
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var outcome: PerushimPayloadInstallOutcome? = null
        var copyComplete = false
        while (!copyComplete && outcome == null) {
            if (isCancelled()) {
                outcome = PerushimPayloadInstallOutcome.CANCELLED
            } else {
                val count = input.read(buffer)
                if (count < 0) {
                    copyComplete = true
                } else {
                    output.write(buffer, 0, count)
                }
            }
        }
        return outcome
    }

    private fun isGzip(stream: PushbackInputStream): Boolean {
        val magic = ByteArray(GZIP_MAGIC_BYTES)
        val read = stream.read(magic)
        if (read > 0) {
            stream.unread(magic, 0, read)
        }
        return read == GZIP_MAGIC_BYTES && magic[0] == GZIP_FIRST_BYTE && magic[1] == GZIP_SECOND_BYTE
    }

    private fun deleteQuietly(file: File) {
        if (file.exists() && !file.delete()) {
            file.deleteOnExit()
        }
    }

    /** Payload staging constants. */
    companion object {
        /** Staged suffix swept on the next initialization after any interrupted copy. */
        const val STAGED_SUFFIX = ".pkgcheck"

        private const val COPY_BUFFER_BYTES = 64 * 1024
        private const val GZIP_MAGIC_BYTES = 2
        private const val GZIP_FIRST_BYTE: Byte = 0x1f.toByte()
        private const val GZIP_SECOND_BYTE: Byte = 0x8b.toByte()
    }
}
