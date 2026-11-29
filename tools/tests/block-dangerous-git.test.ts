import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// 外掛架構檢查環節 9 結論第 1 條（Q1）；iStock 用新專案模板時回報的繞法與誤擋（docs/tasks/guard-hardening.md）。
// 這兩個路徑寫在這裡，只改 hook 或設定的 commit，pre-commit 也會跑這個測試。
const hook = fileURLToPath(new URL('../../.claude/hooks/block-dangerous-git.mjs', import.meta.url));
const settings = new URL('../../.claude/settings.json', import.meta.url);

function exitCode(stdin: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hook], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', reject);
    child.on('close', resolve);
    child.stdin.end(stdin);
  });
}
/** 回傳結果不是 expected 的指令；一次開 4 個程序，這台電腦的記憶體不多。 */
async function wrong(commands: string[], expected: number, tool = 'Bash'): Promise<string[]> {
  const codes: (number | null)[] = [];
  for (let i = 0; i < commands.length; i += 4) {
    codes.push(...await Promise.all(commands.slice(i, i + 4).map(command => exitCode(JSON.stringify({ tool_name: tool, tool_input: { command } })))));
  }
  return commands.filter((_, i) => codes[i] !== expected);
}
const both = async (commands: string[], expected: number) => [...await wrong(commands, expected, 'Bash'), ...await wrong(commands, expected, 'PowerShell')];

void test('Q1 擋下的寫法：原本七類、跳過 hook 的旗標，以及 git.exe、大小寫不同、前面接 -C／-c', async () => {
  const blocked = [
    'git add -A', 'git add --all', 'git add .', 'git add -u',
    'git commit -am "x"', 'git push --force', 'git push -f origin main', 'git push --force-with-lease',
    'git reset --hard HEAD~1', 'git clean -fd', 'git checkout .', 'git restore -- .',
    'git stash', 'git stash pop',
    'git commit --no-verify -m x', 'git push --no-verify', 'git commit -n -m x', 'git commit -nm x',
    'git -c core.hooksPath=/dev/null commit -m x', 'git -c "core.hooksPath=nul" commit -m x',
    'git.exe stash', 'Git stash', 'GIT ADD -A', 'git STASH', 'GIT.EXE reset --hard',
    'git -C ../other add -A', 'git -C "D:\\a b" stash', 'git -c color.ui=false stash', 'git -c core.quotepath=false -C x reset --hard',
    'git --no-optional-locks stash', 'git --git-dir .git --work-tree . stash', 'git --git-dir=.git stash',
    '"C:\\Program Files\\Git\\cmd\\git.exe" stash', 'cd x\ngit stash', 'cd x && git stash', 'git status; git stash',
  ];
  assert.deepEqual(await both(blocked, 2), []);
  assert.deepEqual(await wrong(['& git.exe add -A', '& "C:\\Program Files\\Git\\cmd\\git.exe" stash'], 2, 'PowerShell'), []);
});

void test('Q1 不擋的寫法：stash list、逐一 stage、--force-if-includes 與其他日常指令', async () => {
  const allowed = [
    'git stash list', 'git stash show', 'git -C other stash list', 'git add src/a.ts', 'git add -- src/a.ts tests/a.test.ts', 'git add *.md',
    'git status --short', 'git commit -m "fix"', 'git commit --amend --no-edit', 'git commit --allow-empty -m x',
    'git push', 'git push -u origin main', 'git push --force-if-includes', 'git push -n', 'git push --follow-tags',
    'git -c core.quotepath=false diff --cached', 'git log --oneline -5', 'git checkout -- src/a.ts', 'git checkout -b x', 'git checkout -',
    'git restore --staged src/a.ts', 'git clean -n', 'git reset --soft HEAD~1', 'npm test', 'legit stash', 'git config core.hooksPath',
    'git merge -n origin/main', 'git fetch -q origin main',
  ];
  assert.deepEqual(await both(allowed, 0), []);
  assert.equal(await exitCode('{}'), 0);
  assert.equal(await exitCode(JSON.stringify({ tool_name: 'Bash', tool_input: {} })), 0);
});

void test('A3 縮寫：git 接受唯一的前綴，照全名擋', async () => {
  const blocked = [
    'git commit --no-verif -m x', 'git push --no-ver', 'git merge --no-verify origin/main', 'git push --forc', 'git push --force-with origin x',
    'git push --force-with-lease=main:abc', 'git add --al', 'git add --upd', 'git add --no-ignore-removal', 'git reset --ha', 'git clean --forc', 'git commit --al -m x',
  ];
  assert.deepEqual(await both(blocked, 2), []);
});

void test('A3 core.hooksPath：改到別處、取消、用環境變數換掉都擋；設回 .githooks 與只讀不擋', async () => {
  const blocked = [
    'git config core.hooksPath /dev/null', 'git config --local core.hooksPath x', 'git config --global core.hooksPath x', 'git config --unset core.hooksPath',
    'git config --unset-all core.hookspath', 'git config set core.hooksPath x', 'git config unset core.hooksPath', 'git config --file .git/config core.hooksPath x',
    'git config --replace-all core.hooksPath x', 'git -c core.hooksPath commit -m x', 'git --config-env core.hooksPath=HOOKS commit -m x', 'git --config-env=core.hooksPath=HOOKS commit',
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x', 'export GIT_CONFIG_KEY_0=core.hooksPath',
  ];
  assert.deepEqual(await both(blocked, 2), []);
  const allowed = [
    'git config core.hooksPath .githooks', 'git config core.hooksPath ./.githooks/', 'git config --get core.hooksPath', 'git config get core.hooksPath',
    'git config --list', 'git config -l', 'git -c core.hooksPath=.githooks commit -m x', 'git config user.name x',
  ];
  assert.deepEqual(await both(allowed, 0), []);
});

void test('A3 refspec 前面的 + 也是強制推', async () => {
  assert.deepEqual(await both(['git push origin +main', 'git push origin "+refs/heads/a:refs/heads/a"', 'git push origin main +x'], 2), []);
});

void test('A3 讀不懂就擋：輸入不是 JSON、指令不是字串；指令讀不懂又提到 git', async () => {
  assert.equal(await exitCode('not json'), 2);
  assert.equal(await exitCode('null'), 2);
  assert.equal(await exitCode(JSON.stringify({ tool_name: 'Bash', tool_input: { command: ['git', 'stash'] } })), 2);
  assert.deepEqual(await wrong(['git commit -m "x', "git push 'x", 'echo $(git stash', 'git commit -m x <<'], 2), []);
  assert.deepEqual(await wrong(['echo "x', 'cat <<'], 0), []);
});

void test('A3 包起來的指令照樣拆開看：sh -c、eval、$(…)、反引號、env、sudo、xargs、if、子 shell、heredoc 給 shell', async () => {
  const blocked = [
    'bash -c "git push --force"', "sh -lc 'git stash'", 'bash -euo pipefail -c "git add -A"', 'eval "git stash"', 'echo $(git stash)', 'x=`git stash`',
    'echo "$(git push --force)"', 'diff <(git stash) x', 'env FOO=1 git stash', 'env -S "git stash"', 'sudo -u me git stash', 'command git stash', 'nohup git push -f &',
    'timeout 10 git push --force', 'xargs git add -A', 'if true; then git stash; fi', 'for f in a; do git add .; done', '(git stash)', '{ git stash; }', '! git stash',
    'bash <<EOF\ngit stash\nEOF', "sh <<'EOF'\ngit push --force\nEOF", 'cat <<EOF\n$(git stash)\nEOF', 'git commit \\\n  -am x', 'wsl git stash', 'wsl -d Ubuntu -- git stash',
    'nice -n 5 git stash', 'FOO=1 BAR=2 git stash',
  ];
  assert.deepEqual(await wrong(blocked, 2), []);
  const encoded = Buffer.from('git stash', 'utf16le').toString('base64');
  const ps = [
    'pwsh -Command "git stash"', 'powershell -c "git push --force"', 'pwsh -NoProfile -Command git add -A', `pwsh -EncodedCommand ${encoded}`, `powershell -enc ${encoded}`,
    'iex "git stash"', 'Invoke-Expression -Command "git stash"', 'cmd /c "git stash"', 'cmd.exe /C git add -A', '& { git stash }', '$(git stash)', '$x = git stash',
    'Get-ChildItem | ForEach-Object { git add . }', 'git commit `\n  -am x', '@"\n$(git stash)\n"@ | Out-Null',
  ];
  assert.deepEqual(await wrong(ps, 2, 'PowerShell'), []);
});

void test('C6 引號、heredoc、註解裡提到的字不誤擋：commit 訊息有「 -n 」、heredoc 寫到 git push --force', async () => {
  const allowed = [
    'git commit -m "fix: skip -n check"', 'git commit -m "x -a y"', 'git commit -m "-n"', 'git commit -m "add -A later"', "git commit -m 'git push --force is blocked'",
    "git commit -q -F - <<'EOF'\nmention git push --force and git add -A\nalso -n and don't\nEOF", 'cat <<EOF > notes.md\ngit push --force\nEOF',
    'git commit -m "$(cat <<\'EOF\'\nfix(hook): don\'t block -n in messages (git push --force)\nEOF\n)"', 'echo "git push --force"', "grep -n 'git stash' file",
    'git log --grep="--no-verify"', 'echo done # git stash', 'printf "%s" "git add -A"', 'node -e "console.log(1)" -- git stash', 'git commit -F msg.txt',
  ];
  assert.deepEqual(await wrong(allowed, 0), []);
  const ps = [
    'Write-Output "git stash"', "git commit -m 'it''s -n'", "@'\ngit push --force\n'@ | git commit -F -", 'git commit -m "x `"-n`" y"', 'Write-Host done # git stash',
    '<# git stash #> git status',
  ];
  assert.deepEqual(await wrong(ps, 0, 'PowerShell'), []);
});

void test('A4 GitHub 的寫檔工具與 API 寫檔擋下；讀與其他 GitHub 操作不擋', async () => {
  const tool = (name: string) => exitCode(JSON.stringify({ tool_name: name, tool_input: { owner: 'o', repo: 'r', path: 'a.md', content: 'x' } }));
  for (const name of ['mcp__github__create_or_update_file', 'mcp__github__push_files', 'mcp__github__delete_file', 'mcp__plugin_github_github__push_files']) assert.equal(await tool(name), 2, name);
  for (const name of ['mcp__github__create_pull_request', 'mcp__github__get_file_contents', 'Read']) assert.equal(await tool(name), 0, name);
  const blocked = [
    'gh api -X PUT repos/o/r/contents/a.md -f message=x -f content=eA==', 'gh api --method=PUT /repos/o/r/contents/a.md --input body.json',
    'gh api repos/o/r/contents/a.md -F message=x', 'gh api -XPOST repos/o/r/git/blobs -f content=x', 'gh api graphql -f query="mutation { createCommitOnBranch(input: {}) { commit { oid } } }"',
    'curl -X PUT https://api.github.com/repos/o/r/contents/a.md -d @body.json',
  ];
  assert.deepEqual(await wrong(blocked, 2), []);
  assert.deepEqual(await wrong(['Invoke-RestMethod -Method Put -Uri https://api.github.com/repos/o/r/contents/a.md -Body $b'], 2, 'PowerShell'), []);
  const allowed = [
    'gh api repos/o/r/contents/a.md', 'gh api -X GET search/code -f q=x', 'gh api repos/o/r/pulls/1/comments -f body=x', 'gh pr view 1',
    'curl https://api.github.com/repos/o/r/contents/a.md',
  ];
  assert.deepEqual(await wrong(allowed, 0), []);
});

// PR #145 的 Codex 審查（2026-11-29）找到的 5 個繞法，各照同一類補齊：換掉 hook 的設定、接值的 shell 選項、
// 讀不到的 GraphQL body、其他 HTTP 程式的寫法、cmd 的跳脫字元；另外補 -c alias（包起來的指令的同一類）。
void test('PR #145 審查：換掉 hook 的設定（區段、編輯器、include）、-c alias 都擋；讀設定與無關的 alias 不擋', async () => {
  const blocked = [
    'git config --remove-section core', 'git config --local --rename-section core other', 'git config remove-section core', 'git config rename-section CORE x',
    'git config -e', 'git config --edit', 'git config edit', 'git config --remove-section include',
    'git config include.path /tmp/x.cfg', 'git config --add includeIf.gitdir:~/.path /tmp/x.cfg', 'git config set include.path x',
    'git -c include.path=/tmp/x.cfg commit -m x', 'git --config-env=include.path=X commit -m x',
    "git -c alias.x='!git add -A' x", 'git -c alias.s=stash s', "git -c alias.p='push --force' p origin main", "git -c alias.c='commit -n' c -m x",
    'git --config-env=alias.p=ENVVAR p', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=include.path GIT_CONFIG_VALUE_0=/tmp/x git commit -m x',
  ];
  assert.deepEqual(await both(blocked, 2), []);
  const allowed = ['git config --remove-section alias', 'git config get include.path', 'git config --get-regexp include', 'git config --list',
    'git -c alias.st=status st', "git -c alias.l='log --oneline' l -5"];
  assert.deepEqual(await both(allowed, 0), []);
});

void test('PR #145 審查：shell 接值的選項（-O、+O、-o、--rcfile）與 fish 的 -c、--command、-C 後面的指令照樣看', async () => {
  const blocked = [
    "bash -O extglob -c 'git add -A'", "bash +O extglob -c 'git add -A'", "bash -o pipefail -c 'git add -A'", "bash -eO extglob -c 'git stash'",
    "bash --rcfile x -c 'git add -A'", "fish -c 'git add -A'", "fish --command='git add -A'", "fish -C 'git stash' x.fish", "fish -ic 'git stash'",
  ];
  assert.deepEqual(await wrong(blocked, 2), []);
  assert.deepEqual(await wrong(["bash -O extglob -c 'git status'", 'fish script.fish', "fish -c 'echo hi'"], 0), []);
});

void test('PR #145 審查：GraphQL 的 body 從檔案或 stdin 讀時看不到，擋；寫在指令裡的查詢不擋', async () => {
  const blocked = ['gh api graphql --input body.json', 'gh api graphql --input=body.json', 'gh api graphql --input -', 'gh api graphql -F query=@mutation.graphql',
    'gh api graphql --field=query=@q.graphql'];
  assert.deepEqual(await both(blocked, 2), []);
  assert.deepEqual(await both(["gh api graphql -f query='query { viewer { login } }'", 'gh api graphql -F owner=o -f query=x'], 0), []);
});

void test('PR #145 審查：wget、httpie 與 PowerShell 參數縮寫的寫入也擋；只讀不擋', async () => {
  const api = 'https://api.github.com/repos/o/r/contents/a.md';
  const blocked = [
    `wget --method=PUT --body-file=body.json ${api}`, `wget --method PUT --body-data=x ${api}`, `wget --post-file=b https://api.github.com/repos/o/r/git/blobs`,
    `http PUT ${api} content=x`, `http ${api} content=x`, `https ${api} message:=1`, `xh ${api} content@a.txt`, `http -f ${api} a=b`, `curl -XPUT ${api}`, `curl --request=PUT ${api}`,
  ];
  assert.deepEqual(await wrong(blocked, 2), []);
  const ps = [`Invoke-RestMethod -Meth Put -Uri ${api}`, `irm ${api} -Bo $b -Me Put`, `iwr -Uri ${api} -Method:Post`, `Invoke-WebRequest ${api} -InF a.json`];
  assert.deepEqual(await wrong(ps, 2, 'PowerShell'), []);
  assert.deepEqual(await wrong([`wget ${api}`, `http ${api} per_page==5`, `http ${api} Accept:application/json`, `curl ${api}`], 0), []);
  assert.deepEqual(await wrong([`Invoke-RestMethod -Method Get -Uri ${api}`, `irm ${api}`], 0, 'PowerShell'), []);
});

void test('PR #145 審查：cmd 的 ^ 跳脫、黏著的 /c"…" 與 Git Bash 的 //c 照樣看', async () => {
  const blocked = ['cmd /c g^it add -A', 'cmd /c "g^it add -A"', 'cmd /c"git add -A"', 'cmd /s /c "git stash"', 'cmd /c git^ add^ -A', 'cmd /k git stash'];
  assert.deepEqual(await both(blocked, 2), []);
  assert.deepEqual(await wrong(['cmd //c "git add -A"'], 2), []);
  assert.deepEqual(await both(['cmd /c "echo hi"', 'cmd /c dir', 'cmd /c "git status"'], 0), []);
});

void test('Q1、A4 .claude/settings.json 的 matcher 接 Bash、PowerShell 與 GitHub 的寫檔工具', async () => {
  type Entry = { matcher?: string; hooks: { command: string }[] };
  const config = JSON.parse(await readFile(settings, 'utf8')) as { hooks: { PreToolUse: Entry[] } };
  const entry = config.hooks.PreToolUse.find(e => e.hooks.some(h => h.command.includes('block-dangerous-git.mjs')));
  assert.ok(entry?.matcher);
  const matcher = new RegExp('^(?:' + entry.matcher + ')$');
  for (const tool of ['Bash', 'PowerShell', 'mcp__github__create_or_update_file', 'mcp__github__push_files', 'mcp__github__delete_file']) assert.ok(matcher.test(tool), tool);
  for (const tool of ['Read', 'Edit', 'Write', 'mcp__github__create_pull_request', 'mcp__github__get_file_contents']) assert.ok(!matcher.test(tool), tool);
});
