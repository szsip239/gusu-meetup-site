import { createHash } from 'node:crypto';
import { loadResources } from './cos/load-resources.mjs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import * as esbuild from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, fixedFiles } from './cos/fixed-assets.mjs';

const site = fileURLToPath(new URL('../', import.meta.url));
const source = join(site, 'public');
const output = join(site, '.release-assets');
const prefix = process.env.GUSU_SITE_ASSET_PREFIX?.trim();
const useCos = Boolean(prefix);
const cosOrigin = useCos ? new URL(prefix).origin : '';
const mediaOrigin = useCos ? prefix.replace(/\/?$/, '/') : '';
const mediaHelper = fileURLToPath(new URL('./cos/browser-media.mjs', import.meta.url));

function replace(sourceText, target, replacement) {
  if (!target) throw new Error('Missing publish transform anchor');
  const parts = sourceText.split(target);
  if (parts.length !== 2) throw new Error(`Publish transform expected exactly one anchor: ${String(target)}`);
  return parts[0] + replacement + parts[1];
}

await rm(output, { recursive: true, force: true });
await cp(source, output, { recursive: true, errorOnExist: true });
const manifest = {};
for (const root of ['assets', 'fonts']) {
  for await (const { relative, objectKey, content } of fixedFiles(source, root)) {
    const destination = join(output, objectKey);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, content);
    manifest[relative] = '/' + objectKey;
  }
}

const { outputFiles } = await esbuild.build({
  entryPoints: [join(source, 'js/main.mjs')],
  bundle: true, minify: true, write: false, format: 'esm', charset: 'utf8',
  plugins: [{
    name: 'production-assets-and-heartbeat',
    setup(build) {
      build.onLoad({ filter: /\/js\/config\.mjs$/ }, async (args) => {
        const text = await readFile(args.path, 'utf8');
        const assets = `const releaseAssets = ${JSON.stringify(manifest)};\n`;
        const anchor = text.match(/^export function assetUrl\(relPath\) \{[\s\S]*?^\}/m)?.[0];
        const contents = useCos
          ? `import { releaseMedia } from ${JSON.stringify(mediaHelper)};\n` + assets +
            `const media = releaseMedia(${JSON.stringify(mediaOrigin)}, releaseAssets);\n` +
            replace(text, anchor, 'export const { preferred: assetUrl, local: sameOriginMedia } = media;')
          : assets + replace(text, '  if (!CONFIG.assetPrefix) return clean;',
            '  if (!CONFIG.assetPrefix) return releaseAssets[clean] ?? clean;');
        return { contents, loader: 'js', resolveDir: dirname(args.path) };
      });
      build.onLoad({ filter: /\/site-client\.mjs$/ }, async (args) => {
        const text = await readFile(args.path, 'utf8');
        const connect = text.match(/  function connect\(onState, onEvent\) \{[\s\S]*?\n  \}(?=\n\n  async function waitForCheckIn)/)?.[0];
        if (!connect) throw new Error('Cannot locate the client WebSocket connection block');
        const replacement = `  function connect(onState, onEvent) {
    const url = address('/socket');
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return connectBrowserSocket(url, onState, onEvent);
  }`;
        const helper = fileURLToPath(new URL('./browser-socket.mjs', import.meta.url));
        return {
          contents: `import { connectBrowserSocket } from ${JSON.stringify(helper)};\n` + replace(text, connect, replacement),
          loader: 'js', resolveDir: dirname(args.path),
        };
      });
    },
  }],
});
if (outputFiles.length !== 1) throw new Error('Expected one JavaScript bundle');
const js = useCos ? Buffer.from(`if (!window.gusuStarted) {window.gusuStarted=true;
${outputFiles[0].text}
}`) : outputFiles[0].contents;
const preferred = path => useCos ? mediaOrigin + path.slice(1) : path;
const integrity = data => 'sha384-' + createHash('sha384').update(data).digest('base64');
const bundle = '/immutable/site.' + digest(js) + '.mjs';
await writeFile(join(output, bundle), js);
const style = await readFile(join(source, 'site.css'), 'utf8');
const cssUrls = style.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g, (match, _quote, url) => {
  const hashed = manifest[url.trim().split('?')[0]];
  return hashed ? `url(${hashed})` : match;
});
const cssBoundary = '/* 表单与卡片内明确错误提示 */';
const [critical, remainder, ...duplicates] = cssUrls.split(cssBoundary);
if (!remainder || duplicates.length) throw new Error('Cannot locate the first-screen CSS boundary');
const minifyCss = async (input) => (await esbuild.transform(input, { loader: 'css', minify: true })).code;
const homeText = '会后回看宣传片与图片大会主办协嘉宾怎么去姑苏繁华关于';
const subsetPath = join(output, 'home.woff');
execFileSync('pyftsubset', [join(source, 'fonts/bangshu.woff'),
  '--text=' + homeText, '--flavor=woff', '--output-file=' + subsetPath]);
const homeFont = await readFile(subsetPath);
await rm(subsetPath);
const homeUrl = '/immutable/fonts/home.' + digest(homeFont) + '.woff';
await writeFile(join(output, homeUrl), homeFont);
const ranges = [...new Set(homeText)].map(char => 'U+' + char.codePointAt(0).toString(16)).join(',');
const fullFont = manifest['fonts/bangshu.woff'];
const css = await minifyCss((critical +
  `@font-face{font-family:Bang;src:url(${homeUrl}) format("woff");font-display:swap;unicode-range:${ranges}}`).replace(/url\((\/immutable\/fonts\/[^)]+)\) format\("woff"\)/g,
  (src, path) => useCos && path === fullFont ? `url(${preferred(path)}) format("woff"),${src}` : src));
const deferredCss = await minifyCss(remainder);
const stylesheet = '/immutable/site.' + digest(deferredCss) + '.css';
await writeFile(join(output, stylesheet), deferredCss);
const firstImage = manifest['assets/img/hero-main.jpg'];
const fonts = [homeUrl, manifest['fonts/doto.woff']];
if (!firstImage || fonts.some(font => !font)) throw new Error('Missing the homepage preload assets');
const resources = [
  {kind:'script',path:bundle,integrity:integrity(js)},
  {kind:'style',path:stylesheet,integrity:integrity(deferredCss)},
];
let script = `<script type="module" src="${bundle}"></script>`;
let styles = `<link rel="stylesheet" href="${stylesheet}">`;
let headers = await readFile(join(source, '_headers'), 'utf8');
if (useCos) {
  const boot = `(${loadResources.toString()})(${JSON.stringify(mediaOrigin)},${JSON.stringify(resources)},${JSON.stringify(fullFont)});`;
  const entry = '/immutable/boot.' + digest(boot) + '.js';
  await writeFile(join(output,entry),boot);
  script = `<script defer src="${entry}"></script>`;
  styles = '';
  headers = headers.replace("img-src 'self'", `img-src 'self' ${cosOrigin}`)
    .replace("media-src 'self'", `media-src 'self' ${cosOrigin}`)
    .replace("script-src 'self'", `script-src 'self' '${resources[0].integrity}' ${preferred(bundle)}`)
    .replace("style-src 'self'", `font-src 'self' ${cosOrigin}; style-src 'self' ${preferred(stylesheet)}`);
}
const preload = [
  `<link rel="preload" as="image" href="${preferred(firstImage)}" fetchpriority="high">`,
  ...(useCos ? resources.map(({kind,path,integrity}) =>
    `<link rel="preload" as="${kind}" href="${preferred(path)}" integrity="${integrity}" crossorigin>`)
    : [`<link rel="modulepreload" href="${bundle}">`]),
  ...fonts.map(font => `<link rel="preload" as="font" href="${font}" type="font/woff" crossorigin>`),
].join('\n');
let html = await readFile(join(source, 'index.html'), 'utf8');
html = replace(html, '<link rel="stylesheet" href="site.css">', `${preload}\n<style id="critical">${css}</style>\n${styles}`);
html = replace(html, '<script type="module" src="js/main.mjs"></script>', script);
html = html.replaceAll('content="assets/img/share-cover.jpg"', `content="${manifest['assets/img/share-cover.jpg']}"`);
await writeFile(join(output, 'index.html'), html);
await writeFile(join(output, '_headers'), headers.trimEnd() + '\n/\n  Cache-Control: no-cache\n/index.html\n  Cache-Control: no-cache\n/immutable/*\n  Cache-Control: public, max-age=31536000, immutable\n');
console.log(JSON.stringify({ archive: output, bundle, files: Object.keys(manifest).length, scriptBytes: js.length, inlineCssBytes: Buffer.byteLength(css), stylesheetBytes: Buffer.byteLength(deferredCss), htmlBytes: Buffer.byteLength(html) }));
