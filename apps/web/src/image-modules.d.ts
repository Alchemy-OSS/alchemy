/// <reference types="next/image-types/global" />

// Static image imports (*.png, *.svg under src/assets) resolve to Next's
// StaticImageData through the reference above. next-env.d.ts carries the
// same reference, but next writes it on build or dev and it is gitignored,
// so a clean checkout needs this file to type check.
