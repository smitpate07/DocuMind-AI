import { useEffect, useRef } from "react";

type Particle = { x: number; y: number; r: number; vx: number; vy: number; phase: number; speed: number; warm: boolean };

const COUNT_PER_MEGAPIXEL = 70; // density, so small screens aren't crowded and large ones aren't empty
const MAX_PARTICLES = 110;

const PRESETS = {
  normal: { density: 1, speed: 1 },
  calm: { density: 0.45, speed: 0.55 }, // for pages people read and work on (workspace, usage)
} as const;

/**
 * Soft drifting, twinkling particles on a canvas, used over page backgrounds. Purely decorative: pointer-events
 * none, hidden from assistive tech, paused when the tab is hidden, and not rendered at all when the user prefers
 * reduced motion. Colours follow the current theme (brand tokens), including a switch between light and dark.
 */
export function ParticleField({ mode = "normal" }: { mode?: keyof typeof PRESETS }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const preset = PRESETS[mode];
    let cool = "oklch(0.82 0.13 215)";
    let warm = "oklch(0.8 0.14 80)";
    const readColors = () => {
      const styles = getComputedStyle(document.documentElement);
      cool = styles.getPropertyValue("--primary").trim() || cool;
      warm = styles.getPropertyValue("--chart-5").trim() || warm;
    };
    readColors();
    // The workspace can switch between light and dark while open: pick up the new token colours.
    const themeObserver = new MutationObserver(readColors);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });

    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let frame = 0;
    let last = performance.now();

    const spawn = (anywhere: boolean): Particle => ({
      x: Math.random() * width,
      y: anywhere ? Math.random() * height : height + 4,
      r: 0.5 + Math.random() * 1.4,
      vx: (Math.random() - 0.5) * 6 * preset.speed, // px per second
      vy: -(4 + Math.random() * 10) * preset.speed,
      phase: Math.random() * Math.PI * 2,
      speed: (0.6 + Math.random() * 1.2) * preset.speed,
      warm: Math.random() < 0.25,
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = Math.min(MAX_PARTICLES, Math.round(((width * height) / 1_000_000) * COUNT_PER_MEGAPIXEL * preset.density));
      particles = Array.from({ length: target }, () => spawn(true));
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]!;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.phase += p.speed * dt;
        if (p.y < -4 || p.x < -4 || p.x > width + 4) particles[i] = spawn(false);
        const twinkle = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(p.phase));
        ctx.globalAlpha = twinkle;
        ctx.fillStyle = p.warm ? warm : cool;
        ctx.shadowColor = p.warm ? warm : cool;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      frame = requestAnimationFrame(draw);
    };
    const onVisibility = () => (document.hidden ? cancelAnimationFrame(frame) : start());

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    document.addEventListener("visibilitychange", onVisibility);
    start();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      themeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mode]);

  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full dark:mix-blend-screen" />;
}
