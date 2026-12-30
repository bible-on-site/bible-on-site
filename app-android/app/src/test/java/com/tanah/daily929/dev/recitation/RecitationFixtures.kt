package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.serialization.json.Json

/** A one-perek catalog with its pack, text and audio bytes. */
internal object RecitationFixtures {
    val audio = "recorded-bytes".toByteArray()
    private val audioHash = sha256Hex(audio)
    private val textHash = sha256Hex("1:1:אב\n2:1:גד".toByteArray())
    val trackFileName = "$audioHash.mp3"
    val pasukim = listOf(pasuk(1, "אב"), pasuk(2, "גד"))
    val packBytes: ByteArray = ByteArrayOutputStream().also { bytes ->
        ZipOutputStream(bytes).use { zip ->
            zip.putNextEntry(ZipEntry(trackFileName))
            zip.write(audio)
        }
    }.toByteArray()

    fun pasuk(number: Int, word: String) =
        Pasuk(1, number, word, listOf(PasukSegment(PasukSegment.Type.QRI, word, null)))

    fun track(status: String = ALIGNMENT_READY) = RecitationTrack(
        perekId = 1,
        audioUrl = "https://example.org/recordings/1_record.mp3",
        audioSha256 = audioHash,
        textSha256 = textHash,
        durationMs = 4000.0,
        alignmentStatus = status,
        words = if (status == ALIGNMENT_READY) {
            listOf(RecitationWord(1, 1, "אב", 100.0, 900.0), RecitationWord(2, 1, "גד", 2000.0, 3000.0))
        } else {
            emptyList()
        },
    )

    fun catalogText(packHash: String = sha256Hex(packBytes), status: String = ALIGNMENT_READY): String {
        val words = if (status == ALIGNMENT_READY) {
            """{"pasuk":1,"segment":1,"text":"אב","startMs":100,"endMs":900},
               {"pasuk":2,"segment":1,"text":"גד","startMs":2000,"endMs":3000}"""
        } else {
            ""
        }
        return """{"version":1,"package":{"version":1,"tracks":[{"perekId":1,
            "audioUrl":"https://example.org/recordings/1_record.mp3","audioSha256":"$audioHash",
            "textSha256":"$textHash","durationMs":4000,"alignmentStatus":"$status","words":[$words]}]},
            "books":[{"seferId":1,"sha256":"$packHash","sizeBytes":${packBytes.size},"perekIds":[1]}]}"""
    }

    /** Serializes a catalog after validating every invariant the production parser enforces. */
    fun catalogText(tracks: List<RecitationTrack>, books: List<RecitationBookPack>): String {
        val catalog = RecitationCatalog(
            version = 1,
            content = RecitationPackage(version = 1, tracks = tracks),
            books = books,
        ).also { it.validate() }
        return Json.encodeToString(RecitationCatalog.serializer(), catalog)
    }

    /** One unapproved track whose audio identity is enough for file-lifecycle tests. */
    fun pendingTrack(perekId: Int, audioBytes: ByteArray): RecitationTrack = RecitationTrack(
        perekId = perekId,
        audioUrl = "https://example.org/recordings/${perekId}_record.mp3",
        audioSha256 = sha256Hex(audioBytes),
        textSha256 = sha256Hex("text-$perekId".toByteArray()),
        durationMs = 1000.0,
        alignmentStatus = "pending",
        words = emptyList(),
    )

    /** The zip bytes of ordered name/content entries. */
    fun zip(entries: List<Pair<String, ByteArray>>): ByteArray = ByteArrayOutputStream().also { bytes ->
        ZipOutputStream(bytes).use { archive ->
            for ((name, content) in entries) {
                archive.putNextEntry(ZipEntry(name))
                archive.write(content)
            }
        }
    }.toByteArray()

    /** A validated book descriptor of [packBytes]. */
    fun book(seferId: Int, perekIds: List<Int>, packBytes: ByteArray) = RecitationBookPack(
        seferId = seferId,
        sha256 = sha256Hex(packBytes),
        sizeBytes = packBytes.size.toLong(),
        perekIds = perekIds,
    )

    fun packs() = RecitationPackSource { ByteArrayInputStream(packBytes) }
}
