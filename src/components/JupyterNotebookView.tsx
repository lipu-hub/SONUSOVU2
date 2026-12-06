import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Download,
  Eraser,
  FileText,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  buildIpynbExportPayload,
  instantiateTemplateCells,
  PYTHON_NOTEBOOK_TEMPLATES,
  type NotebookCell,
  type NotebookCellOutput,
} from '../utils/pythonNotebook';
import { RichReplyText } from './RichReplyText';

export interface ExternalPythonSnippet {
  nonce: number;
  code: string;
}

interface JupyterNotebookViewProps {
  onAskSovuForCodeHelp: (prompt: string) => void;
  externalSnippet?: ExternalPythonSnippet | null;
}

type KernelStatus = 'idle' | 'loading' | 'ready' | 'busy' | 'error';

const JUPYTER_STORAGE_KEY = 'sovu_jupyter_lab_v1';

interface StoredJupyterState {
  templateId: string;
  cellsByTemplate: Record<string, Array<{ id: string; kind: 'code' | 'markdown'; source: string }>>;
}

function loadStoredNotebookState(): StoredJupyterState {
  try {
    const raw = localStorage.getItem(JUPYTER_STORAGE_KEY);
    if (!raw) {
      return { templateId: PYTHON_NOTEBOOK_TEMPLATES[0].id, cellsByTemplate: {} };
    }
    const parsed = JSON.parse(raw) as Partial<StoredJupyterState>;
    const templateId =
      typeof parsed.templateId === 'string' &&
      PYTHON_NOTEBOOK_TEMPLATES.some((t) => t.id === parsed.templateId)
        ? parsed.templateId
        : PYTHON_NOTEBOOK_TEMPLATES[0].id;
    return {
      templateId,
      cellsByTemplate:
        parsed.cellsByTemplate && typeof parsed.cellsByTemplate === 'object'
          ? parsed.cellsByTemplate
          : {},
    };
  } catch {
    return { templateId: PYTHON_NOTEBOOK_TEMPLATES[0].id, cellsByTemplate: {} };
  }
}

export const JupyterNotebookView: React.FC<JupyterNotebookViewProps> = ({
  onAskSovuForCodeHelp,
  externalSnippet,
}) => {
  const initialStored = useMemo(() => loadStoredNotebookState(), []);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(initialStored.templateId);

  const activeTemplate = useMemo(
    () =>
      PYTHON_NOTEBOOK_TEMPLATES.find((t) => t.id === selectedTemplateId) ??
      PYTHON_NOTEBOOK_TEMPLATES[0],
    [selectedTemplateId]
  );

  const [cells, setCells] = useState<NotebookCell[]>(() => {
    const saved = initialStored.cellsByTemplate[activeTemplate.id];
    if (Array.isArray(saved) && saved.length > 0) {
      return saved.map((c) => ({
        id: c.id,
        kind: c.kind === 'markdown' ? 'markdown' : 'code',
        source: c.source,
        executionCount: null,
        output: null,
      }));
    }
    return instantiateTemplateCells(activeTemplate);
  });

  const [editingMarkdownIds, setEditingMarkdownIds] = useState<Record<string, boolean>>({});
  const [kernelStatus, setKernelStatus] = useState<KernelStatus>('loading');
  const [kernelMessage, setKernelMessage] = useState<string>(
    'Starting Python + Matplotlib kernel...'
  );
  const [runningCellId, setRunningCellId] = useState<string | null>(null);
  const [isRunningAll, setIsRunningAll] = useState<boolean>(false);

  const executionCounterRef = useRef<number>(0);
  const workerRef = useRef<Worker | null>(null);
  const pendingResolversRef = useRef<
    Map<string, (output: NotebookCellOutput) => void>
  >(new Map());
  const cellTextareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const lastExternalNonceRef = useRef<number>(0);
  const cellsRef = useRef<NotebookCell[]>(cells);
  cellsRef.current = cells;

  const bootWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }

    for (const resolve of pendingResolversRef.current.values()) {
      resolve({
        stdout: '',
        stderr: '',
        error: 'Kernel restarted before cell completed.',
        result: null,
        images: [],
        durationMs: 0,
      });
    }
    pendingResolversRef.current.clear();
    setRunningCellId(null);
    setIsRunningAll(false);
    setKernelStatus('loading');
    setKernelMessage('Loading Python + NumPy + Matplotlib kernel...');

    const worker = new Worker('/pyodide-worker.js');
    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'status') {
        const status = msg.status;
        if (
          status === 'loading' ||
          status === 'ready' ||
          status === 'busy' ||
          status === 'error'
        ) {
          setKernelStatus(status);
        }
        if (typeof msg.message === 'string') {
          setKernelMessage(msg.message);
        }
        return;
      }

      if (msg.type === 'result' && typeof msg.runId === 'string') {
        const resolver = pendingResolversRef.current.get(msg.runId);
        if (resolver) {
          pendingResolversRef.current.delete(msg.runId);
          resolver({
            stdout: typeof msg.stdout === 'string' ? msg.stdout : '',
            stderr: typeof msg.stderr === 'string' ? msg.stderr : '',
            error: typeof msg.error === 'string' ? msg.error : null,
            result: (msg.result as NotebookCellOutput['result']) ?? null,
            images: Array.isArray(msg.images) ? (msg.images as string[]) : [],
            durationMs: typeof msg.durationMs === 'number' ? msg.durationMs : 0,
          });
        }
      }
    };

    worker.onerror = (err) => {
      setKernelStatus('error');
      setKernelMessage(err.message || 'Python Web Worker encountered an error.');
    };

    workerRef.current = worker;
    worker.postMessage({ type: 'init' });
  }, []);

  useEffect(() => {
    bootWorker();
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [bootWorker]);

  // Persist cell sources cleanly in localStorage (omitting heavy PNG output blobs)
  useEffect(() => {
    try {
      const existing = loadStoredNotebookState();
      existing.templateId = selectedTemplateId;
      existing.cellsByTemplate[selectedTemplateId] = cells.map((c) => ({
        id: c.id,
        kind: c.kind,
        source: c.source,
      }));
      localStorage.setItem(JUPYTER_STORAGE_KEY, JSON.stringify(existing));
    } catch {
      // Ignore storage limits
    }
  }, [selectedTemplateId, cells]);

  const executeSingleCell = useCallback(async (cellId: string): Promise<void> => {
    const target = cellsRef.current.find((c) => c.id === cellId);
    if (!target || target.kind !== 'code') return;

    if (!workerRef.current) {
      bootWorker();
    }

    const runId = `py-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setRunningCellId(cellId);

    const output = await new Promise<NotebookCellOutput>((resolve) => {
      pendingResolversRef.current.set(runId, resolve);
      workerRef.current?.postMessage({
        type: 'run',
        runId,
        cellId,
        code: target.source,
      });
    });

    executionCounterRef.current += 1;
    const count = executionCounterRef.current;

    setCells((prev) =>
      prev.map((c) =>
        c.id === cellId
          ? {
              ...c,
              executionCount: count,
              output,
            }
          : c
      )
    );
    setRunningCellId((curr) => (curr === cellId ? null : curr));
  }, [bootWorker]);

  // Handle Python snippets sent from Sovu Chat ("Open in Notebook")
  useEffect(() => {
    if (!externalSnippet || externalSnippet.nonce === lastExternalNonceRef.current) {
      return;
    }
    lastExternalNonceRef.current = externalSnippet.nonce;

    const blankTemplate =
      PYTHON_NOTEBOOK_TEMPLATES.find((t) => t.id === 'py-blank-notebook') ??
      PYTHON_NOTEBOOK_TEMPLATES[PYTHON_NOTEBOOK_TEMPLATES.length - 1];
    const newCellId = `cell-chat-${Date.now()}`;
    setSelectedTemplateId(blankTemplate.id);
    setCells([
      {
        id: newCellId,
        kind: 'code',
        source: externalSnippet.code,
        executionCount: null,
        output: null,
      },
    ]);
  }, [externalSnippet]);

  const handleSelectTemplate = (templateId: string) => {
    const target =
      PYTHON_NOTEBOOK_TEMPLATES.find((t) => t.id === templateId) ??
      PYTHON_NOTEBOOK_TEMPLATES[0];
    const stored = loadStoredNotebookState();
    const saved = stored.cellsByTemplate[target.id];

    setSelectedTemplateId(target.id);
    setEditingMarkdownIds({});
    if (Array.isArray(saved) && saved.length > 0) {
      setCells(
        saved.map((c) => ({
          id: c.id,
          kind: c.kind === 'markdown' ? 'markdown' : 'code',
          source: c.source,
          executionCount: null,
          output: null,
        }))
      );
    } else {
      setCells(instantiateTemplateCells(target));
    }
  };

  const handleResetTemplate = () => {
    executionCounterRef.current = 0;
    setEditingMarkdownIds({});
    setCells(instantiateTemplateCells(activeTemplate));
    bootWorker();
  };

  const handleRunAll = async () => {
    if (isRunningAll) return;
    setIsRunningAll(true);
    try {
      const codeCellIds = cellsRef.current
        .filter((c) => c.kind === 'code')
        .map((c) => c.id);
      for (const id of codeCellIds) {
        if (!workerRef.current) break;
        await executeSingleCell(id);
      }
    } finally {
      setIsRunningAll(false);
    }
  };

  const handleClearAllOutputs = () => {
    executionCounterRef.current = 0;
    setCells((prev) =>
      prev.map((c) => ({
        ...c,
        executionCount: null,
        output: null,
      }))
    );
  };

  const handleAddCell = (kind: 'code' | 'markdown', afterIndex?: number) => {
    const newCell: NotebookCell = {
      id: `cell-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      source: kind === 'code' ? '# Write Python code here\n' : '### Note\nWrite markdown note...',
      executionCount: null,
      output: null,
    };

    setCells((prev) => {
      if (typeof afterIndex !== 'number' || afterIndex < 0 || afterIndex >= prev.length) {
        return [...prev, newCell];
      }
      return [
        ...prev.slice(0, afterIndex + 1),
        newCell,
        ...prev.slice(afterIndex + 1),
      ];
    });

    if (kind === 'markdown') {
      setEditingMarkdownIds((prev) => ({ ...prev, [newCell.id]: true }));
    }

    window.requestAnimationFrame(() => {
      cellTextareaRefs.current[newCell.id]?.focus();
    });
  };

  const handleDeleteCell = (cellId: string) => {
    setCells((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((c) => c.id !== cellId);
    });
  };

  const handleMoveCell = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    setCells((prev) => {
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIndex, 0, moved);
      return copy;
    });
  };

  const handleExportIpynb = () => {
    const json = buildIpynbExportPayload(activeTemplate.title, cells);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTemplate.id}.ipynb`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadChart = (base64Png: string, cellIndex: number, figIndex: number) => {
    const a = document.createElement('a');
    a.href = `data:image/png;base64,${base64Png}`;
    a.download = `sovu-chart-cell${cellIndex + 1}-fig${figIndex + 1}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleAskSovu = () => {
    const codeSections = cells
      .filter((c) => c.kind === 'code')
      .map((c, idx) => {
        const errPart = c.output?.error ? `\nError:\n${c.output.error}` : '';
        return `Cell ${idx + 1}:\n\`\`\`python\n${c.source}\n\`\`\`${errPart}`;
      })
      .join('\n\n');

    onAskSovuForCodeHelp(
      `Dost, main Sovu Python Notebook mein "${activeTemplate.title}" practice kar raha hoon. Mere cells aur visualization logic ko simple Hinglish mein samjhao ya agar error hai toh fix batao:\n\n${codeSections}`
    );
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    cell: NotebookCell,
    index: number
  ) => {
    if (e.shiftKey && e.key === 'Enter') {
      e.preventDefault();
      if (cell.kind === 'code') {
        void executeSingleCell(cell.id);
      } else {
        setEditingMarkdownIds((prev) => ({ ...prev, [cell.id]: false }));
      }
      const nextCell = cells[index + 1];
      if (nextCell) {
        window.requestAnimationFrame(() => {
          cellTextareaRefs.current[nextCell.id]?.focus();
        });
      } else {
        handleAddCell('code', index);
      }
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (cell.kind === 'code') {
        void executeSingleCell(cell.id);
      } else {
        setEditingMarkdownIds((prev) => ({ ...prev, [cell.id]: false }));
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = `${cell.source.slice(0, start)}    ${cell.source.slice(end)}`;
      setCells((prev) =>
        prev.map((c) => (c.id === cell.id ? { ...c, source: updated } : c))
      );
      window.requestAnimationFrame(() => {
        target.selectionStart = start + 4;
        target.selectionEnd = start + 4;
      });
    }
  };

  return (
    <div data-testid="jupyter-notebook-view" className="space-y-4">
      {/* Notebook Control Toolbar */}
      <div className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-0">
            <label
              htmlFor="notebook-template-select"
              className="text-xs font-medium text-[var(--sovu-muted)] whitespace-nowrap shrink-0"
            >
              Notebook:
            </label>
            <select
              id="notebook-template-select"
              data-testid="notebook-template-select"
              value={activeTemplate.id}
              onChange={(e) => handleSelectTemplate(e.target.value)}
              className="min-w-[240px] max-w-full flex-1 sm:max-w-md rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
            >
              {PYTHON_NOTEBOOK_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.title} ({tpl.topic})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="notebook-add-code-btn"
              onClick={() => handleAddCell('code')}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-accent)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Code Cell</span>
            </button>

            <button
              type="button"
              data-testid="notebook-add-md-btn"
              onClick={() => handleAddCell('markdown')}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-accent)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Markdown</span>
            </button>

            <button
              type="button"
              data-testid="notebook-clear-outputs-btn"
              onClick={handleClearAllOutputs}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-muted)] transition-colors hover:text-[var(--sovu-text)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear Outputs</span>
            </button>

            <button
              type="button"
              data-testid="notebook-restart-kernel-btn"
              onClick={bootWorker}
              title="Restart Python Kernel (clears memory & stops running code)"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-border-strong)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              <span>Restart Kernel</span>
            </button>

            <button
              type="button"
              data-testid="notebook-reset-btn"
              onClick={handleResetTemplate}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-muted)] transition-colors hover:text-[var(--sovu-text)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>

            <button
              type="button"
              data-testid="notebook-export-ipynb-btn"
              onClick={handleExportIpynb}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-accent)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>.ipynb</span>
            </button>

            <button
              type="button"
              data-testid="notebook-ask-sovu-btn"
              onClick={handleAskSovu}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2 text-xs font-medium text-[var(--sovu-accent-text)] transition-colors hover:border-[var(--sovu-accent)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ask Sovu</span>
            </button>

            <button
              type="button"
              data-testid="notebook-run-all-btn"
              disabled={isRunningAll}
              onClick={() => void handleRunAll()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--sovu-accent)] px-4 py-2 text-xs font-semibold text-[#111318] transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isRunningAll ? 'Running All...' : 'Run All'}</span>
            </button>
          </div>
        </div>

        {/* Kernel Status & Shortcuts */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sovu-border)] pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-[var(--sovu-muted)]">
            <span
              data-testid="notebook-kernel-status"
              className={`inline-flex items-center gap-1.5 font-medium ${
                kernelStatus === 'error'
                  ? 'text-rose-500'
                  : kernelStatus === 'ready'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-[var(--sovu-accent-text)]'
              }`}
            >
              {kernelStatus === 'error' ? (
                <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{kernelMessage}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{activeTemplate.description}</span>
          </div>

          <span className="font-mono text-[11px] text-[var(--sovu-muted)] tabular-nums">
            Shift + Enter: Run & Next · Tab: 4 spaces
          </span>
        </div>
      </div>

      {/* Notebook Cells Stream */}
      <div className="space-y-3" data-testid="notebook-cells-list">
        {cells.map((cell, index) => {
          const isRunningThis = runningCellId === cell.id;
          const isMdEditing = Boolean(editingMarkdownIds[cell.id]);
          const lineCount = Math.max(3, cell.source.split('\n').length);

          return (
            <article
              key={cell.id}
              data-testid={`notebook-cell-${index}`}
              className="overflow-hidden rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)]"
            >
              {/* Cell Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sovu-border)] bg-[var(--sovu-code-head)] px-3.5 py-2">
                <div className="flex items-center gap-2.5 text-xs">
                  {cell.kind === 'code' ? (
                    <span className="font-mono font-semibold text-[var(--sovu-accent-text)] tabular-nums">
                      In [{isRunningThis ? '*' : cell.executionCount ?? ' '}]:
                    </span>
                  ) : (
                    <span className="font-mono text-[var(--sovu-muted)]">Markdown</span>
                  )}

                  {cell.output && (
                    <span className="font-mono text-[11px] text-[var(--sovu-muted)] tabular-nums">
                      · {cell.output.durationMs}ms
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {cell.kind === 'code' ? (
                    <button
                      type="button"
                      data-testid={`notebook-run-cell-${index}`}
                      disabled={isRunningThis}
                      onClick={() => void executeSingleCell(cell.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--sovu-accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--sovu-accent-text)] transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className="h-3 w-3" aria-hidden="true" />
                      <span>{isRunningThis ? 'Running...' : 'Run'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMarkdownIds((prev) => ({
                          ...prev,
                          [cell.id]: !prev[cell.id],
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--sovu-bg)] px-2.5 py-1 text-xs font-medium text-[var(--sovu-text)] border border-[var(--sovu-border)] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Code2 className="h-3 w-3" aria-hidden="true" />
                      <span>{isMdEditing ? 'Preview' : 'Edit'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => handleMoveCell(index, -1)}
                    aria-label="Move cell up"
                    title="Move cell up"
                    className="rounded-lg p-1.5 text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    disabled={index === cells.length - 1}
                    onClick={() => handleMoveCell(index, 1)}
                    aria-label="Move cell down"
                    title="Move cell down"
                    className="rounded-lg p-1.5 text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleAddCell('code', index)}
                    aria-label="Add code cell below"
                    title="Add code cell below"
                    className="rounded-lg p-1.5 text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    disabled={cells.length <= 1}
                    onClick={() => handleDeleteCell(cell.id)}
                    aria-label="Delete cell"
                    title="Delete cell"
                    className="rounded-lg p-1.5 text-[var(--sovu-muted)] hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Cell Source Editor or Rendered Markdown */}
              {cell.kind === 'markdown' && !isMdEditing ? (
                <div
                  onDoubleClick={() =>
                    setEditingMarkdownIds((prev) => ({ ...prev, [cell.id]: true }))
                  }
                  title="Double click or click Edit to modify markdown"
                  className="px-4 py-3.5 text-sm cursor-text"
                >
                  <RichReplyText text={cell.source} />
                </div>
              ) : (
                <div className="bg-[var(--sovu-code-bg)]">
                  <textarea
                    ref={(el) => {
                      cellTextareaRefs.current[cell.id] = el;
                    }}
                    aria-label={
                      cell.kind === 'code'
                        ? `Python code cell ${index + 1}`
                        : `Markdown cell ${index + 1}`
                    }
                    data-testid={`notebook-cell-input-${index}`}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    rows={Math.min(18, lineCount + 1)}
                    value={cell.source}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCells((prev) =>
                        prev.map((c) => (c.id === cell.id ? { ...c, source: val } : c))
                      );
                    }}
                    onKeyDown={(e) => handleCellKeyDown(e, cell, index)}
                    className="w-full resize-y bg-transparent px-4 py-3 font-mono text-[13.5px] leading-relaxed text-[var(--sovu-text)] focus:outline-none"
                  />
                </div>
              )}

              {/* Cell Output Area */}
              {cell.kind === 'code' && cell.output && (
                <div
                  data-testid={`notebook-cell-output-${index}`}
                  className="space-y-3 border-t border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-4 py-3.5"
                >
                  {cell.output.stdout && (
                    <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-[var(--sovu-text-soft)]">
                      {cell.output.stdout}
                    </pre>
                  )}

                  {cell.output.stderr && (
                    <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-amber-500">
                      {cell.output.stderr}
                    </pre>
                  )}

                  {cell.output.result && cell.output.result.kind === 'table' && (
                    <div className="overflow-x-auto rounded-xl border border-[var(--sovu-border)]">
                      <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                        <thead>
                          <tr className="border-b border-[var(--sovu-border)] bg-[var(--sovu-surface)] text-[var(--sovu-text)]">
                            {cell.output.result.columns.map((col, colIdx) => (
                              <th key={colIdx} className="px-3 py-2 font-semibold">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {cell.output.result.rows.map((row, rowIdx) => (
                            <tr
                              key={rowIdx}
                              className="border-b border-[var(--sovu-border)]/60 last:border-b-0 text-[var(--sovu-text-soft)] hover:bg-[var(--sovu-surface)]/50"
                            >
                              {row.map((val, valIdx) => (
                                <td key={valIdx} className="px-3 py-1.5">
                                  {val}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="border-t border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-3 py-1.5 font-mono text-[11px] text-[var(--sovu-muted)] tabular-nums">
                        Showing {cell.output.result.rows.length} of {cell.output.result.totalRows} rows
                      </div>
                    </div>
                  )}

                  {cell.output.result && cell.output.result.kind === 'text' && (
                    <div className="flex items-start gap-2 font-mono text-xs text-[var(--sovu-text)]">
                      <span className="shrink-0 font-semibold text-[var(--sovu-muted)] tabular-nums">
                        Out [{cell.executionCount ?? 1}]:
                      </span>
                      <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap">
                        {cell.output.result.text}
                      </pre>
                    </div>
                  )}

                  {cell.output.images.length > 0 && (
                    <div className="space-y-3" data-testid={`notebook-cell-charts-${index}`}>
                      {cell.output.images.map((b64, figIdx) => (
                        <div
                          key={figIdx}
                          className="inline-block max-w-full overflow-hidden rounded-xl border border-[var(--sovu-border)] bg-white p-2"
                        >
                          <img
                            src={`data:image/png;base64,${b64}`}
                            alt={`Python visualization figure ${figIdx + 1}`}
                            className="max-h-[460px] w-auto max-w-full object-contain"
                          />
                          <div className="mt-2 flex items-center justify-between border-t border-slate-200 px-1 pt-1.5 text-[11px] text-slate-600">
                            <span>Figure {figIdx + 1}</span>
                            <button
                              type="button"
                              onClick={() => handleDownloadChart(b64, index, figIdx)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                              <span>Download PNG</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {cell.output.error && (
                    <div
                      role="alert"
                      data-testid={`notebook-cell-error-${index}`}
                      className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 font-mono text-xs text-rose-500"
                    >
                      <div className="mb-1 flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Python Error</span>
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap leading-relaxed">
                        {cell.output.error}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
};
