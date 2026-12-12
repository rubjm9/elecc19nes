import React from 'react';

const ArrowLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="15 18 9 12 15 6" />
  </svg>
);

export interface NavigationButtonProps {
  onClick: () => void;
  children: React.ReactNode;
  variant?: 'back' | 'exit';
  className?: string;
  disabled?: boolean;
}

export const NavigationButton: React.FC<NavigationButtonProps> = ({
  onClick,
  children,
  variant = 'back',
  className = '',
  disabled = false,
}) => {
  const base =
    'inline-flex items-center gap-1.5 min-h-11 rounded-full font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
  const look =
    variant === 'back'
      ? 'pl-2.5 pr-4 bg-cyan-900/8 text-cyan-900 hover:bg-cyan-900/15'
      : 'px-4 text-slate-600 hover:bg-cyan-900/8';

  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`${base} ${look} ${className}`}>
      {variant === 'back' ? <ArrowLeftIcon /> : null}
      {children}
    </button>
  );
};
