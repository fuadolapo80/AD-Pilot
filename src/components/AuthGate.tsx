import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, Loader2 } from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase';
import { Button } from './ui';

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-zinc-50 dark:bg-[#0B0D11]">
      <div className="lg:col-span-6 flex flex-col justify-between p-8 sm:p-12 lg:p-16 bg-white dark:bg-[#0F1218] border-b lg:border-b-0 lg:border-r border-zinc-200 dark:border-zinc-800/80">
        <div className="flex items-center justify-between">
          <span className="font-display text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0">
            AdPilot AI
          </span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Meta & Google Campaign Engine
          </span>
        </div>

        <div className="max-w-md my-12 space-y-8">
          <div className="space-y-4">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 [text-wrap:balance]">
              Launch full-funnel ad campaigns in minutes.
            </h1>
            <p className="text-base text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Enter any client website URL, campaign objective, and monthly budget. AdPilot AI
              analyzes the business, architects Meta and Google structures, writes conversion copy,
              and publishes in one click.
            </p>
          </div>

          <div className="space-y-3 border-t border-b border-zinc-200 dark:border-zinc-800 py-5 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                01. Business Intelligence
              </span>
              <span className="text-zinc-500 dark:text-zinc-400 text-xs">
                Offers, USP, target buyer
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                02. Personas & Campaign Trees
              </span>
              <span className="text-zinc-500 dark:text-zinc-400 text-xs">
                Meta Ad Sets & Google Keywords
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                03. Copy, Creatives & Publish
              </span>
              <span className="text-zinc-500 dark:text-zinc-400 text-xs">
                55+ copy assets & OAuth push
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <Button
              variant="primary"
              size="lg"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full justify-between"
            >
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )}
            </Button>
            {error && (
              <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>

        <div className="text-xs text-zinc-500 dark:text-zinc-500">
          Built for performance agencies and paid acquisition teams.
        </div>
      </div>

      <div className="lg:col-span-6 relative min-h-[320px] lg:min-h-screen overflow-hidden bg-zinc-900">
        {!imgFailed ? (
          <img
            src="/src/assets/images/adpilot_studio_preview_1795794135355.jpg"
            alt="Minimalist creative director workstation running campaign wireframes"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-zinc-800 via-zinc-900 to-black" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent flex items-end p-8 sm:p-12">
          <div className="max-w-md space-y-2 text-white">
            <p className="text-xs font-mono text-zinc-300">Campaign setup compressed</p>
            <p className="font-display text-xl font-medium tracking-tight">
              From client URL to structured Meta & Google Ads drafts in under 10 minutes.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
