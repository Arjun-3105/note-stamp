'use client';

import { useVoice } from '@/hooks/useVoice';
import { Mic, Volume2 } from 'lucide-react';

export interface VoiceButtonProps {
  onTranscript: (transcript: string) => void;
  /** If true, auto-speak assistant responses (TTS mode) */
  responseToSpeak?: string | null;
  disabled?: boolean;
}

export function VoiceButton({ onTranscript, responseToSpeak, disabled = false }: VoiceButtonProps) {
  const { isListening, isSpeaking, isSupported, startListening, stopListening, speak, stopSpeaking } =
    useVoice();

  // Auto-speak when a new response arrives and user is in voice mode
  const prevResponseRef = { current: null as string | null };
  if (responseToSpeak && responseToSpeak !== prevResponseRef.current) {
    prevResponseRef.current = responseToSpeak;
    if (!isListening) {
      speak(responseToSpeak);
    }
  }

  if (!isSupported) return null;

  const handleToggle = () => {
    if (isSpeaking) {
      stopSpeaking();
      return;
    }
    if (isListening) {
      stopListening();
    } else {
      startListening(onTranscript);
    }
  };

  const label = isSpeaking ? 'Speaking' : isListening ? 'Listening…' : 'Voice';
  const Icon = isSpeaking ? Volume2 : Mic;
  const color = isSpeaking
    ? 'bg-accent-soft text-accent-fg border-transparent hover:bg-accent/20'
    : isListening
    ? 'bg-danger-soft text-danger border-danger/25 hover:bg-danger/20'
    : 'btn-secondary';

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={disabled && !isListening && !isSpeaking}
      title={isListening ? 'Stop listening' : isSpeaking ? 'Stop speaking' : 'Start voice input'}
      className={`btn ${color} select-none`}
    >
      <Icon strokeWidth={1.75} />
      {label}
    </button>
  );
}
