/**
 * 右栏互斥：网页展示和 AI 对话共用同一个位置，永远只能亮一个。
 *
 * 这条测试守的是一个真实发生的 bug：检测跑完、报告落到 detail 时，
 * 那一处只打开了网页区，没关对话 —— 结果是右侧同时冒出网页和对话，
 * 顶栏两个开关一起高亮，用户既看不出现在在看什么，也关不干净。
 *
 * 断言只落在用户能看见的东西上：两个开关的 data-on / aria-pressed。
 * 不去断言实现里用了哪个函数 —— 那是手段，换写法不该让测试变红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT = join(root, 'lib', 'client.js')

/* ------------------------------------------------------ 最小 React 运行时 -- */

function createRuntime() {
  let instance = null
  const makeHooks = () => {
    let index = 0
    const store = instance.cells
    return {
      useState(initial) {
        const i = index++
        if (store.length <= i) store.push({ value: typeof initial === 'function' ? initial() : initial })
        const cell = store[i]
        return [cell.value, (next) => {
          const value = typeof next === 'function' ? next(cell.value) : next
          if (Object.is(value, cell.value)) return
          cell.value = value
          instance.dirty = true
        }]
      },
      useRef(initial) { const i = index++; if (store.length <= i) store.push({ current: initial }); return store[i] },
      useCallback(fn, deps) {
        const i = index++
        const cell = store[i]
        if (!cell) { store[i] = { fn, deps }; return fn }
        const same = Array.isArray(deps) && cell.deps && deps.length === cell.deps.length && deps.every((d, k) => Object.is(d, cell.deps[k]))
        if (!same) { cell.fn = fn; cell.deps = deps }
        return cell.fn
      },
      useMemo(fn) { return fn() },
      useEffect(fn, deps) {
        const i = index++
        const cell = store[i]
        const same = cell && Array.isArray(deps) && cell.deps && deps.length === cell.deps.length && deps.every((d, k) => Object.is(d, cell.deps[k]))
        if (same) return
        store[i] = { deps }
        instance.effects.push(fn)
      }
    }
  }
  const React = {
    createElement: (type, props, ...children) => ({
      $$el: true,
      type,
      props: props || {},
      children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false)
    }),
    useState: (...a) => instance.hooks.useState(...a),
    useRef: (...a) => instance.hooks.useRef(...a),
    useCallback: (...a) => instance.hooks.useCallback(...a),
    useMemo: (...a) => instance.hooks.useMemo(...a),
    useEffect: (...a) => instance.hooks.useEffect(...a),
    Fragment: 'fragment'
  }
  const render = (Component, props) => {
    if (!instance) instance = { cells: [], effects: [], dirty: false }
    for (let pass = 0; pass < 60; pass++) {
      instance.dirty = false
      instance.hooks = makeHooks()
      instance.tree = Component(props)
      const queued = instance.effects.slice()
      instance.effects = []
      for (const effect of queued) {
        try { effect() } catch { /* 异步拉取在测试环境会失败，忽略 */ }
      }
      if (!instance.dirty) break
    }
    return instance.tree
  }
  const settle = async (Component, props, rounds = 8) => {
    for (let i = 0; i < rounds; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      render(Component, props)
    }
    return instance.tree
  }
  return { React, render, settle }
}

function findAll(node, className) {
  const hits = []
  const walk = (el) => {
    if (!el || typeof el !== 'object') return
    if (Array.isArray(el)) { el.forEach(walk); return }
    if (el.props && typeof el.props.className === 'string' &&
        el.props.className.split(/\s+/).includes(className)) hits.push(el)
    ;(el.children || []).forEach(walk)
  }
  walk(node)
  return hits
}

/* ------------------------------------------------------------------ 装载 -- */

/**
 * 装面板，并给出「AI 刚跑完一条检测」的开关。
 *
 * 时序是这个 bug 的全部要害，所以测试必须能控制它：
 *   1. 挂载时 run 列表是空的（工作台刚打开，还没有检测）；
 *   2. 用户点开「AI 对话」，右栏交给对话；
 *   3. 这时 AI 在会话里跑完一次检测，运行记录里冒出一条新的。
 * 老代码在第 3 步只开网页区不关对话，于是两个开关一起亮。
 */
async function loadPanel() {
  const src = await readFile(CLIENT, 'utf8')
  const store = new Map()
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  }
  // 导览会盖一层遮罩，和这条断言无关，直接标成看过
  localStorage.setItem('uxw.tour.v1', JSON.stringify({ done: true }))

  const runtime = createRuntime()
  let exportsObject = null
  const window = {
    __ModuleLoader__: { load: ({ factory }) => { exportsObject = factory(require) } },
    localStorage
  }
  const require = (id) => {
    if (id === 'react') return runtime.React
    throw new Error(`unexpected require ${id}`)
  }

  // 运行记录的内容由测试随时改写：这就是「AI 刚跑完」这个信号的来源
  const state = { runs: [], pollBudget: 40 }
  const fakeGlobal = {
    localStorage,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail } },
    console
  }

  const sandbox = {
    window,
    document: {
      querySelector: () => null,
      createElement: () => ({ style: {}, dataset: {}, set textContent(v) {}, remove() {} }),
      head: { appendChild() {} }
    },
    globalThis: fakeGlobal,
    localStorage,
    fetch: async (url) => {
      const path = String(url)
      const json = (value) => ({ ok: true, json: async () => value })
      if (path.endsWith('/home')) return json({ path: '/tmp/uxw', available: true, adopted: true })
      if (path.endsWith('/instances')) return json({ instances: [] })
      if (path.endsWith('/health')) return json({ browser: 'chromium' })
      if (path.includes('/runs?limit=')) return json({ runs: state.runs })
      if (path.includes('run-detail')) {
        return json({ run: { id: 'run-1', url: 'http://127.0.0.1:5173/', startedAt: new Date().toISOString(), combinations: [], issues: [] } })
      }
      return json({})
    },
    // 面板里那条 2500ms 的运行记录轮询要真跑起来 —— 「AI 跑完一条记录」
    // 这个信号只能从它来，屏蔽掉就测不到这条路径了。但它是自我续命的：
    // 压缩成 0ms 会变成无限链，所以给一个预算，跑够次数就停。
    // 短延迟（面板里 320ms 那类）不受影响，照常执行。
    setTimeout: (fn, delay) => {
      if (delay >= 2000) {
        if (state.pollBudget <= 0) return { unref() {} }
        state.pollBudget -= 1
        const id = setTimeout(fn, 0)
        id.unref?.()
        return id
      }
      const id = setTimeout(fn, 0)
      id.unref?.()
      return id
    },
    clearTimeout: (id) => clearTimeout(id),
    requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); id.unref?.(); return id },
    cancelAnimationFrame: (id) => clearTimeout(id),
    console
  }

  const fn = new Function('window', 'document', 'globalThis', 'localStorage', 'fetch', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'require', 'console', src)
  let Panel = null
  const ctx = {
    locale: { register: () => {}, bind: () => (key) => key },
    desktopWorkbenches: { register: (_meta, component) => { Panel = component } },
    effect: (run) => run()
  }
  fn(sandbox.window, sandbox.document, sandbox.globalThis, sandbox.localStorage, sandbox.fetch,
    sandbox.setTimeout, sandbox.clearTimeout, sandbox.requestAnimationFrame, sandbox.cancelAnimationFrame,
    require, sandbox.console)
  assert.ok(exportsObject && typeof exportsObject.apply === 'function', '模块应当导出 apply')
  exportsObject.apply(ctx)
  assert.ok(Panel, '应当拿到面板组件')

  runtime.render(Panel, {})
  const tree = await runtime.settle(Panel, {})
  return { tree, Panel, runtime, state }
}

/** 顶栏那两个开关到底亮着几个。 */
function litToggles(tree) {
  const toggles = findAll(tree, 'uxwToggle')
  const preview = toggles.find((el) => el.props['data-tour'] === 'preview-toggle')
  // 对话开关没有 data-tour，靠它绑定的 onClick 和预览开关不同来认（id 也行，
  // 但插图标的做法变了就会失效）。最稳的是标题里那句 chatHint。
  const chat = toggles.find((el) => el !== preview && typeof el.props.title === 'string' && /chat/i.test(el.props.title))
  return { preview, chat }
}

const isOn = (el) => el && el.props['data-on'] === true

/* ------------------------------------------------------------------ 断言 -- */

test('AI 跑完检测时，网页展示和 AI 对话不会同时高亮', async () => {
  const { tree, Panel, runtime, state } = await loadPanel()

  // 第 1 步：挂载后没有任何运行记录，对话默认收着
  const before = litToggles(tree)
  assert.ok(before.preview, '顶栏应当有网页展示开关')
  assert.ok(before.chat, '顶栏应当有 AI 对话开关')

  // 第 2 步：用户点开 AI 对话 —— 右栏交给对话，网页展示让位
  before.chat.props.onClick()
  const chatOpenTree = await runtime.settle(Panel, {})
  const afterChat = litToggles(chatOpenTree)
  assert.equal(isOn(afterChat.chat), true, '点了对话，对话开关应当亮')
  assert.equal(isOn(afterChat.preview), false, '对话开着时，网页展示不该还亮着')

  // 第 3 步：AI 在会话里跑完一次检测，运行记录里冒出一条新的
  state.runs = [{ id: 'run-1', url: 'http://127.0.0.1:5173/', startedAt: new Date().toISOString() }]
  const runDoneTree = await runtime.settle(Panel, {})

  // 这就是 bug 的现场：两个开关一起亮
  const after = litToggles(runDoneTree)
  assert.equal(
    isOn(after.preview) && isOn(after.chat),
    false,
    '网页展示和 AI 对话不能同时高亮 —— 右栏只有一个位置'
  )
  // 报告出来了，接管的应该是网页区
  assert.equal(isOn(after.preview), true, '检测跑完应当把网页展示打开')
  assert.equal(isOn(after.chat), false, '网页展示接管时，对话必须让位')
})

test('网页展示和 AI 对话在任何时刻最多亮一个', async () => {
  const { tree, Panel, runtime } = await loadPanel()

  // 来回切几轮，每一轮都检查：不许出现两个都亮
  let current = tree
  for (let round = 0; round < 4; round++) {
    const { chat } = litToggles(current)
    chat.props.onClick()
    current = await runtime.settle(Panel, {})
    const lit = litToggles(current)
    assert.equal(
      isOn(lit.preview) && isOn(lit.chat),
      false,
      `第 ${round + 1} 轮切换后两个开关同时亮了`
    )
  }
})

test('收起对话后，网页展示能重新亮起来', async () => {
  const { tree, Panel, runtime } = await loadPanel()

  // 开对话 → 再点一次收起。收起是「谁都不占」，
  // 不该顺手把网页也点亮 —— 那是用户没要求的动作。
  const { chat } = litToggles(tree)
  chat.props.onClick()
  let current = await runtime.settle(Panel, {})
  litToggles(current).chat.props.onClick()
  current = await runtime.settle(Panel, {})
  const lit = litToggles(current)
  assert.equal(isOn(lit.chat), false, '再点一次应当收起对话')
  assert.equal(isOn(lit.preview) && isOn(lit.chat), false, '收起后仍不能两个都亮')
})