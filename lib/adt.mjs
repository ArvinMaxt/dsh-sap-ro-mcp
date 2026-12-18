import { ADTClient } from 'abap-adt-api'
import { resolveSystem } from './setup.mjs'

const clients = new Map()

/**
 * 懒加载并按系统缓存 ADTClient。
 * 登录信息只保存在进程内存里，日志里绝不会打印密码。
 */
export async function getAdt(name) {
  const cfg = resolveSystem(name)
  const signature = JSON.stringify([cfg.url, cfg.username, cfg.password, cfg.client, cfg.language])
  const hit = clients.get(cfg.id)
  if (hit && hit.signature === signature) return hit

  const client = new ADTClient(cfg.url, cfg.username, cfg.password, cfg.client, cfg.language, {
    timeout: 120000,
  })
  await client.login()
  const entry = { client, cfg, signature }
  clients.set(cfg.id, entry)
  return entry
}

export function resetAdt(name) {
  if (name) clients.delete(String(name).toLowerCase())
  else clients.clear()
}

/** 只允许 /sap/bc/adt/ 下的 ADT 对象 URI，避免把客户端引到任意路径。 */
export function requireAdtUri(value, label = 'object_url') {
  if (typeof value !== 'string' || !value.startsWith('/sap/bc/adt/')) {
    throw new Error(`${label} 必须是以 /sap/bc/adt/ 开头的 ADT URI（可用 sap_search_objects 获取）`)
  }
  return value
}

/** 把对象结构里的相对 sourceUri（如 "source/main"）解析成绝对 ADT 路径。 */
export function resolveAdtUrl(objectUrl, sourceUri) {
  if (!sourceUri) throw new Error('对象结构中没有可用 sourceUri')
  if (sourceUri.startsWith('/sap/bc/adt/')) return sourceUri
  return new URL(sourceUri, 'http://sap.local' + objectUrl.replace(/\/+$/, '') + '/').pathname
}

/** 把 SDK 调用/ADT 异常转换成短小、可读的错误文本。 */
export function shortError(error) {
  const raw = error?.message ? String(error.message) : String(error)
  return raw.length > 2000 ? raw.slice(0, 2000) + ' …' : raw
}
