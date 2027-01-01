'use client';

// Microphone button that lives inside an input/textarea and streams browser-
// local Moonshine dictation into that field. Renders nothing when the browser
// lacks the required audio/worklet APIs.

import { useDictation } from '@/hooks/useDictation';

export interface MicButtonProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  maxLength?: number;
  label?: string;
  className?: string;
}

function StopGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" />
    </svg>
  );
}

function MicGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="3.5" width="6" height="10.5" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v2.5" />
      <path d="M8.5 20.5h7" />
    </svg>
  );
}

export function MicButton({ value, onChange, disabled = false, maxLength, label, className }: MicButtonProps) {
  const { phase, active, busy, error, backend, progress, notice, supported, toggle } = useDictation({
    value,
    onChange,
    disabled,
    maxLength,
  });

  if (!supported) return null;

  const working = phase === 'requesting' || phase === 'loading' || phase === 'finishing';
  let status = '';
  if (phase === 'requesting') status = notice || 'Microphone…';
  else if (phase === 'loading') {
    const pct = typeof progress === 'number' ? ` ${Math.round(progress * 100)}%` : '';
    status = `${notice || 'Loading Moonshine…'}${pct}`;
  } else if (phase === 'listening') {
    status = `Listening${backend === 'webgpu' ? ' · WebGPU' : backend === 'wasm' ? ' · CPU' : ''}`;
  } else if (phase === 'finishing') status = 'Transcribing…';
  else if (phase === 'error') status = error || 'Voice input failed';

  const showStatus = phase !== 'idle' && Boolean(status);
  const tip = phase === 'error' ? 'Retry voice input' : active ? 'Stop dictation' : 'Dictate with your voice';

  return (
    <span
      className={`stt-mic-wrap${active ? ' is-active' : ''}${phase === 'error' ? ' is-error' : ''}${busy ? ' is-busy' : ''}${className ? ` ${className}` : ''}`}
    >
      <button
        type="button"
        className="stt-mic"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          toggle();
        }}
        onMouseDown={(event) => event.preventDefault()}
        disabled={Boolean(disabled) || phase === 'finishing'}
        aria-label={label ?? tip}
        aria-pressed={active}
        title={tip}
      >
        {working ? <span className="stt-mic-spinner" aria-hidden="true" /> : active ? <StopGlyph /> : <MicGlyph />}
      </button>
      {showStatus ? (
        <span className={`stt-mic-status${phase === 'error' ? ' is-error' : ''}`} role={phase === 'error' ? 'alert' : 'status'}>
          {status}
        </span>
      ) : null}
    </span>
  );
}
