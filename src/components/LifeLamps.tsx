import { DEFAULT_LIVES, getPlayerLives } from '../utils/gameLogic';
import type { Player } from '../types/game';

interface LifeLampsProps {
  player: Pick<Player, 'lives'>;
  size?: 'sm' | 'md';
  className?: string;
}

export function LifeLamps({ player, size = 'sm', className = '' }: LifeLampsProps) {
  const lives = getPlayerLives(player);
  const dotClass = size === 'md' ? 'h-3 w-3' : 'h-2 w-2';

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 ${className}`}
      aria-label={`Szanse: ${lives} z ${DEFAULT_LIVES}`}
      title={`Szanse: ${lives} z ${DEFAULT_LIVES}`}
    >
      {Array.from({ length: DEFAULT_LIVES }, (_, idx) => {
        const active = idx < lives;
        return (
          <span
            key={idx}
            className={`inline-block rounded-full transition ${dotClass} ${
              active
                ? 'bg-gradient-to-br from-[#FEF3C7] via-[#F5C563] to-amber-600 shadow-[0_0_8px_rgba(245,197,99,0.85)]'
                : 'border border-slate-500/30 bg-slate-600/20'
            }`}
          />
        );
      })}
    </span>
  );
}
