import type { CSSProperties } from 'react';

export const colors = {
  primary: 'var(--crt-phosphor)',
  primaryDim: 'var(--crt-phosphor-dim)',
  primaryGlow: 'var(--crt-phosphor-glow)',
  background: 'var(--theme-bg-screen)',
  amber: 'var(--crt-amber)',
  red: '#FF4444',
} as const;

export const styles = {
  container: {
    padding: '0.75rem',
    fontFamily: '"Share Tech Mono", "Courier New", monospace',
    color: colors.primary,
    maxWidth: '100%',
    boxSizing: 'border-box',
    height: '100%',
    overflowY: 'auto',
  } as CSSProperties,

  section: {
    marginBottom: '1.5rem',
    padding: '0.75rem',
    border: `1px solid ${colors.primaryDim}`,
    borderRadius: '2px',
  },

  sectionTitle: {
    fontSize: '1rem',
    letterSpacing: '0.2em',
    marginTop: 0,
    marginBottom: '1rem',
    paddingBottom: '0.5rem',
    borderBottom: `1px solid ${colors.primaryDim}`,
  },

  subtitle: {
    color: colors.primaryDim,
    fontSize: '0.85rem',
    fontWeight: 'normal',
    letterSpacing: '0.1em',
    margin: '1.5rem 0 0.75rem',
  },

  explanation: {
    fontSize: '0.8rem',
    lineHeight: 1.5,
    maxWidth: '75ch',
    margin: 0,
  },

  field: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '1rem',
    marginBottom: '0.75rem',
  },

  label: {
    color: colors.primaryDim,
    minWidth: '120px',
    letterSpacing: '0.1em',
  },

  urlField: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '0.5rem',
    padding: '0.5rem',
    background: colors.background,
    border: `1px solid ${colors.primaryDim}`,
    borderRadius: '2px',
    margin: '0.75rem 0',
    boxSizing: 'border-box',
  } as CSSProperties,

  urlTextInner: {
    fontSize: '0.8rem',
    wordBreak: 'break-all',
    flex: 1,
    minWidth: 0,
    lineHeight: 1.4,
  } as CSSProperties,

  coffeeButton: {
    position: 'absolute',
    bottom: '12px',
    left: '12px',
    background: 'transparent',
    border: 'none',
    color: colors.primary,
    cursor: 'pointer',
    opacity: 0.6,
    transition: 'all 0.2s',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '8px',
    zIndex: 5,
    filter: `drop-shadow(0 0 2px ${colors.primaryGlow})`,
  } as CSSProperties,

  iconButton: {
    padding: '0.5rem',
    background: 'transparent',
    border: 'none',
    color: colors.primary,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'color 0.1s',
    flexShrink: 0,
    minWidth: '44px',
    minHeight: '44px',
  } as CSSProperties,

  copyButton: {
    padding: '0.5rem 1rem',
    background: 'transparent',
    border: `1px solid ${colors.primaryDim}`,
    borderRadius: '2px',
    color: colors.primary,
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: '0.75rem',
    letterSpacing: '0.1em',
    transition: 'all 0.1s',
    whiteSpace: 'nowrap',
  } as CSSProperties,

  apiKeyInput: {
    flex: 1,
    padding: '0.5rem',
    background: colors.background,
    border: `1px solid ${colors.primaryDim}`,
    borderRadius: '2px',
    color: colors.primary,
    fontFamily: 'inherit',
    fontSize: '0.85rem',
    outline: 'none',
  } as CSSProperties,

  hint: {
    fontSize: '0.75rem',
    color: colors.primaryDim,
    marginTop: '1rem',
    marginBottom: 0,
    fontStyle: 'italic',
  },

  link: {
    color: colors.primary,
  },

  errorHint: {
    fontSize: '0.75rem',
    color: colors.red,
    marginTop: '1rem',
    marginBottom: 0,
    fontStyle: 'italic',
  },

  priorityGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
    gap: '10px',
    marginBottom: '0.5rem',
  },

  priorityCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '8px',
    border: '1px solid',
    borderRadius: '4px',
    cursor: 'pointer',
    transition: 'all 0.2s ease',
    background: 'transparent',
    textAlign: 'left',
  } as CSSProperties,

  priorityLabel: {
    fontSize: '0.8rem',
    fontWeight: 'bold',
    letterSpacing: '0.1em',
  },

  priorityDesc: {
    fontSize: '0.65rem',
    color: colors.primaryDim,
    lineHeight: 1.3,
  },

  themeGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
    gap: '12px',
  },

  themeCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '8px',
    border: '1px solid',
    borderRadius: '4px',
    cursor: 'pointer',
    transition: 'all 0.2s ease',
    background: 'transparent',
    textAlign: 'left',
  } as CSSProperties,

  themePreviewWindow: {
    width: '100%',
    height: '48px',
    borderRadius: '3px',
    border: '1px solid',
    padding: '6px 8px',
    overflow: 'hidden',
    position: 'relative',
  } as CSSProperties,

  themeLabel: {
    fontSize: '0.8rem',
    fontWeight: 'bold',
    letterSpacing: '0.05em',
  },

  qrOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: 'rgba(0, 0, 0, 0.9)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  } as CSSProperties,

  qrModal: {
    background: colors.background,
    border: `2px solid ${colors.primary}`,
    borderRadius: '4px',
    padding: '1.5rem',
    margin: '1rem',
    maxWidth: '90vw',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '1rem',
    boxShadow: `0 0 30px ${colors.primaryGlow}`,
  } as CSSProperties,

  qrTitle: {
    margin: 0,
    fontSize: '1.2rem',
    letterSpacing: '0.2em',
    color: colors.primary,
    textShadow: `0 0 10px ${colors.primaryGlow}`,
  },

  qrContainer: {
    padding: '1rem',
    background: colors.background,
    border: `1px solid ${colors.primaryDim}`,
    borderRadius: '4px',
  },

  qrUrl: {
    fontSize: '0.8rem',
    color: colors.primaryDim,
    wordBreak: 'break-all',
    textAlign: 'center',
    maxWidth: '280px',
  } as CSSProperties,

  qrCloseButton: {
    padding: '0.75rem 2rem',
    background: 'transparent',
    border: `1px solid ${colors.primary}`,
    borderRadius: '2px',
    color: colors.primary,
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: '0.85rem',
    letterSpacing: '0.15em',
    transition: 'all 0.1s',
    minHeight: '44px',
  } as CSSProperties,

} satisfies Record<string, CSSProperties>;
