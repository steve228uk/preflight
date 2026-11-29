import { useLayoutEffect, useRef, type ReactNode } from "react";

export function InboxReviewList({ view, positions, children }: {
  view: string;
  positions: Map<string, number>;
  children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const pending = useRef<ResizeObserver | null>(null);

  function stopRestoring() {
    pending.current?.disconnect();
    pending.current = null;
  }

  useLayoutEffect(() => {
    const element = list.current!;
    const target = positions.get(view) ?? 0;
    element.scrollTop = target;
    if (element.scrollTop + 1 < target) {
      // Provider requests can populate after the saved reviews have mounted.
      const observer = new ResizeObserver(() => {
        if (element.scrollHeight - element.clientHeight + 1 < target) return;
        stopRestoring();
        element.scrollTop = target;
      });
      pending.current = observer;
      observer.observe(element);
      for (const child of element.children) observer.observe(child);
    }
    return stopRestoring;
  }, [positions, view]);

  return <div className="review-list" ref={list}
    onWheel={stopRestoring} onPointerDown={stopRestoring} onKeyDown={stopRestoring}
    onScroll={event => {
      if (!pending.current) positions.set(view, event.currentTarget.scrollTop);
    }}>
    {children}
  </div>;
}
