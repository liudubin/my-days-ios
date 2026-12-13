// 没有 esbuild 时的打包路径：用 TypeScript 的 transpileModule 把 ESM+JSX 转成 CommonJS，
// 再用一个极小的 CommonJS 打包器把 react / react-dom / scheduler 和 Mini App 源码拼成一个 IIFE。
// 不压缩（react 系本身就是 .min 文件），产物约 200 KB，本地 WKWebView 加载无感。
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

const REACT_VERSION = '18.3.1';

// 裸包名 → node_modules 里的生产版 CJS 文件（路径相对 web/node_modules）
const BARE = {
  react: 'react/cjs/react.production.min.js',
  'react/jsx-runtime': 'react/cjs/react-jsx-runtime.production.min.js',
  'react-dom': 'react-dom/cjs/react-dom.production.min.js',
  // React 18 的 react-dom/client.js 只是转手 createRoot/hydrateRoot，这里直接给生产分支。
  'react-dom/client': null,
  // 只有测试脚本用到（renderToString 冒烟渲染），正式 bundle 不会包含。browser 版只依赖 react，不带 Node 内置模块。
  'react-dom/server.browser': 'react-dom/cjs/react-dom-server-legacy.browser.production.min.js',
  scheduler: 'scheduler/cjs/scheduler.production.min.js',
};

const REACT_DOM_CLIENT = `var m = require("react-dom");
exports.createRoot = m.createRoot;
exports.hydrateRoot = m.hydrateRoot;
`;

function loadTypeScript(here) {
  const req = createRequire(join(here, 'package.json'));
  const candidates = [
    join(here, 'node_modules', 'typescript'),
    '/opt/dsh/nodejs-project/node_modules/typescript', // DSH 自带
  ];
  for (const candidate of candidates) {
    try {
      return req(candidate);
    } catch {}
  }
  try {
    return req('typescript');
  } catch {
    throw new Error('找不到 typescript。请在 web/ 目录运行 `npm install`，或安装 esbuild 后重新运行。');
  }
}

function transpile(ts, file) {
  const source = readFileSync(file, 'utf8');
  const result = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      allowJs: true,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true,
    },
  });
  const errors = (result.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    const text = errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n  ');
    throw new Error(`转译失败 ${file}:\n  ${text}`);
  }
  return result.outputText;
}

// 只认 require("字面量")，minified 代码里字符串形式的 "require(" 不会被误当依赖。
const REQUIRE = /\brequire\(\s*["']([^"']+)["']\s*\)/g;

export function bundleTs({ here, root, entry, outDir }) {
  const ts = loadTypeScript(here);
  const modules = new Map(); // id -> { code } | { css }
  const order = [];

  function resolveId(spec, fromId) {
    if (spec.startsWith('.')) {
      const id = posix.normalize(posix.join(posix.dirname(fromId), spec));
      if (id.startsWith('..')) throw new Error(`依赖越出工程目录：${fromId} → ${spec}`);
      return id;
    }
    if (spec in BARE) return spec;
    throw new Error(`没有登记的依赖 "${spec}"（来自 ${fromId}）`);
  }

  function visit(id) {
    if (modules.has(id)) return;
    const record = {};
    modules.set(id, record);
    order.push(id);

    if (id in BARE) {
      record.code = BARE[id] ? readFileSync(join(here, 'node_modules', BARE[id]), 'utf8') : REACT_DOM_CLIENT;
    } else {
      const file = join(root, id);
      if (id.endsWith('.css')) {
        record.css = readFileSync(file, 'utf8');
        record.code = 'module.exports = {};';
      } else {
        record.code = transpile(ts, file);
      }
    }
    // 把 require("./x") 这类相对引用改写成模块表里的 id，运行时就不必再做路径解析。
    record.code = record.code.replace(REQUIRE, (_, spec) => `require(${JSON.stringify(resolveId(spec, id))})`);
    for (const match of record.code.matchAll(REQUIRE)) visit(match[1]);
  }

  visit(entry);

  // 入口放最后，其余按发现顺序；CSS 按发现顺序拼成一个文件。
  const ids = order.filter((id) => id !== entry).concat([entry]);
  const css = ids.map((id) => modules.get(id).css).filter(Boolean).join('\n');
  const parts = ids.map((id) => `${JSON.stringify(id)}: function (module, exports, require) {\n${modules.get(id).code}\n}`);

  const js = [
    '// 由 web/bundle-ts.mjs 生成：React ' + REACT_VERSION + ' + Mini App，单文件离线 bundle。',
    '(function (process) {',
    'var __modules = {',
    parts.join(',\n'),
    '};',
    'var __cache = {};',
    'function __require(id) {',
    '  var cached = __cache[id];',
    '  if (cached) return cached.exports;',
    '  var factory = __modules[id];',
    '  if (!factory) throw new Error("module not found: " + id);',
    '  var module = __cache[id] = { exports: {} };',
    '  factory(module, module.exports, __require);',
    '  return module.exports;',
    '}',
    `__require(${JSON.stringify(entry)});`,
    '})({ env: { NODE_ENV: "production" } });',
    '',
  ].join('\n');

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'app.js'), js);
  if (css) writeFileSync(join(outDir, 'app.css'), css);
  return { modules: ids, jsBytes: js.length, cssBytes: css.length };
}
