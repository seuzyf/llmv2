import { adminRouter,admin,localAdminOnly } from './server/agent/admin.ts';
// server.ts
import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import https from 'https';
import http from 'http';
import axios from 'axios';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { parseFile } from './src/fileParser.ts';
import { AUDIT_TASK_DEFS } from './src/config/auditTaskDefs.ts';
import { MATERIALS } from './src/config/materials.ts';
import { createMailRouter } from './server/mailer.ts';
import { agentRouter } from './server/agent/router.ts';
import { slideSkills } from './server/slideSkills.ts';
import { listServerTemplates, resolveServerTemplate } from './server/slideTemplates.ts';
import { tmgRouter } from './server/tmg.ts';
import os from 'node:os';
import crypto from 'crypto';



// 1. 初始化目录结构
const DIRS = ['logs', 'logs/users', 'logs/reports', 'uploads', 'uploads/users', 'uploads/public', 'uploads/templates'];
DIRS.forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// ========= 模型服务 =========
const endpoint = (process.env.UNSLOTH_URL || process.env.LM_STUDIO_URL || 'http://10.87.73.71:1234')
  .replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
const LM_BASE_URL = endpoint.endsWith('/v1') ? endpoint : endpoint + '/v1';
const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const username = decodeURIComponent(req.headers['x-user-name'] as string || 'anonymous');
    let targetDir = path.join('uploads', 'users', username);
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    cb(null, targetDir);
  },
  filename: (_req, file, cb) => {
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const safeName = originalName.replace(/[^a-zA-Z0-9.\-_\u4e00-\u9fa5]/g, '_');
    const uniquePrefix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    cb(null, `${uniquePrefix}-${safeName}`);
  },
});

const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } });

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

function randomUA(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

const axiosClient = axios.create({
  timeout: 1500,
  maxRedirects: 5,
  responseType: 'arraybuffer',
  httpsAgent: new https.Agent({ rejectUnauthorized: false, keepAlive: true, timeout: 1500 }),
  httpAgent: new http.Agent({ keepAlive: true }),
  decompress: true,
  validateStatus: () => true,
});

function detectEncoding(buffer: Buffer, contentType: string): string {
  const ctMatch = contentType.match(/charset=([^\s;]+)/i);
  if (ctMatch) return ctMatch[1].toLowerCase().replace(/['"]/g, '');
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return 'utf-8';
  return 'utf-8';
}

async function fetchAndParse(url: string, retries = 2): Promise<any> {
  let lastError = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await axiosClient.get(url, {
        headers: { 'User-Agent': randomUA(), 'Accept': '*/*', 'Connection': 'keep-alive', 'Referer': new URL(url).origin },
      });
      const status = response.status;
      const contentType = String(response.headers['content-type'] || '');
      if (status >= 400) continue;
      if (contentType && !contentType.includes('text/') && !contentType.includes('application/xhtml') && !contentType.includes('application/xml') && !contentType.includes('application/json')) {
        return { title: '非文本内容', text: `[⚠️ 系统日志：无法提取非文本内容 (${contentType})]`, url, hasError: true };
      }
      const buffer = Buffer.from(response.data);
      const encoding = detectEncoding(buffer, contentType);
      let html: string;
      try { html = iconv.decode(buffer, encoding); } catch { html = buffer.toString('utf-8'); }
      const $ = cheerio.load(html);
      $('script, style, noscript, iframe, svg, canvas, nav, footer, header, aside').remove();
      const title = $('title').text().trim() || url;
      let text = $('body').text();
      text = text.replace(/\t/g, ' ').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      return { title: title.trim(), text, url, hasError: false };
    } catch (err: any) {
      lastError = err?.message || String(err);
      if (attempt === retries) return { title: '网页抓取失败', text: `[⚠️ 系统日志：尝试均失败。原因：${lastError}]`, url, hasError: true };
      await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  return { title: '网页抓取失败', text: `[⚠️ 系统日志：未知错误]`, url, hasError: true };
}

// ========== Prompt JSON 加载与渲染 ==========
interface AuditPromptJson {
  id: string;
  name: string;
  sections: { role: string; rules: string; output: string };
  inputs: { id: string; label: string; required?: boolean; note?: string }[];
  tail?: string;
}

function loadPromptDef(taskId: string): AuditPromptJson | null {
  if(typeof taskId!=='string'||!/^[a-zA-Z0-9_-]+$/.test(taskId))return null;
  const p = path.join(process.cwd(), 'src', 'audit_tasks', `${taskId}.json`);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); }
  catch (e: any) { console.error(`[AuditPrepare] 读取 ${taskId}.json 失败:`, e.message); return null; }
}

function renderPrompt(def: AuditPromptJson, materials: Record<string, string>): string {
  const parts: string[] = [];
  parts.push(def.sections.role);
  parts.push(def.sections.rules);
  parts.push(def.sections.output);

  const inputLines: string[] = ['# 输入数据\n'];

  // 缺失材料统一提示
  const missing: string[] = [];
  for (const inp of def.inputs) {
    if (!materials[inp.id]) missing.push(inp.label);
  }
  if (missing.length > 0) {
    inputLines.push(
      `> ⚠️ **重要提示：以下材料用户未提供，请在报告最开头用醒目的方式说明本报告因缺少这些材料而可能存在不完整性：**\n>\n` +
      missing.map((m) => `> - ${m}`).join('\n') +
      `\n>\n> 请在报告第一节明确列出「本次审核缺失的材料清单」，并说明每项缺失对审核结论的具体影响。\n`
    );
  }

  for (const inp of def.inputs) {
    const content = materials[inp.id];
    const suffix = inp.required ? '' : '（若提供）';
    const noteStr = inp.note ? `（${inp.note}）` : '';
    inputLines.push(`## ${inp.label}${suffix}${noteStr}\n`);
    inputLines.push('```');
    if (content) {
      inputLines.push(content);
    } else {
      inputLines.push(`[⚠️ 用户未提供此材料：${inp.label}]`);
    }
    inputLines.push('```\n');
  }
  parts.push(inputLines.join('\n'));

  if (def.tail) parts.push(def.tail);
  return parts.join('\n\n---\n\n');
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  const adminPort=Number(process.env.ADMIN_PORT??3001);
  if(!Number.isInteger(adminPort)||adminPort<1||adminPort>65535||adminPort===PORT)
    throw Error('ADMIN_PORT 必须为 1 到 65535 的独立端口，请与 PORT 区分');
  const local=express();
  local.use(localAdminOnly);
  local.use('/api/admin',express.json({limit:'32kb'}),adminRouter());
  local.use('/api',(req,res,next)=>admin(req)?next():res.status(401).json({error:'请重新登录本机管理台'}));
  app.use(['/api/admin','/admin','/chat/admin'],(_req,res)=>res.sendStatus(404));
  app.use('/api',(req,res,next)=>req.get('x-admin-token')?res.sendStatus(403):next());
  app.use(express.json({ limit: '500mb' }));
  app.use('/uploads', express.static(path.join(process.cwd(), 'uploads'), {setHeaders(res) {
    res.setHeader('Content-Disposition','attachment');
    res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
  }}));
  app.use('/api/rag', (_req,res)=>res.sendStatus(404));
  const validName = (v:unknown) => typeof v === 'string' && /^[\p{L}\p{N} _@.-]{1,100}$/u.test(v) && !/[. ]$/.test(v);
  app.use(['/api/reports', '/api/upload', '/api/logs/:username'], (req,res,next)=>{
    let name:unknown;
    try {
      name = req.params.username ?? (/^\/api\/upload\/?$/i.test(req.baseUrl) ? decodeURIComponent(req.get('x-user-name') || 'anonymous') : req.method==='POST' ? req.body?.username : req.query.username);
    } catch { return res.sendStatus(400); }
    if(!validName(name))return res.sendStatus(400);
    next();
  });
  app.param('id',(req,res,next,id)=>validName(id)? next():res.sendStatus(400));

  const tasks=agentRouter(LM_BASE_URL, PORT);
  const materials=tmgRouter(LM_BASE_URL);
  local.use('/api',express.json({limit:'500mb'}));
  local.use('/api/agent',tasks);
  local.use('/api/tmg',materials);
  local.use('/api',(_req,res)=>res.sendStatus(404));
  app.use('/api/agent', tasks);
  app.use('/api/tmg', materials);
  app.use('/api/mail', createMailRouter());

  // Resolve on every request so replacing the local file needs no server restart.
  app.get('/api/slides/skills', (_req, res) => res.set('Cache-Control', 'no-store').json(slideSkills()));
  app.get('/api/slides/templates', (_req, res) => {
    const templates = listServerTemplates().map(({ filePath: _filePath, ...meta }) => meta);
    res.set('Cache-Control', 'no-store').json({ templates });
  });
  app.get('/api/slides/template', (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id : undefined;
    const name = typeof req.query.name === 'string' ? req.query.name : undefined;
    const tpl = resolveServerTemplate({ id, name });
    if (!tpl) return res.status(404).json({ error: '未在 template 或 templates 目录中找到可用的 .pptx 模板' });
    res.set({
      'Cache-Control': 'no-store',
      'X-Template-Name': encodeURIComponent(tpl.name),
      'X-Template-Id': encodeURIComponent(tpl.id),
    });
    res.sendFile(tpl.filePath, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: '无法读取模板' });
    });
  });

  // Template source documents are temporary.
  const sourceUpload = multer({
    storage: multer.diskStorage({
      destination: os.tmpdir(),
      filename: (_, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase()),
    }),
    fileFilter: (_, file, cb) => cb(null, /\.(txt|md|csv|json|pdf|docx|pptx|xlsx)$/i.test(file.originalname)),
    limits: { fileSize: 40 * 1024 * 1024, files: 1, fields: 0 },
  }).single('file');
  app.post('/api/slides/source', (req, res) => {
    sourceUpload(req, res, async err => {
      const file = req.file;
      if (err || !file) return res.status(400).json({error:'文件格式不支持或超过 40 MB'});
      try {
        const result = await parseFile(file.path, Buffer.from(file.originalname,'latin1').toString('utf8'));
        if (result.error || !result.text.trim()) return res.status(422).json({error:'未提取到正文'});
        res.set('Cache-Control','no-store').json({text:result.text});
      } catch {
        res.status(422).json({error:'无法解析材料'});
      } finally {
        await fs.promises.unlink(file.path).catch(()=>console.warn('临时材料清理失败'));
      }
    });
  });

  // ========== /api/upload ==========
  app.post('/api/upload', upload.array('files', 10), async (req, res) => {
    const files = req.files as Express.Multer.File[];
    const username = decodeURIComponent(req.headers['x-user-name'] as string || 'anonymous');
    const results = [];
    for (const file of files) {
      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const fileUrlPrivate = `/uploads/users/${username}/${file.filename}`;
      let text = '';
      let parseError: string | undefined;
      try {
        const result = await parseFile(file.path, originalName);
        text = result.text || '';
        parseError = result.error;
      } catch (unexpected: any) {
        parseError = `解析进程崩溃: ${unexpected?.message ?? String(unexpected)}`;
      }
      if (parseError && !text) text = `[⚠️ 系统日志：文件解析失败。详情：${parseError}]`;
      results.push({ url: fileUrlPrivate, name: originalName, text, ...(parseError ? { warning: parseError } : {}) });
    }
    return res.json({ files: results });
  });

  // ========== /api/audit/prepare ==========
  app.post('/api/audit/prepare', async (req, res) => {
    const { taskId, materials } = req.body || {};
    if (!taskId || typeof materials !== 'object' || materials === null) {
      return res.status(400).json({ error: '缺少 taskId 或 materials' });
    }
    const def = loadPromptDef(taskId);
    if (!def) return res.status(404).json({ error: `未找到提示词定义: ${taskId}` });
    try {
      const finalPrompt = renderPrompt(def, materials);
      const missing = def.inputs
        .filter((i) => !materials[i.id])
        .map((i) => ({ id: i.id, label: i.label }));
      console.log(
        `[AuditPrepare:${taskId}] ✅ 长度 ${finalPrompt.length}，缺失 ${missing.length} 项` +
        (missing.length > 0 ? `：${missing.map((m) => m.label).join('、')}` : '')
      );
      return res.json({ prompt: finalPrompt, missing });
    } catch (error: any) {
      console.error(`[AuditPrepare:${taskId}] ❌ 失败:`, error.message);
      return res.status(500).json({ error: '提示词组装失败', details: error.message });
    }
  });

  // ========== /api/audit-tasks ==========
  app.get('/api/audit-tasks', (_req, res) => {
    res.json({ tasks: AUDIT_TASK_DEFS, materials: MATERIALS });
  });

  // ========== 报告 CRUD ==========
  const REPORTS_DIR = path.join(process.cwd(), 'logs', 'reports');
  if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

  app.post('/api/reports', (req, res) => {
    const { username, sessionId, taskId, taskName, content, materialNames } = req.body || {};
    if (!username || !taskId || !content) return res.status(400).json({ error: '缺少 username / taskId / content' });
    const userDir = path.join(REPORTS_DIR, username);
    if (!fs.existsSync(userDir)) fs.mkdirSync(userDir, { recursive: true });
    const reportId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const report = {
      id: reportId, username, sessionId: sessionId || '',
      taskId, taskName: taskName || taskId,
      materialNames: materialNames || [],
      content, createdAt: Date.now(),
    };
    fs.writeFileSync(path.join(userDir, `${reportId}.json`), JSON.stringify(report, null, 2));
    console.log(`[Report] 💾 已保存: ${username}/${reportId} (${taskName})`);
    res.json({ id: reportId });
  });

  app.get('/api/reports', (req, res) => {
    const username = req.query.username as string;
    const sessionId = req.query.sessionId as string | undefined;
    if (!username) return res.status(400).json({ error: '缺少 username' });
    const userDir = path.join(REPORTS_DIR, username);
    if (!fs.existsSync(userDir)) return res.json({ reports: [] });
    const files = fs.readdirSync(userDir).filter(f => f.endsWith('.json'));
    let reports = files.map(f => {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(userDir, f), 'utf-8'));
        return { id: r.id, taskId: r.taskId, taskName: r.taskName, createdAt: r.createdAt, sessionId: r.sessionId, materialNames: r.materialNames };
      } catch { return null; }
    }).filter(Boolean) as any[];
    if (sessionId) reports = reports.filter(r => r.sessionId === sessionId);
    reports.sort((a, b) => b.createdAt - a.createdAt);
    res.json({ reports });
  });

  app.get('/api/reports/:id', (req, res) => {
    const username = req.query.username as string;
    if (!username) return res.status(400).json({ error: '缺少 username' });
    const p = path.join(REPORTS_DIR, username, `${req.params.id}.json`);
    if (!fs.existsSync(p)) return res.status(404).json({ error: '报告不存在' });
    res.json(JSON.parse(fs.readFileSync(p, 'utf-8')));
  });

  app.get('/api/reports/:id/download', (req, res) => {
    const username = req.query.username as string;
    if (!username) return res.status(400).json({ error: '缺少 username' });
    const p = path.join(REPORTS_DIR, username, `${req.params.id}.json`);
    if (!fs.existsSync(p)) return res.status(404).json({ error: '报告不存在' });
    const r = JSON.parse(fs.readFileSync(p, 'utf-8'));
    const date = new Date(r.createdAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `${r.taskName}-${date}.md`;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(r.content);
  });

  app.delete('/api/reports/:id', (req, res) => {
    const username = req.query.username as string;
    if (!username) return res.status(400).json({ error: '缺少 username' });
    const p = path.join(REPORTS_DIR, username, `${req.params.id}.json`);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    res.json({ success: true });
  });

  // ========== /api/logs ==========
  app.get('/api/logs/:username', (req, res) => {
    const filePath = path.join('logs', 'users', `${req.params.username}.json`);
    if (!fs.existsSync(filePath)) return res.json([]);
    return res.json(JSON.parse(fs.readFileSync(filePath, 'utf-8')));
  });


  app.post('/api/logs/:username', (req, res) => {
    const username = req.params.username;
    const userDir = path.join('logs', 'users');
    if (!fs.existsSync(userDir)) fs.mkdirSync(userDir, { recursive: true });
    const logs = req.body;
    fs.writeFileSync(path.join(userDir, `${username}.json`), JSON.stringify(logs, null, 2));
    return res.json({ success: true });
  });

  // ========== /api/chat ==========
  app.post('/api/chat', async (req, res) => {
    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        console.log('[API] 客户端已断开，同步终止 LM Studio 生成');
        abortController.abort();
      }
    });
    try {
      try {
        const modelsRes = await fetch(`${LM_BASE_URL}/models`);
        if (modelsRes.ok) {
          const modelsData = await modelsRes.json();
          if (modelsData?.data && modelsData.data.length > 0) req.body.model = modelsData.data[0].id;
        }
      } catch (e) {}
      const upstream = await fetch(`${LM_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
        signal: abortController.signal,
      });
      if (!upstream.ok && !req.body.stream) {
        return res.status(upstream.status).json({ error: await upstream.text() });
      }
      if (req.body.stream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('X-Accel-Buffering', 'no');
        if (!upstream.body) return res.end();
        const reader = (upstream.body as unknown as ReadableStream<Uint8Array>).getReader();
        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done || res.writableEnded) break;
            res.write(Buffer.from(value));
          }
          res.end();
        };
        pump().catch(() => { if (!res.writableEnded) res.end(); });
      } else {
        return res.json(await upstream.json());
      }
    } catch (error: any) {
      if (error.name === 'AbortError') {
        if (!res.writableEnded) return res.end();
        return;
      }
      if (!res.writableEnded) return res.status(500).json({ error: error.message });
    }
  });

  // ========== /api/parse-url ==========
  app.post('/api/parse-url', async (req, res) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: '缺少 URL' });
    const result = await fetchAndParse(url);
    return res.json(result);
  });

  // ========== /api/models ==========
  app.get('/api/models', async (_req, res) => {
    try {
      const response = await fetch(`${LM_BASE_URL}/models`);
      return res.json(await response.json());
    } catch (error: any) {
      return res.status(503).json({ error: '未连接', isConnectionRefused: true });
    }
  });

  // ========== Vite / 静态文件 ==========
  const adminHtml=(html:string)=>html.replace('<head>','<head><meta name="llmv2-entry" content="local-admin">').replace('AI模型对话系统','本机管理台');
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true, fs:{deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/skills/**','**/logs/**','**/uploads/**']} }, appType: 'spa' });
    local.get('/',async(_req,res,next)=>{
      try{
        const html=await vite.transformIndexHtml('/chat/index.html',fs.readFileSync('index.html','utf8'));
        res.type('html').send(adminHtml(html));
      }catch(error){next(error)}
    });
    local.use(vite.middlewares);
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    local.get('/',(_req,res)=>res.type('html').send(adminHtml(fs.readFileSync(path.join(distPath,'index.html'),'utf8'))));
    local.use('/chat/assets',express.static(path.join(distPath,'assets')));
    app.use('/chat',express.static(distPath));
    app.use(express.static(distPath));
    app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  local.listen(adminPort,'127.0.0.1',()=>{
    console.log('本机管理台 http://localhost:'+adminPort+'/');
  }).on('error',(err:NodeJS.ErrnoException)=>{
    console.error('本机管理台未启动，请检查 ADMIN_PORT 和端口占用。',err.code);
  });
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ 服务启动: http://localhost:${PORT}`);
  });
}

startServer().catch((e) => {
  console.error('服务启动失败:', e);
  process.exit(1);
});