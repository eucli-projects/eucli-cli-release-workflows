#!/usr/bin/env node
/**
 * Thin CLI entrypoint for `@eucli-projects/eucli-cli-release-workflows`.
 * Works identically inside GitHub Actions reusable workflows and optional local runs.
 */
import { runCliRelease } from '../lib/cli.mjs';
import { loadReleaseCore } from '../lib/load-core.mjs';

class CliArgError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.code = 'VALIDATION_ERROR';
  }
}

function printUsage() {
  console.log(`Usage:
  node bin/cli-release.mjs [options]

Options:
  --core <dir>                Path to Layer-1 eucli-projects/release-workflows directory
                              (fallback: $RELEASE_CORE_DIR or ../release-workflows)
  --repo <dir>                Source CLI repository directory (default: .)
  --release-repo <slug>       Override GitHub release repository (owner/repo)
  --manifest <path>           Relative or absolute path to eucli-cli.json
  --artifacts-dir <dir>       Directory with cli-<platform> subdirectories
  --platform <plat>=<path>    Explicit platform input (repeatable; windows-x86_64 | linux-x86_64 | linux-aarch64)
  --index-repo <slug>         Override catalog index repository (default: eucli-projects/eucli-cli-release)
  --index-branch <name>       Override catalog index branch (default: main)
  --index-file <path>         Override catalog index file path (default: catalog.json)
  --skip-version-probe        Skip spawning host-platform executable to probe version
  --no-index                  Skip catalog index preflight and update
  --dry-run                   Pack, verify, and preview catalog update without mutating GitHub
  --force                     Overwrite existing release assets & same-version catalog snapshot
  --json                      Print machine-readable JSON result
  -h, --help                  Show this help message`);
}

function takeValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val.startsWith('--')) {
    throw new CliArgError(`参数 ${flag} 缺少值`);
  }
  return val;
}

export function parseFlags(argv) {
  const opts = {
    coreDir: '',
    repoDir: '.',
    releaseRepo: '',
    manifestPath: '',
    artifactsDir: '',
    platforms: [],
    indexRepo: '',
    indexBranch: '',
    indexFile: '',
    skipVersionProbe: false,
    noIndex: false,
    dryRun: false,
    force: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '--core':
        opts.coreDir = takeValue(argv, ++i, '--core');
        break;
      case '--repo':
        opts.repoDir = takeValue(argv, ++i, '--repo');
        break;
      case '--release-repo':
        opts.releaseRepo = takeValue(argv, ++i, '--release-repo');
        break;
      case '--manifest':
        opts.manifestPath = takeValue(argv, ++i, '--manifest');
        break;
      case '--artifacts-dir':
        opts.artifactsDir = takeValue(argv, ++i, '--artifacts-dir');
        break;
      case '--platform': {
        const pair = takeValue(argv, ++i, '--platform');
        const eq = pair.indexOf('=');
        if (eq <= 0 || eq === pair.length - 1) {
          throw new CliArgError(`--platform 格式无效（期望 <platform>=<path>）：${pair}`);
        }
        opts.platforms.push({
          platform: pair.slice(0, eq),
          inputPath: pair.slice(eq + 1),
        });
        break;
      }
      case '--index-repo':
        opts.indexRepo = takeValue(argv, ++i, '--index-repo');
        break;
      case '--index-branch':
        opts.indexBranch = takeValue(argv, ++i, '--index-branch');
        break;
      case '--index-file':
        opts.indexFile = takeValue(argv, ++i, '--index-file');
        break;
      case '--skip-version-probe':
        opts.skipVersionProbe = true;
        break;
      case '--no-index':
        opts.noIndex = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--force':
        opts.force = true;
        break;
      case '--json':
        opts.json = true;
        break;
      default:
        throw new CliArgError(`未知参数：${arg}`);
    }
  }
  return opts;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    printUsage();
    return;
  }

  const opts = parseFlags(argv);
  if (opts.help) {
    printUsage();
    return;
  }

  const core = await loadReleaseCore(opts.coreDir);
  const apiClient = new core.GitHubApiClient();
  const result = await runCliRelease(opts, apiClient, core);

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const mode = result.dryRun ? 'DRY-RUN' : 'LIVE';
    console.log(
      `[${mode}] ${result.channel} ${result.id} v${result.version} (${result.tag}) -> ${result.releaseRepo}` +
        (result.indexRepo
          ? ` | index: ${result.indexRepo}/${result.indexPath} (${result.versionPolicy?.status})`
          : ''),
    );
  }
}

main().catch((err) => {
  const code = err?.code ? `[${err.code}] ` : '';
  console.error(`ERROR: ${code}${err?.message || String(err)}`);
  process.exit(1);
});
