/**
 * Stub minimo de NativeImage para tests.
 * Vite/Vitest resuelve `../test/stubs/electron.js` via tsconfig cuando
 * existe este archivo. Si en algun momento Electron expone un
 * .d.ts equivalente, se reemplaza por ese.
 */
export interface NativeImage {
  resize(opts?: { width?: number; height?: number; quality?: string }): NativeImage;
  toBitmap(): Buffer;
  getSize(): { width: number; height: number };
  toJPEG(quality?: number): Buffer;
  isEmpty(): boolean;
  toDataURL(opts?: { scaleFactor?: number }): string;
}
