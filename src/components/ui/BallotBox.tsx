import React from 'react';

interface BallotBoxProps {
  size?: number;
  className?: string;
}

/**
 * Urna con una papeleta entrando por la ranura.
 * Se dibuja con currentColor; la papeleta (data-ballot-paper) queda por detrás de la tapa,
 * así que al animarla en vertical parece que se introduce en la urna.
 */
export const BallotBox: React.FC<BallotBoxProps> = ({ size = 28, className = '' }) => (
  <svg
    viewBox="0 0 100 100"
    width={size}
    height={size}
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth="4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    data-ballot-box
  >
    <g data-ballot-paper>
      <rect x="33" y="6" width="34" height="42" rx="4" fill="#f7fbfb" stroke="none" />
      <path d="M41 22l5 5 9-10" stroke="#0b8794" strokeWidth="4.5" />
      <path d="M41 36h18" stroke="#8aa2aa" strokeWidth="3" />
    </g>
    <g data-ballot-body>
      <path d="M20 46h60l-4 40a6 6 0 0 1-6 5H30a6 6 0 0 1-6-5z" fill="currentColor" fillOpacity="0.16" />
      <rect x="12" y="38" width="76" height="12" rx="6" fill="#0b2f38" />
      <path d="M36 44h28" strokeWidth="3.5" />
    </g>
  </svg>
);
