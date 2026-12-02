import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ButtonLink } from "../components/Button";
import { Icon, type IconName } from "../components/Icon";
import { usePageTitle } from "../components/PageHeader";
import { StatsStrip, type Stat } from "../components/StatsStrip";

const STEPS: Array<{ icon: IconName; title: string; body: string }> = [
  {
    icon: "lock",
    title: "Encrypt in your browser",
    body: "Folio splits your file into 1 MiB chunks and encrypts each with AES-256-GCM under a fresh key, on your device. Only ciphertext is uploaded.",
  },
  {
    icon: "pen",
    title: "Sign and list it",
    body: "Your Folio key signs the price, the terms and the content root of the encrypted file with ML-DSA-87. The contract checks the signature with QoreChain's pqcVerify precompile.",
  },
  {
    icon: "box",
    title: "Buyer pays into escrow",
    body: "The payment waits in the FolioMarket contract. If the key is not delivered within the delivery window, the payment becomes refundable to the buyer.",
  },
  {
    icon: "key",
    title: "Key sealed to the buyer",
    body: "The file key is sealed to the buyer's Folio key with QoreSeal (ML-KEM-1024 + X25519). Their browser opens it, checks it against the chain and decrypts the file.",
  },
];

const STORED: Array<{ icon: IconName; text: ReactNode }> = [
  { icon: "lock", text: "Encrypted chunks: AES-256-GCM, unreadable without the file key" },
  { icon: "key", text: "Key envelopes sealed to specific Folio keys with ML-KEM-1024 + X25519" },
  { icon: "fileText", text: "The listing details you publish: title, description, price, type and size" },
  { icon: "hash", text: "On chain: terms, purchases, payments and SHA3-256 commitments" },
];

const OPENED: Array<{ icon: IconName; text: ReactNode }> = [
  { icon: "file", text: "The original file with its name, decrypted in their own browser" },
  { icon: "checkCircle", text: "Proof the key matches the commitment the seller signed" },
  { icon: "checkCircle", text: "Proof every chunk matches the content root on chain" },
  { icon: "download", text: "A viewer for PDFs, images, audio, video and text, plus a download" },
];

const SECURITY: Array<{ icon: IconName; title: string; body: string }> = [
  {
    icon: "shield",
    title: "Post-quantum key sealing",
    body: "QoreSeal combines ML-KEM-1024 (FIPS 203) with X25519. An attacker has to break both to recover a file key.",
  },
  {
    icon: "pen",
    title: "Signatures the contract checks",
    body: "Listings, purchases, deliveries, disputes and shares carry ML-DSA-87 (FIPS 204) signatures, verified on chain by the pqcVerify precompile.",
  },
  {
    icon: "hash",
    title: "Integrity you can check",
    body: "Every chunk has a SHA3-256 commitment and the listing records a content root. The buyer's browser checks all of them and shows any mismatch.",
  },
  {
    icon: "box",
    title: "Escrow without an operator",
    body: "FolioMarket has no admin, no owner, no pause switch, no fee and no upgrade path. Payouts and refunds are pulled by the people they belong to.",
  },
  {
    icon: "lock",
    title: "Keys stay on your device",
    body: "Your Folio key's recovery phrase is encrypted with AES-256-GCM under an Argon2id key, decrypted only in a Web Worker, and locks after 15 minutes idle.",
  },
  {
    icon: "wallet",
    title: "QoreX signs only transfers",
    body: "Your QoreX wallet signs plain bank sends with a memo: topping up and linking your Folio key. It never signs contract calls.",
  },
];

const AUDIENCES: Array<{ icon: IconName; title: string; body: string }> = [
  {
    icon: "pen",
    title: "Creators",
    body: "Sell e-books, presets, sample packs, templates and lessons. Payment arrives through escrow, and Folio takes no fee.",
  },
  {
    icon: "fileText",
    title: "Researchers",
    body: "Share reports and preprints with buyers or reviewers. The content root on chain records exactly what you delivered.",
  },
  {
    icon: "grid",
    title: "Data sellers",
    body: "Sell CSV and JSON exports. Publish a new version and earlier buyers receive it too, resealed to their Folio keys.",
  },
  {
    icon: "users",
    title: "Teams",
    body: "Send a file to up to 32 QoreX accounts at once, without a payment. Only their Folio keys can open it.",
  },
];

const FAQ: Array<{ q: string; a: ReactNode }> = [
  {
    q: "Can Folio read my file?",
    a: "No. The file is encrypted in your browser before it is uploaded. The file key is only ever stored sealed: to your own Folio keys, to delivery bots you authorise, and to each buyer.",
  },
  {
    q: "What happens if the seller never delivers?",
    a: "Each listing has a delivery window, from one minute to seven days. Once it passes without a delivery, anyone can trigger the refund, and the payment is credited back to the buyer, who can withdraw it at any time.",
  },
  {
    q: "Can a buyer pass the file on after opening it?",
    a: "Yes. Folio is not DRM: once a buyer has decrypted the file, they have it. Folio keeps the file unreadable in storage and in transit, makes sure only the buyer can open it, and proves what was delivered.",
  },
  {
    q: "What is public?",
    a: (
      <>
        The listing details the seller publishes, and everything on chain: prices, purchases, addresses, timings and hashes. The file contents and the keys
        are not. The <Link to="/how-it-works#public">full list</Link> is on the How it works page.
      </>
    ),
  },
  {
    q: "What is a Folio key?",
    a: "A separate account that Folio creates in your browser and links to your QoreX account. It registers its own ML-DSA-87 and ML-KEM-1024 keys, receives files sealed to you, and signs your contract calls, so QoreX only has to sign transfers.",
  },
  {
    q: "Is this real money?",
    a: "No. Folio runs on the QoreChain testnet, and test QOR has no value.",
  },
  {
    q: "Has the cryptography been reviewed?",
    a: "Folio uses standard algorithms (ML-KEM-1024, ML-DSA-87, X25519, AES-256-GCM, SHA3-256, Argon2id). QoreSeal, the library that combines them, is pending external review. Treat Folio as testnet software.",
  },
  {
    q: "What does it cost?",
    a: "Folio charges nothing. You pay QoreChain network fees in test QOR. Linking a Folio key sends it a top-up from your QoreX account (3 QOR by default) so it can pay for its own transactions.",
  },
];

export interface HomeProps {
  /** Live numbers from FolioMarket `stats()`; the strip renders nothing without them. */
  stats?: Stat[] | null;
}

function FlowDiagram() {
  return (
    <figure className="flow" aria-labelledby="flow-caption">
      <div className="flow__row">
        <div className="flow__node">
          <span className="flow__icon">
            <Icon name="user" size={20} />
          </span>
          <span className="flow__title">Seller's browser</span>
          <span className="flow__text">Encrypts the file and signs the listing</span>
        </div>
        <div className="flow__link" aria-hidden>
          <span className="flow__wire" />
          <span className="flow__tag">ciphertext</span>
        </div>
        <div className="flow__node flow__node--store">
          <span className="flow__icon">
            <Icon name="server" size={20} />
          </span>
          <span className="flow__title">Folio storage</span>
          <span className="flow__text">Holds encrypted chunks and sealed keys</span>
          <span className="flow__noise" aria-hidden />
        </div>
        <div className="flow__link" aria-hidden>
          <span className="flow__wire" />
          <span className="flow__tag">sealed key</span>
        </div>
        <div className="flow__node flow__node--open">
          <span className="flow__icon">
            <Icon name="unlock" size={20} />
          </span>
          <span className="flow__title">Buyer's browser</span>
          <span className="flow__text">Opens the key, checks and decrypts</span>
        </div>
      </div>
      <div className="flow__chain">
        <Icon name="blocks" size={18} />
        <span>
          <strong>FolioMarket on QoreChain</strong> holds the payment in escrow and verifies every ML-DSA-87 signature
        </span>
      </div>
      <figcaption id="flow-caption" className="visually-hidden">
        The seller's browser uploads only ciphertext to Folio storage. The buyer's browser receives a key sealed to it and decrypts the file. The FolioMarket
        contract on QoreChain holds the payment and verifies signatures.
      </figcaption>
    </figure>
  );
}

export function Home({ stats }: HomeProps) {
  usePageTitle(undefined);
  return (
    <div className="home">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero__grid" aria-hidden />
        <div className="container hero__inner">
          <p className="hero__eyebrow">
            <span className="hero__eyebrow-dot" aria-hidden />
            On the QoreChain testnet
          </p>
          <h1 className="hero__title" id="hero-title">
            <span className="hero__line">Sell a file.</span> <span className="hero__line">Only the buyer can open it.</span>
          </h1>
          <p className="hero__lede">
            Folio encrypts your file in your browser before it is uploaded. When someone buys it, the key is sealed to them with ML-KEM-1024, and their payment
            waits in escrow until they have it.
          </p>
          <div className="hero__actions">
            <ButtonLink to="/sell" size="lg" iconAfter="arrowRight">
              Sell a file
            </ButtonLink>
            <ButtonLink to="/explore" size="lg" variant="secondary">
              Explore files
            </ButtonLink>
          </div>
          <p className="hero__fine">Works with the QoreX wallet. Test QOR only.</p>
          <FlowDiagram />
        </div>
      </section>

      <div className="container">
        <StatsStrip stats={stats} />
      </div>

      <section className="band" aria-labelledby="steps-title">
        <div className="container">
          <div className="band__head">
            <p className="eyebrow">How it works</p>
            <h2 className="band__title" id="steps-title">
              Four steps, all checked by the chain
            </h2>
          </div>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="steps__item">
                <div className="steps__top">
                  <span className="steps__num">{String(i + 1).padStart(2, "0")}</span>
                  <Icon name={s.icon} size={20} />
                </div>
                <h3 className="steps__title">{s.title}</h3>
                <p className="steps__body">{s.body}</p>
              </li>
            ))}
          </ol>
          <p className="band__more">
            <Link to="/how-it-works">
              Read the full explanation <Icon name="arrowRight" size={16} />
            </Link>
          </p>
        </div>
      </section>

      <section className="band band--alt" aria-labelledby="sees-title">
        <div className="container">
          <div className="band__head">
            <p className="eyebrow">Two views of the same file</p>
            <h2 className="band__title" id="sees-title">
              What the server sees, and what the buyer sees
            </h2>
          </div>
          <div className="sees">
            <article className="sees__card">
              <div className="sees__visual sees__visual--cipher" aria-hidden>
                <span className="sees__blocks" />
                <Icon name="lock" size={28} />
              </div>
              <h3 className="sees__title">Folio storage and the chain</h3>
              <ul className="sees__list">
                {STORED.map((item, i) => (
                  <li key={i}>
                    <Icon name={item.icon} size={18} />
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
              <p className="sees__never">
                <Icon name="eyeOff" size={18} />
                Never: the contents, the file key, or your recovery phrase.
              </p>
            </article>
            <article className="sees__card sees__card--open">
              <div className="sees__visual sees__visual--open" aria-hidden>
                <span className="sees__page">
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
              </div>
              <h3 className="sees__title">The buyer, and only the buyer</h3>
              <ul className="sees__list">
                {OPENED.map((item, i) => (
                  <li key={i}>
                    <Icon name={item.icon} size={18} />
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
              <p className="sees__never">
                <Icon name="info" size={18} />
                Any mismatch is shown to the buyer, never skipped.
              </p>
            </article>
          </div>
        </div>
      </section>

      <section className="band" aria-labelledby="security-title">
        <div className="container">
          <div className="band__head band__head--split">
            <div>
              <p className="eyebrow">Security</p>
              <h2 className="band__title" id="security-title">
                Built for after Q-Day, honest about today
              </h2>
            </div>
            <p className="band__lede">
              Folio protects files against people who record traffic now and break classical cryptography later. It does not stop a buyer from sharing what
              they bought.{" "}
              <Link to="/how-it-works#limits">Read the limits</Link>.
            </p>
          </div>
          <ul className="features">
            {SECURITY.map((f) => (
              <li key={f.title} className="features__item">
                <span className="features__icon">
                  <Icon name={f.icon} size={20} />
                </span>
                <h3 className="features__title">{f.title}</h3>
                <p className="features__body">{f.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="band band--alt" aria-labelledby="who-title">
        <div className="container">
          <div className="band__head">
            <p className="eyebrow">Who it's for</p>
            <h2 className="band__title" id="who-title">
              For anyone who sells or sends files that matter
            </h2>
          </div>
          <ul className="audiences">
            {AUDIENCES.map((a) => (
              <li key={a.title} className="audiences__item">
                <Icon name={a.icon} size={22} />
                <h3 className="audiences__title">{a.title}</h3>
                <p className="audiences__body">{a.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="band" aria-labelledby="faq-title">
        <div className="container faq-wrap">
          <div className="band__head">
            <p className="eyebrow">Questions</p>
            <h2 className="band__title" id="faq-title">
              Frequently asked
            </h2>
          </div>
          <div className="faq">
            {FAQ.map((f) => (
              <details key={f.q} className="faq__item">
                <summary className="faq__q">
                  <span>{f.q}</span>
                  <Icon name="plus" size={18} className="faq__icon" />
                </summary>
                <div className="faq__a">{f.a}</div>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="cta" aria-labelledby="cta-title">
        <div className="container cta__inner">
          <h2 className="cta__title" id="cta-title">
            Your file, sealed to the person who paid for it.
          </h2>
          <div className="cta__actions">
            <ButtonLink to="/sell" size="lg" iconAfter="arrowRight">
              Sell a file
            </ButtonLink>
            <ButtonLink to="/send" size="lg" variant="secondary">
              Send one privately
            </ButtonLink>
          </div>
        </div>
      </section>
    </div>
  );
}
