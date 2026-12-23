import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parse } from 'yaml';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const adminDir = () => path.resolve(process.env.LLM_ADMIN_DIR || '../.llmv2-admin');
export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export function saveConfig(name: string, value: unknown) {
  const dir = adminDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, randomUUID());
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, name));
}
function config(name: string) {
  const file = path.join(adminDir(), name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}
export type Remote = { id: string; description: string; schema: unknown; version: string };
export type Grant = {
  id: string;
  version: string;
  file?: string;
  access: 'admin' | 'confirm' | 'direct';
  runner: 'local' | 'docker';
};
type Policy = { skills: Record<string, string>; tools: Remote[]; grants: Grant[] };
export function permission(id: string, version: string, file?: string, settings = policy()): Grant {
  return (
    settings.grants.find((g) => g.id === id && g.version === version && g.file === file) ?? {
      id,
      version,
      file,
      access: 'admin',
      runner: 'docker',
    }
  );
}
export function stamp(g: Grant) {
  return digest(JSON.stringify([g.id, g.version, g.file, g.access, g.runner]));
}
export function visibleExtensions(privileged: boolean, entries = scan()) {
  const settings = policy();
  const scripts = entries
    .filter((s) => s.active)
    .flatMap((s) => s.scripts.map((file: string) => permission(s.id, s.version, file, settings)))
    .filter((g) => privileged || g.access !== 'admin');
  const remote = enabledTools().filter(
    (t) => privileged || permission(t.id, t.version, undefined, settings).access !== 'admin',
  );
  return { scripts, remote };
}
export function policy(): Policy {
  return { skills: {}, tools: [], grants: [], ...config('policy.json') };
}
const builtin: Record<string, string> = {
  'guizang-ppt-skill': '2c47a6e7b769596081bd406fc7a1bfe9ac7edb0a933c2310345884b6b489a262',
  'research-brief': 'd0e3a6fd6432e6a2486e9c82ecf0ecac2e7dcbb406b72ac4ad730eedd324111c',
};
const root = () => path.resolve(process.env.LLM_SKILLS_DIR || 'skills');
function inspect(dir: string) {
  const files = new Map<string, Buffer>();
  let bytes = 0;
  function walk(folder: string) {
    if (folder.split('/').length > 12) throw Error('目录过深');
    for (const f of fs
      .readdirSync(path.join(dir, folder), { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (f.name.startsWith('.') || ['node_modules', '__pycache__', 'venv'].includes(f.name)) continue;
      const name = folder + f.name;
      if (f.isDirectory()) {
        walk(name + '/');
        continue;
      }
      if (!f.isFile() || /[\\:]/.test(f.name)) throw Error('不支持链接或特殊文件');
      const file = path.join(dir, name);
      bytes += fs.statSync(file).size;
      if (files.size >= 500 || bytes > 16 * 1024 * 1024) throw Error('超过 500 个文件或 16 MB');
      files.set(name, fs.readFileSync(file));
    }
  }
  walk('');
  const version = digest(JSON.stringify([...files].map(([n, b]) => [n, digest(b)])));
  const md = files
    .get('SKILL.md')!
    .toString()
    .replace(/^\uFEFF/, '')
    .replace(/\r/g, '');
  if (md.length > 150000) throw Error('SKILL.md 过长');
  const head = md.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const meta = head ? parse(head[1], { maxAliasCount: 0 }) : {};
  const body = md.slice(head?.[0].length || 0).trim();
  const instructions = (body.split(/^## AGENT_WEB[ \t]*$/m)[1]?.split(/^## /m)[0] || body)
    .trim()
    .slice(0, 12000);
  const scripts = [...files.keys()].filter((n) => /\.(py|js|mjs|cjs|sh)$/.test(n));
  return {
    version,
    md,
    instructions,
    description: String(meta?.description || body.split('\n')[0]).slice(0, 220),
    scripts,
    files,
  };
}
function directories(dir: string, prefix = '', depth = 0): string[] {
  if (depth >= 4) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    if (
      !f.isDirectory() ||
      f.name.startsWith('.') ||
      ['node_modules', 'venv', '__pycache__'].includes(f.name) ||
      /[\\:]/.test(f.name)
    )
      return [];
    const child = path.join(dir, f.name);
    const id = prefix + f.name;
    if (fs.existsSync(path.join(child, 'SKILL.md'))) return [id];
    return directories(child, id + '/', depth + 1);
  });
}
export function scan() {
  const dir = root();
  if (!fs.existsSync(dir)) return [];
  const enabled = policy().skills;
  const result = [];
  for (const id of directories(dir)) {
    if (id === 'tmg-audit' || id.length > 200) continue;
    try {
      const { files, ...s } = inspect(path.join(dir, id));
      const active = (Object.hasOwn(enabled, id) ? enabled[id] : builtin[id]) === s.version;
      result.push({
        id,
        ...s,
        active,
        refs: [...files.keys()].filter((n) => /\.(txt|md|json|yaml|yml)$/i.test(n)),
      });
    } catch (e) {
      result.push({
        id,
        error: String(e).slice(0, 160),
        active: false,
        version: '',
        instructions: '',
        description: '',
        md: '',
        scripts: [] as string[],
        refs: [] as string[],
      });
    }
  }
  return result;
}
export function installed(id: string) {
  const s = scan().find((x) => x.id === id && x.active);
  if (!s) throw Error('技能未启用或内容已修改，请管理员复核');
  const snapshot = inspect(path.join(root(), id));
  if (snapshot.version !== s.version) throw Error('技能已变更');
  return snapshot;
}
export async function script(id: string, file: string, version: string, input: string, signal: AbortSignal) {
  const snap = installed(id);
  if (!snap.scripts.includes(file) || version !== snap.version) throw Error('脚本未授权或已变更');
  const { argv = [], stdin = '' } = JSON.parse(input);
  if (
    !Array.isArray(argv) ||
    argv.length > 64 ||
    argv.some((v) => typeof v !== 'string' || v.includes('\0')) ||
    typeof stdin !== 'string'
  )
    throw Error('需要字符串数组 argv 与字符串 stdin');
  const grant = permission(id, version, file);
  if (grant.runner === 'local' && (file.endsWith('.sh') || (grant.access !== 'admin' && argv.length)))
    throw Error('共享本机脚本只接收 stdin，不允许命令行参数或 Shell');
  const [image, cmd] = file.endsWith('.py')
    ? [process.env.SKILL_PYTHON_IMAGE || 'python:3.12-alpine', 'python']
    : file.endsWith('.sh')
      ? ['alpine:3.21', 'sh']
      : [process.env.SKILL_NODE_IMAGE || 'node:22-alpine', 'node'];
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'llmv2-'));
  const dir = path.join(parent, 'files');
  fs.mkdirSync(dir);
  const name = 'llmv2-' + randomUUID();
  try {
    const local = grant.runner === 'local';
    if (!local) fs.chmodSync(dir, 0o755);
    for (const [rel, buf] of snap.files) {
      const dest = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o755 });
      fs.writeFileSync(dest, buf, { mode: 0o644 });
      if (local) continue;
      fs.chmodSync(dest, 0o644);
      for (let sub = path.dirname(dest); sub !== dir; sub = path.dirname(sub)) fs.chmodSync(sub, 0o755);
    }
    signal.throwIfAborted();
    if (local) {
      const python = file.endsWith('.py');
      const interpreter = process.env.SKILL_PYTHON || process.env.TMG_PYTHON || 'python';
      const executable = python
        ? interpreter.includes(path.sep) || interpreter.includes('/')
          ? path.resolve(interpreter)
          : interpreter
        : process.execPath;
      const env: NodeJS.ProcessEnv = {
        PYTHONUTF8: '1',
        PYTHONDONTWRITEBYTECODE: '1',
        TMPDIR: parent,
        TEMP: parent,
        TMP: parent,
        HOME: parent,
      };
      for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'PATHEXT', 'LANG', 'SystemDrive'])
        if (process.env[key]) env[key] = process.env[key];
      const args = [...(python ? ['-B', '-X', 'utf8'] : []), path.join(dir, file), ...argv];
      return await new Promise<string>((resolve, reject) => {
        const proc = execFile(
          executable,
          args,
          {
            env,
            cwd: dir,
            windowsHide: true,
            shell: false,
            signal,
            timeout: 30000,
            maxBuffer: 256 * 1024,
            killSignal: 'SIGKILL',
          },
          (err, out, stderr) => {
            if (err)
              return reject(
                Error(
                  '本机脚本执行失败，请检查解释器、依赖与 30 秒时限。' +
                    (grant.access === 'admin' ? stderr.slice(-600) : ''),
                ),
              );
            resolve(out.slice(0, 6500) || '脚本已完成，无标准输出');
          },
        );
        proc.stdin?.on('error', () => {}).end(stdin);
      });
    }
    return await new Promise<string>((resolve, reject) => {
      const proc = execFile(
        'docker',
        [
          'run',
          '--rm',
          '--pull=never',
          '-i',
          '--name',
          name,
          '--network=none',
          '--read-only',
          '--cap-drop=ALL',
          '--security-opt=no-new-privileges',
          '--user=65534:65534',
          '--memory=256m',
          '--cpus=1',
          '--pids-limit=64',
          '--tmpfs=/tmp:rw,noexec,nosuid,size=32m',
          '--mount',
          'type=bind,src=' + dir + ',dst=/skill,readonly',
          '-w',
          '/skill',
          '--entrypoint',
          cmd,
          image,
          '/skill/' + file,
          ...argv,
        ],
        { signal, timeout: 30000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL' },
        (err, out, stderr) => {
          if (err) {
            execFile('docker', ['rm', '-f', name], { timeout: 5000 }, () => {});
            reject(Error('脚本失败，请检查 Docker、镜像、依赖与 30 秒时限。' + stderr.slice(-600)));
            return;
          }
          resolve(out.slice(0, 6500) || '脚本已完成，无标准输出');
        },
      );
      proc.stdin?.on('error', () => {}).end(stdin);
    });
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
}

export function servers() {
  let defs;
  try {
    defs = config('mcp.json').mcpServers || {};
  } catch {
    throw Error('请检查 mcp.json 的 JSON 格式');
  }
  return Object.keys(defs)
    .filter((k) => /^[a-zA-Z0-9_-]{1,60}$/.test(k))
    .map((name) => ({ name, def: defs[name], version: digest(JSON.stringify(defs[name])) }));
}
export function enabledTools() {
  let all: ReturnType<typeof servers>;
  try {
    all = servers();
  } catch {
    return [] as Remote[];
  }
  return policy().tools.filter((t) =>
    all.some((s) => t.id.startsWith(s.name + '/') && t.version === s.version),
  );
}
export async function mcp(
  server: string,
  signal: AbortSignal,
  call?: { id: string; version: string; input: string; grant?: string },
) {
  const found = servers().find((s) => s.name === server);
  if (!found) throw Error('MCP 服务未配置');
  const { def, version } = found;
  if (
    call &&
    (!enabledTools().some((t) => t.id === call.id && t.version === call.version) ||
      version !== call.version ||
      !call.id.startsWith(server + '/'))
  )
    throw Error('MCP 工具已停用或配置已变化');
  const client = new Client({ name: 'llmv2', version: '1.0.0' });
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  const opts = { signal: timeout, timeout: 30000 };
  try {
    let transport;
    if (def.url) {
      const url = new URL(def.url);
      if (
        url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      )
        throw Error('需要 HTTPS');
      transport = new StreamableHTTPClientTransport(url, {
        requestInit: { headers: def.headers || {}, redirect: 'error', signal: timeout },
      });
    } else {
      transport = new StdioClientTransport({
        command: def.command,
        args: def.args || [],
        env: def.env || {},
        stderr: 'ignore',
      });
    }
    await client.connect(transport, opts);
    const list: Remote[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, opts);
      for (const t of page.tools) {
        if (list.length >= 100) throw Error('工具数量超限');
        list.push({
          id: server + '/' + t.name,
          version,
          description: (t.description || '').slice(0, 300),
          schema: t.inputSchema,
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    if (!call) return { list };
    const tool = list.find((t) => t.id === call.id);
    const allowed = enabledTools().find((t) => t.id === call.id);
    if (!tool || JSON.stringify(tool) !== JSON.stringify(allowed)) throw Error('工具定义已变化，请重新发现');
    const args = JSON.parse(call.input);
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('参数必须为对象');
    if (call.grant && call.grant !== stamp(permission(call.id, version))) throw Error('调用权限已变更');
    const result = await client.callTool(
      { name: call.id.slice(server.length + 1), arguments: args },
      undefined,
      opts,
    );
    const output = JSON.stringify(result.structuredContent ?? result.content).slice(0, 6500);
    if (result.isError) throw Error(output);
    return { output };
  } finally {
    await client.close().catch(() => {});
  }
}
