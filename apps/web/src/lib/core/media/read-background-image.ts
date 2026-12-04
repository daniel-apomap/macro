export class BackgroundImageError extends Error {
  constructor(
    readonly key:
      | 'workspaceComms.backgroundImageReadError'
      | 'workspaceComms.backgroundImageTypeError'
      | 'workspaceComms.backgroundImageSizeError',
    message: string
  ) {
    super(message);
  }
}

/** Bound custom images before storing the same background preference as calls. */
export async function readBackgroundImage(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw new BackgroundImageError(
      'workspaceComms.backgroundImageTypeError',
      'Choose a JPG, PNG, or WebP image.'
    );
  if (file.size > 10 * 1024 * 1024)
    throw new BackgroundImageError(
      'workspaceComms.backgroundImageSizeError',
      'Choose an image smaller than 10 MB.'
    );
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1280 / image.width, 720 / image.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context)
      throw new BackgroundImageError(
        'workspaceComms.backgroundImageReadError',
        'Could not read this image.'
      );
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    image.close();
  }
}
