#!/usr/bin/env node
/**
 * 只读 SAP ADT MCP 服务器
 *
 * 直接通过 abap-adt-api 访问 SAP ADT（不依赖 VS Code）。
 * 这里只注册只读工具：任何会写 SAP 或激活对象的能力都不在本文件中。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { getAdt, requireAdtUri, resolveAdtUrl, shortError } from './lib/adt.mjs'
import { isToolAllowed, loadSetup } from './lib/setup.mjs'
import { publicState } from './lib/user-config.mjs'
import { pathToFileURL } from 'node:url'

export function createServer() {
const packageJson = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const server = new McpServer({ name: 'sap-ro-mcp', version: packageJson.version })

const systemParam = z
  .string()
  .optional()
  .describe('SAP 系统标识（如 ed1 / ed3 / ep1）。省略时使用默认系统；可用 sap_list_systems 查看已配置系统。')

function ok(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

function fail(error) {
  return { isError: true, content: [{ type: 'text', text: shortError(error) }] }
}

async function readWith(name, fn) {
  try {
    const { client, cfg } = await getAdt(name)
    return ok(await fn(client, cfg))
  } catch (error) {
    return fail(error)
  }
}

async function readQueryWith(name, fn) {
  try {
    const { client, cfg } = await getAdt(name)
    return ok(await fn(client, cfg))
  } catch (error) {
    return fail(withSqlHint(shortError(error)))
  }
}

/** ADT Data Preview 的方言限制较硬；把常见报错翻译成可操作的提示。 */
function withSqlHint(message) {
  const hints = []
  if (/is not allowed here|Names may consist only|Boolean expression was expected|仅允许一个 SELECT 语句/i.test(message)) {
    hints.push('SAP ADT data preview 只支持简单单表 SELECT：不支持 JOIN、COUNT(*)、DISTINCT 或 ORDER BY DESC；= 两侧要留空格；一次只能一条 SELECT。')
  }
  if (/longer than 255 characters/i.test(message)) {
    hints.push('IN 列表过长（ADT 约 255 字符上限）：请用 sap_select_with_in 工具自动拆批。')
  }
  if (/Unknown column name/i.test(message)) {
    hints.push('请检查字段名，可用 sap_get_table_metadata 查看表的字段。')
  }
  return hints.length ? message + '\n\n提示：' + hints.join(' ') : message
}

const readonly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/** 统一在工具入口检查 config.json 里按系统配置的 allowedTools / deniedTools。 */
function registerReadTool(name, definition, handler) {
  server.registerTool(name, definition, async (args, extra) => {
    try {
      const setup = loadSetup()
      const id = String((args && args.system) || setup.defaultSystem).toLowerCase()
      if (!isToolAllowed(id, name)) {
        throw new Error(`系统 "${id}" 的 allowedTools / deniedTools 策略不允许使用工具 ${name}`)
      }
      return await handler(args, extra)
    } catch (error) {
      return fail(error)
    }
  })
}

registerReadTool(
  'sap_get_system_info',
  {
    title: 'SAP 系统信息',
    description:
      '读取当前 SAP 连接的只读信息（系统 ID、客户端、用户、语言）和相应的 ADT 地址。',
    inputSchema: { system: systemParam },
    annotations: readonly,
  },
  async ({ system }) =>
    readWith(system, async (client, cfg) => ({
      system: cfg.id,
      url: cfg.url,
      client: cfg.client,
      language: cfg.language,
      adt: await client.getSystemInformation(),
    })),
)

registerReadTool(
  'sap_search_objects',
  {
    title: '搜索 ABAP 对象',
    description:
      '按名称模式搜索 ABAP 仓库对象（只读）。query 支持 * 通配符，如 "ZMM*"。' +
      ' type 可填 ADT 类型，如 PROG/P（程序）、CLAS/OC（类）、TABL/DT（表）、INTF/OI（接口）、DDLS/DF（CDS）。' +
      ' 返回 name、type、description、package、uri，可把 uri 传给其他工具。',
    inputSchema: {
      system: systemParam,
      query: z.string().min(1).max(200).describe('对象名模式，如 ZMM*'),
      type: z
        .string()
        .min(1)
        .max(40)
        .optional()
        .describe('ADT 对象类型，如 PROG/P、CLAS/OC、TABL/DT；不填则搜索所有类型'),
      max_results: z.number().int().min(1).max(100).default(20),
    },
    annotations: readonly,
  },
  async ({ system, query, type, max_results }) =>
    readWith(system, async (client) => {
      const rows = await client.searchObject(query, type, max_results)
      return {
        count: rows.length,
        items: rows.map((r) => ({
          name: r['adtcore:name'],
          type: r['adtcore:type'],
          description: r['adtcore:description'] || '',
          package: r['adtcore:packageName'] || '',
          uri: r['adtcore:uri'],
        })),
      }
    }),
)

registerReadTool(
  'sap_get_object_info',
  {
    title: 'ABAP 对象信息',
    description:
      '读取一个 ADT 对象的元数据、源码 URI 和（类的）include 列表（只读）。' +
      ' object_url 要传 sap_search_objects 返回的 uri。',
    inputSchema: {
      system: systemParam,
      object_url: z.string().min(1).describe('ADT 对象 URI，如 /sap/bc/adt/programs/programs/zfoo'),
      version: z.enum(['active', 'inactive', 'workingArea']).default('active'),
    },
    annotations: readonly,
  },
  async ({ system, object_url, version }) =>
    readWith(system, async (client) => {
      const url = requireAdtUri(object_url)
      const st = await client.objectStructure(url, version)
      const includes = Array.isArray(st.includes)
        ? st.includes.map((inc) => ({
            includeType: inc['class:includeType'],
            name: inc['adtcore:name'],
            sourceUri: inc['abapsource:sourceUri'],
            uri: resolveAdtUrl(st.objectUrl, inc['abapsource:sourceUri']),
          }))
        : undefined
      const sourceUri = st.metaData?.['abapsource:sourceUri']
      return {
        system: system,
        objectUrl: st.objectUrl,
        metadata: st.metaData,
        sourceUrl: sourceUri ? resolveAdtUrl(st.objectUrl, sourceUri) : undefined,
        includes,
        links: (st.links || []).map((l) => ({ rel: l.rel, href: l.href, title: l.title })),
      }
    }),
)

registerReadTool(
  'sap_get_object_source',
  {
    title: '读取 ABAP 源码',
    description:
      '读取 ABAP 对象源码（只读）。用 object_url 指定对象；类可以用 include 选 definitions / implementations / main / testclasses / macros。' +
      ' 默认 active 版本，也支持 inactive 或 workingArea。返回带行号范围信息。',
    inputSchema: {
      system: systemParam,
      object_url: z.string().min(1),
      include: z.enum(['main', 'definitions', 'implementations', 'macros', 'testclasses']).optional(),
      version: z.enum(['active', 'inactive', 'workingArea']).default('active'),
      start_line: z.number().int().min(1).default(1),
      max_lines: z.number().int().min(1).max(5000).default(500),
    },
    annotations: readonly,
  },
  async ({ system, object_url, include, version, start_line, max_lines }) =>
    readWith(system, async (client) => {
      const url = requireAdtUri(object_url)
      const st = await client.objectStructure(url, version)
      let sourceUrl
      let includeType
      if (Array.isArray(st.includes)) {
        const wanted = include || 'main'
        const inc = st.includes.find((i) => i['class:includeType'] === wanted)
        if (!inc) {
          const available = st.includes.map((i) => i['class:includeType']).join(', ')
          throw new Error(`该类没有 include "${wanted}"。可用：${available}`)
        }
        includeType = wanted
        sourceUrl = resolveAdtUrl(st.objectUrl, inc['abapsource:sourceUri'])
      } else {
        includeType = include || 'main'
        sourceUrl = resolveAdtUrl(st.objectUrl, st.metaData?.['abapsource:sourceUri'])
      }
      const source = await client.getObjectSource(sourceUrl, { version })
      const lines = source.split(/\r?\n/)
      const from = Math.min(start_line, lines.length + 1)
      const slice = lines.slice(from - 1, from - 1 + max_lines)
      return {
        system,
        objectUrl: st.objectUrl,
        sourceUrl,
        include: includeType,
        version,
        totalLines: lines.length,
        startLine: from,
        endLine: from + slice.length - 1,
        truncated: from + slice.length - 1 < lines.length,
        source: slice.join('\n'),
      }
    }),
)

registerReadTool(
  'sap_get_object_structure',
  {
    title: 'ABAP 对象结构',
    description:
      '读取对象的结构树（例如类的方法/属性列表）——只读。' +
      ' 只返回成员名称、类型、可见性、描述和层级，不返回源码。',
    inputSchema: {
      system: systemParam,
      object_url: z.string().min(1),
      version: z.enum(['active', 'inactive', 'workingArea']).default('active'),
    },
    annotations: readonly,
  },
  async ({ system, object_url, version }) =>
    readWith(system, async (client) => {
      const url = requireAdtUri(object_url)
      const elements = await client.objectStructureElements(url, version)
      const clean = (node) => ({
        name: node.name,
        type: node.type,
        description: node.description || '',
        visibility: node.visibility,
        level: node.level,
        children: Array.isArray(node.children) ? node.children.map(clean) : [],
      })
      return { system, objectUrl: url, elements: elements.map(clean) }
    }),
)

const MAX_QUERY_WINDOW = 5000
const SELECT_ONLY = /^\s*SELECT\s/i

function columnsOf(qr) {
  return (qr.columns || []).map((c) => ({
    name: c.name,
    type: c.type,
    description: c.description || '',
    key: c.keyAttribute,
    length: c.length,
  }))
}

function pageResult(qr, offset, maxRows) {
  const all = qr.values || []
  const rows = all.slice(offset, offset + maxRows)
  const truncated = all.length > offset + rows.length
  return {
    columns: columnsOf(qr),
    offset,
    rowCount: rows.length,
    truncated,
    nextOffset: truncated ? offset + rows.length : null,
    rows,
  }
}

function assertWindow(offset, maxRows) {
  if (offset + maxRows > MAX_QUERY_WINDOW) {
    throw new Error(`offset + max_rows 不能超过 ${MAX_QUERY_WINDOW}（ADT data preview 窗口上限）`)
  }
}

function cleanSelect(sql) {
  const text = sql.trim().replace(/;\s*$/, '')
  if (!SELECT_ONLY.test(text)) throw new Error('只允许单条 SELECT 查询（只读模式）')
  if (text.includes(';')) throw new Error('只允许单条 SELECT 查询，语句中不能出现分号')
  return text
}

async function runPagedQuery(client, text, maxRows, offset) {
  assertWindow(offset, maxRows)
  // 多取一行，才能准确知道后面是否还有结果。
  const qr = await client.runQuery(text, offset + maxRows + 1)
  return pageResult(qr, offset, maxRows)
}

server.registerTool(
  'sap_list_systems',
  {
    title: '列出 SAP 系统',
    description:
      '列出当前用户已配置的 SAP 系统（系统标识、ADT 地址、client、用户名、语言、是否已保存密码）。' +
      ' 不返回密码。用于确认 system 参数应该填什么，以及当前默认系统。',
    inputSchema: {},
    annotations: readonly,
  },
  async () => {
    try {
      return ok(publicState())
    } catch (error) {
      return fail(error)
    }
  },
)

registerReadTool(
  'sap_get_table_metadata',
  {
    title: 'SAP 表字段元数据',
    description:
      '读取 DDIC 表 / 视图的字段元数据（只读）：字段名、ABAP 类型、描述、长度、是否键字段。' +
      ' 查表前想先知道有哪些字段时使用；不返回表数据。',
    inputSchema: {
      system: systemParam,
      table: z.string().min(1).regex(/^[A-Za-z0-9_/]+$/).describe('表名或 CDS/视图名，如 T001'),
    },
    annotations: readonly,
  },
  async ({ system, table }) =>
    readQueryWith(system, async (client, cfg) => {
      const name = table.toUpperCase()
      const qr = await client.tableContents(name, 1)
      const cols = columnsOf(qr)
      return { system: cfg.id, table: name, columnCount: cols.length, columns: cols }
    }),
)

registerReadTool(
  'sap_get_table_contents',
  {
    title: '预览 SAP 表数据',
    description:
      '读取 DDIC 表 / 视图的前 N 行数据（只读）。适合快速看几条样例；复杂筛选请用 sap_run_select_query。' +
      ' 支持 offset 分页；返回的 truncated=true 表示后面还有数据，可用 nextOffset 继续。',
    inputSchema: {
      system: systemParam,
      table: z.string().min(1).regex(/^[A-Za-z0-9_/]+$/).describe('表名或 CDS/视图名，如 T001'),
      max_rows: z.number().int().min(1).max(200).default(20),
      offset: z.number().int().min(0).max(MAX_QUERY_WINDOW).default(0),
    },
    annotations: readonly,
  },
  async ({ system, table, max_rows, offset }) =>
    readWith(system, async (client) => {
      assertWindow(offset, max_rows)
      const qr = await client.tableContents(table.toUpperCase(), offset + max_rows + 1)
      return { system, table, ...pageResult(qr, offset, max_rows) }
    }),
)

registerReadTool(
  'sap_run_select_query',
  {
    title: '执行只读 SELECT',
    description:
      '对当前 SAP 系统执行 SELECT 查询（只读）。只接受单条 SELECT 语句；会自动去掉末尾分号。' +
      ' 不能执行 UPDATE / INSERT / DELETE / 存储过程等语句。' +
      ' 支持 offset 分页（offset + max_rows ≤ 5000）；返回的 truncated=true 表示还有更多，nextOffset 给出下一页起点。' +
      ' 分页时请给查询一个稳定的 ORDER BY。注意 ADT data preview 不支持 JOIN / COUNT(*) / DISTINCT / ORDER BY DESC。',
    inputSchema: {
      system: systemParam,
      sql: z.string().min(1).max(100000).describe('单条 SELECT 语句'),
      max_rows: z.number().int().min(1).max(500).default(100),
      offset: z.number().int().min(0).max(MAX_QUERY_WINDOW).default(0),
    },
    annotations: readonly,
  },
  async ({ system, sql, max_rows, offset }) =>
    readQueryWith(system, async (client) => {
      const text = cleanSelect(sql)
      return { system, ...(await runPagedQuery(client, text, max_rows, offset)) }
    }),
)

function escapeSqlLiteral(value) {
  return String(value).replaceAll("'", "''")
}

function buildInChunks(template, values) {
  const render = (list) =>
    template.replace('{IN}', list.map((v) => `'${escapeSqlLiteral(v)}'`).join(','))
  const chunks = []
  let current = []
  for (const value of values) {
    const next = [...current, value]
    if (current.length > 0 && render(next).length > 240) {
      chunks.push(current)
      current = [value]
      if (render(current).length > 240) {
        throw new Error('SQL 模板本身过长（单条 ADT data preview SQL 约 255 字符上限）')
      }
    } else {
      current = next
    }
  }
  if (current.length > 0) chunks.push(current)
  return chunks.map(render)
}

registerReadTool(
  'sap_select_with_in',
  {
    title: '自动拆批的 IN 查询',
    description:
      '给一条带 IN 列表的只读 SELECT，自动按 ADT data preview 的 SQL 长度限制（约 255 字符）把 IN 值拆成多批并合并结果。' +
      ' sql 里用 {IN} 占位（只出现一次），例如：' +
      " SELECT MATNR, MAKTX FROM MAKT WHERE SPRAS = '1' AND MATNR IN ({IN})。" +
      ' values 直接传值（不要自己加引号；会自动转成 SQL 字符串字面量）。' +
      ' 返回 batches、rowCount、truncated 与合并后的 rows。',
    inputSchema: {
      system: systemParam,
      sql: z.string().min(1).max(200000).describe('包含 {IN} 占位符的单条 SELECT'),
      values: z.array(z.string().min(1).max(200)).min(1).max(2000),
      max_rows: z.number().int().min(1).max(500).default(200),
    },
    annotations: readonly,
  },
  async ({ system, sql, values, max_rows }) =>
    readQueryWith(system, async (client, cfg) => {
      const template = cleanSelect(sql)
      if (template.split('{IN}').length !== 2) {
        throw new Error('sql 必须包含且仅包含一个 {IN} 占位符')
      }
      const unique = [...new Set(values.map((v) => String(v)))]
      const queries = buildInChunks(template, unique)
      let columns = []
      const rows = []
      let batches = 0
      let truncated = false
      for (const query of queries) {
        const qr = await client.runQuery(query, max_rows + 1)
        batches++
        if (!columns.length) columns = columnsOf(qr)
        rows.push(...(qr.values || []))
        if (rows.length > max_rows) {
          truncated = true
          break
        }
      }
      return {
        system: cfg.id,
        batches,
        valueCount: unique.length,
        columns,
        rowCount: Math.min(rows.length, max_rows),
        truncated,
        rows: rows.slice(0, max_rows),
      }
    }),
)

function cellValue(value) {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') return JSON.stringify(value)
  return value
}

async function writeQueryXlsx(columns, rows, outputPath, sheetName, headers) {
  if (headers && headers.length !== columns.length) {
    throw new Error(`headers 长度 (${headers.length}) 必须等于查询列数 (${columns.length})`)
  }
  const names = headers && headers.length ? headers : columns.map((c) => c.name)
  const safeName = (String(sheetName || '查询结果').replace(/[\x00-\x1f\\/:*?"<>|\[\]]/g, '_').slice(0, 31)) || '查询结果'
  const filePath = path.resolve(String(outputPath))
  fs.mkdirSync(path.dirname(filePath), { recursive: true })

  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'dsh-sap-ro-mcp'
  workbook.created = new Date()
  const sheet = workbook.addWorksheet(safeName, { views: [{ state: 'frozen', ySplit: 1 }] })
  const headerRow = sheet.addRow(names)
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } }
  headerRow.alignment = { vertical: 'middle' }
  for (const row of rows) {
    sheet.addRow(columns.map((c) => cellValue(row[c.name])))
  }
  for (let i = 0; i < columns.length; i++) {
    let width = String(names[i] ?? '').length
    for (const row of rows.slice(0, 500)) {
      width = Math.max(width, String(cellValue(row[columns[i].name]) ?? '').length)
    }
    sheet.getColumn(i + 1).width = Math.min(60, Math.max(10, width + 2))
  }
  if (columns.length > 0) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } }
  }
  await workbook.xlsx.writeFile(filePath)
  return filePath
}

registerReadTool(
  'sap_export_xlsx',
  {
    title: '导出 SELECT 到 Excel',
    description:
      '把一条只读 SELECT 的结果写到本机 .xlsx 文件（首行是列名，可选 headers 覆盖列标题）。' +
      ' 支持 offset 分页（最多 5000 行窗口）；返回 file、rowCount、truncated、nextOffset。' +
      ' output_path 建议用当前工作区里的绝对路径（目录会自动创建）。不修改 SAP 数据。',
    inputSchema: {
      system: systemParam,
      sql: z.string().min(1).max(100000).describe('单条 SELECT 语句'),
      output_path: z.string().min(1).max(1000).describe('本机 .xlsx 输出路径（绝对路径最稳妥）'),
      sheet_name: z.string().max(100).optional(),
      headers: z.array(z.string().max(200)).max(500).optional(),
      max_rows: z.number().int().min(1).max(MAX_QUERY_WINDOW).default(1000),
      offset: z.number().int().min(0).max(MAX_QUERY_WINDOW).default(0),
    },
    annotations: readonly,
  },
  async ({ system, sql, output_path, sheet_name, headers, max_rows, offset }) =>
    readQueryWith(system, async (client, cfg) => {
      const text = cleanSelect(sql)
      const result = await runPagedQuery(client, text, max_rows, offset)
      const file = await writeQueryXlsx(result.columns, result.rows, output_path, sheet_name, headers)
      return {
        system: cfg.id,
        file,
        sheetName: sheet_name || '查询结果',
        rowCount: result.rowCount,
        columnCount: result.columns.length,
        offset: result.offset,
        truncated: result.truncated,
        nextOffset: result.nextOffset,
      }
  }),
)

function joinKey(row, keys) {
  const parts = []
  for (const key of keys) {
    const value = row[key]
    if (value === null || value === undefined) return null
    parts.push(String(value))
  }
  return JSON.stringify(parts)
}

function indexByKey(rows, keys) {
  const index = new Map()
  for (const row of rows) {
    const key = joinKey(row, keys)
    if (key === null) continue
    if (!index.has(key)) index.set(key, [])
    index.get(key).push(row)
  }
  return index
}

registerReadTool(
  'sap_join_queries',
  {
    title: '本地 JOIN 两个 SELECT',
    description:
      '分别在本地对两次简单 SELECT 的结果做等值 JOIN（ADT data preview 本身不支持 JOIN）。' +
      ' left_key / right_key 是等长、按顺序对应的等值键列数组（支持复合键）。' +
      ' how：inner、left、right、anti_left（左表无匹配，适合找缺失关系）、anti_right。' +
      ' max_rows 同时限制每侧读取行数与输出连接行数（最多 5000）；返回的 truncated 表示结果可能不完整，' +
      ' leftTruncated / rightTruncated 分别说明哪一侧被截断。结果行形如 {left, right}。',
    inputSchema: {
      system: systemParam,
      left_sql: z.string().min(1).max(100000),
      right_sql: z.string().min(1).max(100000),
      left_key: z.array(z.string().min(1)).min(1).max(10),
      right_key: z.array(z.string().min(1)).min(1).max(10),
      how: z.enum(['inner', 'left', 'right', 'anti_left', 'anti_right']).default('inner'),
      max_rows: z.number().int().min(1).max(MAX_QUERY_WINDOW).default(1000),
    },
    annotations: readonly,
  },
  async ({ system, left_sql, right_sql, left_key, right_key, how, max_rows }) =>
    readQueryWith(system, async (client, cfg) => {
      if (left_key.length !== right_key.length) {
        throw new Error('left_key 与 right_key 的长度必须相同（同一个复合键）')
      }
      const lq = await client.runQuery(cleanSelect(left_sql), max_rows + 1)
      const rq = await client.runQuery(cleanSelect(right_sql), max_rows + 1)
      const leftTruncated = (lq.values || []).length > max_rows
      const rightTruncated = (rq.values || []).length > max_rows
      const leftRows = (lq.values || []).slice(0, max_rows)
      const rightRows = (rq.values || []).slice(0, max_rows)
      const leftNames = new Set(columnsOf(lq).map((c) => c.name))
      const rightNames = new Set(columnsOf(rq).map((c) => c.name))
      for (const key of left_key) if (!leftNames.has(key)) throw new Error(`left_sql 结果中没有键列 ${key}`)
      for (const key of right_key) if (!rightNames.has(key)) throw new Error(`right_sql 结果中没有键列 ${key}`)

      const rightIndex = indexByKey(rightRows, right_key)
      const leftIndex = indexByKey(leftRows, left_key)
      const out = []
      let outputTruncated = false
      const push = (left, right) => {
        if (out.length >= max_rows) {
          outputTruncated = true
          return
        }
        out.push({ left, right })
      }

      if (how === 'anti_left') {
        for (const left of leftRows) {
          const key = joinKey(left, left_key)
          if (key !== null && !rightIndex.has(key)) push(left, null)
        }
      } else if (how === 'anti_right') {
        for (const right of rightRows) {
          const key = joinKey(right, right_key)
          if (key !== null && !leftIndex.has(key)) push(null, right)
        }
      } else if (how === 'right') {
        for (const right of rightRows) {
          const key = joinKey(right, right_key)
          const matches = key === null ? undefined : leftIndex.get(key)
          if (matches && matches.length) for (const left of matches) push(left, right)
          else push(null, right)
        }
      } else {
        for (const left of leftRows) {
          const key = joinKey(left, left_key)
          const matches = key === null ? undefined : rightIndex.get(key)
          if (matches && matches.length) for (const right of matches) push(left, right)
          else if (how === 'left') push(left, null)
        }
      }

      return {
        system: cfg.id,
        how,
        leftRowCount: leftRows.length,
        rightRowCount: rightRows.length,
        rowCount: out.length,
        truncated: outputTruncated || leftTruncated || rightTruncated,
        outputTruncated,
        leftTruncated,
        rightTruncated,
        rows: out,
      }
    }),
)

registerReadTool(
  'sap_aggregate_query',
  {
    title: '本地聚合 SELECT 结果',
    description:
      '对一条简单 SELECT 的结果在本地分组聚合（ADT data preview 不支持 GROUP BY / COUNT）。' +
      ' group_by 传分组字段数组（留空表示整份结果一个组）；aggregates 支持 count、count_distinct、sum、avg、min、max。' +
      ' 聚合只基于最多 max_rows 行（默认 2000，最大 5000）；sourceTruncated=true 表示只基于前 max_rows 行，结果可能不完整。',
    inputSchema: {
      system: systemParam,
      sql: z.string().min(1).max(100000),
      group_by: z.array(z.string().min(1)).max(20).default([]),
      aggregates: z
        .array(
          z.object({
            op: z.enum(['count', 'count_distinct', 'sum', 'avg', 'min', 'max']),
            field: z.string().min(1).optional(),
            as: z.string().min(1).max(100).optional(),
          }),
        )
        .min(1)
        .max(20),
      max_rows: z.number().int().min(1).max(MAX_QUERY_WINDOW).default(2000),
    },
    annotations: readonly,
  },
  async ({ system, sql, group_by, aggregates, max_rows }) =>
    readQueryWith(system, async (client, cfg) => {
      const qr = await client.runQuery(cleanSelect(sql), max_rows + 1)
      const all = qr.values || []
      const sourceTruncated = all.length > max_rows
      const rows = all.slice(0, max_rows)
      const names = new Set(columnsOf(qr).map((c) => c.name))
      for (const field of group_by) if (!names.has(field)) throw new Error(`查询结果中没有分组列 ${field}`)
      for (const agg of aggregates) {
        if (agg.op !== 'count' || agg.field) {
          if (!agg.field) throw new Error(`${agg.op} 需要指定 field`)
          if (!names.has(agg.field)) throw new Error(`查询结果中没有聚合列 ${agg.field}`)
        }
      }
      const groups = new Map()
      for (const row of rows) {
        const key = group_by.length ? JSON.stringify(group_by.map((f) => row[f] ?? null)) : '[]'
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(row)
      }
      const numeric = (list) =>
        list
          .map((v) => (v === null || v === undefined || v === '' ? NaN : Number(v)))
          .filter((v) => Number.isFinite(v))
      const out = []
      let outputTruncated = false
      for (const groupRows of groups.values()) {
        if (out.length >= max_rows) {
          outputTruncated = true
          break
        }
        const first = groupRows[0]
        const record = {}
        for (const field of group_by) record[field] = first[field]
        for (const agg of aggregates) {
          const name = agg.as || `${agg.op}_${agg.field || 'rows'}`
          if (agg.op === 'count') {
            record[name] = agg.field
              ? groupRows.filter((r) => r[agg.field] !== null && r[agg.field] !== undefined).length
              : groupRows.length
          } else if (agg.op === 'count_distinct') {
            record[name] = new Set(
              groupRows.map((r) => r[agg.field]).filter((v) => v !== null && v !== undefined).map(String),
            ).size
          } else {
            const nums = numeric(groupRows.map((r) => r[agg.field]))
            if (agg.op === 'sum') record[name] = nums.length ? nums.reduce((a, b) => a + b, 0) : null
            else if (agg.op === 'avg') record[name] = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null
            else if (agg.op === 'min') record[name] = nums.length ? Math.min(...nums) : null
            else if (agg.op === 'max') record[name] = nums.length ? Math.max(...nums) : null
          }
        }
        out.push(record)
      }
      return {
        system: cfg.id,
        sourceRowCount: rows.length,
        sourceTruncated,
        groupCount: groups.size,
        rowCount: out.length,
        truncated: sourceTruncated || outputTruncated,
        outputTruncated,
        columns: [...new Set([...group_by, ...aggregates.map((a) => a.as || `${a.op}_${a.field || 'rows'}`)])],
        rows: out,
      }
    }),
)

return server
}

async function main() {
  const server = createServer()
  const transport = new StdioServerTransport()
  await server.connect(transport)
  // stdio 的 stdout 只用于 JSON-RPC，因此任何诊断都只能写到 stderr。
  process.stderr.write('[sap-ro-mcp] ready (read-only ADT MCP server)\n')
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main().catch((error) => {
    process.stderr.write(`[sap-ro-mcp] failed to start: ${error?.stack || error}\n`)
    process.exit(1)
  })
}
