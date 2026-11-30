import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { HomeItemKey } from '../homeItems.ts';
import { moveKey } from '../homeLayout.ts';
import { announce, dropIndex, dropped, keyStep, pickedUp, putBack } from './arrange.ts';

export type ArrangeItem = { key: HomeItemKey; label: string; node: ReactNode };

/** Element ids for an item's handle and buttons, so focus can be put back on them after the page redraws. */
export const handleId = (key: HomeItemKey) => `arrange-handle-${key}`;
const earlierId = (key: HomeItemKey) => `arrange-earlier-${key}`;
const laterId = (key: HomeItemKey) => `arrange-later-${key}`;

/** The pointer has to travel this far (px) before a press becomes a drag, so a click stays a click. */
const DRAG_START = 5;

type Drag = { key: HomeItemKey; from: number; pointerId: number; startX: number; startY: number; offsetX: number; offsetY: number; width: number; height: number; x: number; y: number; started: boolean };

/**
 * One of Home's bands while arranging (11a.5 spec section 8). Each item gets a handle, "Move earlier", "Move later" and
 * "Remove" ("Always shown" on Needs you), and its own content is inert, so its links neither open nor take focus.
 *
 * - Pointer (mouse, pen, touch): drag a box (touch: by its handle, so the page still scrolls) and a placeholder shows
 *   where it will land; releasing saves, Escape or a cancelled pointer puts it back.
 * - Keyboard: Space or Enter on the handle picks the item up (the handle's own click, so screen readers' clicks work
 *   too), the arrow keys move it, Space or Enter drops it and saves, Escape puts it back without saving.
 *
 * Every move is said in a polite live region, and focus stays on the moved item.
 */
export function ArrangeBand({ id, heading, className, items, onMove, onRemove, empty }: {
  id: string;
  heading: string;
  className: string;
  items: ArrangeItem[];
  /** Saves `key` at index `to` of this band (counting the items shown). */
  onMove: (key: HomeItemKey, to: number) => void;
  onRemove: (key: HomeItemKey) => void;
  /** What an empty band says. */
  empty: string;
}) {
  const [preview, setPreview] = useState<HomeItemKey[] | null>(null);
  const [picked, setPicked] = useState<{ key: HomeItemKey; from: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [message, setMessage] = useState('');
  const refocus = useRef<string | null>(null);
  const suppressClick = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const helpId = `${id}-help`;

  const keys = items.map((i) => i.key);
  const order = preview ?? keys;
  const byKey = new Map(items.map((i) => [i.key, i]));
  const labelOf = (key: HomeItemKey) => byKey.get(key)?.label ?? key;

  // Focus goes back to the moved item (or where the page asked) once it is drawn in its new place.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const el = document.getElementById(refocus.current);
    if (el) {
      if (document.activeElement !== el) el.focus();
      refocus.current = null;
    }
  });

  // A pick-up or drag is forgotten if its item leaves the band (removed elsewhere, or the page was put back).
  useEffect(() => {
    if (picked && !keys.includes(picked.key)) {
      setPicked(null);
      setPreview(null);
    }
  }, [keys.join(), picked]); // eslint-disable-line react-hooks/exhaustive-deps

  function cancelDrag() {
    if (!drag) return;
    if (drag.started) setMessage(putBack(labelOf(drag.key), drag.from, keys.length));
    setDrag(null);
    setPreview(null);
  }

  // Escape during a pointer drag puts the item back.
  useEffect(() => {
    if (!drag?.started) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelDrag();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** Ends a keyboard pick-up where the item is now, saving it when it moved. */
  function drop() {
    if (!picked) return;
    const at = order.indexOf(picked.key);
    if (at >= 0 && at !== picked.from) onMove(picked.key, at);
    setMessage(dropped(labelOf(picked.key), Math.max(0, at), order.length));
    refocus.current = handleId(picked.key);
    setPicked(null);
    setPreview(null);
  }
  /** Ends a keyboard pick-up without saving: the item goes back where it was. */
  function cancelPick(say: string, only?: HomeItemKey) {
    if (!picked || (only && picked.key !== only)) return;
    setMessage(say);
    setPicked(null);
    setPreview(null);
  }
  const cancelRef = useRef(cancelPick);
  cancelRef.current = cancelPick;

  function onHandleClick(key: HomeItemKey) {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (picked?.key === key) return drop();
    if (picked) drop();
    const at = keys.indexOf(key);
    setPicked({ key, from: at });
    setPreview(keys);
    setMessage(pickedUp(labelOf(key), at, keys.length));
  }

  function onHandleKey(e: KeyboardEvent<HTMLButtonElement>, key: HomeItemKey) {
    const index = order.indexOf(key);
    const step = keyStep({ picked: picked?.key === key ? key : null, index, length: order.length }, e.key);
    // Picking up and dropping are the handle's own click (Space and Enter press it), see onHandleClick.
    if (step.action === 'none' || step.action === 'pick' || step.action === 'drop') return;
    e.preventDefault();
    if (step.action === 'cancel' && picked) {
      refocus.current = handleId(key);
      cancelPick(putBack(labelOf(key), picked.from, keys.length));
    } else if (step.action === 'move' && step.to !== undefined) {
      setPreview(moveKey(order, key, step.to));
      setMessage(announce(labelOf(key), step.to, order.length));
      refocus.current = handleId(key);
    }
  }

  function onHandleBlur(key: HomeItemKey) {
    if (picked?.key !== key) return;
    // Moving the item in the page can blur its handle for a moment; only a real move of focus elsewhere (Tab away) counts,
    // and it cancels the pick-up without saving (ruling R17).
    window.setTimeout(() => {
      if (document.activeElement?.id !== handleId(key)) cancelRef.current('Move cancelled', key);
    }, 0);
  }

  function moveBy(key: HomeItemKey, by: -1 | 1) {
    const from = keys.indexOf(key);
    const to = Math.max(0, Math.min(keys.length - 1, from + by));
    if (to === from) return;
    onMove(key, to);
    setMessage(announce(labelOf(key), to, keys.length));
    // Focus stays on the item: on the same button while it can still be pressed, otherwise on the handle.
    const stillUsable = by < 0 ? to > 0 : to < keys.length - 1;
    refocus.current = stillUsable ? (by < 0 ? earlierId(key) : laterId(key)) : handleId(key);
  }

  function remove(key: HomeItemKey) {
    const at = keys.indexOf(key);
    const next = keys[at + 1] ?? keys[at - 1];
    onRemove(key);
    setMessage(`${labelOf(key)} removed. You can add it back from “Add to your page”.`);
    refocus.current = next ? handleId(next) : id;
  }

  // ---- Pointer dragging ----
  //
  // The dragged box's node moves in the page each time the band is redrawn in a new order, and a node that moves loses
  // (or never gets) pointer capture. So nothing relies on the moving box: once a press becomes a drag, the band's grid
  // (which never moves) takes the capture, so the pointer is followed even outside the window, and the moves, release
  // and cancel are heard on `window` for as long as the drag lasts.

  function onPointerDown(e: PointerEvent<HTMLDivElement>, key: HomeItemKey) {
    if (e.button !== 0 || picked || drag) return;
    const target = e.target as HTMLElement;
    const onHandle = !!target.closest('.arrange-handle');
    if (!onHandle && target.closest('button')) return;
    // On touch only the handle drags, so a finger on a box still scrolls the page.
    if (e.pointerType === 'touch' && !onHandle) return;
    const r = e.currentTarget.getBoundingClientRect();
    setDrag({ key, from: keys.indexOf(key), pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, offsetX: e.clientX - r.left, offsetY: e.clientY - r.top, width: r.width, height: r.height, x: e.clientX, y: e.clientY, started: false });
  }

  function onPointerMove(e: globalThis.PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const started = drag.started || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_START;
    if (!started) return;
    e.preventDefault();
    if (!drag.started) {
      // Captured only once it is a drag, so a plain click still reaches the handle it was made on.
      try {
        gridRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // The window listeners still follow the pointer while it is over the page.
      }
      setPreview(keys);
    }
    setDrag({ ...drag, x: e.clientX, y: e.clientY, started: true });
    const slots = gridRef.current ? [...gridRef.current.querySelectorAll<HTMLElement>(':scope > [data-slot]')] : [];
    if (slots.length === 0) return;
    const to = dropIndex(e.clientX, e.clientY, slots.map((s) => s.getBoundingClientRect()));
    const current = drag.started ? order : keys;
    if (current.indexOf(drag.key) !== to) setPreview(moveKey(current, drag.key, to));
  }

  function onPointerUp(e: globalThis.PointerEvent) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (drag.started) {
      suppressClick.current = true;
      // The click that follows a drag lands where the pointer was let go; it is not a press of the handle.
      window.setTimeout(() => (suppressClick.current = false), 0);
      const at = order.indexOf(drag.key);
      if (at !== drag.from) {
        onMove(drag.key, at);
        setMessage(announce(labelOf(drag.key), at, order.length));
      } else setMessage(putBack(labelOf(drag.key), at, order.length));
    }
    setDrag(null);
    setPreview(null);
  }

  function onPointerCancel(e: globalThis.PointerEvent) {
    if (drag && e.pointerId === drag.pointerId) cancelDrag();
  }

  // While a press or drag lasts, its pointer is followed on the window (the latest handlers, through a ref).
  const pointer = useRef({ move: onPointerMove, up: onPointerUp, cancel: onPointerCancel });
  pointer.current = { move: onPointerMove, up: onPointerUp, cancel: onPointerCancel };
  const pressed = drag !== null;
  useEffect(() => {
    if (!pressed) return;
    const move = (e: globalThis.PointerEvent) => pointer.current.move(e);
    const up = (e: globalThis.PointerEvent) => pointer.current.up(e);
    const cancel = (e: globalThis.PointerEvent) => pointer.current.cancel(e);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [pressed]);

  return (
    <section className="home-band-section arranging" aria-labelledby={id}>
      <h2 id={id} className="arrange-band-heading" tabIndex={-1}>{heading}</h2>
      <p id={helpId} className="visually-hidden">Press Space or Enter to pick it up, the arrow keys to move it, and Space or Enter to drop it. Escape puts it back.</p>
      <p className="visually-hidden" aria-live="polite">{message}</p>
      {order.length === 0 ? (
        <p className="arrange-empty">{empty}</p>
      ) : (
        <div ref={gridRef} className={`home-band ${className}`}>
          {order.map((key, index) => {
            const item = byKey.get(key);
            if (!item) return null;
            const dragging = drag?.started && drag.key === key;
            const isPicked = picked?.key === key;
            const needsYou = key === 'list.needsYou';
            return (
              <Fragment key={key}>
                {dragging && <div data-slot className="arrange-placeholder" style={{ height: drag.height }} aria-hidden="true" />}
                <div
                  role="group"
                  aria-label={item.label}
                  data-slot={dragging ? undefined : ''}
                  className={`arrange-item${dragging ? ' dragging' : ''}${isPicked ? ' picked' : ''}`}
                  style={dragging ? { left: drag.x - drag.offsetX, top: drag.y - drag.offsetY, width: drag.width } : undefined}
                  onPointerDown={(e) => onPointerDown(e, key)}
                  onDragStart={(e) => e.preventDefault()}
                >
                  <div className="arrange-bar">
                    <button type="button" id={handleId(key)} className="arrange-handle" aria-describedby={helpId} onClick={() => onHandleClick(key)} onKeyDown={(e) => onHandleKey(e, key)} onBlur={() => onHandleBlur(key)}>
                      <span aria-hidden="true" className="arrange-grip">⠿</span> Move<span className="visually-hidden"> {item.label}</span>
                    </button>
                    <span className="arrange-buttons">
                      <button type="button" id={earlierId(key)} className="quiet" disabled={index === 0 || !!picked} onClick={() => moveBy(key, -1)}>
                        Move earlier<span className="visually-hidden"> {item.label}</span>
                      </button>
                      <button type="button" id={laterId(key)} className="quiet" disabled={index === order.length - 1 || !!picked} onClick={() => moveBy(key, 1)}>
                        Move later<span className="visually-hidden"> {item.label}</span>
                      </button>
                      {needsYou ? (
                        <span className="arrange-always">Always shown</span>
                      ) : (
                        <button type="button" className="quiet" disabled={!!picked} onClick={() => remove(key)}>
                          Remove<span className="visually-hidden"> {item.label}</span>
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="arrange-content" inert>{item.node}</div>
                </div>
              </Fragment>
            );
          })}
        </div>
      )}
    </section>
  );
}
