// Every reading figure in the app comes from here, and all of it is worked out from the sessions table.
import { list, getSettings } from '../db.js';
import { dayKey, addDays, startOfDay } from '../util.js';
import { isDue, isLearned } from './srs.js';

export const STREAK_SECONDS = 600;

// Map of day key to { seconds, pages, words } across every session.
export async function loadDays() {
  const sessions = await list('sessions');
  const days = new Map();
  for (const s of sessions) {
    if (!s.startedAt) continue;
    const key = dayKey(new Date(s.startedAt));
    const d = days.get(key) || { seconds: 0, pages: 0, words: 0 };
    d.seconds += s.activeSeconds || 0;
    d.pages += s.pagesTurned || 0;
    d.words += s.wordsRead || 0;
    days.set(key, d);
  }
  return { days, sessions };
}

export const minutesOn = (days, key) => Math.floor(((days.get(key) || {}).seconds || 0) / 60);
const counts = (days, key) => ((days.get(key) || {}).seconds || 0) >= STREAK_SECONDS;

export function streakInfo(days, today = new Date()) {
  const todayKey = dayKey(today);
  const todayDone = counts(days, todayKey);
  let current = 0;
  let cursor = todayDone ? startOfDay(today) : addDays(startOfDay(today), -1);
  while (counts(days, dayKey(cursor))) { current++; cursor = addDays(cursor, -1); }
  let best = 0, run = 0, prev = null;
  for (const key of [...days.keys()].sort()) {
    if (!counts(days, key)) continue;
    const d = new Date(key + 'T00:00:00');
    run = prev && Math.round((d - prev) / 86400000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const key = dayKey(addDays(today, -i));
    last7.push({ key, done: counts(days, key), today: i === 0 });
  }
  return { current, best: Math.max(best, current), last7, todayDone };
}

export async function habit(today = new Date()) {
  const { days, sessions } = await loadDays();
  const goal = getSettings().dailyGoalMinutes || 30;
  const seconds = (days.get(dayKey(today)) || {}).seconds || 0;
  const minutes = Math.floor(seconds / 60);
  return { days, sessions, goal, minutes, seconds, goalMet: minutes >= goal, streak: streakInfo(days, today) };
}

export async function wordCounts(now = new Date()) {
  const words = await list('words');
  return { words, saved: words.length, due: words.filter((w) => isDue(w, now)).length, learned: words.filter(isLearned).length };
}

// The hour of the day with the most reading over the last 30 days. Null until there is something to go on.
export function bestHour(sessions, today = new Date()) {
  const since = addDays(today, -30).getTime();
  const hours = new Array(24).fill(0);
  let total = 0;
  for (const s of sessions) {
    const t = new Date(s.startedAt).getTime();
    if (!(t >= since)) continue;
    hours[new Date(s.startedAt).getHours()] += s.activeSeconds || 0;
    total += s.activeSeconds || 0;
  }
  if (total < 300) return null;
  return hours.indexOf(Math.max(...hours));
}
