"use client";

/**
 * LiquidDistortion — WebGL Flowmap Liquid Cover & Hover Reveal Effect (OGL)
 *
 * Renders a full-viewport WebGL overlay.
 * - Displays a foreground cover image ("Home.png") on the starting page.
 * - When the user hovers, a liquid-distorted circular portal reveals
 *   the active frame of the underlying image sequence behind the cover.
 * - The portal follows the mouse with a natural margin/offset, creating
 *   an organic liquid reveal effect inspired by premium agency sites.
 * - As the user scrolls, the cover dissolves away to reveal the full sequence.
 */

import { useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from "react";
import {
  Renderer,
  Program,
  Mesh,
  Texture,
  Flowmap,
  Vec2,
  Vec4,
  Triangle,
} from "ogl";

// Helper for lerp
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ── Shader sources ─────────────────────────────────────────────────────────────

const vertex = /* glsl */ `
  attribute vec2 uv;
  attribute vec2 position;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragment = /* glsl */ `
  precision highp float;

  uniform sampler2D tMap;        // Background sequence frame texture
  uniform sampler2D tForeground; // Home.png cover texture
  uniform sampler2D tFlow;       // Velocity flowmap
  uniform float uTime;
  uniform float uScrollProgress; // 0.0 (cover fully visible) to 1.0 (sequence visible)
  uniform vec2 uMouse;           // Normalized mouse position (GL coordinates)
  uniform vec4 uResolution;      // viewport w, h and image w, h

  varying vec2 vUv;

  void main() {
    // 1. Correct aspect ratio for cover behavior
    float viewAspect = uResolution.x / uResolution.y;
    float imgAspect  = uResolution.z / uResolution.w;
    vec2 s = vec2(1.0);
    if (viewAspect > imgAspect) {
      s.y = imgAspect / viewAspect;
    } else {
      s.x = viewAspect / imgAspect;
    }
    vec2 aspectCorrectedUv = (vUv - 0.5) * s + 0.5;

    // Fade out hover portal, distortion, aberration and glow as we scroll
    float scrollFade = 1.0 - clamp(uScrollProgress, 0.0, 1.0);

    // 2. Sample the flowmap (R, G = velocity vector offset, biased by 0.5)
    vec4 flowData = texture2D(tFlow, vUv);
    vec2 flowOffset = (flowData.rg - 0.5) * 2.0;

    // 3. Apply liquid distortion to the UV coordinates
    float distortionStrength = 0.06 * scrollFade;
    vec2 distortedUv = aspectCorrectedUv + flowOffset * distortionStrength;

    // 4. Calculate aspect-corrected distance from pixel to mouse reveal center
    vec2 aspect = vec2(viewAspect, 1.0);
    vec2 portalDistort = flowOffset * 0.035 * scrollFade;
    float dist = distance((aspectCorrectedUv + portalDistort) * aspect, uMouse * aspect);

    // 5. Create the soft circular reveal mask with liquid edges
    float revealRadius = 0.22 * scrollFade;
    float softness = 0.15 * scrollFade;
    
    float hoverMask = 0.0;
    if (scrollFade > 0.001) {
      hoverMask = 1.0 - smoothstep(revealRadius - softness, revealRadius + softness, dist);
      
      // 6. Add an organic pulsing effect to the portal edge
      float pulse = sin(uTime * 2.0) * 0.006 + sin(uTime * 3.7) * 0.004;
      float pulsingDist = dist - pulse * scrollFade;
      float pulsingMask = 1.0 - smoothstep(revealRadius - softness, revealRadius + softness, pulsingDist);
      hoverMask = max(hoverMask, pulsingMask);
    }

    // 7. Combine hover mask with scroll progress
    float scrollMask = smoothstep(0.0, 1.0, uScrollProgress);
    float finalMask = clamp(hoverMask + scrollMask, 0.0, 1.0);

    // 8. Sample background (image sequence frame) with chromatic aberration
    float edgeFactor = 0.0;
    if (scrollFade > 0.001) {
      edgeFactor = smoothstep(revealRadius - softness * 1.5, revealRadius, dist);
    }
    float aberration = (length(flowOffset) * 0.012 + edgeFactor * 0.004) * scrollFade;
    float bgR = texture2D(tMap, distortedUv + vec2(aberration, 0.0)).r;
    float bgG = texture2D(tMap, distortedUv).g;
    float bgB = texture2D(tMap, distortedUv - vec2(aberration, 0.0)).b;
    vec4 bgCol = vec4(bgR, bgG, bgB, 1.0);

    // 9. Sample foreground (Home.png) with subtle distortion near portal
    vec2 fgDistortedUv = aspectCorrectedUv + flowOffset * distortionStrength * 0.4;
    vec4 fgCol = texture2D(tForeground, fgDistortedUv);

    // 10. Add a subtle glow ring around the portal edge
    float glowRing = 0.0;
    if (scrollFade > 0.001) {
      glowRing = smoothstep(revealRadius + softness * 1.2, revealRadius, dist)
               * smoothstep(revealRadius - softness * 1.5, revealRadius - softness * 0.3, dist);
    }
    vec3 glowColor = vec3(0.79, 0.66, 0.30); // Gold accent glow
    float glowIntensity = glowRing * 0.25 * scrollFade;

    // 11. Composition: mix foreground & background through the liquid mask
    vec3 color = mix(fgCol.rgb, bgCol.rgb, finalMask);
    color += glowColor * glowIntensity;

    gl_FragColor = vec4(color, 1.0);
  }
`;

// ── Types ──────────────────────────────────────────────────────────────────────

interface LiquidDistortionProps {
  /** The canvas element whose content should be distorted */
  sourceCanvas: HTMLCanvasElement | null;
  /** Whether the effect is active */
  active?: boolean;
}

export interface LiquidDistortionRef {
  setScrollProgress: (progress: number) => void;
}

// ── Component ──────────────────────────────────────────────────────────────────

const LiquidDistortion = forwardRef<LiquidDistortionRef, LiquidDistortionProps>(
  ({ sourceCanvas, active = true }, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const rendererRef = useRef<Renderer | null>(null);
    const animRef = useRef<number>(0);
    const flowmapRef = useRef<Flowmap | null>(null);
    const programRef = useRef<Program | null>(null);
    const textureRef = useRef<Texture | null>(null);

    // Expose scroll progress update imperative method to prevent React renders
    useImperativeHandle(ref, () => ({
      setScrollProgress: (val: number) => {
        if (programRef.current) {
          programRef.current.uniforms.uScrollProgress.value = val;
        }
      },
    }));

    // Track hover status and mouse coordinates
    const isHoveringRef = useRef(false);
    const mouseRef = useRef({
      x: 0,
      y: 0,
      // The "target" position where the reveal circle will follow
      // (offset from actual mouse position for the margin effect)
      targetX: -10,
      targetY: -10,
      prevX: 0,
      prevY: 0,
      velocityX: 0,
      velocityY: 0,
    });

    const activeRef = useRef(active);
    useEffect(() => {
      activeRef.current = active;
    }, [active]);

    // Initialise WebGL renderer, flowmap, textures, and render loop
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      // ── Renderer ──────────────────────────────────────────────────────────
      const renderer = new Renderer({
        alpha: true,
        premultipliedAlpha: false,
        dpr: Math.min(window.devicePixelRatio, 2),
      });
      const gl = renderer.gl;
      gl.clearColor(0, 0, 0, 0);
      container.appendChild(gl.canvas as HTMLCanvasElement);
      rendererRef.current = renderer;

      // ── Flowmap ───────────────────────────────────────────────────────────
      const flowmap = new Flowmap(gl, {
        falloff: 0.25,
        dissipation: 0.94,
        alpha: 0.6,
      });
      flowmapRef.current = flowmap;

      // ── Background Texture (Image Sequence Canvas) ────────────────────────
      const texture = new Texture(gl, {
        generateMipmaps: false,
        minFilter: (gl as any).LINEAR,
        magFilter: (gl as any).LINEAR,
      });
      textureRef.current = texture;

      // ── Foreground Texture (Home.png) ─────────────────────────────────────
      const foregroundTexture = new Texture(gl, {
        generateMipmaps: false,
        minFilter: (gl as any).LINEAR,
        magFilter: (gl as any).LINEAR,
      });

      const img = new Image();
      img.src = "/sequence/Home.png";
      img.onload = () => {
        foregroundTexture.image = img;
        foregroundTexture.needsUpdate = true;
        // Set image resolution uniforms immediately on load so the
        // aspect-correction in the shader is correct from the very first frame
        (program.uniforms.uResolution.value as Vec4).z = img.naturalWidth;
        (program.uniforms.uResolution.value as Vec4).w = img.naturalHeight;
      };

      // ── Geometry (Full-screen triangle) ──────────────────────────────────
      const geometry = new Triangle(gl);

      // ── Program (Shader) ──────────────────────────────────────────────────
      const program = new Program(gl, {
        vertex,
        fragment,
        uniforms: {
          tMap: { value: texture },
          tForeground: { value: foregroundTexture },
          tFlow: { value: flowmap.uniform.value },
          uTime: { value: 0 },
          uScrollProgress: { value: 0 },
          uMouse: { value: new Vec2(-10.0, -10.0) },
          uResolution: { value: new Vec4(1, 1, 1, 1) },
        },
        transparent: false,
        depthTest: false,
        depthWrite: false,
      });
      programRef.current = program;

      // ── Mesh ────────────────────────────────────────────────────────────
      const mesh = new Mesh(gl, { geometry, program });

      // ── Resize handler ──────────────────────────────────────────────────
      const onResize = () => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        renderer.setSize(w, h);
        (program.uniforms.uResolution.value as Vec4).x = w;
        (program.uniforms.uResolution.value as Vec4).y = h;
      };
      window.addEventListener("resize", onResize);
      onResize();

      // ── Animation loop ──────────────────────────────────────────────────
      let time = 0;
      const tick = () => {
        animRef.current = requestAnimationFrame(tick);

        if (!activeRef.current) {
          return;
        }

        time += 0.016;
        program.uniforms.uTime.value = time;

        // Update flowmap with smoothed velocity
        const m = mouseRef.current;
        flowmap.velocity.x = m.velocityX;
        flowmap.velocity.y = m.velocityY;
        // Decay velocity smoothly
        m.velocityX *= 0.88;
        m.velocityY *= 0.88;

        flowmap.update();
        program.uniforms.tFlow.value = flowmap.uniform.value;

        // Lerp mouse uniform position with the trailing margin effect
        const uM = program.uniforms.uMouse.value as Vec2;
        if (isHoveringRef.current) {
          // Smooth follow with a natural lag (creates the margin/offset feel)
          if (uM.x < -2.0) {
            // First entry — snap close but not exactly to avoid a pop
            uM.x = m.targetX;
            uM.y = m.targetY;
          } else {
            uM.x = lerp(uM.x, m.targetX, 0.08);
            uM.y = lerp(uM.y, m.targetY, 0.08);
          }
        } else {
          // Slide reveal circle offscreen when mouse leaves
          uM.x = lerp(uM.x, -10.0, 0.04);
          uM.y = lerp(uM.y, -10.0, 0.04);
        }

        // Update source texture from canvas
        // Note: canvas may be visibility:hidden but still has valid pixel data
        if (sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
          const glCtx = gl as any;
          const tex = texture;
          glCtx.bindTexture(glCtx.TEXTURE_2D, tex.texture);
          glCtx.texImage2D(
            glCtx.TEXTURE_2D,
            0,
            glCtx.RGBA,
            glCtx.RGBA,
            glCtx.UNSIGNED_BYTE,
            sourceCanvas
          );

          // Only override resolution if not already set by foreground image load
          const res = program.uniforms.uResolution.value as Vec4;
          if (res.z <= 1) {
            res.z = sourceCanvas.width;
            res.w = sourceCanvas.height;
          }
        }

        renderer.render({ scene: mesh });
      };
      animRef.current = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(animRef.current);
        window.removeEventListener("resize", onResize);
        const canvas = gl.canvas as HTMLCanvasElement;
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
        rendererRef.current = null;
      };
    }, [sourceCanvas]);

    // ── Pointer Handlers ────────────────────────────────────────────────────

    const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      const container = containerRef.current;
      if (!container || !flowmapRef.current) return;

      isHoveringRef.current = true;
      const rect = container.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = 1.0 - (e.clientY - rect.top) / rect.height; // flip Y for GL

      const m = mouseRef.current;

      // Calculate velocity from position delta
      m.velocityX = (x - m.x) * 10;
      m.velocityY = (y - m.y) * 10;

      // Update flowmap mouse position for the distortion field
      (flowmapRef.current.mouse as Vec2).x = x;
      (flowmapRef.current.mouse as Vec2).y = y;

      m.prevX = m.x;
      m.prevY = m.y;
      m.x = x;
      m.y = y;

      // The reveal target follows the mouse directly — the smooth lerp
      // in the animation loop creates the natural trailing "margin" effect
      m.targetX = x;
      m.targetY = y;
    }, []);

    const onPointerLeave = useCallback(() => {
      isHoveringRef.current = false;
    }, []);

    return (
      <div
        ref={containerRef}
        className="liquid-distortion-container"
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 1,
          pointerEvents: active ? "auto" : "none",
          opacity: active ? 1 : 0,
          transition: "none", // Instant show/hide to prevent overlap ghosting/glitch
        }}
      />
    );
  }
);

LiquidDistortion.displayName = "LiquidDistortion";
export default LiquidDistortion;
