/**
 * 冒烟测试：用官方 MCP 客户端通过内存传输连接本服务器，依次调用几个只读工具。
 * 这样做不依赖子进程管道，便于在受限环境里验证协议和工具处理函数。
 * 运行：node smoke-test.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from './server.mjs'

const client = new Client({ name: 'sap-ro-mcp-smoke-test', version: '0.1.0' })
const server = createServer()
let failures = 0

function textOf(result) {
  return (result.content || [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n')
}

async function call(name, args) {
  const result = await client.callTool({ name, arguments: args })
  const text = textOf(result)
  if (result.isError) {
    failures++
    console.log(`✗ ${name} — ERROR: ${text.slice(0, 500)}`)
    return null
  }
  console.log(`✓ ${name} — ${text.length} chars`)
  return text
}

try {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)

  const tools = await client.listTools()
  console.log(`工具数量：${tools.tools.length}`)
  console.log(tools.tools.map((t) => t.name).join('\n'))
  if (tools.tools.length !== 13) {
    failures++
    console.log('✗ 工具数量不是预期的 13 个')
  }
  for (const tool of tools.tools) {
    if (!tool.annotations?.readOnlyHint) {
      failures++
      console.log(`✗ ${tool.name} 没有 readOnlyHint 标注`)
    }
  }

  const info = await call('sap_get_system_info', {})
  if (info) console.log(info.slice(0, 600))

  const search = await call('sap_search_objects', {
    query: 'ZABAPGIT_STANDALONE',
    type: 'PROG/P',
    max_results: 3,
  })
  if (!search) throw new Error('搜索失败，后续调用中止')
  const items = JSON.parse(search).items || []
  console.log(`搜索到 ${items.length} 个对象；第一个：${items[0]?.name}`)

  if (items[0]?.uri) {
    const objectInfo = await call('sap_get_object_info', { object_url: items[0].uri })
    if (objectInfo) {
      const parsed = JSON.parse(objectInfo)
      console.log('对象元数据：', JSON.stringify({
        name: parsed.metadata?.['adtcore:name'],
        type: parsed.metadata?.['adtcore:type'],
        sourceUrl: parsed.sourceUrl,
      }))
    }

    const source = await call('sap_get_object_source', {
      object_url: items[0].uri,
      start_line: 1,
      max_lines: 5,
    })
    if (source) {
      const parsed = JSON.parse(source)
      console.log(`源码：共 ${parsed.totalLines} 行，返回 ${parsed.startLine}-${parsed.endLine} 行`)
      console.log(parsed.source.slice(0, 300))
    }
  }

  const table = await call('sap_get_table_contents', { table: 'T000', max_rows: 2 })
  if (table) {
    const parsed = JSON.parse(table)
    console.log(`表 T000：${parsed.columns.length} 列，${parsed.rowCount} 行`)
    if (parsed.rows.length > 2) {
      failures++
      console.log('✗ max_rows 没有生效')
    }
  }

  const query = await call('sap_run_select_query', {
    sql: 'SELECT MANDT, MTEXT FROM T000',
    max_rows: 3,
  })
  if (query) console.log(query.slice(0, 700))

  const rejected = await client.callTool({
    name: 'sap_run_select_query',
    arguments: { sql: 'DELETE FROM T000' },
  })
  if (rejected.isError) {
    console.log('✓ 非 SELECT 语句被拒绝：', textOf(rejected).slice(0, 200))
  } else {
    failures++
    console.log('✗ 非 SELECT 语句没有被拒绝')
  }

  // ---- 0.4.0 新增能力 ----
  const systems = await call('sap_list_systems', {})
  if (systems) {
    const parsed = JSON.parse(systems)
    console.log('已配置系统：', parsed.systems.map((x) => x.id).join(', '))
    if (!parsed.systems.length || parsed.systems.some((x) => 'password' in x)) {
      failures++
      console.log('✗ sap_list_systems 返回异常或泄露密码')
    }
  }

  const metadata = await call('sap_get_table_metadata', { table: 'T000' })
  if (metadata) {
    const parsed = JSON.parse(metadata)
    console.log(`T000 字段元数据：${parsed.columnCount} 列`)
    if (!parsed.columnCount) {
      failures++
      console.log('✗ sap_get_table_metadata 没有返回列')
    }
  }

  const page1Text = await call('sap_run_select_query', {
    system: 'ep1',
    sql: "SELECT MATNR FROM MAST WHERE WERKS = '1000' ORDER BY MATNR",
    max_rows: 3,
    offset: 0,
  })
  const page2Text = await call('sap_run_select_query', {
    system: 'ep1',
    sql: "SELECT MATNR FROM MAST WHERE WERKS = '1000' ORDER BY MATNR",
    max_rows: 3,
    offset: 3,
  })
  if (page1Text && page2Text) {
    const p1 = JSON.parse(page1Text)
    const p2 = JSON.parse(page2Text)
    console.log('分页：', p1.rowCount, 'truncated=', p1.truncated, 'nextOffset=', p1.nextOffset)
    if (p1.rowCount !== 3 || p1.truncated !== true || p1.nextOffset !== 3) {
      failures++
      console.log('✗ 分页元数据异常')
    }
    if (p2.rows[0]?.MATNR === p1.rows[0]?.MATNR) {
      failures++
      console.log('✗ offset 翻页后首行没有变化')
    }
  }

  const mats = await call('sap_run_select_query', {
    system: 'ep1',
    sql: "SELECT MATNR FROM MAST WHERE WERKS = '1000' ORDER BY MATNR",
    max_rows: 25,
  })
  if (mats) {
    const values = JSON.parse(mats).rows.map((r) => r.MATNR)
    const inResult = await call('sap_select_with_in', {
      system: 'ep1',
      sql: "SELECT MATNR, MAKTX FROM MAKT WHERE SPRAS = '1' AND MATNR IN ({IN})",
      values,
      max_rows: 100,
    })
    if (inResult) {
      const parsed = JSON.parse(inResult)
      console.log('IN 自动拆批：', parsed.batches, '批，', parsed.rowCount, '行')
      if (parsed.batches < 2 || parsed.rowCount === 0 || parsed.truncated) {
        failures++
        console.log('✗ IN 拆批结果异常')
      }
    }
  }

  const exportPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '.smoke-test-export.xlsx')
  const exported = await call('sap_export_xlsx', {
    sql: 'SELECT MANDT, MTEXT FROM T000',
    output_path: exportPath,
    headers: ['客户端', '名称'],
    max_rows: 3,
  })
  if (exported) {
    const parsed = JSON.parse(exported)
    const book = new ExcelJS.Workbook()
    await book.xlsx.readFile(exportPath)
    const sheet = book.getWorksheet(parsed.sheetName)
    console.log('导出 xlsx：', parsed.rowCount, '行，表头=', sheet.getRow(1).values.slice(1))
    if (!fs.existsSync(exportPath) || !sheet || parsed.rowCount !== 3 || sheet.getRow(1).getCell(1).value !== '客户端') {
      failures++
      console.log('✗ 导出的 xlsx 不完整')
    }
    fs.unlinkSync(exportPath)
  }

  const joined = await call('sap_join_queries', {
    system: 'ep1',
    left_sql: "SELECT MATNR, WERKS FROM MAST WHERE WERKS = '1000' AND MATNR IN ('01060200300','01060100108')",
    right_sql: "SELECT MATNR, WERKS FROM MAPL WHERE WERKS = '1000' AND MATNR IN ('01060200300','01060100108')",
    left_key: ['MATNR', 'WERKS'],
    right_key: ['MATNR', 'WERKS'],
    how: 'anti_left',
  })
  if (joined) {
    const parsed = JSON.parse(joined)
    console.log('本地 JOIN anti_left：', parsed.rowCount, '行，keys=', parsed.rows.map((r) => r.left?.MATNR))
    if (parsed.rowCount !== 1 || parsed.rows[0]?.left?.MATNR !== '01060200300' || parsed.rows[0]?.right !== null) {
      failures++
      console.log('✗ anti_left JOIN 结果异常')
    }
  }

  const aggregated = await call('sap_aggregate_query', {
    system: 'ep1',
    sql: "SELECT STLAN, MATNR FROM MAST WHERE WERKS = '1000' AND MATNR IN ('01060200652','01060300695')",
    group_by: ['STLAN'],
    aggregates: [{ op: 'count', as: 'n' }],
  })
  if (aggregated) {
    const parsed = JSON.parse(aggregated)
    console.log('本地聚合：', parsed.groupCount, '组，rows=', JSON.stringify(parsed.rows))
    if (parsed.groupCount !== 2 || parsed.rows.reduce((n, r) => n + r.n, 0) !== 4) {
      failures++
      console.log('✗ 聚合结果异常')
    }
  }

  const badQuery = await client.callTool({
    name: 'sap_run_select_query',
    arguments: { sql: "SELECT COUNT(*) FROM MAST WHERE WERKS = '1000'" },
  })
  const badText = textOf(badQuery)
  if (badQuery.isError && badText.includes('提示：')) {
    console.log('✓ SQL 方言错误带有可操作提示')
  } else {
    failures++
    console.log('✗ SQL 错误没有提示：', badText.slice(0, 200))
  }
} catch (error) {
  failures++
  console.log('✗ 冒烟测试异常：', error?.stack || error)
} finally {
  try {
    await client.close()
  } catch {}
  try {
    await server.close()
  } catch {}
}

console.log(failures ? `失败：${failures}` : '全部通过')
process.exitCode = failures ? 1 : 0
