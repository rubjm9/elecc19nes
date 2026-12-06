import React, { useRef } from 'react';
import { gsap, ScrollTrigger, SplitText, useGSAP, prefersReducedMotion, revealIn } from '../lib/motion';
import { NineStar } from './ui/NineStar';

interface AppShellProps {
  page: string;
  onHome: () => void;
  children: React.ReactNode;
  ready?: boolean;
}

const TITLE = "65 Convención Nacional de los Bahá'ís de España";

const widthFor = (page: string) =>
  page === 'sessionManagement' ? 'md:max-w-5xl' : ['adminDashboard', 'superAdminPanel'].includes(page) ? 'md:max-w-2xl' : '';

export const AppShell: React.FC<AppShellProps> = ({ page, onHome, children, ready = true }) => {
  const root = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const firstLoad = useRef(true);
  const isHome = page === 'home';

  // ── Fondo aurora + feedback táctil global (una sola vez) ──────────────
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.utils.toArray<HTMLElement>('.aurora i').forEach((el, i) => {
        gsap.to(el, {
          x: () => gsap.utils.random(-60, 60) + 'px',
          y: () => gsap.utils.random(-50, 50) + 'px',
          scale: () => gsap.utils.random(0.9, 1.15),
          duration: 14 + i * 3,
          ease: 'sine.inOut',
          repeat: -1,
          yoyo: true,
          repeatRefresh: true,
        });
      });

      // Pulsación: cualquier botón "se hunde" y rebota al soltar
      const pressTarget = (t: EventTarget | null) =>
        (t as HTMLElement | null)?.closest?.('button:not(:disabled), [data-press]') as HTMLElement | null;
      let current: HTMLElement | null = null;
      const down = (e: PointerEvent) => {
        const el = pressTarget(e.target);
        if (!el || el.hasAttribute('data-no-press')) return;
        current = el;
        gsap.to(el, { scale: 0.96, duration: 0.18, ease: 'power2.out', overwrite: 'auto' });
      };
      const up = () => {
        if (!current) return;
        gsap.to(current, { scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)', overwrite: 'auto' });
        current = null;
      };
      document.addEventListener('pointerdown', down, { passive: true });
      document.addEventListener('pointerup', up, { passive: true });
      document.addEventListener('pointercancel', up, { passive: true });
      return () => {
        document.removeEventListener('pointerdown', down);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
      };
    });
    return () => mm.revert();
  }, { scope: root });

  // ── Barra de app: el cristal aparece al desplazar; el título se condensa ─
  useGSAP(() => {
    const glass = root.current?.querySelector('.app-bar-glass');
    const brand = root.current?.querySelector('[data-brand-label]');
    if (!glass) return;
    ScrollTrigger.create({
      start: 0,
      end: 90,
      scrub: true,
      animation: gsap.fromTo(glass, { opacity: 0 }, { opacity: 1, ease: 'none' }),
    });
    if (isHome && brand) {
      gsap.set(brand, { opacity: 0, y: 6 });
      ScrollTrigger.create({
        start: 70,
        end: 190,
        scrub: true,
        animation: gsap.to(brand, { opacity: 1, y: 0, ease: 'none' }),
      });
      const hero = root.current?.querySelector('[data-hero]');
      if (hero) {
        ScrollTrigger.create({
          start: 0,
          end: 220,
          scrub: true,
          animation: gsap.to(hero, { y: -26, scale: 0.94, opacity: 0.15, transformOrigin: '50% 0%', ease: 'none' }),
        });
      }
    }
  }, { dependencies: [isHome], scope: root, revertOnUpdate: true });

  // ── Transición de página (y entrada coreografiada de la portada) ──────
  useGSAP(() => {
    const el = content.current;
    if (!el || !ready) return;
    window.scrollTo({ top: 0 });
    ScrollTrigger.refresh();
    if (prefersReducedMotion()) { firstLoad.current = false; return; }

    const tl = gsap.timeline();
    if (firstLoad.current && isHome) {
      const h1 = root.current?.querySelector('[data-hero-title]') as HTMLElement | null;
      const star = root.current?.querySelector('[data-hero] [data-nine-star] path');
      if (h1) {
        const split = SplitText.create(h1, { type: 'words', mask: 'words' });
        tl.from(split.words, { yPercent: 110, duration: 1, stagger: 0.07, ease: 'expo.out' }, 0.1);
      }
      if (star) tl.fromTo(star, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.6, ease: 'power2.inOut' }, 0);
      tl.from('[data-hero-sub]', { opacity: 0, y: 14, duration: 0.8 }, 0.7);
      tl.from(el, { y: 60, opacity: 0, duration: 1, ease: 'expo.out' }, 0.55);
    } else {
      tl.from(el, { y: 28, opacity: 0, filter: 'blur(6px)', duration: 0.6, clearProps: 'filter,transform,opacity' }, 0);
    }
    firstLoad.current = false;
    revealIn(el, { delay: 0.15 });
  }, { dependencies: [page, ready], scope: root, revertOnUpdate: true });

  return (
    <div ref={root} className="min-h-dvh flex flex-col">
      <div className="aurora" aria-hidden="true"><i /><i /><i /></div>

      <header className="app-bar">
        <div className="app-bar-glass" />
        <div className="relative mx-auto flex h-12 w-full max-w-md items-center gap-2.5 px-4 md:max-w-5xl">
          <button
            type="button"
            onClick={onHome}
            aria-label="Volver a la portada"
            className="flex min-w-0 items-center gap-2.5 rounded-xl py-1 pr-2 text-cyan-900"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-cyan-900 text-gold">
              <NineStar size={22} strokeWidth={5} />
            </span>
            <span data-brand-label className="truncate text-sm font-bold tracking-tight text-left">
              65 Convención · Elección de oficiales
            </span>
          </button>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-md px-4 pb-[max(2rem,env(safe-area-inset-bottom))] md:max-w-5xl">
        {isHome && (
          <section data-hero className="pt-6 pb-8 text-center">
            <div className="mx-auto mb-5 grid h-20 w-20 place-items-center rounded-[1.6rem] bg-cyan-900 text-gold shadow-[0_20px_40px_-16px_rgb(11_47_56/0.7)]">
              <NineStar size={52} strokeWidth={2.4} />
            </div>
            <h1
              data-hero-title
              onClick={onHome}
              className="mx-auto max-w-[17ch] text-[2.25rem] leading-[1.02] font-extrabold text-cyan-900 md:text-5xl"
            >
              {TITLE}
            </h1>
            <p data-hero-sub className="mt-3 text-base font-medium text-slate-500">Elección de oficiales de la mesa</p>
          </section>
        )}
        <div ref={content} className={`mx-auto w-full max-w-md ${widthFor(page)} ${isHome ? '' : 'pt-3'}`}>
          {children}
        </div>
      </main>
    </div>
  );
};
