package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.migration.LegacyDownloadedContentReferences
import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.CancellationException
import java.util.zip.ZipInputStream

/** Where store-delivered sefer packs are read from. */
fun interface RecitationPackSource {
    /**
     * Opens a fresh, independently readable stream of the pack archive [fileName],
     * or null when this build does not carry it. Validation and extraction are
     * separate passes, so implementations must be reopenable.
     */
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
    private val atomicRename: AtomicFileRename,
) {
    private val directory = File(dataDirectory, LegacyDownloadedContentReferences.RECITATION_DIRECTORY)
    private val archiveValidator = RecitationArchiveValidator(packs)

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

    /** Catalogued sefer packs in catalog order. */
    val books: List<RecitationBookPack> get() = catalog?.books.orEmpty()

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
        val retainedSources = loaded.content.tracks.mapTo(mutableSetOf()) { it.audioSha256 + ".mp3" }
        val found = mutableSetOf<String>()
        directory.listFiles().orEmpty().forEach { file ->
            val track = expected[file.name]
            val playbackVerified = track != null && hashOf(file) == track.playbackSha256
            // A superseded archival MP3 is not playable state, but stays until
            // its catalogued playback replacement installs successfully.
            val retainedSource = !playbackVerified &&
                file.name in retainedSources &&
                hashOf(file) == file.name.removeSuffix(".mp3")
            if (playbackVerified) {
                found += file.name
            } else if (!retainedSource) {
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
        PackExtraction(loaded, loaded.requireBookForPerek(perekId), cancelled).run()
    }


    /** Extracts one sefer pack by id, reporting completed and total recording counts. */
    @Synchronized
    fun downloadBook(
        seferId: Int,
        cancelled: () -> Boolean = { false },
        progress: (Int, Int) -> Unit = { _, _ -> },
    ) {
        val loaded = requireCatalog()
        PackExtraction(loaded, loaded.requireBookForSefer(seferId), cancelled, progress).run()
    }

    /** Extracts every sefer pack, reporting completed and total counts. */
    @Synchronized
    fun downloadAll(cancelled: () -> Boolean, progress: (Int, Int) -> Unit) {
        val loaded = requireCatalog()
        loaded.books.forEachIndexed { index, book ->
            progress(index, loaded.books.size)
            PackExtraction(loaded, book, cancelled).run()
        }
        progress(loaded.books.size, loaded.books.size)
    }


    /** Deletes the installed audio carried by one sefer pack. */
    @Synchronized
    fun removeBook(seferId: Int) {
        val loaded = requireCatalog()
        val book = loaded.requireBookForSefer(seferId)
        val fileNames = loaded.content.tracks
            .filter { it.perekId in book.perekIds }
            .flatMap { listOf(it.playbackFileName, it.audioSha256 + ".mp3") }
            .toSet()
        fileNames.forEach { File(directory, it).delete() }
        installed -= fileNames
    }

    /** Deletes all installed audio. */
    @Synchronized
    fun removeAll() {
        directory.listFiles().orEmpty().forEach { it.delete() }
        installed = emptySet()
    }

    private fun requireCatalog(): RecitationCatalog = checkNotNull(catalog) { "No recitation catalog." }

    /** One validated sefer-pack extraction pass into the library directory. */
    private inner class PackExtraction(
        private val loaded: RecitationCatalog,
        private val book: RecitationBookPack,
        private val cancelled: () -> Boolean,
        private val progress: (Int, Int) -> Unit = { _, _ -> },
    ) {
        /** Validates the archive, then atomically installs every missing catalogued recording. */
        fun run() {
            val wanted = loaded.content.tracks
                .filter { it.perekId in book.perekIds && it.playbackFileName !in installed }
                .associateBy { it.playbackFileName }
                .toMutableMap()
            if (wanted.isNotEmpty()) {
                val total = wanted.size
                progress(0, total)
                archiveValidator.validate(loaded, book, cancelled)
                check(directory.isDirectory || directory.mkdirs()) { "Cannot create the recitation directory." }
                ZipInputStream(archiveValidator.open(book)).use { zip ->
                    while (true) {
                        checkCancelled(cancelled)
                        val entry = zip.nextEntry ?: break
                        wanted.remove(entry.name)?.let {
                            install(zip, it)
                            progress(total - wanted.size, total)
                        }
                    }
                }
                check(wanted.isEmpty()) { "Corrupt recitation pack ${book.fileName}." }
            }
            sweepSupersededSources()
        }

        /** Deletes archival MP3s only after their catalogued playback replacements are verified. */
        private fun sweepSupersededSources() {
            val playbackNames = loaded.content.tracks.mapTo(mutableSetOf()) { it.playbackFileName }
            loaded.content.tracks
                .filter { it.perekId in book.perekIds && it.playback != null }
                .forEach { track ->
                    val sourceName = track.audioSha256 + ".mp3"
                    if (sourceName !in playbackNames) {
                        File(directory, sourceName).delete()
                    }
                }
        }

        private fun install(input: InputStream, track: RecitationTrack) {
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
                    output.fd.sync()
                }
                if (digest.digest().toHex() != track.playbackSha256) {
                    throw IOException("Corrupt recitation recording ${target.name}.")
                }
                atomicRename.rename(temporary, target)
            } finally {
                temporary.delete()
            }
            installed = installed + target.name
        }
    }
}

/** Validates one release-coupled archive before its bytes can become installed content. */
private class RecitationArchiveValidator(private val packs: RecitationPackSource) {
    fun validate(loaded: RecitationCatalog, book: RecitationBookPack, cancelled: () -> Boolean) {
        val expected = loaded.content.tracks
            .filter { it.perekId in book.perekIds }
            .map { it.playbackFileName }
            .toSet()
        val digest = MessageDigest.getInstance(DIGEST_ALGORITHM)
        val counting = CountingInputStream(open(book))
        val names = mutableListOf<String>()
        counting.use { input ->
            val stream = HashingInputStream(input, digest)
            val zip = ZipInputStream(stream)
            while (true) {
                checkCancelled(cancelled)
                val entry = zip.nextEntry ?: break
                names += entry.name
                val buffer = ByteArray(BUFFER_BYTES)
                while (zip.read(buffer) >= 0) {
                    checkCancelled(cancelled)
                }
            }
            // The central directory trails the last entry and is part of the pack digest.
            val rest = ByteArray(BUFFER_BYTES)
            while (stream.read(rest) >= 0) {
                checkCancelled(cancelled)
            }
        }
        check(
            counting.bytes == book.sizeBytes &&
                digest.digest().toHex() == book.sha256 &&
                names.size == expected.size &&
                names.toSet() == expected,
        ) { "Corrupt recitation pack ${book.fileName}." }
    }

    /** Opens a fresh validation/extraction stream; pack sources are reopenable by contract. */
    fun open(book: RecitationBookPack): InputStream =
        checkNotNull(packs.open(book.fileName)) { "Recitation pack ${book.fileName} is unavailable." }
}

private const val BUFFER_BYTES = 64 * 1024
private const val DIGEST_ALGORITHM = "SHA-256"

/** Hashes every archive byte, including bytes a zip reader skips while framing entries. */
private class HashingInputStream(
    input: InputStream,
    private val digest: MessageDigest,
) : FilterInputStream(input) {
    override fun read(): Int {
        val value = super.read()
        if (value >= 0) digest.update(value.toByte())
        return value
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        val count = super.read(buffer, offset, length)
        if (count > 0) digest.update(buffer, offset, count)
        return count
    }

    override fun skip(length: Long): Long {
        if (length <= 0) return 0
        val buffer = ByteArray(minOf(BUFFER_BYTES.toLong(), length).toInt())
        var remaining = length
        while (remaining > 0) {
            val count = read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
            if (count <= 0) break
            remaining -= count
        }
        return length - remaining
    }
}

/** Counts every byte consumed by the archive-validation pass. */
private class CountingInputStream(input: InputStream) : FilterInputStream(input) {
    var bytes = 0L
        private set

    override fun read(): Int {
        val value = super.read()
        if (value >= 0) bytes++
        return value
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        val count = super.read(buffer, offset, length)
        if (count > 0) bytes += count
        return count
    }

    override fun skip(length: Long): Long {
        val count = super.skip(length)
        if (count > 0) bytes += count
        return count
    }
}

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
