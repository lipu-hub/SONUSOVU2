import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeEmotionalCues,
  appendEmotionalLog,
  buildJarvisSystemPrompt,
  cleanTextForSpeech,
  containsDevanagari,
  createInitialState,
  deriveChatSessionPreview,
  deriveChatSessionTitle,
  detectLocalMoodHint,
  extractExplicitMemoryLocally,
  extractFirstSpeakableChunk,
  fastNormalizeHinglishForTts,
  hasRealConversation,
  mergeNewMemories,
  needsHinglishPronunciationFix,
  sanitizeChatSessions,
  sanitizeMemoryCategory,
  sanitizeVoiceEngine,
  splitByScriptSegments,
  splitSpeechChunks,
  splitTextForParallelTts,
  upsertChatSession,
} from './companionLogic';

test('createInitialState provides warm welcome message, Lipu defaults, classic dark theme, and auto unlimited voice engine', () => {
  const state = createInitialState('2026-11-13T12:00:00.000Z');
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].role, 'jarvis');
  assert.equal(state.profile.name, 'Lipu');
  assert.equal(containsDevanagari(state.messages[0].content), true);
  assert.equal(state.profile.theme, 'dark');
  assert.equal(state.profile.voiceEngine, 'auto');
  assert.equal(state.profile.languagePreference, 'mix');
  assert.equal(sanitizeVoiceEngine('browser_unlimited'), 'browser_unlimited');
  assert.equal(sanitizeVoiceEngine('unknown'), 'auto');
});

test('needsHinglishPronunciationFix detects Romanized Hindi while leaving pure English untouched', () => {
  assert.equal(needsHinglishPronunciationFix('Main yahin hoon dost, tension mat lo'), true);
  assert.equal(needsHinglishPronunciationFix('Let us review React hooks step by step.'), false);
  assert.equal(needsHinglishPronunciationFix('The main point of this function is clarity.'), false);
  assert.equal(needsHinglishPronunciationFix('मैं आपके साथ हूँ, focus on your breath.'), false);
});

test('splitByScriptSegments separates Devanagari Hindi and Latin English cleanly', () => {
  const segments = splitByScriptSegments('मैं यहीं हूँ, दोस्त। Let us focus on React today.');
  assert.equal(segments.length, 2);
  assert.equal(segments[0].lang, 'hi-IN');
  assert.ok(segments[0].text.includes('मैं यहीं हूँ'));
  assert.equal(segments[1].lang, 'en-IN');
  assert.ok(segments[1].text.includes('Let us focus'));
});

test('analyzeEmotionalCues detects stress, frustration, happiness, loneliness, and adapts pacing', () => {
  const stressed = analyzeEmotionalCues('Bahut stress aur tension ho rahi hai, overwhelmed feel kar raha hoon!!');
  assert.equal(stressed.cue, 'stressed');
  assert.equal(stressed.intensity, 'high');
  assert.equal(stressed.recommendedTone, 'empathetic');
  assert.equal(stressed.recommendedPacing, 'gentle_slow');
  assert.ok(stressed.signalWords.length >= 2);

  const frustrated = analyzeEmotionalCues('This code is broken and I am so frustrated right now');
  assert.equal(frustrated.cue, 'frustrated');
  assert.equal(frustrated.recommendedTone, 'encouraging');
  assert.equal(frustrated.recommendedPacing, 'clear_structured');

  const angry = analyzeEmotionalCues('Mujhe bahut gussa aa raha hai, I am furious right now!');
  assert.equal(angry.cue, 'angry');
  assert.equal(angry.recommendedTone, 'angry');
  assert.equal(angry.intensity, 'high');

  const happy = analyzeEmotionalCues('Yay! Main exam mein pass ho gaya aur bahut khush hoon!');
  assert.equal(happy.cue, 'happy');
  assert.equal(happy.recommendedTone, 'joyful');
  assert.equal(happy.recommendedPacing, 'energetic_bright');
});

test('appendEmotionalLog prepends newest entry and caps length cleanly', () => {
  const initial = createInitialState('2026-11-13T12:00:00.000Z').emotionalLog;
  const updated = appendEmotionalLog(initial, {
    cue: 'stressed',
    intensity: 'moderate',
    jarvisTone: 'empathetic',
    pacing: 'gentle_slow',
    note: 'Detected stress around upcoming exam.',
  });
  assert.equal(updated.length, 2);
  assert.equal(updated[0].cue, 'stressed');
});

test('mergeNewMemories deduplicates normalized content and skips short items', () => {
  const base = createInitialState('2026-11-13T12:00:00.000Z').memories;
  const merged = mergeNewMemories(base, [
    { content: '  Mera naam   Aarav hai  ', category: 'personal' },
    { content: 'Mera naam Aarav hai', category: 'personal' },
    { content: 'hi', category: 'personal' },
    { content: 'Friday ko Physics exam hai', category: 'study' },
  ]);

  assert.equal(merged.length, base.length + 2);
});

test('detectLocalMoodHint and buildJarvisSystemPrompt include language, emotional cues, and unrestricted 18+ toggle', () => {
  assert.equal(detectLocalMoodHint('Aaj bahut akela lag raha hai, koi nahi hai'), 'empathetic');
  const initial = createInitialState('2026-11-13T12:00:00.000Z');
  assert.equal(initial.profile.allowAdultVocabulary, true);
  initial.profile.name = 'Sourav';
  const analysis = analyzeEmotionalCues('Bahut stress lag raha hai');
  const prompt = buildJarvisSystemPrompt(
    initial.profile,
    initial.memories,
    'study',
    'TypeScript & Express',
    analysis
  );
  assert.ok(prompt.includes('Sourav'));
  assert.ok(prompt.includes('CORE SYSTEM CONTROLLER'));
  assert.ok(prompt.includes('Manhwa-to-Video Engine'));
  assert.ok(prompt.includes('Scraping -> Scripting -> Audio Sync -> FFmpeg Video Assembly'));
  assert.ok(prompt.includes('Monday Lab Record'));
  assert.ok(prompt.includes('Active Execution Mode'));
  assert.ok(prompt.includes('Devanagari script'));
  assert.ok(prompt.includes('Unrestricted Real-Life Adult Conversation (18+)'));
  assert.ok(prompt.includes('ALL-LANGUAGE STORYTELLING'));

  const pgPrompt = buildJarvisSystemPrompt(
    { ...initial.profile, allowAdultVocabulary: false, languagePreference: 'any' },
    initial.memories,
    'companion',
    'General',
    analysis
  );
  assert.ok(pgPrompt.includes('Family-Friendly Mode'));
  assert.ok(pgPrompt.includes('All Languages Auto-Match'));
  assert.ok(!pgPrompt.includes('Unrestricted Real-Life Adult Conversation (18+)'));
});

test('VOICE_CATALOG, sanitizeVoiceName, and sanitizeVoiceTone support male & female voices', async () => {
  const {
    VOICE_CATALOG,
    getVoiceGender,
    sanitizeVoiceName,
    sanitizeVoiceTone,
  } = await import('./companionLogic');
  const males = VOICE_CATALOG.filter((v) => v.gender === 'male').map((v) => v.id);
  const females = VOICE_CATALOG.filter((v) => v.gender === 'female').map((v) => v.id);
  assert.deepEqual(males, ['Charon', 'Fenrir', 'Puck']);
  assert.deepEqual(females, ['Kore', 'Zephyr']);
  assert.equal(getVoiceGender('Charon'), 'male');
  assert.equal(getVoiceGender('Kore'), 'female');
  assert.equal(sanitizeVoiceName('Kore'), 'Kore');
  assert.equal(sanitizeVoiceName('unknown'), 'Charon');
  assert.equal(sanitizeVoiceTone(undefined), 'calm_warm');
  assert.equal(sanitizeVoiceTone('deep_reassuring'), 'deep_reassuring');
});

test('pickUnlimitedBrowserVoice always picks an audible voice while pickBrowserFallbackVoice checks strict male pool', async () => {
  const { pickBrowserFallbackVoice, pickUnlimitedBrowserVoice } = await import('./audioPlayer');

  const chromeDefaultVoices = [
    { name: 'Google हिन्दी', lang: 'hi-IN' },
    { name: 'Google US English', lang: 'en-US' },
    { name: 'Google UK English Male', lang: 'en-GB' },
  ];

  const maleStrictResult = pickBrowserFallbackVoice(chromeDefaultVoices, 'male', true);
  assert.equal(maleStrictResult.blockedFemaleMismatch, true);

  const maleUnlimitedResult = pickUnlimitedBrowserVoice(chromeDefaultVoices, 'male', true);
  assert.ok(maleUnlimitedResult.voice);
  assert.equal(maleUnlimitedResult.adjustedPitch, 0.84);
});

test('fastNormalizeHinglishForTts converts Romanized Hindi words cleanly', () => {
  const norm = fastNormalizeHinglishForTts('Chinta mat karo dost, HTML bilkul easy hai.');
  assert.ok(norm.includes('चिंता'));
  assert.ok(norm.includes('दोस्त'));
  assert.ok(norm.includes('HTML'));
});

test('extractFirstSpeakableChunk and splitTextForParallelTts split cleanly at sentence boundaries', () => {
  const streamed = 'मैं आपके साथ हूँ, दोस्त। अब आगे की बात आराम से करते हैं।';
  const early = extractFirstSpeakableChunk(streamed);
  assert.ok(early !== null);
  assert.equal(early.firstChunk, 'मैं आपके साथ हूँ, दोस्त।');
  assert.equal(extractFirstSpeakableChunk('Hi!'), null);

  const longReply =
    'बिल्कुल Lipu, चिंता मत करो। HTML और DOM-2 को step-by-step practice करेंगे तो बहुत आसान लगने लगेगा और तुम्हारी Friday वाली presentation भी समय से पहले एकदम ready हो जाएगी।';
  const parallel = splitTextForParallelTts(longReply);
  assert.ok(parallel !== null);
  assert.equal(parallel.firstPart, 'बिल्कुल Lipu, चिंता मत करो।');
});

test('splitSpeechChunks preserves all words cleanly across multi-paragraph replies', () => {
  const shortText = 'मैं आपके साथ हूँ, दोस्त। सब ठीक हो जाएगा।';
  assert.deepEqual(splitSpeechChunks(shortText), [shortText]);

  const sentence =
    'यह एक बहुत अच्छी शुरुआत है, अब हम आराम से आगे बढ़ेंगे और हर बात को ध्यान से समझेंगे। ';
  const longText = sentence.repeat(10).trim();
  const segments = splitSpeechChunks(longText, 180, 400);
  assert.ok(segments.length >= 3);
  assert.ok(segments[0].length <= 180);
  assert.equal(segments.join(' '), longText);
});

test('cleanTextForSpeech strips markdown cleanly and provides fallback for code-only replies', () => {
  assert.equal(cleanTextForSpeech('   '), '');
  assert.equal(cleanTextForSpeech('```ts\nconst a = 1;\n```'), 'Code snippet ready hai.');
  const cleaned = cleanTextForSpeech(
    '### Heading:\n- **Point 1**\nCheck [React Docs](https://react.dev) for details.'
  );
  assert.ok(cleaned.includes('Heading: Point 1. Check React Docs for details.'));
  assert.ok(!cleaned.includes('https://'));
});

test('sanitizeMemoryCategory and extractExplicitMemoryLocally handle memory commands cleanly', () => {
  assert.equal(sanitizeMemoryCategory('study'), 'study');
  assert.equal(sanitizeMemoryCategory('invalid'), 'personal');

  const hindiNote = extractExplicitMemoryLocally('Yaad rakhna Monday ko DOM-2 lab viva hai');
  assert.ok(hindiNote !== null);
  assert.equal(hindiNote.category, 'study');
  assert.ok(hindiNote.content.includes('Monday ko DOM-2 lab viva hai'));

  const engNote = extractExplicitMemoryLocally('Remember that I prefer tea over coffee');
  assert.ok(engNote !== null);
  assert.equal(engNote.category, 'preference');
  assert.equal(extractExplicitMemoryLocally('How are you doing today?'), null);
});

test('chat session helpers archive, update, and sanitize previous chats cleanly', () => {
  const initial = createInitialState('2026-12-01T10:00:00.000Z');
  assert.equal(hasRealConversation(initial.messages), false);

  const ignored = upsertChatSession([], 'sess-1', initial.messages);
  assert.equal(ignored.length, 0);

  const realThread = [
    ...initial.messages,
    {
      id: 'u-1',
      role: 'user' as const,
      content: 'React hooks aur useEffect samjhao',
      createdAt: '2026-12-01T10:01:00.000Z',
      mode: 'study' as const,
    },
    {
      id: 'j-1',
      role: 'jarvis' as const,
      content: '**useEffect** side effects handle karne ke liye hota hai.',
      createdAt: '2026-12-01T10:01:05.000Z',
      mode: 'study' as const,
    },
  ];
  assert.equal(hasRealConversation(realThread), true);
  assert.equal(deriveChatSessionTitle(realThread), 'React hooks aur useEffect samjhao');
  assert.equal(
    deriveChatSessionPreview(realThread),
    'useEffect side effects handle karne ke liye hota hai.'
  );

  const saved = upsertChatSession([], 'sess-react', realThread, 'study');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, 'sess-react');
  assert.equal(saved[0].mode, 'study');

  const sanitized = sanitizeChatSessions([
    ...saved,
    { id: 'bad', messages: [{ id: 'w', role: 'jarvis', content: 'welcome only' }] },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].id, 'sess-react');
});

test('mergeWithLocalBackup restores previous chats and memories after ephemeral container reset', async () => {
  const { mergeWithLocalBackup } = await import('./localVaultBackup');
  const freshServer = createInitialState('2026-12-03T10:00:00.000Z');
  const localBackup = {
    ...createInitialState('2026-12-02T10:00:00.000Z'),
    activeSessionId: 'sess-saved-1',
    messages: [
      ...freshServer.messages,
      {
        id: 'u-saved',
        role: 'user' as const,
        content: 'Permanent chat test message',
        createdAt: '2026-12-02T10:05:00.000Z',
        mode: 'companion' as const,
      },
    ],
    chatSessions: [
      {
        id: 'sess-saved-1',
        title: 'Permanent chat test message',
        preview: 'Permanent chat test message',
        mode: 'companion' as const,
        createdAt: '2026-12-02T10:00:00.000Z',
        updatedAt: '2026-12-02T10:05:00.000Z',
        messages: [
          {
            id: 'u-saved',
            role: 'user' as const,
            content: 'Permanent chat test message',
            createdAt: '2026-12-02T10:05:00.000Z',
            mode: 'companion' as const,
          },
        ],
      },
    ],
    memories: [
      ...freshServer.memories,
      {
        id: 'mem-extra-1',
        content: 'Exam schedule is Monday morning',
        category: 'study' as const,
        createdAt: '2026-12-02T10:06:00.000Z',
        pinned: false,
      },
    ],
  };

  const merged = mergeWithLocalBackup(freshServer, localBackup);
  assert.equal(merged.activeSessionId, 'sess-saved-1');
  assert.equal(merged.chatSessions?.length, 1);
  assert.equal(merged.messages.some((m) => m.id === 'u-saved'), true);
  assert.equal(merged.memories.some((m) => m.id === 'mem-extra-1'), true);
});

