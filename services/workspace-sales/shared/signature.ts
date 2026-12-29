import { z } from 'zod';

/** The field people sign in. Coordinates are whole numbers inside it. */
export const signatureSize = { width: 900, height: 360 } as const;

/** Each stroke lists its points as x, y, x, y, … */
export const strokesSchema = z
  .array(
    z
      .array(z.int().min(0).max(signatureSize.width))
      .min(4)
      .max(4000)
      .refine(
        (points) =>
          points.length % 2 === 0 &&
          points.every(
            (at, index) => index % 2 === 0 || at <= signatureSize.height
          ),
        'Expected points inside the field'
      )
  )
  .min(1)
  .max(200)
  .refine(
    (strokes) =>
      strokes.reduce((sum, points) => sum + points.length, 0) <= 20_000,
    'Too many points'
  );
export type Strokes = z.infer<typeof strokesSchema>;

/** An SVG path, which both the page and the PDF can draw. */
export function signaturePath(strokes: Strokes): string {
  return strokes
    .map((points) => {
      const pairs: string[] = [];
      for (let index = 0; index < points.length; index += 2)
        pairs.push(`${points[index]} ${points[index + 1]}`);
      return `M${pairs.join('L')}`;
    })
    .join('');
}
