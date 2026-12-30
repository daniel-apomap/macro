import { type Accessor, createSignal, onCleanup, onMount } from 'solid-js';

/**
 * The element once it is in the document. Suspense can create a scroll
 * container in an inert document before attaching it. A virtualizer binds to
 * an element once; binding there leaves it without a window or resize
 * observer, so it never shows a row.
 */
export function createConnectedElement<T extends Element>(
  getElement: () => T | undefined
): Accessor<T | undefined> {
  const [connected, setConnected] = createSignal<T>();

  onMount(() => {
    const observer = new MutationObserver(connect);

    function connect() {
      const element = getElement();
      if (!element?.isConnected) return;
      observer.disconnect();
      setConnected(() => element);
    }

    observer.observe(document, { childList: true, subtree: true });
    connect();
    onCleanup(() => observer.disconnect());
  });

  return connected;
}
