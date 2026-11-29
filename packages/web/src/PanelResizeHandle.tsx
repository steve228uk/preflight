import { useLayoutEffect, useRef, useState } from "react";
import "./panel-resize.css";

const panels = {
  navigation: { id: "review-navigation", label: "Review sidebar", min: 180, max: 440, share: 0.22 },
  files: { id: "review-files", label: "Files changed", min: 172, max: 520, share: 0.25 },
  notes: { id: "review-notes", label: "Review notes", min: 240, max: 540, share: 0.30 },
};

export function PanelResizeHandle({ panel }: { panel: keyof typeof panels }) {
  const { id, label, min, max, share } = panels[panel];
  const key = `preflight.panel-width.${panel}`;
  const direction = panel === "notes" ? -1 : 1;
  const preference = useRef<number | null>(null);
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const [bounds, setBounds] = useState({ width: min, limit: max });

  function limit() {
    return Math.max(min, Math.min(max, Math.floor(window.innerWidth * share)));
  }

  function resize(width: number) {
    const element = document.getElementById(id);
    if (!element) return;
    const maximum = limit();
    const value = Math.round(Math.max(min, Math.min(width, maximum)));
    element.style.width = `${value}px`;
    preference.current = value;
    setBounds({ width: value, limit: maximum });
  }

  function save() {
    if (preference.current !== null) {
      try { localStorage.setItem(key, String(preference.current)); } catch {}
    }
  }

  useLayoutEffect(() => {
    const element = document.getElementById(id);
    if (!element) return;
    try {
      const saved = Number(localStorage.getItem(key));
      preference.current = Number.isFinite(saved) && saved >= min && saved <= max ? saved : null;
    } catch { preference.current = null; }

    const sync = () => {
      const maximum = limit();
      if (preference.current !== null) element.style.width = `${Math.min(preference.current, maximum)}px`;
      setBounds({ width: Math.round(element.getBoundingClientRect().width), limit: maximum });
    };
    sync();
    window.addEventListener("resize", sync);
    return () => {
      window.removeEventListener("resize", sync);
      element.style.removeProperty("width");
    };
  }, [panel]);

  return <div
    className={`panel-resize-handle resize-${panel}`}
    role="separator" tabIndex={0}
    aria-label={label} aria-controls={id} aria-orientation="vertical"
    aria-valuemin={min} aria-valuemax={bounds.limit} aria-valuenow={bounds.width}
    aria-valuetext={`${bounds.width} pixels`}
    title={`Resize ${label.toLowerCase()} · Drag or use arrow keys`}
    onKeyDown={event => {
      let width: number;
      switch (event.key) {
        case "ArrowLeft": width = bounds.width - direction * 16; break;
        case "ArrowRight": width = bounds.width + direction * 16; break;
        case "Home": width = min; break;
        case "End": width = limit(); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      resize(width);
      save();
    }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, x: event.clientX, width: bounds.width };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.pointerId === event.pointerId) resize(start.width + direction * (event.clientX - start.x));
    }}
    onLostPointerCapture={() => {
      drag.current = null;
      save();
    }}
  />;
}
