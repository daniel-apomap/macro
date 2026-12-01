import { afterEach, expect, it, vi } from 'vitest';
import { backgroundProcessorOptions } from './background-effect';

afterEach(() => vi.unstubAllEnvs());

it.each(['/app', '/app/'])(
  'loads both background effects from the app at %s',
  (base) => {
    vi.stubEnv('MODE', 'selfhost');
    vi.stubEnv('BASE_URL', base);
    vi.stubEnv(
      '__SELFHOST_BACKGROUND_ASSET_DIR__',
      'assets/call-background-fixture'
    );

    const blur = backgroundProcessorOptions({
      type: 'blur',
      intensity: 'heavy',
    });
    const image = backgroundProcessorOptions({
      type: 'image',
      id: 'fixture',
      path: 'blob:http://localhost/image',
    });

    expect(blur.assetPaths).toEqual({
      tasksVisionFileSet: '/app/assets/call-background-fixture',
      modelAssetPath:
        '/app/assets/call-background-fixture/selfie_segmenter.tflite',
    });
    expect(image.assetPaths).toEqual(blur.assetPaths);
  }
);
