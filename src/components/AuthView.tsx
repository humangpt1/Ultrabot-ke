import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Lock,
  MessageCircle,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import TextSizeControl from './TextSizeControl';
import bot3dBackdrop from '../assets/images/bot_3d_backdrop_1795944356076.jpg';

export interface SessionUser {
  id: string;
  email: string | null;
  fullName: string;
  phone: string | null;
  role: string;
  status: string;
}

interface AuthViewProps {
  mode: 'login' | 'register';
  onSwitchMode: (mode: 'login' | 'register' | 'landing') => void;
  onSuccess: (user: SessionUser) => void;
}

export default function AuthView({ mode, onSwitchMode, onSuccess }: AuthViewProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const isRegister = mode === 'register';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = identifier.trim();
    if (!cleaned || !password) {
      setError(
        isRegister
          ? 'Enter your mobile number and choose a password (6+ characters).'
          : 'Enter your phone number (or email) and password.'
      );
      return;
    }

    setError('');
    setLoading(true);
    try {
      const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
      const payload = isRegister
        ? { phone: cleaned, password }
        : { identifier: cleaned, phone: cleaned, password };

      const res = await apiFetch<{ ok?: boolean; token?: string; user: SessionUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.token) {
        setAuthToken(res.token);
      }
      onSuccess(res.user);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to continue. Check your credentials and try again.'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col justify-center overflow-x-clip bg-[#06080B] px-5 py-10 sm:px-6">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <img
          src={bot3dBackdrop}
          alt=""
          className="h-full w-full object-cover object-center opacity-20 mix-blend-screen"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#06080B]/80 via-[#06080B]/70 to-[#06080B]" />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-44 left-1/2 h-96 w-[620px] -translate-x-1/2 rounded-full bg-[#00FF88]/10 blur-[140px]"
      />

      <div className="relative z-10 mx-auto w-full max-w-md space-y-5">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSwitchMode('landing')}
            className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-zinc-300 transition-colors hover:text-[#00FF88]"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Ultimate Bot
          </button>
          <TextSizeControl compact />
        </div>

        <div className="neon-glow-card rounded-2xl p-6 sm:p-8">
          <div className="mb-6 flex items-center gap-3.5 border-b border-white/10 pb-5">
            <img src="/icon.svg" alt="Ultimate Bot" className="h-11 w-11 shrink-0 rounded-xl" />
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                {isRegister ? 'Create Your Bot Account' : 'Sign In to Ultimate Bot'}
              </h1>
              <p className="mt-0.5 text-sm text-zinc-400">
                {isRegister
                  ? 'Free plan included · Phone & password only'
                  : 'Sign in with your phone number or email'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-identifier"
                className="mb-1.5 block text-sm font-medium text-zinc-200"
              >
                {isRegister ? 'Phone Number (with country code)' : 'Phone Number or Email'}
              </label>
              <input
                id="auth-identifier"
                type={isRegister ? 'tel' : 'text'}
                autoComplete="username"
                required
                placeholder={isRegister ? 'e.g. 0712345678 or 254712345678' : 'e.g. 0712345678 or you@domain.com'}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="glass-input min-h-[48px] w-full rounded-xl px-4 py-3 font-mono text-base text-white placeholder:font-sans placeholder:text-zinc-500"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="auth-password" className="block text-sm font-medium text-zinc-200">
                  Password
                </label>
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                  <Lock className="h-3 w-3 text-[#00FF88]" /> Encrypted session
                </span>
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isRegister ? 'new-password' : 'current-password'}
                  required
                  minLength={isRegister ? 6 : undefined}
                  placeholder={isRegister ? 'Minimum 6 characters' : 'Enter your password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="glass-input min-h-[48px] w-full rounded-xl py-3 pr-12 pl-4 text-base text-white placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-1.5 my-auto inline-flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/40 px-3.5 py-2.5 text-sm text-red-300"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="neon-glow-btn inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#00FF88] py-3 text-base font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {loading
                ? 'Opening Workspace...'
                : isRegister
                  ? 'Create Free Account'
                  : 'Sign In'}
            </button>

            <p className="flex items-center justify-center gap-1.5 text-xs text-zinc-400">
              <ShieldCheck className="h-3.5 w-3.5 text-[#00FF88]" />
              Stay signed in automatically on this browser for 25 days
            </p>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4 text-sm text-zinc-400">
            <span>
              {isRegister ? 'Already have an account?' : 'New to Ultimate Bot?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setError('');
                  onSwitchMode(isRegister ? 'login' : 'register');
                }}
                className="font-semibold text-[#00FF88] hover:underline"
              >
                {isRegister ? 'Sign In' : 'Create Account'}
              </button>
            </span>

            <a
              href="https://wa.me/254746100508?text=Hello%20Ultimate%20Bot%20Support%2C%20I%20need%20help%20signing%20in."
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-zinc-300 transition-colors hover:text-[#00FF88]"
            >
              <MessageCircle className="h-4 w-4" /> Help
            </a>
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4 text-sm text-zinc-300">
          <p className="flex items-center gap-1.5 font-semibold text-white">
            <HelpCircle className="h-4 w-4 text-[#00FF88]" /> Quick Access Guide
          </p>
          <p className="mt-1.5 leading-relaxed text-zinc-400">
            Use any Kenyan or international mobile format such as{' '}
            <span className="font-mono text-zinc-200">0712345678</span>,{' '}
            <span className="font-mono text-zinc-200">254712345678</span>, or your registered email. Your Free Plan
            starts immediately, and your WhatsApp bot stays online 24/7.
          </p>
        </div>
      </div>
    </div>
  );
}
