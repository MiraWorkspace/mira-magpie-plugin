import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { agent, connect } from "../mira.agent.js"
import { applySelection, parseSelection, restoreSelection, validateState } from "../lib/mira-config.mjs"
import { miraFiles, readJsonFile, writeJsonAtomic } from "../lib/mira-files.mjs"

const selection = parseSelection({
  gateway: { url: "http://127.0.0.1:3425/v1/", key: "sample" },
  models: [
    { id: "deepseek/deepseek-chat", name: "DeepSeek Chat", context: 200000, output: 8192, images: true, efforts: ["low", "high"] },
    { id: "deepseek/deepseek-chat", name: "duplicate" },
    { id: "", name: "missing id" },
  ],
})

test("the agent descriptor and connect payload describe magpie's file", () => {
  assert.equal(agent.id, "mira")
  assert.equal(agent.name, "Mira")
  assert.equal(agent.dir, "~/.mira")
  assert.equal(agent.config, "~/.mira/.magpie-agent.json")
  assert.equal(agent.format, "json")
  assert.match(agent.icon, /^data:image\/png;base64,/)

  const output = connect({
    gateway: { url: "http://127.0.0.1:3425", v1: "http://127.0.0.1:3425/v1", key: "sample" },
    models: [
      { id: "one", name: "Model One", context: 200000, output: 8192, images: true, efforts: ["low"] },
      { id: "two", context: 0, output: 0, images: false, efforts: [] },
    ],
  })
  assert.deepEqual(output, {
    "gateway.url": "http://127.0.0.1:3425/v1",
    "gateway.key": "sample",
    models: [
      { id: "one", name: "Model One", context: 200000, output: 8192, images: true, efforts: ["low"] },
      { id: "two", context: 0, output: 0, images: false, efforts: [] },
    ],
  })
})

test("parseSelection validates the gateway and maps models for Mira", () => {
  assert.deepEqual(selection, {
    endpoint: "http://127.0.0.1:3425/v1",
    apiKey: "sample",
    models: [{
      id: "deepseek/deepseek-chat",
      name: "DeepSeek Chat",
      enabled: true,
      modelType: "chat",
      reasoning: true,
      efforts: ["low", "high"],
      multimodal: true,
      contextWindow: 200000,
      maxTokens: 8192,
    }],
  })
  assert.equal(parseSelection({ gateway: {} }), null)
  assert.equal(parseSelection({ gateway: { url: "", key: "" } }), null)
  assert.equal(parseSelection({}), null)
  assert.throws(() => parseSelection({ gateway: { url: "ftp://127.0.0.1/v1", key: "x" } }), /gateway 地址无效/)
  assert.throws(() => parseSelection({ gateway: { url: "http://127.0.0.1:3425/v1" } }), /不完整/)
})

test("normalizes efforts while preserving order and keeps empty declarations", () => {
  const parsed = parseSelection({
    gateway: { url: "http://127.0.0.1:3425/v1", key: "sample" },
    models: [
      {
        id: "dirty",
        efforts: [" high ", "off", "none", "HIGH", "", "low", " high ", "minimal", "medium", "xhigh", "max", "ultra", "custom_effort"],
      },
      { id: "plain", efforts: [] },
      { id: "unsupported", efforts: [42, "invalid value"] },
    ],
  })
  assert.deepEqual(parsed.models.map(model => ({ id: model.id, reasoning: model.reasoning, efforts: model.efforts })), [
    { id: "dirty", reasoning: true, efforts: ["high", "off", "low", "minimal", "medium", "xhigh", "max"] },
    { id: "plain", reasoning: false, efforts: [] },
    { id: "unsupported", reasoning: false, efforts: [] },
  ])
})

test("adds a dedicated provider and service and removes them on disconnect", () => {
  const original = {
    version: 2,
    providers: [{ id: "other", slug: "other", name: "Other", endpoint: "https://other.example/v1", models: [], enabled: true }],
    services: [{ id: "other", providerKey: "custom", name: "Other", endpoint: "https://other.example/v1", hasInstances: true }],
    bindings: { agentDefault: { providerId: "other", modelId: "m" } },
  }
  const applied = applySelection(original, selection, null)
  assert.equal(applied.changed, true)
  assert.equal(applied.config.providers.length, 2)
  assert.equal(applied.config.services.length, 2)
  assert.deepEqual(applied.config.providers[1], {
    id: "magpie",
    builtin: true,
    providerKey: "custom",
    slug: "magpie",
    name: "magpie",
    endpoint: "http://127.0.0.1:3425/v1",
    apiKey: "sample",
    apiKeys: [{ id: "magpie-default", label: "", value: "sample" }],
    authMode: "api-key",
    protocol: "openai-completions",
    models: selection.models,
    enabled: true,
    createdAt: applied.config.providers[1].createdAt,
    updatedAt: applied.config.providers[1].updatedAt,
  })
  assert.deepEqual(applied.config.services[1], {
    id: "magpie",
    providerKey: "custom",
    name: "magpie",
    logo: "lobehub:magpie",
    endpoint: "http://127.0.0.1:3425/v1",
    authMode: "api-key",
    protocol: "openai-completions",
    hasInstances: true,
  })
  assert.deepEqual(applied.state, {
    version: 1,
    providerId: "magpie",
    providerCreated: true,
    providerIndex: 1,
    originalProvider: null,
    serviceId: "magpie",
    serviceExisted: false,
    serviceIndex: 1,
    originalService: null,
  })
  assert.deepEqual(applySelection(original, selection, null).config.providers[0], original.providers[0])

  const restored = restoreSelection(applied.config, applied.state)
  assert.equal(restored.changed, true)
  assert.deepEqual(restored.config, original)
})

test("updates an existing magpie provider and restores its exact previous settings", () => {
  const originalProvider = {
    id: "uuid-magpie",
    builtin: true,
    providerKey: "custom",
    slug: "magpie",
    name: "magpie",
    endpoint: "http://127.0.0.1:3425/v1",
    apiKey: "old",
    apiKeys: [{ id: "old-key", label: "old", value: "old" }],
    authMode: "api-key",
    protocol: "openai-responses",
    models: [{ id: "old-model", enabled: true, reasoning: false, contextWindow: 128000 }],
    enabled: false,
    createdAt: 10,
    updatedAt: 20,
  }
  const originalService = {
    id: "magpie",
    providerKey: "custom",
    name: "My Magpie",
    logo: "lobehub:magpie",
    endpoint: "http://127.0.0.1:3425/v1",
    authMode: "api-key",
    protocol: "openai-responses",
    hasInstances: false,
  }
  const original = {
    version: 2,
    providers: [originalProvider],
    services: [originalService],
    bindings: { agentDefault: { providerId: "uuid-magpie", modelId: "old-model" } },
  }

  const first = applySelection(original, selection, null)
  assert.equal(first.changed, true)
  assert.equal(first.config.providers[0].id, "uuid-magpie")
  assert.equal(first.config.providers[0].protocol, "openai-responses")
  assert.equal(first.config.providers[0].name, "magpie")
  assert.equal(first.config.providers[0].enabled, true)
  assert.equal(first.config.providers[0].apiKey, "sample")
  assert.equal(first.config.services[0].name, "My Magpie")
  assert.equal(first.config.services[0].hasInstances, true)
  assert.deepEqual(first.state.originalProvider, originalProvider)
  assert.deepEqual(first.state.originalService, originalService)
  assert.equal(first.state.providerCreated, false)
  assert.equal(first.state.serviceExisted, true)

  const second = applySelection(first.config, selection, first.state)
  assert.equal(second.changed, false)
  assert.deepEqual(second.config, first.config)
  assert.deepEqual(second.state, first.state)

  const changed = applySelection(first.config, parseSelection({ gateway: { url: "http://127.0.0.1:3425/v1", key: "next" }, models: [{ id: "next-model", context: 64000 }] }), first.state)
  assert.equal(changed.changed, true)
  assert.equal(changed.config.providers[0].apiKey, "next")
  assert.deepEqual(changed.state.originalProvider, originalProvider)
  assert.deepEqual(changed.config.providers[0].models.map(model => [model.id, model.efforts]), [["next-model", []]])

  const restored = restoreSelection(changed.config, changed.state)
  assert.equal(restored.changed, true)
  assert.deepEqual(restored.config, original)
})

test("round-trips dynamic efforts through apply and restore", () => {
  const dynamic = parseSelection({
    gateway: { url: "http://127.0.0.1:3425/v1", key: "sample" },
    models: [
      { id: "reasoner", reasoning: true, efforts: ["none", "low", "xhigh", "max", "ultra"], context: 200000 },
      { id: "fixed", efforts: ["high"], context: 100000 },
    ],
  })
  const original = { version: 2, providers: [], services: [], bindings: {} }
  const applied = applySelection(original, dynamic, null)
  assert.deepEqual(applied.config.providers[0].models.map(model => [model.id, model.reasoning, model.efforts]), [
    ["reasoner", true, ["none", "low", "xhigh", "max", "ultra"]],
    ["fixed", true, ["high"]],
  ])
  assert.equal(applySelection(applied.config, dynamic, applied.state).changed, false)
  assert.deepEqual(restoreSelection(applied.config, applied.state).config, original)
})

test("keeps other providers added while connected and only removes the managed service", () => {
  const original = {
    version: 2,
    providers: [{ id: "other", slug: "other", endpoint: "https://other.example/v1", models: [] }],
    services: [{ id: "other", providerKey: "custom", name: "Other", endpoint: "https://other.example/v1", hasInstances: true }],
    bindings: {},
  }
  const applied = applySelection(original, selection, null)
  const withNew = structuredClone(applied.config)
  withNew.providers.push({ id: "user-new", slug: "user-new", endpoint: "https://user.example/v1", models: [] })
  withNew.services.push({ id: "user-new", providerKey: "custom", name: "User", endpoint: "https://user.example/v1", hasInstances: true })
  const restored = restoreSelection(withNew, applied.state)
  assert.deepEqual(restored.config.providers.map(item => item.id), ["other", "user-new"])
  assert.deepEqual(restored.config.services.map(item => item.id), ["other", "user-new"])
})

test("validates state and persists JSON atomically in a temp Mira home", () => {
  assert.equal(validateState(null), null)
  assert.throws(() => validateState({ version: 2 }), /状态文件无效/)
  assert.throws(() => applySelection({}, selection, { version: 1 }), /状态文件无效/)

  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mira-plugin-test-"))
  try {
    const files = miraFiles(home)
    assert.equal(files.root, path.join(home, ".mira"))
    assert.deepEqual(readJsonFile(files.config), { ok: false, missing: true })
    writeJsonAtomic(files.config, { version: 2, providers: [], bindings: {} })
    assert.deepEqual(readJsonFile(files.config).value, { version: 2, providers: [], bindings: {} })
    fs.writeFileSync(files.state, "{broken", "utf8")
    assert.equal(readJsonFile(files.state).ok, false)
    assert.equal(readJsonFile(files.state).missing, false)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
