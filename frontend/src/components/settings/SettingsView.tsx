import { useState, useCallback, type CSSProperties } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ThemeId, THEME_CONFIGS } from '../../App';
import { NotificationSettings, VoiceConfigPanel } from '../voice';
import { setApiKey, clearApiKey, hasApiKey } from '../../services/api';
import { useCommunication } from '../../contexts/CommunicationContext';
import type { CommunicationPriority } from '../../types';
import { RemoteAccess } from './RemoteAccess';
import { colors, styles } from './settings-styles';

interface ThemeOption {
  id: ThemeId;
  label: string;
  color: string;
  description: string;
  previewBg: string;
  previewText: string;
  crtEffects: boolean;
}

const THEMES: ThemeOption[] = [
  {
    id: 'starcraft', label: 'STARCRAFT', color: '#00FFD5',
    description: 'Sci-fi electric',
    previewBg: '#04041A', previewText: '#00FFD5', crtEffects: true,
  },
  {
    id: 'pipboy', label: 'PIP-BOY', color: '#20C20E',
    description: 'Retro CRT terminal',
    previewBg: '#020502', previewText: '#20C20E', crtEffects: true,
  },
  {
    id: 'document', label: 'DOCUMENT', color: '#111111',
    description: 'Clean & professional',
    previewBg: '#FAFAF8', previewText: '#111111', crtEffects: false,
  },
  {
    id: 'friendly', label: 'FRIENDLY', color: '#5856D6',
    description: 'Playful & colorful',
    previewBg: '#F8F7F6', previewText: '#5856D6', crtEffects: false,
  },
  {
    id: 'glass', label: 'DARK MODE', color: '#E8E8EC',
    description: 'Dark liquid glass',
    previewBg: '#0C0C0E', previewText: '#E8E8EC', crtEffects: false,
  },
];

interface PriorityOption {
  id: CommunicationPriority;
  label: string;
  description: string;
  indicator: string;
}

const PRIORITIES: PriorityOption[] = [
  {
    id: 'real-time',
    label: 'REAL-TIME',
    description: 'WebSocket + SSE. Best for active use and chat.',
    indicator: '◉ WS',
  },
  {
    id: 'efficient',
    label: 'EFFICIENT',
    description: 'SSE only. Lower battery, good for monitoring.',
    indicator: '◎ SSE',
  },
  {
    id: 'polling-only',
    label: 'POLLING',
    description: 'HTTP polling only. For restricted networks.',
    indicator: '○ HTTP',
  },
];

interface SettingsViewProps {
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  isActive: boolean;
}

/**
 * Settings view component.
 * Displays system settings and how Adjutant can be reached from elsewhere.
 */
export function SettingsView({ theme, setTheme, isActive }: SettingsViewProps) {
  const [showCoffeeQR, setShowCoffeeQR] = useState(false);

  // API Key state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiKeyStatus, setApiKeyStatus] = useState<'none' | 'configured' | 'saved'>(() =>
    hasApiKey() ? 'configured' : 'none'
  );

  // Communication priority
  const { priority: commPriority, setPriority: setCommPriority, connectionStatus } = useCommunication();

  const handleSaveApiKey = useCallback(() => {
    if (apiKeyInput.trim()) {
      setApiKey(apiKeyInput.trim());
      setApiKeyStatus('saved');
      setApiKeyInput('');
      setTimeout(() => { setApiKeyStatus('configured'); }, 2000);
    }
  }, [apiKeyInput]);

  const handleClearApiKey = useCallback(() => {
    clearApiKey();
    setApiKeyStatus('none');
    setApiKeyInput('');
  }, []);

  return (
    <div style={{ position: 'relative', height: '100%', width: '100%', overflow: 'hidden' }}>
      <div style={styles.container}>
        <RemoteAccess isDark={THEME_CONFIGS[theme].darkMode} isActive={isActive} />

        <section style={styles.section}>
          <h2 style={styles.sectionTitle}>API AUTHENTICATION</h2>

          <div style={styles.field}>
            <span style={styles.label}>STATUS:</span>
            <span style={{
              color: apiKeyStatus === 'none' ? colors.primaryDim :
                     apiKeyStatus === 'saved' ? colors.amber : colors.primary,
              textShadow: apiKeyStatus !== 'none' ? `0 0 8px ${apiKeyStatus === 'saved' ? colors.amber : colors.primary}` : 'none',
            }}>
              {apiKeyStatus === 'none' ? '○ NOT CONFIGURED' :
               apiKeyStatus === 'saved' ? '✓ SAVED' : '● CONFIGURED'}
            </span>
          </div>

          {apiKeyStatus === 'none' ? (
            <>
              <div style={styles.field}>
                <span style={styles.label}>API KEY:</span>
                <div style={{ display: 'flex', gap: '0.5rem', flex: 1 }}>
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => { setApiKeyInput(e.target.value); }}
                    placeholder="Enter API key..."
                    style={styles.apiKeyInput}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSaveApiKey(); }}
                  />
                  <button
                    type="button"
                    style={{
                      ...styles.copyButton,
                      opacity: apiKeyInput.trim() ? 1 : 0.5,
                    }}
                    onClick={handleSaveApiKey}
                    disabled={!apiKeyInput.trim()}
                  >
                    SAVE
                  </button>
                </div>
              </div>
              <p style={styles.hint}>
                Enter the API key generated by the backend to enable authenticated access.
              </p>
            </>
          ) : (
            <>
              <div style={styles.field}>
                <span style={styles.label}>KEY:</span>
                <span style={{ color: colors.primary }}>••••••••••••</span>
                <button
                  type="button"
                  style={{ ...styles.copyButton, marginLeft: 'auto' }}
                  onClick={handleClearApiKey}
                >
                  SIGN OUT
                </button>
              </div>
              <p style={styles.hint}>
                API key is stored on this device and shared by every window. It will be
                sent with all API requests. SIGN OUT clears it everywhere.
              </p>
            </>
          )}
        </section>

        <section style={styles.section}>
          <h2 style={styles.sectionTitle}>COMMUNICATION</h2>

          <div style={styles.field}>
            <span style={styles.label}>PRIORITY:</span>
            <span style={{
              color: connectionStatus === 'websocket' ? '#20C20E' :
                     connectionStatus === 'sse' ? colors.amber :
                     colors.primaryDim,
              textShadow: connectionStatus === 'websocket' ? '0 0 8px #20C20E' :
                          connectionStatus === 'sse' ? `0 0 8px ${colors.amber}` :
                          'none',
            }}>
              {connectionStatus === 'websocket' ? '◉ WS' :
               connectionStatus === 'sse' ? '◎ SSE' :
               connectionStatus === 'reconnecting' ? '⚠ RECONNECTING' :
               '○ HTTP'}
            </span>
          </div>

          <div style={styles.priorityGrid}>
            {PRIORITIES.map((p) => {
              const isSelected = commPriority === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  style={{
                    ...styles.priorityCard,
                    borderColor: isSelected ? 'var(--crt-phosphor)' : 'var(--crt-phosphor-dim)',
                    borderWidth: isSelected ? '2px' : '1px',
                    padding: isSelected ? '7px' : '8px',
                    boxShadow: isSelected ? '0 0 8px var(--crt-phosphor-glow)' : 'none',
                  }}
                  onClick={() => { setCommPriority(p.id); }}
                >
                  <span style={{
                    ...styles.priorityLabel,
                    color: isSelected ? 'var(--crt-phosphor)' : 'var(--crt-phosphor-dim)',
                  }}>
                    {p.label}
                  </span>
                  <span style={styles.priorityDesc}>{p.description}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section style={styles.section}>
          <h2 style={styles.sectionTitle}>SYSTEM THEME</h2>
          <div style={styles.themeGrid}>
            {THEMES.map((t) => {
              const isActive = theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  style={{
                    ...styles.themeCard,
                    borderColor: isActive ? 'var(--crt-phosphor)' : 'var(--crt-phosphor-dim)',
                    borderWidth: isActive ? '2px' : '1px',
                    boxShadow: isActive && THEME_CONFIGS[theme].crtEffects
                      ? '0 0 12px var(--crt-phosphor-glow)'
                      : isActive ? `0 0 0 2px ${t.color}33` : 'none',
                  }}
                  onClick={() => { setTheme(t.id); }}
                >
                  {/* Mini preview window */}
                  <div style={{
                    ...styles.themePreviewWindow,
                    backgroundColor: t.previewBg,
                    borderColor: t.crtEffects ? `${t.color}44` : t.id === 'glass' ? 'rgba(255,255,255,0.12)' : '#D4D4D4',
                  }}>
                    {/* Scanline overlay for CRT themes */}
                    {t.crtEffects && (
                      <div style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'repeating-linear-gradient(0deg, transparent 0px, transparent 1px, rgba(0,0,0,0.15) 1px, rgba(0,0,0,0.15) 2px)',
                        pointerEvents: 'none',
                        borderRadius: '3px',
                      } as CSSProperties} />
                    )}
                    {/* Preview text lines */}
                    <div style={{ color: t.previewText, fontSize: '0.55rem', fontFamily: t.crtEffects ? 'monospace' : 'sans-serif', lineHeight: 1.4, position: 'relative', zIndex: 1 }}>
                      <div style={{ fontWeight: 'bold', textTransform: t.crtEffects ? 'uppercase' : 'none', letterSpacing: t.crtEffects ? '0.1em' : 'normal' }}>
                        {t.id === 'pipboy' && '> SYSTEM READY_'}
                        {t.id === 'document' && 'Adjutant'}
                        {t.id === 'starcraft' && '// NEXUS ONLINE'}
                        {t.id === 'friendly' && 'Hello!'}
                        {t.id === 'glass' && 'Adjutant'}
                      </div>
                      <div style={{ opacity: 0.5, marginTop: '2px' }}>
                        {t.id === 'pipboy' && 'ADJUTANT v52.5'}
                        {t.id === 'document' && 'Clean interface'}
                        {t.id === 'starcraft' && 'TEAL PROTOCOL'}
                        {t.id === 'friendly' && 'Colorful & fun'}
                        {t.id === 'glass' && 'Liquid glass'}
                      </div>
                    </div>
                  </div>
                  {/* Label + description */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{
                      ...styles.themeLabel,
                      color: isActive ? 'var(--crt-phosphor)' : 'var(--crt-phosphor-dim)',
                    }}>
                      {t.label}
                    </span>
                    <span style={{ fontSize: '0.6rem', color: 'var(--crt-phosphor-dim)', opacity: 0.7 }}>
                      {t.description}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* T052: Voice Settings Section */}
        <section style={styles.section}>
          <h2 style={styles.sectionTitle}>AUDIO SETTINGS</h2>
          <NotificationSettings />
        </section>

        <section style={styles.section}>
          <h2 style={styles.sectionTitle}>VOICE CONFIGURATION</h2>
          <VoiceConfigPanel />
        </section>
      </div>

      <button
        type="button"
        style={styles.coffeeButton}
        onClick={() => { setShowCoffeeQR(true); }}
        title="Fuel the Developer"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8h1a4 4 0 0 1 0 8h-1"></path>
          <path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"></path>
          <line x1="6" y1="1" x2="6" y2="4"></line>
          <line x1="10" y1="1" x2="10" y2="4"></line>
          <line x1="14" y1="1" x2="14" y2="4"></line>
        </svg>
      </button>

      {showCoffeeQR && (
        <div style={styles.qrOverlay} onClick={() => { setShowCoffeeQR(false); }}>
          <div style={styles.qrModal} onClick={(e) => { e.stopPropagation(); }}>
            <h3 style={{ ...styles.qrTitle, fontSize: '1.8rem' }}>WITNESS THE CAFFEINE</h3>
            <div style={styles.qrContainer}>
              <QRCodeSVG
                value="https://buymeacoffee.com/wsaults"
                size={280}
                bgColor={THEME_CONFIGS[theme].darkMode ? '#0A0A0A' : '#FFFFFF'}
                fgColor={THEME_CONFIGS[theme].darkMode ? '#20C20E' : '#1C1C1E'}
                level="M"
              />
            </div>
            <code style={{ ...styles.qrUrl, fontSize: '1.1rem', maxWidth: '320px' }}>buymeacoffee.com/wsaults</code>
            <p style={{ ...styles.hint, fontSize: '1rem', textAlign: 'center', marginTop: '0.5rem', fontStyle: 'italic', color: colors.primary }}>
              "FUEL FOR THE GREAT JOURNEY"
            </p>
            <button
              type="button"
              style={{ ...styles.qrCloseButton, fontSize: '1.2rem', padding: '1rem 3rem' }}
              onClick={() => { setShowCoffeeQR(false); }}
            >
              VALHALLA!
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default SettingsView;
