import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './Button.tsx';

/** Asked before a panel with unsent changes closes. */
export const PANEL_UNSAVED = 'What you typed here has not been sent and will be lost. Close it?';

/**
 * A panel that opens on the right, beside the page (design-system addition, UI/UX review 04 §4.2). It is a modal
 * <dialog>: focus moves into it, Tab stays inside, Esc and the ✕ button close it, and focus returns to whatever opened
 * it. The page stays visible behind it at laptop size, so the row that was pressed can still be seen (U06); below 768 px
 * it covers the screen. With `unsaved`, closing asks first. Clicking outside does not close it, so a half-typed form is
 * never lost by a stray click.
 */
export function SidePanel({ title, onClose, unsaved = false, children }: { title: string; onClose: () => void; unsaved?: boolean; children?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  const close = () => {
    if (unsaved && !window.confirm(PANEL_UNSAVED)) return;
    onClose();
  };
  return (
    <dialog
      ref={ref}
      className="side-panel"
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        // Esc: the same path as the ✕ button, so unsent changes are asked about.
        e.preventDefault();
        close();
      }}
    >
      <div className="side-panel-head">
        <h2 id={`${id}-title`} className="box-title">{title}</h2>
        <Button variant="quiet" className="side-panel-close" aria-label={`Close: ${title}`} onClick={close}>✕</Button>
      </div>
      {children}
    </dialog>
  );
}
