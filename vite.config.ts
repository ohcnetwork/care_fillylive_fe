import federation from "@originjs/vite-plugin-federation";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react-swc";
import { readFileSync } from "node:fs";
import path from "node:path";
import { type Plugin, defineConfig } from "vite";

const packages = path.resolve(import.meta.dirname, "node_modules");
const VAD = `${packages}/@ricky0123/vad-web`;
const ORT = `${packages}/onnxruntime-web`;
const versionOf = (folder: string) =>
  JSON.parse(readFileSync(`${folder}/package.json`, "utf8")).version;
const VAD_DIRECTORY = `vad/${versionOf(VAD)}-${versionOf(ORT)}`;

/**
 * Plan mode's speech detector loads these by name from one folder. The folder
 * has the versions in it, so browsers may keep them: see public/_headers.
 */
const speechDetector: Plugin = {
  name: "speech-detector",
  apply: "build",
  generateBundle() {
    for (const file of [
      `${VAD}/dist/silero_vad_v5.onnx`,
      `${VAD}/dist/vad.worklet.bundle.min.js`,
      `${ORT}/dist/ort-wasm-simd-threaded.mjs`,
      `${ORT}/dist/ort-wasm-simd-threaded.wasm`,
    ])
      this.emitFile({
        type: "asset",
        fileName: `${VAD_DIRECTORY}/${path.basename(file)}`,
        source: readFileSync(file),
      });
  },
};

export default defineConfig({
  plugins: [
    federation({
      name: "care_fillylive",
      filename: "remoteEntry.js",
      exposes: { "./manifest": "./src/manifest.tsx" },
      // Wide ranges on purpose. If the host's version falls outside one,
      // federation loads a second copy that knows nothing about CARE's router,
      // requests or translations.
      shared: {
        react: { requiredVersion: "^19.0.0" },
        "react-dom": { requiredVersion: "^19.0.0" },
        "react-i18next": { requiredVersion: ">=15.0.0" },
        "@tanstack/react-query": { requiredVersion: "^5.0.0" },
        "@tanstack/react-router": { requiredVersion: "^1.0.0" },
      },
    }),
    tailwindcss(),
    react(),
    speechDetector,
  ],
  define: { __VAD_PATH__: JSON.stringify(`../${VAD_DIRECTORY}/`) },
  build: {
    target: "esnext",
    cssCodeSplit: false,
    // Preload hints would point at CARE's origin, not this plugin's.
    modulePreload: false,
  },
  resolve: {
    alias: {
      "@react-three/fiber": path.resolve(
        import.meta.dirname,
        "src/lib/no-react-three.ts",
      ),
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  preview: {
    port: Number(process.env.PLUGIN_PORT ?? 10131),
    host: "127.0.0.1",
    strictPort: true,
    cors: true,
  },
});
