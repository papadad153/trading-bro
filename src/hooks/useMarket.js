import { useEffect, useRef, useState } from 'react';
import { fetchCandles, fetchTickers, subscribeKlines, getProvider } from '../lib/market.js';

export function useCandles(symbol, tf) {
  const [candles, setCandles] = useState([]);
  const [state, setState] = useState({ loading: true, error: null, live: false, provider: null });
  const [closedTick, setClosedTick] = useState(0); // increments when a candle closes

  useEffect(() => {
    let unsub = () => {}, cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null, live: false }));
    fetchCandles(symbol, tf, 500)
      .then((data) => {
        if (cancelled) return;
        setCandles(data);
        setState({ loading: false, error: null, live: true, provider: getProvider() });
        unsub = subscribeKlines(symbol, tf, (bar) => {
          setCandles((prev) => {
            if (!prev.length) return prev;
            const last = prev[prev.length - 1];
            const { closed, ...b } = bar;
            if (b.time === last.time) return [...prev.slice(0, -1), b];
            if (b.time > last.time) return [...prev.slice(-999), b];
            return prev;
          });
          if (bar.closed) setClosedTick((t) => t + 1);
        });
      })
      .catch((e) => !cancelled && setState({ loading: false, error: e.message, live: false, provider: null }));
    return () => { cancelled = true; unsub(); };
  }, [symbol, tf]);

  return { candles, closedTick, ...state };
}

export function useTickers(intervalMs = 10000) {
  const [tickers, setTickers] = useState({});
  const timer = useRef();
  useEffect(() => {
    const load = () => fetchTickers().then(setTickers).catch(() => {});
    load();
    timer.current = setInterval(load, intervalMs);
    return () => clearInterval(timer.current);
  }, [intervalMs]);
  return tickers;
}
