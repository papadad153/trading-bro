import { useEffect, useRef, useState } from 'react';
import { fetchCandles, fetchTickers, subscribeKlines, getProvider, setPreferredSource } from '../lib/market.js';

export function useCandles(symbol, tf, source) {
  const [candles, setCandles] = useState([]);
  const [state, setState] = useState({ loading: true, error: null, live: false, provider: null });
  const [closedTick, setClosedTick] = useState(0); // increments each time a candle closes
  const lastTime = useRef(0);

  useEffect(() => {
    let unsub = () => {}, cancelled = false;
    setPreferredSource(source);
    setState((s) => ({ ...s, loading: true, error: null, live: false }));
    fetchCandles(symbol, tf, 500)
      .then((data) => {
        if (cancelled) return;
        setCandles(data);
        lastTime.current = data[data.length - 1]?.time || 0;
        setState({ loading: false, error: null, live: true, provider: getProvider() });
        unsub = subscribeKlines(symbol, tf, (bar) => {
          const { closed, ...b } = bar;
          // A newer candle opening means the previous one closed (covers sources without a "closed" flag).
          if (b.time > lastTime.current) { lastTime.current = b.time; setClosedTick((t) => t + 1); }
          else if (closed) setClosedTick((t) => t + 1);
          setCandles((prev) => {
            if (!prev.length) return prev;
            const last = prev[prev.length - 1];
            if (b.time === last.time) return [...prev.slice(0, -1), b];
            if (b.time > last.time) return [...prev.slice(-999), b];
            return prev;
          });
        });
      })
      .catch((e) => !cancelled && setState({ loading: false, error: e.message, live: false, provider: null }));
    return () => { cancelled = true; unsub(); };
  }, [symbol, tf, source]);

  return { candles, closedTick, ...state };
}

export function useTickers(source, intervalMs = 10000) {
  const [tickers, setTickers] = useState({});
  useEffect(() => {
    setPreferredSource(source);
    const load = () => fetchTickers().then(setTickers).catch(() => {});
    load();
    const id = setInterval(load, intervalMs);
    return () => clearInterval(id);
  }, [source, intervalMs]);
  return tickers;
}
