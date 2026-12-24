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

## Testing / 测试

```bash
# Default: resolves ../release-workflows automatically
npm test

# Or specify Layer-1 core path explicitly
RELEASE_CORE_DIR=/path/to/release-workflows npm test
```

CI 还会使用冒烟夹具 [Smoke Fixture CLI](tests/fixtures/smoke-cli/README.md) 通过 `workflow_call`（`dry_run: true`）端到端验证 `.github/workflows/release-cli.yml`。
