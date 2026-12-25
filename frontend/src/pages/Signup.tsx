import { useState } from 'react';
import { signup } from '../services/auth';

interface SignupProps {
  onSignup: () => void;
  onLogin: () => void;
}

function Signup({ onSignup, onLogin }: SignupProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (!name.trim() || !email.trim() || !password) {
      setError('Please fill in all required fields.');
      return;
    }
    if (password.length < 8) {
      setError('Password must contain at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    try {
      setLoading(true);
      await signup(name.trim(), email.trim(), password);
      onSignup();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-screen">
      <div className="auth-layout">
        <section className="auth-visual" aria-label="Join Krikbuzz Live">
          <a href="/" className="auth-brand" aria-label="Back to Krikbuzz Live homepage"><span>KRiK</span>BUZZ LIVE <span className="ml-2 text-xs font-semibold tracking-normal text-emerald-100/50">← Home</span></a>
          <div className="auth-visual-copy">
            <span className="auth-eyebrow"><span className="live-dot" /> Your seat in the stadium</span>
            <h1>Don't just watch cricket. Be part of it.</h1>
            <p>Join the fan community, make over predictions and follow every turning point with AI-powered match insights.</p>
          </div>
        </section>
        <section className="auth-form-panel">
          <div className="auth-form-inner">
            <span className="auth-eyebrow">Join the community</span>
            <h2 className="mt-3">Create your account</h2>
            <p className="auth-subtitle">One account brings you closer to every delivery.</p>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="signup-name">Full name</label>
                <input id="signup-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" maxLength={60} required />
              </div>
              <div>
                <label htmlFor="signup-email">Email address</label>
                <input id="signup-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" maxLength={254} required />
              </div>
              <div>
                <label htmlFor="signup-password">Password</label>
                <div className="relative">
                  <input id="signup-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" autoComplete="new-password" minLength={8} required />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-bold text-emerald-300 hover:bg-white/5" aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button>
                </div>
              </div>
              <div>
                <label htmlFor="signup-confirm">Confirm password</label>
                <input id="signup-confirm" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Enter password again" autoComplete="new-password" required />
              </div>
              {error && <p role="alert" className="auth-error">{error}</p>}
              <button type="submit" disabled={loading} className="auth-primary disabled:cursor-wait disabled:opacity-60">{loading ? 'Creating your account…' : 'Create account'}</button>
            </form>
            <p className="auth-switch">Already a member? <button type="button" onClick={onLogin}>Sign in</button></p>
          </div>
        </section>
      </div>
    </main>
  );
}

export default Signup;
