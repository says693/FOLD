import { useEffect, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';

import { isSpeechSupported, speakText, stopSpeaking } from '@/lib/speech';

interface SpeakButtonProps {
  text: string;
  label?: string;
  clozeMasked?: boolean;
  className?: string;
}

const SPEECH_RATES = [1, 0.85, 1.25] as const;

export function SpeakButton(props: SpeakButtonProps) {
  if (!isSpeechSupported() || !props.text.trim()) return null;
  return <SpeechControls {...props} />;
}

function SpeechControls({ text, label = '朗读', clozeMasked = false, className = '' }: SpeakButtonProps) {
  const [speaking, setSpeaking] = useState(false);
  const [rateIndex, setRateIndex] = useState(0);
  const rate = SPEECH_RATES[rateIndex];

  useEffect(() => {
    setSpeaking(false);
    return () => stopSpeaking();
  }, [text, clozeMasked]);

  function toggleSpeech() {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    speakText(text, {
      rate,
      clozeMasked,
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  }

  function cycleRate() {
    stopSpeaking();
    setSpeaking(false);
    setRateIndex((current) => (current + 1) % SPEECH_RATES.length);
  }

  return (
    <span className="speak-controls">
      <button
        type="button"
        className={`speak-btn${speaking ? ' speaking' : ''}${className ? ` ${className}` : ''}`}
        aria-label={speaking ? `停止${label}` : label}
        aria-pressed={speaking}
        onClick={toggleSpeech}
      >
        {speaking ? <Square size={13} aria-hidden="true" /> : <Volume2 size={13} aria-hidden="true" />}
        <span>{speaking ? '停止朗读' : label}</span>
      </button>
      <button
        type="button"
        className="speak-rate-btn"
        aria-label={`切换朗读语速，当前 ${rate} 倍速`}
        title="切换语速：1 → 0.85 → 1.25 倍速"
        onClick={cycleRate}
      >
        {rate}×
      </button>
    </span>
  );
}
