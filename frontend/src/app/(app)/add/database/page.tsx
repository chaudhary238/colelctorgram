"use client";

/**
 * Add to database, step 1: scan or manual (scan design 2026-12-24). EVERY way of adding a new
 * entry lands here (Database, the phone header's +, the Add item picker), so the guidelines
 * and the token balance are in one place. Steps: ./scan (photo) → ./form (check and submit).
 */
import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, ExternalLink, PencilLine, Search, Sparkle } from "lucide-react";
import { DetailHeader } from "@/components/DetailHeader";
import { ContributeGuidelines } from "@/components/ContributeGuidelines";
import { TokenPill } from "@/components/ScanTokens";
import { useUser } from "@/lib/auth-context";
import { useTokens } from "@/lib/tokens";

const HIDE_KEY = "ch_hide_add_guidelines";
let acceptedThisVisit = false; // coming back from the camera shouldn't ask again

const card = (red: boolean): React.CSSProperties => ({
  display: "flex", alignItems: "flex-start", gap: 14, padding: "16px 14px", borderRadius: 16, width: "100%", height: "100%", boxSizing: "border-box",
  background: red ? "var(--stamp-red-soft)" : "var(--paper)", border: `1.5px solid ${red ? "var(--stamp-red)" : "var(--border-strong)"}`, color: "var(--ink)", textDecoration: "none",
});
const tile = (bg: string): React.CSSProperties => ({ width: 42, height: 42, borderRadius: 12, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: bg, color: "var(--paper)" });
const h: React.CSSProperties = { fontSize: 16, fontWeight: 700, marginBottom: 3 };
const sub = (c: string): React.CSSProperties => ({ fontSize: 13.5, fontWeight: 600, color: c, marginBottom: 5 });
const text: React.CSSProperties = { fontSize: 13, color: "var(--ink-soft)", lineHeight: 1.5 };

function Chooser() {
  const router = useRouter();
  const { tokens, failed } = useTokens();
  const preview = useSearchParams().get("preview");
  // Only mounted once the user is known, i.e. in the browser, so localStorage is readable.
  const [gate, setGate] = useState<null | "first" | "read">(() => {
    try { return acceptedThisVisit || localStorage.getItem(HIDE_KEY) === "1" ? null : "first"; } catch { return acceptedThisVisit ? null : "first"; }
  });

  // Over the AI limit for now: same calm card as when scanning can't be reached.
  const away = failed || !!tokens?.scan_busy;
  const off = away || (tokens && !tokens.scan_enabled);
  // Admin preview only: /add/database?preview=out shows the out-of-tokens card.
  const asOut = !!tokens?.demo && preview === "out";
  const out = !off && tokens && (tokens.balance <= 0 || asOut);

  return (
    <div className="w-full max-w-[680px] flex flex-col">
      <DetailHeader fallback="/db" title="How do you want to add it?" subtitle="Choose one to continue" />
      <div style={{ padding: "20px 16px", display: "flex", flexDirection: "column", gap: 13 }}>
        <div className="grid grid-cols-1 lg:grid-cols-2" style={{ gap: 13 }}>
          {!tokens && !failed ? (
            // Not known yet: never show the scan card as on and then take it back.
            <div aria-busy="true" aria-label="Loading" className="animate-pulse" style={{ ...card(false), minHeight: 168, background: "var(--slate-100)", borderColor: "transparent" }} />
          ) : off ? (
            <div style={{ ...card(false), color: "var(--ink-mute)" }}>
              <div style={tile("var(--ink-ghost)")}><Sparkle size={20} strokeWidth={1.75} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={h}>Scan with AI</div>
                <div style={sub("var(--ink-mute)")}>{away ? "Busy right now, back later" : "Coming soon"}</div>
                <div style={{ ...text, color: "var(--ink-mute)" }}>Take a photo and we&rsquo;ll fill in the details. For now, fill it manually.</div>
              </div>
            </div>
          ) : out ? (
            <div style={card(false)}>
              <div style={tile("var(--stamp-red)")}><Sparkle size={20} strokeWidth={1.75} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={h}>Scan with AI</div>
                <div style={sub("var(--stamp-red-ink)")}>You&rsquo;ve used all your tokens</div>
                <div style={text}>Buy more to keep scanning, or fill it manually for free.</div>
                <div style={{ marginTop: 12 }}><TokenPill t={asOut ? { balance: 0, of: tokens.of } : tokens} /></div>
                <Link href="/tokens?from=add" style={{ marginTop: 12, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 46, borderRadius: 13, background: "var(--stamp-red)", color: "var(--paper)", fontWeight: 700, fontSize: 15, textDecoration: "none" }}>
                  <ExternalLink size={17} /> Buy more tokens
                </Link>
              </div>
            </div>
          ) : (
            <Link href="/add/database/scan" style={card(true)}>
              <div style={tile("var(--stamp-red)")}><Sparkle size={20} strokeWidth={1.75} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={h}>Scan with AI</div>
                <div style={sub("var(--stamp-red-ink)")}>Take a photo, we fill in the details</div>
                <div style={text}>1 item uses 1 token, even if it&rsquo;s already in the database. Extra photos are free.</div>
                <div style={{ marginTop: 12, minHeight: 28 }}>{tokens && <TokenPill t={tokens} />}</div>
              </div>
            </Link>
          )}
          <Link href="/add/database/form" style={card(false)}>
            <div style={tile("var(--ink)")}><PencilLine size={20} strokeWidth={1.75} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={h}>Fill it manually</div>
              <div style={sub("var(--ink-mute)")}>Always free</div>
              <div style={text}>Type in the details yourself and add your photos.</div>
            </div>
          </Link>
        </div>

        {!out && (
          <Link href="/db" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: 14, background: "var(--verified-teal-soft)", textDecoration: "none" }}>
            <Search size={18} style={{ color: "var(--forest)", flexShrink: 0 }} />
            <span style={{ flex: 1, fontSize: 13, lineHeight: 1.45, color: "var(--ink-soft)" }}>
              Haven&rsquo;t searched yet? It&rsquo;s free{off ? " and the item may already be there." : " and could save you a token."}
            </span>
            <span style={{ fontWeight: 700, fontSize: 13.5, color: "var(--forest)", padding: "0 6px" }}>Search</span>
          </Link>
        )}
        <button type="button" onClick={() => setGate("read")} style={{ alignSelf: "center", marginTop: 6, padding: 8, border: "none", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 14, color: "var(--stamp-red-ink)" }}>
          Read the guidelines
        </button>
        {tokens?.demo && <PreviewPanel onGuidelines={() => setGate("first")} />}
      </div>

      {gate && (
        <ContributeGuidelines
          askAgain={gate === "first"}
          onCancel={() => {
            if (gate === "read" || acceptedThisVisit) setGate(null);
            else if (window.history.length > 1) router.back();
            else router.replace("/db");
          }}
          onAccept={(hide) => {
            acceptedThisVisit = true;
            if (hide) try { localStorage.setItem(HIDE_KEY, "1"); } catch { /* private mode */ }
            setGate(null);
          }}
        />
      )}
    </div>
  );
}

/** Admins, until the AI key is set: every screen of the flow, one tap away. */
function PreviewPanel({ onGuidelines }: { onGuidelines: () => void }) {
  const row: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, width: "100%", minHeight: 44, padding: "0 14px", border: "none", borderTop: "1px solid var(--border)", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 13.5, fontWeight: 600, color: "var(--ink)", textDecoration: "none", textAlign: "left", boxSizing: "border-box" };
  const links = [
    ["Scan result: new item", "/add/database/scan?result=new"],
    ["Scan result: already in the database", "/add/database/scan?result=match"],
    ["Scan result: not identified", "/add/database/scan?result=unidentified"],
    ["Scan result: something went wrong", "/add/database/scan?result=error"],
    ["Out of tokens", "/add/database?preview=out"],
    ["Buy tokens", "/tokens?from=add"],
  ];
  return (
    <div style={{ marginTop: 10, borderRadius: 14, border: "1px dashed var(--border-strong)", overflow: "hidden" }}>
      <div style={{ padding: "12px 14px" }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>Preview the screens</div>
        <div style={{ fontSize: 12.5, color: "var(--ink-mute)", marginTop: 2, lineHeight: 1.45 }}>Only the test team sees this. Results are examples, not read from your photo. Use any photo.</div>
      </div>
      {links.map(([label, href]) => <Link key={href} href={href} style={row}>{label}<ChevronRight size={15} style={{ color: "var(--ink-faint)" }} /></Link>)}
      <button type="button" onClick={onGuidelines} style={row}>First-time guidelines<ChevronRight size={15} style={{ color: "var(--ink-faint)" }} /></button>
    </div>
  );
}

export default function AddToDatabaseChoicePage() {
  const { user } = useUser();
  return user ? <Suspense fallback={null}><Chooser /></Suspense> : null;
}
