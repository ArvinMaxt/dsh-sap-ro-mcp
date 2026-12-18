#!/usr/bin/env node
/**
 * dsh-sap-ro-mcp 的交互式 SAP 账号配置向导。
 *
 * 运行：node setup.mjs
 * 写入目录：~/.dsh/sap-ro-mcp（可用 SAP_RO_HOME 覆盖）
 *   - config.json   ：URL / client / username / language 等非机密配置
 *   - secrets.json  ：每个系统的密码（不会回显）
 *
 * 这是每个使用者自己的本地文件，不包含在可分享的插件包里。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'

const home = process.env.SAP_RO_HOME || path.join(os.homedir(), '.dsh', 'sap-ro-mcp')
const configPath = process.env.SAP_RO_CONFIG || path.join(home, 'config.json')
const secretsPath = process.env.SAP_RO_SECRETS || path.join(path.dirname(configPath), 'secrets.json')

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    throw error
  }
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

function hidden(prompt) {
  if (!process.stdin.isTTY) return rl.question(prompt)
  return new Promise((resolve) => {
    const stdin = process.stdin
    process.stdout.write(prompt)
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    let value = ''
    const cleanup = () => {
      stdin.removeListener('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
    }
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          cleanup()
          process.stdout.write('\n')
          resolve(value)
          return
        }
        if (ch === '\u0003') {
          cleanup()
          process.stdout.write('\n')
          process.exit(130)
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length) {
            value = value.slice(0, -1)
            process.stdout.write('\b \b')
          }
        } else if (ch >= ' ') {
          value += ch
          process.stdout.write('*')
        }
      }
    }
    stdin.on('data', onData)
  })
}

const ask = async (question, fallback = '') => {
  const tip = fallback ? `${question} [${fallback}]：` : `${question}：`
  const answer = (await rl.question(tip)).trim()
  return answer || fallback
}

const config = readJson(configPath, { defaultSystem: 'ed1', systems: {} })
const secrets = readJson(secretsPath, {})
config.systems ||= {}
console.log(`\nSAP读取工具配置向导\n配置目录：${home}\n`)

do {
  const existingId = config.defaultSystem || 'ed1'
  const id = (await ask('系统标识（字母数字，如 ed1）', existingId)).toLowerCase()
  const old = config.systems[id] || {}
  const url = await ask('SAP ADT 地址（如 https://host:44300）', old.url || '')
  if (!/^https?:\/\//i.test(url)) {
    console.error('  ✗ 地址必须以 http:// 或 https:// 开头')
    process.exit(1)
  }
  const client = await ask('客户端 Client（3 位，如 200）', old.client || '')
  const username = await ask('SAP 用户名', old.username || '')
  if (!username) {
    console.error('  ✗ 用户名不能为空')
    process.exit(1)
  }
  const language = await ask('语言（2 位代码，如 zh / en）', old.language || 'zh')
  const password = await hidden('SAP 密码（输入时不显示；直接回车保留已保存的密码）：')
  const finalPassword = password || secrets[id] || ''
  if (!finalPassword) {
    console.error('  ✗ 密码不能为空')
    process.exit(1)
  }

  config.systems[id] = { ...old, url, client, username, language }
  secrets[id] = finalPassword
  config.defaultSystem = id
  console.log(`  ✓ 已记录系统 ${id}\n`)
} while ((await ask('还要添加/修改其他系统吗？(y/N)', 'n')).toLowerCase() === 'y')

rl.close()
fs.mkdirSync(path.dirname(configPath), { recursive: true })
fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8')
fs.writeFileSync(secretsPath, JSON.stringify(secrets, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
try {
  fs.chmodSync(secretsPath, 0o600)
} catch {}

console.log('\n配置已保存：')
console.log('  ' + configPath)
console.log('  ' + secretsPath)
console.log('密码只保存在本地 secrets.json 中，不会发送到网络或写入日志。')
console.log('接下来直接使用 mcp__sap-ro__* 工具即可（配置在每次调用时重新读取，无需重启）。')
