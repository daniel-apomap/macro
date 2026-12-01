# MediaPipe SelfieSegmenter model

Model used by call background blur and image backgrounds in self-hosted web
builds (`apps/web/scripts/selfhost-background-assets.ts`), so the browser never
loads it from a third-party host.

- Source: `https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite`
- SHA-256: `191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b` (checked at build time)
- License: Apache License 2.0 (Google MediaPipe model card)

To update, replace the file and its checksum in the build script together.
