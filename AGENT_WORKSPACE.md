# 智能任务工作区

建议用 Node.js 22.13+ 或 24、Python 3.11 或 3.12。在项目根目录打开 Windows PowerShell，首次启动执行

```powershell
npm install
npm run admin:init
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r server/tmg/requirements.txt
$env:TMG_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
$env:UNSLOTH_URL = "http://10.87.73.71:1234"
npm run dev
```

再次打开终端时重新执行最后三行。访问 http://localhost:3000/chat/ ，输入用户名后打开「智能任务」。也可使用 /chat/#tasks。原有普通聊天、审核向导、生成 PPT 仍可独立使用。

## 试用

用回形针上传材料，或直接粘贴文字。可以输入

> 先列计划，使用 tmg-audit 预检我上传的材料。告诉我可执行项和缺件，只申请执行技术标准完整性审核。把发现的问题和证据编号整理成 Markdown，再问我汇报对象，按我的回答做一份 5 页 PPT。

- 上传预处理会在提交时提取、分类材料。预处理完、任务提交成功后可离开页面，服务运行期间会继续执行。点击工具记录可看参数与结果节选。点击答复中的证据编号可查看对应材料。粘贴的正文可直接用于写作，按文件预检和证据编号定位需要上传材料。
- 每项审核单独授权。全局知识库与 embedding 已关闭，当前任务仍可检索已上传材料。查看材料、模型分类、检索和生成文件无需逐项批准。请只上传允许发送至所配置模型的资料。
- 需要更改方向时点停止，再发送新要求。继续执行会保留已记录的结果，正在进行的操作可能需要重做。服务重启后中断任务会显示暂停。每轮最多 16 步，可继续。新上传批次替换当前检索范围，旧对话与产物仍在历史中。
- 智能任务中的 slides 工具生成可编辑的通用 PPTX。固定模板仍从「生成 PPT → 固定模板填充」使用，参见 templates/README.md。

## 模型与扩展

默认使用 OpenAI 兼容的 /v1/models 与 /v1/chat/completions。智能任务默认请求 JSON 动作，适合没有原生函数调用的模型。模型需要能稳定输出结构化 JSON。可在启动前设置以下环境变量。

| 变量 | 作用 |
| --- | --- |
| UNSLOTH_MODEL | 指定任务调度模型 ID，否则选择模型列表中首个非嵌入模型 |
| UNSLOTH_API_KEY | 任务调度请求的 Bearer 密钥，仅用于 server/agent/model.ts |
| AGENT_TOOL_MODE | native 启用函数调用，遇到 HTTP 400、422 或格式异常时回退 JSON |
| AGENT_DATA_DIR | 任务与文件目录，默认项目上一级的 .llmv2-tasks，建议放在网站目录之外 |
| TMG_DATA_DIR | 审核材料缓存，默认系统临时目录下的 llmv2-tmg |

本机管理台使用独立地址 http://localhost:3001/ ，仅在运行服务的电脑上打开。普通入口不提供管理操作。从 GitHub 安装 Skill、接入 MCP、初始化和轮换唯一管理员密钥的步骤见 [扩展管理指南](EXTENSIONS.md)。首次启动时请保存 admin:init 打印的随机密钥。已有管理员时跳过初始化。普通聊天昵称不授予管理权限。

运行 `npm run test:agent` 可测试智能任务、权限与本地 MCP 服务。已安装 Docker 和 Python 镜像时可先执行 `$env:TEST_DOCKER="1"` 验证脚本执行。另可执行 `npm run lint` 和 `npm run build`。

## 存储与部署限制

适用于单进程、可信内网。任务按用户名与浏览器随机密钥隔离。更换浏览器、网站地址或清空站点存储会失去原任务访问权，请提前下载成果。任务记录和生成文件以明文保存，手动删除任务可清除对应任务目录。原始材料按 TMG 自身缓存周期清理，过期后需重新上传。模型只能看到截取的历史和部分工具结果，大型材料应分项核对。

这套工作区没有给整站增加统一身份认证。公网或多人生产部署前请配置 HTTPS、登录与接口鉴权、存储权限和资源限额。默认模型地址使用 HTTP，请核实网络环境。
