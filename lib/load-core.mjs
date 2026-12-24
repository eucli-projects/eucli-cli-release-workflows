import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Resolve the Layer-1 `release-workflows` core directory using explicit override,
 * `RELEASE_CORE_DIR`, or the default sibling `../release-workflows` directory.
 */
export function resolveCoreDir(coreDir = '') {
  const candidate =
    (typeof coreDir === 'string' && coreDir.trim()) ||
    (process.env.RELEASE_CORE_DIR && process.env.RELEASE_CORE_DIR.trim()) ||
    path.resolve(REPO_ROOT, '..', 'release-workflows');
  return path.resolve(candidate);
}

/**
 * Dynamically load the Layer-1 `eucli-projects/release-workflows` pure core API.
 * Uses `pathToFileURL` for cross-platform (including Windows drive letter) ESM imports.
 */
export async function loadReleaseCore(coreDir = '') {
  const resolvedDir = resolveCoreDir(coreDir);
  const entryPath = path.join(resolvedDir, 'lib', 'index.mjs');
  if (!fs.existsSync(entryPath) || !fs.statSync(entryPath).isFile()) {
    throw new Error(
      `找不到 Layer-1 发布核心入口文件：${entryPath}。请通过 --core <dir> 或环境变量 RELEASE_CORE_DIR 指定 eucli-projects/release-workflows 仓库目录。`,
    );
  }
  return import(pathToFileURL(entryPath).href);
}
