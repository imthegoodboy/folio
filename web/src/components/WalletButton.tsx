import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { QOREX_DOWNLOAD_URLS } from "@qorechain/qorex-types";
import { middleEllipsis } from "../lib/address";
import { explorerAddress } from "../lib/config";
import type { OwnerAccount } from "../lib/qorex";
import { useWallet } from "../state/wallet";
import { Address } from "./Address";
import { Button } from "./Button";
import { Callout } from "./Callout";
import { Icon } from "./Icon";
import { Spinner } from "./Spinner";

/** Where to get QoreX (store links published by @qorechain/qorex-types). */
export function InstallQorex({ compact }: { compact?: boolean }) {
  return (
    <div className={["install", compact ? "install--compact" : ""].filter(Boolean).join(" ")}>
      <p className="install__lead">Folio uses the QoreX wallet to pay and to link your account. Install it, then reload this page.</p>
      <ul className="install__links">
        <li>
          <a href={QOREX_DOWNLOAD_URLS.chrome} target="_blank" rel="noreferrer">
            QoreX for Chrome, Edge and Brave <Icon name="external" size={14} />
          </a>
        </li>
        <li>
          <a href={QOREX_DOWNLOAD_URLS.firefox} target="_blank" rel="noreferrer">
            QoreX for Firefox <Icon name="external" size={14} />
          </a>
        </li>
        <li>
          <a href={QOREX_DOWNLOAD_URLS.ios} target="_blank" rel="noreferrer">
            QoreX for iPhone <Icon name="external" size={14} />
          </a>
        </li>
        <li>
          <a href={QOREX_DOWNLOAD_URLS.android} target="_blank" rel="noreferrer">
            QoreX for Android <Icon name="external" size={14} />
          </a>
        </li>
      </ul>
      <p className="install__note">On a phone, open Folio in the browser inside the QoreX app.</p>
    </div>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, root, trigger };
}

export interface WalletButtonProps {
  /** Shorter address for tight headers. */
  compact?: boolean;
  /** Stretch to the container width (mobile menu). */
  block?: boolean;
}

/** Header wallet control: install, connect, or the connected account with a menu. */
export function WalletButton({ compact, block }: WalletButtonProps) {
  const { status, owner, connect, disconnect, error } = useWallet();
  const pop = usePopover();
  const panelId = `wp${useId().replace(/:/g, "")}`;

  if (status === "detecting") {
    return (
      <span className={["wallet-btn", block ? "wallet-btn--block" : ""].filter(Boolean).join(" ")} aria-live="polite">
        <Spinner size={14} />
        <span>Looking for QoreX</span>
      </span>
    );
  }

  if (status === "disconnected" || status === "connecting") {
    return (
      <Button size="sm" icon="wallet" onClick={() => void connect()} loading={status === "connecting"} title={error ?? undefined} block={block}>
        {status === "connecting" ? "Connecting" : "Connect QoreX"}
      </Button>
    );
  }

  const isAbsent = status === "absent";
  return (
    <div className={["popover", block ? "popover--block" : ""].filter(Boolean).join(" ")} ref={pop.root}>
      <button
        ref={pop.trigger}
        type="button"
        className={["wallet-btn", "wallet-btn--button", isAbsent ? "" : "wallet-btn--on", block ? "wallet-btn--block" : ""].filter(Boolean).join(" ")}
        aria-expanded={pop.open}
        aria-controls={panelId}
        onClick={() => pop.setOpen((o) => !o)}
      >
        {isAbsent ? (
          <>
            <Icon name="wallet" size={16} />
            <span>Install QoreX</span>
          </>
        ) : (
          <>
            <span className="wallet-btn__dot" aria-hidden />
            <span className="visually-hidden">Connected account </span>
            <span className="mono">{middleEllipsis(owner!.address, compact ? 7 : 9, 4)}</span>
          </>
        )}
        <Icon name="chevronDown" size={14} />
      </button>
      {pop.open && (
        <div className="popover__panel" id={panelId} role="region" aria-label={isAbsent ? "Install QoreX" : "Your wallet"}>
          {isAbsent ? (
            <InstallQorex compact />
          ) : (
            <WalletMenu
              owner={owner!}
              onNavigate={() => pop.setOpen(false)}
              onDisconnect={() => {
                pop.setOpen(false);
                disconnect();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function WalletMenu({ owner, onNavigate, onDisconnect }: { owner: OwnerAccount; onNavigate(): void; onDisconnect(): void }) {
  const { outdated } = useWallet();
  return (
    <div className="wallet-menu">
      <p className="wallet-menu__head">Connected with QoreX on QoreChain testnet</p>
      <div className="wallet-menu__rows">
        <Address address={owner.address} label="Account" head={12} tail={6} />
        <Address address={owner.evm} label="EVM" head={10} tail={6} link={false} />
      </div>
      {outdated && (
        <Callout tone="warning" title="Update QoreX">
          This version cannot sign transactions for websites.
        </Callout>
      )}
      <div className="wallet-menu__actions">
        <Link to="/account" className="wallet-menu__link" onClick={onNavigate}>
          <Icon name="key" size={16} /> Account and Folio keys
        </Link>
        <a className="wallet-menu__link" href={explorerAddress(owner.address)} target="_blank" rel="noreferrer">
          <Icon name="external" size={16} /> View on the explorer
        </a>
        <button type="button" className="wallet-menu__link" onClick={onDisconnect}>
          <Icon name="logout" size={16} /> Disconnect
        </button>
      </div>
    </div>
  );
}

export interface ConnectGateProps {
  /** Why this page needs a wallet, one sentence. */
  reason: ReactNode;
  /** Heading. Default "Connect your wallet". */
  title?: ReactNode;
  /** Heading level of the prompt; 1 when the page has no header of its own. Default 2. */
  level?: 1 | 2;
  /** Rendered once QoreX is connected. A function receives the owner account. */
  children: ReactNode | ((owner: OwnerAccount) => ReactNode);
}

/** Renders children only with a connected QoreX account; otherwise explains what to do. */
export function ConnectGate({ reason, title = "Connect your wallet", level = 2, children }: ConnectGateProps) {
  const { status, owner, connect, error, outdated } = useWallet();
  const H = `h${level}` as "h2";
  if (status === "connected" && owner) {
    return (
      <>
        {outdated && (
          <div className="gate-warning">
            <Callout tone="warning" title="Update QoreX">
              This QoreX version cannot sign transactions for websites. You can look around, but paying and linking need a newer QoreX.
            </Callout>
          </div>
        )}
        {typeof children === "function" ? children(owner) : children}
      </>
    );
  }
  return (
    <div className="gate">
      <span className="gate__icon">
        <Icon name="wallet" size={26} />
      </span>
      <H className="gate__title">{status === "absent" ? "Install QoreX to continue" : title}</H>
      <p className="gate__reason">{reason}</p>
      {status === "detecting" && (
        <p className="gate__status" aria-live="polite">
          <Spinner size={14} /> Looking for QoreX in this browser
        </p>
      )}
      {status === "absent" && <InstallQorex />}
      {(status === "disconnected" || status === "connecting") && (
        <div className="gate__actions">
          <Button icon="wallet" size="lg" onClick={() => void connect()} loading={status === "connecting"}>
            {status === "connecting" ? "Waiting for QoreX" : "Connect QoreX"}
          </Button>
          <p className="gate__fine">QoreX asks you to approve the connection. Folio never sees your keys.</p>
        </div>
      )}
      {error && status === "disconnected" && (
        <div className="gate__error">
          <Callout tone="error" live>
            {error}
          </Callout>
        </div>
      )}
    </div>
  );
}
