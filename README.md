# eucli-cli-release-workflows

Layer-2 isolated domain release repository for **Eucli CLI** tools (`eucli-projects/eucli-cli-release-workflows`).

面向 **Eucli CLI 工具生态**的 Layer-2 领域隔离发布仓库，封装 `eucli-cli.json` 清单校验、三平台（`windows-x86_64` / `linux-x86_64` / `linux-aarch64`）标准化打包、离线完整性验证、版本探测，以及 `eucli-projects/eucli-cli-release` 中心索引（`catalog.json`：`tools` + `versions` 瘦历史）编排逻辑。

## Three-Layer Architecture / 三层拼接架构

```text
Layer 3 (Caller CLI Repo)
  └── calls eucli-projects/eucli-cli-release-workflows/.github/workflows/release-cli.yml
        ├── Layer 2 (Domain): eucli-projects/eucli-cli-release-workflows
        │     └── eucli-cli.json schema, 3-platform zip/tar.gz pack & verify, catalog.json templates
        └── Layer 1 (Core):   eucli-projects/release-workflows
              └── zero-dependency physical release primitives (GitHub Release API, SHA-256, zip/tar, atomic index engine)
```

- **Zero runtime npm dependencies / 零运行时依赖**：仅使用 Node.js >= 20 内置模块，通过动态 ESM 加载（`lib/load-core.mjs`）对接 Layer-1 通用核心 `eucli-projects/release-workflows`。
- **Domain Purity / 领域纯粹**：仓库内仅包含 Eucli CLI 发布领域逻辑，与其他产品线完全解耦。

## Cloud Usage (`workflow_call`) / 云端复用工作流

在目标 CLI 仓库的发布工作流中，先构建并上传各平台产物（默认匹配 `cli-*`），然后调用本仓库的复用工作流：

```yaml
jobs:
  build:
    # Build binaries and upload artifacts named:
    #   cli-windows-x86_64
    #   cli-linux-x86_64
    #   cli-linux-aarch64
    ...

  publish:
    needs: [build]
    permissions:
      contents: write
    uses: eucli-projects/eucli-cli-release-workflows/.github/workflows/release-cli.yml@main
    with:
      manifest_path: '' # optional, defaults to .eucli-cli-release/eucli-cli.json or eucli-cli.json
      index_repo: eucli-projects/eucli-cli-release
      index_branch: main
      index_file: catalog.json
      artifacts_pattern: 'cli-*'
      dry_run: false
      force: false
      skip_version_probe: false
      domain_ref: main
      core_ref: main
    secrets:
      INDEX_REPO_TOKEN: ${{ secrets.INDEX_REPO_TOKEN }}
```

### Workflow Inputs

| Input | Default | Description |
| --- | --- | --- |
| `manifest_path` | `''` | Optional relative path to `eucli-cli.json` inside the caller repository |
| `index_repo` | `eucli-projects/eucli-cli-release` | Central CLI catalog repository (`owner/repo`) |
| `index_branch` | `main` | Target branch in `index_repo` |
| `index_file` | `catalog.json` | Catalog JSON file path inside `index_repo` |
| `artifacts_pattern` | `cli-*` | Glob pattern for artifacts uploaded by caller build jobs |
| `dry_run` | `false` | Run full packaging, offline verification, and index preview without mutating GitHub |
| `force` | `false` | Overwrite existing release assets and same-version index snapshot |
| `skip_version_probe` | `false` | Skip spawning host-platform executable to probe version |
| `domain_ref` | `main` | Git ref of `eucli-projects/eucli-cli-release-workflows` to execute |
| `core_ref` | `main` | Git ref of `eucli-projects/release-workflows` (Layer-1 core) to execute |

## Optional Local CLI Usage / 本地命令行使用

本地运行时，通过 `--core <dir>` 或环境变量 `RELEASE_CORE_DIR` 指定 `release-workflows` 核心目录（默认查找同级目录 `../release-workflows`）：

```bash
# Show all CLI flags
node bin/cli-release.mjs --help

# Dry-run packaging and offline verification using an artifacts directory
node bin/cli-release.mjs \
  --core ../release-workflows \
  --repo /path/to/your-cli-repo \
  --artifacts-dir /path/to/artifacts \
  --dry-run \
  --json

# Dry-run specifying explicit platform binaries without updating remote index
node bin/cli-release.mjs \
  --core ../release-workflows \
  --repo /path/to/your-cli-repo \
  --platform windows-x86_64=./dist/mycli.exe \
  --platform linux-x86_64=./dist/mycli-linux-x64 \
  --no-index \
  --dry-run
```

## Testing & Verification / 测试与验证

```bash
# Default: resolves ../release-workflows automatically
npm test

# Or specify Layer-1 core path explicitly
RELEASE_CORE_DIR=/path/to/release-workflows npm test

# Run fast local governance + unit verification (static gates + meta self-check + Node tests + Go .dev-tools tests)
go -C .dev-tools run ./cmd/run-actions --root .. verify-fast

# Run full local verification (or run `verify-all` to route to GitHub Actions CI)
go -C .dev-tools run ./cmd/run-actions --root .. verify-all-local
```

CI 还会使用冒烟夹具 [Smoke Fixture CLI](tests/fixtures/smoke-cli/README.md) 通过 `workflow_call`（`dry_run: true`）端到端验证 `.github/workflows/release-cli.yml`。

## Complete Directory / 完整总目录

### 1. Test Fixtures & Development Foundation ([Dev-Tools Index](.dev-tools/README.md))

| Module / Tool | Purpose | When to Read |
| --- | --- | --- |
| [Smoke Fixture CLI](tests/fixtures/smoke-cli/README.md) | Minimal fixture used by `ci.yml` for live `workflow_call` dry-run verification | Updating reusable workflow smoke coverage |
| [Shared Support Layer (`common/`)](.dev-tools/common/README.md) | Zero-dependency Go support: isolated sessions, process-tree cleanup, zero-pollution guards, testdata engine, CI routing, and preview primitives | Extending verification atoms or testdata topics |
| [Cross-Platform Action Runner (`run-actions`)](.dev-tools/cmd/run-actions/README.md) | Executes layered actions from `eucli-run.json` sequentially or with bounded parallelism and cycle protection | Maintaining composite verification entrypoints |
| [Cloud CI Router (`ci-route`)](.dev-tools/cmd/ci-route/README.md) | Routes heavy verifications (`verify-all` / `verify-instances`) to GitHub Actions CI (auto-archiving run logs on completion) with `*-local` fallbacks | Managing cloud CI routing or offline fallback |
| [Cloud CI Log Archive (`ci-logs`)](.dev-tools/cmd/ci-logs/README.md) | Incrementally archives the latest 100 cloud CI & release run logs, job/step timings, and summary index with self-ignoring `.gitignore` (`ci-logs-sync`) | Auditing CI bottlenecks, flakiness, and historical failures |
| [Test Data Generator (`eucli-testdata`)](.dev-tools/cmd/eucli-testdata/README.md) | Deterministic testdata-as-code generator with external directory injection and safe cleanup (recommended for daily dev & debugging) | Generating isolated fixture datasets |

### 2. Standalone Verification Atoms (Directly Invocable with Negative Proofs)

| Atom | Purpose | Scope |
| --- | --- | --- |
| [Static Doc Check (`verify-doc-check`)](.dev-tools/cmd/verify-doc-check/README.md) | Wraps stateless `edm` for strict doc health and 1-hop reachability | Dead links, stray docs, hop depth, dependency anchors, and isolated negative proofs |
| [Static Secret Scan (`verify-secret-scan`)](.dev-tools/cmd/verify-secret-scan/README.md) | Wraps `gitleaks` across working tree, staged changes, and full Git history with `--redact` | `.gitleaks.toml` default-rule inheritance and runtime synthetic secret proof |
| [Static Lint (`verify-static-lint`)](.dev-tools/cmd/verify-static-lint/README.md) | Runs `gofmt`, `go build`, `go vet`, and `golangci-lint` on `.dev-tools` | Go build, type, and broad lint baseline gate |
| [SSOT Version Baseline (`verify-ssot`)](.dev-tools/cmd/verify-ssot/README.md) | Generic baseline + template guidance checking cross-manifest version consistency | Root manifest parsing (`package.json`, etc.) and SSOT audit checklist |
| [Multi-Stack Lint Baseline (`verify-lint-baseline`)](.dev-tools/cmd/verify-lint-baseline/README.md) | Generic baseline + template guidance scanning Rust/TS/Python strict lint configs (`LINT-09/10/11`) | Recursive multi-stack strict lint baseline and customization checklist |
| [Timeout Anti-Pattern Baseline (`verify-timeout-baseline`)](.dev-tools/cmd/verify-timeout-baseline/README.md) | Generic baseline + template guidance scanning non-test Go and JS/TS sources for hardcoded timeout literals (`AP-01`) | Repo-wide JS/TS `AbortSignal.timeout` & Go timeout literal gate + checklist |
| [Test-System Meta Self-Check (`verify-test-system`)](.dev-tools/cmd/verify-test-system/README.md) | Audits test and governance invariants across the repository | Import isolation, `CI-01`/`CI-02`, `SIZE-01`, `TPL-01`, 1-hop docs, and repo hygiene |
| [Isolation & Process-Tree Check (`verify-isolation`)](.dev-tools/cmd/verify-isolation/README.md) | Verifies concurrent isolation, lock/port conflicts, precedence, grandchild cleanup, and zero pollution | Sandbox invariants with real probe binary |
| [Testdata Baseline & End-to-End Check (`verify-testdata`)](.dev-tools/cmd/verify-testdata/README.md) | Generic baseline + template guidance verifying `eucli-testdata` catalog, byte-determinism, non-destructive append, path guards, and cleanup | `--static` fast catalog check & notice in `verify-static`; full lifecycle sandbox check in `verify-instances-local` |
| [Reproducible Build Check (`verify-repro-build`)](.dev-tools/cmd/verify-repro-build/README.md) | Verifies byte-identical SHA-256 outputs across dual isolated build directories and caches | Go/generic build reproducibility and archive diffing |
| [Performance Benchmark Check (`verify-benchmark`)](.dev-tools/cmd/verify-benchmark/README.md) | Warmup + multi-sample median/P95 performance gate with baseline regression check | Absolute latency bounds and regression thresholds |

### 3. Tailored Repository Placeholders (Pure-Node CLI Release Domain)

| Placeholder | Scope | Handling |
| --- | --- | --- |
| [Functional Correctness (`verify-functional`)](.dev-tools/cmd/verify-functional/README.md) | Extended CLI manifest schema, 3-platform bundle packaging, and property/fuzz testing beyond `npm test` | Run for guidance; replace in place once extended checks land |
| [Security Policy (`verify-security-policy`)](.dev-tools/cmd/verify-security-policy/README.md) | Expanded negative corpus for `artifacts_pattern` glob safety, manifest path guards, and archive verification | Run for guidance; replace in place once expanded corpus lands |
| [Subprocess Safety (`verify-subprocess-safety`)](.dev-tools/cmd/verify-subprocess-safety/README.md) | Timeout, output-bound, and clean termination verification for `probeExecutableVersion` (`spawnSync`) invocations | Run for guidance; replace in place when hardening version-probe subprocess helpers |
