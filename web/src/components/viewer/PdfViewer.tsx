import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { RenderTask } from "pdfjs-dist";
import { IconButton } from "../Button";
import { ErrorState } from "../EmptyState";
import { Skeleton } from "../Skeleton";
import { Spinner } from "../Spinner";
import { openPdf, type PDFDocumentProxy, type PdfSource } from "./pdfjs";

export interface PdfViewerProps {
  /** The decrypted PDF, in memory. Nothing is fetched. */
  data: PdfSource;
  /** File name, for labels. */
  name?: string;
  /** First page to show (1-based). */
  initialPage?: number;
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** Upper bound on canvas pixels, so huge pages cannot exhaust memory. */
const MAX_PIXELS = 16_000_000;

type Zoom = { mode: "fit" } | { mode: "scale"; value: number };

export function PdfViewer({ data, name, initialPage = 1 }: PdfViewerProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(initialPage);
  const [pageInput, setPageInput] = useState(String(initialPage));
  const [zoom, setZoom] = useState<Zoom>({ mode: "fit" });
  const [effectiveScale, setEffectiveScale] = useState(1);
  const [rendering, setRendering] = useState(false);
  const [width, setWidth] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const task = useRef<RenderTask | null>(null);

  useEffect(() => {
    let live = true;
    let opened: PDFDocumentProxy | null = null;
    setDoc(null);
    setError(null);
    openPdf(data)
      .then((d) => {
        opened = d;
        if (!live) return void d.destroy();
        setDoc(d);
        setPage((p) => Math.min(Math.max(1, p), d.numPages));
      })
      .catch((err: Error) => live && setError(err.message));
    return () => {
      live = false;
      task.current?.cancel();
      void opened?.destroy();
    };
  }, [data]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setPageInput(String(page)), [page]);

  useEffect(() => {
    if (!doc || !canvas.current || width === 0) return;
    let live = true;
    void (async () => {
      setRendering(true);
      try {
        const p = await doc.getPage(page);
        if (!live) return;
        const base = p.getViewport({ scale: 1 });
        const scale = zoom.mode === "fit" ? Math.max(0.1, (width - 2) / base.width) : zoom.value;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        let renderScale = scale * dpr;
        const pixels = base.width * base.height * renderScale * renderScale;
        if (pixels > MAX_PIXELS) renderScale *= Math.sqrt(MAX_PIXELS / pixels);
        const viewport = p.getViewport({ scale: renderScale });
        const c = canvas.current;
        if (!c) return;
        c.width = Math.floor(viewport.width);
        c.height = Math.floor(viewport.height);
        c.style.width = `${Math.floor(base.width * scale)}px`;
        c.style.height = `${Math.floor(base.height * scale)}px`;
        task.current?.cancel();
        const t = p.render({ canvas: c, viewport, background: "#ffffff" });
        task.current = t;
        await t.promise;
        if (live) setEffectiveScale(scale);
      } catch (err) {
        if ((err as { name?: string })?.name !== "RenderingCancelledException" && live) {
          setError(err instanceof Error ? err.message : "This page could not be drawn.");
        }
      } finally {
        if (live) setRendering(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [doc, page, zoom, width]);

  const pages = doc?.numPages ?? 0;
  const go = useCallback((n: number) => setPage((p) => Math.min(Math.max(1, n), pages || p)), [pages]);

  const zoomStep = (dir: 1 | -1) => {
    const current = zoom.mode === "fit" ? effectiveScale : zoom.value;
    const next = dir > 0 ? ZOOMS.find((z) => z > current + 0.01) : [...ZOOMS].reverse().find((z) => z < current - 0.01);
    if (next !== undefined) setZoom({ mode: "scale", value: next });
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    if (e.key === "ArrowRight" || e.key === "PageDown") {
      e.preventDefault();
      go(page + 1);
    } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
      e.preventDefault();
      go(page - 1);
    } else if (e.key === "+" || e.key === "=") {
      zoomStep(1);
    } else if (e.key === "-") {
      zoomStep(-1);
    }
  };

  if (error) return <ErrorState title="The PDF could not be shown" error={error} compact />;

  return (
    <div className="viewer viewer--pdf" onKeyDown={onKey}>
      <div className="viewer__toolbar" role="toolbar" aria-label={`PDF controls${name ? ` for ${name}` : ""}`}>
        <div className="viewer__group">
          <IconButton icon="chevronLeft" label="Previous page" size="sm" variant="secondary" onClick={() => go(page - 1)} disabled={!doc || page <= 1} />
          <form
            className="viewer__page"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(pageInput);
              if (Number.isInteger(n)) go(n);
              else setPageInput(String(page));
            }}
          >
            <label className="visually-hidden" htmlFor="pdf-page">
              Page number
            </label>
            <input
              id="pdf-page"
              className="viewer__page-input"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
              onBlur={() => setPageInput(String(page))}
              disabled={!doc}
            />
            <span className="viewer__page-total">of {pages || "…"}</span>
          </form>
          <IconButton icon="chevronRight" label="Next page" size="sm" variant="secondary" onClick={() => go(page + 1)} disabled={!doc || page >= pages} />
        </div>
        <div className="viewer__group">
          {rendering && <Spinner size={14} label="Drawing page" />}
          <IconButton icon="zoomOut" label="Zoom out" size="sm" variant="secondary" onClick={() => zoomStep(-1)} disabled={!doc} />
          <span className="viewer__zoom" aria-live="polite">
            {Math.round(effectiveScale * 100)}%
          </span>
          <IconButton icon="zoomIn" label="Zoom in" size="sm" variant="secondary" onClick={() => zoomStep(1)} disabled={!doc} />
          <IconButton
            icon="fitWidth"
            label="Fit to width"
            size="sm"
            variant={zoom.mode === "fit" ? "primary" : "secondary"}
            aria-pressed={zoom.mode === "fit"}
            onClick={() => setZoom({ mode: "fit" })}
            disabled={!doc}
          />
        </div>
      </div>
      <div className="viewer__stage" ref={stage} tabIndex={0} aria-label={`Page ${page} of ${pages || "unknown"}${name ? `, ${name}` : ""}`}>
        {!doc && (
          <div className="viewer__loading" aria-busy="true">
            <Skeleton width="100%" height={420} radius={4} />
          </div>
        )}
        <div className="viewer__canvas-wrap" hidden={!doc}>
          <canvas ref={canvas} className="viewer__canvas" role="img" aria-label={`Page ${page}`} />
        </div>
      </div>
    </div>
  );
}

export default PdfViewer;
