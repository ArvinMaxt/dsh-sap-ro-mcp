import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'

/** 插件的源码目录（用于定位自带的示例文件）。 */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 每个用户的 SAP 配置目录，默认是 ~/.dsh/sap-ro-mcp。
 * 可通过 SAP_RO_HOME 覆盖（Host 插件会把它设成 DSH home 下的目录）。
 */
export function configDirectory() {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return process.env.SAP_RO_HOME || path.join(dshHome, 'sap-ro-mcp')
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT' && fallback !== undefined) return fallback
    throw new Error(`无法读取 ${file}: ${error.message}`)
  }
}

/** DSH 凭据存储中的 ref 名称：SAP_RO_<SYSTEM>_PASSWORD。 */
export function credentialRefFor(id) {
  return `SAP_RO_${String(id).toUpperCase()}_PASSWORD`
}

/** DSH 本地凭据存储的默认路径（dsh-credentials-local）。 */
export function credentialFilePath() {
  if (process.env.SAP_RO_CREDENTIALS_FILE) return process.env.SAP_RO_CREDENTIALS_FILE
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(dshHome, '.credentials.yaml')
}

/** 从 DSH 的 .credentials.yaml 的 refs 段读取密码；失败时静默回退到别的来源。 */
export function passwordFromCredentials(id) {
  try {
    const doc = parseYaml(fs.readFileSync(credentialFilePath(), 'utf8'))
    const value = doc && doc.refs && doc.refs[credentialRefFor(id)]
    return typeof value === 'string' && value ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * 按系统的工具访问策略（可选，写在 config.json 的 systems.<id> 里）：
 *   "allowedTools": ["sap_search_objects", ...]  — 只允许这些工具；[] 表示一个也不允许
 *   "deniedTools":  ["sap_export_xlsx", ...]      — 在允许范围内再排除
 * 字段省略时不做限制。写工具的全名（sap_xxx）或带前缀的 mcp__sap-ro__sap_xxx 都可以。
 */
export function isToolAllowed(id, toolName) {
  const setup = loadSetup()
  const base = setup.systems[String(id).toLowerCase()]
  if (!base) return true
  const short = String(toolName).replace(/^mcp__sap-ro__/, '')
  const matches = (list, value) => {
    if (!Array.isArray(list)) return false
    return list.includes(value) || list.includes(`mcp__sap-ro__${value}`)
  }
  if (Array.isArray(base.deniedTools) && matches(base.deniedTools, short)) return false
  if (Array.isArray(base.allowedTools) && !matches(base.allowedTools, short)) return false
  return true
}

/** 每次调用都重新读取配置，这样修改账号后无需重启进程即可生效。 */
export function loadSetup() {
  const configPath = process.env.SAP_RO_CONFIG || path.join(configDirectory(), 'config.json')
  let config
  try {
    config = readJson(configPath)
  } catch (error) {
    if (error && /ENOENT/.test(String(error.message))) {
      throw new Error(
        `尚未配置 SAP 账号：找不到 ${configPath}。\n` +
          `请运行插件目录里的 setup.mjs（或复制 config.example.json 后手工编辑）。`,
      )
    }
    throw error
  }
  const secretsPath =
    process.env.SAP_RO_SECRETS || path.join(path.dirname(configPath), 'secrets.json')
  const secrets = readJson(secretsPath, {})
  if (!config.systems || Object.keys(config.systems).length === 0) {
    throw new Error(`配置文件 ${configPath} 中没有任何 systems 定义`)
  }
  return {
    configPath,
    secretsPath,
    defaultSystem: String(config.defaultSystem || Object.keys(config.systems)[0]).toLowerCase(),
    systems: config.systems,
    secrets,
  }
}

/**
 * 解析一个系统标识，并用环境变量覆盖 URL / 客户端 / 用户名 / 密码。
 * 环境变量：SAP_RO_<SYSTEM>_URL / _CLIENT / _USERNAME / _PASSWORD，
 * 或指向默认系统的 SAP_RO_PASSWORD。
 */
export function resolveSystem(name) {
  const setup = loadSetup()
  const id = String(name || setup.defaultSystem).toLowerCase()
  const base = setup.systems[id]
  if (!base) {
    throw new Error(
      `未知 SAP 系统 "${id}"。可选：${Object.keys(setup.systems).join(', ')}（在 ${setup.configPath} 中配置）`,
    )
  }

  const prefix = `SAP_RO_${id.toUpperCase()}_`
  const url = process.env[prefix + 'URL'] || base.url
  const client = String(process.env[prefix + 'CLIENT'] || base.client || '')
  const username = process.env[prefix + 'USERNAME'] || base.username
  const language = process.env[prefix + 'LANGUAGE'] || base.language || 'EN'
  const password =
    process.env[prefix + 'PASSWORD'] ||
    passwordFromCredentials(id) ||
    process.env.SAP_RO_PASSWORD ||
    setup.secrets[id]

  if (!url || !username) {
    throw new Error(`系统 "${id}" 缺少 url 或 username（检查 ${setup.configPath}）`)
  }
  if (!password) {
    throw new Error(
      `系统 "${id}" 没有密码：请设置环境变量 ${prefix}PASSWORD，或在 ${setup.secretsPath} 写入 { "${id}": "密码" }，` +
        `或在 DSH 凭据文件 ${credentialFilePath()} 的 refs 中添加 ${credentialRefFor(id)}；也可以重新运行 setup.mjs。`,
    )
  }

  return { id, url, client, username, language, password }
}

export function systemIds() {
  return Object.keys(loadSetup().systems)
}
