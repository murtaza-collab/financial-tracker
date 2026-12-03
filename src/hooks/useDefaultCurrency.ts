import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { DEFAULT_CURRENCY } from '../lib/currency';

// The user's default currency (profiles.currency, PKR unless changed on the
// Profile page). New accounts start in it; totals show it first when empty.
export const useDefaultCurrency = (userId?: string): string => {
  const [currency, setCurrency] = useState(DEFAULT_CURRENCY);
  useEffect(() => {
    if (!userId) return;
    supabase.from('profiles').select('currency').eq('id', userId).maybeSingle()
      .then(({ data }) => { if (data?.currency) setCurrency(String(data.currency).toUpperCase()); });
  }, [userId]);
  return currency;
};
