import { useState } from 'react';

interface Props {
  onLogin: (key: string) => void;
  onAdminClick: () => void;
  error: string;
  loading?: boolean;
}

export function HomePage({ onLogin, onAdminClick, error, loading = false }: Props) {
  const [key, setKey] = useState('');
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (key && !loading) onLogin(key); };
  return (
    <div className="text-center">
      <div className="bg-white rounded-2xl shadow-xl p-8 space-y-6">
        <h2 className="text-2xl font-bold text-slate-800 mb-2">Acceso de votantes</h2>
        <p className="text-slate-500 mb-8">Introduce tu clave de sesión para participar</p>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <input
            type="text"
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            maxLength={5}
            className="bg-slate-50 border-2 border-slate-300 rounded-lg text-center text-2xl p-4 tracking-[0.5em] uppercase focus:outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
            placeholder="_ _ _ _ _"
            disabled={loading}
          />
          <button
            type="submit"
            className="bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-bold py-3 rounded-lg transition-all transform hover:scale-105 motion-reduce:transform-none shadow-md disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
            disabled={loading}
          >
            {loading ? (
              <div className="flex items-center justify-center gap-2">
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                Conectando...
              </div>
            ) : (
              'Acceder a la sesión'
            )}
          </button>
        </form>
        {error && <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3"><p className="text-red-600 text-sm text-center">{error}</p></div>}
        <div className="mt-12">
          <button type="button" onClick={() => !loading && onAdminClick()} className="text-slate-500 hover:text-cyan-600 text-sm bg-transparent border-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 rounded">
            Acceso administrador
          </button>
        </div>
      </div>
    </div>
  );
}
