import { useEffect, useRef, useState } from 'react';
import { NavigationButton } from '../components/ui';
import { LockIcon, UserIcon } from '../components/icons';

interface Props {
  onLogin: (email: string, password: string) => void;
  onBack: () => void;
  error: string;
  loading?: boolean;
}

export function AdminLoginPage({ onLogin, onBack, error, loading = false }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const emailRef = useRef<HTMLInputElement>(null);
  useEffect(() => { emailRef.current?.focus(); }, []);

  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (!loading && email && password) onLogin(email, password); };
  const inputClass = 'w-full p-3 pl-12';
  return (
    <div className="card-surface p-5 sm:p-6" data-reveal>
      <NavigationButton onClick={() => !loading && onBack()} variant="back" className="mb-4" disabled={loading}>Volver</NavigationButton>
      <h2 className="text-2xl font-extrabold mb-6 text-cyan-900">Acceso administrador</h2>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-slate-400"><UserIcon /></span>
          <input ref={emailRef} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="Email" disabled={loading} />
        </div>
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-slate-400"><LockIcon /></span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} placeholder="Contraseña" disabled={loading} />
        </div>
        <button
          type="submit"
          className="btn-primary mt-2 w-full"
          disabled={loading}
        >
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <span className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent" />
              Conectando…
            </span>
          ) : (
            'Iniciar sesión'
          )}
        </button>
      </form>
      {error && <div role="alert" className="mt-4 rounded-2xl bg-rose-50 border border-rose-200 p-3"><p className="text-rose-700 text-sm text-center font-medium">{error}</p></div>}
    </div>
  );
}
