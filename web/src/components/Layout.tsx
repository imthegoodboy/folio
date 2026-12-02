import { Suspense, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from "react-router-dom";
import { explorerAddress, MARKET_ADDRESS, NETWORK, REPO } from "../lib/config";
import { IconButton } from "./Button";
import { Icon } from "./Icon";
import { Logo } from "./Logo";
import { PageFallback } from "./PageFallback";
import { WalletButton } from "./WalletButton";

const NAV: Array<{ to: string; label: string }> = [
  { to: "/explore", label: "Explore" },
  { to: "/sell", label: "Sell" },
  { to: "/library", label: "Library" },
  { to: "/inbox", label: "Inbox" },
  { to: "/how-it-works", label: "How it works" },
];

export function NetworkPill() {
  return (
    <Link to="/status" className="net-pill" title={`${NETWORK.name} (${NETWORK.nativeChainId}). Open the status page.`}>
      <span className="net-pill__dot" aria-hidden />
      <span>QoreChain testnet</span>
    </Link>
  );
}

/** Scroll to `#hash` targets after client-side navigation. */
function HashScroll() {
  const { hash, pathname } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!el) return;
    const t = window.setTimeout(() => el.scrollIntoView({ block: "start" }), 50);
    return () => window.clearTimeout(t);
  }, [hash, pathname]);
  return null;
}

function Header() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuButton.current?.focus();
      }
    };
    // Matches the CSS breakpoint where the full navigation comes back (layout.css, 900px).
    const onResize = () => window.innerWidth > 900 && setOpen(false);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  return (
    <header className={["site-header", open ? "site-header--open" : ""].filter(Boolean).join(" ")}>
      <div className="container site-header__bar">
        <Logo />
        <nav className="site-nav" aria-label="Main">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className="site-nav__link">
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="site-header__right">
          <NetworkPill />
          <div className="site-header__wallet">
            <WalletButton compact />
          </div>
          <IconButton
            ref={menuButton}
            className="site-header__menu"
            icon={open ? "x" : "menu"}
            label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen((o) => !o)}
          />
        </div>
      </div>
      <div id="mobile-menu" className="mobile-menu" hidden={!open}>
        <nav aria-label="Main" className="container mobile-menu__nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className="mobile-menu__link">
              {item.label}
              <Icon name="chevronRight" size={18} />
            </NavLink>
          ))}
          <NavLink to="/dashboard" className="mobile-menu__link">
            Seller dashboard
            <Icon name="chevronRight" size={18} />
          </NavLink>
          <NavLink to="/account" className="mobile-menu__link">
            Account
            <Icon name="chevronRight" size={18} />
          </NavLink>
          <div className="mobile-menu__wallet">
            <WalletButton block />
          </div>
        </nav>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="site-footer__grid">
          <div className="site-footer__about">
            <Logo />
            <p>
              Sell and share files only the buyer can open. Encrypted in your browser, sealed with <span className="nowrap">ML-KEM-1024</span>, paid
              through escrow on the QoreChain testnet.
            </p>
          </div>
          <nav aria-label="Product" className="site-footer__col">
            <h2>Product</h2>
            <ul>
              <li>
                <Link to="/explore">Explore</Link>
              </li>
              <li>
                <Link to="/sell">Sell a file</Link>
              </li>
              <li>
                <Link to="/send">Send privately</Link>
              </li>
              <li>
                <Link to="/dashboard">Seller dashboard</Link>
              </li>
              <li>
                <Link to="/arbiter">Arbiter desk</Link>
              </li>
            </ul>
          </nav>
          <nav aria-label="Trust" className="site-footer__col">
            <h2>Trust</h2>
            <ul>
              <li>
                <Link to="/how-it-works">How it works</Link>
              </li>
              <li>
                <Link to="/verify">Verify a file</Link>
              </li>
              <li>
                <Link to="/inspect">Inspect storage</Link>
              </li>
              <li>
                <Link to="/status">Status</Link>
              </li>
            </ul>
          </nav>
          <nav aria-label="Source" className="site-footer__col">
            <h2>Source</h2>
            <ul>
              <li>
                <a href={REPO} target="_blank" rel="noreferrer">
                  GitHub <Icon name="external" size={14} />
                </a>
              </li>
              {MARKET_ADDRESS && (
                <li>
                  <a href={explorerAddress(MARKET_ADDRESS)} target="_blank" rel="noreferrer">
                    Contract on the explorer <Icon name="external" size={14} />
                  </a>
                </li>
              )}
              <li>
                <a href={NETWORK.explorer} target="_blank" rel="noreferrer">
                  QoreChain explorer <Icon name="external" size={14} />
                </a>
              </li>
            </ul>
          </nav>
        </div>
        <div className="site-footer__fine">
          <span>Runs on the QoreChain testnet ({NETWORK.nativeChainId}). Test QOR has no value.</span>
          <span>No accounts, cookies or analytics. MIT licensed.</span>
        </div>
      </div>
    </footer>
  );
}

export function Layout() {
  return (
    <div className="site">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <Header />
      <main id="content" className="site-main" tabIndex={-1}>
        <Suspense fallback={<PageFallback />}>
          <Outlet />
        </Suspense>
      </main>
      <Footer />
      <ScrollRestoration />
      <HashScroll />
    </div>
  );
}
