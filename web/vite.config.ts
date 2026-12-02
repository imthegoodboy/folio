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
 * re-exports only its generated FolioMarket deployment (address, deploy block,
 * ABI) when that file exists, and nothing otherwise. Importing just this file
 * keeps the rest of core (SDK, QoreSeal) out of the first-paint bundle; pages
 * that need core import "@folio/core" themselves. src/lib/config.ts falls back
 * to VITE_* variables.
 */
function optionalCore(): Plugin {
  const id = "virtual:folio-core";
  const generated = resolve(here, "../core/src/generated/market.ts");
  return {
    name: "folio-optional-core",
    resolveId(source) {
      return source === id ? `\0${id}` : undefined;
    },
    load(resolved) {
      if (resolved !== `\0${id}`) return undefined;
      if (!existsSync(generated)) return "export {};";
      this.addWatchFile(generated);
      return `export { FOLIO_MARKET } from ${JSON.stringify(generated.replace(/\\/g, "/"))};`;
    },
  };
}

/** The security headers vercel.json sets on every route, so `vite preview` serves the build under the same CSP. */
function productionHeaders(): Record<string, string> {
  const config = JSON.parse(readFileSync(resolve(here, "vercel.json"), "utf8")) as {
    headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
  };
  const all = config.headers?.find((h) => h.source === "/(.*)")?.headers ?? [];
  // HSTS means nothing over http://localhost; leave it out of local previews.
  return Object.fromEntries(all.filter((h) => h.key !== "Strict-Transport-Security").map((h) => [h.key, h.value]));
}

export default defineConfig({
  plugins: [react(), pdfjsAssets(), optionalCore()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true, headers: productionHeaders() },
  // The workspace package is TypeScript source: let Vite transform it like app code.
  optimizeDeps: { exclude: ["@folio/core"] },
  resolve: { dedupe: ["react", "react-dom", "viem"] },
  // Plain CSS, no PostCSS plugins. Inline config also stops Vite from searching
  // parent folders for a PostCSS config (and parsing their package.json files).
  css: { postcss: { plugins: [] } },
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
