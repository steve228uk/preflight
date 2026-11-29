import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import "./desktop-toolbar.css";

declare global {
  interface Window { __PREFLIGHT_DESKTOP__?: boolean }
}
export type DesktopToolbarState = {canGoBack: boolean; canGoForward: boolean; breadcrumb: ReactNode};

export function DesktopToolbar({canGoBack, canGoForward, breadcrumb, sidebarOpen, onSidebar, onNew, newLabel}: DesktopToolbarState & {
  sidebarOpen: boolean; onSidebar: () => void; onNew: () => void; newLabel: string;
}) {
  const sidebarLabel = sidebarOpen ? "Collapse review sidebar" : "Open review sidebar";
  return <header className="desktop-toolbar" aria-label="Window navigation">
    <div className="desktop-nav-buttons">
      <div className="desktop-traffic-spacer" data-tauri-drag-region aria-hidden="true" />
      <button type="button" aria-label="Back" title="Back (⌘[)" disabled={!canGoBack} onClick={() => history.back()}><ChevronLeft/></button>
      <button type="button" aria-label="Forward" title="Forward (⌘])" disabled={!canGoForward} onClick={() => history.forward()}><ChevronRight/></button>
      <button type="button" aria-label={sidebarLabel} title={sidebarLabel + " (⌃⌘S)"} aria-expanded={sidebarOpen}
        aria-controls="review-navigation" onClick={onSidebar}>{sidebarOpen ? <PanelLeftClose/> : <PanelLeftOpen/>}</button>
      <div className="desktop-toolbar-drag" data-tauri-drag-region aria-hidden="true" />
    </div>
    <div className="desktop-content-toolbar">
      {breadcrumb}
      <div className="desktop-toolbar-drag" data-tauri-drag-region aria-hidden="true" />
      <button type="button" className="desktop-new-review" title={newLabel} aria-label={newLabel} onClick={onNew}><Plus/><span>{newLabel}</span></button>
    </div>
  </header>;
}
