import { Router, type Request, type RequestHandler } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  adminDir,
  digest,
  policy,
  permission,
  scan,
  saveConfig,
  servers,
  mcp,
  enabledTools,
  type Remote,
} from './extensions.ts';
// Only the loopback listener installs this middleware. The public application
// cannot confer administrator privileges, even with a valid bearer token.
const localRequests = new WeakSet<Request>();
export const localAdminOnly: RequestHandler = (req, res, next) => {
  const host = 'localhost' + (req.socket.localPort === 80 ? '' : ':' + req.socket.localPort);
  const address = req.socket.remoteAddress;
  const origin = req.get('origin');
  const site = req.get('sec-fetch-site');
  res.set({
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  if (
    !address ||
    !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address) ||
    req.get('host')?.toLowerCase() !== host ||
    (origin !== undefined && origin !== 'http://' + host) ||
    (site && site !== 'same-origin' && site !== 'none' && req.originalUrl !== '/') ||
    Object.keys(req.headers).some(
      (h) => h === 'forwarded' || h.startsWith('x-forwarded-') || h === 'x-real-ip',
    )
  )
    return res.sendStatus(403);
  localRequests.add(req);
  next();
};
const sessions = new Map<string, { expires: number; hash: string }>();
function credential() {
  const file = path.join(adminDir(), 'admin.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).hash : '';
}
export function admin(req: Request) {
  if (!localRequests.has(req)) return false;
  const key = req.get('x-admin-token') || '';
  const session = sessions.get(key);
  return !!session && session.expires > Date.now() && session.hash === credential();
}
export function adminRouter() {
  const api = Router();
  const attempts = new Map<string, number[]>();
  const discovered = new Map<string, Remote[]>();
  api.use((_req, res, next) => {
    if (!localRequests.has(_req)) return res.sendStatus(403);
    if (_req.method === 'POST' && !_req.is('application/json')) return res.sendStatus(415);
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.post('/login', (req, res) => {
    const hash = credential();
    if (!hash) return res.status(403).json({ error: '请先在服务器运行 npm run admin:init' });
    const ip = req.ip || 'unknown';
    const recent = (attempts.get(ip) || []).filter((n) => Date.now() - n < 60000);
    if (recent.length >= 6) return res.status(429).json({ error: '尝试过多，一分钟后再试' });
    if (
      typeof req.body?.password !== 'string' ||
      !timingSafeEqual(Buffer.from(hash), Buffer.from(digest(req.body.password)))
    ) {
      attempts.set(ip, [...recent, Date.now()]);
      return res.status(401).json({ error: '管理员密钥错误' });
    }
    attempts.delete(ip);
    const token = randomBytes(32).toString('hex');
    sessions.clear();
    sessions.set(token, { expires: Date.now() + 3600000, hash });
    res.json({ token });
  });
  api.use((req, res, next) => (admin(req) ? next() : res.status(401).json({ error: '请先登录管理员' })));
  api.post('/logout', (_req, res) => {
    sessions.clear();
    res.json({ ok: true });
  });
  api.get('/', (_req, res) => {
    try {
      const settings = policy();
      res.json({
        skills: scan().map(({ id, active, version, description, scripts, error }) => ({
          id,
          active,
          version,
          description,
          scripts: scripts.map((file: string) => permission(id, version, file, settings)),
          error,
        })),
        servers: servers().map((s) => s.name),
        tools: enabledTools().map((t) => ({
          ...t,
          access: permission(t.id, t.version, undefined, settings).access,
        })),
      });
    } catch {
      res.status(400).json({ error: '请检查管理员目录中的配置文件' });
    }
  });
  api.post('/skill', (req, res) => {
    const { id, version, active } = req.body || {};
    const item = scan().find((s) => s.id === id);
    if (!item || !item.version || version !== item.version || typeof active !== 'boolean')
      return res.status(409).json({ error: '技能已变更，请刷新' });
    const p = policy();
    p.grants = p.grants.filter((g) => g.file === undefined || g.id !== id);
    p.skills = { ...p.skills, [id]: active ? item.version : '' };
    saveConfig('policy.json', p);
    res.json({ ok: true });
  });
  api.post('/permission', (req, res) => {
    const { id, version, file, access, runner = 'docker' } = req.body || {};
    if (
      typeof id !== 'string' ||
      typeof version !== 'string' ||
      !['admin', 'confirm', 'direct'].includes(access) ||
      !['docker', 'local'].includes(runner)
    )
      return res.sendStatus(400);
    if (file !== undefined) {
      const skill = scan().find((s) => s.id === id && s.active && s.version === version);
      if (typeof file !== 'string' || !skill?.scripts.includes(file))
        return res.status(409).json({ error: '脚本已变化，请重新启用' });
      if (runner === 'local' && !/\.(py|js|mjs|cjs)$/.test(file)) return res.sendStatus(400);
    } else if (runner !== 'docker' || !enabledTools().some((t) => t.id === id && t.version === version))
      return res.status(409).json({ error: '工具已变化，请重新发现' });
    const p = policy();
    p.grants = p.grants.filter((g) => g.id !== id || g.file !== file);
    p.grants.push({ id, version, file, access, runner });
    saveConfig('policy.json', p);
    res.json({ ok: true });
  });
  api.post('/discover', async (req, res) => {
    try {
      const { list } = await mcp(req.body.server, new AbortController().signal);
      if (!admin(req)) return res.sendStatus(401);
      discovered.set(req.body.server, list!);
      res.json({ list });
    } catch {
      res.status(400).json({ error: '发现失败，请检查本机 mcp.json、服务启动命令、网络及凭据' });
    }
  });
  api.post('/tool', (req, res) => {
    const { id, active, version } = req.body || {};
    if (typeof id !== 'string' || typeof active !== 'boolean') return res.sendStatus(400);
    const p = policy();
    p.grants = p.grants.filter((g) => g.file !== undefined || g.id !== id);
    p.tools = p.tools.filter((t) => t.id !== id);
    if (active) {
      const item = discovered.get(id.split('/')[0])?.find((t) => t.id === id && t.version === version);
      if (!item || !servers().some((s) => s.name === id.split('/')[0] && s.version === version))
        return res.status(409).json({ error: '请重新发现工具' });
      p.tools.push(item);
    }
    saveConfig('policy.json', p);
    res.json({ ok: true });
  });
  return api;
}
