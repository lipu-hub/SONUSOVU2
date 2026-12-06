import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIpynbExportPayload,
  instantiateTemplateCells,
  PYTHON_NOTEBOOK_TEMPLATES,
} from './pythonNotebook';

test('PYTHON_NOTEBOOK_TEMPLATES provide matplotlib, numpy, pandas, and subplots visualization notebooks', () => {
  assert.ok(PYTHON_NOTEBOOK_TEMPLATES.length >= 5);
  const topics = PYTHON_NOTEBOOK_TEMPLATES.map((t) => t.topic);
  assert.ok(topics.includes('Matplotlib'));
  assert.ok(topics.includes('Pandas'));
  assert.ok(topics.includes('Subplots'));

  const firstCells = instantiateTemplateCells(PYTHON_NOTEBOOK_TEMPLATES[0]);
  assert.ok(firstCells.length >= 2);
  assert.equal(firstCells[0].executionCount, null);
  assert.equal(firstCells[0].output, null);
});

test('buildIpynbExportPayload generates valid Jupyter nbformat v4 JSON with outputs and chart PNGs', () => {
  const cells = instantiateTemplateCells(PYTHON_NOTEBOOK_TEMPLATES[0]);
  cells[1].executionCount = 1;
  cells[1].output = {
    stdout: 'Hello Python\n',
    stderr: '',
    error: null,
    result: { kind: 'text', text: '42' },
    images: ['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='],
    durationMs: 35,
  };

  const payload = buildIpynbExportPayload('Test Notebook', cells);
  const parsed = JSON.parse(payload);
  assert.equal(parsed.nbformat, 4);
  assert.equal(parsed.metadata.kernelspec.language, 'python');
  assert.equal(parsed.cells[0].cell_type, 'markdown');
  assert.equal(parsed.cells[1].cell_type, 'code');
  assert.equal(parsed.cells[1].execution_count, 1);
  assert.equal(parsed.cells[1].outputs.length, 3);
  assert.equal(parsed.cells[1].outputs[1].output_type, 'display_data');
  assert.ok(parsed.cells[1].outputs[1].data['image/png']);
});
