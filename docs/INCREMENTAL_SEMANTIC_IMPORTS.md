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
