import { useState } from 'react';
import { login } from '../services/auth';

interface LoginProps {
  onLogin: () => void;
  onSignup: () => void;
}

function Login({ onLogin, onSignup }: LoginProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    try {
      setLoading(true);
      await login(email.trim(), password);
      onLogin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-screen">
      <div className="auth-layout">
        <section className="auth-visual" aria-label="Krikbuzz Live introduction">
          <a href="/" className="auth-brand" aria-label="Back to Krikbuzz Live homepage"><span>KRiK</span>BUZZ LIVE <span className="ml-2 text-xs font-semibold tracking-normal text-emerald-100/50">← Home</span></a>
          <div className="auth-visual-copy">
            <span className="auth-eyebrow"><span className="live-dot" /> The game, closer than ever</span>
            <h1>Feel every ball. Own every moment.</h1>
            <p>Live cricket action, smart match insights and a community that lives for the game.</p>
          </div>
        </section>
        <section className="auth-form-panel">
          <div className="auth-form-inner">
            <span className="auth-eyebrow">Welcome back</span>
            <h2 className="mt-3">Sign in to the action</h2>
            <p className="auth-subtitle">Your match centre is waiting. Pick up where the game left off.</p>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label htmlFor="login-email">Email address</label>
                <input id="login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required />
              </div>
              <div>
                <label htmlFor="login-password">Password</label>
                <div className="relative">
                  <input id="login-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" required />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-bold text-emerald-300 hover:bg-white/5" aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button>
                </div>
              </div>
              {error && <p role="alert" className="auth-error">{error}</p>}
              <button type="submit" disabled={loading} className="auth-primary disabled:cursor-wait disabled:opacity-60">{loading ? 'Signing you in…' : 'Sign in'}</button>
            </form>
            <p className="auth-switch">New to Krikbuzz? <button type="button" onClick={onSignup}>Create your account</button></p>
            <p className="mt-8 text-center text-[11px] text-slate-600">© 2026 Krikbuzz Live · Built for cricket fans</p>
          </div>
        </section>
      </div>
    </main>
  );
}

export default Login;
