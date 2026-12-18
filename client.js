/**
 * dsh-sap-ro-mcp 的浏览器半侧：在「插件 → SAP读取工具 → 配置」里显示
 * SAP 账号配置页。通过同源的 /sap-ro-mcp/config 接口读写用户自己目录里的配置；
 * 密码只发送给本机 Host，不进入模型上下文或插件源码。
 */
window.__ModuleLoader__.load({
  id: 'dsh-sap-ro-mcp',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const zh = {
      summary: '管理 SAP 连接信息（13 个只读 ADT 工具）',
      title: 'SAP 连接配置',
      hint: '这里配置的地址、用户名和密码只保存在当前电脑的 ~/.dsh/sap-ro-mcp 目录中，不会随插件分享给其他人。',
      loading: '正在读取配置…',
      loadFailed: '读取配置失败：',
      retry: '重试',
      empty: '还没有配置 SAP 系统',
      add: '＋ 添加系统',
      systemId: '系统标识',
      systemIdHint: '小写字母、数字、下划线或连字符，例如 ed1',
      url: 'SAP ADT 地址',
      urlHint: '例如 https://sap-host:44300 或 http://sap-host:8000',
      client: '客户端 Client',
      username: 'SAP 用户名',
      language: '语言',
      languageHint: '如 zh、en',
      password: 'SAP 密码',
      passwordKeep: '已保存（留空不修改）',
      passwordNew: '请输入密码',
      makeDefault: '设为默认系统',
      policyTitle: '按系统工具权限（可选）',
      allowedTools: '允许的工具 allowedTools',
      deniedTools: '禁止的工具 deniedTools',
      allowedToolsHint: '逗号或换行分隔；留空 = 全部允许。例：sap_search_objects, sap_run_select_query',
      deniedToolsHint: '在允许范围内再排除；留空 = 不排除。例：sap_export_xlsx',
      policyNote: '工具名可写 sap_xxx 或 mcp__sap-ro__sap_xxx。保存后立即生效。',
      save: '保存',
      saving: '正在保存…',
      test: '测试连接',
      testing: '正在测试…',
      delete: '删除',
      deleting: '正在删除…',
      confirmDelete: '确定删除这个系统配置吗？',
      saved: '已保存',
      deleted: '已删除',
      testOk: '连接成功',
      testFail: '连接失败',
      failed: '操作失败：',
      saveFirst: '请先保存这个系统，再测试连接',
      defaultMark: '默认',
      configPath: '配置文件：',
      passwordSaved: '密码已保存，留空表示不修改',
      passwordNeeded: '这个系统还没有保存密码，请填写密码',
    }

    const en = {
      summary: 'Manage SAP connection settings (7 read-only ADT tools)',
      title: 'SAP connection settings',
      hint: 'The address, username and password are stored only in ~/.dsh/sap-ro-mcp on this computer. They are not shipped with the plugin.',
      loading: 'Loading configuration…',
      loadFailed: 'Could not load configuration: ',
      retry: 'Retry',
      empty: 'No SAP system is configured yet',
      add: '＋ Add system',
      systemId: 'System ID',
      systemIdHint: 'Lowercase letters, digits, underscore or hyphen, e.g. ed1',
      url: 'SAP ADT URL',
      urlHint: 'For example https://sap-host:44300 or http://sap-host:8000',
      client: 'Client',
      username: 'SAP username',
      language: 'Language',
      languageHint: 'e.g. zh, en',
      password: 'SAP password',
      passwordKeep: 'Saved (leave blank to keep)',
      passwordNew: 'Enter a password',
      makeDefault: 'Set as default system',
      policyTitle: 'Per-system tool policy (optional)',
      allowedTools: 'Allowed tools (allowedTools)',
      deniedTools: 'Denied tools (deniedTools)',
      allowedToolsHint: 'Comma or newline separated; blank = all allowed. Example: sap_search_objects, sap_run_select_query',
      deniedToolsHint: 'Subtracted from the allowed set; blank = no extra exclusion. Example: sap_export_xlsx',
      policyNote: 'Use sap_xxx or mcp__sap-ro__sap_xxx tool names. Takes effect after saving.',
      save: 'Save',
      saving: 'Saving…',
      test: 'Test connection',
      testing: 'Testing…',
      delete: 'Delete',
      deleting: 'Deleting…',
      confirmDelete: 'Delete this system configuration?',
      saved: 'Saved',
      deleted: 'Deleted',
      testOk: 'Connection succeeded',
      testFail: 'Connection failed',
      failed: 'Operation failed: ',
      saveFirst: 'Save this system before testing the connection',
      defaultMark: 'default',
      configPath: 'Config file: ',
      passwordSaved: 'A password is saved; leave blank to keep it',
      passwordNeeded: 'No password is saved for this system; enter one',
    }

    const styles = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px', lineHeight: 1.55 },
      heading: { margin: 0, fontSize: '16px', fontWeight: 600 },
      hint: { margin: '4px 0 0', opacity: 0.65, fontSize: '12px' },
      tabs: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
      tab: {
        cursor: 'pointer', border: '1px solid rgba(127,127,127,.35)', background: 'transparent',
        color: 'inherit', borderRadius: '999px', padding: '4px 11px', font: 'inherit', fontSize: '12px',
      },
      tabActive: { border: '1px solid #0a6ed1', background: 'rgba(10,110,209,.12)' },
      form: { display: 'flex', flexDirection: 'column', gap: '12px' },
      grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' },
      field: { display: 'flex', flexDirection: 'column', gap: '4px' },
      label: { fontWeight: 500 },
      small: { opacity: 0.6, fontSize: '11px' },
      input: {
        width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: '8px',
        border: '1px solid rgba(127,127,127,.4)', background: 'transparent', color: 'inherit',
        font: 'inherit', fontSize: '13px',
      },
      check: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' },
      actions: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
      primary: {
        cursor: 'pointer', border: 0, borderRadius: '8px', padding: '7px 16px',
        background: '#0a6ed1', color: '#fff', fontWeight: 600, font: 'inherit',
      },
      secondary: {
        cursor: 'pointer', border: '1px solid rgba(127,127,127,.4)', borderRadius: '8px',
        padding: '7px 14px', background: 'transparent', color: 'inherit', font: 'inherit',
      },
      danger: {
        cursor: 'pointer', border: '1px solid rgba(200,60,60,.45)', borderRadius: '8px',
        padding: '7px 14px', background: 'transparent', color: '#d33', font: 'inherit',
      },
      noticeOk: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(40,150,90,.12)' },
      noticeErr: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(210,60,60,.12)' },
      path: { margin: 0, fontSize: '11px', opacity: 0.55, overflowWrap: 'anywhere' },
      policy: { borderTop: '1px solid rgba(127,127,127,.25)', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' },
      textarea: { resize: 'vertical', minHeight: '56px' },
    }

    const API_URL = window.location.origin + '/sap-ro-mcp/config'

    async function api(payload) {
      const init = payload === undefined
        ? { method: 'GET', cache: 'no-store' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
      const response = await fetch(API_URL, init)
      let data = null
      try {
        data = await response.json()
      } catch {}
      if (!response.ok) {
        throw new Error((data && data.error) || ('HTTP ' + response.status))
      }
      return data
    }

    function parseToolList(text) {
      return Array.from(new Set(String(text || '').split(/[\s,，;；]+/).map(function (s) { return s.trim() }).filter(Boolean)))
    }

    function draftOf(system, defaultSystem) {
      return {
        id: system.id,
        url: system.url || '',
        client: system.client || '',
        username: system.username || '',
        language: system.language || 'zh',
        password: '',
        hasPassword: !!system.hasPassword,
        makeDefault: system.id === defaultSystem,
        allowedToolsText: Array.isArray(system.allowedTools) ? system.allowedTools.join(', ') : '',
        deniedToolsText: Array.isArray(system.deniedTools) ? system.deniedTools.join(', ') : '',
      }
    }

    function input(props) {
      return h('input', Object.assign({ style: styles.input }, props))
    }

    function SAPConfigForm(props) {
      const t = props.t
      const [state, setState] = useState(null)
      const [draft, setDraft] = useState(null)
      const [isNew, setIsNew] = useState(false)
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [loadError, setLoadError] = useState(null)

      async function refresh(selectId) {
        setLoadError(null)
        try {
          const s = await api()
          setState(s)
          if (!s.systems.length) {
            setDraft({ id: 'ed1', url: '', client: '', username: '', language: 'zh', password: '', hasPassword: false, makeDefault: true, allowedToolsText: '', deniedToolsText: '' })
            setIsNew(true)
          } else {
            const wanted = selectId && s.systems.some(function (x) { return x.id === selectId })
              ? selectId
              : (s.defaultSystem || s.systems[0].id)
            const chosen = s.systems.find(function (x) { return x.id === wanted })
            setDraft(draftOf(chosen, s.defaultSystem))
            setIsNew(false)
          }
        } catch (error) {
          setLoadError(error && error.message ? error.message : String(error))
        }
      }

      useEffect(function () { refresh() }, [])

      if (!state || !draft) {
        return h('div', { style: styles.wrap },
          h('p', { style: styles.hint }, t('loading')),
          loadError ? h('div', { style: styles.noticeErr, role: 'alert' },
            t('loadFailed') + loadError,
            ' ',
            h('button', { type: 'button', style: styles.secondary, onClick: function () { refresh() } }, t('retry')),
          ) : null,
        )
      }

      function selectSystem(sys) {
        setDraft(draftOf(sys, state.defaultSystem))
        setIsNew(false)
        setNotice(null)
      }

      function addSystem() {
        setDraft({ id: '', url: '', client: '', username: '', language: 'zh', password: '', hasPassword: false, makeDefault: state.systems.length === 0, allowedToolsText: '', deniedToolsText: '' })
        setIsNew(true)
        setNotice(null)
      }

      function fieldText(key) {
        return function (e) {
          const value = e.target.value
          setDraft(function (d) { const copy = Object.assign({}, d); copy[key] = value; return copy })
        }
      }

      async function save(e) {
        e.preventDefault()
        setBusy('save')
        setNotice(null)
        try {
          const payload = {
            action: 'save', id: draft.id, url: draft.url, client: draft.client,
            username: draft.username, language: draft.language, makeDefault: !!draft.makeDefault,
          }
          const allowedTools = parseToolList(draft.allowedToolsText)
          const deniedTools = parseToolList(draft.deniedToolsText)
          payload.allowedTools = allowedTools.length ? allowedTools : null
          payload.deniedTools = deniedTools.length ? deniedTools : null
          if (draft.password) payload.password = draft.password
          const result = await api(payload)
          setState(result.state)
          const savedId = draft.id.trim().toLowerCase()
          const chosen = result.state.systems.find(function (x) { return x.id === savedId })
          if (chosen) {
            setDraft(draftOf(chosen, result.state.defaultSystem))
            setIsNew(false)
          }
          setNotice({ kind: 'ok', text: t('saved') })
        } catch (error) {
          setNotice({ kind: 'error', text: t('failed') + (error && error.message ? error.message : String(error)) })
        } finally {
          setBusy(null)
        }
      }

      async function test() {
        if (isNew) {
          setNotice({ kind: 'error', text: t('saveFirst') })
          return
        }
        setBusy('test')
        setNotice(null)
        try {
          const result = await api({ action: 'test', id: draft.id })
          const info = result.info || {}
          const parts = [info.systemID, 'Client ' + info.client, info.userName].filter(Boolean)
          setNotice({ kind: 'ok', text: t('testOk') + '：' + parts.join(' / ') })
        } catch (error) {
          setNotice({ kind: 'error', text: t('testFail') + '：' + (error && error.message ? error.message : String(error)) })
        } finally {
          setBusy(null)
        }
      }

      async function remove() {
        if (isNew) return
        if (!window.confirm(t('confirmDelete'))) return
        setBusy('delete')
        setNotice(null)
        try {
          await api({ action: 'delete', id: draft.id })
          await refresh()
          setNotice({ kind: 'ok', text: t('deleted') })
        } catch (error) {
          setNotice({ kind: 'error', text: t('failed') + (error && error.message ? error.message : String(error)) })
        } finally {
          setBusy(null)
        }
      }

      const disabled = busy !== null
      const passwordHint = draft.hasPassword ? t('passwordSaved') : t('passwordNeeded')

      return h('div', { style: styles.wrap },
        h('div', null,
          h('h3', { style: styles.heading }, t('title')),
          h('p', { style: styles.hint }, t('hint')),
        ),
        h('div', { style: styles.tabs },
          state.systems.map(function (sys) {
            const active = !isNew && draft.id === sys.id
            return h('button', {
              key: sys.id, type: 'button', disabled: disabled,
              style: Object.assign({}, styles.tab, active ? styles.tabActive : {}),
              onClick: function () { selectSystem(sys) },
            }, sys.id + (sys.id === state.defaultSystem ? ' · ' + t('defaultMark') : ''))
          }),
          h('button', { type: 'button', style: styles.secondary, disabled: disabled, onClick: addSystem }, t('add')),
        ),
        notice ? h('div', {
          style: notice.kind === 'ok' ? styles.noticeOk : styles.noticeErr,
          role: notice.kind === 'ok' ? 'status' : 'alert',
        }, notice.text) : null,
        loadError ? h('div', { style: styles.noticeErr, role: 'alert' }, t('loadFailed') + loadError) : null,
        h('form', { style: styles.form, onSubmit: save },
          h('div', { style: styles.grid },
            h('label', { style: styles.field },
              h('span', { style: styles.label }, t('systemId')),
              input({ value: draft.id, onChange: fieldText('id'), disabled: disabled || !isNew, placeholder: 'ed1', spellCheck: false }),
              h('span', { style: styles.small }, t('systemIdHint')),
            ),
            h('label', { style: styles.field },
              h('span', { style: styles.label }, t('url')),
              input({ value: draft.url, onChange: fieldText('url'), disabled: disabled, placeholder: 'https://sap-host:44300', spellCheck: false }),
              h('span', { style: styles.small }, t('urlHint')),
            ),
            h('label', { style: styles.field },
              h('span', { style: styles.label }, t('client')),
              input({ value: draft.client, onChange: fieldText('client'), disabled: disabled, placeholder: '200', spellCheck: false }),
            ),
            h('label', { style: styles.field },
              h('span', { style: styles.label }, t('username')),
              input({ value: draft.username, onChange: fieldText('username'), disabled: disabled, autoComplete: 'off', spellCheck: false }),
            ),
            h('label', { style: styles.field },
              h('span', { style: styles.label }, t('language')),
              input({ value: draft.language, onChange: fieldText('language'), disabled: disabled, placeholder: 'zh', spellCheck: false }),
              h('span', { style: styles.small }, t('languageHint')),
            ),
            h('label', { style: styles.field },
              h('span', { style: styles.label }, t('password')),
              input({
                type: 'password', value: draft.password, onChange: fieldText('password'), disabled: disabled,
                autoComplete: 'new-password', placeholder: draft.hasPassword ? t('passwordKeep') : t('passwordNew'),
              }),
              h('span', { style: styles.small }, passwordHint),
            ),
          ),
          h('label', { style: styles.check },
            h('input', {
              type: 'checkbox', checked: !!draft.makeDefault, disabled: disabled,
              onChange: function (e) { const checked = e.target.checked; setDraft(function (d) { const c = Object.assign({}, d); c.makeDefault = checked; return c }) },
            }),
            t('makeDefault'),
          ),
          h('div', { style: styles.policy },
            h('span', { style: styles.label }, t('policyTitle')),
            h('div', { style: styles.grid },
              h('label', { style: styles.field },
                h('span', { style: styles.label }, t('allowedTools')),
                h('textarea', {
                  style: Object.assign({}, styles.input, styles.textarea),
                  value: draft.allowedToolsText, onChange: fieldText('allowedToolsText'), disabled: disabled,
                  rows: 2, placeholder: 'sap_search_objects, sap_run_select_query', spellCheck: false,
                }),
                h('span', { style: styles.small }, t('allowedToolsHint')),
              ),
              h('label', { style: styles.field },
                h('span', { style: styles.label }, t('deniedTools')),
                h('textarea', {
                  style: Object.assign({}, styles.input, styles.textarea),
                  value: draft.deniedToolsText, onChange: fieldText('deniedToolsText'), disabled: disabled,
                  rows: 2, placeholder: 'sap_export_xlsx', spellCheck: false,
                }),
                h('span', { style: styles.small }, t('deniedToolsHint')),
              ),
            ),
            h('span', { style: styles.small }, t('policyNote')),
          ),
          h('div', { style: styles.actions },
            h('button', { type: 'submit', style: styles.primary, disabled: disabled }, busy === 'save' ? t('saving') : t('save')),
            h('button', { type: 'button', style: styles.secondary, disabled: disabled, onClick: test }, busy === 'test' ? t('testing') : t('test')),
            !isNew ? h('button', { type: 'button', style: styles.danger, disabled: disabled, onClick: remove }, busy === 'delete' ? t('deleting') : t('delete')) : null,
          ),
        ),
        h('p', { style: styles.path }, t('configPath') + (state.paths && state.paths.config ? state.paths.config : '')),
      )
    }

    function SAPConfigPage(props) {
      if (props.view !== 'page') return h('span', null, props.t('summary'))
      return h(SAPConfigForm, { t: props.t })
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind('sapRoMcp')
        ctx.effect(function () {
          return ctx.locale.register('sapRoMcp', { zh: zh, en: en })
        })
        ctx.slots.inject('plugins.row.config', function () {
          return ctx.slots.register({
            name: 'plugins.row.config',
            key: 'dsh-sap-ro-mcp#sap-ro-mcp',
            locale: 'sapRoMcp',
          }, function (props) {
            return h(SAPConfigPage, { view: props.view, t: props.t || t })
          })
        })
      },
    }
  },
})
