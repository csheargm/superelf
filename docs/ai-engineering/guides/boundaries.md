# When a change can affect other callers

Trace one real request from input to visible result. Identify who owns the data, which callers depend on its shape, and how errors reach the user.

## Reuse or extend?

Compare the nearest working caller with the failing one. Check field names, units, defaults and failure behavior. If the caller supplies the wrong field, fix that caller. Adding another accepted spelling to the shared API would make every future caller choose between two conventions.

If several callers need the same behavior, extend the owner once. Keep unrelated policies separate even if their code looks similar. Where two languages must describe one message, use a shared fixture or contract test to catch drift.

## Check the risk you found

- For a shared UI, verify the changed interaction and one unchanged consumer. Check rendered output, including an empty or failed response when relevant.
- For stored data, use a disposable copy of the old format. Test upgrade, reopening and recovery from interruption. Preserve the original until recovery is demonstrated.
- For access changes, check allowed and denied behavior with isolated test identities. Confirm a denial leaves state unchanged.

For high-impact changes, seek independent review when available and authorized. Give the reviewer a specific failure to look for. Recheck affected paths after fixes. Repeat a review when a new risk appears or project policy requires it.

If there is no safe test environment, identify the exact missing check and its consequence. Keep release authority separate from technical readiness.
