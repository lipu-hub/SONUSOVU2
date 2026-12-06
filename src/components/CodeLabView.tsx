import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Code2,
  Eye,
  HelpCircle,
  Lightbulb,
  Monitor,
  Play,
  RotateCcw,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  buildSandboxDocument,
  CODE_LESSONS,
  TRACK_LABELS,
  type CodeLesson,
  type LessonTrack,
  type PracticeCheckResult,
  type SandboxConsoleEntry,
} from '../utils/webCompiler';
import {
  JupyterNotebookView,
  type ExternalPythonSnippet,
} from './JupyterNotebookView';

export interface ExternalCodeSnippet {
  nonce: number;
  language: 'html' | 'css' | 'js' | 'python';
  code: string;
}

interface CodeLabViewProps {
  onAskSovuForCodeHelp: (prompt: string) => void;
  externalSnippet?: ExternalCodeSnippet | null;
}

type EditorTab = 'html' | 'css' | 'js';
type TrackFilter = 'all' | LessonTrack;
type CodeLabMode = 'web' | 'notebook';

const CODE_LAB_STORAGE_KEY = 'sovu_code_lab_v1';

interface StoredLabState {
  lessonId: string;
  drafts: Record<string, { html: string; css: string; js: string }>;
  completedIds: string[];
}

function loadStoredLabState(): StoredLabState {
  try {
    const raw = localStorage.getItem(CODE_LAB_STORAGE_KEY);
    if (!raw) {
      return { lessonId: CODE_LESSONS[0].id, drafts: {}, completedIds: [] };
    }
    const parsed = JSON.parse(raw) as Partial<StoredLabState>;
    const validLesson =
      typeof parsed.lessonId === 'string' && CODE_LESSONS.some((l) => l.id === parsed.lessonId)
        ? parsed.lessonId
        : CODE_LESSONS[0].id;
    return {
      lessonId: validLesson,
      drafts: parsed.drafts && typeof parsed.drafts === 'object' ? parsed.drafts : {},
      completedIds: Array.isArray(parsed.completedIds) ? parsed.completedIds : [],
    };
  } catch {
    return { lessonId: CODE_LESSONS[0].id, drafts: {}, completedIds: [] };
  }
}

function getLessonInitialCode(
  lesson: CodeLesson,
  drafts: Record<string, { html: string; css: string; js: string }>
) {
  const saved = drafts[lesson.id];
  if (saved) {
    return {
      html: typeof saved.html === 'string' ? saved.html : lesson.starterHtml,
      css: typeof saved.css === 'string' ? saved.css : lesson.starterCss,
      js: typeof saved.js === 'string' ? saved.js : lesson.starterJs,
    };
  }
  return {
    html: lesson.starterHtml,
    css: lesson.starterCss,
    js: lesson.starterJs,
  };
}

export const CodeLabView: React.FC<CodeLabViewProps> = ({
  onAskSovuForCodeHelp,
  externalSnippet,
}) => {
  const initialStored = useMemo(() => loadStoredLabState(), []);
  const [labMode, setLabMode] = useState<CodeLabMode>(() =>
    externalSnippet?.language === 'python' ? 'notebook' : 'web'
  );
  const [pythonSnippet, setPythonSnippet] = useState<ExternalPythonSnippet | null>(() =>
    externalSnippet?.language === 'python'
      ? { nonce: externalSnippet.nonce, code: externalSnippet.code }
      : null
  );
  const [selectedLessonId, setSelectedLessonId] = useState<string>(initialStored.lessonId);
  const [trackFilter, setTrackFilter] = useState<TrackFilter>('all');
  const [drafts, setDrafts] = useState<
    Record<string, { html: string; css: string; js: string }>
  >(initialStored.drafts);
  const [completedIds, setCompletedIds] = useState<string[]>(initialStored.completedIds);

  const activeLesson = useMemo(
    () => CODE_LESSONS.find((l) => l.id === selectedLessonId) ?? CODE_LESSONS[0],
    [selectedLessonId]
  );

  const initialCode = useMemo(
    () => getLessonInitialCode(activeLesson, initialStored.drafts),
    // Only evaluate once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [htmlCode, setHtmlCode] = useState<string>(initialCode.html);
  const [cssCode, setCssCode] = useState<string>(initialCode.css);
  const [jsCode, setJsCode] = useState<string>(initialCode.js);
  const [activeEditorTab, setActiveEditorTab] = useState<EditorTab>('html');

  const [autoRun, setAutoRun] = useState<boolean>(true);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [showHint, setShowHint] = useState<boolean>(false);
  const [checkResult, setCheckResult] = useState<PracticeCheckResult | null>(null);

  const [consoleLogs, setConsoleLogs] = useState<SandboxConsoleEntry[]>([]);
  const [compiledDoc, setCompiledDoc] = useState<string>(() =>
    buildSandboxDocument(initialCode.html, initialCode.css, initialCode.js, 'run-init')
  );
  const [compileNonce, setCompileNonce] = useState<number>(1);
  const activeRunIdRef = useRef<string>('run-init');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastHandledExternalNonceRef = useRef<number>(0);

  // Persist drafts and completion status
  useEffect(() => {
    try {
      const nextDrafts = {
        ...drafts,
        [selectedLessonId]: { html: htmlCode, css: cssCode, js: jsCode },
      };
      localStorage.setItem(
        CODE_LAB_STORAGE_KEY,
        JSON.stringify({
          lessonId: selectedLessonId,
          drafts: nextDrafts,
          completedIds,
        })
      );
    } catch {
      // Ignore storage limits
    }
  }, [selectedLessonId, htmlCode, cssCode, jsCode, drafts, completedIds]);

  const runCode = useCallback(
    (nextHtml = htmlCode, nextCss = cssCode, nextJs = jsCode) => {
      const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeRunIdRef.current = runId;
      setConsoleLogs([]);
      setCompiledDoc(buildSandboxDocument(nextHtml, nextCss, nextJs, runId));
      setCompileNonce((n) => n + 1);
    },
    [htmlCode, cssCode, jsCode]
  );

  // Receive external snippet sent from Sovu Chat ("Try in Code Lab")
  useEffect(() => {
    if (!externalSnippet || externalSnippet.nonce === lastHandledExternalNonceRef.current) {
      return;
    }
    lastHandledExternalNonceRef.current = externalSnippet.nonce;

    if (externalSnippet.language === 'python') {
      setLabMode('notebook');
      setPythonSnippet({
        nonce: externalSnippet.nonce,
        code: externalSnippet.code,
      });
      return;
    }

    setLabMode('web');
    const sandboxLesson =
      CODE_LESSONS.find((l) => l.id === 'free-sandbox') ?? CODE_LESSONS[CODE_LESSONS.length - 1];
    const nextHtml =
      externalSnippet.language === 'html' ? externalSnippet.code : sandboxLesson.starterHtml;
    const nextCss =
      externalSnippet.language === 'css' ? externalSnippet.code : sandboxLesson.starterCss;
    const nextJs =
      externalSnippet.language === 'js' ? externalSnippet.code : sandboxLesson.starterJs;

    setSelectedLessonId(sandboxLesson.id);
    setTrackFilter('all');
    setHtmlCode(nextHtml);
    setCssCode(nextCss);
    setJsCode(nextJs);
    setActiveEditorTab(externalSnippet.language);
    setCheckResult(null);
    setShowHint(false);
    runCode(nextHtml, nextCss, nextJs);
  }, [externalSnippet, runCode]);

  // Listen strictly to console/error events emitted by our sandboxed iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const payload = event.data as Record<string, unknown> | null;
      if (
        !payload ||
        typeof payload !== 'object' ||
        payload.source !== 'sovu-code-sandbox' ||
        payload.runId !== activeRunIdRef.current
      ) {
        return;
      }

      const rawLevel = payload.level;
      const level: SandboxConsoleEntry['level'] =
        rawLevel === 'warn' || rawLevel === 'error' || rawLevel === 'info' ? rawLevel : 'log';
      const message = typeof payload.message === 'string' ? payload.message : '';
      const timestamp = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      setConsoleLogs((prev) => [
        ...prev.slice(-80),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          level,
          message,
          timestamp,
        },
      ]);
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  // Auto-run with gentle 350ms debounce when Auto-Run is enabled
  useEffect(() => {
    if (!autoRun) return;
    const timer = window.setTimeout(() => {
      runCode(htmlCode, cssCode, jsCode);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [autoRun, htmlCode, cssCode, jsCode, runCode]);

  const handleSelectLesson = (lessonId: string) => {
    const nextDrafts = {
      ...drafts,
      [selectedLessonId]: { html: htmlCode, css: cssCode, js: jsCode },
    };
    setDrafts(nextDrafts);
    const target = CODE_LESSONS.find((l) => l.id === lessonId) ?? CODE_LESSONS[0];
    const nextCode = getLessonInitialCode(target, nextDrafts);
    setSelectedLessonId(target.id);
    setHtmlCode(nextCode.html);
    setCssCode(nextCode.css);
    setJsCode(nextCode.js);
    setCheckResult(null);
    setShowHint(false);
    if (target.track === 'html') setActiveEditorTab('html');
    else if (target.track === 'css') setActiveEditorTab('css');
    else if (target.track === 'js') setActiveEditorTab('js');
    runCode(nextCode.html, nextCode.css, nextCode.js);
  };

  const handleResetLesson = () => {
    setHtmlCode(activeLesson.starterHtml);
    setCssCode(activeLesson.starterCss);
    setJsCode(activeLesson.starterJs);
    setDrafts((prev) => {
      const copy = { ...prev };
      delete copy[activeLesson.id];
      return copy;
    });
    setCheckResult(null);
    runCode(activeLesson.starterHtml, activeLesson.starterCss, activeLesson.starterJs);
  };

  const handleCheckPracticeTask = () => {
    const result = activeLesson.checkTask({
      html: htmlCode,
      css: cssCode,
      js: jsCode,
    });
    setCheckResult(result);
    if (result.passed && !completedIds.includes(activeLesson.id)) {
      setCompletedIds((prev) => [...prev, activeLesson.id]);
    }
  };

  const handleAskSovu = () => {
    const errorLines = consoleLogs
      .filter((entry) => entry.level === 'error')
      .map((entry) => entry.message)
      .slice(0, 5);

    const prompt = [
      `Dost, main Sovu Code Lab mein "${activeLesson.title}" practice kar raha hoon. Mere code ko check karke simple Hinglish mein samjhao ya agar bug hai toh fix batao:`,
      '',
      'HTML:',
      '```html',
      htmlCode,
      '```',
      'CSS:',
      '```css',
      cssCode,
      '```',
      'JavaScript:',
      '```javascript',
      jsCode,
      '```',
      errorLines.length > 0 ? `\nConsole Errors:\n${errorLines.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    onAskSovuForCodeHelp(prompt);
  };

  const filteredLessons = useMemo(
    () =>
      trackFilter === 'all'
        ? CODE_LESSONS
        : CODE_LESSONS.filter((l) => l.track === trackFilter),
    [trackFilter]
  );

  const activeValue =
    activeEditorTab === 'html' ? htmlCode : activeEditorTab === 'css' ? cssCode : jsCode;

  const setActiveValue = (next: string) => {
    setCheckResult(null);
    if (activeEditorTab === 'html') setHtmlCode(next);
    else if (activeEditorTab === 'css') setCssCode(next);
    else setJsCode(next);
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      runCode(htmlCode, cssCode, jsCode);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = `${activeValue.slice(0, start)}  ${activeValue.slice(end)}`;
      setActiveValue(updated);
      window.requestAnimationFrame(() => {
        target.selectionStart = start + 2;
        target.selectionEnd = start + 2;
      });
    }
  };

  const lineCount = activeValue.split('\n').length;
  const errorCount = consoleLogs.filter((l) => l.level === 'error').length;

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-5 sm:px-6">
      {/* Header & Workspace Mode Switcher */}
      <div className="mb-5 flex flex-col gap-4 border-b border-[var(--sovu-border)] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[var(--sovu-text)]">
            {labMode === 'notebook'
              ? 'Python & Visualization Notebook'
              : 'HTML, CSS & JS Code Lab'}
          </h1>
          <p className="mt-1 text-sm text-[var(--sovu-muted)]">
            {labMode === 'notebook'
              ? 'Jupyter-style interactive Python notebook — Matplotlib, NumPy aur Pandas charts seedha browser mein run karein.'
              : 'Live browser compiler aur step-by-step practice studio — code likho, Run dabao, aur turant output dekho.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Code Lab mode"
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-1"
          >
            <button
              type="button"
              data-testid="codelab-mode-web"
              onClick={() => setLabMode('web')}
              aria-pressed={labMode === 'web'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                labMode === 'web'
                  ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                  : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>HTML / CSS / JS</span>
            </button>

            <button
              type="button"
              data-testid="codelab-mode-notebook"
              onClick={() => setLabMode('notebook')}
              aria-pressed={labMode === 'notebook'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                labMode === 'notebook'
                  ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                  : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Python Notebook (Jupyter)</span>
            </button>
          </div>

          {labMode === 'web' && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--sovu-muted)] tabular-nums">
              <span>
                {completedIds.length} / {CODE_LESSONS.length} practiced
              </span>
            </div>
          )}
        </div>
      </div>

      {labMode === 'notebook' ? (
        <JupyterNotebookView
          onAskSovuForCodeHelp={onAskSovuForCodeHelp}
          externalSnippet={pythonSnippet}
        />
      ) : (
        <>
          {/* Lesson & Action Toolbar */}
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Filter coding lessons by topic"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] p-1"
          >
            {(
              [
                { id: 'all', label: 'All Topics' },
                { id: 'html', label: 'HTML' },
                { id: 'css', label: 'CSS' },
                { id: 'js', label: 'JavaScript' },
                { id: 'project', label: 'Free Sandbox' },
              ] as const
            ).map((tab) => {
              const active = trackFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`codelab-track-${tab.id}`}
                  onClick={() => setTrackFilter(tab.id)}
                  aria-pressed={active}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                      : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="codelab-autorun-btn"
              onClick={() => setAutoRun((v) => !v)}
              aria-pressed={autoRun}
              className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoRun
                  ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                  : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
              }`}
            >
              Auto-Run: {autoRun ? 'On' : 'Off'}
            </button>

            <button
              type="button"
              data-testid="codelab-reset-btn"
              onClick={handleResetLesson}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-border-strong)] hover:bg-[var(--sovu-surface-2)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>

            <button
              type="button"
              data-testid="codelab-ask-sovu-btn"
              onClick={handleAskSovu}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-xs font-medium text-[var(--sovu-accent-text)] transition-colors hover:border-[var(--sovu-accent)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ask Sovu</span>
            </button>

            <button
              type="button"
              data-testid="codelab-run-btn"
              onClick={() => runCode(htmlCode, cssCode, jsCode)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--sovu-accent)] px-4 py-2 text-xs font-semibold text-[#111318] transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Code</span>
            </button>
          </div>
        </div>

        {/* Lesson Selector Row */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-[var(--sovu-border)] pt-3">
          <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-0">
            <label
              htmlFor="codelab-lesson-select"
              className="text-xs font-medium text-[var(--sovu-muted)] whitespace-nowrap shrink-0"
            >
              Lesson / Sandbox:
            </label>
            <select
              id="codelab-lesson-select"
              data-testid="codelab-lesson-select"
              value={activeLesson.id}
              onChange={(e) => handleSelectLesson(e.target.value)}
              className="min-w-[240px] max-w-full flex-1 sm:max-w-md rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
            >
              {filteredLessons.map((lesson) => {
                const isDone = completedIds.includes(lesson.id);
                return (
                  <option key={lesson.id} value={lesson.id}>
                    {isDone ? '[Done] ' : ''}
                    {lesson.title} ({TRACK_LABELS[lesson.track]})
                  </option>
                );
              })}
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs text-[var(--sovu-muted)] whitespace-nowrap shrink-0">
            <span>{TRACK_LABELS[activeLesson.track]}</span>
            <span aria-hidden="true">·</span>
            <span>{activeLesson.level}</span>
            {completedIds.includes(activeLesson.id) && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-medium text-emerald-500">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Completed</span>
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Two-Zone Split Workspace */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
        {/* Left Zone: Code Editor + Guided Practice Task */}
        <div className="flex flex-col gap-4 lg:col-span-6">
          <section
            aria-label="Code Editor"
            className="flex flex-col overflow-hidden rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-code-bg)]"
          >
            {/* File Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sovu-border)] bg-[var(--sovu-code-head)] px-3 py-2">
              <div role="tablist" aria-label="Code files" className="flex items-center gap-1">
                {(
                  [
                    { id: 'html', label: 'index.html' },
                    { id: 'css', label: 'styles.css' },
                    { id: 'js', label: 'script.js' },
                  ] as const
                ).map((fileTab) => {
                  const active = activeEditorTab === fileTab.id;
                  return (
                    <button
                      key={fileTab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`codelab-file-${fileTab.id}`}
                      onClick={() => setActiveEditorTab(fileTab.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                          : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
                      }`}
                    >
                      <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{fileTab.label}</span>
                    </button>
                  );
                })}
              </div>

              <span className="font-mono text-[11px] text-[var(--sovu-muted)] tabular-nums">
                {lineCount} lines · {activeValue.length} chars
              </span>
            </div>

            {/* Code Input Area */}
            <textarea
              aria-label={`${activeEditorTab.toUpperCase()} code editor`}
              data-testid="codelab-editor-textarea"
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              value={activeValue}
              onChange={(e) => setActiveValue(e.target.value)}
              onKeyDown={handleEditorKeyDown}
              rows={15}
              className="min-h-[340px] w-full resize-y bg-transparent p-4 font-mono text-[13.5px] leading-relaxed text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:outline-none"
              placeholder={`Write your ${activeEditorTab.toUpperCase()} code here...`}
            />
          </section>

          {/* Guided Lesson & Practice Challenge Box */}
          <section
            aria-label="Practice Guide"
            data-testid="codelab-practice-card"
            className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-sm font-semibold text-[var(--sovu-text)]">
                  Practice Goal
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--sovu-text-soft)]">
                  {activeLesson.goal}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--sovu-muted)]">
                  {activeLesson.conceptNote}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="codelab-hint-btn"
                  onClick={() => setShowHint((h) => !h)}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-1.5 text-xs font-medium text-[var(--sovu-muted)] hover:text-[var(--sovu-text)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Lightbulb className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                  <span>{showHint ? 'Hide Hint' : 'Hint'}</span>
                </button>

                <button
                  type="button"
                  data-testid="codelab-check-task-btn"
                  onClick={handleCheckPracticeTask}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--sovu-accent-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--sovu-accent-text)] transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Check Task</span>
                </button>
              </div>
            </div>

            {showHint && (
              <div
                data-testid="codelab-hint-box"
                className="mt-3 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2.5 font-mono text-xs text-[var(--sovu-text-soft)]"
              >
                {activeLesson.hint}
              </div>
            )}

            {checkResult && (
              <div
                role="status"
                data-testid="codelab-check-result"
                className={`mt-3 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                  checkResult.passed
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-500'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-500'
                }`}
              >
                {checkResult.passed ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{checkResult.feedback}</span>
              </div>
            )}
          </section>
        </div>

        {/* Right Zone: Live Browser Output + JavaScript Console */}
        <div className="flex flex-col gap-4 lg:col-span-6">
          {/* Live Preview Panel */}
          <section
            aria-label="Live Output Preview"
            className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--sovu-border)] bg-[var(--sovu-code-head)] px-3.5 py-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--sovu-text)]">
                <Eye className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                <span>Live Output</span>
              </div>

              <div
                role="group"
                aria-label="Preview viewport size"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--sovu-border)] bg-[var(--sovu-bg)] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setPreviewDevice('desktop')}
                  aria-pressed={previewDevice === 'desktop'}
                  title="Desktop preview width"
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    previewDevice === 'desktop'
                      ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                      : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
                  }`}
                >
                  <Monitor className="h-3 w-3" aria-hidden="true" />
                  <span>Desktop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice('mobile')}
                  aria-pressed={previewDevice === 'mobile'}
                  title="Mobile preview width"
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    previewDevice === 'mobile'
                      ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                      : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
                  }`}
                >
                  <Smartphone className="h-3 w-3" aria-hidden="true" />
                  <span>Mobile</span>
                </button>
              </div>
            </div>

            <div className="flex flex-1 justify-center bg-[var(--sovu-surface-2)] p-3">
              <iframe
                key={compileNonce}
                ref={iframeRef}
                data-testid="codelab-preview-iframe"
                title="HTML CSS JS Live Preview"
                sandbox="allow-scripts"
                srcDoc={compiledDoc}
                className={`min-h-[300px] h-full rounded-xl border border-[var(--sovu-border)] bg-white transition-[width] duration-200 ${
                  previewDevice === 'mobile' ? 'w-[375px] max-w-full' : 'w-full'
                }`}
              />
            </div>
          </section>

          {/* JavaScript Console Panel */}
          <section
            aria-label="JavaScript Console"
            data-testid="codelab-console"
            className="overflow-hidden rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-code-bg)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--sovu-border)] bg-[var(--sovu-code-head)] px-3.5 py-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--sovu-text)]">
                <Terminal className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                <span>Console</span>
                <span className="font-mono text-[11px] text-[var(--sovu-muted)] tabular-nums">
                  ({consoleLogs.length} entries{errorCount > 0 ? ` · ${errorCount} errors` : ''})
                </span>
              </div>

              <button
                type="button"
                data-testid="codelab-console-clear"
                onClick={() => setConsoleLogs([])}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--sovu-muted)] transition-colors hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>

            <div className="max-h-[168px] min-h-[116px] overflow-y-auto p-3 font-mono text-xs">
              {consoleLogs.length === 0 ? (
                <p className="text-[var(--sovu-muted)]">
                  console.log(...) output aur JavaScript errors yahan dikhenge.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {consoleLogs.map((entry) => (
                    <li
                      key={entry.id}
                      className={`flex items-start gap-2 rounded-lg px-2 py-1 ${
                        entry.level === 'error'
                          ? 'bg-rose-500/10 text-rose-500'
                          : entry.level === 'warn'
                            ? 'bg-amber-500/10 text-amber-500'
                            : 'text-[var(--sovu-text-soft)]'
                      }`}
                    >
                      <span className="shrink-0 font-semibold uppercase tabular-nums">
                        [{entry.level}]
                      </span>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                        {entry.message}
                      </span>
                      <span className="shrink-0 text-[10px] text-[var(--sovu-muted)] tabular-nums">
                        {entry.timestamp}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
