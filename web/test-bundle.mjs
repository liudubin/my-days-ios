// 在 Node 里给打包产物做冒烟测试：模块能否全部加载、React 各入口是否完整、组件能否跑一次 renderToString。
// 没有真实 DOM，所以只验证打包正确性；界面效果要在 WKWebView 里看。
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { bundleTs } from './bundle-ts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const work = mkdtempSync(join(tmpdir(), 'mydays-test-'));
let failed = 0;
const check = (label, ok) => {
  console.log((ok ? '  ✓ ' : '  ✗ ') + label);
  if (!ok) failed++;
};

function load(code) {
  const storage = { get: async () => null, set: async () => {}, onChange: () => () => {} };
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, performance, queueMicrotask, TextEncoder, TextDecoder,
    window: { fishpocket: { canUse: () => false, storage, calendar: {} } },
    navigator: { language: 'zh-CN' },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { hidden: false },
    matchMedia: () => ({ matches: false }),
  };
  vm.createContext(sandbox);
  // 把末尾的入口调用换成暴露 __require，由测试决定加载哪些模块。
  const patched = code.replace(/\n__require\("(web\/[^"]+)"\);\n/, '\nthis.__require = __require;\n');
  if (patched === code) throw new Error('没找到入口调用行，bundle 格式变了？');
  vm.runInContext(patched, sandbox, { filename: 'app.js' });
  return sandbox.__require;
}

try {
  // 0. 源码静态检查：用到的 React hook 必须都 import 了（漏一个运行时就是白屏，renderToString 测首帧测不出来）
  for (const file of ['app/App.jsx', 'app/saved.js']) {
    const src = readFileSync(join(root, file), 'utf8');
    const reactImport = (src.match(/import \{([^}]+)\} from 'react'/) || ['', ''])[1];
    const imported = new Set(reactImport.split(',').map((x) => x.trim()));
    // 只看真正的 React hook：排除本文件定义的（function useXxx）和从别的模块导入的
    const defined = new Set(src.match(/function (use[A-Z][A-Za-z]*)\b/g)?.map((m) => m.slice(9)) || []);
    const otherImports = new Set([...src.matchAll(/import \{([^}]+)\} from '(?!react')[^']+'/g)].flatMap((m) => m[1].split(',').map((x) => x.trim())));
    const used = new Set([...(src.match(/\buse[A-Z][A-Za-z]*\b/g) || [])].filter((n) => !defined.has(n) && !otherImports.has(n)));
    const missing = [...used].filter((name) => !imported.has(name));
    check(`${file}: 用到的 hook 都已 import${missing.length ? '（缺 ' + missing.join(', ') + '）' : ''}`, missing.length === 0);
  }
  // 1. 正式入口的 bundle
  const out = join(work, 'www');
  const result = bundleTs({ here, root, entry: 'web/entry.jsx', outDir: out });
  console.log(`模块 ${result.modules.length} 个：${result.modules.join(', ')}`);
  check('模块数 = 11（react 4 + scheduler + 5 个源码文件 + entry）', result.modules.length === 11);

  const code = readFileSync(join(out, 'app.js'), 'utf8');
  new vm.Script(code, { filename: 'app.js' });
  check('app.js 语法合法', true);
  check('app.css 非空且含 .page', /\.page\s*\{/.test(readFileSync(join(out, 'app.css'), 'utf8')));

  const require_ = load(code);
  const react = require_('react');
  check('react: useState/useEffect/useMemo/useRef/useCallback', ['useState', 'useEffect', 'useMemo', 'useRef', 'useCallback'].every((k) => typeof react[k] === 'function'));
  const rt = require_('react/jsx-runtime');
  check('react/jsx-runtime: jsx/jsxs/Fragment', typeof rt.jsx === 'function' && typeof rt.jsxs === 'function' && rt.Fragment);
  const element = rt.jsx('div', {}, null);
  check('jsx-runtime 产出的 element 来自同一份 React（$$typeof = react.element）', element && element.$$typeof === Symbol.for('react.element') && element.type === 'div');
  check('react-dom 与 react 都是 18.3.1（dom 的版本串带 -next 后缀是 React 18.3.1 的官方现象）', require_('react-dom').version.startsWith('18.3.1') && react.version === '18.3.1');
  check('react-dom: flushSync', typeof require_('react-dom').flushSync === 'function');
  check('react-dom/client: createRoot', typeof require_('react-dom/client').createRoot === 'function');
  const i18n = require_('app/i18n.js');
  check('app/i18n.js: locale + strings', typeof i18n.locale === 'string' && typeof i18n.t.add === 'string' && typeof i18n.unit === 'function');
  check('app/saved.js: useSaved', typeof require_('app/saved.js').useSaved === 'function');
  const snd = require_('app/sound.js');
  check('app/sound.js: play + sound', typeof snd.play === 'function' && typeof snd.sound.on === 'boolean');
  check('app/style.css 被接成空模块', JSON.stringify(require_('app/style.css')) === '{}');
  const App = require_('app/App.jsx').default;
  check('app/App.jsx: default export 是组件', typeof App === 'function');

  // 2. 用 renderToString 跑一遍 App（首帧 ready=false 返回 null，但组件函数与 hooks 会真正执行）
  const testEntry = join(here, 'test-entry.jsx');
  writeFileSync(testEntry, `import { renderToString } from 'react-dom/server.browser';
import { createElement } from 'react';
import App from '../app/App.jsx';
export const html = renderToString(createElement(App));
`);
  const out2 = join(work, 'www2');
  bundleTs({ here, root, entry: 'web/test-entry.jsx', outDir: out2 });
  const html = load(readFileSync(join(out2, 'app.js'), 'utf8'))('web/test-entry.jsx').html;
  check('renderToString(<App/>) 执行无异常（首帧 ready=false → ""）', html === '');
} catch (error) {
  console.error('  ✗ 测试抛错：', error && error.message);
  if (error && error.stack) console.error(error.stack.split('\n').slice(0, 6).join('\n'));
  failed++;
} finally {
  rmSync(join(here, 'test-entry.jsx'), { force: true });
  rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);
