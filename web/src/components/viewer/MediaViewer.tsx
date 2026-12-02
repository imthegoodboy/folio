import { useState } from "react";
import { ErrorState } from "../EmptyState";
import { Icon } from "../Icon";
import { useObjectUrl } from "./useObjectUrl";

export interface MediaViewerProps {
  blob: Blob;
  /** MIME type; `audio/*` gets an audio player, anything else a video player. */
  type: string;
  name?: string;
}

/** Native audio/video player over an object URL (revoked on unmount). */
export function MediaViewer({ blob, type, name }: MediaViewerProps) {
  const url = useObjectUrl(blob);
  const [failed, setFailed] = useState(false);
  const audio = type.toLowerCase().startsWith("audio/");

  if (failed) {
    return <ErrorState title="This file cannot be played here" error="Your browser cannot play this format. Download the file and open it in a media player." compact />;
  }
  if (!url) return null;

  return (
    <div className={["viewer", audio ? "viewer--audio" : "viewer--video"].join(" ")}>
      {audio ? (
        <div className="viewer__audio">
          <span className="viewer__audio-glyph" aria-hidden>
            <Icon name="music" size={32} strokeWidth={1.25} />
          </span>
          {name && <p className="viewer__audio-name">{name}</p>}
          <audio controls preload="metadata" src={url} onError={() => setFailed(true)} aria-label={name ?? "Audio"} />
        </div>
      ) : (
        <div className="viewer__video">
          <video controls playsInline preload="metadata" src={url} onError={() => setFailed(true)} aria-label={name ?? "Video"} />
        </div>
      )}
    </div>
  );
}

export default MediaViewer;
