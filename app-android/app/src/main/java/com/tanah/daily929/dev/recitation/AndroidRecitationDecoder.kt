package com.tanah.daily929.dev.recitation

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.File
import java.nio.ByteOrder
import kotlin.math.roundToLong

private const val CODEC_TIMEOUT_US = 10_000L
private const val PREROLL_MS = 200.0
private const val US_PER_MS = 1000L
private const val US_PER_SECOND = 1_000_000.0

/** Platform decoder of an installed recording into approved 16-bit PCM intervals. */
class AndroidRecitationDecoder : RecitationPcmDecoder {
    override fun decode(source: File, ranges: List<RecitationRange>, pauseMs: Double, target: File) {
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(source.path)
            val index = (0 until extractor.trackCount).first {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME).orEmpty().startsWith("audio/")
            }
            val format = extractor.getTrackFormat(index)
            extractor.selectTrack(index)
            val startUs = ((ranges.first().startMs - PREROLL_MS).coerceAtLeast(0.0) * US_PER_MS).toLong()
            extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val codec = MediaCodec.createDecoderByType(requireNotNull(format.getString(MediaFormat.KEY_MIME)))
            try {
                codec.configure(format, null, null, 0)
                codec.start()
                Session(extractor, codec, format).use { it.run(target, ranges, pauseMs) }
            } finally {
                codec.release()
            }
        } finally {
            extractor.release()
        }
    }

    private class Session(
        private val extractor: MediaExtractor,
        private val codec: MediaCodec,
        private var format: MediaFormat,
    ) : AutoCloseable {
        private val info = MediaCodec.BufferInfo()
        private var writer: RecitationClipWriter? = null
        private var inputDone = false
        private var outputDone = false
        private var nextFrame = -1L
        private var pcm = ByteArray(0)

        fun run(target: File, ranges: List<RecitationRange>, pauseMs: Double) {
            while (!outputDone && writer?.complete != true) {
                feed()
                val output = codec.dequeueOutputBuffer(info, CODEC_TIMEOUT_US)
                if (output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    format = codec.outputFormat
                } else if (output >= 0) {
                    drain(output, target, ranges, pauseMs)
                }
            }
            checkNotNull(writer) { "The recording holds no audio." }.finish()
        }

        private fun feed() {
            if (inputDone) return
            val input = codec.dequeueInputBuffer(CODEC_TIMEOUT_US)
            if (input < 0) return
            val size = extractor.readSampleData(requireNotNull(codec.getInputBuffer(input)), 0)
            if (size < 0) {
                codec.queueInputBuffer(input, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                inputDone = true
            } else {
                codec.queueInputBuffer(input, 0, size, extractor.sampleTime, 0)
                extractor.advance()
            }
        }

        private fun drain(output: Int, target: File, ranges: List<RecitationRange>, pauseMs: Double) {
            val rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            val channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            if (info.size > 0) {
                val buffer = requireNotNull(codec.getOutputBuffer(output)).order(ByteOrder.nativeOrder())
                buffer.position(info.offset)
                if (pcm.size < info.size) pcm = ByteArray(info.size)
                buffer.get(pcm, 0, info.size)
                // Timestamps only anchor the first buffer; counting frames keeps the stream gapless.
                if (nextFrame < 0) nextFrame = (info.presentationTimeUs * rate / US_PER_SECOND).roundToLong()
                val clip = writer
                    ?: RecitationClipWriter(target, ranges, pauseMs, rate, channels).also { writer = it }
                clip.write(pcm, info.size, nextFrame)
                nextFrame += info.size / (channels * Short.SIZE_BYTES)
            }
            codec.releaseOutputBuffer(output, false)
            outputDone = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
        }

        override fun close() {
            writer?.close()
        }
    }
}
