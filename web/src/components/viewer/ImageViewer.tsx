import { useState } from "react";
import { Button } from "../Button";
import { ErrorState } from "../EmptyState";
import { useObjectUrl } from "./useObjectUrl";

export interface ImageViewerProps {
  blob: Blob;
  /** Describes the image for screen readers. Default: the file name. */
  alt?: string;
  name?: string;
}

/** Shows an image from memory. Fit to the frame, or at its real size with scrolling. */
export function ImageViewer({ blob, alt, name }: ImageViewerProps) {
  const url = useObjectUrl(blob);
  const [actual, setActual] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  if (failed) return <ErrorState title="The image could not be shown" error="The browser could not decode this image. You can still download it." compact />;

  return (
    <div className="viewer viewer--image">
      <div className="viewer__toolbar" role="toolbar" aria-label="Image controls">
        <span className="viewer__info">{dims ? `${dims.w} × ${dims.h} px` : "Loading image"}</span>
        <div className="viewer__group">
          <Button size="sm" variant={actual ? "secondary" : "primary"} aria-pressed={!actual} onClick={() => setActual(false)}>
            Fit
          </Button>
          <Button size="sm" variant={actual ? "primary" : "secondary"} aria-pressed={actual} onClick={() => setActual(true)}>
            Actual size
          </Button>
        </div>
      </div>
      <div className={["viewer__stage", "viewer__stage--image", actual ? "is-actual" : ""].filter(Boolean).join(" ")} tabIndex={0} aria-label="Image">
        {url && (
          <img
            src={url}
            alt={alt ?? name ?? "Image"}
            className="viewer__image"
            onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setFailed(true)}
          />
        )}
      </div>
    </div>
  );
}

export default ImageViewer;
