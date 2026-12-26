package com.tanah.daily929.dev.recitation

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToLong

private const val WAV_HEADER_BYTES = 44
private const val BYTES_PER_SAMPLE = 2
private const val MS_PER_SECOND = 1000.0

/**
 * Cuts the approved [ranges] out of a decoded 16-bit PCM stream into one WAV
 * file, joining them with [pauseMs] of silence. Chunks arrive in source order,
 * each with the frame index of its first frame; ranges are ascending and
 * disjoint.
 */
class RecitationClipWriter(
    file: File,
    private val ranges: List<RecitationRange>,
    private val pauseMs: Double,
    private val sampleRate: Int,
    private val channels: Int,
) : AutoCloseable {
    private val output = RandomAccessFile(file, "rw")
    private val frameBytes = channels * BYTES_PER_SAMPLE
    private var current = 0
    private var dataBytes = 0L

    init {
        output.setLength(0)
        output.write(ByteArray(WAV_HEADER_BYTES))
    }

    /** Whether every range has been written. */
    val complete: Boolean get() = current >= ranges.size

    /** Consumes [length] bytes of [pcm] beginning at source frame [firstFrame]. */
    fun write(pcm: ByteArray, length: Int, firstFrame: Long) {
        val endFrame = firstFrame + length / frameBytes
        while (!complete) {
            val start = frameAt(ranges[current].startMs)
            val stop = frameAt(ranges[current].endMs)
            val from = maxOf(start, firstFrame)
            val to = minOf(stop, endFrame)
            if (to > from) {
                val bytes = ((to - from) * frameBytes).toInt()
                output.write(pcm, ((from - firstFrame) * frameBytes).toInt(), bytes)
                dataBytes += bytes
            }
            if (endFrame < stop) return
            current++
            if (!complete) writeSilence()
        }
    }

    /** Writes the RIFF header for the accumulated audio. */
    fun finish() {
        val header = ByteBuffer.allocate(WAV_HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray())
        header.putInt((dataBytes + WAV_HEADER_BYTES - RIFF_PREFIX_BYTES).toInt())
        header.put("WAVEfmt ".toByteArray())
        header.putInt(FORMAT_CHUNK_BYTES)
        header.putShort(PCM_FORMAT)
        header.putShort(channels.toShort())
        header.putInt(sampleRate)
        header.putInt(sampleRate * frameBytes)
        header.putShort(frameBytes.toShort())
        header.putShort((BYTES_PER_SAMPLE * Byte.SIZE_BITS).toShort())
        header.put("data".toByteArray())
        header.putInt(dataBytes.toInt())
        output.seek(0)
        output.write(header.array())
    }

    override fun close() = output.close()

    private fun frameAt(ms: Double): Long = (ms * sampleRate / MS_PER_SECOND).roundToLong()

    private fun writeSilence() {
        var remaining = frameAt(pauseMs) * frameBytes
        val silence = ByteArray(SILENCE_CHUNK_BYTES)
        dataBytes += remaining
        while (remaining > 0) {
            val count = minOf(remaining, silence.size.toLong()).toInt()
            output.write(silence, 0, count)
            remaining -= count
        }
    }

    private companion object {
        private const val RIFF_PREFIX_BYTES = 8
        private const val FORMAT_CHUNK_BYTES = 16
        private const val PCM_FORMAT: Short = 1
        private const val SILENCE_CHUNK_BYTES = 8192
    }
}

/** Streams the decoded audio of a recording into a clip writer. */
fun interface RecitationPcmDecoder {
    /** Decodes [source] and writes the approved [ranges] joined by [pauseMs] into [target]. */
    fun decode(source: File, ranges: List<RecitationRange>, pauseMs: Double, target: File)
}

/**
 * Derived clips under the cache directory, named by everything that shapes
 * their bytes and published atomically. Oldest clips are evicted first.
 */
class RecitationClipCache(
    private val directory: File,
    private val decoder: RecitationPcmDecoder,
) : RecitationClipper {
    @Synchronized
    override fun clip(track: RecitationTrack, source: File, ranges: List<RecitationRange>, pauseMs: Double): File {
        val identity = "${track.playbackSha256}|$pauseMs|" + ranges.joinToString(";") { "${it.startMs}-${it.endMs}" }
        val target = File(directory, "clip-${sha256Hex(identity.toByteArray())}.wav")
        if (!target.isFile) {
            check(directory.isDirectory || directory.mkdirs()) { "Cannot create the clip cache." }
            val temporary = File(directory, "${target.name}.download")
            try {
                decoder.decode(source, ranges, pauseMs, temporary)
                check(temporary.renameTo(target)) { "Cannot publish the clip." }
            } finally {
                temporary.delete()
            }
        }
        target.setLastModified(System.currentTimeMillis())
        evict(target)
        return target
    }

    private fun evict(keep: File) {
        var bytes = 0L
        directory.listFiles().orEmpty()
            .sortedByDescending { if (it == keep) Long.MAX_VALUE else it.lastModified() }
            .forEachIndexed { index, file ->
                bytes += file.length()
                if (index >= MIN_CACHED_CLIPS && (index >= MAX_CACHED_CLIPS || bytes > MAX_CACHED_BYTES)) {
                    file.delete()
                }
            }
    }

    private companion object {
        private const val MIN_CACHED_CLIPS = 2
        private const val MAX_CACHED_CLIPS = 32
        private const val MAX_CACHED_BYTES = 64L * 1024 * 1024
    }
}
