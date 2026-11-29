// Claude Code PreToolUse hook：擋下會誤 commit 別人修改、毀掉工作或跳過檢查的 git 指令（AGENTS.md「底線」）：
// 同一個資料夾可能有好幾個 AI session 同時工作，這些指令會動到別人的修改或蓋掉已推上去的工作，做了改不回來。
// 讀 stdin 的 JSON，命中時以 exit code 2 結束，stderr 的訊息會回給 Claude。接 Bash、PowerShell 與 GitHub 的寫檔工具（.claude/settings.json 的 matcher）。
// 防的是 AI 自己的失誤，不是有心的人：把指令切成真的會執行的指令與參數再判斷（sh -c、eval、$(…)、pwsh -Command 等包起來的也拆開看），
// 引號與 heredoc 裡提到的字不算；git 接受的縮寫（--no-verif）照全名算。不解析變數、設定檔裡的 alias、函式與腳本檔的內容（指令裡用 -c 定義的 alias 會換成值再看）。讀不懂輸入就擋。
const shared = '。同一個資料夾可能有其他 AI session 正在工作';
const hooks = '：pre-commit 沒通過就修到通過，跳過它等於讓金鑰、壞連結直接進 repo';
const REASONS = {
  add: '只 stage 自己改過的檔案，逐一寫出路徑，不用 git add -A / . / -u' + shared,
  commitAll: '不用 git commit -a 或 git commit .，先只 stage 自己改過的檔案' + shared,
  force: '不使用 force push（--force、-f、--force-with-lease 或 refspec 前面的 +）',
  reset: 'git reset --hard 會丟掉其他 session 未提交的修改' + shared,
  clean: 'git clean -f 會刪掉其他 session 的新檔案' + shared,
  restore: '不要一次還原整個資料夾，其他 session 可能有未提交的修改' + shared,
  stash: '不要 stash，會把其他 session 未提交的修改一起收走' + shared,
  noVerify: '不用 --no-verify 跳過 hook' + hooks,
  commitN: '不用 git commit -n 跳過 pre-commit' + hooks,
  hooksPath: '不改掉或取消 core.hooksPath（-c、git config、GIT_CONFIG_* 都算）：換掉之後 pre-commit 就不跑了' + hooks,
  githubWrite: '不用 GitHub 的寫檔工具或 API 改 repo 的檔：它在 GitHub 上直接建 commit，pre-commit 的金鑰掃描與其他檢查都不會跑；改用 git commit、git push',
  unreadable: '讀不懂 hook 收到的輸入，照規則先擋下',
  unparsable: '讀不懂這個指令（引號、括號或 here-string 沒收尾，或包了太多層），裡面又提到 git',
};

class Unparsable extends Error {}

// ── 把指令切成簡單指令 ─────────────────────────────────────────────────────────
// 每個簡單指令是 { words, bodies }：words 是拿掉引號後的字，bodies 是接在它後面的 heredoc 內容（交給 sh、pwsh 時要當指令看）。
// $(…)、`…`、<(…) 與雙引號裡的 $(…) 會執行，內容另外切成指令；單引號、引號式 heredoc 與 here-string 裡的字只是字。

/** 單引號的結尾；PowerShell 的單引號裡 '' 是一個 '。 */
function single(text, start, ps) {
  for (let i = start + 1; ; i++) {
    i = text.indexOf("'", i);
    if (i < 0) throw new Unparsable();
    if (ps && text[i + 1] === "'") { i++; continue; }
    return i;
  }
}

/** 雙引號的結尾：裡面的 $(…) 與 `…` 整段跳過（裡面可以再有引號）。 */
function double(text, start, ps) {
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === (ps ? '`' : '\\')) { i++; continue; }
    if (c === '"') {
      if (ps && text[i + 1] === '"') { i++; continue; }
      return i;
    }
    if (c === '$' && text[i + 1] === '(') i = closing(text, i + 1, ps);
    else if (!ps && c === '`') i = backtick(text, i);
  }
  throw new Unparsable();
}

function backtick(text, start) {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '`') return i;
  }
  throw new Unparsable();
}

/** at 是 << 後面的第一個字：讀 heredoc 的結尾記號。記號有引號或反斜線時內容不展開。 */
function delimiter(text, at) {
  let i = at;
  const strip = text[i] === '-';
  if (strip) i++;
  while (text[i] === ' ' || text[i] === '\t') i++;
  let raw = '';
  while (i < text.length && !/[\s;&|<>()]/.test(text[i])) {
    if (text[i] === "'" || text[i] === '"') {
      const stop = text.indexOf(text[i], i + 1);
      if (stop < 0) throw new Unparsable();
      raw += text.slice(i, stop + 1);
      i = stop + 1;
    } else raw += text[i++];
  }
  if (!raw) throw new Unparsable();
  return { word: raw.replace(/['"\\]/g, ''), strip, expand: !/['"\\]/.test(raw), next: i };
}

/** pos 是 heredoc 那一行的下一行：依序讀每個 heredoc 的內容到結尾記號那一行，回傳內容與之後的位置。 */
function bodies(text, pos, docs) {
  const out = [];
  for (const doc of docs) {
    const lines = [];
    while (pos < text.length) {
      let stop = text.indexOf('\n', pos);
      if (stop < 0) stop = text.length;
      const line = text.slice(pos, stop).replace(/\r$/, '');
      pos = stop + 1;
      if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.word) break;
      lines.push(line);
    }
    out.push(lines.join('\n'));
  }
  return { bodies: out, pos };
}

const commentStart = (text, i) => i === 0 || /[\s;(&|]/.test(text[i - 1]);

/** 從 open（是「(」）找對應的「)」，跳過引號、註解與 heredoc 的內容；找不到就丟出 Unparsable。 */
function closing(text, open, ps) {
  let depth = 0;
  let docs = [];
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' && docs.length) {
      i = bodies(text, i + 1, docs).pos - 1;
      docs = [];
      continue;
    }
    if (c === (ps ? '`' : '\\')) { i++; continue; }
    if (c === '#' && commentStart(text, i)) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
      continue;
    }
    if (!ps && c === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
      const doc = delimiter(text, i + 2);
      docs.push(doc);
      i = doc.next - 1;
      continue;
    }
    if (c === "'") i = single(text, i, ps);
    else if (c === '"') i = double(text, i, ps);
    else if (!ps && c === '`') i = backtick(text, i);
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  throw new Unparsable();
}

/** 沒有引號的 heredoc 與雙引號一樣會展開 $(…) 與 `…`：把裡面的指令找出來。 */
function expansions(text, ps, out, depth) {
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === (ps ? '`' : '\\')) { i++; continue; }
    if (c === '$' && text[i + 1] === '(') {
      const end = closing(text, i + 1, ps);
      out.push(...split(text.slice(i + 2, end), ps, depth + 1));
      i = end;
    } else if (!ps && c === '`') {
      const end = backtick(text, i);
      out.push(...split(text.slice(i + 1, end).replace(/\\`/g, '`'), ps, depth + 1));
      i = end;
    }
  }
}

/** 切成簡單指令。ps：PowerShell 的寫法（跳脫字元是 `，反斜線是一般的字，有 here-string 與 {…}）。 */
function split(text, ps, depth = 0) {
  if (depth > 20) throw new Unparsable();
  const out = [];
  let cur = { words: [], bodies: [] };
  let word = null;
  let target = false; // 下一個字是重導向的目標，不是參數
  let pending = []; // 這一行還沒讀的 heredoc
  const flush = () => {
    if (word === null) return;
    if (target) target = false;
    else cur.words.push(word);
    word = null;
  };
  const end = () => {
    flush();
    target = false;
    if (cur.words.length) out.push(cur);
    cur = { words: [], bodies: [] };
  };
  const inner = body => out.push(...split(body, ps, depth + 1));
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r') { flush(); i++; continue; }
    if (c === '\n') {
      end();
      // heredoc：下一行起到結尾記號那一行
      const read = bodies(text, i + 1, pending);
      read.bodies.forEach((body, k) => {
        pending[k].owner.bodies.push(body);
        if (pending[k].expand) expansions(body, ps, out, depth);
      });
      pending = [];
      i = read.pos;
      continue;
    }
    if (c === '#' && word === null) {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ps && c === '<' && text[i + 1] === '#') { flush(); const stop = text.indexOf('#>', i + 2); i = stop < 0 ? n : stop + 2; continue; }
    if (c === ';' || c === '|') { end(); i++; continue; }
    if (c === '&') {
      if (text[i + 1] === '>') { flush(); i += text[i + 2] === '>' ? 3 : 2; target = true; continue; }
      // PowerShell 開頭的 & 是呼叫運算子，後面接要執行的程式
      if (ps && word === null && !cur.words.length && text[i + 1] !== '&') { i++; continue; }
      end();
      i++;
      continue;
    }
    if (c === '(' || c === ')' || (ps && (c === '{' || c === '}'))) {
      if (!ps && c === '(' && word !== null && /^[A-Za-z_]\w*\+?=$/.test(word)) {
        // 陣列指定 a=( … )：裡面是字，不是指令
        const stop = closing(text, i, ps);
        word += text.slice(i, stop + 1);
        i = stop + 1;
        continue;
      }
      end();
      i++;
      continue;
    }
    if (c === '<' || c === '>') {
      if (word !== null && /^\d+$/.test(word)) word = null; // 2>、0< 這類的檔案代號
      else flush();
      if (!ps && (c === '<' || c === '>') && text[i + 1] === '(') {
        const stop = closing(text, i + 1, ps);
        inner(text.slice(i + 2, stop));
        i = stop + 1;
        continue;
      }
      if (!ps && c === '<' && text[i + 1] === '<' && text[i + 2] === '<') { i += 3; target = true; continue; }
      if (!ps && c === '<' && text[i + 1] === '<') {
        const doc = delimiter(text, i + 2);
        pending.push({ ...doc, owner: cur });
        i = doc.next;
        continue;
      }
      i++;
      while (i < n && /[<>|]/.test(text[i])) i++;
      if (text[i] === '&') {
        i++;
        while (i < n && /[\d-]/.test(text[i])) i++;
        continue;
      }
      target = true;
      continue;
    }
    if (ps && c === '@' && (text[i + 1] === "'" || text[i + 1] === '"') && /^\r?\n/.test(text.slice(i + 2))) {
      // here-string：@' … '@（照字面）與 @" … "@（會展開 $(…)）
      const q = text[i + 1];
      const close = text.slice(i).search(new RegExp(`\\n${q}@`));
      if (close < 0) throw new Unparsable();
      const body = text.slice(i + 2, i + close);
      if (q === '"') expansions(body, ps, out, depth);
      word = (word ?? '') + body;
      i += close + 3;
      continue;
    }
    if (!ps && c === '\\') {
      if (text[i + 1] === '\n') { i += 2; continue; }
      word = (word ?? '') + (text[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (ps && c === '`') {
      if (text[i + 1] === '\n' || (text[i + 1] === '\r' && text[i + 2] === '\n')) { i += text[i + 1] === '\r' ? 3 : 2; continue; }
      word = (word ?? '') + (text[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (c === "'") {
      const stop = single(text, i, ps);
      word = (word ?? '') + (ps ? text.slice(i + 1, stop).replaceAll("''", "'") : text.slice(i + 1, stop));
      i = stop + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let value = '';
      for (;;) {
        if (j >= n) throw new Unparsable();
        const d = text[j];
        if (d === '"') {
          if (ps && text[j + 1] === '"') { value += '"'; j += 2; continue; }
          j++;
          break;
        }
        if (!ps && d === '\\') {
          const next = text[j + 1];
          if (next === '\n') { j += 2; continue; }
          value += '$`"\\'.includes(next) ? next : d + (next ?? '');
          j += 2;
          continue;
        }
        if (ps && d === '`') { value += text[j + 1] ?? ''; j += 2; continue; }
        if (d === '$' && text[j + 1] === '(') {
          const stop = closing(text, j + 1, ps);
          inner(text.slice(j + 2, stop));
          value += text.slice(j, stop + 1);
          j = stop + 1;
          continue;
        }
        if (!ps && d === '`') {
          const stop = backtick(text, j);
          inner(text.slice(j + 1, stop).replace(/\\`/g, '`'));
          value += text.slice(j, stop + 1);
          j = stop + 1;
          continue;
        }
        value += d;
        j++;
      }
      word = (word ?? '') + value;
      i = j;
      continue;
    }
    if (!ps && c === '$' && text[i + 1] === '(') {
      const stop = closing(text, i + 1, ps);
      inner(text.slice(i + 2, stop));
      word = (word ?? '') + text.slice(i, stop + 1);
      i = stop + 1;
      continue;
    }
    if (!ps && c === '$' && text[i + 1] === "'") {
      let j = i + 2;
      let value = '';
      while (j < n && text[j] !== "'") {
        if (text[j] === '\\') { value += text[j + 1] ?? ''; j += 2; } else value += text[j++];
      }
      if (j >= n) throw new Unparsable();
      word = (word ?? '') + value;
      i = j + 1;
      continue;
    }
    if (!ps && c === '`') {
      const stop = backtick(text, i);
      inner(text.slice(i + 1, stop).replace(/\\`/g, '`'));
      word = (word ?? '') + text.slice(i, stop + 1);
      i = stop + 1;
      continue;
    }
    word = (word ?? '') + c;
    i++;
  }
  end();
  // 最後一行的 heredoc 沒有內容（sh 讀到結尾），照空的算
  for (const doc of pending) doc.owner.bodies.push('');
  return out;
}

// ── 判斷每個簡單指令 ──────────────────────────────────────────────────────────

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;
const KEYWORDS = new Set(['!', '{', '}', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', 'time', 'coproc']);
/** 前面接著的程式（env、sudo…）：它們的選項裡要接值的字母或長名稱；拿掉之後看真正執行的程式。 */
const WRAPPERS = {
  env: { values: 'uCSP', long: ['unset', 'chdir', 'split-string'] },
  sudo: { values: 'ugCDhprtUT', long: ['user', 'group', 'chdir', 'host', 'prompt', 'role', 'type', 'other-user', 'command-timeout'] },
  doas: { values: 'uC' },
  command: {}, builtin: {}, exec: { values: 'a' }, nohup: {}, time: { values: 'fo' }, chronic: {}, unbuffer: {},
  nice: { values: 'n', long: ['adjustment'] },
  ionice: { values: 'cnpPu' },
  stdbuf: { values: 'ioe' },
  timeout: { values: 'sk', long: ['signal', 'kill-after'], positional: 1 },
  xargs: { values: 'IiLlnPdEsa', long: ['replace', 'max-lines', 'max-args', 'max-procs', 'delimiter', 'eof', 'max-chars', 'arg-file'] },
  watch: { values: 'nd', long: ['interval', 'differences'] },
  wsl: { values: 'du', long: ['distribution', 'user', 'cd'], skip: ['-e', '--exec', '--shell-type'] },
};
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'mksh', 'fish']);
const POWERSHELLS = new Set(['pwsh', 'powershell', 'powershell_ise']);
const PROGRAM = word => word.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|bat|com)$/, '');

/** 拿掉前面接著的程式與它的選項，回傳剩下的字；env -S 的值另外當指令看。 */
function unwrap(name, words, ps, found) {
  const spec = WRAPPERS[name];
  let i = 0;
  let positional = spec.positional ?? 0;
  while (i < words.length) {
    const word = words[i];
    if (word === '--') { i++; break; }
    if (spec.skip?.includes(word)) { i++; continue; }
    if (name === 'env' && ASSIGNMENT.test(word)) { i++; continue; }
    if (word.startsWith('--') && word.length > 2) {
      const [long, value] = word.slice(2).split(/=(.*)/s);
      if (spec.long?.includes(long)) {
        const given = value ?? words[++i] ?? '';
        if (long === 'split-string') found.push(...split(given, ps));
      }
      i++;
      continue;
    }
    if (word.startsWith('-') && word.length > 1) {
      for (let k = 1; k < word.length; k++) {
        if (spec.values?.includes(word[k])) {
          const given = k < word.length - 1 ? word.slice(k + 1) : words[++i] ?? '';
          if (name === 'env' && word[k] === 'S') found.push(...split(given, ps));
          break;
        }
      }
      i++;
      continue;
    }
    if (positional > 0) { positional--; i++; continue; }
    break;
  }
  return words.slice(i);
}

/**
 * shell 要執行的指令文字：sh、bash 的 -c 後面那段；fish 的 -c、--command 與 -C、--init-command。沒有時回傳 undefined
 * （執行的是腳本檔或 heredoc）。接值的選項（-o、+o 接選項名稱，-O、+O 接 shopt 的名稱，--rcfile 接檔名）後面那個字不是指令。
 */
function shellCommand(name, args) {
  let c = false;
  const fish = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (name === 'fish') {
      const [long, value] = arg.split(/=(.*)/s);
      if (long === '--command' || long === '--init-command') fish.push(value ?? args[++i] ?? '');
      else if (/^-[A-Za-z]+$/.test(arg) && /[cC]/.test(arg)) {
        const k = arg.search(/[cC]/);
        fish.push(k < arg.length - 1 ? arg.slice(k + 1) : args[++i] ?? '');
      } else if (!arg.startsWith('-')) break;
      continue;
    }
    if (arg === '--rcfile' || arg === '--init-file') { i++; continue; }
    if (/^[-+][A-Za-z]+$/.test(arg)) {
      if (arg.includes('c')) c = true;
      i += (arg.match(/[oO]/g) ?? []).length; // -euo pipefail、-O extglob
      continue;
    }
    if (arg.startsWith('--')) continue;
    return c ? [arg] : undefined;
  }
  return fish.length ? fish : undefined;
}

/** pwsh、powershell 要執行的指令文字（-Command、-EncodedCommand，或 Windows PowerShell 預設把位置參數當指令）。 */
function powershellCommand(args) {
  const valued = ['-executionpolicy', '-ex', '-ep', '-windowstyle', '-w', '-workingdirectory', '-wd', '-configurationname', '-config',
    '-outputformat', '-of', '-o', '-inputformat', '-if', '-in', '-settingsfile', '-settings', '-custompipename', '-version', '-v', '-psconsolefile'];
  for (let i = 0; i < args.length; i++) {
    const [param, attached] = args[i].split(/:(.*)/s);
    const lower = param.toLowerCase();
    if (lower.startsWith('-') || lower.startsWith('/')) {
      const name = '-' + lower.slice(1);
      if (['-c', '-cwa'].includes(name) || (name.length >= 3 && '-command'.startsWith(name)) || '-commandwithargs'.startsWith(name) && name.length > 8) {
        return [attached, ...args.slice(i + 1)].filter(part => part !== undefined).join(' ');
      }
      if (['-e', '-ec'].includes(name) || (name.length >= 3 && '-encodedcommand'.startsWith(name))) {
        const encoded = attached ?? args[i + 1] ?? '';
        const decoded = Buffer.from(encoded, 'base64').toString('utf16le');
        if (!decoded || Buffer.from(decoded, 'utf16le').toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) throw new Unparsable();
        return decoded;
      }
      if (valued.includes(name) || (name.length >= 2 && '-file'.startsWith(name))) {
        if ('-file'.startsWith(name) && name.length >= 2) return undefined;
        if (attached === undefined) i++;
      }
      continue;
    }
    return args.slice(i).join(' ');
  }
  return undefined;
}

/** 整個資料夾的 pathspec：.、./、..、*、:/、:(top) 這類。 */
const WHOLE = /^(?::\/|:\(top\))?(?:\.{1,2}\/?)?\*?$/i;
const isWhole = path => path !== '' && WHOLE.test(path);
const isOwnHooks = value => /^(?:\.\/)?\.githooks\/?$/.test(value);
const hooksKey = key => key.toLowerCase() === 'core.hookspath';
/** 換得掉 hook 的設定：core.hooksPath（設回 .githooks 不擋），與引進別的設定檔的 include.path、includeIf.<條件>.path。 */
const guardedKey = key => hooksKey(key) || /^include(?:if\..*)?\.path$/is.test(key);

/** 子命令的選項：要接值的短選項字母與長選項（接值的那個字不是參數）。 */
const SPECS = {
  add: { values: '', long: ['chmod', 'pathspec-from-file'] },
  commit: { values: 'mFCct', long: ['message', 'file', 'reuse-message', 'reedit-message', 'fixup', 'squash', 'author', 'date', 'template', 'cleanup', 'trailer', 'pathspec-from-file'] },
  push: { values: 'o', long: ['push-option', 'repo', 'receive-pack', 'exec'] },
  reset: { values: '', long: ['pathspec-from-file'] },
  clean: { values: 'e', long: ['exclude'] },
  checkout: { values: 'bB', long: ['orphan', 'conflict', 'pathspec-from-file'] },
  restore: { values: 's', long: ['source', 'conflict', 'pathspec-from-file'] },
  stash: { values: 'm', long: ['message', 'pathspec-from-file'] },
  config: { values: 'f', long: ['file', 'blob', 'type', 'default', 'comment', 'value'] },
};

function options(args, spec = { values: '', long: [] }) {
  const shorts = new Set();
  const longs = [];
  const positionals = [];
  let ended = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (ended) { positionals.push(arg); continue; }
    if (arg === '--') { ended = true; continue; }
    if (arg.startsWith('--')) {
      const [name, value] = arg.slice(2).split(/=(.*)/s);
      longs.push({ name: name.toLowerCase(), value: value ?? (spec.long.includes(name) ? args[++i] : undefined) });
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let k = 1; k < arg.length; k++) {
        shorts.add(arg[k]);
        if (spec.values.includes(arg[k])) {
          if (k === arg.length - 1) i++;
          break;
        }
      }
      continue;
    }
    positionals.push(arg);
  }
  // git 接受唯一的前綴（--no-verif 就是 --no-verify）：寫出的名稱是全名的前綴就算。前綴不唯一時 git 自己會報錯，擋下也沒差。
  const long = (full, min = 1) => longs.some(({ name }) => name.length >= min && full.startsWith(name));
  return { shorts, longs, positionals, long };
}

function config(args) {
  const { shorts, longs, positionals, long } = options(args, SPECS.config);
  const [first] = positionals;
  // 整個區段移除或改名：core 沒了 core.hooksPath 也沒了。用編輯器改設定檔：看不到改了什麼。
  const section = ['rename-section', 'remove-section'].includes(first) ? positionals[1]
    : long('rename-section', 3) || long('remove-section', 3) ? positionals[0] : undefined;
  if (section !== undefined && /^(?:core|include|includeif\..*)$/is.test(section)) return REASONS.hooksPath;
  if (first === 'edit' || shorts.has('e') || long('edit', 2)) return REASONS.hooksPath;
  const at = positionals.findIndex(guardedKey);
  if (at < 0) return undefined;
  const read = ['get', 'get-all', 'get-regexp', 'get-urlmatch', 'list', 'show-origin', 'show-scope', 'name-only'];
  if (shorts.has('l') || longs.some(({ name }) => read.slice(0, 5).some(full => full.startsWith(name) && name.length >= 3))) return undefined;
  if (first === 'get' || first === 'list') return undefined;
  if (['unset', 'rename-section', 'remove-section', 'edit'].includes(first) || long('unset', 3) || long('unset-all', 3) || long('rename-section', 3) || long('remove-section', 3)) return REASONS.hooksPath;
  const value = positionals[at + 1] ?? longs.find(({ name }) => name === 'value')?.value;
  if (first === 'set' || long('add', 2) || long('replace-all', 3) || at === 0) {
    if (value === undefined && first !== 'set' && !long('add', 2) && !long('replace-all', 3)) return undefined; // git config core.hooksPath：只讀
    return hooksKey(positionals[at]) && isOwnHooks(value ?? '') ? undefined : REASONS.hooksPath;
  }
  return undefined;
}

const quote = arg => `'${arg.replaceAll("'", "'\\''")}'`;

function git(args, depth) {
  // -c alias.<名稱>=<值>：子命令是這個名稱時，換成值再看（! 開頭的值是 shell 指令）。值在環境變數裡（--config-env）時看不到。
  const aliases = new Map();
  let i = 0;
  for (; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-c') {
      const [key, value] = (args[++i] ?? '').split(/=(.*)/s);
      if (guardedKey(key) && !(hooksKey(key) && isOwnHooks(value ?? ''))) return REASONS.hooksPath;
      if (/^alias\./i.test(key)) aliases.set(key.slice(6).toLowerCase(), value ?? '');
    } else if (arg === '--config-env' || arg.startsWith('--config-env=')) {
      const pair = arg === '--config-env' ? args[++i] ?? '' : arg.slice('--config-env='.length);
      const key = pair.split('=')[0];
      if (guardedKey(key)) return REASONS.hooksPath;
      if (/^alias\./i.test(key)) aliases.set(key.slice(6).toLowerCase(), undefined);
    } else if (['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--attr-source'].includes(arg)) i++;
    else if (!arg.startsWith('-')) break;
  }
  const subcommand = (args[i] ?? '').toLowerCase();
  const rest = args.slice(i + 1);
  if (!subcommand) return undefined;
  if (aliases.has(subcommand)) {
    const value = aliases.get(subcommand);
    if (value === undefined) throw new Unparsable();
    const tail = rest.map(quote).join(' ');
    return value.startsWith('!') ? scan(`${value.slice(1)} ${tail}`, false, depth + 1) : scan(`git ${value} ${tail}`, false, depth + 1);
  }
  const { shorts, positionals, long } = options(rest, SPECS[subcommand]);
  if (long('no-verify', 4)) return REASONS.noVerify;
  switch (subcommand) {
    case 'add':
      if (shorts.has('A') || shorts.has('u') || long('all') || long('update') || long('no-ignore-removal', 4) || positionals.some(isWhole)) return REASONS.add;
      break;
    case 'commit':
      if (shorts.has('n')) return REASONS.commitN;
      if (shorts.has('a') || long('all', 2) || positionals.some(isWhole)) return REASONS.commitAll;
      break;
    case 'push':
      if (shorts.has('f') || long('force') || long('force-with-lease') || positionals.some(p => p.startsWith('+'))) return REASONS.force;
      break;
    case 'reset':
      if (long('hard')) return REASONS.reset;
      break;
    case 'clean':
      if (shorts.has('f') || long('force')) return REASONS.clean;
      break;
    case 'checkout':
    case 'restore':
      if (positionals.some(isWhole)) return REASONS.restore;
      break;
    case 'stash':
      if (!['list', 'show'].includes(positionals[0])) return REASONS.stash;
      break;
    case 'config':
      return config(rest);
  }
  return undefined;
}

/** GitHub 的 API 改 repo 的檔：contents、git 物件的寫入，與 GraphQL 的 createCommitOnBranch。 */
const WRITE_ENDPOINT = /(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/(?:contents|git\/(?:blobs|trees|commits|refs|tags))(?:[/?]|$)/i;
function gh(args) {
  if ((args[0] ?? '').toLowerCase() !== 'api') return undefined;
  let method;
  let fields = false;
  let unseen = false; // body 從檔案或 stdin 讀（--input、-F key=@檔案），看不到內容
  const values = [];
  const positionals = [];
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    const [name, attached] = arg.split(/=(.*)/s);
    if (arg === '-X' || arg === '--method') method = args[++i];
    else if (arg.startsWith('-X') && arg.length > 2) method = arg.slice(2);
    else if (name === '--method') method = attached;
    else if (['-f', '-F', '--field', '--raw-field', '--input'].includes(arg) || ['--field', '--raw-field', '--input'].includes(name)) {
      const value = arg === name ? args[++i] ?? '' : attached ?? '';
      fields = true;
      values.push(value);
      if (name === '--input' || (['-F', '--field'].includes(name) && /^[^=]*=@/s.test(value))) unseen = true;
    }
    else if (['-H', '--header', '-q', '--jq', '-t', '--template', '--hostname', '--cache', '-p', '--preview'].includes(arg)) i++;
    else if (!arg.startsWith('-')) positionals.push(arg);
  }
  const verb = (method ?? (fields ? 'POST' : 'GET')).toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return undefined;
  const endpoint = positionals[0] ?? '';
  if (WRITE_ENDPOINT.test(endpoint)) return REASONS.githubWrite;
  // GraphQL 一律是 POST：看得到的 body 有 createCommitOnBranch，或 body 看不到，都擋。
  if (endpoint.toLowerCase() === 'graphql' && (unseen || values.some(value => /createCommitOnBranch/i.test(value)))) return REASONS.githubWrite;
  return undefined;
}

const HTTP = new Set(['curl', 'wget', 'invoke-restmethod', 'irm', 'invoke-webrequest', 'iwr', 'http', 'https', 'xh', 'xhs']);
const PS_HTTP = new Set(['invoke-restmethod', 'irm', 'invoke-webrequest', 'iwr']);
const HTTPIE = new Set(['http', 'https', 'xh', 'xhs']);
const WRITE_METHOD = /^(?:PUT|POST|PATCH|DELETE)$/i;

/** curl、wget、Invoke-RestMethod、httpie 這類直接打 GitHub API 寫檔：指名寫入的方法，或帶著 body（各程式的寫法不同）。 */
function http(name, args) {
  const url = args.find(arg => /api\.github\.com\//i.test(arg));
  if (!url || !WRITE_ENDPOINT.test(url.replace(/^.*?api\.github\.com\//i, ''))) return undefined;
  const writes = args.some((arg, i) => {
    if (WRITE_METHOD.test(arg)) return true; // curl -X PUT、wget --method PUT、http PUT …、-Method Put
    if (PS_HTTP.has(name)) {
      // PowerShell 的參數不分大小寫、接受唯一的前綴（-Meth Put、-Bo $x）。
      if (!arg.startsWith('-')) return false;
      const [param, attached] = arg.slice(1).toLowerCase().split(/:(.*)/s);
      if (param.length >= 2 && 'method'.startsWith(param)) return !/^(?:get|head)$/i.test(attached ?? args[i + 1] ?? '');
      return param.length >= 2 && ['body', 'infile', 'form'].some(full => full.startsWith(param));
    }
    if (/^-X./.test(arg)) return WRITE_METHOD.test(arg.slice(2));
    const [flag, value] = arg.split(/=(.*)/s);
    if (['--request', '--method'].includes(flag) && value !== undefined) return WRITE_METHOD.test(value);
    if (/^(?:-d|--data.*|-F|--form.*|--json|-T|--upload-file|--post-data|--post-file|--body-data|--body-file|--raw)$/i.test(flag)) return true;
    // httpie 的資料（key=value、key:=json、key@檔案；key==value 是網址參數）：有資料就是 POST。
    return HTTPIE.has(name) && (arg === '-f' || (!arg.startsWith('-') && arg !== url && /^[^=:@/]+(?::=|=|@)/s.test(arg) && !/^[^=]*==/s.test(arg)));
  });
  return writes ? REASONS.githubWrite : undefined;
}

function judge(command, ps, depth) {
  let words = command.words;
  for (;;) {
    while (words.length && (ASSIGNMENT.test(words[0]) || KEYWORDS.has(words[0]))) words = words.slice(1);
    // PowerShell 的 $x = git …：等號右邊照樣執行
    if (ps && words.length > 2 && words[0].startsWith('$') && /^[-+*/]?=$/.test(words[1])) { words = words.slice(2); continue; }
    if (!words.length) return undefined;
    const name = PROGRAM(words[0]);
    if (!Object.hasOwn(WRAPPERS, name)) break;
    const found = [];
    words = unwrap(name, words.slice(1), ps, found);
    for (const inner of found) {
      const reason = judge(inner, ps, depth + 1);
      if (reason) return reason;
    }
  }
  const name = PROGRAM(words[0]);
  const args = words.slice(1);
  const nested = (text, inPs) => scan(text, inPs, depth + 1);
  if (SHELLS.has(name)) {
    const texts = shellCommand(name, args);
    if (texts) {
      for (const text of texts) { const reason = nested(text, false); if (reason) return reason; }
      return undefined;
    }
    for (const body of command.bodies) { const reason = nested(body, false); if (reason) return reason; }
    return undefined;
  }
  if (POWERSHELLS.has(name)) {
    const text = powershellCommand(args);
    if (text !== undefined) return nested(text, true);
    for (const body of command.bodies) { const reason = nested(body, true); if (reason) return reason; }
    return undefined;
  }
  if (name === 'eval') return nested(args.join(' '), false);
  if (name === 'invoke-expression' || name === 'iex') return nested(args.filter(arg => !/^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i.test(arg)).join(' '), true);
  if (name === 'cmd') {
    // /c 後面的指令可以直接黏著（/c"git …"），Git Bash 裡寫成 //c。cmd 的跳脫字元是 ^（g^it 就是 git）：拿掉再照 Bash 的規則切。
    const at = args.findIndex(arg => /^\/\/?[ck]/i.test(arg));
    if (at < 0) return undefined;
    const text = [args[at].replace(/^\/\/?[ck]/i, ''), ...args.slice(at + 1)].join(' ').replace(/\^(.)/gs, '$1');
    return nested(text, false);
  }
  if (name === 'git') return git(args, depth);
  if (name === 'gh') return gh(args);
  if (HTTP.has(name)) return http(name, args);
  return undefined;
}

function scan(text, ps, depth = 0) {
  if (depth > 20) throw new Unparsable();
  for (const command of split(text, ps)) {
    const reason = judge(command, ps, depth);
    if (reason) return reason;
  }
  return undefined;
}

/** 這次呼叫要擋的原因；不用擋時回傳 undefined。 */
function verdict(input) {
  let data;
  try { data = JSON.parse(input); } catch { return REASONS.unreadable; }
  if (!data || typeof data !== 'object') return REASONS.unreadable;
  const tool = String(data.tool_name ?? '');
  if (/^mcp__.*github.*__(?:create_or_update_file|push_files|delete_file)$/i.test(tool)) return REASONS.githubWrite;
  const command = data.tool_input?.command;
  if (command === undefined || command === null) return undefined;
  if (typeof command !== 'string') return REASONS.unreadable;
  // GIT_CONFIG_COUNT／GIT_CONFIG_KEY_<n> 這類環境變數也能換掉 hook 的設定，指定的寫法太多（export、$env:），出現就擋。
  // 這一條看整段文字，heredoc 裡寫到也算：要寫這類文字進檔案時用編輯檔案的工具。
  if (/\bGIT_CONFIG_(?:KEY_\d+|PARAMETERS)\b/i.test(command) && /core\.hookspath|\binclude(?:if)?\.|\balias\./i.test(command)) return REASONS.hooksPath;
  try {
    return scan(command, tool === 'PowerShell');
  } catch (error) {
    if (!(error instanceof Unparsable) && !(error instanceof RangeError)) throw error;
    return /\bgit\b/i.test(command) ? REASONS.unparsable : undefined;
  }
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  let reason;
  try { reason = verdict(input); } catch { reason = REASONS.unreadable; }
  if (reason) {
    console.error(`已擋下：${reason}（AGENTS.md「底線」）。真的需要的話，請使用者自己在終端機執行。`);
    process.exit(2);
  }
  process.exit(0);
});
