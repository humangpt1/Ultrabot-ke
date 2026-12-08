import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  HelpCircle,
  Loader2,
  MessageCircle,
  MessageSquare,
  Power,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  resolveWhatsAppCapabilities,
  type WhatsAppCapabilitySupport,
  type WorkerCapabilitiesMap,
} from '../../shared/botTypes';
import { apiFetch } from '../lib/api';
import { CompactListSkeleton } from './LoadingSkeletons';

interface WaConnectionState {
  sessionId: string;
  status: string;
  connectionMethod: 'pairing_code' | 'qr' | null;
  phoneNumber: string | null;
  accountName?: string | null;
  accountJid?: string | null;
  pairingCode: string | null;
  pairingCodeExpiresAt: string | null;
  qrDataUrl: string | null;
  qrExpiresAt: string | null;
  qrExpired?: boolean;
  lastError: string | null;
  authAlert?: string | null;
  lastDisconnectCode?: number | null;
  lastConnectedAt: string | null;
  lastActivityAt: string | null;
  workerConfigured: boolean;
  engineMode?: 'built-in' | 'external' | 'worker_queue' | 'worker_required';
  workerHealth?: {
    connectedSessions: number;
    activeSockets: number;
    workerDatabase?: string | null;
    workerVersion?: string | null;
    capabilities?: WorkerCapabilitiesMap;
    uptimeSec?: number | null;
    lastSweepAt?: string | null;
  };
}

const WHATSAPP_HELP_URL =
  'https://wa.me/254746100508?text=Hello%20Ultimate%20Bot%20Support%2C%20I%20need%20help%20linking%20my%20WhatsApp.';

function formatStatusLabel(status: string | undefined): { label: string; toneClass: string; spinning?: boolean } {
  switch (status) {
    case 'connected':
      return { label: 'Connected', toneClass: 'text-[#34D399]' };
    case 'initializing':
    case 'connecting':
      return { label: 'Initializing', toneClass: 'text-[#38BDF8]', spinning: true };
    case 'waiting_qr':
      return { label: 'Waiting for QR scan', toneClass: 'text-[#38BDF8]' };
    case 'waiting_pairing_code':
      return { label: 'Waiting for pairing code', toneClass: 'text-[#38BDF8]' };
    case 'reconnecting':
      return { label: 'Reconnecting', toneClass: 'text-amber-300', spinning: true };
    case 'error':
      return { label: 'Connection failed', toneClass: 'text-red-400' };
    case 'disconnected':
    default:
      return { label: 'Disconnected', toneClass: 'text-slate-400' };
  }
}

function formatCapabilityBadge(support: WhatsAppCapabilitySupport): { label: string; cls: string } {
  if (support === 'SUPPORTED') {
    return { label: 'Supported', cls: 'border-[#10B981]/40 bg-[#10B981]/12 text-[#34D399]' };
  }
  if (support === 'PARTIALLY_SUPPORTED') {
    return { label: 'Partial', cls: 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#38BDF8]' };
  }
  return { label: 'Unsupported', cls: 'border-white/15 bg-white/[0.04] text-slate-400' };
}

function getWhatsAppDeepLink(): { href: string; isAndroid: boolean } {
  if (typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent)) {
    return {
      href: 'intent://send#Intent;package=com.whatsapp;scheme=whatsapp;end',
      isAndroid: true,
    };
  }
  return {
    href: 'whatsapp://',
    isAndroid: false,
  };
}

export default function WhatsAppConnectCard({
  onConnectedChange,
  isLiveWs = false,
}: {
  onConnectedChange?: () => void;
  isLiveWs?: boolean;
}) {
  const [wa, setWa] = useState<WaConnectionState | null>(null);
  const [method, setMethod] = useState<'qr' | 'pairing_code'>('pairing_code');
  const [phoneInput, setPhoneInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [ensuringChannel, setEnsuringChannel] = useState(false);
  const [channelNotice, setChannelNotice] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [autoCopyHint, setAutoCopyHint] = useState('');
  const [openAppNotice, setOpenAppNotice] = useState('');
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lastRequestedAt, setLastRequestedAt] = useState(0);
  const [showCapabilities, setShowCapabilities] = useState(false);
  const [capFilter, setCapFilter] = useState<'ALL' | 'SUPPORTED' | 'PARTIALLY_SUPPORTED' | 'UNSUPPORTED'>('ALL');
  const lastAutoCopiedCodeRef = useRef<string | null>(null);
  const methodInitializedRef = useRef(false);

  const tryCopyCode = useCallback(async (code: string, silent = false) => {
    if (!code || typeof navigator === 'undefined' || !navigator.clipboard) {
      if (!silent) setAutoCopyHint('Select and copy the code manually above.');
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setAutoCopyHint('Pairing code copied to clipboard.');
      setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      if (!silent) {
        setAutoCopyHint('Clipboard blocked by browser — tap Copy above before opening WhatsApp.');
      }
    }
  }, []);

  const loadState = useCallback(async () => {
    try {
      const data = await apiFetch<WaConnectionState>('/api/whatsapp');
      setWa((prev) => {
        if (prev?.status !== 'connected' && data.status === 'connected') {
          onConnectedChange?.();
        }
        return data;
      });
      setPhoneInput((prev) => prev || data.phoneNumber || '');
      if (!methodInitializedRef.current && data.connectionMethod) {
        setMethod(data.connectionMethod);
        methodInitializedRef.current = true;
      }
      if (data.pairingCode && data.pairingCode !== lastAutoCopiedCodeRef.current) {
        lastAutoCopiedCodeRef.current = data.pairingCode;
        void tryCopyCode(data.pairingCode, true);
      }
    } catch {
      // ignore transient poll failures
    }
  }, [onConnectedChange, tryCopyCode]);

  const isFastPolling =
    wa?.status === 'initializing' ||
    wa?.status === 'connecting' ||
    wa?.status === 'waiting_qr' ||
    wa?.status === 'waiting_pairing_code' ||
    wa?.status === 'reconnecting';

  useEffect(() => {
    void loadState();
    const poll = setInterval(() => void loadState(), isFastPolling ? 1200 : 3500);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [loadState, isFastPolling]);

  const cooldownLeftSec = Math.max(0, Math.ceil((lastRequestedAt + 5000 - nowMs) / 1000));

  async function startConnect(chosenMethod: 'pairing_code' | 'qr', explicitPhone?: string) {
    if (busy) return;
    const effectivePhone = (explicitPhone ?? phoneInput).trim();
    if (chosenMethod === 'pairing_code') {
      const digits = effectivePhone.replace(/\D/g, '').replace(/^0/, '254');
      if (digits.length < 10 || digits.length > 15) {
        setError('Enter your WhatsApp phone number with country code (e.g. 254712345678).');
        return;
      }
      if (explicitPhone) {
        setPhoneInput(explicitPhone);
        setMethod('pairing_code');
      }
    }
    if (cooldownLeftSec > 0 && wa?.status !== 'error') {
      setError(`Wait ${cooldownLeftSec}s before requesting a new ${chosenMethod === 'qr' ? 'QR code' : 'pairing code'}.`);
      return;
    }

    setBusy(true);
    setError('');
    setAutoCopyHint('');
    setOpenAppNotice('');
    setLastRequestedAt(Date.now());
    try {
      const res = await apiFetch<{
        status?: string;
        pairingCode?: string | null;
        pairingCodeExpiresAt?: string | null;
        qr?: string | null;
        qrDataUrl?: string | null;
        qrExpiresAt?: string | null;
      }>('/api/whatsapp/connect', {
        method: 'POST',
        body: JSON.stringify({
          method: chosenMethod,
          phoneNumber: chosenMethod === 'pairing_code' ? effectivePhone : undefined,
        }),
      });
      if (res.pairingCode) {
        lastAutoCopiedCodeRef.current = res.pairingCode;
        void tryCopyCode(res.pairingCode, false);
      }
      setWa((prev) =>
        prev
          ? {
              ...prev,
              status: res.status || (res.qrDataUrl ? 'waiting_qr' : res.pairingCode ? 'waiting_pairing_code' : 'initializing'),
              connectionMethod: chosenMethod,
              pairingCode: res.pairingCode ?? (chosenMethod === 'pairing_code' ? prev.pairingCode : null),
              pairingCodeExpiresAt: res.pairingCodeExpiresAt ?? prev.pairingCodeExpiresAt,
              qrDataUrl: res.qrDataUrl ?? (chosenMethod === 'qr' ? prev.qrDataUrl : null),
              qrExpiresAt: res.qrExpiresAt ?? prev.qrExpiresAt,
              lastError: null,
            }
          : prev
      );
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start WhatsApp connection');
      await loadState();
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/whatsapp/disconnect', { method: 'POST' });
      lastAutoCopiedCodeRef.current = null;
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Disconnect failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleReconnect() {
    if (busy) return;
    setBusy(true);
    setError('');
    setChannelNotice('');
    try {
      await apiFetch('/api/whatsapp/reconnect', { method: 'POST' });
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reconnect failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleEnsureChannel() {
    if (ensuringChannel) return;
    setEnsuringChannel(true);
    setError('');
    setChannelNotice('');
    try {
      const res = await apiFetch<{ status?: string; source?: string; detail?: string }>(
        '/api/whatsapp/channel/ensure',
        { method: 'POST' }
      );
      setChannelNotice(
        res.status === 'connected'
          ? 'Channel verified online and active.'
          : res.detail || `Channel ensure check completed (${res.status || 'reconnecting'}).`
      );
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify WhatsApp channel');
    } finally {
      setEnsuringChannel(false);
    }
  }

  function handleOpenWhatsApp() {
    if (wa?.pairingCode) {
      void tryCopyCode(wa.pairingCode, true);
    }
    const { isAndroid } = getWhatsAppDeepLink();
    setOpenAppNotice(
      isAndroid
        ? 'Opening WhatsApp on Android... If it stays on this screen, switch to WhatsApp → Linked Devices → Link with phone number instead.'
        : 'Attempted to launch WhatsApp app. On phone, open WhatsApp → Settings → Linked Devices → Link with phone number instead.'
    );
  }

  const isConnected = wa?.status === 'connected';
  const isReconnecting = wa?.status === 'reconnecting' && !wa?.authAlert;
  const isPendingHandshake =
    wa?.status === 'initializing' ||
    wa?.status === 'connecting' ||
    wa?.status === 'waiting_qr' ||
    wa?.status === 'waiting_pairing_code' ||
    wa?.status === 'reconnecting';

  const statusMeta = formatStatusLabel(wa?.status);
  const pairingLeftSec = wa?.pairingCodeExpiresAt
    ? Math.max(0, Math.floor((new Date(wa.pairingCodeExpiresAt).getTime() - nowMs) / 1000))
    : 0;
  const pairingExpired = Boolean(wa?.pairingCode && wa?.pairingCodeExpiresAt && pairingLeftSec <= 0);
  const qrLeftSec = wa?.qrExpiresAt
    ? Math.max(0, Math.floor((new Date(wa.qrExpiresAt).getTime() - nowMs) / 1000))
    : 0;
  const qrActive = Boolean(wa?.qrDataUrl) && (wa?.qrExpiresAt ? qrLeftSec > 0 : true);
  const { href: whatsappDeepLink } = getWhatsAppDeepLink();

  const resolvedCapabilities = resolveWhatsAppCapabilities(wa?.workerHealth?.capabilities);
  const filteredCaps =
    capFilter === 'ALL' ? resolvedCapabilities : resolvedCapabilities.filter((c) => c.support === capFilter);

  return (
    <div className="space-y-4 sm:space-y-5">
      <section className="neon-glow-card rounded-2xl p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5 sm:pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#0D121A] sm:h-11 sm:w-11">
              <MessageSquare className={`h-5 w-5 ${isConnected ? 'text-[#34D399]' : 'text-slate-400'}`} />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-white sm:text-lg">Connect Your WhatsApp Bot</h2>
              <p className="font-mono text-xs text-slate-400 sm:text-sm">
                {wa?.phoneNumber
                  ? `Last Device: ${wa.accountName ? `${wa.accountName} · ` : ''}+${wa.phoneNumber}`
                  : 'Link once via Phone Pairing Code or QR scan — stays online 24/7'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {wa?.engineMode && (
              <span className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-xs text-slate-300 sm:inline-flex">
                <span
                  className={`h-2 w-2 rounded-full ${wa.workerConfigured ? 'bg-[#10B981]' : 'bg-amber-400'}`}
                />
                {wa.engineMode === 'external'
                  ? `Cloud Worker${typeof wa.workerHealth?.connectedSessions === 'number' ? ` · ${wa.workerHealth.connectedSessions} live` : ''}`
                  : wa.engineMode === 'worker_queue'
                    ? '24/7 Worker Synced'
                    : wa.engineMode === 'worker_required'
                      ? 'Worker Standby'
                      : 'Always-Online Worker'}
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadState()}
              aria-label="Refresh connection status"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-300 transition-colors hover:border-[#10B981]/50 hover:text-[#34D399]"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <div className={`inline-flex items-center gap-1.5 text-xs font-semibold sm:text-sm ${statusMeta.toneClass}`}>
              {isConnected ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : statusMeta.spinning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <AlertCircle className="h-4 w-4" />
              )}
              <span>{statusMeta.label}</span>
            </div>
          </div>
        </div>

        {/* Worker Health Summary Bar */}
        {wa?.workerHealth && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0D121A]/80 px-3 py-2 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5 font-mono">
              <ShieldCheck className="h-3.5 w-3.5 text-[#34D399]" />
              Worker: <strong className="text-slate-200">{wa.workerConfigured ? 'Healthy & Online' : 'Standby'}</strong>
              {wa.workerHealth.workerVersion ? ` · v${wa.workerHealth.workerVersion}` : ''}
              {wa.workerHealth.workerDatabase ? ` · DB ${wa.workerHealth.workerDatabase}` : ''}
              <span className={isLiveWs ? 'text-[#34D399]' : 'text-slate-400'}>
                {' '}· {isLiveWs ? 'Live WebSocket' : 'Sync Polling'}
              </span>
            </span>
            <span className="font-mono tabular-nums">
              {wa.workerHealth.connectedSessions} connected socket{wa.workerHealth.connectedSessions === 1 ? '' : 's'}
              {typeof wa.workerHealth.uptimeSec === 'number'
                ? ` · uptime ${Math.floor(wa.workerHealth.uptimeSec / 3600)}h ${Math.floor((wa.workerHealth.uptimeSec % 3600) / 60)}m`
                : ''}
            </span>
          </div>
        )}

        {wa && !wa.workerConfigured && !isConnected && (
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-700/50 bg-amber-950/30 px-3.5 py-3 text-xs text-amber-200">
            <span>
              {wa.engineMode === 'worker_required'
                ? 'Persistent WhatsApp worker is unreachable right now. Check Worker URL in Admin Dashboard.'
                : 'WhatsApp pairing service is unavailable right now. Tap Refresh in a few seconds or reach support.'}
            </span>
            <a
              href={WHATSAPP_HELP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[#34D399] hover:underline"
            >
              <MessageCircle className="h-3.5 w-3.5" /> WhatsApp Help
            </a>
          </div>
        )}

        {wa?.authAlert && !isConnected && (
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-900/60 bg-red-950/35 px-3.5 py-3 text-xs text-red-200">
            <div>
              <p className="font-semibold text-red-300">
                WhatsApp Session Attention ({wa.authAlert.replace(/_/g, ' ')})
              </p>
              <p className="mt-0.5 text-red-200/85">
                {wa.authAlert === 'logged_out'
                  ? 'This device was logged out from your phone’s Linked Devices list. Generate a fresh pairing code or QR code below.'
                  : wa.authAlert === 'connection_replaced'
                    ? 'Another WhatsApp Web session replaced this link. Reconnect or link again cleanly.'
                    : 'Authentication requires re-linking so auto-replies resume cleanly.'}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void startConnect(method)}
              className="shrink-0 rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 font-semibold text-white hover:bg-red-500/35 disabled:opacity-50"
            >
              Re-Link Device
            </button>
          </div>
        )}

        {!wa ? (
          <div className="mt-5">
            <CompactListSkeleton rows={3} />
          </div>
        ) : isConnected ? (
          <div className="mt-4 space-y-4 sm:mt-5 sm:space-y-5">
            <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 px-3.5 py-3 text-xs text-[#34D399] sm:px-4 sm:text-sm">
              Always Online 24/7 — Confirmed by worker. Your WhatsApp bot stays connected and keeps replying
              automatically even if your phone, app, or browser goes offline.
            </div>
            <div className="grid grid-cols-1 gap-3.5 border-b border-white/10 pb-4 sm:grid-cols-4 sm:gap-4 sm:pb-5">
              <div>
                <p className="text-xs text-slate-400">WhatsApp Account</p>
                <p className="mt-1 text-base font-medium text-white">
                  {wa?.accountName || (wa?.phoneNumber ? `+${wa.phoneNumber}` : 'Linked Device')}
                </p>
                {wa?.phoneNumber && <p className="font-mono text-xs text-slate-400">+{wa.phoneNumber}</p>}
              </div>
              <div>
                <p className="text-xs text-slate-400">Connection Method</p>
                <p className="mt-1 text-base font-medium text-white">
                  {wa?.connectionMethod === 'qr' ? 'QR Code Link' : 'Phone Number Pairing'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Last Connected</p>
                <p className="mt-1 font-mono text-xs tabular-nums text-slate-200 sm:text-sm">
                  {wa?.lastConnectedAt ? new Date(wa.lastConnectedAt).toLocaleString() : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Last Activity</p>
                <p className="mt-1 font-mono text-xs tabular-nums text-[#34D399] sm:text-sm">
                  {wa?.lastActivityAt ? new Date(wa.lastActivityAt).toLocaleString() : 'Online and ready 24/7'}
                </p>
              </div>
            </div>

            {channelNotice && (
              <p className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 px-3.5 py-2 text-xs text-[#34D399]">
                {channelNotice}
              </p>
            )}

            <div className="flex flex-wrap gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => void handleEnsureChannel()}
                disabled={ensuringChannel || busy}
                className="inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-2 text-xs font-semibold text-[#34D399] transition-colors hover:bg-[#10B981]/20 disabled:opacity-50"
              >
                {ensuringChannel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                {ensuringChannel ? 'Verifying Channel...' : 'Verify Channel'}
              </button>
              <button
                type="button"
                onClick={handleReconnect}
                disabled={busy}
                className="inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-[#0D121A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-[#10B981] disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Reconnect Bot
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={busy}
                className="inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-xl border border-red-900/60 bg-red-950/30 px-4 py-2 text-xs font-semibold text-red-400 transition-colors hover:bg-red-950/60 disabled:opacity-50"
              >
                <Power className="h-3.5 w-3.5" /> Disconnect WhatsApp
              </button>
            </div>
          </div>
        ) : isReconnecting ? (
          <div className="mt-4 space-y-4 sm:mt-5">
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-4 sm:p-5">
              <div className="flex items-start gap-3">
                <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-amber-300" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-amber-200">Reconnecting automatically…</p>
                  <p className="text-xs leading-relaxed text-slate-300">
                    Your linked WhatsApp credentials are safely preserved on the worker. Avoid scanning a new QR code
                    unless you intentionally want to replace this device link.
                  </p>
                </div>
              </div>

              {channelNotice && (
                <p className="mt-3 rounded-lg border border-[#10B981]/30 bg-[#0D121A]/80 px-3 py-2 text-xs text-[#34D399]">
                  {channelNotice}
                </p>
              )}
              {(error || wa?.lastError) && (
                <p className="mt-3 rounded-lg border border-red-900/60 bg-red-950/35 px-3 py-2 text-xs text-red-300">
                  {error || wa?.lastError}
                </p>
              )}

              <div className="mt-4 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={ensuringChannel || busy}
                  onClick={() => void handleEnsureChannel()}
                  className="neon-glow-btn inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-xl bg-[#10B981] px-4 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
                >
                  {ensuringChannel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  {ensuringChannel ? 'Ensuring Channel...' : 'Verify / Ensure Channel'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDisconnect}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-red-900/60 bg-red-950/30 px-4 py-2 text-xs font-semibold text-red-400 hover:bg-red-950/60 disabled:opacity-50"
                >
                  <Power className="h-3.5 w-3.5" /> Disconnect
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-4 sm:mt-5 sm:space-y-5">
            {/* Quick 1-tap relink via last connected WhatsApp number */}
            {wa?.phoneNumber && !wa?.pairingCode && !qrActive && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 px-3.5 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#34D399]">
                    Last Connected Device: +{wa.phoneNumber}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-300">
                    {wa.lastConnectedAt
                      ? `Last linked ${new Date(wa.lastConnectedAt).toLocaleDateString()} · tap to re-link in 1 click`
                      : 'Tap to generate a fresh pairing code for your saved WhatsApp number'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void startConnect('pairing_code', wa.phoneNumber || undefined)}
                  className="neon-glow-btn inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[#10B981] px-3.5 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  Relink +{wa.phoneNumber}
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#0D121A] p-1.5">
              <button
                type="button"
                onClick={() => {
                  setMethod('pairing_code');
                  setError('');
                }}
                className={`flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  method === 'pairing_code' ? 'bg-[#10B981] text-[#04120B]' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" /> Pair With Code
              </button>
              <button
                type="button"
                onClick={() => {
                  setMethod('qr');
                  setError('');
                }}
                className={`flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                  method === 'qr' ? 'bg-[#10B981] text-[#04120B]' : 'text-slate-400 hover:text-white'
                }`}
              >
                <QrCode className="h-3.5 w-3.5" /> Scan QR Code
              </button>
            </div>

            {method === 'pairing_code' ? (
              <div className="space-y-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:gap-3">
                  <div className="flex-1">
                    <input
                      type="tel"
                      inputMode="tel"
                      placeholder="WhatsApp number with country code (e.g. 254712345678)"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      className="glass-input min-h-[44px] w-full rounded-xl px-4 py-2.5 font-mono text-sm text-white placeholder:text-slate-500"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy || (cooldownLeftSec > 0 && !pairingExpired && wa?.status !== 'error')}
                    onClick={() => void startConnect('pairing_code')}
                    className="neon-glow-btn inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#10B981] px-5 py-2.5 text-xs font-semibold text-[#04120B] transition-opacity hover:bg-[#34D399] disabled:opacity-50"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Requesting code...
                      </>
                    ) : pairingExpired ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5" /> Regenerate Expired Code
                      </>
                    ) : wa?.pairingCode ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5" />
                        {cooldownLeftSec > 0 ? `Regenerate (${cooldownLeftSec}s)` : 'Regenerate Code'}
                      </>
                    ) : (
                      'Pair using code'
                    )}
                  </button>
                  {isPendingHandshake && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleDisconnect}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-red-900/60 bg-red-950/30 px-4 py-2.5 text-xs font-semibold text-red-400 transition-colors hover:bg-red-950/60 disabled:opacity-50"
                    >
                      <Power className="h-3.5 w-3.5" /> Cancel
                    </button>
                  )}
                </div>

                {(wa?.status === 'initializing' || wa?.status === 'connecting') && !wa?.pairingCode && (
                  <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-6 text-xs text-slate-300">
                    <Loader2 className="h-6 w-6 animate-spin text-[#34D399]" />
                    <span>Requesting real 8-character pairing code from cloud worker...</span>
                  </div>
                )}

                {wa?.pairingCode && (
                  <div
                    className={`rounded-xl border p-4 sm:p-5 ${
                      pairingExpired
                        ? 'border-amber-600/50 bg-amber-950/20'
                        : 'border-[#10B981]/40 bg-[#0D121A]/90'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                      <span className="text-xs font-semibold text-slate-200">
                        {pairingExpired ? 'Pairing Code Expired' : 'Genuine WhatsApp Pairing Code'}
                      </span>
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`font-mono text-xs tabular-nums ${
                            pairingExpired ? 'font-semibold text-amber-300' : 'text-slate-400'
                          }`}
                        >
                          {pairingLeftSec > 0 ? `Expires in ${pairingLeftSec}s` : 'Expired'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void tryCopyCode(wa.pairingCode || '', false)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#34D399] hover:border-[#10B981]"
                        >
                          {copiedCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          {copiedCode ? 'Copied' : 'Copy Code'}
                        </button>
                      </div>
                    </div>

                    <p
                      className={`my-4 text-center font-mono text-3xl font-bold tracking-[0.22em] select-all sm:text-4xl ${
                        pairingExpired ? 'text-slate-500 line-through' : 'text-[#34D399]'
                      }`}
                    >
                      {wa.pairingCode}
                    </p>

                    {autoCopyHint && (
                      <p className="mb-3 text-center text-[11px] text-[#34D399]">{autoCopyHint}</p>
                    )}

                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-center">
                      {!pairingExpired ? (
                        <a
                          href={whatsappDeepLink}
                          onClick={handleOpenWhatsApp}
                          className="neon-glow-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#10B981] px-5 py-2.5 text-xs font-bold tracking-wide text-[#04120B]"
                        >
                          <ExternalLink className="h-4 w-4" /> OPEN WHATSAPP
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void startConnect('pairing_code')}
                          className="neon-glow-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#10B981] px-5 py-2.5 text-xs font-bold text-[#04120B] disabled:opacity-50"
                        >
                          <RefreshCw className="h-4 w-4" /> Generate Fresh Code
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setMethod('qr')}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-xs font-semibold text-slate-200 hover:border-[#38BDF8] hover:text-[#38BDF8]"
                      >
                        <QrCode className="h-3.5 w-3.5" /> Use QR Fallback Instead
                      </button>
                    </div>

                    {openAppNotice && (
                      <p className="mt-3 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-2 text-[11px] text-[#38BDF8]">
                        {openAppNotice}
                      </p>
                    )}

                    <ol className="mt-4 space-y-1.5 border-t border-white/10 pt-3 text-xs text-slate-300">
                      <li>1. Open WhatsApp on your phone → Settings → <strong className="text-white">Linked Devices</strong></li>
                      <li>2. Tap <strong className="text-white">Link a Device</strong> → tap <strong className="text-[#34D399]">Link with phone number instead</strong></li>
                      <li>3. Paste or enter the code above — status will switch to Connected automatically once the worker confirms.</li>
                    </ol>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-400">
                    Open WhatsApp → Linked Devices → Link a Device and scan the live QR below
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {qrActive || wa?.status === 'waiting_qr' || wa?.status === 'initializing' ? (
                      <button
                        type="button"
                        disabled={busy || (cooldownLeftSec > 0 && qrLeftSec > 0)}
                        onClick={() => void startConnect('qr')}
                        className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#10B981]/50 bg-[#10B981]/12 px-4 py-2 text-xs font-semibold text-[#34D399] transition-colors hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                        {busy ? 'Refreshing...' : cooldownLeftSec > 0 && qrLeftSec > 0 ? `Refresh (${cooldownLeftSec}s)` : 'Refresh QR code'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void startConnect('qr')}
                        className="neon-glow-btn inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#10B981] px-4 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                        {busy ? 'Connecting...' : 'Generate Live QR'}
                      </button>
                    )}

                    {isPendingHandshake && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleDisconnect}
                        className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-red-900/60 bg-red-950/30 px-3.5 py-2 text-xs font-semibold text-red-400 transition-colors hover:bg-red-950/60 disabled:opacity-50"
                      >
                        <Power className="h-3.5 w-3.5" /> Cancel
                      </button>
                    )}
                  </div>
                </div>

                {(wa?.status === 'initializing' || wa?.status === 'connecting') && !qrActive && (
                  <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-8 text-xs text-slate-400">
                    <Loader2 className="h-6 w-6 animate-spin text-[#34D399]" />
                    <span>Initializing WhatsApp session &amp; requesting live QR code...</span>
                  </div>
                )}

                {wa?.qrDataUrl && (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-[#10B981]/30 bg-[#0D121A]/85 p-5">
                    <div className={`rounded-xl bg-white p-3 shadow-lg ${!qrActive ? 'opacity-40 grayscale' : ''}`}>
                      <img src={wa.qrDataUrl} alt="WhatsApp Link QR Code" className="h-52 w-52" />
                    </div>
                    <p className={`font-mono text-xs tabular-nums ${qrActive ? 'text-slate-300' : 'font-semibold text-amber-300'}`}>
                      {qrLeftSec > 0
                        ? `Waiting for QR scan · expires in ${qrLeftSec}s`
                        : 'QR expired — tap Refresh QR code above or switch to Phone Pairing'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {wa?.status === 'error' && !busy && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleReconnect}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#0D121A] px-3.5 py-2 text-xs font-semibold text-white hover:border-[#10B981]"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Reconnect Existing Session
                </button>
              </div>
            )}

            {(error || wa?.lastError) && (
              <p className="rounded-xl border border-red-900/60 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-400">
                {error || wa?.lastError}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Lightweight Capability Registry (Honest Worker Support Matrix) */}
      <section className="glass-card rounded-2xl p-3.5 sm:p-5">
        <button
          type="button"
          onClick={() => setShowCapabilities((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <div>
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-[#38BDF8]" /> WhatsApp Feature Capability Registry
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Transparent support status for the connected external Baileys worker (no simulated features).
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-slate-200">
            {showCapabilities ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            {showCapabilities ? 'Hide' : 'Inspect'}
          </span>
        </button>

        {showCapabilities && (
          <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  { id: 'ALL', label: 'All Capabilities' },
                  { id: 'SUPPORTED', label: 'Supported' },
                  { id: 'PARTIALLY_SUPPORTED', label: 'Partially Supported' },
                  { id: 'UNSUPPORTED', label: 'Requires Worker Support' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCapFilter(f.id)}
                  className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                    capFilter === f.id
                      ? 'bg-[#10B981] font-semibold text-[#04120B]'
                      : 'border border-white/10 bg-[#0D121A]/80 text-slate-300 hover:border-white/25'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {filteredCaps.map((cap) => {
                const badge = formatCapabilityBadge(cap.support);
                return (
                  <div
                    key={cap.id}
                    className="rounded-xl border border-white/10 bg-[#0D121A]/75 p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[10px] uppercase text-slate-500">{cap.category}</span>
                        <p className="font-semibold text-white">{cap.feature}</p>
                      </div>
                      <span className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-400">{cap.notes}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Step-by-step Help Guide */}
      <div className="glass-card rounded-2xl p-3.5 text-sm text-slate-400 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 font-semibold text-white">
            <HelpCircle className="h-4 w-4 text-[#34D399]" /> Quick Linking Tips
          </p>
          <a
            href={WHATSAPP_HELP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-[#34D399] hover:underline"
          >
            <MessageCircle className="h-4 w-4" /> Need live help? (+254 746 100 508)
          </a>
        </div>
        <ol className="mt-3 grid gap-2.5 text-sm sm:grid-cols-3">
          <li>1. Enter your phone number and click Pair using code (or switch to QR scan).</li>
          <li>2. Tap OPEN WHATSAPP → Linked Devices → Link a Device → Link with phone number instead.</li>
          <li>3. Your Free Plan is active from signup and your bot stays online 24/7 even when your phone goes offline.</li>
        </ol>
      </div>
    </div>
  );
}
