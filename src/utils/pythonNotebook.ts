export type NotebookCellKind = 'code' | 'markdown';

export interface NotebookTableOutput {
  kind: 'table';
  columns: string[];
  rows: string[][];
  totalRows: number;
  text: string;
}

export interface NotebookTextOutput {
  kind: 'text';
  text: string;
}

export interface NotebookCellOutput {
  stdout: string;
  stderr: string;
  error: string | null;
  result: NotebookTableOutput | NotebookTextOutput | null;
  images: string[];
  durationMs: number;
}

export interface NotebookCell {
  id: string;
  kind: NotebookCellKind;
  source: string;
  executionCount: number | null;
  output: NotebookCellOutput | null;
}

export interface PythonNotebookTemplate {
  id: string;
  title: string;
  topic: string;
  level: 'Beginner' | 'Intermediate';
  description: string;
  cells: Array<{ kind: NotebookCellKind; source: string }>;
}

export const PYTHON_NOTEBOOK_TEMPLATES: PythonNotebookTemplate[] = [
  {
    id: 'py-matplotlib-basics',
    title: '01. Matplotlib Line & Bar Charts',
    topic: 'Matplotlib',
    level: 'Beginner',
    description: 'Line plots, bar charts, axis labels, legends, aur grid banana seekho.',
    cells: [
      {
        kind: 'markdown',
        source:
          '### Lesson 1: Line & Bar Visualization\nHar cell ko **Run** karo (`Shift + Enter`) — pehle data setup hoga, phir charts niche render honge.',
      },
      {
        kind: 'code',
        source: `import numpy as np
import matplotlib.pyplot as plt

days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
study_hours = [2.5, 3.0, 4.2, 3.8, 5.0, 6.2, 4.5]

plt.figure(figsize=(7.5, 4.0))
plt.plot(days, study_hours, marker="o", linewidth=2.5, color="#b45309", label="Study Hours")
plt.title("Weekly Coding Practice Progress")
plt.xlabel("Day of Week")
plt.ylabel("Hours")
plt.grid(True, linestyle="--", alpha=0.4)
plt.legend()
plt.show()`,
      },
      {
        kind: 'code',
        source: `# Practice Task: Colors ya values change karke Bar Chart run karo!
topics = ["HTML", "CSS", "JavaScript", "Python"]
confidence = [85, 78, 72, 90]

plt.figure(figsize=(7.5, 3.8))
bars = plt.bar(topics, confidence, color=["#0284c7", "#059669", "#d97706", "#b45309"])
plt.ylim(0, 105)
plt.title("Skill Confidence (%)")
for bar in bars:
    h = bar.get_height()
    plt.text(bar.get_x() + bar.get_width() / 2, h + 2, f"{h}%", ha="center", fontsize=10)
plt.show()
print("Average confidence:", round(np.mean(confidence), 1), "%")`,
      },
    ],
  },
  {
    id: 'py-scatter-hist',
    title: '02. NumPy Scatter Plot & Histogram',
    topic: 'NumPy + Viz',
    level: 'Beginner',
    description: 'Random datasets generate karke scatter correlation aur bell-curve distribution visualize karo.',
    cells: [
      {
        kind: 'markdown',
        source:
          '### Lesson 2: Scatter Plot & Distribution Histogram\nNumPy se synthetic data bana kar relationship aur spread dekho.',
      },
      {
        kind: 'code',
        source: `import numpy as np
import matplotlib.pyplot as plt

np.random.seed(42)
hours = np.random.uniform(1, 10, 60)
scores = 35 + 6.2 * hours + np.random.normal(0, 5, 60)

plt.figure(figsize=(7.5, 4.2))
plt.scatter(hours, scores, c=scores, cmap="viridis", s=70, alpha=0.85, edgecolors="#111827")
plt.colorbar(label="Score")
plt.title("Practice Hours vs Exam Score")
plt.xlabel("Practice Hours")
plt.ylabel("Exam Score")
plt.grid(True, alpha=0.3)
plt.show()`,
      },
      {
        kind: 'code',
        source: `# Histogram: Normal distribution check karo
samples = np.random.normal(loc=70, scale=10, size=500)

plt.figure(figsize=(7.5, 3.8))
plt.hist(samples, bins=22, color="#0ea5e9", edgecolor="white", alpha=0.88)
plt.axvline(samples.mean(), color="#dc2626", linestyle="--", linewidth=2, label=f"Mean = {samples.mean():.1f}")
plt.title("Score Distribution (500 Students)")
plt.xlabel("Score")
plt.ylabel("Frequency")
plt.legend()
plt.show()`,
      },
    ],
  },
  {
    id: 'py-pandas-viz',
    title: '03. Pandas DataFrames & Analytics Charts',
    topic: 'Pandas',
    level: 'Intermediate',
    description: 'Pandas DataFrame table inspect karo aur grouped columns se visual charts banao.',
    cells: [
      {
        kind: 'markdown',
        source:
          '### Lesson 3: Pandas DataFrame + Plotting\nCell 1 load hone par `pandas` automatically import ho jayega aur DataFrame clean table ke roop mein dikhega.',
      },
      {
        kind: 'code',
        source: `import pandas as pd
import matplotlib.pyplot as plt

data = {
    "Month": ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
    "Frontend": [42, 55, 63, 70, 82, 91],
    "Python": [30, 44, 58, 68, 79, 94],
    "Projects": [2, 3, 4, 5, 7, 9]
}
df = pd.DataFrame(data)
df`,
      },
      {
        kind: 'code',
        source: `# Multi-line comparison chart directly from Pandas DataFrame
plt.figure(figsize=(7.5, 4.0))
plt.plot(df["Month"], df["Frontend"], marker="o", linewidth=2.2, label="Frontend Skill")
plt.plot(df["Month"], df["Python"], marker="s", linewidth=2.2, label="Python & Viz")
plt.fill_between(df["Month"], df["Frontend"], df["Python"], alpha=0.12, color="#0284c7")
plt.title("6-Month Skill Growth Comparison")
plt.ylabel("Score")
plt.grid(True, linestyle=":", alpha=0.5)
plt.legend()
plt.show()`,
      },
    ],
  },
  {
    id: 'py-subplots-dashboard',
    title: '04. Multi-Chart Dashboard (2x2 Subplots)',
    topic: 'Subplots',
    level: 'Intermediate',
    description: 'Ek hi figure ke andar Sine wave, Heatmap, Pie chart, aur Bar plot combine karo.',
    cells: [
      {
        kind: 'code',
        source: `import numpy as np
import matplotlib.pyplot as plt

x = np.linspace(0, 2 * np.pi, 100)
fig, axes = plt.subplots(2, 2, figsize=(9, 6.5))

# 1. Sine & Cosine wave
axes[0, 0].plot(x, np.sin(x), label="sin(x)", color="#0284c7")
axes[0, 0].plot(x, np.cos(x), label="cos(x)", color="#d97706")
axes[0, 0].set_title("Trigonometric Waves")
axes[0, 0].legend(fontsize=8)
axes[0, 0].grid(True, alpha=0.3)

# 2. Pie Chart
axes[0, 1].pie([40, 30, 20, 10], labels=["Python", "JS", "CSS", "HTML"], autopct="%1.0f%%", startangle=90)
axes[0, 1].set_title("Time Split")

# 3. Matrix Heatmap
matrix = np.random.rand(6, 6)
axes[1, 0].imshow(matrix, cmap="YlOrBr")
axes[1, 0].set_title("Correlation Matrix")

# 4. Horizontal Bar
langs = ["NumPy", "Pandas", "Matplotlib", "SciPy"]
axes[1, 1].barh(langs, [92, 85, 88, 74], color="#059669")
axes[1, 1].set_title("Library Mastery")

plt.tight_layout()
plt.show()`,
      },
    ],
  },
  {
    id: 'py-blank-notebook',
    title: '05. Blank Python Notebook (Free Practice)',
    topic: 'Free Practice',
    level: 'Beginner',
    description: 'Apna koi bhi Python code, algorithm, ya Matplotlib/Pandas chart experiment karo.',
    cells: [
      {
        kind: 'code',
        source: `import numpy as np
import matplotlib.pyplot as plt

x = np.linspace(-5, 5, 120)
y = x ** 2

plt.figure(figsize=(6.8, 3.8))
plt.plot(x, y, color="#b45309", linewidth=2.5)
plt.title("y = x² Parabola")
plt.xlabel("x")
plt.ylabel("y")
plt.grid(True, alpha=0.35)
plt.show()
print("Peak y value:", round(float(y.max()), 2))`,
      },
    ],
  },
];

export function instantiateTemplateCells(template: PythonNotebookTemplate): NotebookCell[] {
  return template.cells.map((cell, index) => ({
    id: `cell-${template.id}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    kind: cell.kind,
    source: cell.source,
    executionCount: null,
    output: null,
  }));
}

export function buildIpynbExportPayload(title: string, cells: NotebookCell[]): string {
  const nb = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: {
        display_name: 'Python 3 (Sovu Code Lab)',
        language: 'python',
        name: 'python3',
      },
      language_info: {
        name: 'python',
        version: '3.12',
      },
      title,
    },
    cells: cells.map((cell) => {
      if (cell.kind === 'markdown') {
        return {
          cell_type: 'markdown',
          metadata: {},
          source: cell.source.split('\n').map((line, i, arr) =>
            i < arr.length - 1 ? `${line}\n` : line
          ),
        };
      }

      const outputs: Array<Record<string, unknown>> = [];
      if (cell.output) {
        if (cell.output.stdout) {
          outputs.push({
            output_type: 'stream',
            name: 'stdout',
            text: cell.output.stdout.split('\n').map((l, i, arr) =>
              i < arr.length - 1 ? `${l}\n` : l
            ),
          });
        }
        for (const imgBase64 of cell.output.images) {
          outputs.push({
            output_type: 'display_data',
            data: {
              'image/png': imgBase64,
              'text/plain': ['<Figure>'],
            },
            metadata: {},
          });
        }
        if (cell.output.result) {
          outputs.push({
            output_type: 'execute_result',
            execution_count: cell.executionCount ?? 1,
            data: {
              'text/plain': [cell.output.result.text],
            },
            metadata: {},
          });
        }
        if (cell.output.error) {
          outputs.push({
            output_type: 'error',
            ename: 'PythonError',
            evalue: cell.output.error.split('\n').pop() ?? 'Error',
            traceback: cell.output.error.split('\n'),
          });
        }
      }

      return {
        cell_type: 'code',
        execution_count: cell.executionCount,
        metadata: {},
        source: cell.source.split('\n').map((line, i, arr) =>
          i < arr.length - 1 ? `${line}\n` : line
        ),
        outputs,
      };
    }),
  };

  return JSON.stringify(nb, null, 2);
}
