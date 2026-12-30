"use client";

/**
 * Scan page (scan design 2026-12-24): take or pick a photo → check it → scan → result.
 * Phones: full-screen dark camera. Desktop (founder 2026-12-24): an ordinary light page in the
 * 680px column, opening on "drop a photo" (a laptop webcam is a poor scanner) with the camera
 * one click away.
 * Nothing is uploaded and no token is used until "Use photo".
 */
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Box, Camera, ImageIcon, Info, Layers, PencilLine, PlusCircle, ScanLine, Upload, User, X, Zap } from "lucide-react";
import { DetailHeader } from "@/components/DetailHeader";
import { ProductPhoto } from "@/components/ui";
import { TokenPill } from "@/components/ScanTokens";
import { api } from "@/lib/api";
import { track } from "@/lib/analytics";
import { useUser } from "@/lib/auth-context";
import { PHOTO_ACCEPT, isPhoto, uploadImage, viewable } from "@/lib/image";
import { useMediaQuery } from "@/lib/loadOrder";
import { setTokens, tokenCount, useTokens, type ScanResult } from "@/lib/tokens";

type Stage = "photo" | "check" | "scanning" | "match" | "unidentified" | "error";
const STEPS = ["Read photo", "Check database", "Fill details"];
const HEAD = ["Reading your photo", "Checking the database", "Filling in the details"];

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const white = "var(--paper)";
const glass: React.CSSProperties = { background: "rgba(255,255,255,0.14)", border: "1px solid rgba(255,255,255,0.28)", color: white, cursor: "pointer" };
const big = (kind: "red" | "glass" | "grey"): React.CSSProperties => ({
  display: "flex", alignItems: "center", justifyContent: "center", gap: 8, height: 50, borderRadius: 14, width: "100%", boxSizing: "border-box",
  fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 15, textDecoration: "none", cursor: "pointer",
  ...(kind === "red" ? { background: "var(--stamp-red)", color: white, border: "none" }
    : kind === "glass" ? glass
    : { background: "var(--bone)", color: "var(--ink)", border: "1px solid var(--border-strong)" }),
});

function Scanner() {
  const router = useRouter();
  const { tokens, failed } = useTokens();
  const example = useSearchParams().get("result") ?? undefined; // admin preview; the server ignores it on a real scan
  const light = useMediaQuery("(min-width: 1024px)"); // same line as the sidebar layout
  const mouse = useMediaQuery("(pointer: fine)");
  const desktop = light && mouse;
  const soft = light ? "var(--ink-mute)" : "rgba(255,255,255,0.72)";
  const [stage, setStage] = useState<Stage>("photo");
  const [useCam, setUseCam] = useState(false); // desktop: camera asked for
  const [camError, setCamError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [photo, setPhoto] = useState<{ file: File; preview: string; id: string } | null>(null);
  const [step, setStep] = useState(0);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [error, setError] = useState("");
  const [tips, setTips] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [opening, setOpening] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const gone = useRef(false);


  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  // Arriving with nothing to spend (or scanning off) belongs on the choice screen.
  const blocked = stage === "photo" && (failed || (!!tokens && (!tokens.scan_enabled || tokens.scan_busy || tokens.balance <= 0)));
  // Nothing shows, and the camera isn't asked for, until we know scanning is allowed.
  const ready = !!tokens && !blocked;
  const camOn = ready && stage === "photo" && (!desktop || useCam);
  useEffect(() => { if (blocked) router.replace("/add/database"); }, [blocked, router]);

  useEffect(() => {
    if (!camOn) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("none");
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
        if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}); }
        setCamError(null);
        setLive(true);
      } catch (e) {
        if (stopped) return;
        setCamError(e instanceof DOMException && e.name === "NotAllowedError"
          ? "The camera is blocked. Allow it in your browser’s settings, or pick a photo from your gallery."
          : "We can’t open a camera here. Pick a photo from your gallery instead.");
      }
    })();
    return () => { stopped = true; stream?.getTracks().forEach((t) => t.stop()); setLive(false); };
  }, [camOn]);

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.preview); }, [photo]);

  const take = useCallback(async (picked: File | undefined | null) => {
    if (!picked) return;
    if (!isPhoto(picked)) { setError("Please choose a photo."); setStage("error"); return; }
    let file: File;
    setOpening(true); // a HEIC takes a few seconds to open outside Safari
    try {
      file = await viewable(picked);
    } catch (e) {
      if (!gone.current) { setError(e instanceof Error ? e.message : "We couldn't open that photo."); setStage("error"); }
      return;
    } finally {
      setOpening(false);
    }
    if (gone.current) return;
    setPhoto({ file, preview: URL.createObjectURL(file), id: newId() });
    setStage("check");
  }, []);

  function shoot() {
    const v = video.current;
    if (!v?.videoWidth) return;
    // Keep exactly what the frame shows (the preview is cropped to fill it).
    const box = v.getBoundingClientRect();
    const k = Math.max(box.width / v.videoWidth, box.height / v.videoHeight);
    const w = Math.min(v.videoWidth, Math.round(box.width / k));
    const h = Math.min(v.videoHeight, Math.round(box.height / k));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d")?.drawImage(v, (v.videoWidth - w) / 2, (v.videoHeight - h) / 2, w, h, 0, 0, w, h);
    c.toBlob((b) => b && take(new File([b], "scan.jpg", { type: "image/jpeg" })), "image/jpeg", 0.95);
  }

  function retake() { setPhoto(null); setScan(null); setError(""); setStage("photo"); }

  async function runScan() {
    if (!photo || stage === "scanning") return;
    setStage("scanning");
    setStep(0);
    const timers = [setTimeout(() => setStep(1), 3500), setTimeout(() => setStep(2), 8000)];
    // The server gives up after 45s; this also covers a stalled upload or a lost reply. The
    // photo id stays the same, so trying again can't charge twice.
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_, no) => { giveUp = setTimeout(() => no(new Error("This is taking too long. Check your internet and try again, or fill it manually.")), 75_000); });
    tooLong.catch(() => {});
    try {
      const url = await Promise.race([uploadImage(photo.file, "uploads"), tooLong]);
      let r = await Promise.race([api.post<ScanResult>("/scans", { client_id: photo.id, photo_url: url, preview: example }), tooLong]);
      for (let i = 0; r.status === "processing" && i < 40 && !gone.current; i++) {
        await wait(1500);
        r = await Promise.race([api.get<ScanResult>(`/scans/${r.id}`), tooLong]);
      }
      setTokens({ balance: r.balance, of: r.of, free_fails_left: r.free_fails_left });
      track("ai_scan", { result: r.status });
      if (gone.current) return;
      setScan(r);
      if (r.status === "new" && r.result) { router.replace(`/add/database/form?scan=${r.id}`); return; }
      if (r.status === "match" && r.match) { setStage("match"); return; }
      if (r.status === "unidentified") { setStage("unidentified"); return; }
      if (r.status !== "processing") setPhoto((p) => (p ? { ...p, id: newId() } : p)); // trying again is a new scan
      setError(r.error ?? "The scan is taking too long. Try again in a minute.");
      setStage("error");
    } catch (e) {
      if (gone.current) return;
      // Same photo id on retry, so a scan the server did finish isn't charged twice.
      const msg = e instanceof Error ? e.message : "";
      setError(/failed to fetch|load failed|network/i.test(msg) ? "The connection dropped. Check your internet and try again." : msg || "Something went wrong. Please try again.");
      setStage("error");
    } finally {
      timers.forEach(clearTimeout);
      clearTimeout(giveUp);
    }
  }

  const close = () => (window.history.length > 1 ? router.back() : router.replace("/add/database"));
  const manual = <Link href="/add/database/form" replace style={big("grey")}><PencilLine size={17} /> Fill it manually</Link>;
  const count = tokens ? tokenCount(tokens) : "";
  const showDrop = stage === "photo" && desktop && !useCam;
  if (!ready) return <div className="w-full max-w-[680px] h-screen" aria-busy="true" />;

  return (
    <div className={light ? "relative w-full max-w-[680px] h-screen flex flex-col overflow-hidden" : "fixed inset-0 z-40 flex flex-col overflow-hidden"}
      style={light ? { background: "var(--paper)", color: "var(--ink)" }
        : { background: "color-mix(in srgb, var(--ink) 80%, black)", color: white, paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      {light ? (
        <DetailHeader fallback="/add/database" title="Scan with AI" subtitle="One photo of the item, we fill in the details" trailing={tokens && <TokenPill t={tokens} />} />
      ) : (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px" }}>
          <button type="button" onClick={close} aria-label="Close" style={{ ...glass, width: 44, height: 44, borderRadius: 14, display: "flex", alignItems: "center", justifyContent: "center" }}><X size={20} /></button>
          {tokens && <TokenPill t={tokens} dark />}
        </div>
      )}

      {/* Frame: live camera, drop area, or the chosen photo */}
      <div style={{ flex: 1, minHeight: 0, margin: light ? "20px 20px 0" : "0 16px", position: "relative", borderRadius: light ? 16 : 22, overflow: "hidden", background: !light ? "var(--ink-soft)" : camOn && !camError ? "var(--ink)" : "var(--bone)" }}
        onDragOver={(e) => { if (showDrop) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { if (showDrop) { e.preventDefault(); setDragging(false); take(e.dataTransfer.files[0]); } }}>
        {photo && stage !== "photo" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo.preview} alt="Your photo" style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }} />
        ) : showDrop ? (
          <button type="button" onClick={() => picker.current?.click()}
            style={{ position: "absolute", inset: 0, width: "100%", borderRadius: 16, border: `2px dashed ${dragging ? "var(--stamp-red)" : "var(--border-strong)"}`, background: dragging ? "var(--stamp-red-soft)" : "var(--slate-50)", color: "var(--ink)", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, fontFamily: "var(--font-body)" }}>
            <span style={{ width: 56, height: 56, borderRadius: 16, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--stamp-red-soft)", color: "var(--stamp-red-ink)", marginBottom: 4 }}><Upload size={26} strokeWidth={1.75} /></span>
            <span style={{ fontSize: 17, fontWeight: 700 }}>Drop a photo here, or click to choose</span>
            <span style={{ fontSize: 13.5, color: "var(--ink-mute)" }}>One item per photo</span>
          </button>
        ) : camError ? (
          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, padding: 28, textAlign: "center", fontSize: 14.5, lineHeight: 1.5 }}>
            <Camera size={30} strokeWidth={1.6} />{camError}
          </div>
        ) : (
          <video ref={video} playsInline muted autoPlay style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        )}
        {camOn && !camError && ([["top", "left"], ["top", "right"], ["bottom", "left"], ["bottom", "right"]] as const).map(([y, x]) => (
          <span key={y + x} aria-hidden style={{ position: "absolute", [y]: 26, [x]: 26, width: 36, height: 36, [`border${y === "top" ? "Top" : "Bottom"}`]: `3px solid ${white}`, [`border${x === "left" ? "Left" : "Right"}`]: `3px solid ${white}`, [`border${y === "top" ? "Top" : "Bottom"}${x === "left" ? "Left" : "Right"}Radius`]: 12 }} />
        ))}
        {stage === "scanning" && <span aria-hidden className="ch-scan-line" />}
        {opening && (
          <div role="status" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: light ? "var(--paper)" : "var(--ink)", fontSize: 14.5, fontWeight: 600 }}>
            Opening your photo…
          </div>
        )}
      </div>

      {/* Controls */}
      <div style={{ padding: "20px 16px 24px", textAlign: "center", minHeight: 170, boxSizing: "border-box" }}>
        {stage === "photo" && (<>
          <div style={{ fontSize: 15, fontWeight: 600 }}>Show the full front, with the name readable</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", maxWidth: 320, margin: "16px auto 0" }}>
            {showDrop
              ? <RoundBtn light={light} label="Camera" icon={<Camera size={20} />} onClick={() => setUseCam(true)} />
              : <RoundBtn light={light} label="Gallery" icon={<ImageIcon size={20} />} onClick={() => picker.current?.click()} />}
            {showDrop
              ? <button type="button" onClick={() => picker.current?.click()} style={{ ...big("red"), width: 150 }}>Choose photo</button>
              : <button type="button" onClick={shoot} disabled={!live} aria-label="Take photo" style={{ width: 76, height: 76, borderRadius: "50%", border: `4px solid ${light ? "var(--stamp-red)" : white}`, background: "transparent", padding: 5, cursor: live ? "pointer" : "default", opacity: live ? 1 : 0.4 }}>
                  <span style={{ display: "block", width: "100%", height: "100%", borderRadius: "50%", background: light ? "var(--stamp-red)" : white }} />
                </button>}
            <RoundBtn light={light} label="Photo tips" icon={<Info size={20} />} onClick={() => setTips(true)} />
          </div>
        </>)}
        {stage === "check" && (<>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 19, fontWeight: 700, letterSpacing: "-0.02em" }}>Is the name clear and readable?</div>
          <div style={{ fontSize: 13.5, color: soft, marginTop: 6 }}>Retakes are free. Only Use photo takes a token.</div>
          <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
            <button type="button" onClick={retake} style={{ ...big(light ? "grey" : "glass"), flex: 2 }}>{desktop && !useCam ? "Change" : "Retake"}</button>
            <button type="button" onClick={runScan} style={{ ...big("red"), flex: 3 }}>Use photo · 1 token</button>
          </div>
        </>)}
        {stage === "scanning" && (
          <div role="status">
            <div style={{ fontFamily: "var(--font-display)", fontSize: 19, fontWeight: 700, letterSpacing: "-0.02em" }}>{HEAD[step]}</div>
            <div style={{ fontSize: 13.5, color: soft, marginTop: 6 }}>This takes a few seconds. Keep the app open.</div>
            <div style={{ display: "flex", gap: 6, marginTop: 22 }}>
              {STEPS.map((s, i) => (
                <div key={s} style={{ flex: 1 }}>
                  <div style={{ height: 5, borderRadius: 9, background: i < step ? (light ? "var(--ink)" : white) : i === step ? "var(--stamp-red)" : light ? "var(--bone-deep)" : "rgba(255,255,255,0.22)" }} />
                  <div style={{ fontSize: 12.5, marginTop: 8, fontWeight: i === step ? 700 : 500, color: i === step ? "inherit" : soft }}>{s}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      <input ref={picker} type="file" accept={PHOTO_ACCEPT} hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = ""; }} />

      {/* Result sheets */}
      {stage === "match" && scan?.match && (
        <Sheet label="Already in the database">
          <Title>It&rsquo;s already in the database</Title>
          <Sub>Is this your item? You don&rsquo;t need to add it again.</Sub>
          <div style={{ display: "flex", gap: 14, alignItems: "center", padding: 13, margin: "16px 0", borderRadius: 16, border: "1px solid var(--border-strong)" }}>
            <span style={{ width: 76, flexShrink: 0 }}><ProductPhoto tone="ink" src={scan.match.thumbnail_url ?? undefined} ratio="1/1" rounded={12} /></span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.3 }}>{scan.match.title}</div>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--ink-mute)", marginTop: 4 }}>{[scan.match.brand, scan.match.scale].filter((x) => x && x !== "—").join(" · ")}</div>
              <div style={{ fontSize: 13, color: "var(--ink-mute)", marginTop: 3 }}>{scan.match.owners_count.toLocaleString("en-IN")} {scan.match.owners_count === 1 ? "collector owns" : "collectors own"} this</div>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            <Link href={`/add/collection?sku=${encodeURIComponent(scan.match.sku)}`} replace style={big("red")}><PlusCircle size={18} /> Add to collection</Link>
            <Link href={`/db/${encodeURIComponent(scan.match.sku)}`} replace style={big("grey")}>View database page</Link>
          </div>
          <div style={{ textAlign: "center", fontSize: 14, marginTop: 16 }}>
            Not your item? <Link href={`/add/database/form?scan=${scan.id}&new=1`} replace style={{ color: "var(--stamp-red-ink)", fontWeight: 700, textDecoration: "none" }}>Add it as new, no extra token</Link>
          </div>
        </Sheet>
      )}
      {stage === "unidentified" && (
        <Sheet label="Not identified">
          <Title>We couldn&rsquo;t identify this item</Title>
          <Sub>No token was used. You still have <b style={{ color: "var(--ink)" }}>{count} left</b>.</Sub>
          <Note>Move closer so the name is readable, avoid glare, and keep only one item in the photo.</Note>
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            {(scan?.free_fails_left ?? 1) > 0 && <button type="button" onClick={retake} style={big("red")}><Camera size={18} /> Retake</button>}
            {manual}
          </div>
          <Foot>{(scan?.free_fails_left ?? 1) > 0 ? "Failed scans are free up to 3 times a day." : "That was today’s last free retry. You can scan again tomorrow."}</Foot>
        </Sheet>
      )}
      {stage === "error" && (
        <Sheet label="Scan didn't work">
          <Title>The scan didn&rsquo;t work</Title>
          <Note>{error}</Note>
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            {photo && <button type="button" onClick={runScan} style={big("red")}>Try again</button>}
            <button type="button" onClick={retake} style={big(photo ? "grey" : "red")}>Use another photo</button>
            {manual}
          </div>
          <Foot>You&rsquo;re not charged for a scan that doesn&rsquo;t finish.</Foot>
        </Sheet>
      )}
      {tips && (
        <Sheet label="Photo tips" onClose={() => setTips(false)}>
          <Title>Get a good scan</Title>
          <Sub>A clear photo fills in more details.</Sub>
          <div style={{ display: "flex", flexDirection: "column", gap: 14, margin: "18px 0 20px" }}>
            {([[Box, "Boxed item", "Show the full front of the box, with the name and brand readable."],
              [User, "Loose item", "Show the whole item from the front, on a plain background."],
              [Layers, "Card", "Lay it flat and fill the frame."],
              [ScanLine, "One item per photo", "Keep other items out of the frame."],
              [Zap, "Good light", "Avoid glare, shadows and blur."]] as const).map(([Icon, t, d]) => (
              <div key={t} style={{ display: "flex", gap: 12 }}>
                <span style={{ width: 34, height: 34, borderRadius: 10, border: "1px solid var(--border-strong)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: "var(--ink-mute)" }}><Icon size={17} strokeWidth={1.75} /></span>
                <div><div style={{ fontSize: 14.5, fontWeight: 700 }}>{t}</div><div style={{ fontSize: 13, color: "var(--ink-mute)", lineHeight: 1.45, marginTop: 1 }}>{d}</div></div>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setTips(false)} style={big("red")}>Got it</button>
        </Sheet>
      )}
    </div>
  );
}

function RoundBtn({ light, label, icon, onClick }: { light: boolean; label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} style={{ border: "none", background: "none", color: light ? "var(--ink)" : white, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 12.5, width: 72, padding: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
      <span style={{ ...(light ? { background: "var(--paper)", border: "1px solid var(--border-strong)" } : glass), width: 48, height: 48, borderRadius: 15, display: "flex", alignItems: "center", justifyContent: "center" }}>{icon}</span>{label}
    </button>
  );
}
const Title = ({ children }: { children: React.ReactNode }) => <div style={{ fontFamily: "var(--font-display)", fontSize: 19, fontWeight: 700, letterSpacing: "-0.02em" }}>{children}</div>;
const Sub = ({ children }: { children: React.ReactNode }) => <div style={{ fontSize: 14, color: "var(--ink-mute)", marginTop: 6, lineHeight: 1.45 }}>{children}</div>;
const Note = ({ children }: { children: React.ReactNode }) => <div style={{ fontSize: 14, color: "var(--ink-soft)", lineHeight: 1.5, padding: "13px 14px", margin: "15px 0", borderRadius: 14, background: "var(--bone)" }}>{children}</div>;
const Foot = ({ children }: { children: React.ReactNode }) => <div style={{ textAlign: "center", fontSize: 13, color: "var(--ink-mute)", marginTop: 14 }}>{children}</div>;

function Sheet({ label, onClose, children }: { label: string; onClose?: () => void; children: React.ReactNode }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={label} style={{ position: "absolute", inset: 0, zIndex: 5, display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.45)" }} />
      <div style={{ position: "relative", maxHeight: "88%", overflowY: "auto", background: "var(--paper)", color: "var(--ink)", borderRadius: "22px 22px 0 0", padding: "10px 20px calc(22px + env(safe-area-inset-bottom))", textAlign: "left" }}>
        <div style={{ width: 36, height: 4, borderRadius: 99, background: "var(--border-strong)", margin: "5px auto 20px" }} />
        {children}
      </div>
    </div>
  );
}

export default function ScanPage() {
  const { user } = useUser();
  return user ? <Suspense fallback={null}><Scanner /></Suspense> : null;
}
