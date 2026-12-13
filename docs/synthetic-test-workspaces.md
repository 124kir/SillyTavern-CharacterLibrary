# Synthetic test workspaces

`tests/library-index.test.cjs`, `tests/library-http-performance.cjs`, `tests/cl-helper-security.test.cjs` and `tests/smart-summary-storage.test.cjs` use isolated, randomly named test workspaces. Set `CL_TEST_TMP` to a directory on a volume with ample free space; otherwise the OS temporary directory is used. The existing `CL_PERF_TMP` overrides `CL_TEST_TMP` for the HTTP performance test only. No machine-specific absolute paths are included in the repository. New shells may need to be restarted after changing user environment variables.

Each invocation creates a distinct owned run with `data`, `reports`, and a marker containing a random ID and PID. After normal completion and handled exceptions, it verifies the marker and directory identity, copies performance result JSON, server logs and tag-operation plan/step logs into `reports`, then removes only that invocation's `data`. Directory links are not traversed when collecting diagnostics. If verification or copying fails, data is retained. The test runner's console output is not automatically captured: redirect it separately if needed. Reports and markers persist; review their growth periodically.

Tests require at least 2 GiB free before creating a workspace. HTTP performance generation also reserves an estimate of 1 GiB plus 2 MiB per card; bulk tag benchmarks reserve 2 GiB plus 64 KiB per card. These are conservative checks, not reservations: concurrent activity can still exhaust the volume.

Forced termination, power loss, native crashes, or termination before cleanup can leave `data` behind. The next launch warns about a marker with a PID that is no longer running, but never deletes old runs automatically. PID reuse and untrusted or missing markers make automatic identification unsafe. Review the marker, running processes, contents and retained reports manually before deciding what can be removed; a directory name or age alone is not proof. This also protects parallel runs. Existing unmarked test directories are never touched.

Examples (PowerShell):

```powershell
$env:CL_TEST_TMP = 'D:\SyntheticTestData'; node --test tests\test-workspace.test.cjs tests\library-index.test.cjs
$env:CL_TEST_TMP = 'D:\SyntheticTestData'; $env:CL_PERF_SAMPLES = '1'; $env:CL_PERF_RESTARTS = '0'; node tests\library-http-performance.cjs 100
```

The browser cleanup test manages its own temporary browser profile with a `finally` block. `rc1-upgrade-browser.cjs` also creates archived package and stand data in its acceptance area; it has not been changed by this workspace mechanism and those files need independent review. Other tests may create data in the acceptance stand. Never apply the workspace cleanup to an existing stand or user profile.
