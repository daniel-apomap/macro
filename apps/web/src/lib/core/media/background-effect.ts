/** Camera effects shared by the waiting room and connected calls. */
export type BlurIntensity = 'light' | 'medium' | 'heavy';
export type BackgroundEffect =
  | { type: 'none' }
  | { type: 'blur'; intensity: BlurIntensity }
  | { type: 'image'; id: string; path: string };

export const BLUR_RADIUS: Record<BlurIntensity, number> = {
  light: 5,
  medium: 10,
  heavy: 20,
};

export function backgroundProcessorOptions(effect: BackgroundEffect) {
  if (effect.type === 'none') return { mode: 'disabled' as const };

  // Use the web bundle's own assets, not LiveKit's CDN defaults.
  let assetPaths:
    | { tasksVisionFileSet: string; modelAssetPath: string }
    | undefined;
  if (import.meta.env.MODE === 'selfhost') {
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    const root = `${base}/${import.meta.env.__SELFHOST_BACKGROUND_ASSET_DIR__}`;
    assetPaths = {
      tasksVisionFileSet: root,
      modelAssetPath: `${root}/selfie_segmenter.tflite`,
    };
  }

  if (effect.type === 'blur')
    return {
      mode: 'background-blur' as const,
      blurRadius: BLUR_RADIUS[effect.intensity],
      assetPaths,
    };
  return {
    mode: 'virtual-background' as const,
    imagePath: effect.path,
    assetPaths,
  };
}
