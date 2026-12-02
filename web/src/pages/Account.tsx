import type { ReactNode } from "react";
import { Address } from "../components/Address";
import { Card, CardHeader } from "../components/Card";
import { Icon } from "../components/Icon";
import { KeyValue } from "../components/KeyValue";
import { FolioKeyList } from "../components/market/FolioKeys";
import { MarketRequired } from "../components/market/MarketRequired";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { ConnectGate } from "../components/WalletButton";
import { formatUqor } from "../lib/format";
import type { OwnerAccount } from "../lib/qorex";
import { loading, type Remote } from "../lib/remote";
import type { FolioKeySummary } from "../types";

export interface AccountViewProps {
  owner: OwnerAccount;
  /** Native balance of the QoreX account, in uqor. */
  ownerBalanceUqor?: bigint;
  keys: Remote<FolioKeySummary[]>;
  renderKeyActions?: (k: FolioKeySummary) => ReactNode;
  /** "Create a Folio key" button (opens the setup flow). */
  createAction?: ReactNode;
  /** The setup flow while it runs (PassphraseForm, RecoveryKit, AccountSetupSteps). */
  setup?: ReactNode;
}

export function AccountView({ owner, ownerBalanceUqor, keys, renderKeyActions, createAction, setup }: AccountViewProps) {
  return (
    <div className="account">
      <div className="account__main">
        <Card as="section" aria-labelledby="acc-owner">
          <CardHeader title={<span id="acc-owner">Your QoreX account</span>} description="Buys, sells and receives payouts and refunds. Its keys stay in QoreX." />
          <KeyValue
            items={[
              { label: "Address", value: <Address address={owner.address} head={14} tail={8} /> },
              { label: "EVM address", value: <Address address={owner.evm} head={12} tail={8} /> },
              ...(ownerBalanceUqor !== undefined ? [{ label: "Balance", value: formatUqor(ownerBalanceUqor, 4), mono: true }] : []),
            ]}
          />
        </Card>

        <Card as="section" aria-labelledby="acc-keys">
          <CardHeader
            title={<span id="acc-keys">Folio keys</span>}
            description="Accounts created in your browsers and linked to your QoreX account. Files are sealed to them."
            actions={createAction}
          />
          {setup ?? <FolioKeyList state={keys} renderActions={renderKeyActions} emptyActions={createAction} />}
        </Card>
      </div>

      <aside className="account__side" aria-label="About Folio keys">
        <Card raised>
          <h2 className="aside-title">How your keys are kept</h2>
          <ul className="aside-list">
            <li>
              <Icon name="lock" size={18} />
              <span>The recovery phrase is encrypted with AES-256-GCM under an Argon2id key from your passphrase.</span>
            </li>
            <li>
              <Icon name="shield" size={18} />
              <span>It is decrypted only inside a Web Worker, never in the page.</span>
            </li>
            <li>
              <Icon name="clock" size={18} />
              <span>The key locks after 15 minutes without activity.</span>
            </li>
            <li>
              <Icon name="link" size={18} />
              <span>Lost a device? Link a new key; your purchases are delivered to it again. Stolen? Unlink the old one.</span>
            </li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}

export default function Account() {
  usePageTitle("Account");
  return (
    <div className="container page">
      <PageHeader title="Account" description="Your QoreX account and the Folio keys that act for it." />
      <ConnectGate reason="Folio keys are linked to your QoreX account, which approves each link.">
        {(owner) => (
          <MarketRequired what="your Folio keys">
            <AccountView owner={owner} keys={loading()} />
          </MarketRequired>
        )}
      </ConnectGate>
    </div>
  );
}
