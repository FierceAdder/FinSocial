import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import './words.css';

export default function Modal({ title, onClose, className = '', children }) {
  const ref = useRef(null);
  const closeButton = useRef(null);
  const pressedBackdrop = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    // Without this, a phone focuses the scrolling card instead of a control.
    closeButton.current.focus();
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="modal-overlay modal-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      // The parent must unmount the Modal in onClose: Chrome can force it closed on a second Escape.
      onClose={(e) => {
        if (e.target === e.currentTarget && !e.currentTarget.open) onClose();
      }}
      onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal-card ${className}`}>
        <div className="modal-close-row">
          <button ref={closeButton} type="button" className="modal-close" onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </div>
        <h3 id={titleId} className="modal-title">{title}</h3>
        {children}
      </div>
    </dialog>
  );
}
