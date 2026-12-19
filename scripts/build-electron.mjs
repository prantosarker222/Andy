import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// pdf-parse v2 optionally imports @napi-rs/canvas for PNG screenshot rendering;
// Andy only extracts PDF text, so stub native .node canvas bindings out of the bundle.
const stubNativeCanvasPlugin = {
  name: 'stub-napi-canvas',
  setup(build) {
    build.onResolve({ filter: /^@napi-rs\/canvas/ }, (args) => ({
      path: args.path,
      namespace: 'stub-napi-canvas',
    }));
    build.onLoad({ filter: /.*/, namespace: 'stub-napi-canvas' }, () => ({
      contents: [
        'class DOMMatrix { constructor() { this.a=1;this.b=0;this.c=0;this.d=1;this.e=0;this.f=0; } }',
        'class ImageData {}',
        'class Path2D {}',
        'module.exports = { Canvas: class {}, createCanvas: () => ({}), DOMMatrix, ImageData, Path2D };',
      ].join('\n'),
      loader: 'js',
    }));
  },
};

const electronMainBanner = [
  'const __andyMetaUrl = require("node:url").pathToFileURL(__filename).href;',
  'if (typeof globalThis.DOMMatrix === "undefined") { globalThis.DOMMatrix = class DOMMatrix { constructor() { this.a=1;this.b=0;this.c=0;this.d=1;this.e=0;this.f=0; } }; }',
  'if (typeof globalThis.ImageData === "undefined") { globalThis.ImageData = class ImageData {}; }',
  'if (typeof globalThis.Path2D === "undefined") { globalThis.Path2D = class Path2D {}; }',
].join('\n');

async function build() {
  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(rootDir, 'electron', 'main.ts')],
      outfile: path.join(rootDir, 'dist-electron', 'main.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['electron'],
      plugins: [stubNativeCanvasPlugin],
      banner: { js: electronMainBanner },
      define: { 'import.meta.url': '__andyMetaUrl' },
      sourcemap: true,
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
      outfile: path.join(rootDir, 'dist-electron', 'preload.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['electron'],
      sourcemap: true,
    }),
  ]);
  console.log('Andy Electron main and preload built successfully.');
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
