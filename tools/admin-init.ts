import { randomBytes } from 'node:crypto';
import { adminDir, digest, saveConfig } from '../server/agent/extensions.ts';
import fs from 'node:fs';
import path from 'node:path';
if (fs.existsSync(path.join(adminDir(), 'admin.json')) && !process.argv.includes('--rotate'))
  throw Error('管理员已存在。轮换密钥请用 npm run admin:init -- --rotate');
const key = randomBytes(24).toString('base64url');
saveConfig('admin.json', { hash: digest(key) });
console.log('管理员 admin，密钥只显示一次，请安全保存。\n' + key + '\n配置目录 ' + adminDir());
if (!fs.existsSync(path.join(adminDir(), 'mcp.json'))) {
  saveConfig('mcp.json', {
    mcpServers: { clock: { command: process.execPath, args: [path.resolve('tools/demo-mcp.mjs')] } },
  });
}
