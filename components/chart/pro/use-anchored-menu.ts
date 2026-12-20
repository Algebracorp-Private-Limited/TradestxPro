"use client";

// Keeps a fixed-position menu beside the button that opened it: placed from the button's on-screen rectangle when it
// opens, and again whenever the page, the toolbar or the window moves. Closes once the button leaves its toolbar.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { MenuPosition, Rect } from "@/lib/xchart-pro/popover-position";

type Place = (r: Rect, viewport: { width: number; height: number }) => MenuPosition;

export function useAnchoredMenu(open: boolean, container: RefObject<HTMLElement | null>, place: Place, close: () => void) {
  const anchor = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState<MenuPosition | null>(null);
  const vp = () => ({ width: window.innerWidth, height: window.innerHeight });

  /** Call from the button's click handler, before opening. */
  const anchorTo = useCallback((el: HTMLElement) => {
    anchor.current = el;
    setPos(place(el.getBoundingClientRect(), vp()));
  }, [place]);

  useEffect(() => {
    if (!open) return;
    const update = (e: Event) => {
      const t = e.target, box = container.current;
      // Scrolling inside the open menu (which lives inside the container) leaves it where it is.
      if (t instanceof Node && box && t !== box && box.contains(t) && !t.contains(anchor.current)) return;
      const b = anchor.current;
      if (!b || !box) return;
      const r = b.getBoundingClientRect(), c = box.getBoundingClientRect();
      if (r.bottom < c.top || r.top > c.bottom || r.right < c.left || r.left > c.right) return close();
      setPos(place(r, vp()));
    };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, container, place, close]);

  return { pos, anchorTo };
}
