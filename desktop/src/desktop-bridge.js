(() => {
  if (window !== window.top || location.origin !== "__ORIGIN__") return;
  Object.defineProperty(window, "__PREFLIGHT_DESKTOP__", {value: true});
  const markMaterial = () => {
    document.documentElement.toggleAttribute("data-preflight-reduce-transparency", __REDUCE_TRANSPARENCY__);
    document.documentElement.dataset.preflightMaterial = "sidebar";
  };
  if (document.documentElement) markMaterial();
  else document.addEventListener("DOMContentLoaded", markMaterial, {once: true});
  if (!__HAS_TERMINAL__) return;
  const invoke = (reviewId, operation) => window.__TAURI_INTERNALS__.invoke("terminal", {reviewId, operation});
  Object.defineProperty(window, "__PREFLIGHT_TERMINAL__", {value: Object.freeze({
    start: reviewId => invoke(reviewId, {action: "start"}),
    stop: reviewId => invoke(reviewId, {action: "stop"}),
    read: (reviewId, offset) => invoke(reviewId, {action: "read", offset}),
    write: (reviewId, data) => invoke(reviewId, {action: "write", data}),
    resize: (reviewId, cols, rows) => invoke(reviewId, {action: "resize", cols, rows}),
  })});
})();
