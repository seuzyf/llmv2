---
name: text-stats
description: 使用离线 Python 脚本统计中文和混合文本的行数、字符数。适合检查脚本环境。
---

请调用 script 工具，name 设为 text-stats，file 设为 scripts/count.py，input 是包含 stdin 属性的 JSON 字符串，stdin 的值仅包含用户希望统计的原文。如果没有原文，先使用 ask 询问。根据脚本返回值答复。若当前没有 script 权限，请提示用户联系管理员开放脚本权限，不要虚构结果。
