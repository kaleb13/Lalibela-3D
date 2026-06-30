"use client";

/**
 * Lalibela — Cinematic GSAP Scroll-Pinned Image Sequence Exploration
 *
 * ARCHITECTURE
 * ────────────
 * 1. The sequence container is pinned at the top of the screen using GSAP ScrollTrigger.
 * 2. GSAP creates a pin spacer that pushes the rest of the page content down.
 * 3. As the user scrolls, the scrollbar moves naturally. The container stays pinned in view,
 *    and the scroll progress (0→1) drives the 102 WebP frames on the canvas.
 * 4. The next page content is completely hidden below the pin spacer and cannot enter
 *    the viewport until the sequence reaches its final frame.
 * 5. Once the sequence is complete, the container is unpinned and scrolls up out of view.
 */

import { useEffect, useRef, useState, useCallback } from "react";
import LiquidDistortion, { LiquidDistortionRef } from "./LiquidDistortion";
import Lenis from "lenis";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

// Register the ScrollTrigger plugin
gsap.registerPlugin(ScrollTrigger);

// ── Helpers ────────────────────────────────────────────────────────────────────
const lerp    = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp   = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => clamp(v, 0, 1);
const smoothstep = (v: number) => v * v * (3 - 2 * v);

// ── Config ─────────────────────────────────────────────────────────────────────
const START_FRAME  = 15;               // Sequence starts at _015.webp
const TOTAL_FRAMES = 102 - START_FRAME; // 87 frames: _015 → _101
const LERP_FACTOR  = 0.12;             // frame scrubbing smoothing

// Maps index 0–86 → _015.webp through _101.webp
const frameSrc = (i: number) =>
  `/sequence/Atoms - Lalibela Church Video Plan_${String(i + START_FRAME).padStart(3, "0")}.webp`;

// ── Panel scroll bands [startFraction, endFraction] ───────────────────────────
const BANDS: [number, number][] = [
  [0.12, 0.35], // Chapter 1: The Excavation
  [0.40, 0.65], // Chapter 2: The Concentric Crosses
  [0.70, 0.92], // Chapter 3: The Living Sanctuary
];
const EDGE = 0.12;

// ── Component ──────────────────────────────────────────────────────────────────
export default function Experience() {
  const [loadPct, setLoadPct] = useState(0);
  const [ready,   setReady]   = useState(false);

  // Custom Scrollbar States
  const [scrollbarHeight, setScrollbarHeight] = useState(100);
  const [scrollbarTop, setScrollbarTop]       = useState(4);
  const [scrollbarVisible, setScrollbarVisible] = useState(true);
  const [isDragging, setIsDragging]           = useState(false);

  // Nav menu — 'closed' | 'open' | 'closing'
  const [menuState, setMenuState] = useState<'closed'|'open'|'closing'>('closed');

  const openMenu  = () => setMenuState('open');
  const closeMenu = () => {
    setMenuState('closing');
    setTimeout(() => setMenuState('closed'), 300); // matches menu-collapse duration
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef    = useRef<HTMLCanvasElement>(null);
  const loaderRef    = useRef<HTMLDivElement>(null);
  const hintRef      = useRef<HTMLDivElement>(null);
  const barRef       = useRef<HTMLDivElement>(null);
  const heroRef      = useRef<HTMLDivElement>(null);
  const glowRef      = useRef<HTMLDivElement>(null);
  const eyebrowRef   = useRef<HTMLSpanElement>(null);
  const titleRef     = useRef<HTMLHeadingElement>(null);
  const descRef      = useRef<HTMLParagraphElement>(null);
  const ctaRef       = useRef<HTMLAnchorElement>(null);
  const panelRefs    = useRef<(HTMLDivElement | null)[]>([]);

  // Scroll prompt ref
  const scrollPromptRef = useRef<HTMLDivElement>(null);
  const liquidDistortionRef = useRef<LiquidDistortionRef>(null);

  const indicatorFillRef = useRef<HTMLDivElement>(null);
  const activeNumRef     = useRef<HTMLSpanElement>(null);

  const imagesRef    = useRef<HTMLImageElement[]>([]);

  // Refs for tracking target and smoothed progress in the rAF loop
  const progressRef  = useRef({ target: 0, smooth: 0 });

  // Liquid overlay permanently disabled — sequence plays directly on canvas
  const [liquidActive] = useState(false);
  const liquidActiveRef = useRef(false);
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);

  // Dragging scroll reference
  const dragStartY = useRef(0);
  const dragStartScrollY = useRef(0);

  // ── Preload all frames ───────────────────────────────────────────────────────
  useEffect(() => {
    let loaded = 0;
    const images: HTMLImageElement[] = new Array(TOTAL_FRAMES);

    for (let i = 0; i < TOTAL_FRAMES; i++) {
      const img = new Image();
      img.src = frameSrc(i);
      const idx = i;

      const finish = () => {
        images[idx] = img;
        loaded++;
        setLoadPct(Math.round((loaded / TOTAL_FRAMES) * 100));
        if (loaded === TOTAL_FRAMES) {
          imagesRef.current = images;
          setReady(true);
        }
      };
      img.onload  = finish;
      img.onerror = finish;
    }
  }, []);

  // ── Custom Scrollbar Logic ───────────────────────────────────────────────────
  useEffect(() => {
    const updateScrollbar = () => {
      const scrollHeight = document.documentElement.scrollHeight;
      const clientHeight = window.innerHeight;
      const totalScrollable = scrollHeight - clientHeight;

      if (totalScrollable <= 0) {
        setScrollbarVisible(false);
        return;
      }

      setScrollbarVisible(true);

      // Height of thumb relative to viewport scroll area
      const ratio = clientHeight / scrollHeight;
      const thumbHeight = Math.max(48, clientHeight * ratio);
      setScrollbarHeight(thumbHeight);

      // Offset position of thumb
      const scrollPct = window.scrollY / totalScrollable;
      const maxTop = clientHeight - thumbHeight - 8; // 8px padding margin
      setScrollbarTop(scrollPct * maxTop + 4);
    };

    window.addEventListener("scroll", updateScrollbar, { passive: true });
    window.addEventListener("resize", updateScrollbar);
    
    // Initial calculate
    updateScrollbar();

    // Poll to capture dynamically loaded layouts/adjustments
    const interval = setInterval(updateScrollbar, 500);

    return () => {
      window.removeEventListener("scroll", updateScrollbar);
      window.removeEventListener("resize", updateScrollbar);
      clearInterval(interval);
    };
  }, []);

  // Custom Scrollbar Drag event
  const onThumbMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    dragStartY.current = e.clientY;
    dragStartScrollY.current = window.scrollY;
  };

  useEffect(() => {
    if (!isDragging) return;

    const onMouseMove = (e: MouseEvent) => {
      const deltaY = e.clientY - dragStartY.current;
      const totalScrollable = document.documentElement.scrollHeight - window.innerHeight;
      const clientHeight = window.innerHeight;
      
      const ratio = clientHeight / document.documentElement.scrollHeight;
      const thumbHeight = Math.max(48, clientHeight * ratio);
      const maxScrollbarTrack = clientHeight - thumbHeight - 8;

      const scrollFraction = deltaY / maxScrollbarTrack;
      const targetScrollY = dragStartScrollY.current + scrollFraction * totalScrollable;
      
      window.scrollTo(0, clamp(targetScrollY, 0, totalScrollable));
    };

    const onMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);

    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [isDragging]);



  // ── Main experience setup ────────────────────────────────────────────────────
  useEffect(() => {
    if (!ready) return;

    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Size canvas to the natural image resolution
    const firstImg = imagesRef.current.find(Boolean);
    if (firstImg) {
      canvas.width  = firstImg.naturalWidth  || 1920;
      canvas.height = firstImg.naturalHeight || 1080;
    }

    const drawFrame = (idx: number) => {
      const img = imagesRef.current[clamp(Math.round(idx), 0, TOTAL_FRAMES - 1)];
      if (!img || !ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    drawFrame(0);

    // ── Lenis smooth scroll ──────────────────────────────────────────────────
    const lenis = new Lenis({
      duration: 1.2,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    });

    lenis.on("scroll", () => ScrollTrigger.update());
    const lenisRaf = gsap.ticker.add((time) => lenis.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);

    // ── GSAP ScrollTrigger for Pinning & Progress ────────────────────────────
    const trigger = ScrollTrigger.create({
      trigger: container,
      start: "top top",
      end: "+=300%", // pin for 3 screen heights
      pin: true,
      scrub: true,
      onUpdate: (self) => {
        progressRef.current.target = self.progress;
      },
    });

    // ── Reveal hero after load ───────────────────────────────────────────────
    const hero = heroRef.current;
    if (hero) {
      hero.style.opacity   = "0";
      hero.style.transform = "translateY(20px)";
      requestAnimationFrame(() => {
        hero.style.transition = "opacity 1.2s ease, transform 1.2s ease";
        hero.style.opacity    = "1";
        hero.style.transform  = "translateY(0)";
      });
    }

    // ── Panels — start hidden ───────────────────────────────────────────────
    panelRefs.current.forEach((el) => {
      if (el) { el.style.opacity = "0"; el.style.transform = "translateY(28px)"; }
    });

    // (Mouse parallax removed — liquid distortion effect handles hover interaction)

    // ── rAF loop for rendering sequence ──────────────────────────────────────
    let rafId = 0;

    const tick = () => {
      const p = progressRef.current;

      // Lerp target to smooth progress
      p.smooth = lerp(p.smooth, p.target, LERP_FACTOR);
      if (Math.abs(p.smooth - p.target) < 0.0002) {
        p.smooth = p.target;
      }

      const rawP = p.smooth;

      // ── Sequence playback: scroll 0→1 drives frames 0→86 ────────────────
      const frameIndex = rawP * (TOTAL_FRAMES - 1);
      drawFrame(frameIndex);

      // 6. Central scroll prompt fades out
      if (scrollPromptRef.current) {
        const promptAlpha = clamp01(1 - rawP / 0.04);
        scrollPromptRef.current.style.opacity = promptAlpha.toFixed(3);
        scrollPromptRef.current.style.pointerEvents = promptAlpha < 0.05 ? "none" : "auto";
      }

      // (Parallax removed — liquid distortion overlay handles hover)
      // Keep canvas at 1:1 scale for WebGL texture capture
      canvas.style.transform = 'none';

      // ── Progress bar ─────────────────────────────────────────────────────
      if (barRef.current) barRef.current.style.width = `${rawP * 100}%`;

      // ── Right Side Vertical Indicator Update ──────────────────────────────
      if (indicatorFillRef.current) {
        indicatorFillRef.current.style.height = `${rawP * 100}%`;
      }
      if (activeNumRef.current) {
        let activeNum = "01";
        if (rawP > 0.35 && rawP <= 0.68) activeNum = "02";
        else if (rawP > 0.68) activeNum = "03";
        activeNumRef.current.textContent = activeNum;
      }

      // ── Right indicator fade out at end & fade in at start ───────────────
      if (hintRef.current) {
        const startAlpha = clamp01(rawP / 0.05);
        const endAlpha = clamp01(1 - (rawP - 0.95) / 0.05);
        const indicatorAlpha = Math.min(startAlpha, endAlpha);
        hintRef.current.style.opacity = indicatorAlpha.toFixed(3);
      }

      // ── Hero fade-out on scroll ──────────────────────────────────────────
      // Hero starts fully visible (opacity 1) at scroll 0, and fades out by 8% of the scroll.
      const heroAlpha = clamp01(1 - rawP / 0.08);
      if (heroRef.current) {
        heroRef.current.style.opacity       = heroAlpha.toFixed(3);
        heroRef.current.style.pointerEvents = heroAlpha < 0.05 ? "none" : "auto";
      }

      // ── Hero parallax ────────────────────────────────────────────────────
      const vh     = window.innerHeight;
      const offset = rawP * vh;
      if (glowRef.current)    glowRef.current.style.transform    = `translateY(${-offset * 0.18}px)`;
      if (eyebrowRef.current) eyebrowRef.current.style.transform = `translateY(${-offset * 0.45}px)`;
      if (titleRef.current)   titleRef.current.style.transform   = `translateY(${-offset * 0.58}px)`;
      if (descRef.current)    descRef.current.style.transform    = `translateY(${-offset * 0.68}px)`;
      if (ctaRef.current)     ctaRef.current.style.transform     = `translateY(${-offset * 0.78}px)`;

      // ── Chapters fade ────────────────────────────────────────────────────
      panelRefs.current.forEach((el, i) => {
        if (!el) return;
        const [s, e] = BANDS[i];
        let alpha = 0;
        let ty    = 28;

        if (rawP >= s && rawP <= e) {
          const t = (rawP - s) / (e - s);

          if (t < EDGE) {
            const p = smoothstep(t / EDGE);
            alpha = p;
            ty    = 28 * (1 - p);
          } else if (t > 1 - EDGE) {
            const p = smoothstep((1 - t) / EDGE);
            alpha = p;
            ty    = -10 * (1 - p);
          } else {
            alpha = 1;
            ty    = 0;
          }
        }

        el.style.opacity       = alpha.toFixed(3);
        el.style.transform     = `translateY(${ty.toFixed(1)}px)`;
        el.style.pointerEvents = alpha > 0.3 ? "auto" : "none";
      });

      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    // ── Cleanup ──────────────────────────────────────────────────────────────
    return () => {
      cancelAnimationFrame(rafId);
      gsap.ticker.remove(lenisRaf);
      trigger.kill();
      lenis.destroy();
    };
  }, [ready]);

  // ── JSX ───────────────────────────────────────────────────────────────────────
  return (
    <div className="portfolio-wrapper">


      {/* ── Navigation Bar ── */}
      <nav className="site-nav">
        <div className="nav-inner">

          {/* Brand */}
          <a className="nav-brand" href="#" aria-label="Lalibela home">
            {/* Logo.svg — the cross mark from /public */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/Logo.svg" alt="" className="nav-icon" aria-hidden="true" />
            <span className="nav-wordmark">LALIBELA</span>
          </a>

          {/* Hamburger — morphs to × when open */}
          <div className="nav-right">
            <button
              className={`nav-hamburger ${menuState !== 'closed' ? "nav-hamburger--active" : ""}`}
              onClick={() => menuState === 'closed' ? openMenu() : closeMenu()}
              aria-label={menuState !== 'closed' ? "Close menu" : "Open menu"}
              aria-expanded={menuState === 'open'}
            >
              <span /><span /><span />
            </button>
          </div>
        </div>

        {/* Backdrop — click outside to close */}
        <div
          className={`nav-backdrop ${menuState === 'open' ? "nav-backdrop--visible" : ""}`}
          onClick={closeMenu}
          aria-hidden="true"
        />

        {/* Floating white card — pops out of top-right corner */}
        <div
          className={`nav-drawer ${menuState === 'open' ? "nav-drawer--open" : ""} ${menuState === 'closing' ? "nav-drawer--closing" : ""}`}
          aria-hidden={menuState === 'closed'}
        >
          <ul className="nav-drawer-list">
            <li><a href="#" onClick={closeMenu}>Home</a></li>
            <li><a href="#" onClick={closeMenu}>History</a></li>
            <li><a href="#" onClick={closeMenu}>Architecture</a></li>
            <li><a href="#" onClick={closeMenu}>Gallery</a></li>
            <li><a href="mailto:hello@lalibela.design" onClick={closeMenu}>Contact</a></li>
          </ul>
        </div>
      </nav>
      {/* Loading screen */}
      <div
        ref={loaderRef}
        className="loader"
        style={{
          opacity:       ready ? 0 : 1,
          pointerEvents: ready ? "none" : "auto",
          transition:    "opacity 0.9s cubic-bezier(0.16,1,0.3,1)",
        }}
      >
        <div className="loader-inner">
          <span className="loader-eyebrow">Descending into Lalibela</span>
          <div className="loader-bar-track">
            <div className="loader-bar-fill" style={{ width: `${loadPct}%` }} />
          </div>
          <span className="loader-pct">{loadPct}%</span>
        </div>
      </div>

      {/* Custom Overlay Scrollbar */}
      {scrollbarVisible && (
        <div className="custom-scrollbar-track">
          <div
            className={`custom-scrollbar-thumb ${isDragging ? "custom-scrollbar-thumb--dragging" : ""}`}
            style={{
              height: `${scrollbarHeight}px`,
              transform: `translateY(${scrollbarTop}px)`
            }}
            onMouseDown={onThumbMouseDown}
          />
        </div>
      )}

      {/* ── Sequence Scroll parent container (GSAP pins this) ── */}
      <div ref={containerRef} className="sequence-scroll-parent">

        {/* Sticky container */}
        <div className="sequence-sticky-container">

          {/* Source canvas — hidden when WebGL is active to prevent double-image stacking */}
          <div
            className="canvas-wrap"
            style={{
              visibility: liquidActive ? "hidden" : "visible",
            }}
          >
            <canvas
              ref={(el) => {
                canvasRef.current = el;
                if (el && el !== sourceCanvas) {
                  setSourceCanvas(el);
                }
              }}
              className="seq-canvas"
            />
          </div>

          {/* WebGL Liquid Distortion Overlay */}
          <LiquidDistortion
            ref={liquidDistortionRef}
            sourceCanvas={sourceCanvas}
            active={liquidActive}
          />

          {/* Vignette */}
          <div className="ui-overlay" />



          {/* Hero */}
          <div ref={heroRef} className="hero" style={{ opacity: 0 }}>
            <div ref={glowRef} className="hero-glow" />
            <h1 ref={titleRef} className="hero-title">
              BETE&nbsp;GIYORGIS
            </h1>
            <p ref={descRef} className="hero-desc">
              The Church of Saint George carved as a single cross into living rock. One of the most extraordinary structures ever built by human hands.
            </p>
          </div>

          {/* Cinematic Chapters */}
          <div
            ref={(el) => { panelRefs.current[0] = el; }}
            className="panel panel--right"
            style={{ opacity: 0 }}
          >
            <span className="eyebrow">Chapter I · The Excavation</span>
            <h2 className="headline">Carved Downward</h2>
            <p className="body-text">
              Freed from the surrounding volcanic rock, Bete Giyorgis was cut straight down into the mountain, leaving a deep rectangular trench on all four sides.
            </p>
          </div>

          <div
            ref={(el) => { panelRefs.current[1] = el; }}
            className="panel"
            style={{ opacity: 0 }}
          >
            <span className="eyebrow">Chapter II · The Roof</span>
            <h2 className="headline">Three Nested Crosses</h2>
            <p className="body-text">
              The flat roof bears concentric Greek crosses engraved in relief. From the sky, the pattern reads like a holy seal stamped into stone.
            </p>
          </div>

          <div
            ref={(el) => { panelRefs.current[2] = el; }}
            className="panel panel--right"
            style={{ opacity: 0 }}
          >
            <span className="eyebrow">Chapter III · The Purpose</span>
            <h2 className="headline">A Living Sanctuary</h2>
            <p className="body-text">
              Built by King Lalibela as a representation of Jerusalem, the church remains a primary pilgrimage site after 800 years of continuous use.
            </p>
          </div>

          {/* Progress bar */}
          <div className="progress-track">
            <div ref={barRef} className="progress-fill" />
          </div>



        </div>
      </div>

      {/* ── Content Sections below (scrolls up naturally) ── */}
      <div className="details-page">

        {/* Section 1: History */}
        <section className="detail-section section-history">
          <div className="detail-container">
            <div className="section-label">01 / Origin</div>
            <div className="detail-split">
              <h2 className="detail-headline">The King's Vision</h2>
              <div className="detail-content">
                <p>
                  In the late 12th century, King Gebre Mesqel Lalibela set out to construct a "New Jerusalem" in the highland village of Roha, after Muslim conquests cut off traditional pilgrimage routes to the Holy Land.
                </p>
                <p>
                  Bete Giyorgis is the crowning achievement of this endeavor — a physical testament to faith, carved entirely by hand. Local legend says that angels descended by night to work alongside the stone masons, doubling their progress.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Architecture Grid */}
        <section className="detail-section section-architecture">
          <div className="detail-container">
            <div className="section-label">02 / Engineering</div>
            <h2 className="detail-section-title">Architectural Wonders</h2>
            <div className="feature-grid">
              <div className="grid-card">
                <div className="card-num">12m</div>
                <h3 className="card-title">Vertical Depth</h3>
                <p className="card-desc">
                  The church stands in a pit 12 meters deep. Workers removed approximately 3,400 tonnes of solid stone to isolate the monolith.
                </p>
              </div>
              <div className="grid-card">
                <div className="card-num">Zero</div>
                <h3 className="card-title">Mortar or Joints</h3>
                <p className="card-desc">
                  Every pillar, window, archway, and vault was sculpted in place from the solid volcanic basalt. There are no structural joints.
                </p>
              </div>
              <div className="grid-card">
                <div className="card-num">100%</div>
                <h3 className="card-title">Natural Drainage</h3>
                <p className="card-desc">
                  Integrated drainage gutters route rainwater away from the facade, protecting the soft rock from water damage for eight centuries.
                </p>
              </div>
              <div className="grid-card">
                <div className="card-num">Tunnels</div>
                <h3 className="card-title">Subterranean Network</h3>
                <p className="card-desc">
                  A labyrinth of dark, rock-cut trenches, tunnels, and chambers connects Bete Giyorgis to the other ten churches in the complex.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Liturgy */}
        <section className="detail-section section-liturgy">
          <div className="detail-container">
            <div className="section-label">03 / Liturgy</div>
            <div className="detail-split">
              <h2 className="detail-headline">A Living Heritage</h2>
              <div className="detail-content">
                <blockquote>
                  "We do not worship the stone; we worship the spirit that carved it. For eight centuries, the stone has held our prayers."
                </blockquote>
                <p>
                  Unlike ancient ruins, Bete Giyorgis is not a dead monument. It is a vibrant liturgical center. Every year, thousands of white-robed orthodox pilgrims gather at the site during Genna (Christmas), creating a sea of devotion.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="detail-footer">
          <div className="footer-container">
            <div className="footer-col">
              <span className="footer-logo">Bete Giyorgis</span>
              <p className="footer-copy">© 2026 Lalibela Heritage Project. All rights reserved.</p>
            </div>
            <div className="footer-col">
              <span className="footer-meta-label">Location</span>
              <span className="footer-meta-val">Lasta Highlands, Amhara, Ethiopia</span>
            </div>
            <div className="footer-col">
              <span className="footer-meta-label">Status</span>
              <span className="footer-meta-val">UNESCO World Heritage Site</span>
            </div>
          </div>
        </footer>
      </div>

    </div>
  );
}
