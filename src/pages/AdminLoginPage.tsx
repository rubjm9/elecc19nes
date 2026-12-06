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
  const inputClass = 'w-full bg-slate-50 border border-slate-300 rounded-lg p-3 pl-12 focus:outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2';
  return (
    <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200">
      <NavigationButton onClick={() => !loading && onBack()} variant="back" className="mb-4" disabled={loading}>Volver</NavigationButton>
      <h2 className="text-2xl font-bold mb-6 text-center text-cyan-700">Acceso administrador</h2>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="relative">
          <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400"><UserIcon /></span>
          <input ref={emailRef} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="Email" disabled={loading} />
        </div>
        <div className="relative">
          <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400"><LockIcon /></span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} placeholder="Contraseña" disabled={loading} />
        </div>
        <button
          type="submit"
          className="mt-2 bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-bold py-3 rounded-lg transition-all transform hover:scale-105 motion-reduce:transform-none shadow-md disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
          disabled={loading}
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
              Conectando...
            </div>
          ) : (
            'Iniciar sesión'
          )}
        </button>
      </form>
      {error && <div role="alert"><p className="text-red-500 mt-4 text-center">{error}</p></div>}
    </div>
  );
}
