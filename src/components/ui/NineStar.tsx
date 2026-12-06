import React from 'react';

interface NineStarProps {
  size?: number;
  className?: string;
  strokeWidth?: number;
}

/** Estrella de nueve puntas {9/4}, trazada en un único camino (pathLength=1 para animar el dibujo). */
export const NineStar: React.FC<NineStarProps> = ({ size = 28, className = '', strokeWidth = 1.6 }) => {
  const r = 46;
  const pts = Array.from({ length: 9 }, (_, i) => {
    const a = (i * 2 * Math.PI) / 9 - Math.PI / 2;
    return [50 + r * Math.cos(a), 50 + r * Math.sin(a)] as const;
  });
  const order = Array.from({ length: 9 }, (_, i) => pts[(i * 4) % 9]);
  const d = order.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ') + ' Z';
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinejoin="round"
      aria-hidden="true"
      data-nine-star
    >
      <path d={d} pathLength={1} strokeDasharray="1" strokeDashoffset="0" />
      <circle cx="50" cy="50" r="3.2" fill="currentColor" stroke="none" />
    </svg>
  );
};
