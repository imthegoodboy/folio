/**
 * pdf.js, configured to work offline: the worker is bundled with the app and
 * fonts, character maps, colour profiles and image decoders are served from
 * /pdfjs/ on this origin (see vite.config.ts). Documents are opened from bytes
 * in memory; pdf.js never fetches the document itself.
 */
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

const ASSETS = "/pdfjs/";

export type PdfSource = Blob | ArrayBuffer | Uint8Array;

/** pdf.js moves the buffer into its worker, so always hand it a private copy. */
async function toBytes(source: PdfSource): Promise<Uint8Array> {
  if (source instanceof Blob) return new Uint8Array(await source.arrayBuffer());
  if (source instanceof Uint8Array) return source.slice();
  return new Uint8Array(source.slice(0));
}

export class PdfOpenError extends Error {
  constructor(
    readonly reason: "password" | "invalid" | "unknown",
    message: string,
  ) {
    super(message);
    this.name = "PdfOpenError";
  }
}

export async function openPdf(source: PdfSource): Promise<PDFDocumentProxy> {
  const data = await toBytes(source);
  const task = getDocument({
    data,
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
    useSystemFonts: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0,
  });
  try {
    return await task.promise;
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "PasswordException") throw new PdfOpenError("password", "This PDF is protected with a password, which the viewer cannot open. Download it and open it in a PDF app.");
    if (name === "InvalidPDFException") throw new PdfOpenError("invalid", "This file is not a valid PDF.");
    throw new PdfOpenError("unknown", err instanceof Error ? err.message : "The PDF could not be opened.");
  }
}

export type { PDFDocumentProxy };
