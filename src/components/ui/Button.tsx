import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  children: React.ReactNode;
}

const variantClasses = {
  primary: 'btn-primary',
  secondary: 'btn-soft',
  danger: 'btn-soft !bg-rose-600 !text-white hover:!bg-rose-700',
  success: 'btn-soft !bg-emerald-600 !text-white hover:!bg-emerald-700',
  warning: 'btn-soft !bg-amber-500 !text-cyan-950 hover:!bg-amber-400',
};

const sizeClasses = {
  sm: '!min-h-11 !px-4 text-sm',
  md: '',
  lg: '!min-h-14 !px-6 text-lg',
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  children,
  className = '',
  disabled,
  ...props
}) => (
  <button
    className={`${variantClasses[variant]} ${sizeClasses[size]} disabled:opacity-50 disabled:pointer-events-none ${className}`}
    disabled={disabled || loading}
    {...props}
  >
    {loading ? (
      <span className="flex items-center justify-center gap-2">
        <span className="animate-spin rounded-full h-4 w-4 border-2 border-current border-t-transparent" />
        Cargando...
      </span>
    ) : (
      children
    )}
  </button>
);
