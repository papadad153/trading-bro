import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { DEFAULT_STRATEGY } from '../lib/signals.js';

export function useUserData(user) {
  const [profile, setProfile] = useState(null);
  const [strategy, setStrategy] = useState(DEFAULT_STRATEGY);
  const [watchlist, setWatchlist] = useState([]);
  const [setups, setSetups] = useState([]);
  const [signals, setSignals] = useState([]);
  const [backtests, setBacktests] = useState([]);
  const [events, setEvents] = useState([]);
  const [drawings, setDrawings] = useState([]);
  const [error, setError] = useState(null);
  const uid = user?.id;

  const loadAll = useCallback(async () => {
    if (!uid) return;
    const [p, s, w, t, g, b, e, d] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
      supabase.from('strategies').select('*').eq('user_id', uid).eq('is_default', true).maybeSingle(),
      supabase.from('watchlist').select('*').order('created_at'),
      supabase.from('trade_setups').select('*').order('sort_order').order('created_at', { ascending: false }),
      supabase.from('signals').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('backtests').select('id,symbol,timeframe,bars,source,params,metrics,oos_metrics,calibration,grade,created_at').order('created_at', { ascending: false }).limit(60),
      supabase.from('market_events').select('*').order('starts_at'),
      supabase.from('drawings').select('*').order('created_at'),
    ]);
    const err = [p, s, w, t, g, b, e, d].find((r) => r.error)?.error;
    if (err) setError(err.message);
    setProfile(p.data); if (s.data) setStrategy(s.data);
    setWatchlist(w.data || []); setSetups(t.data || []); setSignals(g.data || []);
    setBacktests(b.data || []); setEvents(e.data || []); setDrawings(d.data || []);
  }, [uid]);

  useEffect(() => { loadAll(); }, [loadAll]);

  // Realtime: keep board & signals in sync across devices
  useEffect(() => {
    if (!uid) return;
    const ch = supabase.channel(`user-${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trade_setups', filter: `user_id=eq.${uid}` }, (p) => {
        setSetups((prev) => {
          if (p.eventType === 'DELETE') return prev.filter((x) => x.id !== p.old.id);
          const rest = prev.filter((x) => x.id !== p.new.id);
          return [p.new, ...rest];
        });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'signals', filter: `user_id=eq.${uid}` }, (p) => {
        setSignals((prev) => {
          if (p.eventType === 'DELETE') return prev.filter((x) => x.id !== p.old.id);
          const rest = prev.filter((x) => x.id !== p.new.id);
          return [p.new, ...rest].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [uid]);

  const wrap = async (q) => { const r = await q; if (r.error) { setError(r.error.message); throw r.error; } return r.data; };

  const api = {
    updateProfile: async (patch) => setProfile(await wrap(supabase.from('profiles').update(patch).eq('id', uid).select().single())),
    updateStrategy: async (patch) => setStrategy(await wrap(supabase.from('strategies').update(patch).eq('id', strategy.id).select().single())),
    addSymbol: async (symbol) => {
      const row = await wrap(supabase.from('watchlist').insert({ user_id: uid, symbol }).select().single());
      setWatchlist((w) => [...w, row]);
    },
    removeSymbol: async (id) => { await wrap(supabase.from('watchlist').delete().eq('id', id)); setWatchlist((w) => w.filter((x) => x.id !== id)); },
    saveSignal: async (sig) => {
      const row = await wrap(supabase.from('signals').upsert({ user_id: uid, ...sig }, { onConflict: 'user_id,symbol,timeframe,side,candle_time', ignoreDuplicates: false }).select().single());
      setSignals((s) => [row, ...s.filter((x) => x.id !== row.id)]);
      return row;
    },
    updateSignal: async (id, patch) => {
      const row = await wrap(supabase.from('signals').update(patch).eq('id', id).select().single());
      setSignals((s) => s.map((x) => (x.id === id ? row : x)));
    },
    createSetup: async (setup) => {
      const row = await wrap(supabase.from('trade_setups').insert({ user_id: uid, ...setup }).select().single());
      setSetups((s) => [row, ...s.filter((x) => x.id !== row.id)]);
      return row;
    },
    updateSetup: async (id, patch) => {
      setSetups((s) => s.map((x) => (x.id === id ? { ...x, ...patch } : x))); // optimistic
      const row = await wrap(supabase.from('trade_setups').update(patch).eq('id', id).select().single());
      setSetups((s) => s.map((x) => (x.id === id ? row : x)));
    },
    saveBacktest: async (row) => {
      const r = await wrap(supabase.from('backtests').insert({ user_id: uid, ...row }).select('id,symbol,timeframe,bars,source,params,metrics,oos_metrics,calibration,grade,created_at').single());
      setBacktests((x) => [r, ...x]);
      return r;
    },
    deleteBacktest: async (id) => { await wrap(supabase.from('backtests').delete().eq('id', id)); setBacktests((x) => x.filter((y) => y.id !== id)); },
    addEvent: async (ev) => {
      const r = await wrap(supabase.from('market_events').insert({ user_id: uid, ...ev }).select().single());
      setEvents((x) => [...x, r].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)));
    },
    deleteEvent: async (id) => { await wrap(supabase.from('market_events').delete().eq('id', id)); setEvents((x) => x.filter((y) => y.id !== id)); },
    addDrawing: async (row) => {
      const r = await wrap(supabase.from('drawings').insert({ user_id: uid, ...row }).select().single());
      setDrawings((x) => [...x, r]); return r;
    },
    deleteDrawing: async (id) => { setDrawings((x) => x.filter((y) => y.id !== id)); await wrap(supabase.from('drawings').delete().eq('id', id)); },
    clearDrawings: async (symbol) => { setDrawings((x) => x.filter((y) => y.symbol !== symbol)); await wrap(supabase.from('drawings').delete().eq('symbol', symbol)); },
    deleteSetup: async (id) => { await wrap(supabase.from('trade_setups').delete().eq('id', id)); setSetups((s) => s.filter((x) => x.id !== id)); },
  };

  return { profile, strategy, watchlist, setups, signals, backtests, events, drawings, error, clearError: () => setError(null), reload: loadAll, ...api };
}
