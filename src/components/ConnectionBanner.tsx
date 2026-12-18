import { RefreshCw, WifiOff } from 'lucide-react';
import type { ConnectionStatus } from '../services/roomService';

interface ConnectionBannerProps {
  status: ConnectionStatus;
  error?: string | null;
  refreshing?: boolean;
  onRefresh: () => void;
  className?: string;
}

export function ConnectionBanner({
  status,
  error,
  refreshing = false,
  onRefresh,
  className = '',
}: ConnectionBannerProps) {
  const show = status === 'offline' || status === 'reconnecting' || Boolean(error);
  if (!show) return null;

  const isOffline = status === 'offline';
  const message =
    error ||
    (isOffline
      ? 'Brak połączenia z internetem. Czekam na sieć...'
      : 'Utracono połączenie z Firebase — trwa ponowne łączenie...');

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold sm:text-sm ${
        isOffline || error
          ? 'border-rose-400/45 bg-rose-500/15 text-rose-100'
          : 'border-amber-300/40 bg-amber-300/15 text-[#FCE39D]'
      } ${className}`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <WifiOff className="h-4 w-4 shrink-0" />
        <span className="leading-snug">{message}</span>
      </span>
      <button
        type="button"
        disabled={refreshing}
        onClick={onRefresh}
        className="inline-flex shrink-0 cursor-pointer touch-manipulation select-none items-center gap-1.5 rounded-xl border border-white/20 bg-slate-950/70 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-slate-900 active:scale-95 disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        Odśwież stan pokoju
      </button>
    </div>
  );
}
