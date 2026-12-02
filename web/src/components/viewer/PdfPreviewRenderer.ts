/**
 * Render page 1 of a local PDF to an image for a listing preview. Runs in the
 * seller's browser on the plaintext file before it is encrypted; only the
 * resulting image is uploaded, and only if the seller chooses to.
 */
import type { PdfSource } from "./pdfjs";

export interface PdfPreviewOptions {
  /** Output width in pixels. Default 960. */
  width?: number;
  /** Gaussian blur radius in output pixels; 0 = sharp. Default 0. */
  blur?: number;
  /** Output format. Default image/png. */
  type?: "image/png" | "image/jpeg" | "image/webp";
  /** 0..1 for jpeg/webp. Default 0.86. */
  quality?: number;
}

export interface PdfPreview {
  blob: Blob;
  width: number;
  height: number;
  /** Page count of the document (useful for listing metadata). */
  pages: number;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The preview image could not be encoded."))), type, quality),
  );
}

/** Canvas `filter` is missing in some browsers; check it actually applies. */
function supportsCanvasFilter(ctx: CanvasRenderingContext2D): boolean {
  if (!("filter" in ctx)) return false;
  ctx.filter = "blur(1px)";
  const ok = ctx.filter === "blur(1px)";
  ctx.filter = "none";
  return ok;
}

/** Blur by drawing small and scaling back up (fallback when `filter` is unavailable). */
function downscaleBlur(source: HTMLCanvasElement, target: CanvasRenderingContext2D, radius: number) {
  const factor = Math.max(2, Math.round(radius / 1.5));
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(source.width / factor));
  small.height = Math.max(1, Math.round(source.height / factor));
  const sctx = small.getContext("2d");
  if (!sctx) throw new Error("This browser cannot draw previews.");
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(source, 0, 0, small.width, small.height);
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = "high";
  target.drawImage(small, 0, 0, target.canvas.width, target.canvas.height);
}

export async function renderPdfPreview(file: PdfSource, options: PdfPreviewOptions = {}): Promise<PdfPreview> {
  const { width = 960, blur = 0, type = "image/png", quality = 0.86 } = options;
  const { openPdf } = await import("./pdfjs");
  const doc = await openPdf(file);
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = width / base.width;
    const viewport = page.getViewport({ scale });
    const sharp = document.createElement("canvas");
    sharp.width = Math.round(viewport.width);
    sharp.height = Math.round(viewport.height);
    await page.render({ canvas: sharp, viewport, background: "#ffffff" }).promise;

    if (blur <= 0) {
      return { blob: await canvasToBlob(sharp, type, quality), width: sharp.width, height: sharp.height, pages: doc.numPages };
    }

    const out = document.createElement("canvas");
    out.width = sharp.width;
    out.height = sharp.height;
    const ctx = out.getContext("2d");
    if (!ctx) throw new Error("This browser cannot draw previews.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    if (supportsCanvasFilter(ctx)) {
      // Draw slightly larger than the frame so the blur does not fade the edges to transparent.
      const pad = blur * 2;
      ctx.filter = `blur(${blur}px)`;
      ctx.drawImage(sharp, -pad, -pad, out.width + pad * 2, out.height + pad * 2);
      ctx.filter = "none";
    } else {
      downscaleBlur(sharp, ctx, blur);
    }
    return { blob: await canvasToBlob(out, type, quality), width: out.width, height: out.height, pages: doc.numPages };
  } finally {
    await doc.destroy();
  }
}

/** Page count of a PDF without rendering anything. */
export async function countPdfPages(file: PdfSource): Promise<number> {
  const { openPdf } = await import("./pdfjs");
  const doc = await openPdf(file);
  try {
    return doc.numPages;
  } finally {
    await doc.destroy();
  }
}

/** Namespaced form, for call sites that prefer `PdfPreviewRenderer.render(file)`. */
export const PdfPreviewRenderer = { render: renderPdfPreview, countPages: countPdfPages };
