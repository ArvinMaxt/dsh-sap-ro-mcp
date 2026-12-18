# dsh-sap-ro-mcp — DSH 的只读 SAP ADT 工具插件

GitHub 仓库：<https://github.com/ArvinMaxt/dsh-sap-ro-mcp>

一个可安装、可分享的 DeepSeek Harness（DSH）bundle 插件：给 DSH 添加 **13 个只读 SAP ADT 工具**。
Host 插件通过 `ctx.mcpManager.register('sap-ro', ...)` 启动包内的 stdio MCP 服务器 `server.mjs`，
因此安装路径由插件自己解析，不写死到某个用户目录。

> 测试环境：DSH 0.3.0-rc.3（Windows），ED1 client 200、ED3 client 300。

## 安装（接收分享的人）

1. 在 DSH 的左侧打开 **插件**，点 **添加插件**，填本包的 `.tgz` 绝对路径或解压后的目录。
   也可由具备插件管理权限的会话使用 `plugin_manager` 的 `install_bundle` 安装。
2. 在插件列表中启用 **SAP读取工具**。
3. 打开该插件行的 **配置** 页面，填写自己的 SAP 登录信息（见下一节）。
4. 新会话里会出现 `mcp__sap-ro__*` 工具；在当前会话里可能要等下一次模型请求才刷新工具列表。

插件包**不包含**任何账号、密码或公司 SAP 地址。

## 配置自己的 SAP 账号

插件的配置目录是 `~/.dsh/sap-ro-mcp/`（Windows：`C:\Users\<你>\.dsh\sap-ro-mcp\`），
属于当前用户，不随插件包分发。安装后任选一种方式创建：

### 方式 A：可视化配置页（推荐）

在 DSH 的 **插件 → SAP读取工具** 里，该插件行有 **配置** 控件。点开后是一个表单：

- 切换或 **＋ 添加系统**（系统标识、ADT 地址、Client、用户名、语言、密码）；
- **保存**：非机密配置写入 `~/.dsh/sap-ro-mcp/config.json`，密码写入 DSH 凭据存储的
  `SAP_RO_<ID>_PASSWORD` ref（凭据服务不可用时保留 `secrets.json` 作为后备）；
- **测试连接**：用已保存的配置调用一次 ADT `getSystemInformation`；
- **删除**：移除这个系统及其密码；
- 勾选 **设为默认系统** 可在多系统间切换默认值。

密码输入框不会回显；保存后留空表示不修改原密码。页面只通过同源的
`/sap-ro-mcp/config` Host 接口读写本机配置，该接口默认要求已登录的 DSH Peer，
GET 永远不会返回密码，只返回 `hasPassword`。

### 方式 B：运行交互式向导

打开终端运行插件目录中的 `setup.mjs`：

```powershell
node "$env:DSH_PROFILE_DIR\node_modules\dsh-sap-ro-mcp\setup.mjs"
```

如果在源码目录里开发，则是（用你克隆后的实际路径）：

```powershell
cd "<你克隆的仓库目录>"
node setup.mjs
```

向导会询问系统标识（如 `ed1`）、SAP ADT 地址、client、用户名、语言和密码（密码输入时不显示）。
它会写入：

- `config.json` — url / client / username / language / defaultSystem
- `secrets.json` — 每个系统的密码（本地明文文件；POSIX 会设为 600 权限）

这是在 DSH 之外单独使用时的本地明文后备方案；通过 DSH 配置页保存时优先用 DSH 凭据存储。
支持配置多个系统；之后工具调用可以传 `system: "ed3"` 选择。

### 方式 C：手工编辑

1. 复制 `config.example.json` 到 `~/.dsh/sap-ro-mcp/config.json`，改成自己的地址、client、用户名。
2. 新建 `~/.dsh/sap-ro-mcp/secrets.json`：

```json
{ "ed1": "你的SAP密码" }
```

`config.json` 示例：

```json
{
  "defaultSystem": "ed1",
  "systems": {
    "ed1": {
      "url": "https://your-sap-host:44300",
      "client": "200",
      "language": "zh",
      "username": "YOUR_USER"
    }
  }
}
```

配置在**每次工具调用时重新读取**，改完不需要重启插件。

### 环境变量（可选覆盖）

- `SAP_RO_HOME`：配置目录，默认 `~/.dsh/sap-ro-mcp`
- `SAP_RO_CONFIG` / `SAP_RO_SECRETS`：直接指定两个文件
- `SAP_RO_ED1_PASSWORD`（或 `SAP_RO_<SYSTEM>_PASSWORD`）、`SAP_RO_PASSWORD`
- `SAP_RO_ED1_URL` / `_CLIENT` / `_USERNAME` / `_LANGUAGE`

## 提供的工具（13 个，全部只读）

所有工具都接受可选的 `system`（默认取 `config.json` 的 `defaultSystem`），并带有 MCP 的 `readOnlyHint: true`。

| 工具 | 参数（* 必填） | 说明 |
|---|---|---|
| `sap_get_system_info` | — | 当前连接的系统 ID、客户端、用户、语言 |
| `sap_search_objects` | `query*`、`type?`、`max_results?` | 搜索对象；`type` 如 `PROG/P`、`CLAS/OC`、`TABL/DT`、`DDLS/DF` |
| `sap_get_object_info` | `object_url*`、`version?` | 元数据、源码 URI、类的 include 列表 |
| `sap_get_object_source` | `object_url*`、`include?`、`version?`、`start_line?`、`max_lines?` | 读源码；类的 include 可选 main/definitions/implementations/macros/testclasses |
| `sap_get_object_structure` | `object_url*`、`version?` | 类的方法/属性等结构树 |
| `sap_get_table_contents` | `table*`、`max_rows?`、`offset?` | 表/视图样例；返回 `truncated` / `nextOffset` 支持分页 |
| `sap_run_select_query` | `sql*`、`max_rows?`、`offset?` | 只接受单条 `SELECT`；支持 offset 分页与截断提示 |
| `sap_list_systems` | — | 当前用户已配置的系统（不返回密码） |
| `sap_get_table_metadata` | `table*` | DDIC 表字段名、类型、描述、长度、键标志 |
| `sap_select_with_in` | `sql*`（含一个 `{IN}`）、`values*`、`max_rows?` | 自动按 ADT 长度限制把 IN 列表拆成多批并合并结果 |
| `sap_export_xlsx` | `sql*`、`output_path*`、`headers?`、`max_rows?`、`offset?` | 把 SELECT 结果导出为 .xlsx（可覆盖中文列标题） |
| `sap_join_queries` | `left_sql*`、`right_sql*`、`left_key*`、`right_key*`、`how?`、`max_rows?` | 在本地对两个 SELECT 结果做等值 JOIN；`how` 支持 inner / left / right / anti_left / anti_right，可复合键 |
| `sap_aggregate_query` | `sql*`、`group_by?`、`aggregates*`、`max_rows?` | 本地 GROUP BY 聚合：count / count_distinct / sum / avg / min / max |

典型流程：`sap_search_objects` 得到 `uri` → `sap_get_object_info` / `sap_get_object_source`。
`version` 支持 `active`（默认）、`inactive`、`workingArea`。

### 分页、SQL 限制与导出（0.4.0 起）

- `sap_run_select_query` / `sap_get_table_contents` / `sap_export_xlsx` 新增 `offset`；
  `offset + max_rows` 不超过 5000。结果里的 `truncated` 表示后面还有数据，`nextOffset` 是下一页起点。
- 分页是 ADT rowNumber 窗口的偏移，建议给 `SELECT` 一个稳定的 `ORDER BY`。
- `sap_export_xlsx` 的 `headers` 可传中文列标题；`output_path` 建议使用当前工作区里的绝对路径。
- ADT data preview 只支持简单单表 SELECT：**不支持 JOIN、COUNT(*)、DISTINCT、ORDER BY DESC**；
  `=` 两侧要有空格；`IN (...)` 约 255 字符上限（用 `sap_select_with_in` 自动拆批）。
  常见报错会附带可操作提示。

### 0.5.0 新增

- 本地 JOIN：`sap_join_queries` 用 `how: "anti_left"` 可直接找“左表有、右表没有”的缺失关系；
  结果每行形如 `{ left, right }`，`truncated` / `leftTruncated` / `rightTruncated` 表示是否截断。
- 本地聚合：`sap_aggregate_query` 对一条 SELECT 的结果在本地分组聚合
  （ADT data preview 本身不支持 GROUP BY/COUNT）。
- 按系统工具策略：在 `~/.dsh/sap-ro-mcp/config.json` 的 `systems.<id>` 里可写：

```json
{
  "allowedTools": ["sap_search_objects", "sap_run_select_query"],
  "deniedTools": ["sap_export_xlsx"]
}
```

  `allowedTools` 省略 = 全部允许；`allowedTools: []` = 全部禁止；`deniedTools` 在允许范围内再排除。
  工具名用 `sap_xxx` 短名或 `mcp__sap-ro__sap_xxx` 都行。配置每次调用时读取。
  插件行的「配置」页里也有 **允许的工具 / 禁止的工具** 两个文本输入框（逗号或换行分隔，留空=不限制）。
- 密码迁入 DSH 凭据存储：`~/.dsh/.credentials.yaml` 的 `refs` 下使用
  `SAP_RO_ED1_PASSWORD` / `SAP_RO_ED3_PASSWORD` / `SAP_RO_EP1_PASSWORD`（按系统 ID 大写）。
  解析优先级：环境变量 `SAP_RO_<ID>_PASSWORD` → DSH 凭据存储 → `SAP_RO_PASSWORD` → `secrets.json`。

## 插件结构

| 文件 | 作用 |
|---|---|
| `index.js` | Host 插件入口：注册 `sap-ro` 的 stdio 进程，并提供 `/sap-ro-mcp/config` 同源配置 API |
| `client.js` | 浏览器半侧：在 `plugins.row.config` 注册「配置」页面（React，无打包步骤） |
| `server.mjs` | MCP 服务器本体（`@modelcontextprotocol/sdk`），定义 13 个只读工具 |
| `lib/adt.mjs` | `abap-adt-api` 客户端缓存（配置变化时自动重建登录）、URI 校验 |
| `lib/user-config.mjs` | 配置页 API 使用的用户配置增删改与校验 |
| `lib/setup.mjs` | 读取用户配置（`~/.dsh/sap-ro-mcp`），支持环境变量覆盖 |
| `setup.mjs` | 命令行配置向导（配置页的备用方案） |
| `config.example.json` | 配置样例（只有占位符） |
| `cordis.patch.yml` | bundle patch：插入一行 `id: sap-ro-mcp`、`name: dsh-sap-ro-mcp` |
| `locale/*.json` | 插件管理器中显示的标题与说明（en / zh） |
| `icon.svg` | 插件图标 |

`index.js` 向 `ctx.mcpManager` 注册的服务器名是 `sap-ro`，所以注册到 DSH 的工具名是
`mcp__sap-ro__<上面的工具名>`。子进程用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 启动，
因此 DSH 桌面版（Electron）也能直接运行服务器脚本。

## 开发与验证

```powershell
cd "<你克隆的仓库目录>"
node smoke-test.mjs   # 用官方 MCP 客户端 + 内存传输测试 13 个工具
```

在源码目录中运行 `smoke-test.mjs` 需要本机已经配置好 `~/.dsh/sap-ro-mcp/config.json` 和
可用的密码来源（DSH 凭据存储 `SAP_RO_<ID>_PASSWORD` 或 `secrets.json`），会真实调用 SAP。
`smoke-test.mjs` 不在分享用的 tarball 中；其中使用的系统标识和示例值请按自己的环境修改。

## 只读边界

- 只注册了 13 个只读工具；代码中没有 edit / create / activate / transport / debug 等等写操作入口。
- `object_url` 必须以 `/sap/bc/adt/` 开头。
- `sap_run_select_query` 只接受以 `SELECT` 开头的单条语句，不能含分号。
- `max_rows`、`max_lines` 都有上限并在服务端截断。
- 不包含 EP1 的预置配置；如果用户自己添加生产系统，请自行注意权限与合规要求。

## 分享方式

把本目录打成 npm 包（`npm pack` / `pnpm pack`）得到 `.tgz`，或直接压缩目录（但请排除
`node_modules`、`config.json`、`secrets.json`；后两者现在也已不在源码目录中）。
接收者按上面「安装」「配置自己的 SAP 账号」操作即可。**不要把你自己的 `secrets.json` 发给别人。**
