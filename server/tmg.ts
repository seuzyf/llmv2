import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Keep originals out of Vite's root and the public /uploads directory.
const root = process.env.TMG_DATA_DIR || path.join(os.tmpdir(), 'llmv2-tmg');
const ttl = 7 * 86400000;
const busy = new Set<string>();
const owner = (req: Request) =>
  createHash('sha256')
    .update(req.get('x-user-name') || '')
    .digest('hex');
const valid = /^[a-f0-9]{48}$/;

export function agentPlan(id:string,username:string):import('../src/tmg').Plan {
  if (!valid.test(id)) throw Error('材料批次无效');
  const dir=path.join(root,id);
  const file=path.join(dir,'plan.json');
  if(!fs.existsSync(file)|| Date.now()-fs.statSync(dir).mtimeMs>ttl ||
     fs.readFileSync(path.join(dir,'owner'),'utf8')!==createHash('sha256').update(encodeURIComponent(username)).digest('hex'))
    throw Error('材料已过期或不可用，请重新上传');
  return {...JSON.parse(fs.readFileSync(file,'utf8')),run:id};
}

export function auditAttachments(id: string, username: string, task: string): string[] {
  if (!valid.test(id) || !/^[a-z_]+$/.test(task)) return [];
  const dir = path.join(root, id);
  const file = path.join(dir, task + '.attachments.json');
  if (
    !fs.existsSync(file) ||
    Date.now() - fs.statSync(dir).mtimeMs > ttl ||
    fs.readFileSync(path.join(dir, 'owner'), 'utf8') !==
      createHash('sha256').update(encodeURIComponent(username)).digest('hex')
  )
    return [];
  const paths: string[] = JSON.parse(fs.readFileSync(file, 'utf8'));
  return paths
    .map((p) => path.resolve(dir, p))
    .filter((p) => p.startsWith(path.resolve(dir, 'inputs') + path.sep));
}

function expire() {
  for (const id of fs.readdirSync(root)) {
    if (!valid.test(id) || busy.has(id)) continue;
    const dir = path.join(root, id);
    if (Date.now() - fs.statSync(dir).mtimeMs > ttl) fs.rmSync(dir, { recursive: true, force: true });
  }
}

const upload = multer({
  storage: multer.diskStorage({
    destination(_req, _file, cb) {
      const dir = path.join(_req.res!.locals.dir, 'inputs', randomBytes(12).toString('hex'));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename(_req, file, cb) {
      const name = Buffer.from(file.originalname, 'latin1')
        .toString('utf8')
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
      cb(null, !name || /^\.+$/.test(name) ? 'document' : name);
    },
  }),
  limits: { files: 50, fileSize: 128 * 1024 * 1024, fields: 0 },
}).array('files');

export function tmgRouter(base: string) {
  const router = Router();
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  setInterval(expire, 3600000).unref();

  const resolvePython = (() => {
    let cached: string | undefined;
    return () => {
      if (process.env.TMG_PYTHON) return process.env.TMG_PYTHON;
      if (cached) return cached;
      if (process.platform !== 'win32') {
        const probe = spawnSync('python3', ['--version'], { stdio: 'ignore' });
        if (probe.status === 0) {
          cached = 'python3';
          return cached;
        }
      }
      cached = 'python';
      return cached;
    };
  })();

  function worker(req: Request, res: Response, action: string, id: string) {
    const dir = path.join(root, id);
    if (action !== 'lookup' && busy.has(id)) return res.status(409).json({ error: '该批材料正在审核' });
    if (action !== 'lookup') busy.add(id);
    res.set({
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    const child = spawn(
      resolvePython(),
      ['-B', '-u', 'server/tmg/scripts/web.py', dir, action],
      {
        env: { ...process.env, PYTHONUTF8: '1', TMG_BASE: base },
        stdio: ['pipe', 'pipe', 'inherit'],
        timeout: 30 * 60000,
      },
    );
    let terminal: { result?: any; error?: string } | undefined;
    child.on('error', (err) => console.error('[TMG]', err.message));
    child.stdin.on('error', () => child.kill());
    child.stdin.end(JSON.stringify(req.body || {}));
    res.on('close', () => {
      if (!res.writableEnded) child.kill();
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const event = JSON.parse(line);
        if (event.result) {
          event.result.run = id;
        }
        if (event.result || event.error) terminal = event;
        else if (event.progress || event.step) res.write(JSON.stringify(event) + '\n');
      } catch {
        /* native parser diagnostics */
      }
    });
    child.on('close', () => {
      if (action !== 'lookup') busy.delete(id);
      if (!terminal?.result && action === 'prepare') fs.rmSync(dir, { recursive: true, force: true });
      res.end(JSON.stringify(terminal || { error: '处理超时或 Python 依赖不可用' }) + '\n');
    });
  }

  router.post('/prepare', (req, res) => {
    const id = randomBytes(24).toString('hex');
    const dir = path.join(root, id);
    fs.mkdirSync(dir, { mode: 0o700 });
    res.locals.dir = dir;
    fs.writeFileSync(path.join(dir, 'owner'), owner(req));
    upload(req, res, (err) => {
      const files = req.files as Express.Multer.File[];
      if (err || !files?.length || files.reduce((n, f) => n + f.size, 0) > 512 * 1024 * 1024) {
        fs.rmSync(dir, { recursive: true, force: true });
        return res.status(400).json({ error: '上传失败。请选择 1–50 个文件，单个 ≤128 MB，总计 ≤512 MB。' });
      }
      worker(req, res, 'prepare', id);
    });
  });

  router.post('/:id/:action', (req, res) => {
    const { id, action } = req.params;
    if (!valid.test(id) || !['lookup', 'audit'].includes(action)) return res.sendStatus(400);
    const dir = path.join(root, id);
    const file = path.join(dir, 'owner');
    if (
      !fs.existsSync(file) ||
      fs.readFileSync(file, 'utf8') !== owner(req) ||
      Date.now() - fs.statSync(dir).mtimeMs > ttl
    )
      return res.status(404).json({ error: '原文不可用或已过期，请重新上传材料' });
    worker(req, res, action, id);
  });
  return router;
}
