import React from 'react';
import { motion } from 'motion/react';
import type { EmotionalTone } from '../types/companion';

interface ResonanceOrbProps {
  emotion: EmotionalTone;
  isThinking: boolean;
  isSpeaking: boolean;
  isListening: boolean;
}

const EMOTION_COLOR: Record<EmotionalTone, { ring: string; core: string; label: string }> = {
  warm: { ring: '#E5A93C', core: '#F3D08A', label: 'Warm & Present' },
  empathetic: { ring: '#60A5FA', core: '#BFDBFE', label: 'Deeply Listening' },
  joyful: { ring: '#34D399', core: '#A7F3D0', label: 'Celebrating With You' },
  encouraging: { ring: '#F59E0B', core: '#FDE68A', label: 'Standing By You' },
  playful: { ring: '#FB923C', core: '#FED7AA', label: 'Lighthearted' },
  focused: { ring: '#A78BFA', core: '#DDD6FE', label: 'Study Focus' },
  angry: { ring: '#EF4444', core: '#FCA5A5', label: 'Fierce & Angry' },
};

export const ResonanceOrb: React.FC<ResonanceOrbProps> = ({
  emotion,
  isThinking,
  isSpeaking,
  isListening,
}) => {
  const palette = EMOTION_COLOR[emotion] ?? EMOTION_COLOR.warm;
  const activeScale = isSpeaking ? 1.12 : isListening ? 1.08 : isThinking ? 1.05 : 1;

  return (
    <div
      className="relative flex h-12 w-12 shrink-0 items-center justify-center"
      aria-label={`Sovu presence: ${palette.label}`}
    >
      <motion.div
        animate={{
          scale: isSpeaking || isListening ? [1, 1.24, 1] : isThinking ? [1, 1.14, 1] : 1,
          opacity: isSpeaking || isListening ? [0.45, 0.15, 0.45] : 0.25,
        }}
        transition={{
          duration: isSpeaking ? 1.2 : 2.2,
          repeat: isSpeaking || isListening || isThinking ? Infinity : 0,
          ease: 'easeInOut',
        }}
        className="absolute inset-0 rounded-full border"
        style={{ borderColor: palette.ring }}
      />
      <motion.div
        animate={{ scale: activeScale }}
        transition={{ duration: 0.25 }}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border bg-[var(--sovu-surface)]"
        style={{ borderColor: `${palette.ring}88` }}
      >
        <svg viewBox="0 0 36 36" className="h-7 w-7" aria-hidden="true">
          <circle
            cx="18"
            cy="18"
            r="14"
            fill="none"
            stroke={palette.ring}
            strokeOpacity="0.35"
            strokeWidth="1.2"
            strokeDasharray="4 3"
          />
          <circle
            cx="18"
            cy="18"
            r="9"
            fill="none"
            stroke={palette.ring}
            strokeOpacity="0.75"
            strokeWidth="1.5"
          />
          <circle cx="18" cy="18" r="3.6" fill={palette.core} />
        </svg>
      </motion.div>
    </div>
  );
};
