// server/mailer.ts
import { auditAttachments } from './tmg.ts';
import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';

/* ==================== Markdown → HTML ==================== */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inlineFormat(s: string): string {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code style="background:#f4f4f4;padding:1px 4px;border-radius:3px;font-family:Consolas,monospace">$1</code>');
}

function mdToHtml(md: string): string {
  if (!md) return '';
  const lines = md.split('\n');
  const out: string[] = [];
  let inTable = false;

  for (const line of lines) {
    const isTableRow = /^\s*\|.*\|\s*$/.test(line);
    const isTableSep = /^\s*\|[\s:|-]+\|\s*$/.test(line);

    if (isTableRow) {
      if (isTableSep) continue;
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (!inTable) {
        out.push(
          '<table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;font-family:微软雅黑,Arial,sans-serif;font-size:13px;margin:8px 0">'
        );
        out.push(
          '<tr>' +
            cells
              .map(
                (c) =>
                  `<th style="background:#f0f0f0;text-align:left;padding:6px 10px;border:1px solid #ccc">${inlineFormat(c)}</th>`
              )
              .join('') +
            '</tr>'
        );
        inTable = true;
      } else {
        out.push(
          '<tr>' +
            cells
              .map((c) => `<td style="vertical-align:top;padding:6px 10px;border:1px solid #ccc">${inlineFormat(c)}</td>`)
              .join('') +
            '</tr>'
        );
      }
    } else {
      if (inTable) {
        out.push('</table>');
        inTable = false;
      }

      const trimmed = line.trim();
      if (trimmed === '') {
        out.push('<div style="height:6px"></div>');
      } else if (trimmed.startsWith('### ')) {
        out.push(`<h3 style="font-family:微软雅黑,Arial,sans-serif;color:#333;font-size:15px;margin:12px 0 6px">${inlineFormat(trimmed.slice(4))}</h3>`);
      } else if (trimmed.startsWith('## ')) {
        out.push(`<h2 style="font-family:微软雅黑,Arial,sans-serif;color:#1a73e8;font-size:17px;margin:14px 0 8px">${inlineFormat(trimmed.slice(3))}</h2>`);
      } else if (trimmed.startsWith('# ')) {
        out.push(`<h1 style="font-family:微软雅黑,Arial,sans-serif;color:#1a73e8;font-size:20px;margin:16px 0 10px">${inlineFormat(trimmed.slice(2))}</h1>`);
      } else if (trimmed.startsWith('> ')) {
        out.push(
          `<blockquote style="border-left:3px solid #ddd;margin:8px 0;padding:6px 12px;color:#666;background:#fafafa">${inlineFormat(trimmed.slice(2))}</blockquote>`
        );
      } else if (/^---+$/.test(trimmed)) {
        out.push('<hr style="border:none;border-top:1px solid #ddd;margin:12px 0">');
      } else {
        out.push(`<p style="font-family:微软雅黑,Arial,sans-serif;margin:6px 0;line-height:1.6">${inlineFormat(line)}</p>`);
      }
    }
  }
  if (inTable) out.push('</table>');
  return out.join('\n');
}

/* ==================== 调用 Python 发送 ==================== */

function sendViaOutlook(payload: {
  subject: string;
  body: string;
  to: string;
  cc?: string;
  bcc?: string;
  attachments?: string[];
}): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const scriptPath = path.join(process.cwd(), 'server', 'send_mail.py');
    if (!fs.existsSync(scriptPath)) {
      return resolve({ ok: false, error: `未找到 Python 脚本: ${scriptPath}` });
    }

    const py = spawn('python', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    py.stdout.on('data', (d) => (stdout += d.toString('utf-8')));
    py.stderr.on('data', (d) => (stderr += d.toString('utf-8')));

    py.on('close', (code) => {
      if (stderr) console.log('[Mail/python stderr]', stderr);
      let parsed: any = null;
      try {
        const lines = stdout.trim().split('\n');
        parsed = JSON.parse(lines[lines.length - 1]);
      } catch { /* ignore */ }
      if (code !== 0 || !parsed?.ok) {
        return resolve({
          ok: false,
          error: parsed?.error || stderr || `Python 退出码 ${code}`,
        });
      }
      resolve({ ok: true });
    });

    py.on('error', (err) => {
      resolve({
        ok: false,
        error: `无法启动 Python: ${err.message}。请确认已安装 Python 并加入 PATH，以及已执行 pip install pywin32`,
      });
    });

    py.stdin.write(JSON.stringify(payload));
    py.stdin.end();
  });
}

/* ==================== Router ==================== */

export function createMailRouter(): Router {
  const router = Router();

  // 探测 Python + pywin32
  router.get('/status', async (_req, res) => {
    const scriptPath = path.join(process.cwd(), 'server', 'send_mail.py');
    const scriptExists = fs.existsSync(scriptPath);

    const check = await new Promise<{ ok: boolean; detail: string }>((resolve) => {
      const py = spawn('python', ['-c', 'import win32com.client; print("ok")']);
      let out = '';
      let err = '';
      py.stdout.on('data', (d) => (out += d.toString()));
      py.stderr.on('data', (d) => (err += d.toString()));
      py.on('close', (code) => {
        if (code === 0 && out.includes('ok')) resolve({ ok: true, detail: 'ready' });
        else resolve({ ok: false, detail: err.trim() || 'pywin32 未安装' });
      });
      py.on('error', () => resolve({ ok: false, detail: 'python 未找到' }));
    });

    res.json({
      configured: scriptExists && check.ok,
      mode: 'outlook',
      scriptExists,
      pythonOk: check.ok,
      detail: check.detail,
    });
  });

  router.post('/test', async (req, res) => {
    const { to } = req.body || {};
    if (!to) return res.status(400).json({ error: '缺少收件人 to' });

    const html = `<div style="font-family:微软雅黑,Arial,sans-serif">
      <p>这是一封测试邮件。</p>
      <p style="color:#888;font-size:12px">TMG 审核系统 · 通过本机 Outlook 发送</p>
    </div>`;

    const result = await sendViaOutlook({
      subject: '[TMG审核系统] 邮件配置测试',
      body: html,
      to,
    });

    if (!result.ok) return res.status(500).json({ error: result.error });
    res.json({ success: true });
  });

  /**
   * 发送报告
   * body: {
   *   username, reports: [{reportId, taskName}],
   *   to, cc, subject, message,
   *   extraAttachments?: string[]  // 材料文件的服务器相对路径 /uploads/users/x/y
   * }
   * 行为：
   *   - 报告全部转 HTML 写入正文
   *   - 附件仅材料文件（绝对路径）
   */
  router.post('/send-reports', async (req, res) => {
    console.log('\n[Mail] ========== 收到发送请求（Outlook 模式） ==========');
    const { username, reports, to, cc, subject, message, extraAttachments } = req.body || {};
    console.log('[Mail] username:', username);
    console.log('[Mail] to:', to);
    console.log('[Mail] reports:', JSON.stringify(reports));
    console.log('[Mail] extraAttachments:', JSON.stringify(extraAttachments));

    if (!username || !Array.isArray(reports) || reports.length === 0) {
      return res.status(400).json({ error: '缺少 username 或 reports' });
    }
    if (!to) return res.status(400).json({ error: '缺少收件人 to' });

    /* ========== 加载报告 ========== */
    if (typeof username !== 'string' || !/^[\p{L}\p{N} _@.-]{1,100}$/u.test(username) || /[. ]$/.test(username)) return res.sendStatus(400);
    const REPORTS_DIR = path.join(process.cwd(), 'logs', 'reports', username);
    const reportSections: { taskName: string; content: string }[] = [];

    for (const item of reports) {
      const { reportId } = item;
      if (typeof reportId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(reportId)) continue;
      const p = path.join(REPORTS_DIR, `${reportId}.json`);
      if (!fs.existsSync(p)) {
        console.log(`[Mail] ⚠️ 报告不存在: ${p}`);
        continue;
      }
      try {
        const r = JSON.parse(fs.readFileSync(p, 'utf-8'));
        console.log(`[Mail] ✓ 报告「${r.taskName}」长度=${(r.content || '').length}`);
        reportSections.push({ taskName: r.taskName, content: r.content });
      } catch (e: any) {
        console.log(`[Mail] ❌ 解析报告失败: ${e.message}`);
      }
    }

    if (reportSections.length === 0) {
      return res.status(404).json({ error: '未找到有效的报告内容' });
    }

    /* ========== 组装 HTML 正文 ========== */
    const headerText = message || '本次审核报告见下方，附件为审核所用材料。';

    let bodyHtml = `<div style="font-family:微软雅黑,Arial,sans-serif;font-size:14px;color:#333;line-height:1.6;max-width:1200px">`;
    bodyHtml += `<p style="margin:0 0 12px">${escapeHtml(headerText).replace(/\n/g, '<br>')}</p>`;

    for (let i = 0; i < reportSections.length; i++) {
      const sec = reportSections[i];
      if (i > 0) bodyHtml += `<hr style="border:none;border-top:2px solid #ddd;margin:24px 0 16px">`;
      bodyHtml += `<h2 style="color:#1a73e8;font-size:18px;margin:0 0 10px">📋 ${escapeHtml(sec.taskName)}</h2>`;
      bodyHtml += mdToHtml(sec.content);
    }
    bodyHtml += `</div>`;

    console.log(`[Mail] bodyHtml 长度=${bodyHtml.length}`);

    /* ========== 材料附件 → 绝对路径 ========== */
    const attachmentPaths: string[] = req.body.auditRun
      ? auditAttachments(req.body.auditRun, username, req.body.taskId) : [];
    for (const relPath of extraAttachments || []) {
      if (!relPath || typeof relPath !== 'string') continue;
      const cleanPath = relPath.replace(/^\//, '');
      const abs = path.resolve(cleanPath);
      if (!abs.startsWith(path.resolve('uploads','users',username)+path.sep)) continue;
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        attachmentPaths.push(abs);
        console.log(`[Mail] ✓ 附件: ${abs}`);
      } else {
        console.log(`[Mail] ⚠️ 附件不存在: ${abs}`);
      }
    }

    const defaultSubject =
      reports.length === 1
        ? `[TMG审核报告] ${reports[0].taskName || reports[0].reportId}`
        : `[TMG审核报告] ${reports.length} 份`;

    /* ========== 调用 Python 发送 ========== */
    const result = await sendViaOutlook({
      subject: subject || defaultSubject,
      body: bodyHtml,
      to,
      cc: cc || undefined,
      attachments: attachmentPaths,
    });

    if (!result.ok) {
      console.error('[Mail] ❌ 发送失败:', result.error);
      return res.status(500).json({ error: result.error });
    }

    console.log(`[Mail] ✅ 已通过 Outlook 发送 | 报告 ${reportSections.length} 份（正文）| 附件 ${attachmentPaths.length} 个`);
    console.log('[Mail] ========== 发送完成 ==========\n');
    res.json({
      success: true,
      sent: reportSections.length,
      materials: attachmentPaths.length,
    });
  });

  return router;
}