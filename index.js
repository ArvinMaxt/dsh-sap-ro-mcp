import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getAdt, shortError } from './lib/adt.mjs'
import { credentialRefFor } from './lib/setup.mjs'
import { clearStoredSecret, deleteSystem, publicState, saveSystem } from './lib/user-config.mjs'

export const name = 'sap-ro-mcp'
export const inject = ['mcpManager', 'webServer', 'credentials']

const here = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_API = '/sap-ro-mcp/config'
const MAX_BODY_BYTES = 64 * 1024

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Length', Buffer.byteLength(body))
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

/**
 * 向 DSH 的 MCP 管理器动态注册只读 SAP 服务器（stdio），
 * 并注册给插件配置页用的同源 HTTP 接口（默认要求已登录的 DSH Peer）。
 */
export function apply(ctx) {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const env = {
    // DSH 桌面版宿主是 Electron；用 Node 模式启动同一可执行文件来跑 server.mjs。
    ELECTRON_RUN_AS_NODE: '1',
    // 每个用户自己的 SAP 配置目录（不随插件包分发）。
    SAP_RO_HOME: process.env.SAP_RO_HOME || path.join(dshHome, 'sap-ro-mcp'),
  }
  if (process.env.SAP_RO_CONFIG) env.SAP_RO_CONFIG = process.env.SAP_RO_CONFIG

  const dispose = ctx.mcpManager.register('sap-ro', {
    transport: 'stdio',
    command: process.execPath,
    args: [path.join(here, 'server.mjs')],
    cwd: here,
    env,
    startupTimeoutMs: 30000,
    toolCallTimeoutMs: 180000,
    failOnStartupError: false,
  })

  ctx.effect(() => dispose)

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: CONFIG_API,
      handler: async (req, res) => {
        try {
          if (req.method === 'GET') return sendJson(res, 200, publicState())
          if (req.method !== 'POST') {
            return sendJson(res, 405, { ok: false, error: 'Method not allowed' })
          }

          const body = await readJsonBody(req)
          switch (body.action) {
            case 'save': {
              saveSystem(body)
              if (body.password) {
                try {
                  await ctx.credentials.set(credentialRefFor(body.id), body.password)
                  clearStoredSecret(body.id)
                } catch {
                  // 凭据服务不可用时保留 saveSystem 写下的本地 secrets.json 作为后备。
                }
              }
              return sendJson(res, 200, { ok: true, state: publicState() })
            }
            case 'delete': {
              deleteSystem(body)
              try {
                await ctx.credentials.unset(credentialRefFor(body.id))
              } catch {}
              return sendJson(res, 200, { ok: true, state: publicState() })
            }
            case 'test': {
              const { client } = await getAdt(body.id)
              const info = await client.getSystemInformation()
              return sendJson(res, 200, { ok: true, info })
            }
            default:
              return sendJson(res, 400, { ok: false, error: '未知的 action' })
          }
        } catch (error) {
          if (!res.headersSent) sendJson(res, 400, { ok: false, error: shortError(error) })
          else {
            try {
              res.end()
            } catch {}
          }
        }
      },
    }),
  )
}
