import { lazy, Suspense } from "react";
import { fileKind, isViewable } from "../../lib/files";
import { EmptyState } from "../EmptyState";
import { Skeleton } from "../Skeleton";
import { DownloadButton } from "./DownloadButton";
import { ImageViewer } from "./ImageViewer";
import { MediaViewer } from "./MediaViewer";
import { TextViewer } from "./TextViewer";

const PdfViewer = lazy(() => import("./PdfViewer"));

export interface FileViewerProps {
  /** The decrypted file, in memory. */
  blob: Blob;
  /** Original file name (from the sealed manifest). */
  name: string;
  /** Original MIME type (from the sealed manifest). */
  type: string;
}

/** Picks the right viewer for the MIME type; anything else gets a download prompt. */
export function FileViewer({ blob, name, type }: FileViewerProps) {
  const kind = fileKind(type, name);
  if (!isViewable(type, name)) {
    return (
      <EmptyState
        icon="file"
        title="This file type opens outside the browser"
        actions={<DownloadButton blob={blob} name={name} variant="primary" label={`Download ${name}`} />}
      >
        Folio decrypted and checked it. Save it to open it with the app you normally use.
      </EmptyState>
    );
  }
  switch (kind) {
    case "pdf":
      return (
        <Suspense fallback={<Skeleton width="100%" height={480} radius={14} block />}>
          <PdfViewer data={blob} name={name} />
        </Suspense>
      );
    case "image":
      return <ImageViewer blob={blob} name={name} />;
    case "audio":
    case "video":
      return <MediaViewer blob={blob} type={type} name={name} />;
    default:
      return <TextViewer blob={blob} type={type} name={name} />;
  }
}

export default FileViewer;
