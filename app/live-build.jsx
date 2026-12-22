// Live build — watch an agent put a Dashboard together, then decide.
//
// The draft lives in the server's memory (server/core/builder-draft.js) and the
// agent changes it over MCP with the draft_ tools; this view only reads it and
// shows each change as it lands. Nothing is saved until the person presses
// Create, which files the usual approval and asks for the approval password.
(function () {
  const { useState, useEffect, useMemo, useRef, useCallback } = React;
  const lbt = (key, fallback, vars) => window.I18N?.t(key, fallback, vars) || fallback || key;

  const POLL_MS = 1000;
  const STEPS_KEY = "hq.liveBuild.steps";
  const STEPS_WIDTH_KEY = "hq.liveBuild.stepsWidth";
  const STEPS_WIDTH = 264;
  const STEPS_MIN = 180; // dragged well below this, the panel folds
  const STEPS_MAX = 520;
  // The agent never says it is done, so work counts as ongoing for a while after
  // each step: longer than a step usually takes, short enough to stop soon after.
  const BUILDING_MS = 20000;
  const DECIDING = new Set(["pending", "approved", "executing"]);

  const buttonStyle = (primary, disabled) => ({
    height: 30, padding: "0 14px", borderRadius: 6, font: "inherit", fontSize: 12.5, fontWeight: 600,
    border: primary ? 0 : "1px solid var(--border)", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1,
    background: primary ? "var(--accent)" : "var(--surface)", color: primary ? "white" : "var(--fg)",
  });

  // The Lintaya lighthouse, flashing while the view loads.
  function Beacon({ size }) {
    const dark = document.documentElement.dataset.theme === "dark";
    return (
      <img src={`assets/brand/lintaya-mark-${dark ? "dark" : "light"}.png`} alt="" className="live-build-beacon"
        style={{ width: size, height: size, objectFit: "contain", flexShrink: 0 }} />
    );
  }

  // Both the notice and the frames use this inert, sanitized representation.
  // No element from it is ever attached to the parent document.
  function prepareDraftContent(html, baseUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script, style, link, base, meta, iframe, object, embed, template, video, audio, source, image, use, feImage, animate, set, animateMotion, animateTransform, input[type='image' i]").forEach(node => node.remove());
    const images = [];
    doc.body.querySelectorAll("*").forEach(node => {
      const isImage = node.namespaceURI === "http://www.w3.org/1999/xhtml" && node.localName === "img";
      const src = isImage ? node.getAttribute("src") : null;
      for (const attr of [...node.attributes]) {
        if (/^(?:src|srcset|imagesrcset|poster|background|href|.*:href|action|formaction|data|codebase|ping)$/i.test(attr.name)
          || /^on/i.test(attr.name) || (attr.name !== "alt" && attr.name !== "title" && /url\s*\(|image-set\s*\(|\\/i.test(attr.value))) node.removeAttribute(attr.name);
      }
      if (!isImage) return;
      let url = null;
      try {
        const resolved = src?.trim() ? new URL(src, baseUrl) : null;
        if (resolved && /^(?:http|https):$/.test(resolved.protocol)) url = resolved.href;
      } catch { /* invalid and non-HTTP sources remain placeholders */ }
      if (url) node.setAttribute("src", url);
      images.push({ url, host: url ? new URL(url).host : "", alt: node.getAttribute("alt") || "" });
    });
    return { html: doc.body.innerHTML, images };
  }

  function rewriteDraftContent(prepared, acceptedUrls, placeholderText) {
    const doc = new DOMParser().parseFromString(prepared.html, "text/html");
    const sources = [];
    doc.querySelectorAll("img").forEach((node, index) => {
      const image = prepared.images[index];
      if (image?.url && acceptedUrls.has(image.url)) {
        sources.push(image.url);
        // The parent installs load/error listeners before assigning this URL.
        node.removeAttribute("src");
        node.setAttribute("referrerpolicy", "no-referrer");
        node.removeAttribute("loading");
        // Makes the document differ when one accepted URL replaces another, so
        // the frame reloads instead of keeping the previous image.
        node.setAttribute("data-draft-src", image.url);
      } else {
        const placeholder = doc.createElement("span");
        placeholder.className = "draft-image-placeholder";
        placeholder.textContent = placeholderText(image || { alt: "", host: "" });
        node.replaceWith(placeholder);
      }
    });
    return { html: doc.body.innerHTML, hasAcceptedImage: sources.length > 0, sources };
  }

  function prepareDraft(draft, baseUrl) {
    const blocks = new Map();
    for (const board of draft?.boards || []) {
      for (const block of board.blocks) {
        if (block.kind !== "content") continue;
        const raw = block.format === "html" ? block.content : window.marked ? window.marked.parse(block.content) : window.renderMarkdown(block.content);
        blocks.set(block, prepareDraftContent(window.sanitizeContentHtml(raw), baseUrl));
      }
    }
    return { blocks, images: [...blocks.values()].flatMap(block => block.images).filter(image => image.url) };
  }

  function DraftContent({ prepared, acceptedUrls, title }) {
    const frame = useRef(null);
    const [height, setHeight] = useState(60);
    const measure = () => setHeight(frame.current?.contentDocument?.body?.scrollHeight || 60);
    // A narrower frame wraps its text onto more lines, so measure again.
    useEffect(() => {
      const observer = new ResizeObserver(measure);
      observer.observe(frame.current);
      return () => observer.disconnect();
    }, []);
    const locale = window.I18N?.getLocale?.();
    const rewritten = useMemo(() => rewriteDraftContent(prepared, acceptedUrls, image => lbt("live.imagePlaceholder", "Hidden image: {alt} ({host})", {
        alt: image.alt || lbt("live.imageNoAlt", "No description"), host: image.host || lbt("live.imageUnsupported", "Unsupported image URL"),
      })), [prepared, acceptedUrls, locale]);
    const doc = useMemo(() => {
      const css = getComputedStyle(document.documentElement);
      const v = name => css.getPropertyValue(name).trim();
      return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'${rewritten.hasAcceptedImage ? '; img-src http: https:' : ''}">
<meta name="referrer" content="no-referrer">
<style>
:root { --accent: ${v("--accent")}; --fg: ${v("--fg")}; --muted: ${v("--muted")}; --muted-fg: ${v("--muted-fg")}; --border: ${v("--border")}; --surface: ${v("--surface")}; }
html { overflow: hidden; } body { margin: 0; font: 12.5px/1.65 ${v("--font-sans") || "system-ui, sans-serif"}; color: var(--fg); overflow-wrap: anywhere; }
h1, h2, h3, h4 { line-height: 1.3; margin: .9em 0 .35em; } h1 { font-size: 1.3em; } h2 { font-size: 1.18em; } h3 { font-size: 1.06em; }
body > :first-child { margin-top: 0; } body > :last-child { margin-bottom: 0; } p, ul, ol { margin: .45em 0; } ul, ol { padding-left: 1.3em; }
a { color: var(--accent); text-decoration: underline; } code { background: var(--muted); padding: .1em .35em; border-radius: 4px; }
pre { background: var(--muted); padding: 10px 12px; border-radius: 8px; overflow: auto; }
table { border-collapse: collapse; } th, td { border: 1px solid var(--border); padding: 4px 8px; }
blockquote { margin: .5em 0; padding: 2px 12px; color: var(--muted-fg); border-left: 3px solid var(--border); }
img { max-width: 100%; height: auto; } video, audio { display: none; }
.draft-image-placeholder { display: inline-block; padding: 8px 10px; border: 1px dashed var(--border); border-radius: 6px; color: var(--muted-fg); background: var(--muted); }
</style></head><body>${rewritten.html}</body></html>`;
    }, [rewritten]);
    const loadImages = () => {
      frame.current?.contentDocument?.querySelectorAll("img").forEach((image, index) => {
        image.addEventListener("load", measure);
        image.addEventListener("error", measure);
        if (rewritten.sources[index]) image.src = rewritten.sources[index];
      });
      measure();
    };
    return (
      <div style={{ padding: 14 }}>
        {/* allow-same-origin only lets this page measure the frame; scripts stay off. */}
        <iframe ref={frame} title={title} sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={doc} tabIndex={-1}
          onLoad={loadImages}
          style={{ display: "block", width: "100%", height, border: 0, pointerEvents: "none", background: "transparent" }} />
      </div>
    );
  }

  function DraftBlock({ block, prepared, acceptedUrls }) {
    if (block.kind === "content") {
      return (
        <window.Panel title={block.title} contentScroll fillHeight={false} contentScrollLabel={block.title}>
          <DraftContent prepared={prepared} acceptedUrls={acceptedUrls} title={block.title} />
        </window.Panel>
      );
    }
    // The live Block itself, so what you see here is what the Board will show.
    return <window.ConnectorBlockPanel block={block} panelProps={{ contentScroll: true, fillHeight: false, contentScrollLabel: block.title }} />;
  }

  function DraftBoard({ board, isMobile, freshId, building, client, preparedDraft, acceptedUrls }) {
    const zones = useMemo(() => window.ZoneTree.flatten(window.ZoneTree.PRESETS[board.layout]()).zones, [board.layout]);
    // Where the next Block lands unless the agent picks another zone.
    const next = building ? zones.find(zone => !board.blocks.some(block => block.zone === zone.n))?.n : null;
    return (
      <div style={{ position: "relative", flex: 1, minHeight: isMobile ? "auto" : 420, display: isMobile ? "flex" : "block", flexDirection: "column", gap: 10 }}>
        {zones.map(zone => {
          const blocks = board.blocks.filter(block => block.zone === zone.n);
          return (
            <section key={zone.n} aria-label={lbt("live.zone", "Zone {n}", { n: zone.n })} style={{
              ...(isMobile ? { minHeight: 90 } : { position: "absolute", left: `${zone.x}%`, top: `${zone.y}%`, width: `${zone.w}%`, height: `${zone.h}%` }),
              display: "flex", flexDirection: "column", gap: 10, overflowY: "auto", boxSizing: "border-box",
            }}>
              {blocks.length === 0 && (
                <div className={zone.n === next ? "live-build-next" : undefined} style={{ flex: 1, minHeight: 70, display: "grid", placeContent: "center", justifyItems: "center", gap: 6, border: "1.5px dashed var(--border)", borderRadius: 10, color: "var(--muted-fg)", fontSize: 12 }}>
                  {zone.n === next && window.AgentIcon && <window.AgentIcon client={client} size={64} />}
                  {lbt("live.zone", "Zone {n}", { n: zone.n })}
                </div>
              )}
              {blocks.map(block => (
                <div key={block.id} className="live-build-block" data-fresh={block.id === freshId || undefined}
                  style={{ borderRadius: 10, minHeight: 0, display: "flex", flexDirection: "column" }}>
                  <DraftBlock block={block} prepared={preparedDraft.blocks.get(block)} acceptedUrls={acceptedUrls} />
                </div>
              ))}
            </section>
          );
        })}
      </div>
    );
  }

  const STEP_TEXT = {
    start: ["live.step.start", "Started “{title}”"],
    dashboard: ["live.step.dashboard", "Changed the Dashboard: “{title}”"],
    "board-add": ["live.step.boardAdd", "Added the Board “{title}”"],
    "board-change": ["live.step.boardChange", "Changed the Board “{title}”"],
    "board-remove": ["live.step.boardRemove", "Removed the Board “{title}”"],
    "block-add": ["live.step.blockAdd", "Added the Block “{title}”"],
    "block-change": ["live.step.blockChange", "Changed the Block “{title}”"],
    "block-remove": ["live.step.blockRemove", "Removed the Block “{title}”"],
  };

  function LiveBuildView({ isMobile, onNavigate }) {
    window.I18N?.useLocale?.();
    const [draft, setDraft] = useState(undefined); // undefined: loading, null: none
    const [imageAcceptance, setImageAcceptance] = useState({ draftId: null, urls: [] });
    const preparedDraft = useMemo(() => prepareDraft(draft, document.baseURI), [draft]);
    const acceptedUrls = useMemo(() => new Set(imageAcceptance.draftId === draft?.id ? imageAcceptance.urls : []), [imageAcceptance, draft?.id]);
    useEffect(() => { setImageAcceptance({ draftId: draft?.id, urls: [] }); }, [draft?.id]);
    const hiddenImages = preparedDraft.images.filter(image => !acceptedUrls.has(image.url));
    const hiddenHosts = [...new Set(hiddenImages.map(image => image.host))];
    const [loadError, setLoadError] = useState("");
    const [boardId, setBoardId] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [confirming, setConfirming] = useState(false);
    const [createdId, setCreatedId] = useState(null);
    const [working, setWorking] = useState(false);
    const [stepsOpen, setStepsOpen] = useState(() => {
      try { return localStorage.getItem(STEPS_KEY) !== "0"; } catch { return true; }
    });
    const showSteps = open => {
      try { localStorage.setItem(STEPS_KEY, open ? "1" : "0"); } catch { /* only for this visit */ }
      setStepsOpen(open);
    };
    const [stepsWidth, setStepsWidth] = useState(() => {
      try {
        const saved = Number(localStorage.getItem(STEPS_WIDTH_KEY));
        return saved >= STEPS_MIN && saved <= STEPS_MAX ? saved : STEPS_WIDTH;
      } catch { return STEPS_WIDTH; }
    });
    const drag = useRef(null); // { x, left, moved, open, width, before } while the edge is held
    const edge = {
      onPointerDown: event => {
        if (event.button !== 0) return;
        event.preventDefault(); // no text selection while dragging
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, left: event.currentTarget.parentElement.getBoundingClientRect().left, moved: false, width: stepsWidth, before: stepsWidth };
      },
      onPointerMove: event => {
        const held = drag.current;
        if (!held || (!held.moved && Math.abs(event.clientX - held.x) <= 4)) return;
        held.moved = true;
        const wanted = event.clientX - held.left;
        held.open = wanted >= STEPS_MIN - 50;
        setStepsOpen(held.open);
        if (!held.open) { held.width = held.before; setStepsWidth(held.width); return; }
        held.width = Math.round(Math.max(STEPS_MIN, Math.min(wanted, STEPS_MAX, window.innerWidth / 2)));
        setStepsWidth(held.width);
      },
      onPointerUp: () => {
        const held = drag.current;
        drag.current = null;
        if (!held) return;
        showSteps(held.moved ? held.open : !stepsOpen);
        try { localStorage.setItem(STEPS_WIDTH_KEY, String(held.width)); } catch { /* only for this visit */ }
      },
      onPointerCancel: () => { drag.current = null; },
    };
    const shown = useRef("");
    const stepsRef = useRef(null);

    const load = useCallback(async () => {
      try {
        const { draft: next } = await window.HQ_API.request("/api/builder/draft");
        setLoadError("");
        // Unchanged drafts keep their object, so live Blocks do not re-render.
        const version = next ? `${next.id}:${next.seq}:${next.approval}` : "none";
        if (version === shown.current) return;
        shown.current = version;
        setDraft(next);
      } catch (err) { setLoadError(err.message); }
    }, []);

    useEffect(() => {
      let stopped = false;
      let timer = null;
      const tick = async () => {
        if (!document.hidden) await load();
        if (!stopped) timer = window.setTimeout(tick, POLL_MS);
      };
      tick();
      return () => { stopped = true; window.clearTimeout(timer); };
    }, [load]);

    // Follow the work: show the Board the latest step touched.
    const lastStep = draft?.steps[draft.steps.length - 1];
    useEffect(() => {
      if (lastStep?.boardId) setBoardId(lastStep.boardId);
      setError("");
    }, [lastStep?.seq]);
    useEffect(() => {
      if (stepsRef.current) stepsRef.current.scrollTop = stepsRef.current.scrollHeight;
    }, [lastStep?.seq, stepsOpen]);
    useEffect(() => { setCreatedId(null); }, [draft?.id]);
    useEffect(() => {
      const left = lastStep ? Math.min(BUILDING_MS, BUILDING_MS - (Date.now() - lastStep.at)) : 0;
      setWorking(left > 0);
      if (left <= 0) return undefined;
      const timer = window.setTimeout(() => setWorking(false), left);
      return () => window.clearTimeout(timer);
    }, [lastStep?.seq]);

    const created = draft?.approval === "succeeded";
    const deciding = DECIDING.has(draft?.approval);
    const building = Boolean(draft) && working && !created && !deciding;
    // The sidebar shows it on the main logo and its edges, like a sync. The
    // phone has no sidebar on screen, so there the beam runs under the title.
    useEffect(() => {
      if (!building) return undefined;
      const tell = active => window.dispatchEvent(new CustomEvent("hq:live-build", { detail: { active } }));
      tell(true);
      return () => tell(false);
    }, [building]);

    // Create files an approval that only the approval password can approve.
    // Without one on the server the request would just wait, so say so first,
    // and look again now and then: it can be set while this page is open.
    const [approvalSetup, setApprovalSetup] = useState(null);
    const needsPassword = approvalSetup?.configured === false;
    useEffect(() => {
      let cancelled = false;
      let timer = null;
      const check = async () => {
        try {
          const setup = await window.HQ_API.request("/api/human-approval");
          if (!cancelled) setApprovalSetup(setup);
          if (setup?.configured) return;
        } catch { /* an older server: let Create say what is missing */ }
        if (!cancelled) timer = window.setTimeout(check, 5000);
      };
      check();
      return () => { cancelled = true; window.clearTimeout(timer); };
    }, []);
    const [copied, setCopied] = useState(false);
    const passwordCommand = approvalSetup?.command || "node server/set-approval-password.js";
    const copyCommand = () => navigator.clipboard?.writeText(passwordCommand).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }, () => {});

    const create = async () => {
      setBusy(true); setError("");
      let approvalId = null;
      try {
        const { approval } = await window.HQ_API.request("/api/builder/draft/propose", { method: "POST", body: { seq: draft.seq } });
        approvalId = approval.id;
        const done = await window.HQ_API.approve(approvalId);
        setCreatedId(done.result?.result?.dashboard?.id || null);
        ["hq:custom-blocks-changed", "hq:module-pages-changed", "hq:dashboards-changed"].forEach(name => window.dispatchEvent(new CustomEvent(name)));
      } catch (err) {
        // Not approved: withdraw the request so the draft can keep changing.
        // Harmless when it already ran or failed, since it is no longer pending.
        if (approvalId) await window.HQ_API.request(`/api/approvals/${encodeURIComponent(approvalId)}/reject`, { method: "POST", body: {} }).catch(() => {});
        if (err.code !== "APPROVAL_CANCELLED") setError(err.message);
      } finally {
        window.dispatchEvent(new Event("hq:approvals-changed"));
        await load();
        setBusy(false);
      }
    };

    const discard = async () => {
      try {
        await window.HQ_API.request("/api/builder/draft", { method: "DELETE" });
        await load();
      } catch (err) { setError(err.message); }
    };

    const heading = (
      <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0, letterSpacing: -0.2, overflowWrap: "anywhere" }}>
        {draft ? draft.title : lbt("live.title", "Live build")}
      </h1>
    );
    const styles = (
      <style>{`
        @keyframes liveBuildIn { from { opacity: 0; transform: translateY(8px); } }
        @keyframes liveBuildFresh { from { box-shadow: 0 0 0 2px var(--accent); } to { box-shadow: 0 0 0 2px transparent; } }
        @keyframes liveBuildBeacon {
          0%, 60%, 100% { filter: brightness(1) drop-shadow(0 0 1px transparent); }
          20% { filter: brightness(1.25) drop-shadow(0 0 10px var(--accent)); }
        }
        @keyframes liveBuildBeam { from { left: -160px; } to { left: 100%; } }
        @keyframes liveBuildNext { 50% { border-color: var(--accent); background: var(--muted); } }
        .live-build-block { animation: liveBuildIn .35s ease-out; }
        .live-build-block[data-fresh] { animation: liveBuildIn .35s ease-out, liveBuildFresh 2.5s ease-out; }
        .live-build-beacon { animation: liveBuildBeacon 1.8s ease-in-out infinite; }
        .live-build-next { animation: liveBuildNext 1.8s ease-in-out infinite; }
        @keyframes liveBuildFill { from { transform: scaleY(0); } }
        @keyframes liveBuildNow { 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent); } }
        .live-build-track { position: absolute; left: 6px; top: 9px; bottom: -9px; width: 2px; background: var(--border); }
        .live-build-fill { background: var(--accent); transform-origin: top; animation: liveBuildFill .6s ease-out; }
        .live-build-dot { position: absolute; left: 2px; top: 4px; width: 10px; height: 10px; border-radius: 999px; box-sizing: border-box; background: var(--accent); }
        .live-build-dot-now { animation: liveBuildNow 1.8s ease-in-out infinite; }
        .live-build-edge { position: absolute; top: 0; bottom: 0; right: -6px; width: 11px; z-index: 2; cursor: col-resize; touch-action: none; }
        .live-build-edge::after { content: ""; position: absolute; top: 0; bottom: 0; left: 5px; width: 2px; }
        .live-build-edge:hover::after, .live-build-edge:active::after { background: var(--accent); }
        .live-build-dot-next { background: var(--surface); border: 2px solid var(--border); }
        .live-build-beam { position: absolute; top: 0; width: 160px; height: 2px; background: linear-gradient(90deg, transparent, var(--accent), transparent); animation: liveBuildBeam 1.8s linear infinite; }
        /* The sidebar's light goes on through this panel. Same 3.2s cycle as
           lintaya-sync-* in app.jsx: it reaches the sidebar's corner at 30%,
           crosses this header, then splits up and down this panel's edge. */
        @keyframes liveBuildAcross { 0%, 30% { left: -64px; } 52%, 100% { left: 100%; } }
        @keyframes liveBuildUp { 0%, 50% { top: 100%; } 62%, 100% { top: -64px; } }
        @keyframes liveBuildDown { 0%, 50% { top: -96px; } 100% { top: 100%; } }
        .live-build-ray { position: absolute; z-index: 1; overflow: hidden; pointer-events: none; }
        .live-build-ray i { position: absolute; }
        .live-build-ray-across { left: 0; right: 0; top: calc(var(--header-h) - 1px); height: 2px; }
        .live-build-ray-across i { top: 0; width: 64px; height: 2px; background: linear-gradient(90deg, transparent, var(--accent), transparent); animation: liveBuildAcross 3.2s linear infinite; }
        .live-build-ray-up, .live-build-ray-down { right: -1px; width: 2px; }
        .live-build-ray-up { top: 0; height: var(--header-h); }
        .live-build-ray-down { top: var(--header-h); bottom: 0; }
        .live-build-ray-up i, .live-build-ray-down i { left: 0; width: 2px; background: linear-gradient(180deg, transparent, var(--accent), transparent); }
        .live-build-ray-up i { height: 64px; animation: liveBuildUp 3.2s linear infinite; }
        .live-build-ray-down i { height: 96px; animation: liveBuildDown 3.2s linear infinite; }
        @media (prefers-reduced-motion: reduce) {
          .live-build-ray { display: none; }
          .live-build-block, .live-build-block[data-fresh], .live-build-beacon, .live-build-next, .live-build-fill, .live-build-dot-now { animation: none; }
          .live-build-beam { left: 0; width: 100%; background: var(--accent); animation: none; }
        }
      `}</style>
    );
    const page = { padding: isMobile ? 14 : 20, boxSizing: "border-box", width: "100%", minHeight: "100%", display: "flex", flexDirection: "column", gap: 14 };

    if (!draft) {
      return (
        <section style={page}>
          {styles}
          {heading}
          {loadError ? <div role="alert" style={{ color: "var(--err)", fontSize: 13 }}>{loadError}</div>
            : draft === undefined ? <div role="status" style={{ flex: 1, display: "grid", placeContent: "center", justifyItems: "center", gap: 10, color: "var(--muted-fg)", fontSize: 13 }}><Beacon size={72} />{lbt("live.loading", "Loading…")}</div>
            : <window.LintayaEmptyState icon="🏗️" title={lbt("live.emptyTitle", "Nothing is being built")}
                body={lbt("live.emptyBody", "Ask an agent connected over MCP for a Dashboard, for example “build me a Dashboard with the open issues of my project”. You will see it take shape here and decide whether to keep it.")} />}
        </section>
      );
    }

    const agent = window.agentName?.(draft.client);
    const board = draft.boards.find(entry => entry.id === boardId) || draft.boards[0] || null;
    const empty = draft.boards.find(entry => !entry.blocks.length);
    const missing = !draft.boards.length ? lbt("live.needsBoard", "Waiting for the first Board.")
      : empty ? lbt("live.needsBlock", "The Board “{title}” has no Blocks yet.", { title: empty.title }) : "";
    const freshId = lastStep?.op === "block-add" || lastStep?.op === "block-change"
      ? board?.blocks.find(block => block.title === lastStep.title)?.id : null;

    return (
      <section data-lintaya-surface="live-build" style={{ display: "flex", flexDirection: isMobile ? "column" : "row", width: "100%", minHeight: "100%" }}>
      <aside aria-label={lbt("live.steps", "Steps")} style={isMobile
          ? { order: 1, padding: 14, borderTop: "1px solid var(--border)", background: "var(--surface)" }
          : { position: "relative", width: stepsOpen ? stepsWidth : 59, flexShrink: 0, boxSizing: "border-box", borderRight: "1px solid var(--border)", background: "var(--surface)" }}>
          <div style={isMobile ? undefined : { position: "sticky", top: 0 }}>
          {/* On desktop, as tall as the sidebar's brand row, so both bottom lines meet. */}
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, boxSizing: "border-box",
              ...(isMobile ? { marginBottom: 10 } : { height: "var(--header-h)", padding: "0 14px", borderBottom: "1px solid var(--border)" }),
            }}>
            {isMobile && <h2 style={{ fontSize: 12, fontWeight: 600, color: "var(--muted-fg)", margin: 0 }}>{lbt("live.steps", "Steps")}</h2>}
              {!isMobile && stepsOpen && <h2 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 5.5px", alignSelf: "flex-end" /* on the wordmark's baseline */, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{lbt("live.title", "Live build")}</h2>}
            {/* The same control the sidebar uses to fold itself. */}
            <button type="button" onClick={() => showSteps(!stepsOpen)} aria-expanded={stepsOpen}
              aria-label={stepsOpen ? lbt("live.stepsHide", "Hide steps") : lbt("live.stepsShow", "Show steps")}
              title={stepsOpen ? lbt("live.stepsHide", "Hide steps") : lbt("live.stepsShow", "Show steps")}
              style={{ width: 30, height: 30, padding: 0, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "var(--muted)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--fg)", cursor: "pointer" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" /><line x1="9" y1="4" x2="9" y2="20" /><polyline points={stepsOpen ? "16 9 13 12 16 15" : "13 9 16 12 13 15"} />
              </svg>
            </button>
          </div>
          {!isMobile && building && <div aria-hidden="true" className="live-build-ray live-build-ray-across"><i /></div>}
            {/* A line of dots that fills as the work advances. Folded, only the line stays. */}
          {(stepsOpen || !isMobile) && <ol ref={stepsRef} aria-live="polite" style={{ listStyle: "none", margin: 0, padding: isMobile ? "4px 0 4px 2px" : `14px 14px 14px ${stepsOpen ? 16 : 22}px`, boxSizing: "border-box", maxHeight: isMobile ? 180 : "calc(100vh - var(--header-h))", overflowY: "auto", scrollbarWidth: "none" }}>
            {draft.steps.map((step, index) => {
              const [key, fallback] = STEP_TEXT[step.op] || STEP_TEXT.dashboard;
              const last = index === draft.steps.length - 1;
              const latest = last && !created;
              const text = lbt(key, fallback, { title: step.title });
              return (
                <li key={step.seq} title={stepsOpen ? undefined : text} style={{ position: "relative", display: "flex", gap: 10, minHeight: last && !building ? 18 : 28, fontSize: 12.5, color: latest ? "var(--fg)" : "var(--muted-fg)", fontWeight: latest ? 600 : 400 }}>
                  <span aria-hidden="true" style={{ position: "relative", width: 14, flexShrink: 0 }}>
                    {(!last || building) && <span className="live-build-track" />}
                    {!last && <span className="live-build-track live-build-fill" />}
                    <span className={latest && building ? "live-build-dot live-build-dot-now" : "live-build-dot"} />
                  </span>
                  <span style={stepsOpen ? { minWidth: 0, overflowWrap: "anywhere", lineHeight: 1.45, paddingBottom: 10 }
                    : { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>{text}</span>
                </li>
              );
            })}
            {building && <li aria-hidden="true" style={{ height: 18 }}><span style={{ position: "relative", display: "block", width: 14 }}><span className="live-build-dot live-build-dot-next" /></span></li>}
          </ol>}
          </div>
          {!isMobile && building && <>
            <div aria-hidden="true" className="live-build-ray live-build-ray-up"><i /></div>
            <div aria-hidden="true" className="live-build-ray live-build-ray-down"><i /></div>
          </>}
          {/* Drag the edge to resize the panel, or far enough to fold it; click
              it to fold or unfold. The button above is the keyboard way. */}
          {!isMobile && <div aria-hidden="true" className="live-build-edge" title={lbt("live.stepsEdge", "Drag to resize, click to open or close")} {...edge} />}
        </aside>
        <div style={{ ...page, flex: 1, minWidth: 0, minHeight: 0 }}>
          <header style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
              {heading}
              <p role="status" style={{ margin: "4px 0 0", color: "var(--muted-fg)", fontSize: 13 }}>
                {created ? lbt("live.created", "Created. It is now in Dashboards.")
                  : deciding ? lbt("live.deciding", "Waiting for your approval.")
                  : building ? (agent ? lbt("live.buildingBy", "{agent} is building…", { agent }) : lbt("live.building", "The agent is building…"))
                  : missing || lbt("live.draft", "Draft. Nothing is saved until you create it.")}
              </p>
            </div>
            {created ? (
              <button type="button" style={buttonStyle(true)} onClick={() => onNavigate(createdId ? `dashboard:${createdId}` : "dashboards")}>{lbt("live.open", "Open it")}</button>
            ) : (
              <>
                <button type="button" disabled={busy || deciding} style={buttonStyle(false, busy || deciding)} onClick={() => setConfirming(true)}>{lbt("live.discard", "Discard")}</button>
                {deciding && !busy
                  ? <button type="button" style={buttonStyle(true)} onClick={() => onNavigate("approvals")}>{lbt("live.review", "Review")}</button>
                  : <button type="button" disabled={busy || Boolean(missing) || needsPassword} title={missing || (needsPassword ? lbt("live.passwordTitle", "Set the approval password first") : undefined)} style={buttonStyle(true, busy || Boolean(missing) || needsPassword)} onClick={create}>{busy ? lbt("live.creating", "Creating…") : lbt("live.create", "Create")}</button>}
              </>
            )}
          </header>
          <div aria-hidden="true" style={{ position: "relative", height: 2, flexShrink: 0, overflow: "hidden" }}>{isMobile && building && <div className="live-build-beam" />}</div>
          {draft && !created && needsPassword && (
            <div role="note" style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 14px", border: "1px solid color-mix(in srgb, var(--warn) 45%, var(--border))", background: "color-mix(in srgb, var(--warn) 8%, var(--surface))", borderRadius: 8, fontSize: 12.5, lineHeight: 1.5 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{lbt("live.passwordTitle", "Set the approval password first")}</div>
                <div style={{ color: "var(--muted-fg)" }}>{lbt("live.passwordHelp", "Create asks you to approve with a password that only you know, so an agent cannot approve its own work. This server has none yet. Run this in a terminal, in the Lintaya folder, and type it twice (at least 8 characters). This message goes away by itself.")}</div>
                <code style={{ display: "inline-block", marginTop: 8, padding: "4px 8px", borderRadius: 5, background: "var(--muted)", fontFamily: "var(--font-mono)", fontSize: 12 }}>{passwordCommand}</code>
              </div>
              <button type="button" onClick={copyCommand} style={buttonStyle(false)}>{copied ? lbt("live.copied", "Copied") : lbt("live.copy", "Copy")}</button>
            </div>
          )}
          {(error || loadError) && <div role="alert" style={{ color: "var(--err)", fontSize: 12.5 }}>{error || loadError}</div>}
          {!created && hiddenImages.length > 0 && (
            <div role="note" style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start", padding: "12px 14px", border: "1px solid color-mix(in srgb, var(--warn) 45%, var(--border))", background: "color-mix(in srgb, var(--warn) 8%, var(--surface))", borderRadius: 8, fontSize: 12.5, lineHeight: 1.5 }}>
              <div style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>
                <div style={{ fontWeight: 600 }}>{lbt("live.imagesHidden", "Images hidden in this draft: {n}", { n: hiddenImages.length })}</div>
                <div style={{ color: "var(--muted-fg)" }}>{lbt("live.imagesHelp", "Loading them contacts external sites before the draft is approved.")}</div>
                <div>{lbt("live.imageHosts", "Hosts: {hosts}", { hosts: hiddenHosts.join(", ") })}</div>
              </div>
              <button type="button" style={buttonStyle(false)} onClick={() => setImageAcceptance({ draftId: draft.id, urls: [...new Set(preparedDraft.images.map(image => image.url))] })}>{lbt("live.imagesAccept", "Accept and load images")}</button>
            </div>
          )}

          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", gap: 6, overflowX: "auto", flexShrink: 0 }}>
              {draft.boards.map(entry => (
                <button key={entry.id} type="button" aria-pressed={entry.id === board?.id} onClick={() => setBoardId(entry.id)} style={{
                  height: 30, padding: "0 12px", border: 0, borderBottom: `2px solid ${entry.id === board?.id ? "var(--accent)" : "transparent"}`,
                  background: "none", color: entry.id === board?.id ? "var(--fg)" : "var(--muted-fg)", font: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
                }}>{entry.title}</button>
              ))}
            </div>
            {board
              ? <DraftBoard key={board.id} board={board} isMobile={isMobile} freshId={freshId} building={building} client={draft.client} preparedDraft={preparedDraft} acceptedUrls={acceptedUrls} />
              : <div className={building ? "live-build-next" : undefined} style={{ flex: 1, minHeight: 200, display: "grid", placeContent: "center", justifyItems: "center", gap: 10, border: "1.5px dashed var(--border)", borderRadius: 10, color: "var(--muted-fg)", fontSize: 13 }}>{building && window.AgentIcon && <window.AgentIcon client={draft.client} size={84} />}{missing}</div>}
          </div>
        </div>

        {confirming && <window.ConfirmModal title={lbt("live.discardTitle", "Discard this draft?")}
          message={lbt("live.discardBody", "The draft “{title}” will be lost. Your saved Dashboards do not change.", { title: draft.title })}
          confirmLabel={lbt("live.discard", "Discard")} onConfirm={discard} onClose={() => setConfirming(false)} />}
        {styles}
      </section>
    );
  }

  window.LiveBuildView = LiveBuildView;
})();
