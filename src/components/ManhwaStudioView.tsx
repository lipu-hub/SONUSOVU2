import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  Film,
  Globe,
  Layers,
  Loader2,
  MessageSquare,
  Monitor,
  Pause,
  Play,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type { EmotionalTone, JarvisVoiceName, LanguagePreference, UserProfile, VoiceTonePreset } from '../types/companion';
import type {
  CameraFocalPoint,
  ManhwaAspectMode,
  ManhwaBgmPreset,
  ManhwaModule,
  ManhwaProject,
  ManhwaResolution,
  ManhwaScene,
  ManhwaScrapedPanel,
  ManhwaTargetDurationMin,
} from '../types/manhwa';
import {
  areNarrationsTooSimilar,
  ASPECT_MODE_OPTIONS,
  BGM_PRESET_OPTIONS,
  buildModulesFromScrapedPanels,
  computeModuleDurationSec,
  estimateNarrationDurationSec,
  formatManhwaDuration,
  isPlaceholderNarration,
} from '../utils/manhwaEngine';
import { getVoiceGender, VOICE_CATALOG, VOICE_TONE_OPTIONS } from '../utils/companionLogic';
import { StreamingPcmPlayer, speakWithScriptFallback } from '../utils/audioPlayer';
import { ManhwaBgmPlayer } from '../utils/bgmPlayer';
import { uploadAndModularizeFile, type ModularUploadProgress } from '../utils/chunkedUploadClient';
import { AnimeMotionStage } from './AnimeMotionStage';

interface ManhwaStudioViewProps {
  project: ManhwaProject;
  profile: UserProfile;
  onUpdateProject: (updater: (prev: ManhwaProject) => ManhwaProject) => void;
  onAskSovuInChat: (promptText: string) => void;
}

const TARGET_DURATION_OPTIONS: Array<{ value: ManhwaTargetDurationMin; label: string }> = [
  { value: 0, label: 'Natural Auto' },
  { value: 15, label: '15 Min Story' },
  { value: 30, label: '30 Min Full' },
  { value: 60, label: '60 Min Deep' },
];

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ManhwaStudioView: React.FC<ManhwaStudioViewProps> = ({
  project,
  profile,
  onUpdateProject,
  onAskSovuInChat,
}) => {
  const [scrapeUrl, setScrapeUrl] = useState(project.sourceUrl || '');
  const [autoSliceTallStrips, setAutoSliceTallStrips] = useState(true);

  const [isIngesting, setIsIngesting] = useState(false);
  const [isAutoBuilding, setIsAutoBuilding] = useState(false);
  const [pipelineProgress, setPipelineProgress] = useState<{
    renderingLabel: string;
    scriptingLabel: string | null;
    completedCount: number;
    totalCount: number;
  } | null>(null);
  const [modularProgress, setModularProgress] = useState<ModularUploadProgress | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [isPreviewLoopingModule, setIsPreviewLoopingModule] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pcmPlayerRef = useRef<StreamingPcmPlayer | null>(null);
  const bgmPlayerRef = useRef<ManhwaBgmPlayer | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const moduleLoopTimerRef = useRef<number | null>(null);
  const batchStopRef = useRef(false);

  const activeModule: ManhwaModule = useMemo(() => {
    return project.modules.find((m) => m.id === project.activeModuleId) ?? project.modules[0];
  }, [project]);

  const activeScene: ManhwaScene | null = useMemo(() => {
    if (!activeModule || activeModule.scenes.length === 0) return null;
    return activeModule.scenes.find((s) => s.id === selectedSceneId) ?? activeModule.scenes[0];
  }, [activeModule, selectedSceneId]);

  const activeSceneIndex = useMemo(() => {
    if (!activeModule || !activeScene) return 0;
    const idx = activeModule.scenes.findIndex((s) => s.id === activeScene.id);
    return idx >= 0 ? idx : 0;
  }, [activeModule, activeScene]);

  const totalProjectPages = useMemo(
    () => project.modules.reduce((acc, m) => acc + m.scenes.length, 0),
    [project.modules]
  );

  const totalProjectDurationSec = useMemo(
    () => project.modules.reduce((acc, m) => acc + computeModuleDurationSec(m), 0),
    [project.modules]
  );

  useEffect(() => {
    if (project.sourceUrl && !scrapeUrl) {
      setScrapeUrl(project.sourceUrl);
    }
  }, [project.sourceUrl, scrapeUrl]);

  useEffect(() => {
    return () => {
      ttsAbortRef.current?.abort();
      pcmPlayerRef.current?.stop();
      bgmPlayerRef.current?.stop();
      if (moduleLoopTimerRef.current) window.clearTimeout(moduleLoopTimerRef.current);
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);

  const stopPreviewPlayback = () => {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    pcmPlayerRef.current?.stop();
    pcmPlayerRef.current = null;
    bgmPlayerRef.current?.stop();
    if (moduleLoopTimerRef.current) {
      window.clearTimeout(moduleLoopTimerRef.current);
      moduleLoopTimerRef.current = null;
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setIsPreviewPlaying(false);
    setIsPreviewLoopingModule(false);
  };

  const updateActiveModule = (updater: (mod: ManhwaModule) => ManhwaModule) => {
    const targetId = activeModule.id;
    onUpdateProject((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      modules: prev.modules.map((m) => (m.id === targetId ? updater(m) : m)),
    }));
  };

  const updateActiveScene = (updater: (scene: ManhwaScene) => ManhwaScene) => {
    if (!activeScene) return;
    const targetSceneId = activeScene.id;
    updateActiveModule((mod) => ({
      ...mod,
      updatedAt: new Date().toISOString(),
      scenes: mod.scenes.map((s) => (s.id === targetSceneId ? updater(s) : s)),
    }));
  };

  const applyAllModulesSettings = (
    patch: Partial<
      Pick<
        ManhwaProject,
        'aspectMode' | 'resolution' | 'voiceName' | 'voiceTone' | 'language' | 'showSubtitles' | 'bgmPreset'
      >
    >
  ) => {
    onUpdateProject((prev) => ({
      ...prev,
      ...patch,
      updatedAt: new Date().toISOString(),
      modules: prev.modules.map((m) => ({
        ...m,
        ...patch,
        updatedAt: new Date().toISOString(),
      })),
    }));
  };

  const requestContinuousAiScript = async (
    mod: ManhwaModule,
    continuity: {
      fullStoryOutline: string;
      pageBeats: Record<string, string>;
      storySoFar: string;
      previousNarration: string;
      moduleIndex: number;
      totalModules: number;
      totalProjectScenes: number;
      targetDurationMinutes: ManhwaTargetDurationMin;
      projectTitle: string;
    }
  ): Promise<{ updatedModule: ManhwaModule; nextStorySoFar: string; nextPreviousNarration: string }> => {
    const sRes = await fetch('/api/manhwa/script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectTitle: continuity.projectTitle,
        moduleTitle: mod.title,
        language: mod.language,
        voiceTone: mod.voiceTone,
        fullStoryOutline: continuity.fullStoryOutline,
        pageBeats: continuity.pageBeats,
        storySoFar: continuity.storySoFar,
        previousNarration: continuity.previousNarration,
        moduleIndex: continuity.moduleIndex,
        totalModules: continuity.totalModules,
        totalProjectScenes: continuity.totalProjectScenes,
        targetDurationMinutes: continuity.targetDurationMinutes,
        scenes: mod.scenes.map((s) => ({
          id: s.id,
          order: s.order,
          assetId: s.assetId,
          sourceUrl: s.sourceUrl,
          slicedFromTallStrip: s.slicedFromTallStrip,
          naturalWidth: s.naturalWidth,
          naturalHeight: s.naturalHeight,
        })),
      }),
    });

    if (!sRes.ok) {
      let errMsg = `AI scripting failed on Part ${mod.index} (HTTP ${sRes.status}).`;
      try {
        const errJson = (await sRes.json()) as { error?: string };
        if (errJson?.error) errMsg = errJson.error;
      } catch {
        // ignore JSON parse error
      }
      throw new Error(errMsg);
    }

    const sData = (await sRes.json()) as {
      moduleTitle?: string;
      hookLine?: string;
      summary?: string;
      cumulativeStorySummary?: string;
      lastNarrationTail?: string;
      scenes?: Array<{
        id: string;
        title: string;
        narration: string;
        subtitle: string;
        motion: ManhwaScene['motion'];
        focalPoint?: CameraFocalPoint;
        emotion: EmotionalTone;
        transition: 'crossfade' | 'cut' | 'flash';
        durationSec: number;
      }>;
    };

    const byId = new Map((sData.scenes ?? []).map((sc) => [sc.id, sc]));
    const updatedModule: ManhwaModule = {
      ...mod,
      title: sData.moduleTitle || mod.title,
      hookLine: sData.hookLine || mod.hookLine,
      summary: sData.summary || mod.summary,
      status: 'scripted',
      updatedAt: new Date().toISOString(),
      scenes: mod.scenes.map((orig) => {
        const g = byId.get(orig.id);
        return g
          ? {
              ...orig,
              title: g.title,
              narration: g.narration,
              subtitle: g.subtitle,
              motion: g.motion,
              focalPoint: g.focalPoint ?? orig.focalPoint,
              emotion: g.emotion,
              transition: g.transition,
              durationSec: g.durationSec,
            }
          : orig;
      }),
    };

    const nextStorySoFar = (sData.cumulativeStorySummary || continuity.storySoFar || '').trim();
    const lastSceneNarr = updatedModule.scenes[updatedModule.scenes.length - 1]?.narration ?? '';
    const nextPreviousNarration = (sData.lastNarrationTail || lastSceneNarr).slice(-700);

    onUpdateProject((prev) => ({
      ...prev,
      storySummarySoFar: nextStorySoFar,
      updatedAt: new Date().toISOString(),
      modules: prev.modules.map((m) => (m.id === updatedModule.id ? updatedModule : m)),
    }));

    return { updatedModule, nextStorySoFar, nextPreviousNarration };
  };

  /**
   * Unattended 2-Phase Continuous Pipeline:
   * Phase 1: AI inspects ALL pages of the entire manhwa first to build fullStoryOutline & per-page beats.
   * Phase 2: Writes unique, scene-specific storytelling scripts page-by-page, renders crisp 30fps HD clips,
   * and merges into ONE continuous Master MP4.
   */
  const runContinuousStoryPipeline = async (
    modulesOverride?: ManhwaModule[],
    optsOverride?: { title?: string; targetMinutes?: ManhwaTargetDurationMin; forceRescript?: boolean }
  ) => {
    if (isAutoBuilding) {
      batchStopRef.current = true;
      setStatusNotice('Stopping cleanly after current part...');
      return;
    }

    const activeModulesList = (modulesOverride ?? project.modules).filter((m) => m.scenes.length > 0);
    if (activeModulesList.length === 0) {
      setErrorNotice('Drop Manhwa pages, PDF, or paste a chapter URL first.');
      return;
    }

    const forceRescript = Boolean(optsOverride?.forceRescript);
    const targetMinutes: ManhwaTargetDurationMin =
      optsOverride?.targetMinutes ?? project.targetDurationMinutes ?? 30;
    const totalScenesAll = activeModulesList.reduce((acc, m) => acc + m.scenes.length, 0);
    const activeTitle = optsOverride?.title ?? project.title;

    const moduleNeedsScript = (m: ManhwaModule, seenNarrations: string[]): boolean => {
      if (forceRescript || m.status === 'draft') return true;
      for (const s of m.scenes) {
        if (isPlaceholderNarration(s.narration)) return true;
        if (seenNarrations.some((prev) => areNarrationsTooSimilar(s.narration, prev))) {
          return true;
        }
        seenNarrations.push(s.narration);
      }
      return false;
    };

    const seenForCheck: string[] = [];
    const needsScriptIds = new Set<string>();
    for (const m of activeModulesList) {
      if (moduleNeedsScript(m, seenForCheck)) {
        needsScriptIds.add(m.id);
      }
    }

    batchStopRef.current = false;
    setIsAutoBuilding(true);
    setErrorNotice(null);

    try {
      // Phase 1: Full-Story AI Comprehension across EVERY page BEFORE writing any clip script
      let fullStoryOutline = forceRescript ? '' : project.fullStoryOutline || '';
      const pageBeats: Record<string, string> = {};
      if (!forceRescript) {
        for (const m of activeModulesList) {
          for (const s of m.scenes) {
            if (s.storyBeat) pageBeats[s.id] = s.storyBeat;
          }
        }
      }

      if (needsScriptIds.size > 0 || !fullStoryOutline.trim()) {
        setPipelineProgress({
          renderingLabel: `Analyzing full story across all ${totalScenesAll} pages...`,
          scriptingLabel: 'Phase 1 · Full Plot & Dialogue Scan',
          completedCount: 0,
          totalCount: activeModulesList.length,
        });
        setStatusNotice(
          `Phase 1/2 · AI is reading all ${totalScenesAll} pages to understand the complete story first...`
        );

        const allFlatScenes = activeModulesList.flatMap((m) => m.scenes);
        const aRes = await fetch('/api/manhwa/analyze-story', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectTitle: activeTitle,
            language: activeModulesList[0]?.language ?? project.language,
            scenes: allFlatScenes.map((s) => ({
              id: s.id,
              order: s.order,
              assetId: s.assetId,
              sourceUrl: s.sourceUrl,
              slicedFromTallStrip: s.slicedFromTallStrip,
              naturalWidth: s.naturalWidth,
              naturalHeight: s.naturalHeight,
            })),
          }),
        });

        if (!aRes.ok) {
          let errMsg = `Full-story AI analysis failed (HTTP ${aRes.status}).`;
          try {
            const errJson = (await aRes.json()) as { error?: string };
            if (errJson?.error) errMsg = errJson.error;
          } catch {
            // ignore
          }
          throw new Error(errMsg);
        }

        const aData = (await aRes.json()) as {
          fullStoryOutline?: string;
          pageBeats?: Record<string, string>;
        };
        fullStoryOutline = (aData.fullStoryOutline || '').trim();
        if (aData.pageBeats) {
          Object.assign(pageBeats, aData.pageBeats);
        }

        onUpdateProject((prev) => ({
          ...prev,
          fullStoryOutline,
          updatedAt: new Date().toISOString(),
          modules: prev.modules.map((m) => ({
            ...m,
            scenes: m.scenes.map((s) => ({
              ...s,
              storyBeat: pageBeats[s.id] ?? s.storyBeat,
            })),
          })),
        }));
      }

      if (batchStopRef.current) {
        setStatusNotice('Pipeline paused cleanly — progress saved.');
        return;
      }

      // Phase 2: Sequential per-module, per-clip scripting & 30fps HD render
      let runningStorySoFar = '';
      let runningPrevNarration = '';

      const pendingTargets = activeModulesList.filter(
        (m) => forceRescript || m.status !== 'ready' || needsScriptIds.has(m.id)
      );
      const pendingIdSet = new Set(pendingTargets.map((m) => m.id));

      for (const m of activeModulesList) {
        if (!pendingIdSet.has(m.id) && m.status === 'ready') {
          runningStorySoFar = `${runningStorySoFar} ${m.summary}`.trim().slice(-1500);
          runningPrevNarration = m.scenes[m.scenes.length - 1]?.narration.slice(-700) ?? '';
        }
      }

      const renderedFileNamesByModId = new Map<string, string>();
      for (const m of activeModulesList) {
        if (!pendingIdSet.has(m.id) && m.status === 'ready' && m.lastRenderFileName) {
          renderedFileNamesByModId.set(m.id, m.lastRenderFileName);
        }
      }

      for (let i = 0; i < pendingTargets.length; i += 1) {
        if (batchStopRef.current) break;

        const mod = pendingTargets[i];
        setPipelineProgress({
          renderingLabel: `Writing unique per-page scripts for Part ${mod.index}/${activeModulesList.length}...`,
          scriptingLabel: `${mod.scenes.length} pages in Part ${mod.index}`,
          completedCount: i,
          totalCount: pendingTargets.length,
        });
        setStatusNotice(
          `Phase 2/2 · Writing custom script for every page in Part ${mod.index}/${activeModulesList.length}...`
        );

        let scriptedMod = mod;
        if (needsScriptIds.has(mod.id) || forceRescript) {
          const scriptRes = await requestContinuousAiScript(mod, {
            fullStoryOutline,
            pageBeats,
            storySoFar: runningStorySoFar,
            previousNarration: runningPrevNarration,
            moduleIndex: mod.index,
            totalModules: activeModulesList.length,
            totalProjectScenes: totalScenesAll,
            targetDurationMinutes: targetMinutes,
            projectTitle: activeTitle,
          });
          scriptedMod = scriptRes.updatedModule;
          runningStorySoFar = scriptRes.nextStorySoFar;
          runningPrevNarration = scriptRes.nextPreviousNarration;
        } else {
          runningStorySoFar = `${runningStorySoFar} ${mod.summary}`.trim().slice(-1500);
          runningPrevNarration = mod.scenes[mod.scenes.length - 1]?.narration.slice(-700) ?? '';
        }

        if (batchStopRef.current) break;

        onUpdateProject((prev) => ({
          ...prev,
          activeModuleId: scriptedMod.id,
          modules: prev.modules.map((m) =>
            m.id === scriptedMod.id ? { ...scriptedMod, status: 'rendering' } : m
          ),
        }));
        setSelectedSceneId(scriptedMod.scenes[0]?.id ?? null);

        setPipelineProgress({
          renderingLabel: `Rendering Part ${scriptedMod.index}/${activeModulesList.length} (16:9 YouTube HD + Voice)`,
          scriptingLabel: null,
          completedCount: i,
          totalCount: pendingTargets.length,
        });
        setStatusNotice(
          `Rendering Part ${scriptedMod.index}/${activeModulesList.length} (${scriptedMod.scenes.length} pages · YouTube 16:9 + AI Voiceover)...`
        );

        const rRes = await fetch('/api/manhwa/render-module', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ module: scriptedMod }),
        });
        const rData = (await rRes.json()) as {
          error?: string;
          renderUrl?: string;
          fileName?: string;
          durationSec?: number;
          sizeBytes?: number;
          voiceWarning?: string;
        };
        if (!rRes.ok) throw new Error(rData.error || `Render failed on Part ${scriptedMod.index}`);

        if (rData.fileName) {
          renderedFileNamesByModId.set(scriptedMod.id, rData.fileName);
        }

        onUpdateProject((prev) => ({
          ...prev,
          modules: prev.modules.map((m) =>
            m.id === scriptedMod.id
              ? {
                  ...m,
                  status: 'ready',
                  lastRenderUrl: rData.renderUrl,
                  lastRenderFileName: rData.fileName,
                  lastRenderDurationSec: rData.durationSec,
                  lastRenderSizeBytes: rData.sizeBytes,
                  lastRenderNotice: rData.voiceWarning,
                  updatedAt: new Date().toISOString(),
                }
              : m
          ),
        }));
      }

      const renderedFileNames = activeModulesList
        .map((m) => renderedFileNamesByModId.get(m.id))
        .filter((f): f is string => Boolean(f));

      if (!batchStopRef.current && renderedFileNames.length > 0) {
        setPipelineProgress({
          renderingLabel: `Merging ${renderedFileNames.length} parts into ONE continuous MP4...`,
          scriptingLabel: null,
          completedCount: pendingTargets.length,
          totalCount: pendingTargets.length,
        });
        setStatusNotice(`Joining all ${renderedFileNames.length} parts into one continuous Master MP4...`);

        const mRes = await fetch('/api/manhwa/merge-modules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileNames: renderedFileNames }),
        });
        const mData = (await mRes.json()) as {
          error?: string;
          renderUrl?: string;
          fileName?: string;
          durationSec?: number;
          sizeBytes?: number;
        };
        if (!mRes.ok) throw new Error(mData.error || 'Unable to merge continuous video.');

        onUpdateProject((prev) => ({
          ...prev,
          masterRenderUrl: mData.renderUrl,
          masterRenderFileName: mData.fileName,
          masterRenderDurationSec: mData.durationSec,
          masterRenderSizeBytes: mData.sizeBytes,
          updatedAt: new Date().toISOString(),
        }));

        setStatusNotice(
          `Continuous Full Story Ready! (${formatManhwaDuration(mData.durationSec ?? 0)} · ${formatFileSize(mData.sizeBytes)} · ${totalScenesAll} pages)`
        );
      } else if (batchStopRef.current) {
        setStatusNotice('Pipeline paused cleanly — progress saved.');
      }
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Story video pipeline stopped.');
      setStatusNotice(null);
    } finally {
      setIsAutoBuilding(false);
      setPipelineProgress(null);
      batchStopRef.current = false;
    }
  };

  const ingestAndAutoBuild = (
    panels: ManhwaScrapedPanel[],
    nextTitle: string,
    sourceUrlValue: string
  ) => {
    const baseTitle = nextTitle.trim() || project.title || 'Manhwa Explanation';
    const perMod = panels.length > 40 ? 6 : 4;
    const builtModules = buildModulesFromScrapedPanels(panels, {
      baseTitle,
      scenesPerModule: perMod,
      aspectMode: project.aspectMode,
      resolution: project.resolution,
      voiceName: project.voiceName || profile.voiceName,
      voiceTone: project.voiceTone || profile.voiceTone,
      language: project.language || profile.languagePreference,
      showSubtitles: project.showSubtitles,
      bgmPreset: project.bgmPreset ?? 'soft_story',
    });

    onUpdateProject((prev) => ({
      ...prev,
      title: baseTitle.slice(0, 100),
      sourceUrl: sourceUrlValue,
      scenesPerModule: perMod,
      modules: builtModules,
      activeModuleId: builtModules[0].id,
      fullStoryOutline: undefined,
      storySummarySoFar: '',
      masterRenderUrl: undefined,
      masterRenderFileName: undefined,
      masterRenderDurationSec: undefined,
      masterRenderSizeBytes: undefined,
      updatedAt: new Date().toISOString(),
    }));
    setSelectedSceneId(builtModules[0]?.scenes[0]?.id ?? null);

    // Unattended immediate start: analyzes full story first, then writes unique per-page scripts
    void runContinuousStoryPipeline(builtModules, {
      title: baseTitle.slice(0, 100),
      targetMinutes: project.targetDurationMinutes ?? 30,
      forceRescript: true,
    });
  };

  const handleScrapeChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = scrapeUrl.trim();
    if (!cleanUrl) {
      setErrorNotice('Paste a manhwa chapter URL first.');
      return;
    }

    stopPreviewPlayback();
    setErrorNotice(null);
    setStatusNotice('Scraping all chapter pages...');
    setIsIngesting(true);

    try {
      const res = await fetch('/api/manhwa/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl, autoSliceTallStrips }),
      });
      const data = (await res.json()) as {
        error?: string;
        title?: string;
        sourceUrl?: string;
        panels?: ManhwaScrapedPanel[];
      };
      if (!res.ok) throw new Error(data.error || 'Failed to scrape manhwa URL.');
      const panels = data.panels ?? [];
      if (panels.length === 0) throw new Error('No manhwa panels found on that URL.');

      setIsIngesting(false);
      ingestAndAutoBuild(panels, data.title || 'Scraped Manhwa Series', data.sourceUrl || cleanUrl);
    } catch (err) {
      setIsIngesting(false);
      setErrorNotice(err instanceof Error ? err.message : 'Unable to scrape URL.');
      setStatusNotice(null);
    }
  };

  const handleUploadPages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    stopPreviewPlayback();
    setIsIngesting(true);
    setErrorNotice(null);
    setModularProgress(null);

    try {
      const modularFiles = files.filter((f) => {
        const lower = f.name.toLowerCase();
        return (
          lower.endsWith('.pdf') ||
          lower.endsWith('.cbz') ||
          lower.endsWith('.zip') ||
          f.type === 'application/pdf' ||
          f.size > 6 * 1024 * 1024
        );
      });
      const regularImageFiles = files.filter((f) => !modularFiles.includes(f));

      const collected: ManhwaScrapedPanel[] = [];

      // 1. Stream large PDFs / CBZ / ZIP files cleanly
      for (const bigFile of modularFiles) {
        setStatusNotice(`Extracting all pages from "${bigFile.name}" (${formatFileSize(bigFile.size)})...`);
        const manifest = await uploadAndModularizeFile(bigFile, {
          target: 'manhwa',
          pagesPerModule: 6,
          autoSliceTallStrips,
          onProgress: (prog) => setModularProgress(prog),
        });
        for (const mod of manifest.modules) {
          const urls = mod.imageUrls ?? [];
          const ids = mod.assetIds ?? [];
          for (let j = 0; j < urls.length; j += 1) {
            collected.push({
              assetId: ids[j] || `mod-${mod.moduleIndex}-${j}`,
              imageUrl: urls[j],
              naturalWidth: mod.width || 1280,
              naturalHeight: mod.height || 720,
              slicedFromTallStrip: false,
            });
          }
        }
      }

      // 2. Process ALL direct image files in safe sequential batches (zero artificial 40-page cap)
      if (regularImageFiles.length > 0) {
        const sortedImages = [...regularImageFiles].sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );
        for (let idx = 0; idx < sortedImages.length; idx += 1) {
          const file = sortedImages[idx];
          setStatusNotice(`Loading page ${idx + 1}/${sortedImages.length}...`);
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
            reader.readAsDataURL(file);
          });
          const res = await fetch('/api/manhwa/upload-panel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataBase64: dataUrl, autoSliceTallStrips }),
          });
          const data = (await res.json()) as { error?: string; panels?: ManhwaScrapedPanel[] };
          if (!res.ok) throw new Error(data.error || `Failed on ${file.name}`);
          if (data.panels) collected.push(...data.panels);
        }
      }

      setModularProgress(null);
      setIsIngesting(false);

      if (collected.length > 0) {
        const autoTitle =
          project.title === 'Untitled Manhwa Explanation Series'
            ? files[0].name.replace(/\.[^.]+$/, '')
            : project.title;
        ingestAndAutoBuild(collected, autoTitle, scrapeUrl);
      } else {
        setErrorNotice('No visual pages found in the uploaded file(s).');
      }
    } catch (err) {
      setModularProgress(null);
      setIsIngesting(false);
      setErrorNotice(err instanceof Error ? err.message : 'Upload failed.');
      setStatusNotice(null);
    }
  };

  const playSceneVoicePreview = async (scene: ManhwaScene, onFinished?: () => void) => {
    ttsAbortRef.current?.abort();
    pcmPlayerRef.current?.stop();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();

    if (!bgmPlayerRef.current) {
      bgmPlayerRef.current = new ManhwaBgmPlayer();
    }
    bgmPlayerRef.current.start(activeModule.bgmPreset ?? 'soft_story');

    const text = scene.narration.trim();
    if (!text) {
      moduleLoopTimerRef.current = window.setTimeout(() => {
        onFinished?.();
      }, Math.max(2000, scene.durationSec * 1000));
      return;
    }

    const controller = new AbortController();
    ttsAbortRef.current = controller;

    const playBrowserSpeech = () =>
      new Promise<void>((resolve) => {
        if (controller.signal.aborted) {
          resolve();
          return;
        }
        const onAbort = () => {
          try {
            window.speechSynthesis?.cancel();
          } catch {
            // ignore
          }
          resolve();
        };
        controller.signal.addEventListener('abort', onAbort, { once: true });
        speakWithScriptFallback(
          text,
          'warm_steady',
          scene.emotion,
          () => {
            controller.signal.removeEventListener('abort', onAbort);
            resolve();
          },
          activeModule.voiceName,
          true
        );
      });

    if (profile.voiceEngine === 'browser_unlimited') {
      await playBrowserSpeech();
      if (!controller.signal.aborted) onFinished?.();
      return;
    }

    let resolvePlaybackDone!: () => void;
    const playbackDonePromise = new Promise<void>((resolve) => {
      resolvePlaybackDone = resolve;
    });
    const player = new StreamingPcmPlayer(
      () => resolvePlaybackDone(),
      getVoiceGender(activeModule.voiceName)
    );
    player.warmup();
    pcmPlayerRef.current = player;

    try {
      const res = await fetch('/api/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text,
          voiceName: activeModule.voiceName,
          voiceTone: activeModule.voiceTone,
          emotion: scene.emotion,
          pacing: 'warm_steady',
        }),
      });
      if (!res.ok || !res.body) throw new Error('TTS stream unavailable');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let chunkCount = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop() ?? '';
        for (const blk of blocks) {
          let ev = 'message';
          let dataLine = '';
          for (const line of blk.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine) continue;
          const parsed = JSON.parse(dataLine) as { chunk?: string; error?: string };
          if (ev === 'audio' && parsed.chunk) {
            chunkCount += 1;
            player.enqueueBase64Pcm(parsed.chunk);
          } else if (ev === 'error') {
            throw new Error(parsed.error || 'Voice error');
          }
        }
      }
      if (chunkCount === 0) throw new Error('No audio chunks');
      player.markStreamComplete();
      await playbackDonePromise;
      if (!controller.signal.aborted) onFinished?.();
    } catch {
      player.stop();
      if (controller.signal.aborted) return;
      await playBrowserSpeech();
      if (!controller.signal.aborted) onFinished?.();
    }
  };

  const handleTogglePlayScene = async () => {
    if (!activeScene) return;
    if (isPreviewPlaying) {
      stopPreviewPlayback();
      return;
    }
    setIsPreviewPlaying(true);
    setIsPreviewLoopingModule(false);
    await playSceneVoicePreview(activeScene, () => {
      bgmPlayerRef.current?.stop();
      setIsPreviewPlaying(false);
    });
  };

  const handleTogglePlayFullModule = async () => {
    if (!activeModule || activeModule.scenes.length === 0) return;
    if (isPreviewLoopingModule) {
      stopPreviewPlayback();
      return;
    }

    setIsPreviewPlaying(true);
    setIsPreviewLoopingModule(true);

    const playAtIndex = async (idx: number) => {
      if (idx >= activeModule.scenes.length) {
        stopPreviewPlayback();
        return;
      }
      const sc = activeModule.scenes[idx];
      setSelectedSceneId(sc.id);
      await playSceneVoicePreview(sc, () => {
        if (!ttsAbortRef.current?.signal.aborted) {
          void playAtIndex(idx + 1);
        }
      });
    };

    await playAtIndex(activeSceneIndex);
  };

  const handleDeleteScene = (sceneId: string) => {
    updateActiveModule((mod) => {
      const filtered = mod.scenes
        .filter((s) => s.id !== sceneId)
        .map((s, i) => ({ ...s, order: i + 1 }));
      return {
        ...mod,
        scenes: filtered,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const moduleDuration = computeModuleDurationSec(activeModule);
  const aspectMode = activeModule.aspectMode;
  const targetMinutes = project.targetDurationMinutes ?? 30;

  return (
    <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6">
      {/* Clean Streamlined Intake Header */}
      <div className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sovu-border)] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]">
              <Clapperboard className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-lg font-semibold text-[var(--sovu-text)]">
                Manhwa Full-Story Video Studio
              </h1>
              <p className="text-xs text-[var(--sovu-muted)]">
                Drop all pages or PDF — automatically builds one continuous 30–60 min 16:9 explanation video
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="manhwa-ask-sovu-btn"
              onClick={() =>
                onAskSovuInChat(
                  `Dost, mere Manhwa Studio ke "${activeModule.title}" (${totalProjectPages} pages) me Scene ${activeSceneIndex + 1} ki explanation aur better kar do.`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--sovu-accent-text)] transition-opacity hover:opacity-90 cursor-pointer"
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Edit via Main Chat</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.cbz,.zip,image/png,image/jpeg,image/webp"
              multiple
              className="hidden"
              onChange={(e) => void handleUploadPages(e)}
            />
            <button
              type="button"
              disabled={isIngesting || isAutoBuilding}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--sovu-accent)] px-4 py-1.5 text-xs font-semibold text-[var(--sovu-accent-fg)] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload All Pages / PDF</span>
            </button>
          </div>
        </div>

        {modularProgress && (
          <div className="mt-4 rounded-xl border border-[var(--sovu-accent)]/40 bg-[var(--sovu-bg)] p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-[var(--sovu-text)]">
                {modularProgress.fileName} · {modularProgress.currentLabel}
              </span>
              <span className="font-semibold tabular-nums text-[var(--sovu-accent-text)]">
                {modularProgress.percent}% ({modularProgress.processedModules}/{modularProgress.totalModules} parts)
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--sovu-surface-2)]">
              <div
                className="h-full bg-[var(--sovu-accent)] transition-all duration-200"
                style={{ width: `${modularProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Chapter URL Bar */}
        <form onSubmit={(e) => void handleScrapeChapter(e)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Globe
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--sovu-muted)]"
              aria-hidden="true"
            />
            <input
              type="url"
              value={scrapeUrl}
              data-testid="manhwa-url-input"
              onChange={(e) => setScrapeUrl(e.target.value)}
              placeholder="Or paste Manhwa chapter URL (auto-scrapes all pages & starts continuous story video)"
              className="w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] py-2.5 pl-10 pr-4 text-sm text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:border-[var(--sovu-accent)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs text-[var(--sovu-text-soft)] cursor-pointer">
              <input
                type="checkbox"
                checked={autoSliceTallStrips}
                onChange={(e) => setAutoSliceTallStrips(e.target.checked)}
                className="accent-[var(--sovu-accent)]"
              />
              <span>Auto-fit 16:9</span>
            </label>

            <button
              type="submit"
              disabled={isIngesting || isAutoBuilding}
              data-testid="manhwa-scrape-btn"
              className="inline-flex items-center gap-2 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-4 py-2.5 text-xs font-semibold text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-accent)] disabled:opacity-50 cursor-pointer"
            >
              {isIngesting ? (
                <Loader2 className="h-4 w-4 animate-spin text-[var(--sovu-accent-text)]" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4 text-[var(--sovu-accent-text)]" aria-hidden="true" />
              )}
              <span>{isIngesting ? 'Loading...' : 'Scrape URL'}</span>
            </button>
          </div>
        </form>

        {(statusNotice || errorNotice) && (
          <div
            className={`mt-3 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2 text-xs ${
              errorNotice
                ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300'
                : 'border-[var(--sovu-accent)]/40 bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
            }`}
          >
            <span>{errorNotice || statusNotice}</span>
            <button
              type="button"
              onClick={() => {
                setErrorNotice(null);
                setStatusNotice(null);
              }}
              aria-label="Dismiss notice"
              className="shrink-0 opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Story Parts Bar & Continuous Full Build Trigger */}
      <div className="mt-4 flex items-center justify-between gap-3 overflow-x-auto pb-1">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--sovu-muted)] shrink-0">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Story Parts ({totalProjectPages} pages · {formatManhwaDuration(totalProjectDurationSec)}):</span>
          </span>
          {project.modules.map((mod) => {
            const selected = mod.id === activeModule.id;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => {
                  stopPreviewPlayback();
                  onUpdateProject((prev) => ({ ...prev, activeModuleId: mod.id }));
                  setSelectedSceneId(mod.scenes[0]?.id ?? null);
                }}
                className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selected
                    ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                    : 'border-[var(--sovu-border)] bg-[var(--sovu-surface)] text-[var(--sovu-text-soft)] hover:border-[var(--sovu-border-strong)]'
                }`}
              >
                <span>Part {mod.index}</span>
                <span className="opacity-75">
                  ({mod.scenes.length}p · {formatManhwaDuration(computeModuleDurationSec(mod))})
                </span>
                {mod.status === 'ready' && (
                  <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
                )}
              </button>
            );
          })}

          {totalProjectPages > 0 && (
            <button
              type="button"
              data-testid="manhwa-complete-all-btn"
              onClick={() =>
                void runContinuousStoryPipeline(undefined, {
                  forceRescript: Boolean(project.masterRenderUrl),
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-opacity whitespace-nowrap shrink-0 cursor-pointer ${
                isAutoBuilding
                  ? 'bg-rose-500 text-white'
                  : 'bg-[var(--sovu-accent)] text-[var(--sovu-accent-fg)] hover:opacity-90'
              }`}
            >
              {isAutoBuilding ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Stop Build</span>
                </>
              ) : (
                <>
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {project.masterRenderUrl ? 'Rebuild Full Story MP4' : `Build Continuous Story (${targetMinutes > 0 ? `${targetMinutes}m` : 'Auto'})`}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {pipelineProgress && (
        <div
          data-testid="manhwa-parallel-pipeline-bar"
          className="mt-3 rounded-xl border border-[var(--sovu-accent)]/45 bg-[var(--sovu-surface)] px-4 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--sovu-text)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" aria-hidden="true" />
                <span>{pipelineProgress.renderingLabel}</span>
              </span>
              {pipelineProgress.scriptingLabel && (
                <span className="text-[var(--sovu-accent-text)]">
                  · {pipelineProgress.scriptingLabel}
                </span>
              )}
            </div>
            <span className="font-semibold tabular-nums text-[var(--sovu-muted)]">
              {pipelineProgress.completedCount}/{pipelineProgress.totalCount} parts
            </span>
          </div>
        </div>
      )}

      {/* Main Studio Grid: 16:9 Preview + Final Video (Left) | Clean Output Controls (Right) */}
      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {/* Master Combined Continuous Full-Story MP4 Player */}
          {project.masterRenderUrl && (
            <div className="rounded-2xl border border-emerald-500/45 bg-[var(--sovu-surface)] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--sovu-text)]">
                    Continuous Full Story MP4 · {project.title}
                  </h2>
                  <p className="text-xs text-[var(--sovu-muted)]">
                    Total Duration: {formatManhwaDuration(project.masterRenderDurationSec ?? 0)} · Size:{' '}
                    {formatFileSize(project.masterRenderSizeBytes)} · {totalProjectPages} pages
                  </p>
                </div>
                <a
                  href={`${project.masterRenderUrl}?download=1`}
                  download={project.masterRenderFileName || 'manhwa-full-story.mp4'}
                  data-testid="manhwa-download-master-btn"
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download Full Story MP4</span>
                </a>
              </div>
              <video
                key={project.masterRenderUrl}
                src={project.masterRenderUrl}
                controls
                playsInline
                className="aspect-video w-full rounded-xl bg-black"
              />
            </div>
          )}

          {/* 16:9 Live Preview Stage */}
          <div className="overflow-hidden rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sovu-border)] px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs text-[var(--sovu-text-soft)]">
                <Monitor className="h-4 w-4 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                <span className="font-medium">16:9 Story Preview</span>
                <span className="text-[var(--sovu-muted)]">·</span>
                <span className="text-[var(--sovu-muted)]">
                  {activeScene
                    ? `Page ${activeSceneIndex + 1}/${activeModule.scenes.length}`
                    : 'No pages loaded'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!activeScene}
                  onClick={() => void handleTogglePlayScene()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-1 text-xs font-medium text-[var(--sovu-text)] hover:border-[var(--sovu-accent)] disabled:opacity-40 cursor-pointer"
                >
                  {isPreviewPlaying && !isPreviewLoopingModule ? (
                    <Pause className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" />
                  ) : (
                    <Play className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" />
                  )}
                  <span>{isPreviewPlaying && !isPreviewLoopingModule ? 'Stop' : 'Preview Page'}</span>
                </button>
                <button
                  type="button"
                  disabled={activeModule.scenes.length === 0}
                  onClick={() => void handleTogglePlayFullModule()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] px-3 py-1 text-xs font-medium text-[var(--sovu-accent-text)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {isPreviewLoopingModule ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                  <span>{isPreviewLoopingModule ? 'Stop Part' : `Play Part (${formatManhwaDuration(moduleDuration)})`}</span>
                </button>
              </div>
            </div>

            <div className="relative aspect-video w-full overflow-hidden bg-[#07090d]">
              {activeScene ? (
                <>
                  <div className="absolute inset-0">
                    <AnimeMotionStage
                      imageUrl={activeScene.imageUrl}
                      title={activeScene.title}
                      naturalWidth={activeScene.naturalWidth}
                      naturalHeight={activeScene.naturalHeight}
                      aspectMode={aspectMode}
                      motion={activeScene.motion}
                      focalPoint={activeScene.focalPoint}
                      durationSec={activeScene.durationSec}
                      isPlaying={isPreviewPlaying}
                    />
                  </div>

                  {activeModule.showSubtitles && activeScene.subtitle && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-6">
                      <div className="max-w-[88%] rounded-lg bg-black/75 px-3.5 py-1.5 text-center text-xs sm:text-sm font-medium text-white shadow-lg backdrop-blur-sm">
                        {activeScene.subtitle}
                      </div>
                    </div>
                  )}

                  {activeModule.scenes.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="Previous page"
                        onClick={() => {
                          const prevIdx =
                            (activeSceneIndex - 1 + activeModule.scenes.length) %
                            activeModule.scenes.length;
                          setSelectedSceneId(activeModule.scenes[prevIdx].id);
                        }}
                        className="absolute left-3 top-1/2 z-20 -translate-y-1/2 rounded-full bg-black/55 p-2 text-white hover:bg-black/80 cursor-pointer"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next page"
                        onClick={() => {
                          const nextIdx = (activeSceneIndex + 1) % activeModule.scenes.length;
                          setSelectedSceneId(activeModule.scenes[nextIdx].id);
                        }}
                        className="absolute right-3 top-1/2 z-20 -translate-y-1/2 rounded-full bg-black/55 p-2 text-white hover:bg-black/80 cursor-pointer"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <Film className="h-10 w-10 text-[var(--sovu-accent-text)] opacity-80" aria-hidden="true" />
                  <div>
                    <p className="font-display text-base font-medium text-white">
                      16:9 Manhwa Story Engine
                    </p>
                    <p className="mt-1 max-w-md text-xs text-slate-300">
                      Click &ldquo;Upload All Pages / PDF&rdquo; or paste a chapter link — Sovu builds one continuous 30–60 minute video automatically.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {activeModule.scenes.length > 0 && (
              <div className="border-t border-[var(--sovu-border)] bg-[var(--sovu-bg)]/60 p-3">
                <div className="flex gap-2.5 overflow-x-auto pb-1">
                  {activeModule.scenes.map((sc, idx) => {
                    const isSelected = activeScene?.id === sc.id;
                    return (
                      <div
                        key={sc.id}
                        className={`group relative w-28 shrink-0 overflow-hidden rounded-xl border transition-all ${
                          isSelected
                            ? 'border-[var(--sovu-accent)] ring-2 ring-[var(--sovu-accent-soft)]'
                            : 'border-[var(--sovu-border)] hover:border-[var(--sovu-border-strong)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedSceneId(sc.id)}
                          className="block w-full text-left cursor-pointer"
                        >
                          <div className="relative aspect-video w-full overflow-hidden bg-black">
                            <img
                              src={sc.imageUrl}
                              alt={sc.title}
                              className="h-full w-full object-cover"
                            />
                            <span className="absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              #{idx + 1}
                            </span>
                            <span className="absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-white">
                              {sc.durationSec}s
                            </span>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteScene(sc.id)}
                          aria-label="Delete scene"
                          className="absolute right-1 top-1 hidden rounded bg-black/80 p-1 text-red-400 group-hover:block cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Individual Part Download (if needed cleanly) */}
          {activeModule.lastRenderUrl && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-4 py-3 text-xs">
              <span className="text-[var(--sovu-text)]">
                Part {activeModule.index} Ready ({formatManhwaDuration(activeModule.lastRenderDurationSec ?? 0)} · {formatFileSize(activeModule.lastRenderSizeBytes)})
              </span>
              <a
                href={`${activeModule.lastRenderUrl}?download=1`}
                download={activeModule.lastRenderFileName || `manhwa-part-${activeModule.index}.mp4`}
                data-testid="manhwa-download-mp4-btn"
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 font-medium text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/20"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download Part {activeModule.index}</span>
              </a>
            </div>
          )}
        </div>

        {/* Right: Essential 30/60-Min Story Length & Export Controls Only */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-4 space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--sovu-text)]">
                Full Story Duration
              </h2>
              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-2">
                {TARGET_DURATION_OPTIONS.map((opt) => {
                  const selected = targetMinutes === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        onUpdateProject((prev) => ({
                          ...prev,
                          targetDurationMinutes: opt.value,
                          updatedAt: new Date().toISOString(),
                        }))
                      }
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                          : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] text-[var(--sovu-text-soft)] hover:border-[var(--sovu-border-strong)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--sovu-muted)]">
                Laptop 16:9 Display Style
              </label>
              <div className="mt-1.5 grid grid-cols-1 gap-1.5">
                {ASPECT_MODE_OPTIONS.map((opt) => {
                  const selected = activeModule.aspectMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => applyAllModulesSettings({ aspectMode: opt.value as ManhwaAspectMode })}
                      className={`rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)]'
                          : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] hover:border-[var(--sovu-border-strong)]'
                      }`}
                    >
                      <div className="text-xs font-medium text-[var(--sovu-text)]">{opt.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {activeScene && (
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-medium text-[var(--sovu-muted)]">
                    Page {activeSceneIndex + 1} AI Story Script ({activeScene.durationSec}s)
                  </label>
                </div>
                <textarea
                  rows={4}
                  value={activeScene.narration}
                  onChange={(e) => {
                    const nextText = e.target.value;
                    updateActiveScene((s) => ({
                      ...s,
                      narration: nextText,
                      subtitle: nextText.trim().slice(0, 90),
                      durationSec: estimateNarrationDurationSec(nextText),
                    }));
                  }}
                  placeholder="AI will analyze the panel dialogues and write your YouTube story narration here..."
                  className="mt-1 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-2 text-xs leading-relaxed text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[var(--sovu-muted)]">
                  Video Quality
                </label>
                <select
                  value={activeModule.resolution}
                  onChange={(e) =>
                    applyAllModulesSettings({ resolution: e.target.value as ManhwaResolution })
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                >
                  <option value="1080p">1080p Full HD</option>
                  <option value="720p">720p Fast HD</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--sovu-muted)]">
                  Story Language
                </label>
                <select
                  value={activeModule.language}
                  onChange={(e) =>
                    applyAllModulesSettings({ language: e.target.value as LanguagePreference })
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                >
                  <option value="mix">Hindi + English</option>
                  <option value="hindi">Hindi (Devanagari)</option>
                  <option value="hinglish_roman">Roman Hinglish</option>
                  <option value="english">English</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--sovu-muted)]">
                  Narrator Voice
                </label>
                <select
                  value={activeModule.voiceName}
                  onChange={(e) =>
                    applyAllModulesSettings({ voiceName: e.target.value as JarvisVoiceName })
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                >
                  {VOICE_CATALOG.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--sovu-muted)]">
                  Vocal Tone
                </label>
                <select
                  value={activeModule.voiceTone}
                  onChange={(e) =>
                    applyAllModulesSettings({ voiceTone: e.target.value as VoiceTonePreset })
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                >
                  {VOICE_TONE_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-2">
                <label className="block text-[11px] font-medium text-[var(--sovu-muted)]">
                  Background Music (Halka BGM)
                </label>
                <select
                  data-testid="manhwa-bgm-select"
                  value={activeModule.bgmPreset ?? 'soft_story'}
                  onChange={(e) => {
                    const nextBgm = e.target.value as ManhwaBgmPreset;
                    applyAllModulesSettings({ bgmPreset: nextBgm });
                    if (isPreviewPlaying) {
                      bgmPlayerRef.current?.start(nextBgm);
                    }
                  }}
                  className="mt-1 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                >
                  {BGM_PRESET_OPTIONS.map((b) => (
                    <option key={b.value} value={b.value}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs text-[var(--sovu-text)] cursor-pointer">
              <span className="inline-flex items-center gap-2">
                <Subtitles className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                <span>Burn-in Subtitles</span>
              </span>
              <input
                type="checkbox"
                checked={activeModule.showSubtitles}
                onChange={(e) => applyAllModulesSettings({ showSubtitles: e.target.checked })}
                className="accent-[var(--sovu-accent)]"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
