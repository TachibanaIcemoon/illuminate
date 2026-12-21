/** A resizing grid can generate several notifications per frame. Never
 * resize the observed canvas or its parents inside the observer delivery. */
export function observeSize(element: Element, measure: () => void) {
  let pending = 0;
  const observer = new ResizeObserver(() => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      if (element.isConnected) measure();
    });
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(pending);
  };
}
