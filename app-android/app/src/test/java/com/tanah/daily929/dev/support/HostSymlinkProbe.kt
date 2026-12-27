package com.tanah.daily929.dev.support

import java.io.File
import java.nio.file.Files

/** Portable host symlink probe — java.nio is fully available in the test runtime. */
internal val hostSymlinkProbe: (File) -> Boolean = { Files.isSymbolicLink(it.toPath()) }
