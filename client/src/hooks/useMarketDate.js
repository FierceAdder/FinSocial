import { useEffect, useState } from 'react';
import apiClient from '../api/client';

export const formatMarketDate = (iso) => new Date(iso).toLocaleDateString('en-IN', {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
});

/** The newest day the app has prices for, as YYYY-MM-DD, or null until it loads. */
export default function useMarketDate() {
  const [date, setDate] = useState(null);
  useEffect(() => {
    let active = true;
    apiClient.get('/market')
      .then((r) => { if (active) setDate(r.data.date); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return date;
}
