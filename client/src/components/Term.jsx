import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import GLOSSARY from '../constants/glossary';
import './words.css';

let closeCurrent = null; // only one definition is open at a time

function Definition({ text, children }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const button = useRef(null);
  const tip = useRef(null);
  const timer = useRef(null);
  const pinned = useRef(false); // opened by tap or key, so the mouse leaving does not close it
  const id = useId();

  const close = useCallback(() => {
    clearTimeout(timer.current);
    pinned.current = false;
    setOpen(false);
  }, []);
  const show = (pin) => {
    clearTimeout(timer.current);
    pinned.current = pin;
    setOpen(true);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    closeCurrent?.();
    closeCurrent = close;
    const el = tip.current;
    // The top layer keeps it from being clipped by scrolling tables and modals.
    el.showPopover?.();
    const place = () => {
      const at = button.current.getBoundingClientRect();
      const left = Math.min(at.left, document.documentElement.clientWidth - el.offsetWidth - 8);
      const above = at.top - 4 - el.offsetHeight;
      const below = at.bottom + 4;
      el.style.left = `${Math.max(8, left)}px`;
      el.style.top = `${below + el.offsetHeight > window.innerHeight - 8 && above >= 8 ? above : below}px`;
    };
    place();
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); // inside a modal, Escape closes the definition only
      e.stopPropagation();
      if (el.contains(document.activeElement)) button.current.focus();
      close();
    };
    const onPointerDown = (e) => {
      if (!wrap.current.contains(e.target)) close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      if (closeCurrent === close) closeCurrent = null;
    };
  }, [open, close]);

  return (
    <span
      ref={wrap}
      onClick={(e) => e.stopPropagation()} // a term in a clickable row must not open the row
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return;
        clearTimeout(timer.current);
        if (!open) timer.current = setTimeout(() => show(false), 250);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return;
        clearTimeout(timer.current);
        // The delay lets the pointer cross the gap into the definition.
        if (!pinned.current) timer.current = setTimeout(close, 150);
      }}
      onBlur={(e) => {
        if (!wrap.current.contains(e.relatedTarget)) close();
      }}
    >
      <button
        ref={button}
        type="button"
        className="term-button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-describedby={open ? id : undefined}
        onClick={() => (open && pinned.current ? close() : show(true))}
      >
        {children}
      </button>
      {open && (
        <span ref={tip} id={id} className="term-tip" popover="manual" tabIndex={-1}>
          {text}
        </span>
      )}
    </span>
  );
}

export default function Term({ id, children }) {
  if (Object.hasOwn(GLOSSARY, id)) return <Definition text={GLOSSARY[id]}>{children}</Definition>;
  if (import.meta.env.DEV) console.warn(`Term: no glossary entry for "${id}"`);
  return children;
}
