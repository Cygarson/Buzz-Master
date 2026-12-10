import { AlertTriangle } from 'lucide-react';
import { isFirebaseConfigured } from '../lib/firebase';

export function FirebaseConfigBanner() {
  if (isFirebaseConfigured) return null;

  return (
    <div className="mx-auto mb-6 max-w-2xl rounded-2xl border border-amber-300/35 bg-amber-300/10 px-5 py-4 text-left text-amber-100 shadow-[0_12px_36px_rgba(0,0,0,0.45)] backdrop-blur-md">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#F5C563]" />
        <div className="text-sm leading-relaxed">
          <p className="font-semibold text-[#FCE39D]">
            Brak konfiguracji Firebase w pliku <code>.env</code>
          </p>
          <p className="mt-1 text-amber-100/80">
            Aby tworzyć pokoje i synchronizować grę na żywo między urządzeniami, uzupełnij zmienne{' '}
            <code>VITE_FIREBASE_*</code> na podstawie <code>.env.example</code>.
          </p>
        </div>
      </div>
    </div>
  );
}
