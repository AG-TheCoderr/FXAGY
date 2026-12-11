/**
 * Tuned iPhone / iOS-style fluid spring presets for Motion (`motion/react`).
 * Strict GPU-compositor friendly physics (transform & opacity only).
 */
export const IOS_SPRING_PILL = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 36,
  mass: 0.72,
};

export const IOS_SPRING_SHEET = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.8,
};

export const IOS_SPRING_CARD = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 34,
  mass: 0.75,
};

export const IOS_VIEW_TRANSITION = {
  duration: 0.2,
  ease: [0.22, 1, 0.36, 1] as const,
};
