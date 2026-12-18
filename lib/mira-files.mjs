import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export function miraFiles(home = os.homedir()) {
  const root = path.join(home, ".mira")
  const configDir = path.join(root, "config")
  return {
    root,
    configDir,
    config: path.join(configDir, "models.json"),
    selection: path.join(root, ".magpie-agent.json"),
    state: path.join(root, ".magpie-agent.state.json"),
    backup: path.join(root, ".magpie-agent.backup.json"),
  }
}

export function readJsonFile(file) {
  let text
  try {
    text = fs.readFileSync(file, "utf8")
  } catch (error) {
    if (error?.code === "ENOENT") return { ok: false, missing: true }
    return { ok: false, missing: false, error }
  }
  try {
    return { ok: true, missing: false, value: JSON.parse(text) }
  } catch (error) {
    return { ok: false, missing: false, error }
  }
}

export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let mode = 0o600
  try {
    mode = fs.statSync(file).mode & 0o777
  } catch {
    // A new file keeps the private default.
  }
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode })
    fs.renameSync(temp, file)
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true })
    } catch {
      // Leave the original file untouched; the next poll retries.
    }
    throw error
  }
}
