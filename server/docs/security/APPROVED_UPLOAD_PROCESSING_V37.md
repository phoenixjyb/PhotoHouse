# Approved upload processing v37: portable source and qualification notes

This note describes the public source package and its synthetic canary contract. It does not enable workers or authorize access to a live service.

## Worker scope

Workers process uploads that have been explicitly approved and mapped to an active library. Their queue checks preserve library and upload authorization; successful processing records derived outputs and any chained jobs under the selected schema revision.

## Source-only package

`build_approved_worker_package.py` reads a full immutable 40-character Git commit and selects the fixed file list in the builder. It creates a deterministic archive containing no family media, credentials, configuration, model weights, dependencies or activation instructions. The archive manifest records per-file hashes and remains marked unactivated.

The archive includes the Family thumbnail dispatcher and its Windows Job helper.
The default dispatcher selects automatic uploads from the named intake account.
With `--include-reviewed-photos`, that same batch can also select manual approvals
from contributors to the named library. Both paths enforce the upload time cutoff
and single active library mapping. Run the read-only preview of the batch first.
The renderer binary, its digest and the protected launcher remain separate.

Run packaging from a clean local source checkout, with the output parent already present and an unused absolute output path:

```sh
python scripts/build_approved_worker_package.py --commit <40-character-commit> --out <absolute-new-package-path>
```

The schema smoke selector defaults to `a0c9d2e4f817`. Use the same
[supported revision](APPROVED_WORKER_TARGET_SCHEMA_V1.md) for the synthetic
test and the archive. For example, to test the F2 fixture run

```sh
python scripts/qualify_approved_workers_windows.py --ffmpeg <existing-ffmpeg-path> --ffprobe <existing-ffprobe-path> --schema-revision f2a8c5d1e640
```

The canary output contract requires decoded image derivatives and video metadata/frame outputs before a result can count as complete. See [canary output requirements](APPROVED_WORKER_CANARY_OUTPUTS_V1.md).

## Acceptance boundaries

Synthetic tests use generated records, temporary databases, fake child results and local image tooling. They verify source behavior and refusal paths; they do not establish Windows scheduling, installed dependencies, GPU/model readiness, a live service, family data processing or release activation. Those require their own source-pinned operational and owner acceptance evidence.

## Worker memory lifecycle follow-up

Image, face and video embedding invocations now use one verified Windows Job
for their lifetime, rather than attaching the supervisor to a new Job for every
child. See [Approved worker memory lifetime](APPROVED_WORKER_MEMORY_LIFETIME.md)
for admission rules, the model-free native qualifier and separate recovery /
service acceptance gates. This source contract does not assert that an existing
private Windows deployment has been switched.

## Media tool and sampling configuration

Video captioning resolves `FFMPEG_EXE`, when configured as an existing absolute
executable, or discovers `ffmpeg` on the worker's `PATH`. A missing executable
fails before caption scratch is allocated. The optional
`approved_media_environment.bind_media_tools` helper verifies operator-supplied
SHA-256 bindings for existing ffmpeg/ffprobe binaries before exposing their
directories to a restricted worker environment; it does not install tools or
change machine environment settings.

Approved video preparation samples by seeking before decoding each frame.
Sampling retains the 32-frame, 128 MiB output and 300-second total limits, with
at most 30 seconds for each seek. Publication still rechecks the approved
source and library mapping before recording success or queuing downstream work.
