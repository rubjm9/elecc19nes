import React, { useEffect, useRef } from 'react';
import { gsap, useGSAP, prefersReducedMotion } from '../../lib/motion';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

const FOCUSABLE_SELECTOR = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export const Modal: React.FC<ModalProps> = ({ isOpen, onClose, title, children }) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const didInitialFocusRef = useRef(false);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    previousActiveElement.current = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
      if (e.key === 'Tab' && contentRef.current) {
        const focusables = contentRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first && last) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last && first) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    const focusFirst = () => {
      requestAnimationFrame(() => {
        if (contentRef.current) {
          const focusables = contentRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
          if (focusables.length > 0) {
            focusables[0].focus();
          }
        }
      });
    };
    if (!didInitialFocusRef.current) {
      focusFirst();
      didInitialFocusRef.current = true;
    }

    return () => {
      didInitialFocusRef.current = false;
      document.removeEventListener('keydown', handleKeyDown);
      if (previousActiveElement.current?.focus) {
        previousActiveElement.current.focus();
      }
    };
  }, [isOpen]);

  useGSAP(() => {
    if (!isOpen || prefersReducedMotion()) return;
    const mobile = window.matchMedia('(max-width: 767px)').matches;
    gsap.fromTo(overlayRef.current, { opacity: 0 }, { opacity: 1, duration: 0.25 });
    gsap.fromTo(
      contentRef.current,
      mobile ? { yPercent: 100 } : { y: 24, scale: 0.96, opacity: 0 },
      mobile ? { yPercent: 0, duration: 0.6 } : { y: 0, scale: 1, opacity: 1, duration: 0.5 },
    );
  }, { dependencies: [isOpen] });

  if (!isOpen) return null;

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-end justify-center bg-cyan-950/50 backdrop-blur-sm md:items-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div
        ref={contentRef}
        className="w-full max-h-[90dvh] overflow-y-auto rounded-t-[2rem] bg-[#f7fbfb] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl md:max-w-lg md:rounded-[2rem]"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <div className="mx-auto -mt-2 mb-3 h-1.5 w-11 rounded-full bg-slate-300 md:hidden" />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 id="modal-title" className="text-xl font-extrabold text-cyan-900">
            {title}
          </h3>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-cyan-900/8 text-2xl leading-none text-slate-600 hover:bg-cyan-900/15"
            aria-label="Cerrar modal"
          >
            &times;
          </button>
        </div>
        <div>{children}</div>
      </div>
    </div>
  );
};
