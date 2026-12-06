/* Dedicated Web Worker running Pyodide (Python + NumPy + Matplotlib + Pandas) */
/* global importScripts, loadPyodide */

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';

let pyodideReadyPromise = null;
let pyodideInstance = null;

async function ensurePyodide() {
  if (pyodideInstance) return pyodideInstance;
  if (!pyodideReadyPromise) {
    pyodideReadyPromise = (async () => {
      importScripts(`${PYODIDE_INDEX_URL}pyodide.js`);
      const py = await loadPyodide({ indexURL: PYODIDE_INDEX_URL });
      await py.loadPackage(['numpy', 'matplotlib']);

      await py.runPythonAsync(`
import sys
import io
import base64
import ast
import json
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

# Prevent matplotlib.pyplot.show() from warning on non-GUI Agg backend
_sovu_orig_show = plt.show
def _sovu_noop_show(*args, **kwargs):
    return None
plt.show = _sovu_noop_show

def _sovu_capture_figures():
    images = []
    fig_nums = list(plt.get_fignums())
    for num in fig_nums:
        fig = plt.figure(num)
        buf = io.BytesIO()
        fig.savefig(buf, format='png', dpi=130, bbox_inches='tight', facecolor='white')
        buf.seek(0)
        images.append(base64.b64encode(buf.read()).decode('ascii'))
    plt.close('all')
    return images

def _sovu_format_result(val):
    if val is None:
        return None
    # Detect pandas DataFrame safely without importing pandas unless already loaded
    if hasattr(val, 'columns') and hasattr(val, 'head') and hasattr(val, 'to_dict'):
        try:
            preview = val.head(25)
            cols = [str(c) for c in list(preview.columns)]
            rows = []
            for idx, row in preview.iterrows():
                rows.append([str(idx)] + [str(v) for v in row.tolist()])
            return {
                'kind': 'table',
                'columns': ['index'] + cols,
                'rows': rows,
                'totalRows': int(len(val)),
                'text': str(preview)
            }
        except Exception:
            pass
    return {
        'kind': 'text',
        'text': repr(val)
    }

def _sovu_exec_cell(source, ns):
    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = stdout_buf, stderr_buf
    result_payload = None
    error_text = None

    try:
        tree = ast.parse(source, mode='exec')
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last_expr = tree.body.pop()
            if tree.body:
                exec(compile(tree, '<notebook-cell>', 'exec'), ns)
            val = eval(compile(ast.Expression(last_expr.value), '<notebook-cell>', 'eval'), ns)
            result_payload = _sovu_format_result(val)
        else:
            exec(compile(tree, '<notebook-cell>', 'exec'), ns)
    except Exception:
        import traceback
        error_text = traceback.format_exc()
    finally:
        sys.stdout, sys.stderr = old_out, old_err

    images = _sovu_capture_figures()
    return json.dumps({
        'stdout': stdout_buf.getvalue(),
        'stderr': stderr_buf.getvalue(),
        'error': error_text,
        'result': result_payload,
        'images': images
    })

_sovu_notebook_ns = {'__name__': '__main__'}
`);

      pyodideInstance = py;
      return py;
    })();
  }
  return pyodideReadyPromise;
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'init') {
    try {
      self.postMessage({ type: 'status', status: 'loading', message: 'Loading Python + Matplotlib kernel...' });
      await ensurePyodide();
      self.postMessage({ type: 'status', status: 'ready', message: 'Python 3.12 · NumPy · Matplotlib ready' });
    } catch (err) {
      self.postMessage({
        type: 'status',
        status: 'error',
        message: err instanceof Error ? err.message : 'Unable to load Python kernel.',
      });
    }
    return;
  }

  if (msg.type === 'run') {
    const runId = msg.runId;
    const cellId = msg.cellId;
    const code = typeof msg.code === 'string' ? msg.code : '';
    const startedAt = Date.now();

    try {
      self.postMessage({ type: 'status', status: 'busy', message: 'Executing Python cell...' });
      const py = await ensurePyodide();

      // Auto-load imported Pyodide packages like pandas or scipy
      try {
        await py.loadPackagesFromImports(code);
      } catch {
        // Let Python raise clean ImportError if package isn't available
      }

      py.globals.set('_sovu_pending_src', code);
      const rawJson = await py.runPythonAsync('_sovu_exec_cell(_sovu_pending_src, _sovu_notebook_ns)');
      const parsed = JSON.parse(rawJson);

      self.postMessage({
        type: 'result',
        runId,
        cellId,
        durationMs: Date.now() - startedAt,
        stdout: parsed.stdout || '',
        stderr: parsed.stderr || '',
        error: parsed.error || null,
        result: parsed.result || null,
        images: Array.isArray(parsed.images) ? parsed.images : [],
      });
      self.postMessage({ type: 'status', status: 'ready', message: 'Python kernel ready' });
    } catch (err) {
      self.postMessage({
        type: 'result',
        runId,
        cellId,
        durationMs: Date.now() - startedAt,
        stdout: '',
        stderr: '',
        error: err instanceof Error ? err.message : 'Python execution failed.',
        result: null,
        images: [],
      });
      self.postMessage({ type: 'status', status: 'ready', message: 'Python kernel ready' });
    }
  }
};
