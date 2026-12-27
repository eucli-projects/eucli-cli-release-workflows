import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CANONICAL_PLATFORM_ARTIFACTS,
  DEFAULT_CLI_INDEX_BRANCH,
  DEFAULT_CLI_INDEX_FILE,
  DEFAULT_CLI_INDEX_REPO,
  buildCliEntryTemplates,
  createCliChannel,
  matchCanonicalPlatformArtifacts,
  runCliRelease,
} from '../lib/cli.mjs';
import { loadReleaseCore, resolveCoreDir } from '../lib/load-core.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_BIN = path.join(REPO_ROOT, 'bin', 'cli-release.mjs');
const core = await loadReleaseCore();
const cli = createCliChannel(core);

function makeSampleCliRepo(dir) {
  fs.writeFileSync(path.join(dir, 'Cargo.toml'), '[package]\nname = "demo"\nversion = "0.2.3"\n');
  fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n');
  fs.writeFileSync(
    path.join(dir, 'eucli-cli.json'),
    JSON.stringify({
      id: 'demo-cli',
      name: 'demo-cli',
      description: 'Demo CLI tool',
      versionSource: 'Cargo.toml',
      package: {
        windowsExecutable: 'demo.exe',
        linuxExecutable: 'demo',
        include: ['README.md'],
      },
      verify: {
        skipVersionProbe: true,
      },
    }),
  );
}

test('loadReleaseCore resolves core dir and rejects missing entrypoints', async () => {
  const resolved = resolveCoreDir();
  assert.ok(fs.existsSync(path.join(resolved, 'lib', 'index.mjs')));
  assert.equal(typeof core.publishRelease, 'function');
  assert.equal(typeof core.GitHubApiClient, 'function');

  const bogusDir = path.join(os.tmpdir(), `non-existent-core-${Date.now()}`);
  await assert.rejects(() => loadReleaseCore(bogusDir), /找不到 Layer-1 发布核心入口文件/);
});

test('parsePlatformName normalizes aliases and rejects unknown platforms', () => {
  assert.equal(cli.parsePlatformName('windows-x64'), 'windows-x86_64');
  assert.equal(cli.parsePlatformName('linux-amd64'), 'linux-x86_64');
  assert.equal(cli.parsePlatformName('linux-arm64'), 'linux-aarch64');
  assert.throws(() => cli.parsePlatformName('darwin-arm64'), /不支持的目标平台/);
});

test('parseCliManifest enforces strict whitelist, executable rules, and include uniqueness', () => {
  assert.throws(
    () =>
      cli.parseCliManifest({
        id: 'demo',
        description: 'd',
        versionSource: 'Cargo.toml',
        package: { windowsExecutable: 'demo.exe' },
        unknownField: true,
      }),
    /不支持的字段/,
  );
  assert.throws(
    () =>
      cli.parseCliManifest({
        id: 'demo',
        description: 'd',
        versionSource: 'Cargo.toml',
        package: { windowsExecutable: 'bin/demo.exe' },
      }),
    /单段文件名/,
  );
  assert.throws(
    () =>
      cli.parseCliManifest({
        id: 'demo',
        description: 'd',
        versionSource: 'Cargo.toml',
        package: { windowsExecutable: 'demo' },
      }),
    /必须以 \.exe 结尾/,
  );
  assert.throws(
    () =>
      cli.parseCliManifest({
        id: 'demo',
        description: 'd',
        versionSource: 'Cargo.toml',
        package: { linuxExecutable: 'demo.exe' },
      }),
    /不允许以 \.exe 结尾/,
  );
  assert.throws(
    () =>
      cli.parseCliManifest({
        id: 'demo',
        description: 'd',
        versionSource: 'Cargo.toml',
        package: { linuxExecutable: 'demo', include: ['README.md', 'readme.md'] },
      }),
    /重复路径/,
  );
});

test('packCliBundle and verifyCliBundle handle 3 platforms, checksum tamper, and artifact discovery', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eucli-cli-pack-'));
  try {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    makeSampleCliRepo(repo);

    const artifacts = path.join(dir, 'artifacts');
    fs.mkdirSync(path.join(artifacts, 'cli-windows-x86_64'), { recursive: true });
    fs.mkdirSync(path.join(artifacts, 'cli-linux-x86_64'), { recursive: true });
    fs.mkdirSync(path.join(artifacts, 'cli-linux-aarch64'), { recursive: true });
    fs.writeFileSync(path.join(artifacts, 'cli-windows-x86_64', 'demo.exe'), 'MZ-win');
    fs.writeFileSync(path.join(artifacts, 'cli-linux-x86_64', 'demo'), '\x7fELF-x64');
    fs.writeFileSync(path.join(artifacts, 'cli-linux-aarch64', 'demo'), '\x7fELF-arm64');

    const { facts } = cli.loadCliManifest(repo);
    const inputs = cli.discoverPlatformInputsFromDir(artifacts);
    assert.equal(inputs.length, 3);

    const outDir = path.join(dir, 'bundle');
    const packed = cli.packCliBundle(repo, facts, inputs, outDir);
    assert.equal(packed.platforms.length, 3);
    assert.equal(packed.orderedAssetPaths.length, 7);
    assert.equal(packed.platforms[0].archive.fileName, 'demo-cli-v0.2.3-windows-x86_64.zip');
    assert.equal(packed.platforms[1].archive.fileName, 'demo-cli-v0.2.3-linux-x86_64.tar.gz');
    assert.equal(packed.platforms[2].executable.fileName, 'demo-linux-aarch64');

    const verified = cli.verifyCliBundle(repo, facts, outDir);
    assert.equal(verified.checks.length, 4);
    assert.ok(verified.checks.every((c) => c.ok));

    const { entryTemplate, historyEntryTemplate } = buildCliEntryTemplates(facts);
    assert.equal(entryTemplate.name, 'demo-cli v{{version}}');
    assert.deepEqual(Object.keys(historyEntryTemplate), ['version', 'tag', 'updatedAt', 'assets']);

    // Tamper standalone binary -> must fail offline verification.
    fs.writeFileSync(packed.platforms[0].executable.path, 'MZ-tampered');
    assert.throws(() => cli.verifyCliBundle(repo, facts, outDir), /内容不一致/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runCliRelease previews catalog.json tools + slim versions history in dry-run mode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eucli-cli-run-'));
  try {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    makeSampleCliRepo(repo);

    const artifacts = path.join(dir, 'artifacts');
    fs.mkdirSync(path.join(artifacts, 'cli-windows-x86_64'), { recursive: true });
    fs.mkdirSync(path.join(artifacts, 'cli-linux-x86_64'), { recursive: true });
    fs.writeFileSync(path.join(artifacts, 'cli-windows-x86_64', 'demo.exe'), 'MZ-win');
    fs.writeFileSync(path.join(artifacts, 'cli-linux-x86_64', 'demo'), '\x7fELF-x64');

    const existingCatalog = {
      schemaVersion: 1,
      generatedAt: '2026-01-01T00:00:00Z',
      tools: [
        {
          id: 'demo-cli',
          name: 'demo-cli v0.1.0',
          version: '0.1.0',
          tag: 'demo-cli-v0.1.0',
          description: 'Demo CLI tool',
          updatedAt: '2026-01-01T00:00:00Z',
          assets: [],
          versions: [
            {
              version: '0.1.0',
              tag: 'demo-cli-v0.1.0',
              updatedAt: '2026-01-01T00:00:00Z',
              assets: [],
            },
          ],
        },
      ],
    };

    const mockApiClient = {
      async getRepoFile(repoSlug, filePath, branch) {
        assert.equal(repoSlug, DEFAULT_CLI_INDEX_REPO);
        assert.equal(filePath, DEFAULT_CLI_INDEX_FILE);
        assert.equal(branch, DEFAULT_CLI_INDEX_BRANCH);
        return { sha: 'deadbeef', content: JSON.stringify(existingCatalog) };
      },
    };

    const result = await runCliRelease(
      {
        repoDir: repo,
        releaseRepo: 'eucli-projects/demo-cli',
        artifactsDir: artifacts,
        dryRun: true,
        skipVersionProbe: true,
      },
      mockApiClient,
      core,
    );

    assert.equal(result.channel, 'cli');
    assert.equal(result.dryRun, true);
    assert.equal(result.id, 'demo-cli');
    assert.equal(result.version, '0.2.3');
    assert.equal(result.tag, 'demo-cli-v0.2.3');
    assert.deepEqual(result.platforms, ['windows-x86_64', 'linux-x86_64']);
    assert.equal(result.assets.length, 5);
    assert.equal(result.indexRepo, DEFAULT_CLI_INDEX_REPO);
    assert.equal(result.indexPath, DEFAULT_CLI_INDEX_FILE);
    assert.equal(result.versionPolicy.status, 'ok');
    assert.equal(result.versionPolicy.publishedVersion, '0.1.0');
    assert.equal(result.entry.id, 'demo-cli');
    assert.equal(result.entry.name, 'demo-cli v0.2.3');
    assert.equal(result.entry.version, '0.2.3');
    assert.equal(result.entry.tag, 'demo-cli-v0.2.3');
    assert.equal(result.entry.assets.length, 5);
    assert.deepEqual(Object.keys(result.historyEntry), [
      'version',
      'tag',
      'updatedAt',
      'assets',
    ]);
    assert.equal(result.historyEntry.version, '0.2.3');
    assert.equal(result.historyEntry.assets.length, 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bin/cli-release.mjs supports --help without requiring core dir', () => {
  const res = spawnSync(process.execPath, [CLI_BIN, '--help'], {
    encoding: 'utf8',
    env: { ...process.env, RELEASE_CORE_DIR: '' },
    cwd: os.tmpdir(),
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Usage:/);
  assert.match(res.stdout, /--core <dir>/);
  assert.match(res.stdout, /--platform <plat>=<path>/);
});

test('bin/cli-release.mjs executes dry-run with --core and --no-index on smoke fixture', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eucli-cli-bin-'));
  try {
    const winBin = path.join(dir, 'smoke-cli.exe');
    const linuxBin = path.join(dir, 'smoke-cli');
    fs.writeFileSync(winBin, 'MZ-smoke-win');
    fs.writeFileSync(linuxBin, '\x7fELF-smoke-linux');

    const res = spawnSync(
      process.execPath,
      [
        CLI_BIN,
        '--core',
        resolveCoreDir(),
        '--repo',
        REPO_ROOT,
        '--release-repo',
        'eucli-projects/eucli-cli-release-workflows',
        '--manifest',
        'tests/fixtures/smoke-cli/eucli-cli.json',
        '--platform',
        `windows-x86_64=${winBin}`,
        '--platform',
        `linux-x86_64=${linuxBin}`,
        '--skip-version-probe',
        '--no-index',
        '--dry-run',
        '--json',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.channel, 'cli');
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.id, 'smoke-fixture-cli');
    assert.equal(parsed.version, '0.1.0');
    assert.deepEqual(parsed.platforms, ['windows-x86_64', 'linux-x86_64']);
    assert.equal(parsed.assets.length, 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bin/cli-release.mjs fails fast on invalid --platform format', () => {
  const res = spawnSync(process.execPath, [CLI_BIN, '--platform', 'invalid-no-equals'], {
    encoding: 'utf8',
  });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /VALIDATION_ERROR/);
});

test('matchCanonicalPlatformArtifacts matches exact, wildcard, and rejects invalid patterns', () => {
  assert.deepEqual(
    CANONICAL_PLATFORM_ARTIFACTS.map((item) => item.artifactName),
    ['cli-windows-x86_64', 'cli-linux-x86_64', 'cli-linux-aarch64'],
  );

  assert.deepEqual(
    matchCanonicalPlatformArtifacts('cli-*', core).map((item) => item.platform),
    ['windows-x86_64', 'linux-x86_64', 'linux-aarch64'],
  );
  assert.deepEqual(
    cli.matchCanonicalPlatformArtifacts('cli-windows-x86_64').map((item) => item.platform),
    ['windows-x86_64'],
  );
  assert.deepEqual(
    matchCanonicalPlatformArtifacts('  cli-linux-*  ', core).map((item) => item.platform),
    ['linux-x86_64', 'linux-aarch64'],
  );
  assert.deepEqual(
    matchCanonicalPlatformArtifacts('cli-*-x86_64', core).map((item) => item.platform),
    ['windows-x86_64', 'linux-x86_64'],
  );
  assert.deepEqual(
    matchCanonicalPlatformArtifacts('cli-windows-x??_64', core).map((item) => item.platform),
    ['windows-x86_64'],
  );

  // Regex metacharacters must be treated literally, never as regex syntax.
  assert.throws(() => matchCanonicalPlatformArtifacts('cli-windows-x86_64.', core), /未匹配任何标准 CLI 平台产物名/);
  assert.throws(() => matchCanonicalPlatformArtifacts('cli-(windows|linux)-x86_64', core), /未匹配任何标准 CLI 平台产物名/);
  assert.throws(() => matchCanonicalPlatformArtifacts('server-*', core), /未匹配任何标准 CLI 平台产物名/);
  assert.throws(() => matchCanonicalPlatformArtifacts('', core), /非空字符串/);
  assert.throws(() => matchCanonicalPlatformArtifacts('   ', core), /非空字符串/);
});

test('runCliRelease handles single-platform Windows-only CLI artifacts directory', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eucli-cli-single-'));
  try {
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'version.json'), JSON.stringify({ version: '0.2.6' }));
    fs.writeFileSync(
      path.join(repo, 'eucli-cli.json'),
      JSON.stringify({
        id: 'demo-win-cli',
        name: 'Demo Windows CLI',
        description: 'Single-platform Windows CLI',
        versionSource: 'version.json',
        package: {
          windowsExecutable: 'demo-win.exe',
        },
        verify: {
          skipVersionProbe: true,
        },
      }),
    );

    const artifacts = path.join(dir, 'artifacts');
    fs.mkdirSync(path.join(artifacts, 'cli-windows-x86_64'), { recursive: true });
    fs.writeFileSync(path.join(artifacts, 'cli-windows-x86_64', 'demo-win.exe'), 'MZ-demo-win');

    const result = await runCliRelease(
      {
        repoDir: repo,
        releaseRepo: 'eucli-projects/demo-win-cli',
        artifactsDir: artifacts,
        dryRun: true,
        noIndex: true,
        skipVersionProbe: true,
      },
      {},
      core,
    );

    assert.equal(result.id, 'demo-win-cli');
    assert.equal(result.version, '0.2.6');
    assert.deepEqual(result.platforms, ['windows-x86_64']);
    assert.equal(result.assets.length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
