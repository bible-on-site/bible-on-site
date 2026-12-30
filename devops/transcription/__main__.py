"""CLI for local CUDA or Google Colab GPU transcription; run from the repository root."""

import argparse
import logging
from pathlib import Path
import sys

from .colab import ColabConfig, SUPPORTED_COLAB_AUTH, SUPPORTED_COLAB_GPUS
from .model import ModelConfig
from .pipeline import ExportOptions, run, run_batch
from .refine import LessonProcessor


def parser() -> argparse.ArgumentParser:
    """Describe storage, inference and export options without importing GPU libraries."""
    defaults = ModelConfig()
    colab_defaults = ColabConfig()
    cli = argparse.ArgumentParser(
        description="Transcribe local files or s3://bucket/key objects on the local NVIDIA GPU or Google Colab."
    )
    cli.add_argument(
        "sources",
        nargs="+",
        metavar="source",
        help="One or more local audio/video files or exact S3 object URIs (literal key, not URL encoded)",
    )
    cli.add_argument("--backend", choices=["local", "colab"], default="local",
                     help="Inference backend: local NVIDIA GPU or Google Colab GPU (default: local)")
    cli.add_argument("--colab-gpu", choices=sorted(SUPPORTED_COLAB_GPUS), type=str.upper, default=colab_defaults.gpu,
                     help="Google Colab GPU accelerator when --backend colab is used (default: T4)")
    cli.add_argument("--colab-high-mem", action="store_true",
                     help="Request a high-RAM Google Colab machine shape when supported")
    cli.add_argument("--colab-session", default=None,
                     help="Existing or named Google Colab session to reuse or allocate")
    cli.add_argument("--colab-keep", action="store_true",
                     help="Keep a newly allocated Google Colab session alive on exit")
    cli.add_argument("--colab-command", default=colab_defaults.command,
                     help="Google Colab CLI executable name or path (default: colab)")
    cli.add_argument("--colab-config", default=None,
                     help="Optional session-state JSON path passed to colab --config")
    cli.add_argument("--colab-auth", choices=sorted(SUPPORTED_COLAB_AUTH), default=None,
                     help="Optional authentication strategy passed to colab --auth")
    cli.add_argument("--colab-min-compute-units", type=float, default=colab_defaults.min_compute_units,
                     metavar="CU",
                     help="Fail-closed reserve floor of included Colab compute units (default: 5.0)")
    cli.add_argument("--colab-max-compute-units", type=float, default=colab_defaults.max_compute_units_spend,
                     metavar="CU",
                     help="Maximum Colab compute units a single command may spend (default: 20.0)")
    cli.add_argument("--output-dir", type=Path, default=Path(".outputs/transcription"))
    cli.add_argument("--title", help="Article title; defaults to the recording filename")
    cli.add_argument("--aws-profile", help="Existing authorized AWS credential profile; used only for S3 input")
    cli.add_argument("--model", default=defaults.model)
    cli.add_argument("--model-revision", default=None, help="Exact Hugging Face model commit; required for custom models")
    cli.add_argument("--language", default=defaults.language, help="Language code, or auto (default: he)")
    cli.add_argument("--audio-stream", type=int, help="Zero-based audio track; required when a video has multiple audio tracks")
    cli.add_argument("--device-index", type=int, default=defaults.device_index)
    cli.add_argument("--compute-type", choices=["float16", "float32", "int8_float16", "int8_float32"], default=defaults.compute_type)
    cli.add_argument("--beam-size", type=int, default=defaults.beam_size)
    cli.add_argument("--random-seed", type=int, default=defaults.random_seed,
                     help="Seed native workers before loading (default: 0); does not imply accuracy")
    cli.add_argument("--decoding-mode", choices=["fallback", "beam"], default=defaults.decoding_mode,
                     help="Standard temperature fallback, or beam-only decoding (default: fallback)")
    cli.add_argument("--model-cache", help="Hugging Face cache directory")
    cli.add_argument("--offline", action="store_true", help="Require cached model weights; never download models")
    cli.add_argument("--lesson-models", type=Path, metavar="DIR",
                     help="Apply cached Hebrew contextual correction and speaker models to local recordings")
    cli.add_argument("--paragraph-pause", type=float, default=1.5, metavar="SECONDS")
    cli.add_argument("--max-paragraph-characters", type=int, default=900)
    return cli


def main(argv: list[str] | None = None) -> int:
    """Return nonzero on failure and print only completed artifact paths on success."""
    # Windows pipes may default to a legacy encoding even when files/arguments
    # contain Hebrew. A successful export must remain a successful command.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="backslashreplace")
    args = parser().parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stderr)
    try:
        config_args = {"model": args.model, "language": args.language,
                       "device_index": args.device_index, "compute_type": args.compute_type,
                       "beam_size": args.beam_size, "local_files_only": args.offline,
                       "random_seed": args.random_seed, "decoding_mode": args.decoding_mode,
                       "model_cache": args.model_cache, "audio_stream": args.audio_stream}
        if args.model_revision is not None:
            config_args["revision"] = args.model_revision
        elif args.model != ModelConfig().model:
            raise ValueError("Custom models require --model-revision with an exact commit")
        colab_defaults = ColabConfig()
        if args.backend == "local" and (
            args.colab_gpu != colab_defaults.gpu
            or args.colab_high_mem
            or args.colab_session is not None
            or args.colab_keep
            or args.colab_command != colab_defaults.command
            or args.colab_config is not None
            or args.colab_auth is not None
            or args.colab_min_compute_units != colab_defaults.min_compute_units
            or args.colab_max_compute_units != colab_defaults.max_compute_units_spend
        ):
            raise ValueError("--colab-* options require --backend colab")
        model_config = ModelConfig(**config_args)
        export_options = ExportOptions(args.title, args.paragraph_pause, args.max_paragraph_characters)
        processor = None
        if args.lesson_models is not None:
            if args.language != "he" or any("://" in source for source in args.sources):
                raise ValueError("--lesson-models requires local recordings and --language he")
            processor = LessonProcessor(args.lesson_models)
        if args.backend == "local" and len(args.sources) == 1:
            results = (
                run(args.sources[0], args.output_dir, config=model_config,
                    options=export_options, aws_profile=args.aws_profile),
            )
        else:
            colab_config = (
                ColabConfig(
                    gpu=args.colab_gpu,
                    high_mem=args.colab_high_mem,
                    session=args.colab_session,
                    keep_session=args.colab_keep,
                    command=args.colab_command,
                    cli_config=args.colab_config,
                    auth=args.colab_auth,
                    min_compute_units=args.colab_min_compute_units,
                    max_compute_units_spend=args.colab_max_compute_units,
                )
                if args.backend == "colab"
                else None
            )
            results = run_batch(
                args.sources,
                args.output_dir,
                config=model_config,
                options=export_options,
                aws_profile=args.aws_profile,
                colab=colab_config,
            )
        if processor is not None:
            # Finish the entire GPU batch before running the local CPU pass.
            results = tuple(
                processor.refine(result.directory / "transcript.json", source, args.output_dir)
                for result, source in zip(results, args.sources, strict=True)
            )
    except (ValueError, OSError, RuntimeError) as error:
        print(f"Transcription failed: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Transcription interrupted; no partial export was published.", file=sys.stderr)
        return 130
    for item in results:
        print(item.directory)
    return 0


if __name__ == "__main__":
    sys.exit(main())
