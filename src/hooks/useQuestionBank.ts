import { useEffect, useState } from 'react';
import {
  getCachedAiPools,
  getCachedMergedQuestionBank,
  getCachedQuestionHistory,
  subscribeToAiPools,
  subscribeToQuestionHistory,
} from '../services/questionBankService';
import type { AiCategoryPoolDoc, QuestionHistoryDoc } from '../types/game';
import type { MergedQuestionBank } from '../utils/questionPool';

export interface QuestionBankState {
  aiPools: AiCategoryPoolDoc[];
  bank: MergedQuestionBank;
  history: QuestionHistoryDoc;
  poolsLoaded: boolean;
}

export function useQuestionBank(): QuestionBankState {
  const [aiPools, setAiPools] = useState<AiCategoryPoolDoc[]>(() => getCachedAiPools());
  const [bank, setBank] = useState<MergedQuestionBank>(() => getCachedMergedQuestionBank());
  const [history, setHistory] = useState<QuestionHistoryDoc>(() => getCachedQuestionHistory());
  const [poolsLoaded, setPoolsLoaded] = useState(false);

  useEffect(() => {
    const unsubPools = subscribeToAiPools((pools, merged) => {
      setAiPools(pools);
      setBank(merged);
      setPoolsLoaded(true);
    });
    const unsubHistory = subscribeToQuestionHistory((nextHistory) => {
      setHistory(nextHistory);
    });
    return () => {
      unsubPools();
      unsubHistory();
    };
  }, []);

  return { aiPools, bank, history, poolsLoaded };
}
