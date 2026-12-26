package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.migration.LegacyDownloadedContentReferences
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.concurrent.CancellationException
import java.util.zip.ZipInputStream

/** Where store-delivered sefer packs are read from. */
fun interface RecitationPackSource {
    /** Opens the pack archive [fileName], or null when this build does not carry it. */
    fun open(fileName: String): InputStream?
}

/** Installed state of the catalogued recordings. */
enum class RecitationInstallState {
    /** Nothing usable on disk. */
    NOT_INSTALLED,

    /** Some recordings on disk. */
    PARTIAL,

    /** Every catalogued recording on disk. */
    INSTALLED,
}

/**
 * The installed recitation audio under `extensions/recitation`. Only files
 * whose bytes hash to their catalogued name count as installed. All methods
 * do file I/O and belong on a background thread, except the cached reads
 * [track], [isInstalled] and [installedCount].
 */
class RecitationLibrary(
    private val catalogText: () -> String?,
    dataDirectory: File,
    private val packs: RecitationPackSource,
) {
    private val directory = File(dataDirectory, LegacyDownloadedContentReferences.RECITATION_DIRECTORY)

    @Volatile private var catalog: RecitationCatalog? = null

    @Volatile private var installed: Set<String> = emptySet()

    private var verified = false

    /** Whether a valid catalog is loaded. */
    val available: Boolean get() = catalog != null

    /** Number of catalogued recordings. */
    val trackCount: Int get() = catalog?.content?.tracks?.size ?: 0

    /** Number of verified installed recordings. */
    val installedCount: Int
        get() = catalog?.content?.tracks?.count { it.playbackFileName in installed } ?: 0

    /** Three-state install summary. */
    val installState: RecitationInstallState
        get() = when (installedCount) {
            0 -> RecitationInstallState.NOT_INSTALLED
            trackCount -> RecitationInstallState.INSTALLED
            else -> RecitationInstallState.PARTIAL
        }

    /** The catalogued track of [perekId]. */
    fun track(perekId: Int): RecitationTrack? = catalog?.content?.tracks?.firstOrNull { it.perekId == perekId }

    /** Whether the verified audio of [perekId] is on disk. */
    fun isInstalled(perekId: Int): Boolean = track(perekId)?.playbackFileName in installed

    /** The installed playback file of [track]. */
    fun audioFile(track: RecitationTrack): File = File(directory, track.playbackFileName)

    /** Loads the catalog, sweeps orphans and verifies the installed files, once. */
    @Synchronized
    fun refresh() {
        if (verified) return
        val loaded = catalogText()?.let(RecitationCatalog::parse) ?: return
        catalog = loaded
        val expected = loaded.content.tracks.associateBy { it.playbackFileName }
        val found = mutableSetOf<String>()
        directory.listFiles().orEmpty().forEach { file ->
            val track = expected[file.name]
            if (track != null && hashOf(file) == track.playbackSha256) {
                found += file.name
            } else {
                file.delete()
            }
        }
        installed = found
        verified = true
    }

    /**
     * Extracts the sefer pack carrying [perekId] in place. [cancelled] is polled
     * between entries and chunks.
     */
    @Synchronized
    fun download(perekId: Int, cancelled: () -> Boolean = { false }) {
        val loaded = requireCatalog()
        val book = checkNotNull(loaded.books.firstOrNull { perekId in it.perekIds }) { "No pack for perek $perekId." }
        extract(loaded, book, cancelled)
    }

    /** Extracts every sefer pack, reporting completed and total counts. */
    @Synchronized
    fun downloadAll(cancelled: () -> Boolean, progress: (Int, Int) -> Unit) {
        val loaded = requireCatalog()
        loaded.books.forEachIndexed { index, book ->
            progress(index, loaded.books.size)
            extract(loaded, book, cancelled)
        }
        progress(loaded.books.size, loaded.books.size)
    }

    /** Deletes all installed audio. */
    @Synchronized
    fun removeAll() {
        directory.listFiles().orEmpty().forEach { it.delete() }
        installed = emptySet()
    }

    private fun requireCatalog(): RecitationCatalog = checkNotNull(catalog) { "No recitation catalog." }

    private fun extract(loaded: RecitationCatalog, book: RecitationBookPack, cancelled: () -> Boolean) {
        val wanted = loaded.content.tracks
            .filter { it.perekId in book.perekIds && it.playbackFileName !in installed }
            .associateBy { it.playbackFileName }
            .toMutableMap()
        if (wanted.isEmpty()) {
            return
        }
        check(directory.isDirectory || directory.mkdirs()) { "Cannot create the recitation directory." }
        val source = checkNotNull(packs.open(book.fileName)) { "Recitation pack ${book.fileName} is unavailable." }
        val digest = MessageDigest.getInstance(DIGEST_ALGORITHM)
        DigestInputStream(source, digest).use { stream ->
            val zip = ZipInputStream(stream)
            generateSequence { zip.nextEntry }.forEach { entry ->
                checkCancelled(cancelled)
                wanted.remove(entry.name)?.let { install(zip, it, cancelled) }
            }
            // The central directory trails the last entry and is part of the pack digest.
            val rest = ByteArray(BUFFER_BYTES)
            while (stream.read(rest) >= 0) {
                checkCancelled(cancelled)
            }
        }
        check(digest.digest().toHex() == book.sha256 && wanted.isEmpty()) {
            "Corrupt recitation pack ${book.fileName}."
        }
    }

    private fun install(input: InputStream, track: RecitationTrack, cancelled: () -> Boolean) {
        val target = audioFile(track)
        val temporary = File(directory, target.name + LegacyDownloadedContentReferences.DOWNLOAD_FRAGMENT_SUFFIX)
        val digest = MessageDigest.getInstance(DIGEST_ALGORITHM)
        try {
            temporary.outputStream().use { output ->
                val buffer = ByteArray(BUFFER_BYTES)
                while (true) {
                    checkCancelled(cancelled)
                    val read = input.read(buffer)
                    if (read < 0) break
                    digest.update(buffer, 0, read)
                    output.write(buffer, 0, read)
                }
            }
            if (digest.digest().toHex() != track.playbackSha256 || !temporary.renameTo(target)) {
                throw IOException("Corrupt recitation recording ${target.name}.")
            }
        } finally {
            temporary.delete()
        }
        installed = installed + target.name
    }
}

private const val BUFFER_BYTES = 64 * 1024
private const val DIGEST_ALGORITHM = "SHA-256"

private fun checkCancelled(cancelled: () -> Boolean) {
    if (cancelled()) {
        throw CancellationException("Recitation download cancelled.")
    }
}

private fun hashOf(file: File): String {
    val digest = MessageDigest.getInstance(DIGEST_ALGORITHM)
    file.inputStream().use { input ->
        val buffer = ByteArray(BUFFER_BYTES)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
    }
    return digest.digest().toHex()
}
