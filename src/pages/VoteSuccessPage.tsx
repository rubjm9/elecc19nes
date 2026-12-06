import { NavigationButton } from '../components/ui';
import { CheckCircleIcon } from '../components/icons';

export function VoteSuccessPage({ onBackToSession, onExit }: { onBackToSession: () => void; onExit: () => void }) {
  return (
    <div className="text-center p-8 bg-white rounded-lg shadow-xl border border-slate-200">
      <h2 className="text-2xl font-bold text-slate-800">¡Voto registrado con éxito!</h2>
      <p className="text-slate-500 mt-2">Tu voto ha sido guardado.</p>
      <div className="flex justify-center my-6">
        <div className="w-24 h-24 text-green-500 [&_svg]:w-full [&_svg]:h-full"><CheckCircleIcon /></div>
      </div>
      <div className="flex flex-col gap-3 items-center">
        <NavigationButton onClick={onBackToSession} variant="back" className="bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg">Volver a la sesión</NavigationButton>
        <NavigationButton onClick={onExit} variant="exit" className="text-sm font-normal">Salir (votar como otro usuario)</NavigationButton>
      </div>
    </div>
  );
}
