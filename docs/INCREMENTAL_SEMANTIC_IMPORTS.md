# Updating the image index after imports

Use [the import scanner](../server/scripts/incremental_library_refresh.py)
from a bounded offline worker on the media host. It reads one active library
and builds a private candidate for the existing image and text model pair.
It does not run inside an upload, alter gallery membership, start a timer,
change serving configuration or write to the live catalog.

## Worker contract

1. Wait for the importer to finish. Use one non-overlapping run at a time.
   Pin the reviewed policy, bulk store, binding, catalog and approved media
   roots from the same deployment. Allocate a fresh private directory outside
   the checkout and original roots.
2. Call `stage_imports` with an absolute directory, a deadline check and a
   lazy image model loader. The loader must return the verified offline image
   builder with no query binding. Both model identities must match the pair.
3. If a candidate has already been staged against this same reviewed base,
   pass its directory and the **separately retained trusted result** as
   `PendingGeneration`. Never discover the latest receipt by scanning files
   or trusting an unverified directory. Keep prior delta directories for
   later publication and recovery.

```python
from incremental_library_refresh import stage_imports
from incremental_semantic_index import PendingGeneration

pending = None
if previous_result is not None:
    pending = PendingGeneration(previous_directory, previous_result)
result = stage_imports(
    new_directory, database=database, library_id=library_id, roots=roots,
    binding=pair, guard=reviewed_policy, store=reviewed_bulk,
    load_model=load_offline_image_model, check=check_deadline, pending=pending,
)
if result["added"]:
    save_for_review(new_directory, result)
```

The caller supplies the paths, verified objects, deadline and private receipt
storage. An unchanged run returns zero additions without loading the model.
Keep any prior pending reference on a no-op. When a new generation is written,
`added` counts the full difference from the reviewed base. `reused` counts
previously staged vectors and `encoded` counts new inferences in this run.

## What can change

The scanner accepts only additive JPEG and PNG imports with a verified hash.
The combined pending and new batch is limited to 128 originals and 8 GiB.
Per-file [input limits](../server/scripts/library_image_inputs.py) also apply.
It checks library scope, hashes, model identity and the existing omission
list. The scanner closes the SQLite snapshot before inference and rechecks
the catalog before completion. The [builder](../server/scripts/incremental_semantic_index.py)
merges vectors in numeric asset order, reopens the candidate through the
normal bulk reader and writes `STAGED.json` last.

Refusals include removed or modified photos, shared membership, incomplete
vectors, changed receipts and mismatched bindings. Preserve any failed output
and reconcile those changes before trying a fresh run. An absent completion
receipt is never sufficient for publication.

## Publication boundary

The proposed policy always has `operator_reviewed` set to false. Publication
requires a separate authorized operation. Revalidate the current roster and
all vector artifacts, preserve the paired catalog and configuration backup,
and switch only a consistent set of artifact rows, bulk bytes and reviewed
policy. Test an authorized search, a filtered search and a denied case before
releasing the prior generation. After publication, use the newly reviewed
base and clear the pending reference. This path never switches providers.

## Local tests

From the repository root, run these with the development Python environment.
They use temporary catalogs and generated images.

```sh
python -I -B server/tests/security/test_incremental_semantic_index.py
python -I -B server/tests/security/test_incremental_library_refresh.py
```

## Automatic Family refresh

For an authorized deployment, call [refresh](../server/scripts/automatic_semantic_refresh.py)
under a single writer lock. Use the same approved Family policy, model pair and
bulk store on every invocation. Give the first invocation an empty private root
and explicit bootstrap permission. If a verified batch exists, pass its
trusted receipt and corresponding delta directory. The scheduler must omit
bootstrap permission and pending inputs on all later runs.

The [publisher](../server/scripts/incremental_publication.py) checks every
addition against the active catalog and original bytes. It validates retained
vectors and omissions, writes an immutable generation, then returns its hashes.
The worker replaces one small selector atomically. Keep the previous generation
for rollback. No SQLite artifact rows, gallery membership or original files
change. A repeat scan with no additions never loads the image encoder.

Set `PHOTOHOUSE_SEMANTIC_REFRESH_ROOT` only on the API process for a verified
generation. Without it the original search policy remains in effect. After
authorization, each search binds one selection to the current catalog.
A changed generation invalidates continuations. At most 128 new photos can
wait for encoding with partial coverage. A changed or missing reviewed photo,
invalid selector, stale digest or larger backlog requires operator attention.
Pause the writer before restoring an earlier verified selector. Verify the
restored selection against the current catalog before reopening search.

Run the worker and serving checks with generated photos from the repository root.

```sh
python -I -B -m pytest server/tests/security/test_automatic_semantic_refresh.py server/tests/security/test_incremental*.py
```
