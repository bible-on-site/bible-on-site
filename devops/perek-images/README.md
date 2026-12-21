# Prepare perek images

Give the image model this technical instruction alongside the chapter brief:

> Generate one landscape image at 16:9, preferably 1600×900 pixels or larger, and export it as PNG. Keep important subjects away from the edges. No embedded text, logos, borders, or watermarks.

The master is the only required input. Install the tool once, then run it from the repository root:

```sh
bun install --cwd devops/perek-images --frozen-lockfile
bun run images:prepare -- ./master.png
```

Add `--perek 1` to include a chapter ID in the manifest and S3 keys. Use `--output ./my-output` to choose a destination. The default is the ignored `.outputs/perek-images/<source-hash>` directory. Inputs can be PNG, JPEG, WebP, or AVIF.

The tool creates these derivatives from one consistent crop:

| Role | Format | Dimensions | Quality |
| --- | --- | --- | --- |
| Display | AVIF | 640×360, 960×540, 1280×720, 1600×900 | 55 |
| HTML fallback | WebP | 1600×900 | 82 |
| Social preview | JPEG | 1600×900 | 85 |

It applies EXIF orientation, converts to sRGB, flattens transparency on white, and strips embedded metadata. Masters one pixel short of 1600×900 are normalized to that standard size. Smaller masters retain their native resolution, with larger derivatives omitted and a warning for social images below 1200 pixels wide. Sources must fit at least 640×360. These quality settings aim for a practical balance; file size varies with visual detail.

Images with a different aspect ratio use a centre crop. Review the JPEG before publishing. If the crop cuts off a subject, rerun with `--position north`, `northeast`, `east`, `southeast`, `south`, `southwest`, `west`, or `northwest`.

`manifest.json` records actual pixel dimensions, byte counts, hashes, content types, immutable cache headers, and versioned S3 keys. Its variant fields map to `tanah_perek_image_variant`. Upload the files under those keys and use the manifest when adding the DB variants as described in [Perek images](../../data/mysql/PEREK_IMAGES.md). Alt text, captions, descriptions, and credits remain editorial DB fields. Generated assets and manifests should stay outside Git.

Run the encoding and CLI checks with:

```sh
bun run --cwd devops/perek-images test
```

## Edit local metadata

Start the local editor from the repository root (no installation needed for the editor):

```sh
bun run images:edit --root C:/Users/Dorad/git/tanah-s3/perakim --from 51 --to 70
```

Open [the editor](http://127.0.0.1:3151). Each image/version has its own caption, optional `**bold**` emphasis, description, alt text, credit, and mandatory inclusive verse ranges. Multiple disjoint ranges and ranges in other chapters are supported. Existing metadata loads unchanged, and new image folders appear automatically. Chapter/verse limits come from the existing canonical scripture data.

Typing keeps a recovery draft in this browser. **Save** or Ctrl+S validates and updates that image's local `manifest.json`; it preserves encoding metadata and unknown fields. Previous manifests are backed up in `.metadata-editor-backups` under the image root. External edits cause a conflict instead of being overwritten; load from the file to discard a draft and read the latest version. Neither browser drafts nor these staging manifests are production content or belong in Git. The editor does not upload images, update the publication queue, or write to the database.

The server binds only to `127.0.0.1`. Use `--port 3152` to change ports, or `--bible-data <path>` when running a standalone copy of the `editor` folder. Stop it with Ctrl+C. Verify the editor alone with `node --test devops/perek-images/editor/editor.test.mjs`.

Each image also has independent representative-image controls for its chapter, overlapping weekly parashot, and overlapping Masoretic units. A unit has at most one explicit primary image. These choices save immediately to the library's `primary-image-selections.json` with revision checks and backups; they do not reorder the gallery or modify its manifests. Without a choice, metadata uses the first eligible image. Choices use saved verse ranges, so save range edits before selecting a representative. The JSON file is local staging for the MySQL primary table, not a production source in Git.

The chapter window limits image folders, not covered readings: saved cross-chapter ranges can expose primary controls outside that window. A previous choice remains resettable after range edits make it ineligible. Library-wide primary saves use an exclusive `.primary-image-selections.lock` across editor processes; a competing save gets a conflict and can retry after refreshing. If a process is forcibly terminated during a save, remove its lock file only after verifying that the recorded PID has exited.

Standalone copies also need `--parasha-data <path>` pointing to the repository's canonical `parasha-division.json`, from the same data revision as `--bible-data`. The editor derives weekly/Masoretic targets and verifies candidate overlap without contacting AWS or MySQL. `editor/primary.test.mjs` and `editor/reading.test.mjs` verify this behavior alongside the editor tests.

Once a version has editorial metadata, the encoder refuses to overwrite its manifest. Use a new `--output` version when replacing the source or changing its crop, then review/copy the editorial metadata for that new version.
