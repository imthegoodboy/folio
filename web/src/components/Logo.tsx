import { Link } from "react-router-dom";

/** The Folio mark: a sheet with a folded corner and a keyhole. */
export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false" className="logo__mark">
      <path d="M5 1.75h9.25L19.5 7v15.25H5z" fill="currentColor" />
      <path d="M14.25 1.75V7h5.25" fill="none" stroke="var(--bg)" strokeWidth="1.25" strokeLinejoin="round" />
      <circle cx="12.25" cy="13" r="2.1" fill="var(--bg)" />
      <path d="M11.4 14.1h1.7l.55 4.15h-2.8z" fill="var(--bg)" />
    </svg>
  );
}

export function Logo() {
  return (
    <Link to="/" className="logo" aria-label="Folio home">
      <LogoMark />
      <span className="logo__word">Folio</span>
    </Link>
  );
}
