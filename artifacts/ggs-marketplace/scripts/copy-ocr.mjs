// Copies the screenshot reader (Tesseract) into public/ocr so GG serves it itself:
// no third-party download at run time, and screenshots never leave the reviewer's browser.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const out = join(root, "public", "ocr");
mkdirSync(join(out, "core"), { recursive: true });
mkdirSync(join(out, "lang"), { recursive: true });

const tesseractDir = dirname(require.resolve("tesseract.js/package.json"));
const coreDir = dirname(createRequire(join(tesseractDir, "package.json")).resolve("tesseract.js-core/package.json"));
const dataDir = dirname(require.resolve("@tesseract.js-data/eng/package.json"));

const files = [
  [join(tesseractDir, "dist", "worker.min.js"), join(out, "worker.min.js")],
  [join(coreDir, "tesseract-core-simd-lstm.wasm.js"), join(out, "core", "tesseract-core-simd-lstm.wasm.js")],
  [join(coreDir, "tesseract-core-lstm.wasm.js"), join(out, "core", "tesseract-core-lstm.wasm.js")],
  [join(dataDir, "4.0.0_best_int", "eng.traineddata.gz"), join(out, "lang", "eng.traineddata.gz")],
];
for (const [from, to] of files) {
  if (!existsSync(from)) throw new Error(`Missing OCR file: ${from}`);
  copyFileSync(from, to);
}
console.log(`OCR files copied to ${out}`);
