# Local Tanahpedia reference inference

This offline pipeline generates intended references independently of entry
existence. The website resolves names against live published entries in bulk;
it never invokes a model while rendering. Canonical text and article HTML stay
unchanged. Generation writes local artifacts; import is a separate operation.

The [completed GPU comparison](GPU-QUALIFICATION.md) retains DictaBERT base
as the default. Qwen retyping helps some difficult verse cases but does not
consistently beat the classifier across the frozen splits and article cases.
Broader article results remain review candidates, with no automatic bulk
publication qualification. The report includes raw outputs and failures.

## GPU environment

Use an isolated Python 3.12 environment and an NVIDIA driver that supports
CUDA 13.2. Check the GPU and driver with `nvidia-smi` before installing.
The CUDA wheel brings its own runtime. The Windows RTX 4070 Laptop
configuration uses [NVIDIA Studio 621.47](https://www.nvidia.com/en-us/drivers/details/288954/).

```powershell
py -3.12 -m venv .cache/annotations-venv
.cache/annotations-venv/Scripts/python -m pip install -r data/annotations/requirements-cuda_cu132.txt
.cache/annotations-venv/Scripts/python -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.get_device_name(0))"
```

On Linux use the environment's `bin/python`. Check that the command above
reports `2.16.0+cu132`, CUDA `13.2` and the intended GPU before running the
comparison. Model snapshots are pinned to full content revisions. Keep the
official `chat_template.jinja` with the tokenizer when prefetching LLM files. Set
`HF_HOME` to a suitable local cache; after download `HF_HUB_OFFLINE=1` makes
the benchmark entirely offline. No paid API or remote inference service is used.

For Windows CUDA inference with BF16 on GPUs with compute capability 8.0
or higher, DictaLM and Qwen use PyTorch's memory-efficient scaled dot
product attention during generation. Older GPUs retain PyTorch's default
dispatch. The backend is part of the cache key because changing attention
kernels can change greedy decoding even with identical weights and prompts.

For CPU inference, use a separate environment with `torch==2.16.0` from
the official CPU wheel index, then install `requirements-encoders.txt`.
The CPU index resolves the public pin to the CPU wheel for each platform.
The adapter still blocks CPU inference with the legacy Windows
`torch==2.14.1+cu126` build because it caused a native access violation.

## Reproducible comparison

Keep the existing development cases separate from
[the frozen provisional validation set](golden/validation/README.md). The latter
was labelled before inspecting model outputs and still needs human editorial
review. Neither set supports an unbiased production-accuracy claim.

```powershell
python data/annotations/golden_eval.py --gold-dir data/annotations/golden/validation --out .cache/validation-baseline.json
python data/annotations/encoders.py --model dictabert-ner-retype --model dictabert-large-ner-retype --device cuda:0 --dtype float32 --gold-dir data/annotations/golden/validation --out .cache/encoder-validation
python data/annotations/local_llm.py --device cuda:0 --dtype bfloat16 --constrained-json --gold-dir data/annotations/golden/validation --cache-dir .cache/llm-retype --out .cache/dictalm-retype.json
python data/annotations/llm_detect.py --model qwen3-8b-retype --device cuda:0 --dtype bfloat16 --constrained-json --gold-dir data/annotations/golden/validation --cache-dir .cache/llm-detect --out .cache/qwen-detect.json --rows-out .cache/qwen-detect-rows.json
```

Use `link_precision`, `link_recall` and `link_f1` for model choice: a reference
must have the right span, type AND target name. Detection precision alone can
look strong while linking the wrong referent. Inspect strict metrics, category
results, ordinary-text false positives, invalid-output and abstention counts.
Do not choose a model solely because it produces fewer or more references.

The classifier retypes morphology/gazetteer candidates. `local_llm.py` evaluates
LLM retyping on those same candidates. `llm_detect.py` also evaluates independent
detection, so names outside the gazetteer and all 13 supported entity types can
reach the model. LLMs have no database tools. Output indices, exact source spans,
types and JSON are validated; uncertain/conflicting results remain suppressed.
The model selects source indices or supplied candidate IDs. Code derives exact
surface text and preserves original coordinates; the model cannot rewrite them.
`--constrained-json` enforces required fields and legal values during generation.
Post-generation validation still checks source bounds, overlap and field
relationships; constrained JSON alone does not establish accuracy.
Target keys use the separately versioned `target-key-v1` normalization: remove
niqqud, cantillation and zero-width formatting, turn word separators into spaces,
and collapse whitespace. Hebrew letters, attached prefixes and suffixes remain
as the model returned them; normalization does not resolve a mistaken referent.
Source surfaces are never normalized. Control characters, markup delimiters
and empty or non-Hebrew target keys fail validation.
Existing anchors, scripts and styles are excluded from article annotations.

## Produce resumable local rows

```powershell
python data/annotations/publish.py --device cuda:0 --dtype float32 --max-perakim 2 --pasuk-out .cache/mentions-pasuk.json --checkpoint-dir .cache/mentions-publish
python data/annotations/publish.py --engine llm-detect --llm-model qwen3-8b-retype --device cuda:0 --dtype bfloat16 --constrained-json --max-perakim 1 --pasuk-out .cache/mentions-pilot.json --checkpoint-dir .cache/mentions-pilot
```

Choose `--engine classifier` (the compatibility default), `llm-retype`, or
`llm-detect`. Independent detection does not load a lexical gazetteer.
`--max-perakim` and `--max-articles` bound trial runs; increasing a bound resumes
with new units. Article runs additionally require a verbatim export and
`--articles` plus `--article-out`. Each source unit is checkpointed. Model, detector and
execution settings are recorded so changed inference settings cannot silently
reuse incompatible results. A provenance sidecar accompanies each row file,
including invalid-response diagnostics on both cold and cached runs. A
successful process exit with `complete_valid_responses=false` is an incomplete
generation result and must not be treated as a fully qualified corpus.
CUDA selection fails if unavailable; explicit GPU runs never fall back to CPU.
CPU/float32 remains the default and reduced precision is opt-in. TF32 is disabled
for the classifier's FP32 accuracy comparison.

Inspect generated rows and run the importer with `--dry-run` against a local
database first. Production imports require a separately approved, verified
target and rollback plan. This work does not run a production import.
Model revisions have distinct import identities. An upgrade needs the importer's
documented `--supersede-model` procedure and the previous rows for rollback;
otherwise both revisions can render. That flag removes the prior revision
across each source domain present in the file, so never use a bounded pilot
to supersede a complete corpus.

```powershell
python -m unittest discover -s data/annotations -p 'test_*.py'
python data/annotations/golden_eval.py --check
```

Routine tests use fake inference callables and never download model weights.
