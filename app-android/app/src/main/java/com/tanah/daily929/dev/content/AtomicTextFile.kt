package com.tanah.daily929.dev.content

import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * Publishes complete UTF-8 text files without exposing a partially written
 * destination. Writers stage the whole payload beside the destination, flush it
 * to storage, and publish it through the platform's same-directory atomic
 * rename edge: readers observe either the previous complete file or the next
 * complete file, never a mixture of the two.
 */
internal object AtomicTextFile {
    /**
     * Atomically replaces [destination] with [text]. A failed write or rename
     * leaves the previous destination intact and removes the temporary payload.
     */
    @Throws(IOException::class)
    fun write(destination: File, text: String, atomicRename: AtomicFileRename) {
        val target = destination.absoluteFile
        val directory = target.parentFile ?: throw IOException("Destination has no parent directory: ${target.path}")
        val temporary = File.createTempFile(TEMPORARY_PREFIX, TEMPORARY_SUFFIX, directory)
        try {
            FileOutputStream(temporary).use { output ->
                output.write(text.toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            atomicRename.rename(temporary, target)
        } finally {
            temporary.delete()
        }
    }

    private const val TEMPORARY_PREFIX = ".atomic-text-"
    private const val TEMPORARY_SUFFIX = ".tmp"
}
