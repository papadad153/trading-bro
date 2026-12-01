import { useState } from 'react';
import { supabase } from '../lib/supabase.js';

export default function Auth() {
  const [mode, setMode] = useState('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { display_name: name }, emailRedirectTo: window.location.origin } });
        if (error) throw error;
        if (!data.session) setMsg({ ok: true, text: 'Check your inbox to confirm your email, then sign in.' });
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
        if (error) throw error;
        setMsg({ ok: true, text: 'Password reset link sent.' });
      }
    } catch (err) { setMsg({ ok: false, text: err.message }); }
    setBusy(false);
  };

  return (
    <div className="auth-wrap">
      <div className="auth card">
        <div className="logo-big">⚡</div>
        <h1>Trading Bro</h1>
        <p className="muted">Futures signals with limit-order entries</p>
        <div className="seg">
          <button type="button" className={`seg-btn ${mode === 'signin' ? 'on' : ''}`} onClick={() => setMode('signin')}>Sign in</button>
          <button type="button" className={`seg-btn ${mode === 'signup' ? 'on' : ''}`} onClick={() => setMode('signup')}>Create account</button>
        </div>
        <form onSubmit={submit} className="stack">
          {mode === 'signup' && <input placeholder="Display name" value={name} onChange={(e) => setName(e.target.value)} />}
          <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          {mode !== 'reset' && <input type="password" placeholder="Password (min 6)" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />}
          <button className="btn primary big" disabled={busy}>{busy ? '…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}</button>
        </form>
        {mode === 'signin' && <button className="link" onClick={() => setMode('reset')}>Forgot password?</button>}
        {msg && <div className={msg.ok ? 'ok small' : 'error small'}>{msg.text}</div>}
      </div>
    </div>
  );
}
