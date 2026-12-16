import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { QRCodeSVG } from 'qrcode.react';

import { api } from '../../services/api';
import type { RemoteAddresses } from '../../types';
import { styles } from './settings-styles';

interface RemoteAccessProps {
  isDark: boolean;
  /** Whether the settings are in front. The addresses can change while they aren't. */
  isActive: boolean;
}

/** Where Adjutant can be reached from elsewhere: by your own devices, and by everybody. */
export function RemoteAccess({ isDark, isActive }: RemoteAccessProps) {
  const [addresses, setAddresses] = useState<RemoteAddresses | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [showsCode, setShowsCode] = useState(false);

  /** Asks for the addresses, after changing something if there is something to change. */
  const update = useCallback(async (change?: () => Promise<void>) => {
    const fail = (err: unknown) => { setProblem(err instanceof Error ? err.message : 'Adjutant does not answer.'); };
    setIsBusy(true);
    setProblem(null);
    await change?.().catch(fail);
    await api.tunnel.status().then(setAddresses, fail);
    setIsBusy(false);
  }, []);

  useEffect(() => {
    if (isActive) void update();
  }, [isActive, update]);

  const { state, devicesUrl, devicesViaGate, gatePort, publicUrl, startedHere } = addresses ?? {};
  // Tailscale leads to the gate, which asks your other devices for an access key.
  const serveCommand = `tailscale serve --bg --https=8443 http://127.0.0.1:${gatePort ?? 4203}`;
  const error = problem ?? addresses?.error;
  const isWaiting = isBusy || state === 'starting';

  return (
    <section style={styles.section}>
      <h2 style={styles.sectionTitle}>REMOTE ACCESS</h2>

      {!addresses && !error && <p style={styles.explanation}>Checking…</p>}

      {addresses && (
        <>
          <h3 style={styles.subtitle}>YOUR DEVICES</h3>
          {devicesUrl ? (
            <>
              <Copyable text={devicesUrl}>
                <button type="button" style={styles.iconButton} onClick={() => { setShowsCode(true); }} title="Show QR code">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm13-2h3v3h-3v-3zm-3 3h3v3h-3v-3zm3 3h3v3h-3v-3zm-3 3h3v3h-3v-3zm3 0h3v3h-3v-3z"/>
                  </svg>
                </button>
              </Copyable>
              <p style={styles.explanation}>
                Open this on your phone, or enter it in the iPhone app, with an access key from below.
                Only the devices in your Tailscale network can reach it.
              </p>
              {devicesViaGate === false && (
                <>
                  <p role="alert" style={styles.errorHint}>
                    Tailscale still leads straight to the web app, without asking for a key. Run this here
                    to put the gate in between:
                  </p>
                  <Copyable text={serveCommand} />
                </>
              )}
            </>
          ) : (
            <>
              <p style={styles.explanation}>
                To use Adjutant on your phone, install{' '}
                <a href="https://tailscale.com/download" target="_blank" rel="noopener noreferrer" style={styles.link}>
                  Tailscale
                </a>{' '}
                there and on this computer. Then run this here:
              </p>
              <Copyable text={serveCommand} />
            </>
          )}

          <h3 style={styles.subtitle}>PUBLISHED PAGES</h3>
          {publicUrl && <Copyable text={publicUrl} />}
          <p style={styles.explanation}>
            {publicUrl
              ? 'Anybody who has a link can open the proposals and artifacts you have published. Nothing else can be reached at this address.'
              : 'So far, links to published proposals and artifacts only work for you. With a public address, anybody who has a link can open them, but nothing else. This needs ngrok.'}
          </p>
          {(!publicUrl || startedHere) && (
            <button
              type="button"
              style={{ ...styles.copyButton, marginTop: '0.75rem', opacity: isWaiting ? 0.5 : 1 }}
              onClick={() => { void update(() => (publicUrl ? api.tunnel.close() : api.tunnel.open())); }}
              disabled={isWaiting}
            >
              {isWaiting ? 'ONE MOMENT…' : publicUrl ? 'CLOSE' : 'OPEN'}
            </button>
          )}
        </>
      )}

      {error && <p role="alert" style={styles.errorHint}>{error}</p>}

      {showsCode && devicesUrl && (
        <div style={styles.qrOverlay} onClick={() => { setShowsCode(false); }}>
          <div
            role="dialog"
            aria-label="QR code for your phone"
            style={styles.qrModal}
            onClick={(e) => { e.stopPropagation(); }}
          >
            <h3 style={styles.qrTitle}>SCAN WITH YOUR PHONE</h3>
            <div style={styles.qrContainer}>
              <QRCodeSVG
                value={devicesUrl}
                size={256}
                bgColor={isDark ? '#0A0A0A' : '#FFFFFF'}
                fgColor={isDark ? '#20C20E' : '#1C1C1E'}
                level="M"
              />
            </div>
            <code style={styles.qrUrl}>{devicesUrl}</code>
            <button type="button" style={styles.qrCloseButton} onClick={() => { setShowsCode(false); }}>
              CLOSE
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** A text with a button that copies it, and perhaps others in front of that. */
export function Copyable({ text, children }: { text: string; children?: ReactNode }) {
  const [isCopied, setIsCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setIsCopied(true);
    setTimeout(() => { setIsCopied(false); }, 2000);
  };

  return (
    <div style={styles.urlField}>
      <code style={styles.urlTextInner}>{text}</code>
      {children}
      <button type="button" style={styles.iconButton} onClick={() => { void copy(); }} title={isCopied ? 'Copied' : 'Copy'}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          {isCopied ? (
            <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z"/>
          ) : (
            <path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/>
          )}
        </svg>
      </button>
    </div>
  );
}
