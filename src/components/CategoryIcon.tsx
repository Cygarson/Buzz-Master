import {
  Brain,
  Film,
  Gamepad2,
  Globe,
  HelpCircle,
  Lightbulb,
  Music,
  PartyPopper,
  Sparkles,
  Trophy,
  UtensilsCrossed,
  type LucideProps,
} from 'lucide-react';
import type { CategoryId } from '../types/game';

interface CategoryIconProps extends LucideProps {
  categoryId: CategoryId;
}

export function CategoryIcon({ categoryId, ...props }: CategoryIconProps) {
  switch (categoryId) {
    case 'kino':
      return <Film {...props} />;
    case 'muzyka':
      return <Music {...props} />;
    case 'wiedza':
      return <Brain {...props} />;
    case 'geografia':
      return <Globe {...props} />;
    case 'kuchnia':
      return <UtensilsCrossed {...props} />;
    case 'sport':
      return <Trophy {...props} />;
    case 'przyroda':
      return <Sparkles {...props} />;
    case 'popkultura':
      return <Gamepad2 {...props} />;
    case 'absurdy':
      return <Lightbulb {...props} />;
    case 'sylwester':
      return <PartyPopper {...props} />;
    default:
      return <HelpCircle {...props} />;
  }
}
