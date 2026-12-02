import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Callout } from "../components/Callout";
import { Icon } from "../components/Icon";
import { usePageTitle } from "../components/PageHeader";
import { explorerAddress, MARKET_ADDRESS, NETWORK, REPO } from "../lib/config";

const TOC: Array<[string, string]> = [
  ["overview", "Overview"],
  ["accounts", "Accounts and Folio keys"],
  ["encryption", "Encrypting a file"],
  ["listing", "Listing"],
  ["escrow", "Escrow and its states"],
  ["delivery", "Delivery"],
  ["opening", "Opening a file"],
  ["sharing", "Sending without a sale"],
  ["public", "What is public"],
  ["limits", "Honest limits"],
  ["reference", "Cryptography reference"],
];

function H2({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="doc__h2">
      <a href={`#${id}`} className="doc__anchor" aria-hidden tabIndex={-1}>
        #
      </a>
      {children}
    </h2>
  );
}

const TRANSITIONS: Array<{ from: string; to: string; who: string; when: string }> = [
  { from: "Paid", to: "Delivered", who: "The seller's Folio key or an authorised delivery bot", when: "Within the delivery window" },
  { from: "Paid", to: "Refunded", who: "Anyone, including the buyer", when: "After the delivery window passed without a delivery" },
  { from: "Paid or Delivered", to: "Refunded", who: "The seller (cancel)", when: "Any time before release" },
  { from: "Delivered", to: "Released", who: "The buyer (confirm)", when: "Any time" },
  { from: "Delivered", to: "Released", who: "Anyone", when: "Once the dispute window ends; at once if the listing has none" },
  { from: "Delivered", to: "Disputed", who: "The buyer", when: "Before the dispute window ends, if the listing names an arbiter" },
  { from: "Disputed", to: "Resolved", who: "The listing's arbiter", when: "Any time; the arbiter chooses the buyer's share" },
];

const PUBLIC_ROWS: Array<{ what: string; where: string; readable: string }> = [
  { what: "Listing terms: price, copies, windows, arbiter, seller", where: "Chain", readable: "Public" },
  { what: "Content root, key commitment and metadata hash", where: "Chain", readable: "Public (hashes only)" },
  { what: "Purchases: buyer, seller, price, version, timings, status", where: "Chain", readable: "Public" },
  { what: "Envelope hashes of delivered keys and shares, and who received them", where: "Chain", readable: "Public (hashes only)" },
  { what: "Links between QoreX accounts and Folio keys", where: "Chain", readable: "Public" },
  { what: "Title, description, category, tags, file type and size", where: "Storage", readable: "Public" },
  { what: "File name, page count, preview image, fingerprint", where: "Storage", readable: "Public only if the seller chooses" },
  { what: "Recipient cards (public ML-KEM and X25519 keys)", where: "Storage", readable: "Public" },
  { what: "File chunks and the manifest (name, type, chunk list)", where: "Storage", readable: "Encrypted" },
  { what: "File keys, licences and share envelopes", where: "Storage", readable: "Sealed to named Folio keys" },
  { what: "Your Folio key's recovery phrase", where: "Your browser only", readable: "Encrypted with your passphrase" },
];

const REFERENCE: Array<{ name: string; standard: string; use: string }> = [
  { name: "ML-KEM-1024", standard: "FIPS 203", use: "Seals file keys to Folio keys, combined with X25519 (QoreSeal hybrid mode)" },
  { name: "X25519", standard: "RFC 7748", use: "Classical half of the hybrid seal" },
  { name: "ML-DSA-87", standard: "FIPS 204", use: "Signs every contract call and every upload; verified by pqcVerify on chain" },
  { name: "AES-256-GCM", standard: "NIST SP 800-38D", use: "Encrypts file chunks, the manifest and the stored recovery phrase" },
  { name: "SHA3-256", standard: "FIPS 202", use: "Chunk commitments, content root, key commitment, metadata and envelope hashes" },
  { name: "Argon2id", standard: "RFC 9106", use: "Turns your passphrase into the key that protects the recovery phrase (64 MiB, 3 passes)" },
  { name: "secp256k1", standard: "SEC 2", use: "Classical half of QoreChain's hybrid transaction signatures" },
];

export default function HowItWorks() {
  usePageTitle("How it works");
  return (
    <div className="container page">
      <header className="doc-hero">
        <p className="eyebrow">How it works</p>
        <h1 className="doc-hero__title">How Folio keeps a file between the seller and the buyer</h1>
        <p className="doc-hero__lede">
          A precise account of what happens to a file, a key and a payment, who can read what, and where the protection ends. Everything described here runs in
          your browser or in the FolioMarket contract; the code is on{" "}
          <a href={REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
          .
        </p>
      </header>

      <div className="doc">
        <nav className="doc__toc" aria-label="On this page">
          <p className="doc__toc-title">On this page</p>
          <ol>
            {TOC.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`}>{label}</a>
              </li>
            ))}
          </ol>
        </nav>

        <article className="doc__body">
          <section aria-labelledby="overview">
            <H2 id="overview">Overview</H2>
            <p>
              A seller's browser encrypts a file and uploads only ciphertext. The seller's Folio key lists it in the FolioMarket contract on the{" "}
              {NETWORK.name} with a post-quantum signature. A buyer pays into the contract. The seller's browser, or a delivery bot the seller authorised, then
              seals the file key to the buyer with ML-KEM-1024 and records the delivery on chain. The buyer's browser opens the key, checks it and every chunk
              against what the seller signed, and decrypts the file. The payment is released to the seller, refunded, or split by an arbiter, following rules
              the contract enforces.
            </p>
            <p>
              Folio's storage and its upload endpoint cannot decrypt anything. Storage holds ciphertext and sealed envelopes; the upload endpoint only
              checks that each upload is signed by a registered, linked Folio key and writes it under that key's own folder. A delivery bot is different: a
              seller who authorises one also seals their file keys to it, so it can open them and deliver while the seller is away. Sellers who do not want
              that deliver from their own browser.
            </p>
          </section>

          <section aria-labelledby="accounts">
            <H2 id="accounts">Accounts and Folio keys</H2>
            <p>Folio uses two kinds of account for each person.</p>
            <dl className="doc__defs">
              <div>
                <dt>Your QoreX account</dt>
                <dd>
                  Your identity: <code>qor1…</code> on QoreChain, the same 20 bytes as <code>0x…</code> on its EVM. You buy, sell, receive payouts and refunds
                  as this account. Its keys stay in QoreX, which signs only plain bank sends with a memo.
                </dd>
              </div>
              <div>
                <dt>A Folio key</dt>
                <dd>
                  A second account, created in your browser from a fresh recovery phrase. It registers its own ML-DSA-87 signing key and ML-KEM-1024 sealing
                  key on chain, publishes a recipient card, opens an EVM window limited to FolioMarket, and sends every contract call for you. Files are
                  sealed to it. You can have one per device.
                </dd>
              </div>
            </dl>
            <h3 className="doc__h3">Linking</h3>
            <p>
              To link a new Folio key, QoreX sends it a top-up (3 QOR by default) with the memo{" "}
              <code>folio:v1:link:&lt;folio key&gt;:&lt;market&gt;</code>. QoreX signs it with both secp256k1 and ML-DSA-87, as QoreChain requires. The Folio
              key hands that transaction to the contract, which checks the memo and your ML-DSA-87 signature with the <code>pqcVerify</code> precompile, and
              records the link. A proof can be used once, and a key linked to one account cannot be moved to another.
            </p>
            <h3 className="doc__h3">On this device</h3>
            <p>
              The recovery phrase is encrypted with AES-256-GCM under a key derived from your passphrase with Argon2id (64 MiB of memory, 3 passes) and kept in
              this browser's IndexedDB. It is decrypted only inside a Web Worker; the page itself never holds it after setup. The key locks after 15 minutes
              without activity.
            </p>
            <h3 className="doc__h3">Losing a device</h3>
            <p>
              At creation you download a recovery kit once. If a device is lost, link a new Folio key: deliverers seal your purchases again to the new key. If
              a device is stolen, unlink its key with a 1 uqor send to yourself carrying the memo <code>folio:v1:unlink:&lt;folio key&gt;:&lt;market&gt;</code>
              ; from then on it cannot act for you or receive new deliveries.
            </p>
          </section>

          <section aria-labelledby="encryption">
            <H2 id="encryption">Encrypting a file</H2>
            <ol className="doc__steps">
              <li>Your browser picks a random 32-byte file key for this version and a random 16-byte file id.</li>
              <li>
                The file is cut into 1 MiB chunks. Each chunk is encrypted with AES-256-GCM, bound to the file id and its position, and gets SHA3-256
                commitments to its ciphertext and plaintext.
              </li>
              <li>
                A manifest with the file name, type, size and every chunk's commitments is encrypted the same way, so the name is not readable in storage.
              </li>
              <li>
                The <strong>content root</strong> is the SHA3-256 of the file id and the ciphertext commitments of the manifest and every chunk. The{" "}
                <strong>key commitment</strong> is the SHA3-256 of the file id, the version and the file key.
              </li>
              <li>
                The file key is sealed to your own Folio keys and any delivery bots you authorised, and the sealed copy is uploaded with the chunks. Nothing
                readable leaves your browser, except the listing details you choose to publish.
              </li>
            </ol>
            <p>
              Optionally, the seller publishes a <strong>fingerprint</strong>: the SHA3-256 of the whole plaintext. It lets anyone holding a copy check that it
              is authentic on the <Link to="/verify">Verify</Link> page. It also lets anyone test a guess of the contents, so it is off by default.
            </p>
          </section>

          <section aria-labelledby="listing">
            <H2 id="listing">Listing</H2>
            <p>
              The listing records the price, the number of copies, the delivery window (1 minute to 7 days), the dispute window (up to 30 days), the arbiter,
              the content root, the key commitment and the hash of the public metadata. Your Folio key signs these fields with ML-DSA-87 under a message that
              also names the contract, your key, a nonce and a deadline at most an hour ahead, so a signature cannot be replayed elsewhere or later.
            </p>
            <p>
              The contract reads your Folio key's registered public key with the <code>pqcKeyStatus</code> precompile and checks the signature with{" "}
              <code>pqcVerify</code>. Updating the price or publishing a new version works the same way. A dispute window requires an arbiter, and the seller
              cannot be their own arbiter.
            </p>
          </section>

          <section aria-labelledby="escrow">
            <H2 id="escrow">Escrow and its states</H2>
            <p>
              When you buy, your Folio key sends the exact price to FolioMarket with a signed purchase that names the listing version. The contract holds the
              money. No one, including Folio, can take it out except along these paths.
            </p>
            <div className="states" role="img" aria-label="Purchase states: Paid leads to Delivered or Refunded. Delivered leads to Released, Refunded or Disputed. Disputed leads to Resolved.">
              <div className="states__col">
                <span className="states__box states__box--start">Paid</span>
              </div>
              <div className="states__arrow" aria-hidden>
                <Icon name="arrowRight" size={18} />
              </div>
              <div className="states__col">
                <span className="states__box">Delivered</span>
                <span className="states__box states__box--end states__box--alt">Refunded</span>
              </div>
              <div className="states__arrow" aria-hidden>
                <Icon name="arrowRight" size={18} />
              </div>
              <div className="states__col">
                <span className="states__box states__box--end">Released</span>
                <span className="states__box">Disputed</span>
              </div>
              <div className="states__arrow" aria-hidden>
                <Icon name="arrowRight" size={18} />
              </div>
              <div className="states__col">
                <span className="states__box states__box--end">Resolved</span>
              </div>
            </div>
            <div className="table-wrap" tabIndex={0} aria-label="State transitions">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">From</th>
                    <th scope="col">To</th>
                    <th scope="col">Who</th>
                    <th scope="col">When</th>
                  </tr>
                </thead>
                <tbody>
                  {TRANSITIONS.map((t, i) => (
                    <tr key={i}>
                      <td>{t.from}</td>
                      <td>
                        <strong>{t.to}</strong>
                      </td>
                      <td>{t.who}</td>
                      <td>{t.when}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Released, refunded and resolved amounts are credited inside the contract. Anyone can trigger the withdrawal of a credit, and it is always paid to
              the account it belongs to. The contract has no admin, no owner, no pause switch, no fee and no upgrade path.
            </p>
          </section>

          <section aria-labelledby="delivery">
            <H2 id="delivery">Delivery</H2>
            <p>
              A deliverer is any of the seller's active Folio keys, or a bot the seller authorised on chain. It reads the buyer's recipient card from storage
              and checks it against the ML-DSA-87 and ML-KEM-1024 keys the buyer's Folio key registered on chain. It opens the file key sealed to itself,
              checks it against the key commitment, and seals it to the buyer as a <strong>licence</strong>.
            </p>
            <p>
              The licence is bound to the chain, the contract, the purchase, the listing, the version and the recipient, so it cannot be reused for another
              purchase or person: opening it with any other binding fails. Its SHA3-256 is recorded on chain in the <code>Delivered</code> event. The same
              process redelivers to a buyer's new device, and delivers newer versions of a listing to earlier buyers.
            </p>
          </section>

          <section aria-labelledby="opening">
            <H2 id="opening">Opening a file</H2>
            <p>The buyer's browser runs these checks and shows each result. A failed check stops the process and is reported, never ignored.</p>
            <ul className="doc__checks">
              <li>
                <Icon name="checkCircle" size={18} /> The licence's hash matches the <code>Delivered</code> event on chain.
              </li>
              <li>
                <Icon name="checkCircle" size={18} /> The opened file key matches the key commitment the seller signed.
              </li>
              <li>
                <Icon name="checkCircle" size={18} /> The manifest and every chunk match their commitments and the content root.
              </li>
              <li>
                <Icon name="checkCircle" size={18} /> When the seller published one, the decrypted file matches the fingerprint.
              </li>
            </ul>
            <p>Decryption happens in memory. The file is shown in the built-in viewer or saved with its original name.</p>
          </section>

          <section aria-labelledby="sharing">
            <H2 id="sharing">Sending without a sale</H2>
            <p>
              <Link to="/send">Send</Link> encrypts a file the same way and seals its key to every active Folio key of up to 32 QoreX accounts, in one signed
              contract call. Recipients find it in their <Link to="/inbox">Inbox</Link>. There is no payment and no escrow.
            </p>
          </section>

          <section aria-labelledby="public">
            <H2 id="public">What is public</H2>
            <p>QoreChain is a public ledger and Folio's storage is publicly readable. This is what anyone can see, and what stays sealed.</p>
            <div className="table-wrap" tabIndex={0} aria-label="What is public">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">What</th>
                    <th scope="col">Where</th>
                    <th scope="col">Readable by</th>
                  </tr>
                </thead>
                <tbody>
                  {PUBLIC_ROWS.map((r) => (
                    <tr key={r.what}>
                      <td>{r.what}</td>
                      <td>{r.where}</td>
                      <td>{r.readable}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              You can see exactly what is stored for any listing on its <Link to="/inspect">inspection page</Link>.
            </p>
          </section>

          <section aria-labelledby="limits">
            <H2 id="limits">Honest limits</H2>
            <div className="doc__limits">
              <Callout tone="warning" title="Folio is not DRM">
                Once a buyer decrypts a file, they have a normal copy and can share it. Folio controls who can open the file from storage, not what happens
                after.
              </Callout>
              <Callout tone="warning" title="Metadata is public">
                Titles, descriptions, prices, sizes, purchases, addresses and timings are visible to anyone. Do not put secrets in a listing's public details.
              </Callout>
              <Callout tone="warning" title="QoreSeal is pending external review">
                The algorithms are standard, but QoreSeal, the library that combines them, has not been externally reviewed yet. Folio runs on the testnet,
                and test QOR has no value.
              </Callout>
              <Callout tone="info" title="A content root proves sameness, not quality">
                The checks prove the buyer received exactly what the seller listed. They cannot prove it is what the description promised. That is what the
                dispute window and the arbiter are for, and the arbiter is a person both sides have to trust.
              </Callout>
              <Callout tone="info" title="Delivery needs a deliverer online">
                Keys are delivered by the seller's browser or by a delivery bot. If neither runs within the delivery window, the buyer gets a refund, not the
                file.
              </Callout>
              <Callout tone="info" title="Your device is part of the trust">
                Decrypted files and unlocked keys live in your browser's memory. Malware or a malicious browser extension on your device can read them.
              </Callout>
            </div>
          </section>

          <section aria-labelledby="reference">
            <H2 id="reference">Cryptography reference</H2>
            <div className="table-wrap" tabIndex={0} aria-label="Algorithms">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Algorithm</th>
                    <th scope="col">Standard</th>
                    <th scope="col">Used for</th>
                  </tr>
                </thead>
                <tbody>
                  {REFERENCE.map((r) => (
                    <tr key={r.name}>
                      <td>
                        <strong>{r.name}</strong>
                      </td>
                      <td className="nowrap">{r.standard}</td>
                      <td>{r.use}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              QoreChain precompiles used by the contract: <code>pqcVerify</code> at <code className="mono">0x…0a01</code> and <code>pqcKeyStatus</code> at{" "}
              <code className="mono">0x…0a02</code>.
              {MARKET_ADDRESS && (
                <>
                  {" "}
                  FolioMarket is at{" "}
                  <a href={explorerAddress(MARKET_ADDRESS)} target="_blank" rel="noreferrer" className="mono">
                    {MARKET_ADDRESS}
                  </a>
                  .
                </>
              )}
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
