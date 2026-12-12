import { useRef, useState } from 'react';
import { CodeInput } from '../components/ui';
import { gsap, useGSAP, prefersReducedMotion } from '../lib/motion';

interface Props {
  onLogin: (key: string) => void;
  onAdminClick: () => void;
  error: string;
  loading?: boolean;
}

export function HomePage({ onLogin, onAdminClick, error, loading = false }: Props) {
  const [key, setKey] = useState('');
  const errRef = useRef<HTMLDivElement>(null);
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (key && !loading) onLogin(key); };

  // El mensaje de error entra con un pequeño temblor para indicar "inténtalo de nuevo"
  useGSAP(() => {
    if (!error || !errRef.current || prefersReducedMotion()) return;
    gsap.fromTo(errRef.current, { x: -10, opacity: 0 }, { x: 0, opacity: 1, duration: 0.7, ease: 'elastic.out(1, 0.35)' });
  }, { dependencies: [error] });

  return (
    <div className="card-surface p-6 sm:p-7" data-reveal>
      <h2 className="text-2xl font-extrabold text-cyan-900">Acceso de votantes</h2>
      <p className="mt-1 mb-6 text-slate-500">Introduce la clave de 5 caracteres que has recibido.</p>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <CodeInput value={key} onChange={setKey} disabled={loading} invalid={Boolean(error)} />
        <button type="submit" className="btn-primary w-full" disabled={loading || key.length === 0}>
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <span className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent" />
              Conectando…
            </span>
          ) : (
            'Entrar a la sesión'
          )}
        </button>
      </form>
      {error && <div ref={errRef} role="alert" className="mt-4 rounded-2xl bg-rose-50 border border-rose-200 p-3"><p className="text-rose-700 text-sm text-center font-medium">{error}</p></div>}
      <div className="mt-6 pt-5 border-t border-cyan-900/10 text-center">
        <button type="button" onClick={() => !loading && onAdminClick()} className="btn-soft text-sm">
          Acceso administrador
        </button>
      </div>
    </div>
  );
}
