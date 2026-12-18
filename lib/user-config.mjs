/**
 * 用户级 SAP 账号配置的读写（Host 前端 API 使用）。
 *
 * 配置放在用户自己的 ~/.dsh/sap-ro-mcp/ 下，不随插件包分发。
 * - config.json：defaultSystem + systems（不含密码）
 * - secrets.json：按系统标识索引的密码
 */
import fs from 'node:fs'
import path from 'node:path'
import { configDirectory, passwordFromCredentials } from './setup.mjs'

export function configPaths() {
  const configPath = process.env.SAP_RO_CONFIG || path.join(configDirectory(), 'config.json')
  const secretsPath =
    process.env.SAP_RO_SECRETS || path.join(path.dirname(configPath), 'secrets.json')
  return { configPath, secretsPath }
}

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    throw new Error(`无法读取 ${file}: ${error.message}`)
  }
}

function writeJsonFile(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const text = JSON.stringify(value, null, 2) + '\n'
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode })
    fs.renameSync(tmp, file)
  } catch (error) {
    try {
      fs.unlinkSync(tmp)
    } catch {}
    // 某些 Windows 文件系统对已存在文件的 rename 有限制，退回到直接写。
    fs.writeFileSync(file, text, { encoding: 'utf8', mode })
  }
  try {
    fs.chmodSync(file, mode)
  } catch {}
}

function readStore() {
  const paths = configPaths()
  const config = readJsonFile(paths.configPath, { systems: {} })
  const secrets = readJsonFile(paths.secretsPath, {})
  config.systems = config.systems && typeof config.systems === 'object' ? config.systems : {}
  return { paths, config, secrets }
}

/** 给前端的视图：永远不包含密码，只报告是否已保存。 */
export function publicState() {
  const { paths, config, secrets } = readStore()
  const ids = Object.keys(config.systems)
  const defaultSystem =
    config.defaultSystem && config.systems[config.defaultSystem]
      ? config.defaultSystem
      : ids[0] || null
  return {
    defaultSystem,
    systems: ids.map((id) => {
      const s = config.systems[id] || {}
      return {
        id,
        url: s.url || '',
        client: String(s.client || ''),
        username: s.username || '',
        language: s.language || '',
        hasPassword: Boolean(secrets[id] || passwordFromCredentials(id)),
        allowedTools: Array.isArray(s.allowedTools) ? s.allowedTools : undefined,
        deniedTools: Array.isArray(s.deniedTools) ? s.deniedTools : undefined,
      }
    }),
    paths: { config: paths.configPath, secrets: paths.secretsPath },
  }
}

function cleanId(value) {
  const id = String(value || '').trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)) {
    throw new Error('系统标识只能用 1-32 位小写字母、数字、下划线或连字符，且以字母或数字开头')
  }
  return id
}

/** 新增或更新一个系统。password 为空字符串表示“保留已保存的密码”。 */
export function saveSystem(input) {
  const id = cleanId(input.id)
  const { paths, config, secrets } = readStore()
  const old = config.systems[id] || {}

  const url = String(input.url || old.url || '').trim()
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('SAP ADT 地址必须以 http:// 或 https:// 开头')
  }
  try {
    new URL(url)
  } catch {
    throw new Error('SAP ADT 地址格式无效')
  }
  const username = String(input.username ?? old.username ?? '').trim()
  if (!username) throw new Error('SAP 用户名不能为空')
  const client = String(input.client ?? old.client ?? '').trim()
  const language = String(input.language ?? old.language ?? 'zh').trim() || 'zh'

  const newPassword = typeof input.password === 'string' ? input.password : ''
  if (newPassword) secrets[id] = newPassword
  if (!secrets[id]) throw new Error('密码不能为空')

  const next = { ...old, url, client, username, language }
  for (const key of ['allowedTools', 'deniedTools']) {
    if (!Object.hasOwn(input, key)) continue
    if (input[key] === null) {
      delete next[key]
    } else if (Array.isArray(input[key])) {
      next[key] = [...new Set(input[key].map((v) => String(v).trim()).filter(Boolean))]
    }
  }
  config.systems[id] = next
  if (input.makeDefault === true || !config.defaultSystem || !config.systems[config.defaultSystem]) {
    config.defaultSystem = id
  }

  writeJsonFile(paths.configPath, config)
  writeJsonFile(paths.secretsPath, secrets)
  return publicState()
}

/** 删除一个系统以及它的密码。 */
export function deleteSystem(input) {
  const id = String(input.id || '').trim().toLowerCase()
  const { paths, config, secrets } = readStore()
  if (!config.systems[id]) throw new Error(`没有名为 ${id} 的已配置系统`)
  delete config.systems[id]
  delete secrets[id]
  if (config.defaultSystem === id || !config.systems[config.defaultSystem]) {
    config.defaultSystem = Object.keys(config.systems)[0] || ''
  }
  writeJsonFile(paths.configPath, config)
  writeJsonFile(paths.secretsPath, secrets)
  return publicState()
}

/** 在密码已写入 DSH 凭据存储后，把旧 secrets.json 中的副本删掉。 */
export function clearStoredSecret(id) {
  const key = String(id || '').trim().toLowerCase()
  const { paths, secrets } = readStore()
  if (Object.hasOwn(secrets, key)) {
    delete secrets[key]
    writeJsonFile(paths.secretsPath, secrets)
  }
  return publicState()
}
