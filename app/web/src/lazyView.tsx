import { Component, Suspense, lazy, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { Button } from './ui/Button.tsx';

/**
 * Screens most people never open (the Administrator's settings, Analytics, Contracts, Leadership and the like) are
 * loaded the first time they are opened, not with the rest of the app (docs/performance/2026-12-review.md, finding 9).
 *
 * After an update the server has the new release's files only. A tab still running the previous release that opens
 * such a screen asks for a file that is gone: the page is then reloaded once, which brings the new release. Should
 * that fail too, the screen says so and offers to reload, and the rest of the app keeps working.
 */
export const RELOADED_FOR_UPDATE = 'kainow-reloaded-for-update';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- React's own lazy() takes any component type.
export function lazyView<T extends ComponentType<any>>(load: () => Promise<T>): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const view = await load();
      sessionStorage.removeItem(RELOADED_FOR_UPDATE);
      return { default: view };
    } catch (err) {
      if (sessionStorage.getItem(RELOADED_FOR_UPDATE) === null) {
        sessionStorage.setItem(RELOADED_FOR_UPDATE, '1');
        location.reload();
        // The reload replaces the page; nothing is shown meanwhile but the loading line.
        return new Promise<never>(() => undefined);
      }
      throw err;
    }
  });
}

export const VIEW_NOT_LOADED = 'This page could not be loaded. Check your connection, then reload the page.';

class ViewBoundary extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidUpdate(prev: { resetKey: string }): void {
    // Another address: try again with the page asked for now.
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page">
        <p role="alert">{VIEW_NOT_LOADED}</p>
        <Button onClick={() => location.reload()}>Reload the page</Button>
      </main>
    );
  }
}

/**
 * Where a screen that may load later is shown: a loading line while it comes, a plain message if it cannot. `resetKey`
 * is the page's address: going to another page clears the message.
 */
export function ViewSlot({ children, resetKey }: { children: ReactNode; resetKey: string }) {
  return (
    <ViewBoundary resetKey={resetKey}>
      <Suspense
        fallback={
          <main className="page">
            <p role="status" className="loading">Loading…</p>
          </main>
        }
      >
        {children}
      </Suspense>
    </ViewBoundary>
  );
}
