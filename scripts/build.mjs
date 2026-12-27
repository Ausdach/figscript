import { build } from 'esbuild';
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const define = { VERSION: JSON.stringify(version) };
const common = { bundle: true, minify: true, define, logLevel: 'warning', target: 'es2022', legalComments: 'none' };
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');

const inline = async (entry, o) => (await build({ ...common, entryPoints: [entry], write: false, ...o })).outputFiles[0].text;
// "</script" inside a script element would end it early.
const safe = (js) => js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

const browser = await inline('src/app/browser.ts', { format: 'iife', globalName: 'figscript', platform: 'browser' });
const viewJs = await inline('src/app/view.ts', { format: 'esm', platform: 'browser' });
const view = readFileSync('src/app/view.html', 'utf8').replace('/*VIEW*/', () => safe(viewJs));
const examples = Object.fromEntries(readdirSync('examples').filter((f) => f.endsWith('.fig')).sort().map((f) => [f.slice(0, -4), readFileSync(`examples/${f}`, 'utf8')]));
const quick = readFileSync('src/app/quick.md', 'utf8');
const playground = readFileSync('src/app/playground.html', 'utf8')
  .replace('/*EXAMPLES*/{}', () => JSON.stringify(examples).replace(/</g, '\\u003c'))
  .replace('/*QUICK*/""', () => JSON.stringify(quick).replace(/</g, '\\u003c'));

const embed = {
  name: 'embed',
  setup(b) {
    const text = { 'virtual:browser': browser, 'virtual:view': view };
    b.onResolve({ filter: /^virtual:/ }, (a) => ({ path: a.path, namespace: 'embed' }));
    b.onLoad({ filter: /.*/, namespace: 'embed' }, (a) => ({ contents: text[a.path], loader: 'text' }));
    b.onLoad({ filter: /playground\.html$/ }, () => ({ contents: playground, loader: 'text' }));
  },
};

writeFileSync('dist/figscript.min.js', browser);
mkdirSync('dist/pages', { recursive: true });
writeFileSync('dist/pages/index.html', playground);
writeFileSync('dist/pages/figscript.min.js', browser);
await build({ ...common, entryPoints: ['src/app/worker.ts'], format: 'esm', platform: 'browser', conditions: ['workerd', 'browser', 'import'], outfile: 'dist/worker.mjs', plugins: [embed], loader: { '.md': 'text' } });
await build({ ...common, minify: false, entryPoints: ['src/core/index.ts'], format: 'esm', platform: 'neutral', outfile: 'dist/figscript.mjs' });
await build({ ...common, minify: false, entryPoints: ['src/core/index.ts'], format: 'cjs', platform: 'neutral', outfile: 'dist/figscript.cjs' });
const inputs = Object.keys((await build({ ...common, entryPoints: ['src/app/view.ts'], format: 'esm', write: false, metafile: true })).metafile.inputs);
for (const n of ['cli', 'mcp']) {
  const r = await build({
    metafile: true,
    ...common, entryPoints: [`src/app/${n}.ts`], format: 'esm', platform: 'node', target: 'node20', outfile: `dist/${n}.mjs`, plugins: [embed], loader: { '.md': 'text' },
    banner: { js: `#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
  });
  inputs.push(...Object.keys(r.metafile.inputs));
  chmodSync(`dist/${n}.mjs`, 0o755);
}

// License texts of the packages that end up inside dist/mcp.mjs.
const used = [...new Set(inputs.map((f) => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f)?.[1]).filter(Boolean))].sort();
writeFileSync('THIRD_PARTY_LICENSES.txt', `dist/mcp.mjs contains code from these packages.\n${used.map((n) => {
  const dir = `node_modules/${n}`, p = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')), file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  return `\n${'='.repeat(70)}\n${n} ${p.version} (${p.license})\n\n${file ? readFileSync(`${dir}/${file}`, 'utf8').trim() : 'No license file in the package.'}\n`;
}).join('')}`);
