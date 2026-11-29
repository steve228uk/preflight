import { useEffect } from "react";
import "./shortcut-hints.css";

export function useShortcutHints() {
  useEffect(() => {
    const root = document.documentElement;
    const clear = () => { delete root.dataset.shortcutModifier; };
    const update = (event: KeyboardEvent) => {
      if (event.metaKey) root.dataset.shortcutModifier = "meta";
      else if (event.ctrlKey) root.dataset.shortcutModifier = "control";
      else clear();
    };
    window.addEventListener("keydown", update, true);
    window.addEventListener("keyup", update, true);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      clear();
      window.removeEventListener("keydown", update, true);
      window.removeEventListener("keyup", update, true);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);
}

export function ShortcutHint() {
  return <kbd aria-hidden="true" className="shortcut-hint"><span className="shortcut-modifier" />↵</kbd>;
}
