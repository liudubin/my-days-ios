#!/usr/bin/env node
// 把 Mini App（../app/ 里的 App.jsx 等）和 React 打成一个离线 bundle，放进 MyDays/www/。
//
//   node build.mjs            打包 + 复制 index.html / fishpocket.js / shell.css
//   node build.mjs --dev      带 sourcemap，方便在 Safari 开发工具里看（仅 esbuild 路径）
//   node build.mjs --copy-only  跳过打包，只复制静态文件
//
// 两条打包路径，自动选择：
//   A. esbuild（快、会压缩）——需要能运行的 esbuild：`npm install` 装上即可。
//   B. TypeScript 转译 + 内置打包器（见 bundle-ts.mjs）——esbuild 跑不起来时的后备，
//      只要能 require 到 typescript 就行（web/node_modules 或 DSH 自带的都算）。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleTs } from './bundle-ts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const out = join(root, 'MyDays', 'www');
const dev = process.argv.includes('--dev');
const copyOnly = process.argv.includes('--copy-only');

const STATIC = ['index.html', 'fishpocket.js', 'shell.css'];
function copyStatic() {
  for (const name of STATIC) copyFileSync(join(here, name), join(out, name));
}

if (copyOnly) {
  copyStatic();
  console.log('✓ 已复制静态文件到 ' + out);
  process.exit(0);
}

mkdirSync(out, { recursive: true });

// ---------- A. esbuild ----------
function findEsbuild() {
  const platforms = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'win32-x64'];
  const candidates = [
    join(here, 'node_modules', '.bin', 'esbuild'),
    join(here, 'node_modules', 'esbuild', 'bin', 'esbuild'),
    ...platforms.map((p) => join(here, 'node_modules', '@esbuild', p, 'bin', 'esbuild')),
  ];
  for (const candidate of candidates) {
    const file = process.platform === 'win32' && !candidate.endsWith('.exe') ? `${candidate}.exe` : candidate;
    if (existsSync(file)) return file;
  }
  return null;
}

function runEsbuild() {
  const esbuild = findEsbuild();
  if (!esbuild) return false;
  // 先探一下能不能真的跑起来（有的沙箱不允许执行第三方二进制）。
  try {
    execFileSync(esbuild, ['--version'], { stdio: 'ignore' });
  } catch {
    return false;
  }
  const args = [
    join(here, 'entry.jsx'),
    '--bundle',
    '--format=iife',
    '--jsx=automatic',
    '--define:process.env.NODE_ENV="production"',
    // 不写 ios17 之类的具体版本：es2020 在 iOS 17 的 WKWebView 里全支持，也不挑 esbuild 版本
    '--target=es2020',
    `--outdir=${out}`,
    '--entry-names=app',
    '--legal-comments=eof',
    '--log-level=warning',
    dev ? '--sourcemap' : '--minify',
  ];
  console.log('$ ' + [esbuild, ...args].join(' '));
  // app/ 在 web/ 的上一级，esbuild 从导入文件所在目录向上找 node_modules 找不到 web/node_modules，
  // 用 NODE_PATH 把它加进解析路径（esbuild 认这个变量）。
  execFileSync(esbuild, args, {
    stdio: 'inherit',
    cwd: here,
    env: { ...process.env, NODE_PATH: join(here, 'node_modules') },
  });
  return true;
}

// ---------- B. TypeScript + 内置打包器 ----------
function runTypeScript() {
  const result = bundleTs({ here, root, entry: 'web/entry.jsx', outDir: out });
  console.log(`✓ TypeScript 路径打包完成：${result.modules.length} 个模块，app.js ${(result.jsBytes / 1024).toFixed(1)} KB，app.css ${(result.cssBytes / 1024).toFixed(1)} KB`);
}

// ---------- main ----------
const started = Date.now();
let used;
try {
  used = runEsbuild() ? 'esbuild' : (runTypeScript(), 'typescript');
} catch (error) {
  console.error('\n打包失败：' + error.message);
  process.exit(1);
}
copyStatic();
console.log(`✓ [${used}] 已写入 ${out}（${Date.now() - started} ms）`);
