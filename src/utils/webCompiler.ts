export type LessonTrack = 'html' | 'css' | 'js' | 'project';

export interface PracticeCheckResult {
  passed: boolean;
  feedback: string;
}

export interface CodeLesson {
  id: string;
  track: LessonTrack;
  level: 'Beginner' | 'Intermediate';
  title: string;
  summary: string;
  conceptNote: string;
  goal: string;
  hint: string;
  starterHtml: string;
  starterCss: string;
  starterJs: string;
  checkTask: (code: { html: string; css: string; js: string }) => PracticeCheckResult;
}

export interface SandboxConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  message: string;
  timestamp: string;
}

export const TRACK_LABELS: Record<LessonTrack, string> = {
  html: 'HTML',
  css: 'CSS',
  js: 'JavaScript',
  project: 'Mini Project',
};

export const CODE_LESSONS: CodeLesson[] = [
  {
    id: 'html-basics',
    track: 'html',
    level: 'Beginner',
    title: '01. HTML Tags: Headings, Paragraph & List',
    summary: 'Webpage ka structure HTML tags se banta hai — jaise <h1>, <p>, aur <ul>.',
    conceptNote: '<h1> main title hota hai, <p> paragraph ke liye, aur <ul><li> bullet list ke liye use hota hai.',
    goal: 'HTML editor mein ek <ul> list add karo jisme kam se kam 2 <li> items hon (apni favourite skills likho).',
    hint: 'Example: <ul><li>HTML</li><li>CSS</li></ul> ko </p> ke neeche paste karke Run karo.',
    starterHtml: `<div class="box">
  <h1>Namaste, Web Dev!</h1>
  <p>Yeh mera pehla HTML page hai. Neeche apni skills list add karo:</p>
  <!-- Yahan apni <ul> list likho -->
</div>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 24px;
  color: #111827;
}
.box {
  max-width: 480px;
}
h1 {
  color: #b45309;
  margin-bottom: 8px;
}`,
    starterJs: `console.log("HTML page loaded!");`,
    checkTask: ({ html }) => {
      const hasUl = /<ul\b[^>]*>[\s\S]*<\/ul>/i.test(html);
      const liMatches = html.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) ?? [];
      if (!hasUl || liMatches.length < 2) {
        return {
          passed: false,
          feedback: 'Ek <ul> tag ke andar kam se kam 2 <li>...</li> items add karein.',
        };
      }
      return {
        passed: true,
        feedback: 'Shabaash! Aapne HTML list structure bilkul sahi banaya hai.',
      };
    },
  },
  {
    id: 'html-forms',
    track: 'html',
    level: 'Beginner',
    title: '02. HTML Forms & Inputs',
    summary: 'User se naam, email, ya message lene ke liye <form> aur <input> use karte hain.',
    conceptNote: 'Har <input> ke saath <label> aur placeholder dena best practice hoti hai.',
    goal: 'Form mein ek email <input type="email"> aur ek Submit <button> add karo.',
    hint: 'Example: <input type="email" placeholder="you@example.com" required />',
    starterHtml: `<form class="signup-form" onsubmit="event.preventDefault(); console.log('Form submitted!');">
  <h2>Quick Join Form</h2>
  <label>Your Name</label>
  <input type="text" placeholder="Lipu" />
  <!-- Yahan email input aur Submit button add karo -->
</form>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 24px;
  background: #f8fafc;
}
.signup-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 320px;
  background: white;
  padding: 20px;
  border-radius: 12px;
  border: 1px solid #e2e8f0;
}
input, button {
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid #cbd5e1;
}
button {
  background: #111827;
  color: white;
  cursor: pointer;
}`,
    starterJs: `console.log("Form ready hai — type karke submit test karo.");`,
    checkTask: ({ html }) => {
      const hasEmail = /<input\b[^>]*type\s*=\s*["']?email["']?[^>]*>/i.test(html);
      const hasButton = /<button\b[^>]*>[\s\S]*<\/button>/i.test(html);
      if (!hasEmail || !hasButton) {
        return {
          passed: false,
          feedback: 'Form mein <input type="email"> aur ek <button> dono add karein.',
        };
      }
      return {
        passed: true,
        feedback: 'Badhiya! Email input aur Submit button dono ready hain.',
      };
    },
  },
  {
    id: 'css-box-model',
    track: 'css',
    level: 'Beginner',
    title: '03. CSS Box Model & Card Styling',
    summary: 'CSS padding, border, aur border-radius se simple HTML ko modern card look milta hai.',
    conceptNote: 'Padding andar ki space hoti hai, margin bahar ki space hoti hai, aur border-radius corners ko round karta hai.',
    goal: 'styles.css mein .profile-card ko kam se kam 20px padding aur 12px+ border-radius do.',
    hint: '.profile-card { padding: 24px; border-radius: 16px; border: 1px solid #e2e8f0; }',
    starterHtml: `<div class="profile-card">
  <h2>Lipu's Dev Card</h2>
  <p>Learning CSS Box Model step by step.</p>
</div>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 28px;
  background: #f1f5f9;
}
.profile-card {
  background: #ffffff;
  max-width: 340px;
  /* Yahan padding aur border-radius add karo */
}`,
    starterJs: `console.log("CSS Box Model practice ready!");`,
    checkTask: ({ css }) => {
      const cardMatch = css.match(/\.profile-card\s*\{([\s\S]*?)\}/i);
      const block = cardMatch ? cardMatch[1] : css;
      const hasPadding = /padding\s*:\s*[1-9]\d*px/i.test(block);
      const hasRadius = /border-radius\s*:\s*[1-9]\d*px/i.test(block);
      if (!hasPadding || !hasRadius) {
        return {
          passed: false,
          feedback: '.profile-card ke andar padding (e.g. 24px) aur border-radius (e.g. 16px) add karein.',
        };
      }
      return {
        passed: true,
        feedback: 'Perfect! Card ab clean padding aur rounded corners ke saath dikh raha hai.',
      };
    },
  },
  {
    id: 'css-flexbox',
    track: 'css',
    level: 'Beginner',
    title: '04. CSS Flexbox Layout',
    summary: 'Elements ko ek line mein barabar gap ke saath align karne ke liye Flexbox sabse best tool hai.',
    conceptNote: 'Parent par display: flex; gap: 12px; lagane se saare child boxes row mein aa jaate hain.',
    goal: 'styles.css mein .row par display: flex aur gap add karo taaki teeno boxes ek row mein aayein.',
    hint: '.row { display: flex; gap: 12px; align-items: center; }',
    starterHtml: `<div class="row">
  <div class="tile">HTML</div>
  <div class="tile">CSS</div>
  <div class="tile">JS</div>
</div>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 24px;
}
.row {
  /* Yahan display: flex aur gap add karo */
}
.tile {
  padding: 16px 22px;
  background: #fef3c7;
  border: 1px solid #f59e0b;
  border-radius: 10px;
  font-weight: 600;
}`,
    starterJs: `console.log("Flexbox check karo!");`,
    checkTask: ({ css }) => {
      const rowMatch = css.match(/\.row\s*\{([\s\S]*?)\}/i);
      const block = rowMatch ? rowMatch[1] : css;
      const hasFlex = /display\s*:\s*flex/i.test(block);
      const hasGap = /gap\s*:\s*\d+/i.test(block);
      if (!hasFlex || !hasGap) {
        return {
          passed: false,
          feedback: '.row rule mein display: flex; aur gap: 12px; dono add karein.',
        };
      }
      return {
        passed: true,
        feedback: 'Awesome! Flexbox se teeno boxes ek clean row mein align ho gaye.',
      };
    },
  },
  {
    id: 'css-hover-transition',
    track: 'css',
    level: 'Intermediate',
    title: '05. CSS Hover & Smooth Transition',
    summary: 'Interactive buttons ko smooth animation dene ke liye transition aur :hover use karte hain.',
    conceptNote: 'transition: transform 0.2s ease, background 0.2s ease; mouse le jaane par smooth feel deta hai.',
    goal: 'styles.css mein .action-btn:hover add karo aur color ya transform change karo.',
    hint: '.action-btn:hover { background: #92400e; transform: translateY(-2px); }',
    starterHtml: `<button class="action-btn">Hover Over Me</button>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 36px;
}
.action-btn {
  padding: 12px 24px;
  font-size: 15px;
  font-weight: 600;
  color: white;
  background: #b45309;
  border: none;
  border-radius: 10px;
  cursor: pointer;
  transition: transform 0.2s ease, background 0.2s ease;
}
/* Neeche .action-btn:hover likho */`,
    starterJs: `console.log("Button ke upar mouse hover karke dekho.");`,
    checkTask: ({ css }) => {
      const hasHover = /\.action-btn:hover\s*\{[\s\S]*?(background|transform|opacity|color)/i.test(css);
      if (!hasHover) {
        return {
          passed: false,
          feedback: '.action-btn:hover { ... } rule mein background ya transform change add karein.',
        };
      }
      return {
        passed: true,
        feedback: 'Nice! Hover animation ab smooth kaam kar rahi hai.',
      };
    },
  },
  {
    id: 'js-dom-text',
    track: 'js',
    level: 'Beginner',
    title: '06. JavaScript Variables & DOM Update',
    summary: 'JavaScript se webpage ke kisi bhi HTML element ka text aur style live badal sakte hain.',
    conceptNote: 'document.querySelector("#id") se element pakadte hain aur .textContent se text badalte hain.',
    goal: 'script.js mein #status-text element ko select karke uska textContent update karo aur console.log karo.',
    hint: 'const el = document.querySelector("#status-text"); el.textContent = "JS Connected!";',
    starterHtml: `<div class="panel">
  <h2 id="status-text">Waiting for JavaScript...</h2>
  <p>script.js mein is heading ko update karo.</p>
</div>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 24px;
}
.panel {
  padding: 20px;
  border: 1px solid #cbd5e1;
  border-radius: 12px;
}`,
    starterJs: `// #status-text element select karo aur uska textContent badlo
const heading = document.querySelector("#status-text");
console.log("Current text:", heading?.textContent);`,
    checkTask: ({ js }) => {
      const selectsEl = /querySelector|getElementById/i.test(js);
      const setsText = /\.textContent\s*=|\.innerText\s*=/i.test(js);
      if (!selectsEl || !setsText) {
        return {
          passed: false,
          feedback: 'script.js mein heading.textContent = "..." likh kar heading ka text update karein.',
        };
      }
      return {
        passed: true,
        feedback: 'Sahi pakda! Aapne JavaScript se DOM text update kar diya.',
      };
    },
  },
  {
    id: 'js-click-counter',
    track: 'js',
    level: 'Beginner',
    title: '07. JavaScript Click Event & Counter',
    summary: 'addEventListener("click", ...) se buttons ko real interactivity milti hai.',
    conceptNote: 'Button click hone par variable ki value badha kar DOM mein show karna JS ka core pattern hai.',
    goal: 'script.js mein #plus-btn par click event lagao jo count badhaye aur #count-value mein dikhaye.',
    hint: 'btn.addEventListener("click", () => { count++; valueEl.textContent = count; console.log(count); });',
    starterHtml: `<div class="counter-box">
  <p>Clicks: <strong id="count-value">0</strong></p>
  <button id="plus-btn">+1 Tap</button>
</div>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 28px;
}
.counter-box {
  display: inline-flex;
  align-items: center;
  gap: 16px;
  padding: 16px 20px;
  border-radius: 12px;
  border: 1px solid #cbd5e1;
}
button {
  padding: 8px 16px;
  border-radius: 8px;
  border: none;
  background: #0f172a;
  color: white;
  cursor: pointer;
}`,
    starterJs: `let count = 0;
const btn = document.querySelector("#plus-btn");
const valueEl = document.querySelector("#count-value");

// Yahan addEventListener lagao
`,
    checkTask: ({ js }) => {
      const hasListener = /addEventListener\s*\(\s*["']click["']/i.test(js);
      const updatesDom = /valueEl\.(textContent|innerText)\s*=|count/i.test(js);
      if (!hasListener || !updatesDom) {
        return {
          passed: false,
          feedback: 'btn.addEventListener("click", ...) add karke count ko valueEl.textContent par set karein.',
        };
      }
      return {
        passed: true,
        feedback: 'Zabardast! Preview mein "+1 Tap" click karke apna counter test karein.',
      };
    },
  },
  {
    id: 'js-array-render',
    track: 'js',
    level: 'Intermediate',
    title: '08. JS Arrays & Dynamic List Rendering',
    summary: 'Real apps mein data arrays mein hota hai aur JS loop/.map() se HTML list banti hai.',
    conceptNote: 'forEach ya .map() ke saath document.createElement("li") use karna safe aur fast hota hai.',
    goal: 'tasks array mein ek naya task string add karo aur list render karo.',
    hint: 'const tasks = ["Learn HTML", "Practice CSS", "Build JS Project", "Revise DOM"];',
    starterHtml: `<div>
  <h3>Today's Study Plan</h3>
  <ul id="task-list"></ul>
</div>`,
    starterCss: `body {
  font-family: system-ui, sans-serif;
  padding: 24px;
}
li {
  padding: 6px 0;
}`,
    starterJs: `const tasks = ["Learn HTML", "Practice CSS", "Build JS Project"];
const listEl = document.querySelector("#task-list");

tasks.forEach((item) => {
  const li = document.createElement("li");
  li.textContent = item;
  listEl.appendChild(li);
});

console.log("Total tasks:", tasks.length);`,
    checkTask: ({ js }) => {
      const arrayMatch = js.match(/const\s+tasks\s*=\s*\[([\s\S]*?)\]/);
      const items = arrayMatch ? arrayMatch[1].match(/["'`][^"'`]+["'`]/g) ?? [] : [];
      if (items.length < 4) {
        return {
          passed: false,
          feedback: 'tasks array mein kam se kam 4 items rakhein (ek naya study task add karein).',
        };
      }
      return {
        passed: true,
        feedback: 'Great! Array mein naya item add hokar list mein automatically render ho gaya.',
      };
    },
  },
  {
    id: 'free-sandbox',
    track: 'project',
    level: 'Intermediate',
    title: '09. Free Practice Sandbox (HTML + CSS + JS)',
    summary: 'Yahan aap apna koi bhi HTML, CSS, aur JavaScript experiment bina limit ke practice kar sakte hain.',
    conceptNote: 'Jo bhi idea ya assignment ho, teeno tabs mein likhein aur Live Output + Console mein check karein.',
    goal: 'Kuch bhi naya build karo — jaise calculator, todo card, ya animated button!',
    hint: 'console.log() se JS values debug karna mat bhoolna.',
    starterHtml: `<main class="card">
  <h1>My Practice Workspace</h1>
  <p id="greeting">Code edit karke live result dekho!</p>
  <button id="magic-btn">Run JS Action</button>
</main>`,
    starterCss: `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: system-ui, sans-serif;
  background: #f8fafc;
}
.card {
  padding: 28px;
  max-width: 420px;
  background: white;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  text-align: center;
}
button {
  margin-top: 12px;
  padding: 10px 18px;
  border: none;
  border-radius: 10px;
  background: #b45309;
  color: white;
  font-weight: 600;
  cursor: pointer;
}`,
    starterJs: `const btn = document.querySelector("#magic-btn");
const text = document.querySelector("#greeting");
let step = 0;

btn.addEventListener("click", () => {
  step += 1;
  text.textContent = "Button clicked " + step + " times!";
  console.log("Step:", step);
});`,
    checkTask: ({ html, css, js }) => {
      if (html.trim().length > 10 && (css.trim().length > 0 || js.trim().length > 0)) {
        return {
          passed: true,
          feedback: 'Sandbox code valid hai! Keep building aur Sovu se kabhi bhi help maang sakte ho.',
        };
      }
      return {
        passed: false,
        feedback: 'Thoda HTML/CSS/JS code likh kar Run karein.',
      };
    },
  },
];

function escapeClosingTags(code: string): string {
  return code.replace(/<\/(script|style)/gi, '<\\/$1');
}

export function buildSandboxDocument(
  html: string,
  css: string,
  js: string,
  runId: string
): string {
  const safeCss = escapeClosingTags(css);
  const safeJs = escapeClosingTags(js);
  const safeRunId = JSON.stringify(runId);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <style>${safeCss}</style>
  </head>
  <body>
    ${html}
    <script>
      (function () {
        var RUN_ID = ${safeRunId};
        function formatArg(val) {
          if (typeof val === 'string') return val;
          if (val === undefined) return 'undefined';
          if (val === null) return 'null';
          if (val instanceof Error) return val.name + ': ' + val.message;
          try {
            return JSON.stringify(val, null, 2);
          } catch (e) {
            return String(val);
          }
        }
        function emit(level, args) {
          try {
            var parts = [];
            for (var i = 0; i < args.length; i++) {
              parts.push(formatArg(args[i]));
            }
            window.parent.postMessage({
              source: 'sovu-code-sandbox',
              runId: RUN_ID,
              level: level,
              message: parts.join(' ')
            }, '*');
          } catch (e) {}
        }
        var origLog = console.log;
        var origInfo = console.info;
        var origWarn = console.warn;
        var origError = console.error;
        console.log = function () { emit('log', arguments); origLog.apply(console, arguments); };
        console.info = function () { emit('info', arguments); origInfo.apply(console, arguments); };
        console.warn = function () { emit('warn', arguments); origWarn.apply(console, arguments); };
        console.error = function () { emit('error', arguments); origError.apply(console, arguments); };
        window.alert = function (msg) { emit('info', ['[alert]', msg]); };
        window.confirm = function (msg) { emit('info', ['[confirm]', msg]); return true; };
        window.prompt = function (msg) { emit('info', ['[prompt]', msg]); return ''; };
        window.addEventListener('error', function (event) {
          var lineInfo = event.lineno ? ' (line ' + event.lineno + ')' : '';
          emit('error', [String(event.message || 'Runtime error') + lineInfo]);
        });
        window.addEventListener('unhandledrejection', function (event) {
          emit('error', ['Unhandled Promise Rejection:', event.reason]);
        });
        try {
          ${safeJs}
        } catch (err) {
          emit('error', [err instanceof Error ? err.name + ': ' + err.message : String(err)]);
        }
      })();
    </script>
  </body>
</html>`;
}
