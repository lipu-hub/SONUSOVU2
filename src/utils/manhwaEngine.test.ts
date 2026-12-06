import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyManhwaChatCommands,
  areNarrationsTooSimilar,
  buildManhwaContextSummary,
  buildModulesFromScrapedPanels,
  computeTargetSecondsPerScene,
  createEmptyManhwaProject,
  estimateNarrationDurationSec,
  extractManhwaCommands,
  isCharacterAnimeMotion,
  isPlaceholderNarration,
  recommendMotionForPanel,
  sanitizeBgmPreset,
  sanitizeFocalPoint,
  sanitizeMotionEffect,
  sanitizeSubjectBox,
} from './manhwaEngine.ts';

test('buildModulesFromScrapedPanels chunks long chapters into modular 16:9 video modules', () => {
  const panels = Array.from({ length: 13 }, (_, idx) => ({
    assetId: `panel-${idx + 1}.jpg`,
    imageUrl: `/api/manhwa/asset/panel-${idx + 1}.jpg`,
    naturalWidth: 1280,
    naturalHeight: 720,
    slicedFromTallStrip: idx % 3 === 0,
  }));

  const modules = buildModulesFromScrapedPanels(panels, {
    baseTitle: 'Solo Leveling Ch 1',
    scenesPerModule: 5,
    aspectMode: 'laptop_cinema',
    resolution: '1080p',
    language: 'mix',
  });

  assert.equal(modules.length, 3);
  assert.equal(modules[0].scenes.length, 5);
  assert.equal(modules[1].scenes.length, 5);
  assert.equal(modules[2].scenes.length, 3);
  assert.equal(modules[0].aspectMode, 'laptop_cinema');
  assert.equal(modules[0].resolution, '1080p');
  assert.equal(modules[0].bgmPreset, 'soft_story');
});

test('extractManhwaCommands parses structured chat commands and strips raw XML tags from visible text', () => {
  const reply = `Bilkul dost! Module 1 Scene 2 ki script aur animation update kar di hai.\n\n<manhwa_command>{"action":"update_scene","moduleNumber":1,"sceneNumber":2,"narration":"Yahin se Shadow Monarch ki asli power jaagti hai!","motion":"action_pulse","emotion":"angry"}</manhwa_command>`;

  const { cleanText, commands } = extractManhwaCommands(reply);
  assert.equal(cleanText, 'Bilkul dost! Module 1 Scene 2 ki script aur animation update kar di hai.');
  assert.equal(commands.length, 1);
  assert.equal(commands[0].action, 'update_scene');
});

test('applyManhwaChatCommands updates module framing, scene narration, and animation directly from Sovu Chat', () => {
  const base = createEmptyManhwaProject();
  const seeded = {
    ...base,
    modules: buildModulesFromScrapedPanels(
      [
        {
          assetId: 'p1.jpg',
          imageUrl: '/api/manhwa/asset/p1.jpg',
          naturalWidth: 1280,
          naturalHeight: 720,
          slicedFromTallStrip: false,
        },
        {
          assetId: 'p2.jpg',
          imageUrl: '/api/manhwa/asset/p2.jpg',
          naturalWidth: 800,
          naturalHeight: 1100,
          slicedFromTallStrip: false,
        },
      ],
      { baseTitle: 'Omniscient Reader', scenesPerModule: 6 }
    ),
  };
  seeded.activeModuleId = seeded.modules[0].id;

  const { project: updated, appliedDescriptions } = applyManhwaChatCommands(seeded, [
    { action: 'update_module', moduleNumber: 1, aspectMode: 'laptop_crop', voiceTone: 'angry' },
    {
      action: 'update_scene',
      moduleNumber: 1,
      sceneNumber: 2,
      narration: 'Yahan train ke andar asli survival game shuru hota hai!',
      motion: 'pan_up',
      emotion: 'angry',
    },
  ]);

  assert.equal(updated.modules[0].aspectMode, 'laptop_crop');
  assert.equal(updated.modules[0].voiceTone, 'angry');
  assert.equal(updated.modules[0].scenes[1].motion, 'pan_up');
  assert.equal(updated.modules[0].scenes[1].emotion, 'angry');
  assert.match(updated.modules[0].scenes[1].narration, /survival game/);
  assert.equal(appliedDescriptions.length, 2);

  const summary = buildManhwaContextSummary(updated);
  assert.match(summary, /Omniscient Reader/);
  assert.match(summary, /laptop_crop/);
});

test('recommendMotionForPanel and estimateNarrationDurationSec adapt to aspect ratio and word count', () => {
  assert.equal(recommendMotionForPanel(1600, 900, 0), 'pan_across');
  assert.equal(recommendMotionForPanel(800, 1200, 0), 'pan_down');
  assert.equal(recommendMotionForPanel(800, 1200, 1), 'pan_up');
  assert.ok(estimateNarrationDurationSec('One two three four five six seven eight nine ten') >= 5);
});

test('YouTube pan/zoom motion helpers sanitize legacy animation tags cleanly', () => {
  assert.equal(sanitizeMotionEffect('slow_zoom_in'), 'slow_zoom_in');
  assert.equal(sanitizeMotionEffect('slow_zoom_out'), 'slow_zoom_out');
  assert.equal(sanitizeMotionEffect('pan_down'), 'pan_down');
  assert.equal(sanitizeMotionEffect('pan_up'), 'pan_up');
  assert.equal(sanitizeMotionEffect('pan_across'), 'pan_across');
  assert.equal(sanitizeMotionEffect('anime_hands'), 'slow_zoom_in');
  assert.equal(sanitizeMotionEffect('anime_clothes'), 'slow_zoom_in');
  assert.equal(sanitizeMotionEffect('anime_combat'), 'slow_zoom_in');
  assert.equal(sanitizeMotionEffect('unknown_mode'), 'slow_zoom_in');
  assert.equal(isCharacterAnimeMotion('slow_zoom_in'), false);
  assert.equal(isCharacterAnimeMotion('pan_across'), false);

  const clamped = sanitizeSubjectBox({ x: 85, y: -10, w: 40, h: 50 });
  assert.ok(clamped);
  assert.equal(clamped.w, 40);
  assert.equal(clamped.h, 50);
  assert.ok(clamped.x + clamped.w <= 96);
  assert.ok(clamped.y >= 2);
});

test('computeTargetSecondsPerScene scales story explanation pacing cleanly for 30m and 60m targets', () => {
  assert.equal(computeTargetSecondsPerScene(60, 30), 30);
  assert.equal(computeTargetSecondsPerScene(80, 60), 45);
  assert.equal(computeTargetSecondsPerScene(10, 60), 75);
  assert.equal(computeTargetSecondsPerScene(40, 0), 0);
  const longText = new Array(140).fill('word').join(' ');
  assert.ok(estimateNarrationDurationSec(longText) > 55);
});

test('isPlaceholderNarration and areNarrationsTooSimilar catch duplicate/template scripts per page', () => {
  assert.equal(
    isPlaceholderNarration('Scene 1: यहीं से कहानी का mood तेज़ी से बदलता है — ध्यान से देखो।'),
    true
  );
  assert.equal(
    isPlaceholderNarration('यहीं से कहानी का सबसे बड़ा मोड़ आता है — आगे जो होता है वो सब कुछ बदल देगा!'),
    true
  );
  assert.equal(
    isPlaceholderNarration('Jin-Woo raises his dagger as the statue eyes glow crimson across the hall.'),
    false
  );
  assert.equal(
    areNarrationsTooSimilar(
      'Scene 1: Hero enters the dark dungeon and notices glowing blue runes everywhere.',
      'Scene 2: Hero enters the dark dungeon and notices glowing blue runes everywhere!'
    ),
    true
  );
  assert.equal(
    areNarrationsTooSimilar(
      'Jin-Woo enters the dark dungeon and reads the carved commandments on the wall.',
      'Suddenly the giant statue swings its stone blade toward the terrified hunters.'
    ),
    false
  );
});

test('sanitizeBgmPreset and sanitizeFocalPoint clamp story-guided camera targets and BGM options safely', () => {
  assert.equal(sanitizeBgmPreset('soft_story'), 'soft_story');
  assert.equal(sanitizeBgmPreset('dark_tense'), 'dark_tense');
  assert.equal(sanitizeBgmPreset('emotional'), 'emotional');
  assert.equal(sanitizeBgmPreset('none'), 'none');
  assert.equal(sanitizeBgmPreset('loud_metal'), 'soft_story');

  const fp = sanitizeFocalPoint({ startX: 4, startY: 96, endX: 72.4, endY: 28.6 });
  assert.deepEqual(fp, { startX: 15, startY: 85, endX: 72, endY: 29 });

  const fallbackFp = sanitizeFocalPoint(undefined);
  assert.deepEqual(fallbackFp, { startX: 50, startY: 38, endX: 50, endY: 46 });
});
