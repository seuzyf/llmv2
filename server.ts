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
import crypto from 'crypto';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// 1. 初始化目录结构
const DIRS = ['logs', 'logs/users', 'logs/reports', 'uploads', 'uploads/users', 'uploads/public', 'uploads/templates'];
DIRS.forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// ========= RAG 与向量存储 =========
const LM_BASE_URL = (process.env.LM_STUDIO_URL || 'http://127.0.0.1:1234/v1/chat/completions').replace('/chat/completions', '');
const VECTOR_DB_PATH = path.join(process.cwd(), 'logs', 'vectorDB.json');

interface VectorRecord {
  id: string;
  sourceId?: string;
  namespace: string;
  type: 'file' | 'chat';
  name: string;
  content: string;
  vector: number[];
  url?: string;
  fileHash?: string;
}

let vectorDB: VectorRecord[] = [];

function loadVectorDB() {
  if (fs.existsSync(VECTOR_DB_PATH)) {
    try {
      const stat = fs.statSync(VECTOR_DB_PATH);
      if (stat.size > 400 * 1024 * 1024) {
        console.warn(`[VectorDB] ⚠️ 向量库文件 ${(stat.size / 1024 / 1024).toFixed(1)}MB 过大，跳过加载并重命名为 .bak`);
        fs.renameSync(VECTOR_DB_PATH, `${VECTOR_DB_PATH}.bak`);
        vectorDB = [];
        return;
      }
      vectorDB = JSON.parse(fs.readFileSync(VECTOR_DB_PATH, 'utf-8'));
      console.log(`[VectorDB] 已加载本地向量库，当前记录数: ${vectorDB.length}`);
    } catch (e) {
      console.error('[VectorDB] 读取本地向量库失败，已重置', e);
      vectorDB = [];
    }
  }
}

function saveVectorDB() {
  fs.writeFileSync(VECTOR_DB_PATH, JSON.stringify(vectorDB));
}

loadVectorDB();

function getFileHash(filePath: string): string {
  try {
    const fileBuffer = fs.readFileSync(filePath);
    const hashSum = crypto.createHash('md5');
    hashSum.update(fileBuffer);
    return hashSum.digest('hex');
  } catch (e) {
    return '';
  }
}

function chunkText(text: string, chunkSize = 2000, overlap = 100): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    chunks.push(text.slice(start, start + chunkSize));
    start += chunkSize - overlap;
  }
  return chunks;
}

function cosineSimilarity(vecA: number[], vecB: number[]) {
  let dotProduct = 0, normA = 0, normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

const embeddingQueue: Array<() => Promise<void>> = [];
let isProcessingQueue = false;

async function processQueue() {
  if (isProcessingQueue) return;
  isProcessingQueue = true;
  while (embeddingQueue.length > 0) {
    const task = embeddingQueue.shift();
    if (task) { try { await task(); } catch (e) { console.error("[Queue] 任务执行失败:", e); } }
  }
  isProcessingQueue = false;
}

function enqueueEmbeddingTask(task: () => Promise<void>) {
  embeddingQueue.push(task);
  processQueue();
}

async function getEmbeddings(inputs: string[]): Promise<number[][]> {
  if (!inputs.length) return [];
  try {
    const response = await fetch(`${LM_BASE_URL}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: inputs, model: 'qwen3-embedding' }),
    });
    if (!response.ok) throw new Error(await response.text());
    const data = await response.json();
    return data.data.map((d: any) => d.embedding);
  } catch (e) {
    console.error("[Embedding] 请求失败:", e);
    return [];
  }
}

const SYNC_CACHE_PATH = path.join(process.cwd(), 'logs', 'syncCache.json');
let syncCache: Record<string, number> = {};
if (fs.existsSync(SYNC_CACHE_PATH)) {
  try { syncCache = JSON.parse(fs.readFileSync(SYNC_CACHE_PATH, 'utf-8')); } catch (e) {}
}

async function syncPublicFolder() {
  console.log(`\n[Sync] 正在启动公共文件夹自动同步扫描...`);
  const publicDir = path.join('uploads', 'public');
  if (!fs.existsSync(publicDir)) return;
  const files = fs.readdirSync(publicDir);
  let newlyIndexedCount = 0;
  let cacheUpdated = false;
  for (const filename of files) {
    const filePath = path.join(publicDir, filename);
    if (filename.startsWith('.') || !fs.statSync(filePath).isFile()) continue;
    const stat = fs.statSync(filePath);
    const mtime = stat.mtimeMs;
    if (syncCache[filename] === mtime) continue;
    const fileUrl = `/uploads/public/${filename}`;
    const fileHash = getFileHash(filePath);
    if (vectorDB.some(v => v.namespace === 'public' && v.fileHash === fileHash)) {
      syncCache[filename] = mtime; cacheUpdated = true; continue;
    }
    vectorDB = vectorDB.filter(v => !(v.namespace === 'public' && v.name === filename && v.type === 'file'));
    console.log(`[Sync] 发现新加入或已修改的公共文件: ${filename}，准备处理...`);
    try {
      const result = await parseFile(filePath, filename);
      const text = result.text || '';
      if (text && !text.startsWith('[⚠️')) {
        const chunks = chunkText(text);
        enqueueEmbeddingTask(async () => {
          let embedSuccess = true;
          for (let i = 0; i < chunks.length; i += 10) {
            const batch = chunks.slice(i, i + 10);
            const embs = await getEmbeddings(batch);
            if (!embs.length) { embedSuccess = false; break; }
            embs.forEach((vec, idx) => {
              vectorDB.push({
                id: `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                sourceId: fileUrl, namespace: 'public', type: 'file',
                name: filename, content: batch[idx], vector: vec,
                url: fileUrl, fileHash,
              });
            });
          }
          if (embedSuccess) {
            console.log(`[Sync] 公共文件索引完成: ${filename}`);
            saveVectorDB();
            syncCache[filename] = mtime;
            fs.writeFileSync(SYNC_CACHE_PATH, JSON.stringify(syncCache));
          }
        });
        newlyIndexedCount++;
      }
    } catch (e) { console.error(`[Sync] 解析失败: ${filename}`, e); }
  }
  if (cacheUpdated) fs.writeFileSync(SYNC_CACHE_PATH, JSON.stringify(syncCache));
  console.log(`[Sync] 同步任务调度完成，共发现 ${newlyIndexedCount} 个待处理的变动文件。\n`);
}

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
      const contentType: string = response.headers['content-type'] || '';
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

  app.use(express.json({ limit: '500mb' }));
  app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));
  app.use('/api/mail', createMailRouter());

  // ========== /api/upload ==========
  app.post('/api/upload', upload.array('files', 10), async (req, res) => {
    const files = req.files as Express.Multer.File[];
    const isPublic = req.headers['x-is-public'] === 'true';
    const username = decodeURIComponent(req.headers['x-user-name'] as string || 'anonymous');
    const results = [];
    for (const file of files) {
      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const fileUrlPrivate = `/uploads/users/${username}/${file.filename}`;
      const fileUrlPublic = `/uploads/public/${file.filename}`;
      if (isPublic) { try { fs.copyFileSync(file.path, path.join('uploads', 'public', file.filename)); } catch (e) {} }
      const currentFileHash = getFileHash(file.path);
      const isPrivateDuplicate = vectorDB.some(v => v.namespace === username && v.fileHash === currentFileHash);
      const isPublicDuplicate = isPublic && vectorDB.some(v => v.namespace === 'public' && v.fileHash === currentFileHash);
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
      if (text && !text.startsWith('[⚠️')) {
        const chunks = chunkText(text);
        if (chunks.length > 0) {
          if (isPrivateDuplicate && (!isPublic || isPublicDuplicate)) {
            console.log(`[Upload API] ⚡ 文件 ${originalName} (MD5匹配) 已存在，跳过知识库重复构建。`);
          } else {
            const hasOldPrivateVersion = vectorDB.some(v => v.namespace === username && v.name === originalName && v.type === 'file');
            if (hasOldPrivateVersion) vectorDB = vectorDB.filter(v => !(v.namespace === username && v.name === originalName && v.type === 'file'));
            if (isPublic) {
              const hasOldPublicVersion = vectorDB.some(v => v.namespace === 'public' && v.name === originalName && v.type === 'file');
              if (hasOldPublicVersion) vectorDB = vectorDB.filter(v => !(v.namespace === 'public' && v.name === originalName && v.type === 'file'));
            }
            enqueueEmbeddingTask(async () => {
              let embedSuccess = true;
              for (let i = 0; i < chunks.length; i += 10) {
                const batch = chunks.slice(i, i + 10);
                const embeddings = await getEmbeddings(batch);
                if (!embeddings || embeddings.length === 0) { embedSuccess = false; break; }
                embeddings.forEach((vec, idx) => {
                  if (!isPrivateDuplicate) {
                    vectorDB.push({
                      id: Date.now().toString() + '-' + Math.random().toString(36).substring(2),
                      sourceId: fileUrlPrivate, namespace: username, type: 'file',
                      name: originalName, content: batch[idx], vector: vec,
                      url: fileUrlPrivate, fileHash: currentFileHash,
                    });
                  }
                  if (isPublic && !isPublicDuplicate) {
                    vectorDB.push({
                      id: Date.now().toString() + '-pub-' + Math.random().toString(36).substring(2),
                      sourceId: fileUrlPublic, namespace: 'public', type: 'file',
                      name: originalName, content: batch[idx], vector: vec,
                      url: fileUrlPublic, fileHash: currentFileHash,
                    });
                  }
                });
              }
              if (embedSuccess) saveVectorDB();
            });
          }
        }
      }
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

  // ========== /api/rag/search ==========
  app.post('/api/rag/search', async (req, res) => {
    const { query, username } = req.body;
    if (!query || !username) return res.status(400).json({ error: '缺少参数' });
    const queryEmbs = await getEmbeddings([query]);
    if (!queryEmbs || queryEmbs.length === 0) return res.json({ citations: [] });
    const queryVec = queryEmbs[0];
    const privateNamespaces = [username, `${username}_chat`];
    const privateCandidates = vectorDB.filter(v => privateNamespaces.includes(v.namespace));
    const publicCandidates = vectorDB.filter(v => v.namespace === 'public');
    const rankCandidates = (candidates: VectorRecord[]) => {
      const scored = candidates.map(c => ({ ...c, score: cosineSimilarity(queryVec, c.vector) }));
      return scored.filter(c => c.score > 0.5).sort((a, b) => b.score - a.score);
    };
    const privateResults = rankCandidates(privateCandidates);
    const publicResults = rankCandidates(publicCandidates);
    const citations: any[] = [];
    const seen = new Set();
    for (const r of privateResults) {
      if (!seen.has(r.content)) {
        seen.add(r.content);
        citations.push({ id: r.id, type: r.type, name: r.name, content: r.content, score: r.score, url: r.url });
        if (citations.length >= 5) break;
      }
    }
    if (citations.length < 5) {
      for (const r of publicResults) {
        if (!seen.has(r.content)) {
          seen.add(r.content);
          citations.push({ id: r.id, type: r.type, name: `[公共库] ${r.name}`, content: r.content, score: r.score, url: r.url });
          if (citations.length >= 5) break;
        }
      }
    }
    return res.json({ citations });
  });

  // ========== /api/logs ==========
  app.get('/api/logs/:username', (req, res) => {
    const filePath = path.join('logs', 'users', `${req.params.username}.json`);
    if (!fs.existsSync(filePath)) return res.json([]);
    return res.json(JSON.parse(fs.readFileSync(filePath, 'utf-8')));
  });

  let logSaveTimers: Record<string, NodeJS.Timeout> = {};

  app.post('/api/logs/:username', (req, res) => {
    const username = req.params.username;
    const userDir = path.join('logs', 'users');
    if (!fs.existsSync(userDir)) fs.mkdirSync(userDir, { recursive: true });
    const logs = req.body;
    fs.writeFileSync(path.join(userDir, `${username}.json`), JSON.stringify(logs, null, 2));
    if (logSaveTimers[username]) clearTimeout(logSaveTimers[username]);
    logSaveTimers[username] = setTimeout(() => {
      enqueueEmbeddingTask(async () => {
        const ns = `${username}_chat`;
        let tasks: { msgId: string, name: string, content: string }[] = [];
        const validMsgIds = new Set<string>();
        logs.forEach((session: any) => {
          session.messages.forEach((msg: any) => {
            validMsgIds.add(msg.id);
            if ((msg.role === 'user' || msg.role === 'assistant') && msg.content) {
              const currentContent = msg.content.substring(0, 1000);
              const chunksForMsg = vectorDB.filter(v => v.sourceId === msg.id);
              const existingLen = chunksForMsg.reduce((acc, curr) => acc + curr.content.length, 0);
              if (Math.abs(existingLen - currentContent.length) > 10 || chunksForMsg.length === 0) {
                vectorDB = vectorDB.filter(v => v.sourceId !== msg.id);
                tasks.push({ msgId: msg.id, name: session.title || '对话', content: currentContent });
              }
            }
          });
        });
        const beforeLen = vectorDB.length;
        vectorDB = vectorDB.filter(v => {
          if (v.namespace === ns && v.type === 'chat') return v.sourceId && validMsgIds.has(v.sourceId);
          return true;
        });
        if (tasks.length === 0 && vectorDB.length === beforeLen) return;
        for (let i = 0; i < tasks.length; i += 10) {
          const batch = tasks.slice(i, i + 10);
          const embs = await getEmbeddings(batch.map(t => t.content));
          if (!embs || embs.length === 0) continue;
          embs.forEach((vec, idx) => {
            vectorDB.push({
              id: Date.now().toString() + '-' + Math.random().toString(36).substring(2),
              sourceId: batch[idx].msgId, namespace: ns, type: 'chat',
              name: batch[idx].name, content: batch[idx].content, vector: vec,
            });
          });
        }
        saveVectorDB();
      });
    }, 3005);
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
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ 服务启动: http://localhost:${PORT}`);
    syncPublicFolder();
  });
}

startServer().catch((e) => {
  console.error('服务启动失败:', e);
  process.exit(1);
});