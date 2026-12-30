# Family thumbnail renderer

Build the release renderer with Rust 1.88 or later.

```sh
cargo build --locked --release --manifest-path rust/family-thumbnail/Cargo.toml
```

The executable takes one local JPEG or PNG and an existing private output
directory. It writes `256.jpg` and `1024.jpg` and returns a JSON object on
success. Each decode applies the dimension and size limits before allocating
pixel output. The renderer applies EXIF orientation and ICC conversion to sRGB,
composites alpha over black, and encodes metadata-free JPEGs.

The opt-in [Family batch dispatcher](../../server/scripts/run_family_thumbnail_batch.py)
takes a single intake account, destination library, and earliest upload time
in Unix seconds. Supply the catalog, private derivative and stop paths, and an
`--originals-root` for each allowed root. The default invocation reports the
eligible count read-only.

To include contributor photos after manual approval, pass
`--include-reviewed-photos`. The read-only result then splits the next batch
into `automatic` and `reviewed` counts. Both use the same `--library` and
`--since` (upload time). Automatic uploads from other accounts stay out of
scope. Only a single active library assignment matching the upload destination
qualifies. Intake goes first, then the queues alternate until one empties.
They share one eight-photo limit. A changed upload receipt cancels publication
of the staged result.

The [worker source package](../../server/scripts/build_approved_worker_package.py)
includes the dispatcher and Job helper. HEIC stills bypass the Rust executable
and use the [pinned photo decoder](../../config/requirements-photos.lock).
When it is missing, HEIC jobs stay pending without using a batch slot.

Execution takes `--execute`, `--renderer`, and `--renderer-sha256` under an
operator-launched Windows Job with a 20% hard CPU cap, 1,536 MiB aggregate
memory, six processes and kill-on-close. Use the existing 145-second supervisor
deadline. The dispatcher renders up to eight eligible thumbnail jobs per
invocation with two slots and a 120-second work deadline. Pillow handles inputs
the Rust renderer or its output validation rejects. The dispatcher rechecks the
scope and source and publishes each result under the catalog's write lock. The
host's protected artifact and scheduler rollout remains a separate operation.

## Windows renderer benchmark

Median of three runs per mode with generated JPEG and PNG inputs. Peak memory
is the highest Windows Job measurement across the two batch sizes. These were
isolated render tests. End-to-end time includes additional catalog, file
verification and scheduling work.

| Worker mode | 12 photos | 32 photos | Peak Job memory |
|---|---:|---:|---:|
| 1 Pillow | 12.70 s | 32.75 s | 799 MiB |
| 2 Pillow | 6.23 s | 16.04 s | 1,001 MiB |
| 2 Rust | 1.89 s | 4.32 s | 434 MiB |

The Rust outputs matched thumbnail dimensions and image orientation on the
tested fixtures. The largest mean absolute pixel-channel difference from
Pillow across the fixture/size pairs was 1.21 on a 0–255 scale.

[Rust dependency notices](../../third_party/licenses/family-thumbnail-rust.md)
