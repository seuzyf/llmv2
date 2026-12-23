import React, { useState } from 'react';
import AgentWorkspace from './AgentWorkspace';
import { adminName, setLocalKey } from '../localAdmin';
import { ShieldCheck, Workflow, LogOut } from 'lucide-react';
type Grant = { id: string; version: string; file?: string; access: string; runner: string };
function PermissionRow({ value, busy, apply }: { value: Grant; busy: boolean; apply: (g: Grant) => void }) {
  const [access, setAccess] = useState(value.access);
  const [runner, setRunner] = useState(value.runner);
  const changed = runner !== value.runner || access !== value.access;
  const label = value.file || value.id;
  const select = 'rounded-lg bg-slate-900 p-2 text-slate-100 max-w-full';
  return (
    <div className="mt-3 space-y-2 text-xs">
      {value.file && <div className="font-mono break-all text-slate-300">{value.file}</div>}
      <div className="flex flex-wrap gap-2 items-center">
        {value.file && (
          <select
            aria-label={label + ' 执行环境'}
            disabled={busy}
            value={runner}
            onChange={(e) => setRunner(e.target.value)}
            className={select}
          >
            <option value="docker">Docker 隔离</option>
            {!value.file.endsWith('.sh') && <option value="local">本机执行</option>}
          </select>
        )}
        <select
          aria-label={label + ' 使用权限'}
          disabled={busy}
          value={access}
          onChange={(e) => setAccess(e.target.value)}
          className={select}
        >
          <option value="admin">仅管理员</option>
          <option value="confirm">调用者确认</option>
          <option value="direct">直接调用</option>
        </select>
        <button
          disabled={busy || !changed}
          onClick={() => apply({ ...value, runner, access })}
          className="rounded-lg p-2 bg-teal-300 text-slate-950 disabled:bg-white/5 disabled:text-slate-400"
        >
          {changed ? '保存设置' : '已保存'}
        </button>
      </div>
      {runner === 'local' && (
        <p className="text-amber-200">
          本机脚本可访问服务账号的文件和网络。仅限可信代码。共享后仅接收标准输入。
        </p>
      )}
      {access === 'direct' && <p className="text-amber-200">所有能访问网站的人都可以自动调用，无需确认。</p>}
    </div>
  );
}
type Item = {
  id: string;
  description: string;
  version: string;
  active?: boolean;
  scripts?: Grant[];
  access?: string;
  error?: string;
  schema?: unknown;
};
type Data = { skills: Item[]; tools: Item[]; servers: string[] };
export default function ExtensionAdmin() {
  const [token, setToken] = useState('');
  const [tasks, showTasks] = useState(false);
  function change(key: string) {
    setLocalKey(key);
    setToken(key);
    if (!key) showTasks(false);
  }
  const [password, set] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false);
  const [data, update] = useState<Data>(),
    [found, discover] = useState<Item[]>([]);
  async function request(route: string, body?: object, key = token) {
    const res = await fetch('/api/admin' + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': key },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        change('');
        update(undefined);
        discover([]);
      }
      throw Error(result.error || '操作失败');
    }
    return result;
  }
  async function act(route = '', body?: object) {
    wait(true);
    warn('');
    try {
      let key = token;
      if (route) {
        const result = await request(route, body);
        if (route === '/login') {
          key = result.token;
          change(key);
          set('');
        }
        if (route === '/logout') {
          change('');
          update(undefined);
          discover([]);
          return;
        }
        if (route === '/discover') discover(result.list);
      }
      update(await request('', undefined, key));
    } catch (e: any) {
      warn(e.message);
    } finally {
      wait(false);
    }
  }
  const btn = 'rounded-lg px-3 py-2 bg-teal-300 text-slate-950 disabled:opacity-40 shrink-0';
  if (token && tasks)
    return (
      <AgentWorkspace
        username={adminName}
        close={() => {
          showTasks(false);
          act();
        }}
      />
    );
  return (
    <main className="min-h-dvh text-sm text-slate-200 bg-[#111420] p-4 sm:p-8">
      <div className="max-w-3xl mx-auto">
        <header className="flex items-center flex-wrap gap-3 pb-6 border-b border-white/10">
          <div className="p-2 bg-teal-300/10 rounded-xl">
            <ShieldCheck className="text-teal-300" size={24} />
          </div>
          <div className="mr-auto">
            <h1 className="text-lg font-semibold text-white">本机管理台</h1>
            <p className="text-xs text-slate-400">仅限服务器本机访问</p>
          </div>
          {token && (
            <>
              <button
                className="inline-flex items-center gap-2 px-3 py-2 bg-white/5 hover:bg-white/10 rounded-lg"
                disabled={busy}
                onClick={() => showTasks(true)}
              >
                <Workflow size={16} />
                管理员任务
              </button>
              <button
                className="inline-flex items-center gap-2 px-3 py-2 text-slate-300"
                disabled={busy}
                onClick={() => act('/logout', {})}
              >
                <LogOut size={16} />
                退出管理员
              </button>
            </>
          )}
        </header>
        <section
          className={
            'p-6 bg-[#1c2030] rounded-2xl space-y-5 ' + (token ? 'mt-6' : 'max-w-md mx-auto mt-[14vh]')
          }
        >
          <div className="flex justify-between items-center gap-2">
            <h2 className="text-lg font-bold">{token ? '扩展管理' : '管理员登录'}</h2>
            {token && (
              <button className="text-teal-200" disabled={busy} onClick={() => act()}>
                刷新列表
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="text-rose-300">
              {error}
            </p>
          )}
          {!token ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                act('/login', { password });
              }}
            >
              <p>
                首次使用请在服务器的项目目录运行 <code className="text-teal-200">npm run admin:init</code>{' '}
                获取密钥。
              </p>
              <input autoComplete="username" hidden readOnly value="admin" />
              <input
                autoComplete="current-password"
                aria-label="管理员密钥"
                type="password"
                required
                className="w-full bg-black/30 rounded-lg p-3"
                value={password}
                onChange={(e) => set(e.target.value)}
                placeholder="管理员密钥"
              />
              <button className={btn} disabled={busy}>
                登录管理员
              </button>
            </form>
          ) : (
            <>
              <p className="text-amber-200">
                启用后，所有用户都能读取技能指令和参考文件。每个脚本和 MCP
                工具单独授权。「调用者确认」由使用者自己确认，管理员无需在线。「直接调用」适合低风险只读工具。
              </p>
              <h3 className="font-bold text-teal-200">本地 Skills</h3>
              {data?.skills.map((s) => (
                <div key={s.id} className="border-t border-white/10 pt-3">
                  <div className="flex gap-3 items-center">
                    <div className="break-all flex-1">
                      <b>{s.id}</b>
                      <p className="text-slate-400">{s.error || s.description}</p>
                      {!s.active && <small>{s.scripts?.map((g) => g.file).join(' · ')}</small>}
                    </div>
                    <button
                      disabled={busy || !!s.error}
                      className={btn}
                      onClick={() => act('/skill', { id: s.id, version: s.version, active: !s.active })}
                    >
                      {s.active ? '停用' : '启用'}
                    </button>
                  </div>
                  {s.active &&
                    s.scripts?.map((g) => (
                      <PermissionRow
                        key={JSON.stringify(g)}
                        value={g}
                        busy={busy}
                        apply={(v) => act('/permission', v)}
                      />
                    ))}
                </div>
              ))}
              <h3 className="font-bold text-teal-200">MCP 服务</h3>
              <p>在管理员配置目录的 mcp.json 添加服务。点击发现会连接服务或运行本机配置的启动命令。</p>
              {data?.servers.map((server) => (
                <button
                  key={server}
                  disabled={busy}
                  className="border rounded-lg p-2 mr-2"
                  onClick={() => act('/discover', { server })}
                >
                  发现工具 · {server}
                </button>
              ))}
              {[...(data?.tools || []), ...found.filter((t) => !data?.tools.some((a) => a.id === t.id))].map(
                (t) => {
                  const active = data?.tools.some((a) => a.id === t.id);
                  return (
                    <div key={t.id} className="border-t border-white/10 pt-3">
                      <div className="flex gap-3 items-center">
                        <details className="flex-1 break-all">
                          <summary>{t.id}</summary>
                          {t.description}
                          <pre className="whitespace-pre-wrap">{JSON.stringify(t.schema, null, 2)}</pre>
                        </details>
                        <button
                          className={btn}
                          disabled={busy}
                          onClick={() => act('/tool', { id: t.id, version: t.version, active: !active })}
                        >
                          {active ? '停用' : '启用'}
                        </button>
                      </div>
                      {active && (
                        <PermissionRow
                          key={t.version + t.access}
                          value={{
                            id: t.id,
                            version: t.version,
                            access: t.access || 'admin',
                            runner: 'docker',
                          }}
                          busy={busy}
                          apply={(v) => act('/permission', v)}
                        />
                      )}
                    </div>
                  );
                },
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
