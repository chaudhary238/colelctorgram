"use client";

/**
 * AI tokens: balance, packs, history. Reached from My Space, its menu, Settings, and Add to
 * database when tokens run out (?from=add returns there after paying). Prices come from the
 * server; the payment itself happens in Razorpay's own window (UPI, cards, net banking), and
 * tokens are added only once the server has confirmed the money.
 */
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { UserRound } from "lucide-react";
import { DetailHeader } from "@/components/DetailHeader";
import { SectionLabel } from "@/components/ui";
import { fireToast } from "@/components/gamification";
import { api } from "@/lib/api";
import { track } from "@/lib/analytics";
import { useUser } from "@/lib/auth-context";
import { setTokens, useTokens, type TokenBalance } from "@/lib/tokens";

interface Order { id: string; tokens: number; amount: number; currency: string; demo: boolean; gateway_order_id: string | null; gateway_key: string | null }
interface OrderState extends TokenBalance { status: "created" | "paid"; tokens: number }
interface Event { id: string; kind: "free" | "scan" | "refund" | "purchase" | "admin"; delta: number; created_at: string }
interface Paid { razorpay_payment_id: string; razorpay_signature: string }
type Checkout = new (o: Record<string, unknown>) => { open: () => void };

const KIND: Record<Event["kind"], string> = { free: "Free tokens", scan: "AI scan", refund: "Returned: scan gave no result", purchase: "Bought", admin: "From the Scorred team" };
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function loadCheckout(): Promise<Checkout> {
  const w = window as unknown as { Razorpay?: Checkout };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => (w.Razorpay ? ok(w.Razorpay) : no(new Error("Couldn't open the payment page. Please try again.")));
    s.onerror = () => { s.remove(); no(new Error("Couldn't open the payment page. Check your internet and try again.")); };
    document.head.appendChild(s);
  });
}

/** Opens the gateway window. null = the user closed it without paying. */
async function pay(o: Order, handle: string): Promise<Paid | null> {
  const Razorpay = await loadCheckout();
  return new Promise((done) => {
    new Razorpay({
      key: o.gateway_key, order_id: o.gateway_order_id, amount: o.amount, currency: o.currency,
      name: "Scorred", description: `${o.tokens} AI tokens for @${handle}`, theme: { color: "#FF2442" },
      handler: (r: Paid) => done(r),
      modal: { ondismiss: () => done(null) },
    }).open();
  });
}

function TokensInner() {
  const router = useRouter();
  const fromAdd = useSearchParams().get("from") === "add";
  const { user } = useUser();
  const { tokens, failed } = useTokens();
  const [pick, setPick] = useState("p100");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const balance = tokens?.balance;
  useEffect(() => {
    if (balance === undefined) return;
    api.get<{ items: Event[] }>("/tokens/history").then((r) => setEvents(r.items)).catch(() => {});
  }, [balance]);

  const packs = tokens?.packs ?? [];
  const pack = packs.find((p) => p.id === pick) ?? packs[0];
  const each = (p: { tokens: number; amount: number }) => p.amount / p.tokens;
  const best = packs.length > 1 ? packs.reduce((a, b) => (each(b) < each(a) ? b : a)).id : null;

  async function buy() {
    if (!pack || busy || !user) return;
    setBusy(true);
    setNote(null);
    let sent = false; // money may have left the user's account
    try {
      const o = await api.post<Order>("/tokens/orders", { pack_id: pack.id });
      const paid = o.demo ? { razorpay_payment_id: "demo", razorpay_signature: "demo" } : await pay(o, user.handle);
      if (!paid) { setNote({ text: "Payment cancelled. You weren’t charged.", bad: false }); return; }
      sent = true;
      let s = await api.post<OrderState>(`/tokens/orders/${o.id}/confirm`, { payment_id: paid.razorpay_payment_id, signature: paid.razorpay_signature });
      for (let i = 0; s.status !== "paid" && i < 6; i++) { await wait(2500); s = await api.get<OrderState>(`/tokens/orders/${o.id}`); }
      if (s.status !== "paid") { setNote({ text: "Your payment is still being confirmed. The tokens will show here as soon as it is; you don’t need to pay again.", bad: false }); return; }
      setTokens({ balance: s.balance, of: s.of });
      track("tokens_bought", { tokens: s.tokens });
      fireToast(`${s.tokens} tokens added`);
      if (fromAdd) router.replace("/add/database");
    } catch (e) {
      const msg = e instanceof Error && !/fetch|load failed/i.test(e.message) ? e.message : "The connection dropped.";
      setNote({ text: sent ? `${msg} If you were charged, the tokens will be added automatically; don’t pay again.` : msg, bad: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-[680px] flex flex-col min-h-screen lg:min-h-0">
      <DetailHeader fallback="/profile" title="AI tokens" subtitle={user ? `@${user.handle}` : undefined} />
      <div style={{ padding: "20px 16px 24px", flex: 1 }}>
        {failed && <div style={{ fontSize: 14, color: "var(--ink-mute)" }}>Your tokens can&rsquo;t be loaded right now. Please try again in a minute.</div>}
        {tokens && (<>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 34, letterSpacing: "-0.03em" }}>{tokens.balance}</span>
            <span style={{ fontSize: 15, fontWeight: 600, color: "var(--ink-mute)" }}>{tokens.of ? `of ${tokens.of} free tokens left` : `${tokens.balance === 1 ? "token" : "tokens"} left`}</span>
          </div>
          <div style={{ fontSize: 13.5, color: "var(--ink-mute)", marginTop: 4, lineHeight: 1.5 }}>1 token = 1 item scanned with AI. Extra photos and filling it manually are free.</div>

          <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 21, letterSpacing: "-0.03em", margin: "24px 0 12px" }}>Buy tokens</h2>
          <div role="radiogroup" aria-label="Token pack" className="grid grid-cols-1 lg:grid-cols-2" style={{ gap: 12 }}>
            {packs.map((p) => {
              const on = p.id === pack?.id;
              return (
                <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => setPick(p.id)}
                  style={{ display: "flex", alignItems: "center", gap: 13, padding: "16px 14px", borderRadius: 16, cursor: "pointer", textAlign: "left", fontFamily: "var(--font-body)", color: "var(--ink)", border: `1.5px solid ${on ? "var(--stamp-red)" : "var(--border-strong)"}`, background: on ? "var(--stamp-red-soft)" : "var(--paper)" }}>
                  <span style={{ width: 20, height: 20, borderRadius: "50%", flexShrink: 0, boxSizing: "border-box", border: on ? "5px solid var(--stamp-red)" : "1.5px solid var(--ink-faint)", background: "var(--paper)" }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "2px 8px", fontSize: 16, fontWeight: 700 }}>
                      {p.tokens} tokens
                      {p.id === best && <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 99, background: "var(--ink)", color: "var(--paper)" }}>Best value</span>}
                    </span>
                    <span style={{ display: "block", fontSize: 13, color: "var(--ink-mute)", marginTop: 3 }}>About ₹{Math.round(each(p) / 100)} per item</span>
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 18 }}>{rupees(p.amount)}</span>
                </button>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 11, marginTop: 13, padding: "13px 14px", borderRadius: 14, background: "var(--verified-teal-soft)", fontSize: 13, lineHeight: 1.45, color: "var(--ink-soft)" }}>
            <UserRound size={18} style={{ color: "var(--forest)", flexShrink: 0 }} />
            <span>Tokens are added to <b>@{user?.handle}</b>, so check that this is the right account.</span>
          </div>

          {events.length > 0 && (
            <div style={{ marginTop: 26 }}>
              <SectionLabel>History</SectionLabel>
              {events.map((e) => (
                <div key={e.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 0", borderBottom: "1px solid var(--border)", fontSize: 14 }}>
                  <span style={{ flex: 1, minWidth: 0 }}>{KIND[e.kind]}<span style={{ display: "block", fontSize: 12, color: "var(--ink-mute)", marginTop: 1 }}>{new Date(e.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span></span>
                  <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, color: e.delta > 0 ? "var(--forest)" : "var(--ink)" }}>{e.delta > 0 ? "+" : "−"}{Math.abs(e.delta)}</span>
                </div>
              ))}
            </div>
          )}
        </>)}
      </div>
      {tokens && pack && (
        <div className="sticky bottom-0 z-10 bg-[var(--paper)] border-t border-[var(--border)]" style={{ padding: "12px 16px calc(14px + env(safe-area-inset-bottom))" }}>
          {note && <div role="status" style={{ fontSize: 13, lineHeight: 1.45, marginBottom: 10, color: note.bad ? "var(--stamp-red-ink)" : "var(--ink-soft)" }}>{note.text}</div>}
          <button type="button" onClick={buy} disabled={busy || !tokens.buy_enabled}
            style={{ width: "100%", height: 50, borderRadius: 14, border: "none", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 15.5, background: tokens.buy_enabled ? "var(--stamp-red)" : "var(--bone-deep)", color: tokens.buy_enabled ? "var(--paper)" : "var(--ink-mute)", cursor: busy ? "wait" : tokens.buy_enabled ? "pointer" : "default", opacity: busy ? 0.7 : 1 }}>
            {!tokens.buy_enabled ? "Buying opens soon" : busy ? "Opening payment…" : `Pay ${rupees(pack.amount)}`}
          </button>
          <div style={{ textAlign: "center", fontSize: 12.5, color: "var(--ink-mute)", marginTop: 9 }}>
            {tokens.buy_demo ? "Preview: no real payment is made" : tokens.buy_enabled ? "UPI, cards and net banking accepted" : "You’ll be able to pay by UPI, card or net banking"}
          </div>
        </div>
      )}
    </div>
  );
}

export default function TokensPage() {
  return <Suspense fallback={null}><TokensInner /></Suspense>;
}
