"use client";

import { useEffect, useRef } from "react";

/**
 * Signature effect: thousands of gold particles that assemble into ₹, then $, then €, then the Pulse coin, and scatter
 * away from the pointer (or a finger) before springing home. It tells the product's story in one image: one payment,
 * any currency.
 *
 * Engineering notes:
 * - Canvas 2D, additive blending, DPR capped at 2, translucent clear for soft trails.
 * - One rAF loop, frame-rate independent (dt clamped to 40 ms); paused off-screen and in hidden tabs.
 * - prefers-reduced-motion: draws the coin once, no loop.
 */

export type ShapeKind = "rupee" | "dollar" | "euro" | "coin";
const SEQUENCE: ShapeKind[] = ["rupee", "dollar", "euro", "coin"];
const GLYPH: Record<Exclude<ShapeKind, "coin">, string> = { rupee: "₹", dollar: "$", euro: "€" };

type Particle = { x: number; y: number; vx: number; vy: number; tx: number; ty: number; hue: number; light: number; size: number; seed: number };

type Props = {
  /** Where the shape sits, as a function of the canvas size (CSS px). */
  anchor?: (w: number, h: number) => { cx: number; cy: number; size: number };
  /** ms each shape holds before morphing to the next. */
  hold?: number;
  className?: string;
  onShapeChange?: (kind: ShapeKind) => void;
  density?: number;
};

const defaultAnchor = (w: number, h: number) =>
  w >= 900 ? { cx: w * 0.73, cy: h * 0.5, size: Math.min(h * 0.6, w * 0.34) } : { cx: w / 2, cy: h * 0.27, size: Math.min(w * 0.7, h * 0.32) };

/** Samples a shape's filled pixels into target points (CSS px). */
function sampleShape(kind: ShapeKind, cx: number, cy: number, size: number, step: number): { x: number; y: number }[] {
  const S = Math.ceil(size);
  if (!Number.isFinite(S) || S < 8) return [];
  const off = document.createElement("canvas");
  off.width = S;
  off.height = S;
  const o = off.getContext("2d", { willReadFrequently: true });
  if (!o) return [];
  o.fillStyle = "#fff";
  o.strokeStyle = "#fff";
  if (kind === "coin") {
    const r = S * 0.46;
    o.lineWidth = S * 0.07;
    o.beginPath();
    o.arc(S / 2, S / 2, r, 0, Math.PI * 2);
    o.stroke();
    // The Pulse mark's heartbeat line, scaled from its 48×48 viewBox.
    const k = S / 48;
    o.lineWidth = S * 0.075;
    o.lineCap = "round";
    o.lineJoin = "round";
    o.beginPath();
    const pts: [number, number][] = [[8.5, 25], [16, 25], [19.2, 16.6], [25.2, 33.4], [29.4, 21.8], [32.3, 25], [39.5, 25]];
    pts.forEach(([x, y], i) => (i ? o.lineTo(x * k, y * k) : o.moveTo(x * k, y * k)));
    o.stroke();
  } else {
    o.textAlign = "center";
    o.textBaseline = "middle";
    o.font = `800 ${Math.round(S * 0.92)}px "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif`;
    o.fillText(GLYPH[kind], S / 2, S * 0.53);
  }
  const data = o.getImageData(0, 0, S, S).data;
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < S; y += step)
    for (let x = 0; x < S; x += step) if (data[(y * S + x) * 4 + 3] > 120) out.push({ x: cx - S / 2 + x, y: cy - S / 2 + y });
  return out;
}

export function ParticleField({ anchor = defaultAnchor, hold = 3400, className, onShapeChange, density = 1 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const shapeCb = useRef(onShapeChange);
  shapeCb.current = onShapeChange;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let W = 0;
    let H = 0;
    let particles: Particle[] = [];
    let targets: { x: number; y: number }[][] = [];
    let shapeIndex = 0;
    let lastSwitch = performance.now();
    let raf = 0;
    let visible = true;
    let last = performance.now();
    const pointer = { x: -9999, y: -9999, active: false };

    function assign(index: number) {
      const t = targets[index];
      if (!t?.length) return;
      // Shuffle-free assignment: particle i takes point (i * stride) so every point is covered and none clump.
      const n = particles.length;
      for (let i = 0; i < n; i++) {
        const p = t[Math.floor((i / n) * t.length + (particles[i].seed * 7) % 1) % t.length];
        particles[i].tx = p.x + (particles[i].seed - 0.5) * 1.2;
        particles[i].ty = p.y + (particles[i].seed * 1.7 - 0.85) * 1.2;
      }
      shapeCb.current?.(SEQUENCE[index]);
    }

    function build() {
      const rect = canvas!.getBoundingClientRect();
      W = rect.width;
      H = rect.height;
      // Not laid out yet (or hidden): the ResizeObserver calls build() again once there is a real size.
      if (W < 2 || H < 2) return false;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas!.width = Math.round(W * dpr);
      canvas!.height = Math.round(H * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { cx, cy, size } = anchor(W, H);
      const step = Math.max(3, Math.round(size / (W < 640 ? 70 : 105) / density));
      targets = SEQUENCE.map((k) => sampleShape(k, cx, cy, size, step));
      const most = Math.max(0, ...targets.map((t) => t.length));
      if (!most) return false;
      const count = Math.min(W < 640 ? 1500 : 3200, most);
      const old = particles;
      particles = Array.from({ length: count }, (_, i) => {
        const prev = old[i];
        const seed = Math.random();
        return {
          x: prev?.x ?? Math.random() * W,
          y: prev?.y ?? Math.random() * H,
          vx: 0,
          vy: 0,
          tx: 0,
          ty: 0,
          hue: 36 + Math.random() * 12,
          light: 52 + Math.random() * 26,
          size: 1 + Math.random() * 1.4,
          seed,
        };
      });
      assign(shapeIndex);
      return true;
    }

    function drawStatic() {
      ctx!.clearRect(0, 0, W, H);
      ctx!.globalCompositeOperation = "lighter";
      for (const p of particles) {
        ctx!.fillStyle = `hsla(${p.hue},85%,${p.light}%,.85)`;
        ctx!.fillRect(p.tx, p.ty, p.size, p.size);
      }
      ctx!.globalCompositeOperation = "source-over";
    }

    function frame(now: number) {
      raf = requestAnimationFrame(frame);
      if (!visible) {
        last = now;
        return;
      }
      const dt = Math.min(40, now - last) / 16.67;
      last = now;
      if (now - lastSwitch > hold) {
        lastSwitch = now;
        shapeIndex = (shapeIndex + 1) % SEQUENCE.length;
        assign(shapeIndex);
        // A small outward kick so the morph reads as a burst, not a slide.
        for (const p of particles) {
          p.vx += (Math.random() - 0.5) * 6;
          p.vy += (Math.random() - 0.5) * 6;
        }
      }
      ctx!.globalCompositeOperation = "source-over";
      ctx!.fillStyle = "rgba(10,10,10,0.32)";
      ctx!.fillRect(0, 0, W, H);
      ctx!.globalCompositeOperation = "lighter";
      const spring = 0.022 * dt;
      const damp = Math.pow(0.86, dt);
      const t = now / 1000;
      for (const p of particles) {
        if (pointer.active) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const dd = dx * dx + dy * dy;
          if (dd < 14000) {
            const k = (700 / (dd + 80)) * dt;
            p.vx += dx * k;
            p.vy += dy * k;
          }
        }
        const wob = Math.sin(t * 1.3 + p.seed * 40) * 0.25;
        p.vx += (p.tx + wob - p.x) * spring;
        p.vy += (p.ty - wob - p.y) * spring;
        p.vx *= damp;
        p.vy *= damp;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const twinkle = 0.55 + 0.45 * Math.sin(t * 2 + p.seed * 60);
        ctx!.fillStyle = `hsla(${p.hue},88%,${p.light}%,${0.35 + 0.5 * twinkle})`;
        ctx!.fillRect(p.x, p.y, p.size, p.size);
      }
      ctx!.globalCompositeOperation = "source-over";
    }

    const ready = build();
    if (reduced) {
      shapeIndex = SEQUENCE.length - 1;
      assign(shapeIndex);
      if (ready) drawStatic();
    } else {
      raf = requestAnimationFrame(frame);
    }

    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      pointer.active = true;
    };
    const onLeave = () => {
      pointer.active = false;
    };
    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (build() && reduced) drawStatic();
      }, 120);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && document.visibilityState === "visible";
    });
    io.observe(canvas);
    const onVis = () => {
      visible = document.visibilityState === "visible";
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, { passive: true });
    window.addEventListener("pointerup", onLeave, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      window.removeEventListener("pointerup", onLeave);
      document.removeEventListener("pointerleave", onLeave);
      ro.disconnect();
      window.clearTimeout(resizeTimer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [anchor, hold, density]);

  return <canvas ref={ref} className={className} aria-hidden />;
}
