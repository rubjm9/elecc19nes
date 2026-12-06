import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import { useGSAP } from '@gsap/react';

// Registro único de plugins (importar siempre desde aquí)
gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText);

gsap.defaults({ ease: 'expo.out', duration: 0.7 });

export { gsap, ScrollTrigger, SplitText, useGSAP };

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Entrada escalonada de cualquier elemento marcado con data-reveal dentro de `scope`. */
export function revealIn(scope: Element, opts: { y?: number; stagger?: number; delay?: number } = {}) {
  const items = scope.querySelectorAll('[data-reveal]');
  if (!items.length || prefersReducedMotion()) return;
  gsap.from(items, {
    y: opts.y ?? 26,
    opacity: 0,
    scale: 0.985,
    stagger: opts.stagger ?? 0.06,
    delay: opts.delay ?? 0,
    duration: 0.8,
    clearProps: 'transform,opacity',
  });
}
