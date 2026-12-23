import { useEffect, useState } from 'react';
import { subscribeToAdminAuth, type AdminAuthState } from '../services/authService';
import { syncLocalHistoryToCloudIfAdmin } from '../services/questionBankService';

export function useAdminAuth(): AdminAuthState {
  const [state, setState] = useState<AdminAuthState>({
    user: null,
    isAdmin: false,
    ready: false,
  });

  useEffect(() => {
    return subscribeToAdminAuth((next) => {
      setState(next);
      if (next.isAdmin) {
        void syncLocalHistoryToCloudIfAdmin();
      }
    });
  }, []);

  return state;
}
