package com.tanah.buildsrc;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.gradle.api.DefaultTask;
import org.gradle.api.file.ConfigurableFileCollection;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.tasks.CacheableTask;
import org.gradle.api.tasks.Classpath;
import org.gradle.api.tasks.OutputFile;
import org.gradle.api.tasks.TaskAction;

/** Emits the AD_ID removal guard only when a dependency manifest actually declares the permission. */
@CacheableTask
public abstract class GenerateAdIdPrivacyManifest extends DefaultTask {
    private static final String AD_ID_PERMISSION = "com.google.android.gms.permission.AD_ID";

    @Classpath
    public abstract ConfigurableFileCollection getDependencyAars();

    @OutputFile
    public abstract RegularFileProperty getOutputManifest();

    @TaskAction
    public void generate() throws IOException {
        boolean hasAar = false;
        boolean declaresAdId = false;
        for (File artifact : getDependencyAars().getFiles()) {
            if (!artifact.isFile() || !artifact.getName().endsWith(".aar")) {
                continue;
            }
            hasAar = true;
            if (declaresAdIdPermission(artifact)) {
                declaresAdId = true;
            }
        }
        if (!hasAar) {
            throw new IllegalStateException("No Android library manifests resolved for the AD_ID privacy guard");
        }
        String document = declaresAdId
            ? """
              <?xml version="1.0" encoding="utf-8"?>
              <manifest xmlns:android="http://schemas.android.com/apk/res/android"
                  xmlns:tools="http://schemas.android.com/tools">
                  <uses-permission android:name="%s" tools:node="remove" />
              </manifest>
              """.formatted(AD_ID_PERMISSION)
            : """
              <?xml version="1.0" encoding="utf-8"?>
              <manifest xmlns:android="http://schemas.android.com/apk/res/android" />
              """;
        File output = getOutputManifest().get().getAsFile();
        Files.createDirectories(output.toPath().getParent());
        Files.writeString(output.toPath(), document, StandardCharsets.UTF_8);
    }

    private boolean declaresAdIdPermission(File artifact) throws IOException {
        try (ZipFile archive = new ZipFile(artifact)) {
            ZipEntry manifestEntry = archive.getEntry("AndroidManifest.xml");
            if (manifestEntry == null) {
                return false;
            }
            try (InputStream input = archive.getInputStream(manifestEntry)) {
                return new String(input.readAllBytes(), StandardCharsets.UTF_8).contains(AD_ID_PERMISSION);
            }
        }
    }
}
