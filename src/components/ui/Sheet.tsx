import React, { useEffect, useRef } from 'react';
import { gsap, useGSAP, prefersReducedMotion } from '../../lib/motion';

interface SheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

/** Hoja inferior con arrastre para cerrar (patrón nativo móvil). */
export const Sheet: React.FC<SheetProps> = ({ isOpen, onClose, title, children }) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  useGSAP(() => {
    if (!isOpen || !sheetRef.current || !scrimRef.current) return;
    if (prefersReducedMotion()) return;
    gsap.fromTo(scrimRef.current, { opacity: 0 }, { opacity: 1, duration: 0.3 });
    gsap.fromTo(sheetRef.current, { yPercent: 100 }, { yPercent: 0, duration: 0.65, ease: 'expo.out' });
    const items = sheetRef.current.querySelectorAll('[data-sheet-item]');
    gsap.from(items, { y: 16, opacity: 0, stagger: 0.035, delay: 0.15, duration: 0.5, clearProps: 'transform,opacity' });
  }, { dependencies: [isOpen] });

  const close = () => {
    if (!sheetRef.current || prefersReducedMotion()) { onClose(); return; }
    gsap.to(scrimRef.current, { opacity: 0, duration: 0.25 });
    gsap.to(sheetRef.current, { yPercent: 100, duration: 0.35, ease: 'power3.in', onComplete: onClose });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    startY.current = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (startY.current === null || !sheetRef.current) return;
    const dy = Math.max(0, e.clientY - startY.current);
    gsap.set(sheetRef.current, { y: dy });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (startY.current === null || !sheetRef.current) return;
    const dy = e.clientY - startY.current;
    startY.current = null;
    if (dy > 110) close();
    else gsap.to(sheetRef.current, { y: 0, duration: 0.5, ease: 'back.out(1.6)' });
  };

  if (!isOpen) return null;

  return (
    <>
      <div ref={scrimRef} className="sheet-scrim" onClick={close} />
      <div ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div
          className="pt-3 pb-2 touch-none cursor-grab"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <div className="mx-auto h-1.5 w-11 rounded-full bg-slate-300" />
        </div>
        <div className="flex items-center justify-between px-6 pb-3">
          <h3 className="text-xl font-extrabold text-cyan-900">{title}</h3>
          <button type="button" onClick={close} className="btn-soft !min-h-11 !px-4 text-sm" aria-label="Cerrar">Cerrar</button>
        </div>
        <div className="scroll-list px-4 pb-5">{children}</div>
      </div>
    </>
  );
};
