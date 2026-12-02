import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Address, Hash } from "../components/Address";
import { Badge } from "../components/Badge";
import { Card, CardHeader } from "../components/Card";
import { Icon, type IconName } from "../components/Icon";
import { KeyValue } from "../components/KeyValue";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { Skeleton } from "../components/Skeleton";
import { BLOB_BASE, MARKET_ADDRESS, MARKET_DEPLOY_BLOCK, NETWORK, PQC_KEY_STATUS, PQC_VERIFY } from "../lib/config";
import { formatRelative } from "../lib/format";

export type Health = "checking" | "ok" | "degraded" | "down" | "unconfigured";

const HEALTH: Record<Health, { label: string; icon: IconName; variant: "solid" | "outline" | "dashed" | "muted" }> = {
  checking: { label: "Checking", icon: "clock", variant: "dashed" },
  ok: { label: "Working", icon: "check", variant: "outline" },
  degraded: { label: "Slow", icon: "alert", variant: "dashed" },
  down: { label: "Not answering", icon: "x", variant: "solid" },
  unconfigured: { label: "Not configured", icon: "minus", variant: "muted" },
};

export function HealthBadge({ health }: { health: Health }) {
  const h = HEALTH[health];
  return (
    <Badge variant={h.variant} icon={h.icon}>
      {h.label}
    </Badge>
  );
}

export interface StatusRowProps {
  icon: IconName;
  title: ReactNode;
  description?: ReactNode;
  health: Health;
  /** Right-hand detail, e.g. latency or block height. */
  detail?: ReactNode;
}

/** One dependency with its live state, written out in words. */
export function StatusRow({ icon, title, description, health, detail }: StatusRowProps) {
  return (
    <li className="srow">
      <span className="srow__icon" aria-hidden>
        <Icon name={icon} size={18} />
      </span>
      <div className="srow__main">
        <span className="srow__title">{title}</span>
        {description && <span className="srow__desc">{description}</span>}
      </div>
      <div className="srow__side">
        {detail && <span className="srow__detail">{detail}</span>}
        <HealthBadge health={health} />
      </div>
    </li>
  );
}

interface Probe {
  ok: boolean;
  ms: number;
  detail?: string;
}

async function probe(url: string, init?: RequestInit): Promise<Probe> {
  const t = performance.now();
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000), cache: "no-store" });
    return { ok: res.ok, ms: Math.round(performance.now() - t), detail: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, ms: Math.round(performance.now() - t), detail: err instanceof Error ? err.message : "No answer" };
  }
}

const healthOf = (p: Probe | undefined, loading: boolean): Health => (loading || !p ? "checking" : !p.ok ? "down" : p.ms > 3000 ? "degraded" : "ok");

interface RpcStatus {
  height: number;
  time?: number;
  network?: string;
}

async function rpcStatus(): Promise<RpcStatus> {
  const res = await fetch(`${NETWORK.rpc}/status`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = (await res.json()) as { result?: { node_info?: { network?: string }; sync_info?: { latest_block_height?: string; latest_block_time?: string } } };
  const t = j.result?.sync_info?.latest_block_time;
  return {
    height: Number(j.result?.sync_info?.latest_block_height ?? 0),
    time: t ? Math.floor(new Date(t).getTime() / 1000) : undefined,
    network: j.result?.node_info?.network,
  };
}

async function evmStatus(): Promise<{ block: number; chainId: number; ms: number }> {
  const t = performance.now();
  const call = (method: string) =>
    fetch(NETWORK.evmRpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    }).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as { result?: string; error?: { message?: string } };
      if (!j.result) throw new Error(j.error?.message ?? "No result");
      return parseInt(j.result, 16);
    });
  const [block, chainId] = await Promise.all([call("eth_blockNumber"), call("eth_chainId")]);
  return { block, chainId, ms: Math.round(performance.now() - t) };
}

export default function Status() {
  usePageTitle("Status");
  const rpc = useQuery({ queryKey: ["status", "rpc"], queryFn: rpcStatus, refetchInterval: 15_000, retry: 1 });
  const evm = useQuery({ queryKey: ["status", "evm"], queryFn: evmStatus, refetchInterval: 15_000, retry: 1 });
  const rest = useQuery({
    queryKey: ["status", "rest"],
    queryFn: () => probe(`${NETWORK.rest}/cosmos/base/tendermint/v1beta1/node_info`),
    refetchInterval: 30_000,
  });
  const rpcHealth = useQuery({ queryKey: ["status", "rpc-health"], queryFn: () => probe(`${NETWORK.rpc}/health`), refetchInterval: 30_000 });

  const rpcState: Health = rpc.isPending || rpcHealth.isPending ? "checking" : rpc.isError ? "down" : healthOf(rpcHealth.data, false);
  const evmState: Health = evm.isPending ? "checking" : evm.isError ? "down" : evm.data.chainId !== NETWORK.evmChainId ? "degraded" : evm.data.ms > 3000 ? "degraded" : "ok";
  const restState = healthOf(rest.data, rest.isPending);
  const states = [rpcState, evmState, restState];
  const overall = states.includes("checking") ? "checking" : states.every((s) => s === "ok") ? "ok" : states.includes("down") ? "down" : "degraded";

  return (
    <div className="container page">
      <PageHeader
        eyebrow="Status"
        title="System status"
        description="What Folio depends on, checked live from your browser every 15 seconds."
        actions={
          <span className="status-overall" aria-live="polite">
            {overall === "checking" ? "Checking" : overall === "ok" ? "All systems working" : overall === "down" ? "Something is not answering" : "Something is slow"}
            <HealthBadge health={overall} />
          </span>
        }
      />

      <div className="tiles">
        <Card className="tile">
          <span className="tile__label">QoreChain block</span>
          <span className="tile__value tabular">{rpc.data ? rpc.data.height.toLocaleString("en-US") : rpc.isError ? "Unavailable" : <Skeleton width="60%" height={30} />}</span>
          <span className="tile__foot">{rpc.data?.time ? `Produced ${formatRelative(rpc.data.time)}` : "\u00a0"}</span>
        </Card>
        <Card className="tile">
          <span className="tile__label">EVM block</span>
          <span className="tile__value tabular">{evm.data ? evm.data.block.toLocaleString("en-US") : evm.isError ? "Unavailable" : <Skeleton width="60%" height={30} />}</span>
          <span className="tile__foot">{evm.data ? `Chain id ${evm.data.chainId}` : "\u00a0"}</span>
        </Card>
        <Card className="tile">
          <span className="tile__label">Network</span>
          <span className="tile__value tile__value--sm">{rpc.data?.network ?? NETWORK.nativeChainId}</span>
          <span className="tile__foot">{NETWORK.name}</span>
        </Card>
      </div>

      <div className="grid-2 status-grid">
        <Card as="section" aria-labelledby="st-net">
          <CardHeader title={<span id="st-net">QoreChain testnet</span>} description="Public endpoints Folio reads from and sends to." />
          <ul className="srows">
            <StatusRow
              icon="blocks"
              title="RPC"
              description={NETWORK.rpc.replace("https://", "")}
              health={rpcState}
              detail={rpcHealth.data?.ok ? `${rpcHealth.data.ms} ms` : rpcHealth.data?.detail}
            />
            <StatusRow icon="server" title="REST API" description={NETWORK.rest.replace("https://", "")} health={restState} detail={rest.data?.ok ? `${rest.data.ms} ms` : rest.data?.detail} />
            <StatusRow
              icon="activity"
              title="EVM JSON-RPC"
              description={NETWORK.evmRpc.replace("https://", "")}
              health={evmState}
              detail={evm.data ? (evm.data.chainId === NETWORK.evmChainId ? `${evm.data.ms} ms` : `Wrong chain id ${evm.data.chainId}`) : evm.error?.message}
            />
          </ul>
        </Card>

        <Card as="section" aria-labelledby="st-folio">
          <CardHeader title={<span id="st-folio">Folio</span>} description="The contract and storage this build is configured with." />
          <KeyValue
            items={[
              {
                label: "FolioMarket",
                value: MARKET_ADDRESS ? <Address address={MARKET_ADDRESS} /> : <HealthBadge health="unconfigured" />,
                hint: MARKET_ADDRESS && MARKET_DEPLOY_BLOCK !== null ? `Deployed in block ${MARKET_DEPLOY_BLOCK.toLocaleString("en-US")}` : undefined,
              },
              {
                label: "Storage",
                value: BLOB_BASE ? <span className="mono">{BLOB_BASE.replace("https://", "")}</span> : <HealthBadge health="unconfigured" />,
                hint: BLOB_BASE ? "Public read; writes only through /api/upload with an ML-DSA-87 signature" : undefined,
              },
              { label: "pqcVerify", value: <Hash value={PQC_VERIFY} head={8} tail={6} name="pqcVerify address" />, hint: "Precompile that checks ML-DSA-87 signatures" },
              { label: "pqcKeyStatus", value: <Hash value={PQC_KEY_STATUS} head={8} tail={6} name="pqcKeyStatus address" />, hint: "Precompile that reads registered post-quantum keys" },
              { label: "Native chain id", value: NETWORK.nativeChainId, mono: true },
              { label: "EVM chain id", value: String(NETWORK.evmChainId), mono: true },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}
