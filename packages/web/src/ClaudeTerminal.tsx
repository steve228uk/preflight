import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

declare global {
  interface Window {
    __PREFLIGHT_TERMINAL__?: {
      start(reviewId: string): Promise<unknown>;
      read(reviewId: string, offset: number): Promise<{data: string; offset: number; exited: boolean}>;
      write(reviewId: string, data: string): Promise<unknown>;
      resize(reviewId: string, cols: number, rows: number): Promise<unknown>;
      stop(reviewId: string): Promise<unknown>;
    };
  }
}

export default function ClaudeTerminal({reviewId, onClose}: {reviewId: string; onClose: () => void}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("");
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const bridge = window.__PREFLIGHT_TERMINAL__;
    if (!bridge || !host.current) return;
    let active = true;
    let started = false;
    let offset = 0;
    let timer: ReturnType<typeof setTimeout>;
    let writes = Promise.resolve();
    const terminal = new Terminal({fontSize:12, cursorBlink:true, theme:{background:"#171719"}, scrollback:1000});
    const fit = new FitAddon();
    terminal.loadAddon(fit); terminal.open(host.current);
    function report(error: unknown) { if (active) setStatus(error instanceof Error ? error.message : String(error)); }
    const observer = new ResizeObserver(() => { if (active && host.current?.clientWidth) fit.fit(); });
    observer.observe(host.current);
    terminal.onResize(({cols, rows}) => {
      if (active && started) void bridge.resize(reviewId, cols, rows).catch(report);
    });
    terminal.onData(data => {
      if (active && started) writes = writes.then(async () => {if (active) await bridge.write(reviewId, data);}).catch(report);
    });
    async function read() {
      if (!active || !bridge) return;
      try {
        const result = await bridge.read(reviewId, offset);
        if (!active) return;
        offset = result.offset;
        if (result.data) terminal.write(Uint8Array.from(atob(result.data), c => c.charCodeAt(0)));
        if (result.exited) { started = false; setStatus("Claude exited."); return; }
        timer = setTimeout(read, 100);
      } catch (e) {report(e);}
    }
    timer = setTimeout(async () => {
      if (!active) return;
      try {
        await bridge.start(reviewId);
        if (!active) return;
        started = true; fit.fit(); await bridge.resize(reviewId, terminal.cols, terminal.rows); terminal.focus(); void read();
      } catch (e) {report(e);}
    }, 0);
    return () => {
      active = false; clearTimeout(timer); observer.disconnect(); terminal.dispose();
    };
  }, [reviewId]);
  return <section className="claude-terminal" aria-label="Claude terminal">
    <div ref={host} className="claude-terminal-screen" />
    {status && <p role="status">{status}</p>}
    <button className="button small" disabled={closing} onClick={async () => {
      setClosing(true);
      try {await window.__PREFLIGHT_TERMINAL__?.stop(reviewId); onClose();}
      catch (e) {setStatus(e instanceof Error ? e.message : String(e)); setClosing(false);}
    }}>Close terminal</button>
  </section>;
}
