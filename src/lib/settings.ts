import { useSyncExternalStore } from 'react'

export interface Preset {
  id: string
  name: string
  baseUrl: string
  keyUrl?: string
  keyHint?: string
  chat: string
  fast: string
  vision: string
  note?: string
}

/**
 * Any OpenAI-compatible endpoint works. These presets just pre-fill the base URL and sensible models;
 * use "Fetch models" in Settings to pick from what your key can access.
 */
export const PRESETS: Preset[] = [
  { id: 'openrouter', name: 'OpenRouter (any model)', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-…',
    chat: 'deepseek/deepseek-v4-pro', fast: 'deepseek/deepseek-v4-flash', vision: 'deepseek/deepseek-v4.1-flash',
    note: 'One key for DeepSeek, Qwen, Kimi, GLM, Llama, GPT, Claude, Gemini and hundreds more.' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys', keyHint: 'sk-…',
    chat: 'deepseek-chat', fast: 'deepseek-chat', vision: '', note: 'No vision model: image → LaTeX needs another provider.' },
  { id: 'qwen', name: 'Qwen (Alibaba DashScope)', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    chat: 'qwen-plus', fast: 'qwen-turbo', vision: 'qwen-vl-max', note: 'Mainland China accounts: https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { id: 'moonshot', name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.ai/v1', keyUrl: 'https://platform.moonshot.ai/console/api-keys',
    chat: 'kimi-latest', fast: 'kimi-latest', vision: 'kimi-latest', note: 'Mainland China accounts: https://api.moonshot.cn/v1' },
  { id: 'zhipu', name: 'GLM (Zhipu / Z.ai)', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    chat: 'glm-4.6', fast: 'glm-4-flash', vision: 'glm-4v-flash', note: 'International: https://api.z.ai/api/paas/v4' },
  { id: 'siliconflow', name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    chat: 'deepseek-ai/DeepSeek-V3', fast: 'Qwen/Qwen2.5-7B-Instruct', vision: 'Qwen/Qwen2.5-VL-72B-Instruct' },
  { id: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimax.io/v1', keyUrl: 'https://www.minimax.io/platform',
    chat: 'MiniMax-M2', fast: 'MiniMax-M2', vision: '' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…',
    chat: 'gpt-5.2', fast: 'gpt-5-mini', vision: 'gpt-5.2' },
  { id: 'anthropic', name: 'Anthropic (OpenAI-compatible)', baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://console.anthropic.com/settings/keys', keyHint: 'sk-ant-…',
    chat: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5', vision: 'claude-sonnet-5-5' },
  { id: 'gemini', name: 'Google Gemini (OpenAI-compatible)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey',
    chat: 'gemini-2.5-pro', fast: 'gemini-2.5-flash', vision: 'gemini-2.5-flash' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys', keyHint: 'gsk_…',
    chat: 'moonshotai/kimi-k2-instruct', fast: 'llama-3.1-8b-instant', vision: 'meta-llama/llama-4-scout-17b-16e-instruct' },
  { id: 'together', name: 'Together AI', baseUrl: 'https://api.together.xyz/v1', keyUrl: 'https://api.together.ai/settings/api-keys',
    chat: 'deepseek-ai/DeepSeek-V3', fast: 'Qwen/Qwen2.5-7B-Instruct-Turbo', vision: 'Qwen/Qwen2.5-VL-72B-Instruct' },
  { id: 'ollama', name: 'Ollama (local, no key)', baseUrl: 'http://localhost:11434/v1',
    chat: 'qwen3:14b', fast: 'qwen3:4b', vision: 'qwen2.5vl:7b', note: 'Runs fully offline. `ollama pull qwen3:14b` first.' },
  { id: 'lmstudio', name: 'LM Studio (local, no key)', baseUrl: 'http://localhost:1234/v1', chat: '', fast: '', vision: '' },
  { id: 'custom', name: 'Custom OpenAI-compatible', baseUrl: '', chat: '', fast: '', vision: '' },
]

/** Guess the provider from the shape of a pasted key. */
export function detectPreset(key: string): string | null {
  const k = key.trim()
  if (k.startsWith('sk-or-')) return 'openrouter'
  if (k.startsWith('sk-ant-')) return 'anthropic'
  if (k.startsWith('gsk_')) return 'groq'
  if (k.startsWith('AIza')) return 'gemini'
  if (k.startsWith('sk-proj-')) return 'openai'
  if (/^[0-9a-f]{32}\.[A-Za-z0-9]{16}$/.test(k)) return 'zhipu'
  return null
}

export interface Settings {
  preset: string
  baseUrl: string
  apiKey: string
  chatModel: string
  fastModel: string
  visionModel: string
  ghostText: boolean
  autoApply: boolean
  autoCompile: boolean
  userName: string
  userColor: string
  theme: 'light' | 'dark'
  temperature: number
}

const COLORS = ['#7c5cff', '#22a6ee', '#ef4f8f', '#f59e0b', '#10b981', '#e8590c', '#0ea5a4', '#a855f7']
const ANIMALS = ['Capybara', 'Axolotl', 'Pangolin', 'Quokka', 'Narwhal', 'Okapi', 'Tapir', 'Ibis', 'Lynx', 'Gecko']

const KEY = 'openprism.settings.v1'
const defaults = (): Settings => {
  const p = PRESETS[0]
  return {
    preset: p.id, baseUrl: p.baseUrl, apiKey: '', chatModel: p.chat, fastModel: p.fast, visionModel: p.vision,
    ghostText: false, autoApply: false, autoCompile: true,
    userName: 'Anonymous ' + ANIMALS[Math.floor(Math.random() * ANIMALS.length)],
    userColor: COLORS[Math.floor(Math.random() * COLORS.length)],
    theme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    temperature: 0.3,
  }
}

let current: Settings = (() => {
  try { return { ...defaults(), ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return defaults() }
})()
localStorage.setItem(KEY, JSON.stringify(current))
const listeners = new Set<() => void>()

export const getSettings = () => current
export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch }
  localStorage.setItem(KEY, JSON.stringify(current))
  listeners.forEach((l) => l())
}
export function useSettings(): Settings {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => current)
}

export const aiConfigured = (s: Settings, serverKey = false) =>
  !!s.chatModel && !!s.baseUrl && (!!s.apiKey || serverKey || /localhost|127\.0\.0\.1/.test(s.baseUrl))
