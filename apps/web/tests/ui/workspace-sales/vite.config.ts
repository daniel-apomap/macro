import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import { createAppViteConfig } from '../../../vite.base.ts';

const directory = fileURLToPath(new URL('.', import.meta.url));
const appConfig = createAppViteConfig();

// The app's config, with the dependency scan starting from this fixture (see
// tests/ui/i18n/vite.config.ts).
export default defineConfig(async (env) =>
  mergeConfig(await appConfig(env), {
    cacheDir: `${directory}.vite`,
    // A running service to try the pages against, such as a local container.
    ...(process.env.SALES_SERVICE && {
      server: {
        proxy: {
          '/sales': process.env.SALES_SERVICE,
          '/offer': process.env.SALES_SERVICE,
        },
      },
    }),
    optimizeDeps: { entries: ['tests/ui/workspace-sales/index.html'] },
  })
);
