import type { ReactNode } from 'react';

/**
 * One always-mounted live region with no styling. Screen readers announce text that appears inside a region that was already on
 * the page, but often skip a region that is inserted with its text already in it. Keep this in the page and put the message in it:
 * `<StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>`.
 */
export function StatusRegion({ children }: { children?: ReactNode }) {
  return <div role="status">{children}</div>;
}
