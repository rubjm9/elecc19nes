import { useRef } from 'react';
import { gsap, useGSAP, prefersReducedMotion } from '../lib/motion';

export function VoteSuccessPage({ onBackToSession, onExit }: { onBackToSession: () => void; onExit: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Momento de confirmación: el sello aparece, el check se dibuja y el halo dorado se expande
  useGSAP(() => {
    if (prefersReducedMotion()) return;
    const tl = gsap.timeline({ delay: 0.25 });
    tl.from('[data-seal]', { scale: 0.3, opacity: 0, duration: 0.9, ease: 'back.out(2.2)' })
      .fromTo('[data-seal-check]', { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.7, ease: 'power2.out' }, '-=0.35')
      .fromTo('[data-halo]', { scale: 0.6, opacity: 0.7 }, { scale: 2.1, opacity: 0, duration: 1.4, ease: 'power2.out' }, '-=0.7')
      .from('[data-success-copy] > *', { y: 18, opacity: 0, stagger: 0.08, duration: 0.7 }, '-=1');
  }, { scope: ref });
  return (
    <div ref={ref} className="card-surface p-8 text-center overflow-hidden">
      <div className="relative mx-auto my-4 grid h-36 w-36 place-items-center">
        <span data-halo className="absolute inset-4 rounded-full bg-gold/60" />
        <div data-seal className="relative grid h-24 w-24 place-items-center rounded-full bg-cyan-900 text-white shadow-[0_18px_36px_-12px_rgb(11_47_56/0.7)]">
          <svg viewBox="0 0 24 24" width="46" height="46" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path data-seal-check d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} strokeDasharray="1" />
          </svg>
        </div>
      </div>
      <div data-success-copy>
        <h2 className="text-2xl font-extrabold text-cyan-900">¡Voto registrado!</h2>
        <p className="text-slate-500 mt-1">Tu voto ha sido guardado.</p>
        <div className="mt-7 flex flex-col gap-3">
          <button type="button" onClick={onBackToSession} className="btn-primary w-full">Volver a la sesión</button>
          <button type="button" onClick={onExit} className="btn-soft w-full text-sm">Salir y votar como otra persona</button>
        </div>
      </div>
    </div>
  );
}
