export const MAGPIE_SERVICE_ID = "magpie"
export const MAGPIE_SERVICE_NAME = "magpie"
export const DEFAULT_CONTEXT_WINDOW = 128000
// pi-ai exposes six non-off slots; off/none shares the remaining off slot.
const MAX_ENABLED_EFFORTS = 6
const EFFORT_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,31}$/

const clone = value => JSON.parse(JSON.stringify(value))
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const isOffEffort = value => value === "off" || value === "none"

function normalizeEfforts(value) {
  if (!Array.isArray(value)) return []
  const candidates = []
  for (const item of value) {
    const effort = typeof item === "string" ? item.trim() : ""
    if (!EFFORT_PATTERN.test(effort)) continue
    if (isOffEffort(effort) && candidates.some(isOffEffort)) continue
    if (!candidates.includes(effort)) candidates.push(effort)
  }
  const enabled = candidates.filter(effort => !isOffEffort(effort)).slice(0, MAX_ENABLED_EFFORTS)
  return candidates.filter(effort => isOffEffort(effort) || enabled.includes(effort))
}

function normalizeModel(raw) {
  if (!isObject(raw)) return null
  const id = typeof raw.id === "string" ? raw.id.trim() : ""
  if (!id || id.length > 512) return null
  const contextWindow = Number.isSafeInteger(raw.context) && raw.context > 0 ? raw.context : DEFAULT_CONTEXT_WINDOW
  const maxTokens = Number.isSafeInteger(raw.output) && raw.output > 0 ? raw.output : undefined
  const efforts = normalizeEfforts(raw.efforts)
  const model = {
    id,
    enabled: true,
    modelType: "chat",
    reasoning: efforts.length > 0,
    efforts,
    multimodal: raw.images === true,
    contextWindow,
  }
  if (typeof raw.name === "string" && raw.name.trim() && raw.name.trim() !== id) model.name = raw.name.trim()
  if (maxTokens) model.maxTokens = maxTokens
  return model
}

export function parseSelection(value) {
  if (!isObject(value)) return null
  const gateway = value.gateway
  if (!isObject(gateway)) return null
  const rawUrl = typeof gateway.url === "string" ? gateway.url.trim() : ""
  const apiKey = typeof gateway.key === "string" ? gateway.key.trim() : ""
  if (!rawUrl && !apiKey) return null
  if (!rawUrl || !apiKey) throw new Error("gateway 地址或密钥不完整")
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error("gateway 地址无效")
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) throw new Error("gateway 地址无效")
  const models = []
  const seen = new Set()
  for (const raw of Array.isArray(value.models) ? value.models : []) {
    const model = normalizeModel(raw)
    if (!model || seen.has(model.id)) continue
    seen.add(model.id)
    models.push(model)
  }
  return { endpoint: rawUrl.replace(/\/+$/, ""), apiKey, models }
}

export function validateState(value) {
  if (value === undefined || value === null) return null
  if (!isObject(value) || value.version !== 1 || typeof value.providerId !== "string" || typeof value.serviceId !== "string") {
    throw new Error("Mira 插件状态文件无效")
  }
  return clone(value)
}

function normalizeDocument(value) {
  const doc = value === undefined || value === null ? { version: 2, providers: [], bindings: {}, services: [] } : clone(value)
  if (!isObject(doc)) throw new Error("models.json 不是 JSON 对象")
  if (doc.version === undefined) doc.version = 2
  if (doc.providers === undefined) doc.providers = []
  if (!Array.isArray(doc.providers)) throw new Error("models.json 的 providers 不是数组")
  if (doc.services !== undefined && !Array.isArray(doc.services)) throw new Error("models.json 的 services 不是数组")
  if (doc.bindings !== undefined && !isObject(doc.bindings)) throw new Error("models.json 的 bindings 无效")
  return doc
}

export function applySelection(document, selection, state = null) {
  const doc = normalizeDocument(document)
  const previous = validateState(state)
  const previousProvider = previous?.providerId
    ? doc.providers.findIndex(item => isObject(item) && item.id === previous.providerId)
    : -1
  let providerIndex = previousProvider
  let existingProvider = providerIndex >= 0 ? doc.providers[providerIndex] : null
  if (!previous && !existingProvider) {
    providerIndex = doc.providers.findIndex(item => isObject(item) && item.slug === MAGPIE_SERVICE_ID)
    if (providerIndex < 0) providerIndex = doc.providers.findIndex(item => isObject(item) && item.id === MAGPIE_SERVICE_ID)
    existingProvider = providerIndex >= 0 ? doc.providers[providerIndex] : null
  }

  if (!Array.isArray(doc.services)) doc.services = []
  const existingServiceIndex = doc.services.findIndex(item => isObject(item) && item.id === MAGPIE_SERVICE_ID)
  const existingService = existingServiceIndex >= 0 ? doc.services[existingServiceIndex] : null

  const nextState = previous ?? {
    version: 1,
    providerId: existingProvider?.id || MAGPIE_SERVICE_ID,
    providerCreated: !existingProvider,
    providerIndex: existingProvider ? providerIndex : doc.providers.length,
    originalProvider: existingProvider ? clone(existingProvider) : null,
    serviceId: MAGPIE_SERVICE_ID,
    serviceExisted: Boolean(existingService),
    serviceIndex: existingService ? existingServiceIndex : doc.services.length,
    originalService: existingService ? clone(existingService) : null,
  }

  const id = existingProvider?.id || previous?.providerId || MAGPIE_SERVICE_ID
  const protocol = existingProvider?.protocol === "openai-responses" ? "openai-responses" : "openai-completions"
  const now = Date.now()
  const buildProvider = updatedAt => existingProvider
    ? {
        ...existingProvider,
        id,
        builtin: existingProvider.builtin ?? true,
        providerKey: existingProvider.providerKey || "custom",
        slug: existingProvider.slug || MAGPIE_SERVICE_ID,
        name: existingProvider.name || MAGPIE_SERVICE_NAME,
        endpoint: selection.endpoint,
        apiKey: selection.apiKey,
        apiKeys: Array.isArray(existingProvider.apiKeys) && existingProvider.apiKeys.length
          ? existingProvider.apiKeys.map(entry => isObject(entry) && entry.id === `${id}-default` ? { ...entry, value: selection.apiKey } : entry)
          : [{ id: `${id}-default`, label: "", value: selection.apiKey }],
        authMode: "api-key",
        protocol,
        models: selection.models.map(model => ({ ...model })),
        enabled: true,
        createdAt: Number.isFinite(existingProvider.createdAt) ? existingProvider.createdAt : now,
        updatedAt,
      }
    : {
        id,
        builtin: true,
        providerKey: "custom",
        slug: MAGPIE_SERVICE_ID,
        name: MAGPIE_SERVICE_NAME,
        endpoint: selection.endpoint,
        apiKey: selection.apiKey,
        apiKeys: [{ id: `${id}-default`, label: "", value: selection.apiKey }],
        authMode: "api-key",
        protocol,
        models: selection.models.map(model => ({ ...model })),
        enabled: true,
        createdAt: now,
        updatedAt,
      }
  let provider = buildProvider(existingProvider && Number.isFinite(existingProvider.updatedAt) ? existingProvider.updatedAt : now)

  const service = existingService
    ? {
        ...existingService,
        id: MAGPIE_SERVICE_ID,
        providerKey: existingService.providerKey || "custom",
        name: existingService.name || MAGPIE_SERVICE_NAME,
        logo: existingService.logo || "lobehub:magpie",
        endpoint: selection.endpoint,
        authMode: "api-key",
        protocol,
        hasInstances: true,
      }
    : {
        id: MAGPIE_SERVICE_ID,
        providerKey: "custom",
        name: MAGPIE_SERVICE_NAME,
        logo: "lobehub:magpie",
        endpoint: selection.endpoint,
        authMode: "api-key",
        protocol,
        hasInstances: true,
      }

  if (providerIndex >= 0) doc.providers[providerIndex] = provider
  else doc.providers.push(provider)
  if (existingServiceIndex >= 0) doc.services[existingServiceIndex] = service
  else doc.services.push(service)

  const changed = JSON.stringify(doc) !== JSON.stringify(document ?? {})
  if (changed && existingProvider) {
    provider = buildProvider(now)
    doc.providers[providerIndex] = provider
  }

  return {
    config: doc,
    state: nextState,
    changed,
  }
}

export function restoreSelection(document, state) {
  const doc = normalizeDocument(document)
  const saved = validateState(state)
  if (!saved) return { config: doc, changed: false }
  const before = JSON.stringify(doc)

  const index = doc.providers.findIndex(item => isObject(item) && item.id === saved.providerId)
  if (saved.providerCreated) {
    if (index >= 0) doc.providers.splice(index, 1)
  } else if (saved.originalProvider) {
    if (index >= 0) doc.providers[index] = clone(saved.originalProvider)
    else {
      const at = Number.isInteger(saved.providerIndex) ? Math.min(Math.max(saved.providerIndex, 0), doc.providers.length) : doc.providers.length
      doc.providers.splice(at, 0, clone(saved.originalProvider))
    }
  }

  if (!Array.isArray(doc.services) && saved.serviceExisted && saved.originalService) doc.services = []
  if (Array.isArray(doc.services)) {
    const serviceIndex = doc.services.findIndex(item => isObject(item) && item.id === saved.serviceId)
    if (saved.serviceExisted && saved.originalService) {
      if (serviceIndex >= 0) doc.services[serviceIndex] = clone(saved.originalService)
      else {
        const at = Number.isInteger(saved.serviceIndex) ? Math.min(Math.max(saved.serviceIndex, 0), doc.services.length) : doc.services.length
        doc.services.splice(at, 0, clone(saved.originalService))
      }
    } else if (serviceIndex >= 0) {
      const inUse = doc.providers.some(item => isObject(item) && (item.slug || item.providerKey) === saved.serviceId)
      if (!inUse) doc.services.splice(serviceIndex, 1)
      else doc.services[serviceIndex] = { ...doc.services[serviceIndex], hasInstances: true }
    }
  }

  return { config: doc, changed: JSON.stringify(doc) !== before }
}
