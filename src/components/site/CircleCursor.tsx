import { useEffect, useRef } from "react";

// Elements that enlarge the ring (clickable things).
const INTERACTIVE = "a, button, [role='button'], [role='tab'], [role='radio'], [role='menuitem'], [role='menuitemradio'], summary, label, select, input[type='checkbox'], input[type='radio'], input[type='file']";
// Elements where people type: the ring hides and the normal text cursor shows.
const TEXT_ENTRY = "input:not([type='checkbox']):not([type='radio']):not([type='button']):not([type='submit']):not([type='range']):not([type='file']), textarea, [contenteditable='true']";

/**
 * A thin ring that follows the mouse in place of the arrow pointer, on every page.
 * Only on devices with a precise pointer (mouse/trackpad): touch screens keep their normal behaviour.
 * Text fields keep the normal I-beam cursor; links and buttons enlarge the ring.
 */
export function CircleCursor() {
  const ringRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ring = ringRef.current;
    if (!ring || !window.matchMedia?.("(pointer: fine)").matches) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const root = document.documentElement;
    root.classList.add("circle-cursor");

    const target = { x: -100, y: -100 };
    const pos = { x: -100, y: -100 };
    let frame = 0;
    let visible = false;

    const render = () => {
      // Ease towards the mouse for a smooth trail (instant when reduced motion is requested).
      const ease = reduceMotion ? 1 : 0.28;
      pos.x += (target.x - pos.x) * ease;
      pos.y += (target.y - pos.y) * ease;
      ring.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, -50%)`;
      frame = requestAnimationFrame(render);
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      target.x = event.clientX;
      target.y = event.clientY;
      if (!visible) {
        pos.x = target.x;
        pos.y = target.y;
        visible = true;
      }
      const el = event.target instanceof Element ? event.target : null;
      const typing = !!el?.closest(TEXT_ENTRY);
      ring.dataset["state"] = typing ? "hidden" : el?.closest(INTERACTIVE) ? "hover" : "default";
    };
    const onDown = () => ring.dataset["pressed"] = "true";
    const onUp = () => delete ring.dataset["pressed"];
    const onLeave = () => {
      ring.dataset["state"] = "hidden";
      visible = false;
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frame);
      root.classList.remove("circle-cursor");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return <div ref={ringRef} aria-hidden="true" data-state="hidden" className="circle-cursor-ring" />;
}
