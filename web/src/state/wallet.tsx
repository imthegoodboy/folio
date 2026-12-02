import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  connectQorex,
  currentAccount,
  isQorexOutdated,
  sendWithMemo,
  waitForQorex,
  WalletError,
  type Broadcast,
  type OwnerAccount,
  type SendWithMemo,
} from "../lib/qorex";

export type WalletStatus = "detecting" | "absent" | "disconnected" | "connecting" | "connected";

export interface WalletApi {
  status: WalletStatus;
  /** The connected QoreX account (`address` qor1…, `evm` 0x…), or null. */
  owner: OwnerAccount | null;
  /** QoreX is installed but cannot sign transactions for websites. */
  outdated: boolean;
  /** Why the last connect attempt failed, as a sentence. */
  error: string | null;
  connect(): Promise<OwnerAccount | null>;
  disconnect(): void;
  /** Re-read the active QoreX account (QoreX emits no change events). */
  refresh(): Promise<OwnerAccount | null>;
  /** Sign and broadcast one MsgSend with a memo from the connected account. */
  send(request: Omit<SendWithMemo, "from">): Promise<Broadcast>;
}

const WalletContext = createContext<WalletApi | null>(null);

/** Only the preference "reconnect on load" is stored, never an address or key. */
const REMEMBER_KEY = "folio.wallet.connected";
const FOCUS_REFRESH_MS = 30_000;

const remembered = () => {
  try {
    return localStorage.getItem(REMEMBER_KEY) === "1";
  } catch {
    return false;
  }
};

const remember = (on: boolean) => {
  try {
    if (on) localStorage.setItem(REMEMBER_KEY, "1");
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // Storage unavailable (private mode): the person reconnects next time.
  }
};

export function WalletProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<WalletStatus>("detecting");
  const [owner, setOwner] = useState<OwnerAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);
  const lastRead = useRef(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const present = await waitForQorex();
      if (!live) return;
      if (!present) return setStatus("absent");
      setOutdated(isQorexOutdated());
      if (!remembered()) return setStatus("disconnected");
      try {
        const account = await currentAccount();
        if (!live) return;
        lastRead.current = Date.now();
        setOwner(account);
        setStatus("connected");
      } catch {
        if (live) setStatus("disconnected");
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const account = await currentAccount();
      lastRead.current = Date.now();
      setOwner((prev) => (prev?.address === account.address ? prev : account));
      setStatus("connected");
      return account;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (status !== "connected") return;
    const onFocus = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRead.current > FOCUS_REFRESH_MS) void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [status, refresh]);

  const connect = useCallback(async () => {
    setStatus("connecting");
    setError(null);
    try {
      const account = await connectQorex();
      remember(true);
      lastRead.current = Date.now();
      setOutdated(isQorexOutdated());
      setOwner(account);
      setStatus("connected");
      return account;
    } catch (err) {
      const e = err instanceof WalletError ? err : undefined;
      if (e?.code === "NOT_INSTALLED") {
        setStatus("absent");
        return null;
      }
      setError(e?.message ?? "QoreX did not connect.");
      setStatus("disconnected");
      return null;
    }
  }, []);

  const disconnect = useCallback(() => {
    remember(false);
    setOwner(null);
    setError(null);
    setStatus("disconnected");
  }, []);

  const send = useCallback(
    async (request: Omit<SendWithMemo, "from">) => {
      if (!owner) throw new WalletError("WRONG_ACCOUNT", "Connect QoreX first.");
      return sendWithMemo({ ...request, from: owner.address });
    },
    [owner],
  );

  const api = useMemo<WalletApi>(
    () => ({ status, owner, outdated, error, connect, disconnect, refresh, send }),
    [status, owner, outdated, error, connect, disconnect, refresh, send],
  );
  return <WalletContext.Provider value={api}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletApi {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>.");
  return ctx;
}
