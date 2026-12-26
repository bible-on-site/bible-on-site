package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.content.AtomicFileRename
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

internal class MoadimCache(private val directory: File, private val atomicRename: AtomicFileRename) {
    private val file = File(directory, "moadim_cache.json")

    fun read(): MoadimCatalogue? = try {
        decode(file.readText())
    } catch (_: IOException) {
        null
    } catch (_: SerializationException) {
        null
    }

    fun write(catalogue: MoadimCatalogue) {
        val temporary = File.createTempFile("moadim-", ".json", directory)
        try {
            FileOutputStream(temporary).use { stream ->
                stream.write(encode(catalogue).toByteArray())
                stream.fd.sync()
            }
            atomicRename.rename(temporary, file)
        } finally {
            temporary.delete()
        }
    }

    companion object {
        private val json = Json {
            ignoreUnknownKeys = true
            encodeDefaults = true
        }

        fun decode(text: String): MoadimCatalogue = json.decodeFromJsonElement(
            MoadimCatalogue.serializer(),
            json.parseToJsonElement(text).mapKeysRecursively { it.replaceFirstChar(Char::lowercaseChar) },
        )

        fun encode(catalogue: MoadimCatalogue): String = json.encodeToString(
            JsonElement.serializer(),
            json.encodeToJsonElement(MoadimCatalogue.serializer(), catalogue)
                .mapKeysRecursively { it.replaceFirstChar(Char::uppercaseChar) },
        )
    }
}

private fun JsonElement.mapKeysRecursively(transform: (String) -> String): JsonElement = when (this) {
    is JsonObject -> JsonObject(entries.associate { (key, value) ->
        transform(key) to value.mapKeysRecursively(transform)
    })
    is JsonArray -> JsonArray(map { it.mapKeysRecursively(transform) })
    else -> this
}
