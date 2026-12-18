import fs from "node:fs"
import { applySelection, parseSelection, restoreSelection, validateState } from "./lib/mira-config.mjs"
import { miraFiles, readJsonFile, writeJsonAtomic } from "./lib/mira-files.mjs"

const STARTED = Symbol.for("magpie.mira-agent.adapter.v1")
const POLL_MS = 2000

function start(input) {
  if (globalThis[STARTED]) return
  globalThis[STARTED] = true

  const log = (level, message) => {
    try {
      input?.client?.app?.log?.({ body: { service: "mira", level, message } })?.catch?.(() => {})
    } catch {
      // Logging must never take the host down.
    }
  }

  let lastMessage = ""
  const say = message => {
    if (message === lastMessage) return
    lastMessage = message
    log("info", message)
  }

  const tick = () => {
    const files = miraFiles()
    if (!fs.existsSync(files.root)) return

    const picked = readJsonFile(files.selection)
    if (!picked.ok && !picked.missing) return say(`无法读取 Mira 的 magpie 配置：${picked.error?.message ?? picked.error}`)
    let selection = null
    try {
      selection = picked.ok ? parseSelection(picked.value) : null
    } catch (error) {
      return say(`没有写入 Mira：${error?.message ?? error}`)
    }

    const stateFile = readJsonFile(files.state)
    if (!stateFile.ok && !stateFile.missing) return say(`无法读取 Mira 插件状态：${stateFile.error?.message ?? stateFile.error}`)
    let state = null
    try {
      state = validateState(stateFile.ok ? stateFile.value : null)
    } catch (error) {
      return say(`Mira 插件状态无效：${error?.message ?? error}`)
    }

    const current = readJsonFile(files.config)
    if (!current.ok && !current.missing) return say(`无法读取 Mira 的 models.json：${current.error?.message ?? current.error}`)

    if (!selection) {
      if (!state) return
      if (current.missing) {
        fs.rmSync(files.state, { force: true })
        return say("Mira 配置已不存在，已清理 magpie 的同步状态。")
      }
      const restored = restoreSelection(current.value, state)
      if (restored.changed) writeJsonAtomic(files.config, restored.config)
      fs.rmSync(files.state, { force: true })
      return say("已恢复 Mira 原来的模型设置。重开 Mira 后生效。")
    }

    let applied
    try {
      applied = applySelection(current.missing ? null : current.value, selection, state)
    } catch (error) {
      return say(`没有写入 Mira：${error?.message ?? error}`)
    }
    if (!state && current.ok) writeJsonAtomic(files.backup, current.value)
    if (JSON.stringify(applied.state) !== JSON.stringify(state)) writeJsonAtomic(files.state, applied.state)
    if (applied.changed || current.missing) writeJsonAtomic(files.config, applied.config)
    say(`已把 ${selection.models.length} 个模型写进 Mira。重开 Mira 后可在模型服务里看到 magpie。`)
  }

  const loop = () => {
    try {
      tick()
    } catch (error) {
      log("error", `mira: ${error?.message ?? error}`)
    }
  }

  loop()
  setInterval(loop, POLL_MS).unref?.()
}

export default async function miraAgent(input) {
  start(input)
  return {}
}
