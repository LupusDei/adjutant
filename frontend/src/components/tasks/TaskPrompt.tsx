import { useRef, useState, type ReactNode, type SyntheticEvent } from 'react';

export interface TaskPromptProps {
  /** What the line is for. Doubles as the placeholder and the accessible name. */
  label: string;
  /** Resolves once the task exists. Rejecting keeps the draft and shows the reason. */
  onSubmit: (title: string) => Promise<unknown>;
  /** Extra controls between the text and the button. */
  children?: ReactNode;
}

/** A terminal prompt line: type a title, press Enter, and the task exists. */
export function TaskPrompt({ label, onSubmit, children }: TaskPromptProps) {
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || saving) return;

    setSaving(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setTitle('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
      inputRef.current?.focus();
    }
  };

  return (
    <>
      <form className="task-prompt" onSubmit={(event) => { void submit(event); }}>
        <input
          ref={inputRef}
          className="task-prompt-input"
          aria-label={label}
          placeholder={label}
          value={title}
          readOnly={saving}
          onChange={(event) => { setTitle(event.target.value); }}
        />
        {children}
        <button type="submit" className="task-button" disabled={saving || !title.trim()}>Add</button>
      </form>
      {error !== null && <p className="task-error" role="alert">{error}</p>}
    </>
  );
}
