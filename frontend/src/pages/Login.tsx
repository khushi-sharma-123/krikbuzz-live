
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

  async function handleSubmit(e: React.FormEvent) {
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
    <div className="min-h-screen bg-[#080d16] text-white flex items-center justify-center px-4 py-10">

      <div className="w-full max-w-md">

        <div className="text-center mb-8">
          <h1 className="text-4xl font-black tracking-tight">
            <span className="text-green-400">KRiK</span>BUZZ
            <span className="text-sm text-gray-400 ml-2">LIVE</span>
          </h1>
          <p className="text-gray-400 mt-3">
            Every ball. Every moment. Every prediction.
          </p>
        </div>

        <div className="bg-[#101a27] border border-white/10 rounded-2xl p-7 shadow-2xl">

          <h2 className="text-2xl font-bold">Welcome back!</h2>
          <p className="text-gray-400 text-sm mt-2 mb-7">
            Sign in to follow your favourite matches.
          </p>

          <form onSubmit={handleSubmit} className="space-y-5">

            <div>
              <label className="block text-sm mb-2 text-gray-300">
                Email address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className="w-full bg-[#080d16] border border-white/10 rounded-xl px-4 py-3 outline-none focus:border-green-400"
              />
            </div>

            <div>
              <label className="block text-sm mb-2 text-gray-300">
                Password
              </label>

              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  className="w-full bg-[#080d16] border border-white/10 rounded-xl px-4 py-3 pr-20 outline-none focus:border-green-400"
                />

                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-3 text-xs text-green-400"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-green-500 py-3 font-bold text-black hover:bg-green-400 disabled:opacity-50 transition"
            >
              {loading ? 'Signing in...' : 'Sign In'}
            </button>

          </form>

          <p className="text-center text-sm text-gray-400 mt-7">
            Don't have an account?{' '}
            <button
              onClick={onSignup}
              className="text-green-400 font-semibold hover:underline"
            >
              Create account
            </button>
          </p>

        </div>

        <p className="text-center text-xs text-gray-600 mt-6">
          © 2026 Krikbuzz Live. All rights reserved.
        </p>

      </div>
    </div>
  );
}

export default Login;
