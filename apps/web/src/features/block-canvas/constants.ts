export const URL_PARAMS = {
  x: 'canvas_x',
  y: 'canvas_y',
  s: 'canvas_scale',
} as const;

/** Match the focusable surface without depending on its accessible name. */
export const CANVAS_SURFACE_CLASS = 'canvas-graphics-surface';
export const CANVAS_SURFACE_SELECTOR = `.${CANVAS_SURFACE_CLASS}`;
