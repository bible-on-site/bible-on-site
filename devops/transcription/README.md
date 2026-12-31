# Local and Google Colab GPU transcription

Transcribe one or more audio/video files into article candidates on a local NVIDIA
GPU (`--backend local`, the default) or an ephemeral Google Colab GPU runtime
(`--backend colab`) driven by [`google-colab-cli`](https://github.com/googlecolab/google-colab-cli).
Each input is a local file or an exact `s3://bucket/key` object in the private
archive being introduced by [#3277](https://github.com/bible-on-site/bible-on-site/pull/3277).
Each completed source exports to its own new directory; the tool does not create
or publish an article.

## Setup

Use Python 3.12 and an NVIDIA CUDA 12 installation with cuBLAS and cuDNN 9.
The backend uses [faster-whisper](https://github.com/SYSTRAN/faster-whisper#requirements)
and PyAV, which bundles media decoding libraries. A separate FFmpeg installation
is not required. The default is the full Hebrew
[ivrit-ai/whisper-large-v3-ct2](https://huggingface.co/ivrit-ai/whisper-large-v3-ct2)
model at commit `e9ed4a4a98d761b0f617d668303de2c514236c66`, CUDA FP32, beam size 5.
The model download requires several GB of disk space and inference requires
sufficient free VRAM. CUDA availability and compute support are checked before
downloading model weights. There is no automatic CPU or smaller-model fallback.
Quality takes priority over throughput: the pipeline uses native sequential
long-form decoding with context between windows, standard temperature fallback
for uncertain/repetitive decoding, and no VAD removal of quiet sections.
FP32 is the default numerical precision. A 65-second pilot used about 7.3 GiB,
but the representative 24-minute lecture exceeded an idle 8 GiB RTX 4070 Laptop's
dedicated memory and paged into shared memory. A short successful test does not
establish sufficient VRAM for a whole lecture.

For that 8 GiB GPU, use the explicit `--compute-type float16` profile shown below.
It retains the full pinned model, beam size 5, temperature fallback, previous-text
context and all input audio. The complete lecture exported successfully with
about 5 GiB of sampled dedicated memory. FP32 remains available for a GPU with
sufficient memory; precision is never selected or downgraded automatically.
The two precisions can produce different words. No reference transcript or
word-error-rate comparison establishes an accuracy advantage for either one.
No processing-time deadline reduces the model or audio.

From the repository root in PowerShell:

```powershell
py -3.12 -m venv devops/transcription/.venv
devops/transcription/.venv/Scripts/python.exe -m pip install -r devops/transcription/requirements.txt
devops/transcription/.venv/Scripts/python.exe -m devops.transcription --help

devops/transcription/.venv/Scripts/python.exe -m devops.transcription `
  "C:/recordings/lecture.mp4" --compute-type float16 `
  --title 'כותרת השיעור' --output-dir .outputs/transcription
```

On Linux, use `python3.12 -m venv devops/transcription/.venv` and
`devops/transcription/.venv/bin/python` in place of the Windows interpreter path.
See the backend's [GPU library installation instructions](https://github.com/SYSTRAN/faster-whisper#gpu).
On Windows, CUDA/cuDNN DLL directories must be available to the process before
starting Python. The CUDA version reported by `nvidia-smi` describes driver
support; it does not establish that those libraries are installed.
The Windows CTranslate2 wheel preloads its bundled cuDNN dispatcher, so installed
NVIDIA package versions and the DLL versions observed at runtime can differ.

The optional pinned NVIDIA wheels provide the runtime without installing PyTorch:

```powershell
devops/transcription/.venv/Scripts/python.exe -m pip install -r devops/transcription/requirements-cuda.txt
$transcriptionNvidia = "$PWD/devops/transcription/.venv/Lib/site-packages/nvidia"
$env:PATH = "$transcriptionNvidia/cublas/bin;$transcriptionNvidia/cudnn/bin;$transcriptionNvidia/cuda_nvrtc/bin;$env:PATH"
```

On Linux, set `LD_LIBRARY_PATH` to the installed wheels' corresponding
`nvidia/cublas/lib`, `nvidia/cudnn/lib` and `nvidia/cuda_nvrtc/lib` directories
before starting the command, as described in the backend's GPU instructions.

With `--backend local`, inference executes locally: the first run downloads the
pinned public model from Hugging Face, and audio is never uploaded for inference.
Use `--model-cache PATH` to choose a model cache and `--offline` to require an
already cached snapshot. This flag controls model downloads only; S3 input still
requires an S3 connection. An entirely offline run uses a local input and a
cached model.

## Google Colab GPU backend

When local VRAM is constrained or no local NVIDIA GPU is present, pass
`--backend colab` to execute the same pinned `LocalTranscriber` and strict PyAV
decoder on a Google Colab GPU runtime under your own authenticated Google
account:

```powershell
uv tool install --python 3.12 google-colab-cli
colab sessions  # Complete one-time interactive Google OAuth sign-in

python -m devops.transcription `
  "C:/recordings/lesson-1.wav" "C:/recordings/lesson-2.wav" `
  --backend colab --colab-gpu T4 --compute-type float16 `
  --output-dir .outputs/transcription
```

With `--backend colab`, local Python does not need CUDA, PyAV or `faster-whisper`
installed (only `boto3` if reading `s3://` inputs). Input files and `s3://`
objects are materialized and hashed locally first, so AWS credentials never
leave the local machine. Each recording snapshot is uploaded in bounded chunks
to `/content/` on the Colab VM, verified against its SHA-256 digest before
decoding, and deleted from the VM in a `finally` block after recognition.
Review the recording's access policy before uploading audio to Google Colab.

Passing multiple sources in one command allocates one Colab GPU session,
installs the repository-pinned runtime (`requirements.txt` and Linux CUDA wheels
from `requirements-cuda.txt`) into an isolated remote virtual environment once,
keeps the loaded `WhisperModel` warm across all recordings in the batch, exports
each completed recording atomically on the local machine, and stops the Colab VM
automatically on exit so compute units are not leaked. Use `--colab-session NAME`
with `--colab-keep` only when intentionally reusing a named session across
separate commands, and stop it explicitly with `colab stop -s NAME` when done.
Supported `--colab-gpu` accelerators are `T4` (default, 15 GiB VRAM — supports
both `float16` and full `float32`), `L4`, `G4`, `H100` and `A100`.

`ColabTranscriber` checks `colab usage` before allocation, after attaching and
before each subsequent recording. It refuses to proceed without a verifiable
balance and active usage rate. It reserves `--colab-min-compute-units` (default
5 CU, minimum 1) and limits estimated spend to `--colab-max-compute-units`
(default 20 CU). A local timer requests shutdown of a newly allocated VM
before either limit, including during long jobs. Failures override
`--colab-keep` for VMs created by the command.

The CLI reports total account units and cannot distinguish purchased units
from subscription units. The pipeline never buys units. These estimates cannot
guarantee a billing cap if another job changes the rate, the process is killed
or Colab fails to stop a VM. Existing sessions and intentionally retained
sessions remain the owner's responsibility. Check `colab sessions` after an
interruption and stop any unused session.

Arrange an exclusive GPU window for full-precision validation. Concurrent model
allocations can force Windows to use shared GPU memory and slow a run without
an out-of-memory exception. Check all compute processes throughout the test;
a measurement that overlaps another GPU workload does not establish this
pipeline's standalone capacity or processing time.

## Hebrew lessons with questions and answers

For Hebrew lectures with one main speaker, add `--lesson-models DIR` to the
local or Colab command. This option takes local recordings only. All lesson
checks run locally after the entire Whisper batch exits, so the default Colab
session has already been released. The command keeps the first export and
prints the paths of the refined exports. No other remote service receives
the recording or transcript.

Install the optional dependencies in the active Python 3.12 environment.
Download the pinned Hebrew model and two [sherpa-onnx speaker models](https://github.com/k2-fsa/sherpa-onnx/blob/master/python-api-examples/offline-speaker-diarization.py)
once. The local pass checks the ONNX file digests before loading them.

```powershell
python -m pip install -r devops/transcription/requirements-lesson.txt
hf download dicta-il/dictabert --revision 8884c6db002aba4002ee638fe4070c92e9ffbbf1 config.json tokenizer.json tokenizer_config.json vocab.txt model.safetensors
$models = "$HOME/.cache/lesson-models"
New-Item -ItemType Directory -Force -Path $models
$release = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
$segmenter = "sherpa-onnx-pyannote-segmentation-3-0"
curl.exe -fSL "$release/speaker-segmentation-models/$segmenter.tar.bz2" -o "$models/segmenter.tar.bz2"
tar -xf "$models/segmenter.tar.bz2" -C $models "$segmenter/model.onnx"
Copy-Item "$models/$segmenter/model.onnx" "$models/segmentation.onnx"
curl.exe -fSL "$release/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx" -o "$models/embedding.onnx"

# Optional quotation matching and acoustic verification for Hebrew lessons
python -m devops.transcription.build_references --lesson-models $models
hf download ivrit-ai/whisper-large-v3-turbo-ct2 --revision 72ad623a37947395efcc3933132353790e5a12f5 --local-dir "$models/recheck" config.json preprocessor_config.json model.bin tokenizer.json vocabulary.json

python -m devops.transcription lesson.wav --compute-type float16 --lesson-models $models
```

To repeat just the local pass, supply a completed export and its original
recording. The command verifies the source hash and uses the same audio track.
The manifest cannot direct the command to download or open another recording.

```powershell
python -m devops.transcription.refine path/to/transcript.json lesson.wav --lesson-models $models
```

The pass checks spelling, grammatical context across segment boundaries and
common halakhic expressions. The cached DictaBERT masked language model
ranks phonetic alternatives using up to two neighboring segments on each side.
It receives a masked word in context without an instruction prompt. For
unrecognized words, the pass considers final consonant devoicing and compares
competing spellings. It checks unfamiliar abbreviations for letter names
in reference contexts, protecting Hebrew numerals and known abbreviations.
Close competing scores leave the original in place. The score cutoffs are
heuristics and do not estimate transcription accuracy.

Five local resources enable further checks. Each is optional. The lesson
manifest records which ones ran and the source or model digests.

- Build `references.txt` and `tanakh.tsv` once from the repository root with the command above.
  It reads the app's Tanakh and historical Hebrew commentaries from the bundled
  SQLite databases. The pass compares short clauses against verse openings
  and word pairs in those sources. It keeps the observed number of words and
  refuses ambiguous matches. The index stays local and can be regenerated
  when the source pack changes. The second file keeps the complete qri
  text of each verse with its book, chapter and verse number for the
  whole-quotation search below.
- With the pinned `recheck` directory present, the pass checks all five model
  files and loads the second recognizer on CPU. It reconsiders suspect words
  after a comma and ambiguous final consonants, including dictionary words.
  DictaBERT proposes a reading. Whisper Turbo independently transcribes
  the segment with seven seconds of surrounding audio on either side. No
  suggested words or transcript are sent to this recognizer. An edit requires
  the same word between the same immediate neighbors, without a competing
  original reading.
- To follow a book through interruptions, place one UTF-8, unpointed Hebrew
  text in reading order at `$models/study/book.txt`. Any single `.txt` file
  in that folder works. Use a separate model directory for another series,
  or move the study text out of the folder before processing unrelated audio.
  The aligner looks for clusters of exact words across segments. It only
  corrects small gaps inside a segment, preserving omitted passages and
  spoken interjections. A second listen can favor a spoken inflection over
  the printed form. A printed reference can still be an imperfect match to
  a paraphrase. Review the `study-text` changes against the recording.
- For paragraph-level proofreading, install the trusted native
  [llama.cpp build](https://github.com/ggml-org/llama.cpp/releases/tag/b13368)
  for your system, including its matching libraries, in `$models/llama`.
  The Windows CUDA build uses `llama/llama-server.exe`. Download the
  [Qwen3.5 9B quantized weights](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF)
  as shown below. Treat the model directory as executable code. Keep
  operator-owned binaries separate from untrusted input files.

```powershell
hf download unsloth/Qwen3.5-9B-GGUF Qwen3.5-9B-Q4_K_M.gguf --revision 3885219b6810b007914f3a7950a8d1b469d598a5 --local-dir "$models/llm"
```

- For whole quotations, install [Dicta BEREL 3.0](https://huggingface.co/dicta-il/BEREL_3.0)
  and run the archive builders once. The first downloads the public-domain Romm
  edition of the Mishnah from [Sefaria](https://github.com/Sefaria/Sefaria-Export-Archive/tree/3f1013631fdfe452e953a93a2c5f921319e394ed/json/Mishnah).
  The second downloads [Wikisource Talmud Bavli](https://he.wikisource.org/wiki/תלמוד_בבלי)
  by Hebrew Wikisource contributors via the same pinned Sefaria archive.
  Each verifies a digest of the entire collection before replacing its TSV.

```powershell
hf download dicta-il/BEREL_3.0 --revision 25dc07f2e622ba14eeea6c026eaa54f3586ceabf config.json tokenizer.json tokenizer_config.json vocab.txt model.safetensors
python -m devops.transcription.build_mishnah --lesson-models $models
python -m devops.transcription.build_bavli --lesson-models $models
```

The Bavli builder uses the Hebrew and Aramaic Wikisource edition of all 37
tractates. Sefaria credits Koren Publishers for segmentation based on
Steinsaltz Koren punctuation. The conversion removes markup, direction
controls and vowel marks, normalizes whitespace and adds source coordinates.
The normalized `bavli.tsv` retains [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/).
Keep this credit and license with distributed copies or adaptations.

The presence of `mishnah.tsv` enables a final quotation check with or
without the paragraph model. [Tantivy](https://github.com/quickwit-oss/tantivy-py)
builds separate in-memory indexes for the selected study text, all 63
Mishnah tractates and any available `tanakh.tsv` and `bavli.tsv`. The batch
builds each index once. BM25 searches both whole words and overlapping
three-character sequences, retrieving up to 32 matches per collection.
The study book has priority among eligible matches. Long texts are split
into overlapping windows of up to 28 words within the source unit. Short
readings are searchable. Automatic changes require at least six source words.

To add another edition locally, place one UTF-8 TSV per collection in
`$models/sources/`. Use a source coordinate, a tab and the unpointed Hebrew
or Aramaic for each line. Include only editions you may use. Select the
relevant collections for the series since each adds search time and can
introduce competing readings. The lesson manifest identifies the search
engine and the digest of each collection. Source coordinates use
`tanakh:` for verses, `bavli:` for tractate, daf side and segment,
and `extra:` plus the file stem for other editions.

### Select extra references by lecture topic

To enable topic selection, set up the paragraph model and whole-quotation
search above. Run these commands once from the repository root. They create
local TSVs under `$models/topics/`. Preparation downloads public texts and
reads the bundled notes. Processing a lecture remains offline.

```powershell
python -m devops.transcription.build_topics --lesson-models $models
python -m devops.transcription.build_commentaries --lesson-models $models
```

The first command accepts repeated `--source` options to prepare a subset
such as `--source shulchan-arukh --source arukh-hashulchan`. The second
reads 21 traditional works from the app's notes pack and keeps separate
verse coordinates and attributions. That pack lacks per-edition license
metadata. Check the relevant terms before distributing any of its text.

With a recognized topic file present, the local Qwen model classifies each
recording once. It sees the title and up to nine excerpts spread across the
original speech, including both ends. A sustained second subject can add
another group of sources. A passing reference is insufficient.

| Subject | Additional collections |
| --- | --- |
| Halakha and practical questions | Mishneh Torah, Shulchan Arukh, Mishnah Berurah, Arukh HaShulchan |
| Tanakh and the weekly portion | Verse commentaries and Midrash Rabbah |
| Mussar and Jewish thought | Midrash Rabbah |
| Other or unclear | None by default |

The study book, Mishnah, Tanakh, Bavli and operator-selected `sources/` keep
their own search budgets. Incomplete labels fall back to these collections.
Each additional index is built only on first use in a batch. Every recording
gets its own selection. Inspect `lesson.provenance` for `lesson_topics`
(primary first), `topic_sources`, `missing_topic_sources`, the prompt digest
and source digests. A match from a topic file carries the prefix `topic:`.
For an excerpt inside a longer topic entry, the full spoken phrase must have
at least nine words, the same number of words as the excerpt, two matching
words at each end and at least 90% character similarity. These candidates
go through the usual quotation safeguards below.

The [pinned Sefaria archive](https://github.com/Sefaria/Sefaria-Export-Archive/tree/3f1013631fdfe452e953a93a2c5f921319e394ed)
supplies named editions with verified digests. Direct downloads from Hebrew
Wikisource fill Mishnah Berurah 1–186 and Bereshit Rabbah 88 using pinned
revisions and digests. The source numbering is preserved, including gaps
within a chapter. Midrash Rabbah covers
Genesis, Exodus, Leviticus, Lamentations, Ecclesiastes, Ruth and Song of Songs.
Arukh HaShulchan includes all four parts, with
[gaps in the available editions](https://he.wikisource.org/wiki/AHS%3AYD#חלקים_חסרים)
of Yoreh De'ah and Even HaEzer. The Hebrew Wikisource contributors' editions
of [Mishneh Torah](https://he.wikisource.org/wiki/משנה_תורה_לרמב%22ם)
and portions of [Arukh HaShulchan](https://he.wikisource.org/wiki/ערוך_השולחן),
[Mishnah Berurah](https://he.wikisource.org/wiki/משנה_ברורה) and
[Bereshit Rabbah](https://he.wikisource.org/wiki/בראשית_רבה) retain
[CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/). The conversion
normalizes unpointed text, strips markup and adds coordinates. Preserve
the credits, licenses and revision references with copies or adaptations.

### Verify quotation candidates

[RapidFuzz](https://github.com/rapidfuzz/RapidFuzz)
aligns whole source phrases with the transcript. For a short citation from the
general collections (under nine words) embedded in a longer sentence, both
boundary words must match to protect the surrounding explanation. The explicitly
selected study text keeps its own alignment criteria. A passage can span
consecutive speech segments. The changed words must fit within one segment.
The checker skips audience turns and rejects overlaps with prior changes.
DictaBERT can supply full spelling for restored words.
[Minicons](https://github.com/kanishkamisra/minicons) compares the readings
with BEREL using `within_word_l2r` pseudo-log-likelihood.
The `quotation_evidence` entries retain the reference, similarity and
both scores in input and candidate order. A study reference points to
a one-based line number. Check quotations against the audio because a
printed phrase can differ from a deliberate paraphrase.

An `llm` subdirectory enables paragraph review. The runner verifies the weights,
starts an offline, loopback-only server for one recording, checks the server
identity and closes the child on exit. It requests full GPU offload with
an 8192-token context and disables the extra RAM cache. The Hebrew prompt in `contextual.py` asks for short
corrections to specific words based on the surrounding discussion. Each request
includes neighboring lines and, when available, relevant excerpts retrieved
from the study book. The response must identify the original segment and
exact words. Ambiguous, overlapping and out-of-bounds proposals are rejected,
as are changes to already corrected spans. Truncated responses are discarded
and retried on smaller groups of lines.

The runner also proposes competing readings from the Hebrew vocabulary and
short parallel passages in the book. It compares each suggestion to the
original in context using DictaBERT, even if a word splits into several
tokens. Recognizable prefixes can be scored separately from their stems.
A match of three consecutive words protects a reading that already agrees
with the book. Check `study-context` edits for short parallel readings
and `paragraph-context` edits for other suggestions. The scores are
heuristics. A plausible suggestion can still be wrong.

The book aligner protects negations. When the second recognizer is present,
the pass checks for a spurious `לא` after a personal pronoun. Removing it
requires the same affirmative sequence with both two and seven seconds of
padding, plus agreement from at least one of the three- and four-second
windows. A qualifying reading must match the subject and three following
words without competing or repeated speech. These windows share audio and
a recognizer. Check `audio-consensus` edits carefully because they
reverse meaning. The manifest lists the exact windows for review.

To run the optional regression cases against the pinned model offline, set
`$env:TRANSCRIPTION_TEST_HEBREW = "1"` and run
`python -m unittest devops.transcription.test_proofread devops.transcription.test_contextual`.

For the offline BEREL integration test, also set
`$env:TRANSCRIPTION_TEST_RABBINIC = "1"` and run
`python -m unittest devops.transcription.test_refine`.

### Checking accuracy on human-reviewed speech

Keep reference excerpts in a private UTF-8 JSON array. Each object contains
`start` (inclusive) and `stop` (exclusive) zero-based ASR segment indices
plus `text` with the expected speech. Use non-overlapping ranges and
keep review material separate from model inputs.

```powershell
python -m devops.transcription.evaluate path/to/transcript.json reviewed.json --fail-on-regression
```

The [JiWER](https://github.com/jitsi/jiwer) report counts substitutions,
insertions and deletions in raw and refined text without speaker labels.
It pools errors across excerpts, reports every regression separately and
exits with status 2 on regression when the flag is set. It excludes speech
and filenames from the report. Use fresh recordings for an independent
estimate of word error rate.

### Speaker labels and source data

The `lesson` section in the new manifest links to the first run and records
the changes, acoustic turns and display passages. Edit offsets refer to the
normalized source segment. Raw `transcription.segments` remain unchanged.

The majority voice by speaking time is treated as the rabbi. With no majority
the pass leaves roles unlabeled. Other voices start a paragraph labeled
`שואל (זהות לא ידועה):`, and the return to the lecturer is labeled
`תשובת הרב:`. Speaker numbers are anonymous and local to one recording.
Question marks alone cannot create a speaker. Within a mixed segment the
pass estimates phrase positions from text length and acoustic overlap.
Review short interruptions, crosstalk and quoted speech against the recording.
This mode assumes audience interventions are questions. It cannot identify
individuals, reconstruct missed speech or reliably separate simultaneous voices.

## Private archive input

```powershell
devops/transcription/.venv/Scripts/python.exe -m devops.transcription `
  's3://YOUR-ARCHIVE-BUCKET/authors/שם המחבר/שיעורים/שיעור.mp3' `
  --aws-profile YOUR-AUTHORIZED-READ-PROFILE --output-dir .outputs/transcription
```

Pass the literal S3 key, including Hebrew, spaces and literal percent characters;
do not URL-encode it. Everything after `s3://bucket/` is the exact object key:
`?` and `#` are filename characters, without URL query/fragment semantics.
A directory/prefix, ZIP bundle or HTTP URL is not an input.
The tool reads one exact object and never lists, uploads, deletes
or changes an S3 object or its permissions. `--aws-profile` selects an existing
profile; without it, boto3 uses its standard credential chain. Credentials never
appear in the exported metadata.

**The current #3277 bucket policy permits only the admin ECS task role.** An
administrator's SSO credentials alone cannot read it, and choosing a profile
does not grant access. Use an explicitly approved read identity if one exists,
or download the recording through the admin archive and supply its local path.
This feature does not deploy a worker, assume the ECS role or broaden that policy.
Any future worker access requires its own reviewed AWS change.

Both local and S3 inputs are copied to a private temporary snapshot and hashed
with SHA-256 before recognition. S3 downloads stream with bounded buffers and
verify the returned content length. Local inference can require substantial RAM
for decoding a long recording; the download buffer limit is not an inference RAM
limit. Ensure sufficient temporary disk space for the whole input.

## Outputs and admin handoff

The command prints the completed directory and exits with status 0 only after
all three artifacts exist:

| Artifact | Purpose |
| --- | --- |
| `article.html` | UTF-8 HTML fragment of escaped paragraphs for the admin editor |
| `preview.html` | Standalone local review page, with Hebrew RTL and an editorial-review notice |
| `transcript.json` | Versioned provenance, raw segments/timestamps, model/decoding settings and article content hash |

Open `preview.html` to read the result. In admin, create an article, set its title
and editorial metadata, switch the content editor to HTML source mode, and paste
the **contents** of `article.html`. There is no file-upload endpoint in this
feature. Author, chapter/source references, rights and publication decisions
remain editorial choices; they are not inferred from an archive folder name.

Audio and video containers are decoded through PyAV. A video must contain an
audio track. A file with several audio tracks requires an explicit zero-based
`--audio-stream INDEX`; the selected track and original media properties are
recorded in the provenance. Other tracks are not mixed into the transcript.
Decoding errors stop the run instead of silently discarding corrupt frames.

The result is a transcription, without summarization or rewriting. It requires
human listening and editing, particularly for names, source references and quiet
audio. No ASR confidence is presented as an approval. The recognizer still uses
its ordinary no-speech and repetition safeguards. Model segment timestamps are
retained as ASR estimates, not
verified word alignment. Speech missed by the recognizer cannot be guaranteed
absent by these checks.

Paragraphs break on a 1.5-second pause or at segment boundaries when another
segment would exceed 900 characters. Adjust `--paragraph-pause` and
`--max-paragraph-characters` as needed; a single long segment is kept intact.
Display text normalizes authored Hebrew quotes/apostrophes/hyphens to ASCII,
collapses whitespace and removes Unicode `Bidi_Control` characters emitted by
the model. The preview's `dir` attribute supplies direction. Hebrew letters,
diacritics and joiners are preserved. `formatting.bidi_controls_removed` records
the body control count; raw recognized text remains unchanged in
`transcript.json`.
The default language is Hebrew; `--language en` or `--language auto` is explicit.
The title defaults to the source filename without its extension.

All artifacts are staged on the output filesystem and delivered by one directory
rename. A failed/interrupted run removes its private input and staging files;
completed prior runs remain intact. A process killed without cleanup may leave
temporary files. Each successful rerun has a distinct directory, so repeated
runs do not silently overwrite an edited export. An empty recognition, invalid
timestamps (nonfinite, negative or unordered starts), changed snapshot or write
error fails without publishing an export. Overlapping estimates or estimates
beyond the decoded duration are preserved and flagged in the manifest's
`transcription.warnings`; they do not discard otherwise usable recognized text.
These comparisons ignore floating-point roundoff within one microsecond, while
preserving the original timestamp values. Real overlaps and overruns remain
review warnings.
Exports contain private source names and speech; keep them in local ignored
`.outputs/` storage and apply the recording's access restrictions when sharing.

## Reproducible decoding and output comparison

The initial native random seed defaults to `0` and is recorded in model
provenance. Choose another with `--random-seed NUMBER` (0 through 4294967294).
It is set before creating CUDA/model workers: CTranslate2 caches random
generators per native thread. Resetting the global seed after workers have
already sampled does not reset those generators. Separate fresh CLI processes
reproduced the same fallback excerpt byte for byte on the tested runtime.
Repeated calls on an already-loaded library instance consume its RNG state;
the seed does not promise equality across hardware, runtimes or compute types.
It also does not establish recognition accuracy.

`--decoding-mode fallback` remains the default: beam search followed by the
standard temperature fallback when its heuristics reject a candidate.
`--decoding-mode beam` explicitly restricts decoding to temperature zero with
the selected `--beam-size`. Beam-only repeats were stable in the controlled
test, while increasing the beam changed words without establishing an accuracy
improvement. The full pinned Hebrew model, beam 5, previous-text context and
complete audio remain the defaults; no faster model or automatic precision
change was introduced. See the [RCA and measured limits](../../docs/evidence/transcription/README.md#text-disagreement-root-cause).

From `devops/`, compare two complete exports without GPU dependencies:

```powershell
bun run transcription:compare ../output/opus/transcript.json ../output/webm/transcript.json
```

The JSON report gives exact word/character Levenshtein edits, input lengths,
the edit fraction relative to the left input, a symmetric distance divided by
the longer input, and counts of bidi controls. Empty-left fractions are `null`;
two empty inputs have symmetric distance zero. Comparison ignores timestamps,
segment boundaries and repeated whitespace. It applies NFKC/lowercase
normalization, removes bidi controls and quotation marks, and turns other
punctuation/symbols into word separators. Thus maqaf/hyphens retain word
boundaries while quoted abbreviations stay one word. All Hebrew letters,
including vav and yod, diacritics and joiners remain significant. Neither output is treated as a
human reference: these are disagreement measurements, not WER or accuracy.

## Incremental diagnostic checkpoints

The checkpoint entry point runs the same CLI and flushes each ready native
segment to a private JSONL file:

```powershell
$env:TRANSCRIPTION_SEGMENT_CHECKPOINT = "$PWD/.outputs/lecture.checkpoint.jsonl"
devops/transcription/.venv/Scripts/python.exe -m devops.transcription.checkpoint `
  "C:/recordings/lecture.webm" --output-dir .outputs/transcription
```

Use a new checkpoint filename for every run; existing files are never overwritten.
The process-local wrapper forwards the original model arguments, iterator items
and info unchanged, and restores the native method on exit. It preserves raw
segment text/timestamps and native diagnostics, including tokens, temperature,
log probability, compression ratio and no-speech score. These are uncalibrated
model diagnostics, not correctness probabilities.
In faster-whisper 1.2.1, reported fallback temperature can be the final tried
temperature even when a lower-temperature candidate is selected. It is not
proof that the saved text came from that temperature.

Events are `started`, `recognition_started`, `segment` and `finished`.
The initial request records the requested random seed and decoding mode even
when recognition is interrupted before an export exists.
`pipeline_elapsed_seconds` starts at wrapper entry and includes setup, source
retrieval, decoding, model loading and export. `recognition_elapsed_seconds`
starts immediately before the native transcription call, excluding earlier
setup; it includes that call's feature preparation and generation. Use pipeline
time when calculating track minutes per complete runtime minute.

Only `finished` with `complete: true` and `exit_code: 0` denotes a successful
ordinary command. Exceptions, interruption, a nonzero exit or a missing terminal
event leave a partial diagnostic checkpoint. Abrupt termination can leave an
unfinished final JSONL line. Complete checkpoints link to the ordinary command
through its printed export directory and request metadata; `transcript.json`
remains the source-hash authority. Checkpoints do not implement automatic resume
and are not partial articles for admin import. The normal three-file export
remains atomic. Keep checkpoints in ignored local storage: they contain private
source names and recognized speech and are created with mode 0600 where supported.

## Pipeline design and future drafts

`sources.materialize_source` owns input retrieval and provenance.
`model.LocalTranscriber` owns pinned CUDA inference, and `colab.ColabTranscriber`
executes that same pinned worker on an authenticated Google Colab GPU runtime.
`pipeline.build_article` produces an `ArticleCandidate(title, content)`
independently of the destination. `pipeline.run` and `pipeline.run_batch`
orchestrate those stages and return `ExportResult(directory, article)` items.
Only the filesystem export is connected today.

When article drafts exist, a separate authenticated draft sink can consume the
candidate and its versioned provenance after the same validation. That work will
need explicit author/chapter mapping, idempotency and draft permissions. The
current pipeline neither writes application content to bootstrap scripts nor
reserves speculative database fields or article status values.

For a different compatible multilingual CT2 model, specify both `--model
owner/model` and `--model-revision EXACT_40_CHARACTER_COMMIT`. Precision and
device selection are explicit through `--compute-type` and `--device-index`.
The selected device must support the requested precision; failures stop the run.

## Validation

The CPU-only contract tests mock model inference and exercise real filesystem
snapshots/exports. SDK integration tests use actual boto3 transport against an
isolated loopback server, with a guard prohibiting non-loopback connections.
Media integration tests generate real WAV, video and multi-track fixtures,
then exercise the actual PyAV decoder without an external FFmpeg executable.
They do not download weights, access production AWS or require CUDA:

```powershell
python -m unittest discover -s devops/transcription -p 'test_*.py'
python -m pip install -r devops/transcription/requirements-ci.txt
$env:TRANSCRIPTION_TEST_S3 = '1'
$env:TRANSCRIPTION_TEST_MEDIA = '1'
python -m coverage run --rcfile=devops/transcription/.coveragerc -m unittest discover -s devops/transcription -p 'test_*.py'
python -m coverage report --rcfile=devops/transcription/.coveragerc
```

Plain stdlib discovery skips the two SDK integration tests unless
`TRANSCRIPTION_TEST_S3=1` and boto3 is installed; it skips the seven media integration
tests unless `TRANSCRIPTION_TEST_MEDIA=1` and PyAV/NumPy are installed. CI runs both.
CI enforces at least 95% branch-aware coverage and contributes the LCOV report to
the repository's combined quality report. Actual GPU and actual authorized S3
smoke runs are separate checks; mocked tests do not establish recognition quality
or production archive accessibility.

### Representative lecture measurements

The owner's complete lecture contains 1462.112 seconds (24.37 minutes) of audio.
An exclusive-GPU run with the pinned full model, explicit FP16 and otherwise
unchanged decoding settings completed its three-file export:

| Input | Complete pipeline runtime | Track minutes / runtime minute | Sampled peak dedicated GPU memory |
| --- | ---: | ---: | ---: |
| Opus audio | 906.469 s (15.11 min) | 1.61 | 5167 MiB |
| WebM video with Opus audio | 750.407 s (12.51 min) | 1.95 | 5071 MiB |

These timings include local retrieval, decoding, cached model loading, recognition
and export. They exclude downloading weights. No foreign compute process was
observed. The Opus result has 423 segments, 3472 words and 29 paragraphs; its last
estimated segment ends at 1461.24 seconds. Its HTML and source hashes were retained
in the private local provenance. These are completed-run measurements, without
a processing-time projection for other recordings.

The WebM result has 481 segments, 3448 words and 29 paragraphs, with the same last
estimated segment end. Both inputs were processed completely, and their source
and article hashes were independently verified. Their decoded audio has small
sample differences, and native temperature fallback can sample different text;
the two exports are not expected to be identical.

The observed `445.50000000000006`/`445.5` boundary exposed a floating-point-only
overlap warning. Its regression also verifies a real 20 ms overlap is still
reported. Re-exporting the saved complete recognition with the corrected
validator preserves all raw segments and the article content hash; it does not
repeat inference or change the runtime measurement above.

The Opus prefix comparison found 9 identical text windows among 11 shared decoding
windows, with 14 word edits across 675 FP32 words. This measures disagreement
between outputs, not correctness or WER. The completed output has no adjacent
identical segments of at least eight words; it still needs human listening and
editing. Native diagnostics and mechanical repetition checks are not an accuracy
assessment. The lecture's content, original paths and exports remain local.

Full-length FP32 validation remains limited by the 8 GiB hardware. Two exclusive
runs emitted segments through 312 seconds before sustained shared-memory paging.
They were stopped after 886.234 seconds with the default allocator and 1103.391
seconds with an experimental allocator. Those partial snapshots represent 0.35
and 0.28 track minutes per runtime minute; neither is completed-pipeline throughput
or full-lecture quality evidence. No experimental allocator or backend change was
promoted, and the default precision is unchanged.
