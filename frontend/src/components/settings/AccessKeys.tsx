import { useCallback, useEffect, useState } from 'react';

import { api, ApiError } from '../../services/api';
import type { AccessKey } from '../../types';
import { Copyable } from './RemoteAccess';
import { colors, styles } from './settings-styles';

interface AccessKeysProps {
  /** Whether the settings are in front. Keys can be made elsewhere meanwhile. */
  isActive: boolean;
}

/**
 * The keys that your other devices need to reach Adjutant through Tailscale. This computer needs
 * none, and only this computer may make and revoke them, so elsewhere the list isn't shown.
 */
export function AccessKeys({ isActive }: AccessKeysProps) {
  const [keys, setKeys] = useState<AccessKey[] | null>(null);
  const [isElsewhere, setIsElsewhere] = useState(false);
  const [name, setName] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const fail = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 403) setIsElsewhere(true);
    else setProblem(err instanceof Error ? err.message : 'Adjutant does not answer.');
  }, []);

  const load = useCallback(async () => {
    await api.keys.list().then(setKeys, fail);
  }, [fail]);

  useEffect(() => {
    if (isActive) void load();
  }, [isActive, load]);

  const make = async () => {
    setIsBusy(true);
    setProblem(null);
    try {
      const made = await api.keys.create(name.trim());
      setNewKey(made.key);
      setName('');
      await load();
    } catch (err) {
      fail(err);
    }
    setIsBusy(false);
  };

  const revoke = async ({ id, label }: AccessKey) => {
    if (!window.confirm(`Revoke ${label ?? id}? Devices that use it can no longer reach Adjutant.`)) return;
    setProblem(null);
    await api.keys.revoke(id).catch(fail);
    await load();
  };

  return (
    <section style={styles.section}>
      <h2 style={styles.sectionTitle}>ACCESS KEYS</h2>

      {isElsewhere ? (
        <p style={styles.explanation}>
          You came in with an access key. Keys are made and revoked on the computer where Adjutant runs.
        </p>
      ) : (
        <>
          <p style={styles.explanation}>
            Your other devices need a key to reach Adjutant through Tailscale. This computer needs none.
          </p>

          {keys?.length === 0 && (
            <p style={styles.explanation}>There are no keys yet, so no other device can reach Adjutant.</p>
          )}
          {keys?.map((key) => (
            <div key={key.id} style={styles.field}>
              <span style={{ color: colors.primary }}>{key.label ?? '(no name)'}</span>
              <span style={{ color: colors.primaryDim }}>
                {key.id} · {key.createdAt.slice(0, 10)}
              </span>
              <button
                type="button"
                style={{ ...styles.copyButton, marginLeft: 'auto' }}
                onClick={() => { void revoke(key); }}
                aria-label={`Revoke ${key.label ?? key.id}`}
              >
                REVOKE
              </button>
            </div>
          ))}

          {newKey ? (
            <>
              <h3 style={styles.subtitle}>NEW KEY</h3>
              <Copyable text={newKey} />
              <p style={styles.explanation}>
                It is only shown now, so copy it. Enter it in the iPhone app (Settings, Adjutant Servers,
                Manage, Edit), or in a browser on another device when the page at your Tailscale address
                asks for it.
              </p>
              <button type="button" style={styles.copyButton} onClick={() => { setNewKey(null); }}>
                DONE
              </button>
            </>
          ) : (
            <div style={{ ...styles.field, marginTop: '0.75rem' }}>
              <input
                type="text"
                value={name}
                onChange={(e) => { setName(e.target.value); }}
                onKeyDown={(e) => { if (e.key === 'Enter') void make(); }}
                placeholder="What is it for? Phone, laptop…"
                aria-label="Name of the new key"
                maxLength={80}
                style={styles.apiKeyInput}
              />
              <button
                type="button"
                style={{ ...styles.copyButton, opacity: isBusy ? 0.5 : 1 }}
                onClick={() => { void make(); }}
                disabled={isBusy}
              >
                MAKE KEY
              </button>
            </div>
          )}
        </>
      )}

      {problem && <p role="alert" style={styles.errorHint}>{problem}</p>}
    </section>
  );
}
