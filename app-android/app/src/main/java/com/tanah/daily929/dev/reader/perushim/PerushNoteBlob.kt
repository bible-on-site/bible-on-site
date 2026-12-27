package com.tanah.daily929.dev.reader.perushim

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.CodingErrorAction
import java.util.zip.DataFormatException
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import java.util.zip.InflaterInputStream

/** One decoded note record inside a compressed chapter blob. */
data class PerushNoteRecord(
    /** Catalog-local commentary id. */
    val perushId: Int,
    /** 1-based pasuk number inside the perek. */
    val pasuk: Int,
    /** Zero-based note index within one `(perush, pasuk)` group. */
    val noteIdx: Int,
    /** HTML-capable note content. */
    val content: String,
)

/** Note identity and byte length read without materializing commentary text. */
data class PerushNoteHeader(
    /** Catalog-local commentary id. */
    val perushId: Int,
    /** 1-based pasuk number inside the perek. */
    val pasuk: Int,
    /** Zero-based note index within one `(perush, pasuk)` group. */
    val noteIdx: Int,
    /** UTF-8 content byte count. */
    val contentBytes: Int,
)

/** Failure decoding or validating one PNB1 commentary blob. */
class InvalidPerushNoteBlobException(
    message: String,
    cause: Throwable? = null,
) : IllegalArgumentException(message, cause)

private val PNB1_MAGIC = byteArrayOf('P'.code.toByte(), 'N'.code.toByte(), 'B'.code.toByte(), '1'.code.toByte())
private const val PNB1_HEADER_BYTES = 8
private const val PNB1_MAX_RECORD_COUNT = 1_000_000
private const val PNB1_COPY_BUFFER_BYTES = 8 * 1024
private const val TRUNCATED_PAYLOAD_COPY = "Truncated PNB1 payload"

/**
 * Streaming codec of the compressed `PNB1` chapter storage unit. Whole-perek
 * blobs can be scanned or re-chunked without materializing note text; per-pasuk
 * chunks then decode independently, which is the memory bound the reference
 * reader relies on while scrolling dense commentary.
 */
object PerushNoteBlobCodec {
    /** Notes-pack `_metadata.schema_version` value this codec serves. */
    const val SCHEMA_VERSION = "2"

    /** Maximum accepted single-note content bytes, exactly the reference ceiling. */
    const val MAX_NOTE_CONTENT_BYTES = 64 * 1024 * 1024

    /** Decodes every record of [compressedBlob], preserving stored order. */
    fun decode(compressedBlob: ByteArray): List<PerushNoteRecord> = decodeSelected(compressedBlob) { _, _, _ -> true }

    /** Decodes only records whose predicate matches in one streaming pass. */
    fun decodeSelected(
        compressedBlob: ByteArray,
        include: (perushId: Int, pasuk: Int, noteIdx: Int) -> Boolean,
    ): List<PerushNoteRecord> = buildList { visit(compressedBlob, include) { add(it) } }

    internal fun visit(
        compressedBlob: ByteArray,
        include: (perushId: Int, pasuk: Int, noteIdx: Int) -> Boolean = { _, _, _ -> true },
        visit: (PerushNoteRecord) -> Unit,
    ) = withBlobStream(compressedBlob) { reader ->
        reader.requireMagic()
        val count = reader.recordCount()
        repeat(count) {
            val header = reader.recordHeader()
            if (include(header.perushId, header.pasuk, header.noteIdx)) {
                visit(
                    PerushNoteRecord(
                        perushId = header.perushId,
                        pasuk = header.pasuk,
                        noteIdx = header.noteIdx,
                        content = decodeUtf8(reader.readBytesExact(header.contentBytes)),
                    ),
                )
            } else {
                reader.skipExactly(header.contentBytes)
            }
        }
        reader.requireNoTrailingCompressedInput()
    }

    /** Reads note identities and byte lengths without materializing commentary strings. */
    fun readHeaders(compressedBlob: ByteArray): List<PerushNoteHeader> = withBlobStream(compressedBlob) { reader ->
        reader.requireMagic()
        val count = reader.recordCount()
        val headers = ArrayList<PerushNoteHeader>()
        repeat(count) {
            val header = reader.recordHeader()
            reader.skipExactly(header.contentBytes)
            headers += header
        }
        reader.requireNoTrailingCompressedInput()
        headers
    }

    /**
     * Rewrites one whole-perek stream into self-contained compressed pasuk
     * chunks in one decompress pass, copying record bytes without decoding text.
     */
    fun splitByPasuk(compressedBlob: ByteArray): Map<Int, ByteArray> = withBlobStream(compressedBlob) { reader ->
        reader.requireMagic()
        val count = reader.recordCount()
        val records = linkedMapOf<Int, Pair<ByteArrayOutputStream, Int>>()
        repeat(count) {
            val header = reader.recordHeader()
            val entry = records[header.pasuk] ?: (ByteArrayOutputStream() to 0)
            PerushNoteBlobEncoder.writeRecordPrefix(entry.first, header)
            reader.copyExactly(entry.first, header.contentBytes)
            records[header.pasuk] = entry.first to entry.second + 1
        }
        reader.requireNoTrailingCompressedInput()
        records.mapValues { (_, entry) ->
            PerushNoteBlobEncoder.encodeRawRecords(entry.first.toByteArray(), entry.second)
        }
    }

    /** Encodes [records] into a compressed self-contained PNB1 blob. */
    fun encode(records: List<PerushNoteRecord>): ByteArray = PerushNoteBlobEncoder.encode(records)

    private fun decodeUtf8(bytes: ByteArray): String {
        val decoder = Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        return try {
            decoder.decode(ByteBuffer.wrap(bytes)).toString()
        } catch (ex: java.nio.charset.CharacterCodingException) {
            throw InvalidPerushNoteBlobException("PNB1 note content is not valid UTF-8", ex)
        }
    }

    private fun <T> withBlobStream(compressedBlob: ByteArray, block: (PerushBlobReader) -> T): T = try {
        InflaterInputStream(ByteArrayInputStream(compressedBlob)).use { stream ->
            block(PerushBlobReader(stream))
        }
    } catch (ex: InvalidPerushNoteBlobException) {
        throw ex
    } catch (ex: IOException) {
        throw InvalidPerushNoteBlobException("PNB1 zlib stream is unreadable", ex)
    } catch (ex: DataFormatException) {
        throw InvalidPerushNoteBlobException("PNB1 zlib stream is invalid", ex)
    }

    private fun invalid(message: String): Nothing = throw InvalidPerushNoteBlobException(message)

    /** Bounded exact little-endian reader over the zlib stream. */
    private class PerushBlobReader(
        private val input: InputStream,
    ) {
        private var streamEnded = false

        fun requireMagic() {
            if (!readBytesExact(PNB1_MAGIC.size).contentEquals(PNB1_MAGIC)) {
                invalid("Missing PNB1 magic")
            }
        }

        fun recordCount(): Int {
            val count = readU32()
            if (count < 0 || count > PNB1_MAX_RECORD_COUNT) {
                invalid("Invalid PNB1 record count")
            }
            return count
        }

        fun recordHeader(): PerushNoteHeader {
            val perushId = readU32()
            val pasuk = readU32()
            val noteIdx = readU32()
            val length = readU32()
            if (length < 0 || length > MAX_NOTE_CONTENT_BYTES) {
                invalid("Invalid PNB1 note byte length")
            }
            return PerushNoteHeader(perushId, pasuk, noteIdx, length)
        }

        fun readBytesExact(length: Int): ByteArray {
            val bytes = ByteArray(length)
            var offset = 0
            while (offset < length) {
                val count = input.read(bytes, offset, length - offset)
                if (count < 0) {
                    streamEnded = true
                    throw InvalidPerushNoteBlobException(TRUNCATED_PAYLOAD_COPY, EOFException())
                }
                offset += count
            }
            return bytes
        }

        fun skipExactly(length: Int) {
            val scratch = ByteArray(minOf(PNB1_COPY_BUFFER_BYTES, maxOf(length, 1)))
            var remaining = length
            while (remaining > 0) {
                val count = input.read(scratch, 0, minOf(scratch.size, remaining))
                if (count < 0) {
                    streamEnded = true
                    throw InvalidPerushNoteBlobException(TRUNCATED_PAYLOAD_COPY, EOFException())
                }
                remaining -= count
            }
        }

        fun copyExactly(output: ByteArrayOutputStream, length: Int) {
            val scratch = ByteArray(PNB1_COPY_BUFFER_BYTES)
            var remaining = length
            while (remaining > 0) {
                val count = input.read(scratch, 0, minOf(scratch.size, remaining))
                if (count < 0) {
                    streamEnded = true
                    throw InvalidPerushNoteBlobException(TRUNCATED_PAYLOAD_COPY, EOFException())
                }
                output.write(scratch, 0, count)
                remaining -= count
            }
        }

        fun requireNoTrailingCompressedInput() {
            if (!streamEnded && input.read() >= 0) {
                invalid("Trailing bytes after PNB1 records")
            }
        }

        private fun readU32(): Int {
            val bytes = readBytesExact(Int.SIZE_BYTES)
            return ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).int
        }
    }
}

/** Write-side of the PNB1 format: whole-chapter encoding and pasuk-chunk reassembly. */
internal object PerushNoteBlobEncoder {
    /** Encodes [records] into a compressed self-contained PNB1 blob. */
    fun encode(records: List<PerushNoteRecord>): ByteArray {
        val encodedRecords = records.map { record ->
            val bytes = record.content.toByteArray(Charsets.UTF_8)
            if (bytes.size > PerushNoteBlobCodec.MAX_NOTE_CONTENT_BYTES) {
                throw InvalidPerushNoteBlobException("PNB1 note content exceeds the 64 MiB ceiling")
            }
            record to bytes
        }
        val raw = ByteArrayOutputStream()
        raw.write(PNB1_MAGIC)
        writeLittleEndian(raw, encodedRecords.size)
        for ((record, bytes) in encodedRecords) {
            writeLittleEndian(raw, record.perushId)
            writeLittleEndian(raw, record.pasuk)
            writeLittleEndian(raw, record.noteIdx)
            writeLittleEndian(raw, bytes.size)
            raw.write(bytes)
        }
        return compress(raw.toByteArray(), Deflater.BEST_COMPRESSION)
    }

    /** Re-wraps copied record bytes of one pasuk into a self-contained compressed chunk. */
    fun encodeRawRecords(recordBytes: ByteArray, count: Int): ByteArray {
        val raw = ByteArrayOutputStream(PNB1_HEADER_BYTES + recordBytes.size)
        raw.write(PNB1_MAGIC)
        writeLittleEndian(raw, count)
        raw.write(recordBytes)
        return compress(raw.toByteArray(), Deflater.BEST_SPEED)
    }

    /** Writes the four little-endian record-prefix fields ahead of copied content bytes. */
    fun writeRecordPrefix(output: ByteArrayOutputStream, header: PerushNoteHeader) {
        writeLittleEndian(output, header.perushId)
        writeLittleEndian(output, header.pasuk)
        writeLittleEndian(output, header.noteIdx)
        writeLittleEndian(output, header.contentBytes)
    }

    private fun compress(raw: ByteArray, level: Int): ByteArray {
        val compressed = ByteArrayOutputStream()
        DeflaterOutputStream(compressed, Deflater(level)).use { output -> output.write(raw) }
        return compressed.toByteArray()
    }

    private fun writeLittleEndian(output: ByteArrayOutputStream, value: Int) {
        for (shift in 0 until Int.SIZE_BITS step Byte.SIZE_BITS) {
            output.write(value ushr shift)
        }
    }
}
