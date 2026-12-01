import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

// LiveKit's default model URL points at a moving "latest"; ship the pinned
// copy vendored in the repository (source and license in its README).
const MODEL = 'selfie_segmenter.tflite';
const MODEL_FILE = fileURLToPath(
  new URL(`../../../vendor/mediapipe-selfie-segmenter/${MODEL}`, import.meta.url)
);
const MODEL_SHA256 =
  '191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b';

/** Ship the processor's exact WASM fileset and model with the self-hosted web app. */
export function selfhostBackgroundAssets(): Plugin {
  let directory: string;
  const assets = new Map<string, Buffer>();

  return {
    name: 'selfhost-background-assets',
    async config() {
      const require = createRequire(import.meta.url);
      const processor = require.resolve('@livekit/track-processors');
      const tasksVision = createRequire(processor).resolve(
        '@mediapipe/tasks-vision'
      );
      const fileset = join(dirname(tasksVision), 'wasm');
      for (const file of [
        'vision_wasm_internal.js',
        'vision_wasm_internal.wasm',
        'vision_wasm_nosimd_internal.js',
        'vision_wasm_nosimd_internal.wasm',
      ]) {
        assets.set(file, await readFile(join(fileset, file)));
      }

      const model = await readFile(MODEL_FILE);
      if (createHash('sha256').update(model).digest('hex') !== MODEL_SHA256) {
        throw new Error('Camera background model checksum mismatch.');
      }
      assets.set(MODEL, model);
      assets.set(
        'LICENSE.txt',
        await readFile(require.resolve('@livekit/track-processors/LICENSE'))
      );

      // MediaPipe constructs the filenames itself, so version the directory
      // rather than hashing the individual files.
      const hash = createHash('sha256');
      for (const bytes of assets.values()) hash.update(bytes);
      directory = `assets/call-background-${hash.digest('hex').slice(0, 16)}`;
      return {
        define: {
          'import.meta.env.__SELFHOST_BACKGROUND_ASSET_DIR__': JSON.stringify(
            directory
          ),
        },
      };
    },
    generateBundle() {
      for (const [file, source] of assets) {
        this.emitFile({
          type: 'asset',
          fileName: `${directory}/${file}`,
          source,
        });
      }
    },
    configureServer(server) {
      const base = server.config.base.replace(/\/$/, '');
      server.middlewares.use(
        `${base}/${directory}`,
        (req, res, next) => {
          const file = req.url?.split('?')[0]?.slice(1) ?? '';
          const asset = assets.get(file);
          if (!asset) return next();

          const contentType = file.endsWith('.wasm')
            ? 'application/wasm'
            : file.endsWith('.js')
              ? 'text/javascript'
              : 'application/octet-stream';
          res.setHeader('content-type', contentType);
          res.end(asset);
        }
      );
    },
  };
}
