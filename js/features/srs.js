// Spaced repetition for the word vault, in the SM 2 family.
// Ease starts at 2.5. Again comes back in 10 minutes. A word is learned once its interval reaches 21 days.
export const LEARNED_DAYS = 21;
const TEN_MIN = 10 / 1440;

export const newSrs = () => ({ ease: 2.5, interval: 0, due: new Date().toISOString(), reps: 0, lapses: 0 });

// Returns the next interval in days for each answer.
export function nextIntervals(srs) {
  const s = srs || newSrs();
  if (s.interval < 1) return { again: TEN_MIN, hard: 1, good: 2, easy: 4 };
  const hard = Math.max(s.interval + 1, Math.round(s.interval * 1.2));
  const good = Math.max(hard + 1, Math.round(s.interval * s.ease));
  const easy = Math.max(good + 1, Math.round(s.interval * s.ease * 1.3));
  return { again: TEN_MIN, hard, good, easy };
}

export function grade(srs, answer, now = new Date()) {
  const s = { ...(srs || newSrs()) };
  const next = nextIntervals(s);
  if (answer === 'again') { s.ease = Math.max(1.3, s.ease - 0.2); s.lapses += 1; s.reps = 0; s.interval = TEN_MIN; }
  else {
    if (answer === 'hard') s.ease = Math.max(1.3, s.ease - 0.15);
    if (answer === 'easy') s.ease = Math.min(3.2, s.ease + 0.15);
    s.reps += 1;
    s.interval = next[answer];
  }
  s.due = new Date(now.getTime() + s.interval * 86400000).toISOString();
  s.lastReviewedAt = now.toISOString();
  return s;
}

export function intervalLabel(days) {
  if (days < 1) return `${Math.round(days * 1440)} min`;
  if (days === 1) return '1 day';
  if (days < 60) return `${Math.round(days)} days`;
  return `${Math.round(days / 30)} months`;
}

export const isLearned = (w) => !!w.srs && w.srs.interval >= LEARNED_DAYS;
export function isDue(w, now = new Date()) {
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  return !w.srs || !w.srs.due || new Date(w.srs.due) <= end;
}
// Four step mastery. 0 is new, 4 is learned.
export function mastery(w) {
  const s = w.srs;
  if (!s || (!s.reps && s.interval < 1)) return 0;
  if (s.interval >= LEARNED_DAYS) return 4;
  if (s.interval >= 8) return 3;
  if (s.interval >= 3) return 2;
  return 1;
}
export const isNew = (w, now = Date.now()) => now - new Date(w.createdAt).getTime() < 86400000;
