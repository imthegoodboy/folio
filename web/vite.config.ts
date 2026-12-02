import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/**
 * pdf.js loads character maps, the 14 standard fonts, colour profiles and its
 * image decoders (WebAssembly) at run time. Serve them from this origin under
 * /pdfjs/ (dev server) and copy them into the build, so a PDF never causes a
 * request to another host and the CSP can stay `connect-src 'self' …`.
 */
function pdfjsAssets(): Plugin {
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  const dirs = ["cmaps", "standard_fonts", "wasm", "iccs"];
  const skip = /^LICENSE|^quickjs/;
  const types: Record<string, string> = {
    ".wasm": "application/wasm",
    ".js": "text/javascript",
    ".bcmap": "application/octet-stream",
    ".pfb": "application/octet-stream",
    ".ttf": "font/ttf",
    ".icc": "application/vnd.iccprofile",
  };
  const files = () =>
    dirs.flatMap((dir) =>
      readdirSync(join(root, dir))
        .filter((name) => !skip.test(name) && statSync(join(root, dir, name)).isFile())
        .map((name) => ({ dir, name, path: join(root, dir, name) })),
    );

  return {
    name: "folio-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = /^\/pdfjs\/([a-z_]+)\/([A-Za-z0-9._-]+)$/.exec((req.url ?? "").split("?")[0]);
        if (!match || !dirs.includes(match[1]) || skip.test(match[2])) return next();
        const path = join(root, match[1], match[2]);
        if (!existsSync(path)) return next();
        res.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
        res.end(readFileSync(path));
      });
    },
    generateBundle() {
      for (const f of files()) {
        this.emitFile({ type: "asset", fileName: `pdfjs/${f.dir}/${f.name}`, source: readFileSync(f.path) });
      }
    },
  };
}

/**
 * `@folio/core` is built in parallel with the web app. `virtual:folio-core`
 * re-exports it when its entry exists and is empty otherwise, so the app
 * builds either way and src/lib/config.ts falls back to VITE_* variables.
 */
function optionalCore(): Plugin {
  const id = "virtual:folio-core";
  const entry = resolve(here, "../core/src/index.ts");
  return {
    name: "folio-optional-core",
    resolveId(source) {
      return source === id ? `\0${id}` : undefined;
    },
    load(resolved) {
      if (resolved !== `\0${id}`) return undefined;
      return existsSync(entry) ? `export * from "@folio/core";` : "export {};";
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsAssets(), optionalCore()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173 },
  // The workspace package is TypeScript source: let Vite transform it like app code.
  optimizeDeps: { exclude: ["@folio/core"] },
  resolve: { dedupe: ["react", "react-dom", "viem"] },
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom", "@tanstack/react-query"],
          viem: ["viem"],
          pdfjs: ["pdfjs-dist"],
        },
      },
    },
  },
});
