import React, { useRef, useState } from 'react';
import { gsap, prefersReducedMotion } from '../../lib/motion';

interface CodeInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  label?: string;
}

/**
 * Entrada de código en casillas. Mantiene un <input> real (accesible, autocompletado,
 * pegar) y dibuja las casillas encima; cada carácter "entra" con un pequeño rebote.
 */
export const CodeInput: React.FC<CodeInputProps> = ({
  value,
  onChange,
  length = 5,
  disabled = false,
  invalid = false,
  label = 'Clave de sesión',
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const cellsRef = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value.toUpperCase().slice(0, length);
    if (next.length > value.length && cellsRef.current && !prefersReducedMotion()) {
      const cell = cellsRef.current.children[next.length - 1];
      if (cell) gsap.fromTo(cell, { scale: 0.82, y: 4 }, { scale: 1, y: 0, duration: 0.45, ease: 'back.out(3)' });
    }
    onChange(next);
  };

  const active = Math.min(value.length, length - 1);

  return (
    <div className="relative" onClick={() => inputRef.current?.focus()}>
      <div ref={cellsRef} className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }} aria-hidden="true">
        {Array.from({ length }, (_, i) => {
          const isActive = focused && i === active && value.length < length;
          const filled = Boolean(value[i]);
          return (
            <div
              key={i}
              className={`h-16 rounded-[1.1rem] grid place-items-center font-display text-3xl font-extrabold transition-[box-shadow,background-color,border-color] duration-200 border-[1.5px] ${
                invalid
                  ? 'border-rose-400 bg-rose-50 text-rose-700'
                  : isActive
                    ? 'border-cyan-500 bg-white text-cyan-900 shadow-[0_0_0_4px_rgb(11_135_148/0.16)]'
                    : filled
                      ? 'border-cyan-900/15 bg-white text-cyan-900'
                      : 'border-slate-200 bg-white/60 text-slate-300'
              }`}
            >
              {value[i] ?? (isActive ? <span className="w-0.5 h-7 bg-cyan-500 rounded animate-pulse" /> : '')}
            </div>
          );
        })}
      </div>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={handleChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        maxLength={length}
        disabled={disabled}
        aria-label={label}
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        className="code-input-native absolute inset-0 w-full h-full opacity-0 cursor-text"
        style={{ fontSize: '16px', minHeight: 0, border: 0, background: 'transparent' }}
      />
    </div>
  );
};
