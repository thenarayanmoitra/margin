// The plain voices that come with the device, through the Web Speech API.
export const RATES = [0.8, 1, 1.2, 1.4, 1.6];
export const canSpeak = () => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
export const rateLabel = (r) => `${Number(r).toFixed(1)}×`;

// The list arrives late on some browsers, so wait a moment for it.
export function listVoices() {
  if (!canSpeak()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; speechSynthesis.removeEventListener('voiceschanged', finish); resolve(speechSynthesis.getVoices()); };
    speechSynthesis.addEventListener('voiceschanged', finish);
    setTimeout(finish, 1200);
  });
}

// Higher is better. English first, then the fuller voices, then British, Indian and American English.
export function scoreVoice(v) {
  const lang = (v.lang || '').replace('_', '-').toLowerCase();
  if (!lang.startsWith('en')) return -1;
  let s = 10;
  if (/premium/i.test(v.name)) s += 40; else if (/enhanced/i.test(v.name)) s += 30; else if (/siri|natural|neural/i.test(v.name)) s += 20;
  if (/compact|eloquence/i.test(v.name) || /eloquence/i.test(v.voiceURI || '')) s -= 6;
  if (v.localService) s += 4;
  s += lang === 'en-gb' ? 3 : lang === 'en-in' ? 2 : lang === 'en-us' ? 1 : 0;
  if (v.default) s += 1;
  return s;
}
export function bestVoice(voices, savedUri) {
  if (savedUri) { const v = voices.find((x) => x.voiceURI === savedUri); if (v) return v; }
  const english = voices.filter((v) => scoreVoice(v) >= 0).sort((a, b) => scoreVoice(b) - scoreVoice(a));
  return english[0] || voices.find((v) => v.default) || voices[0] || null;
}
