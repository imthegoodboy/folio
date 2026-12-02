import { Skeleton, SkeletonText } from "./Skeleton";

/** Shown while a page's code loads. */
export function PageFallback() {
  return (
    <div className="container page" aria-busy="true">
      <span className="visually-hidden" role="status">
        Loading page
      </span>
      <div className="page-header">
        <Skeleton width={120} height={12} />
        <div style={{ height: 14 }} />
        <Skeleton width="min(420px, 80%)" height={36} />
        <div style={{ height: 14 }} />
        <SkeletonText lines={2} lastWidth="40%" />
      </div>
    </div>
  );
}
