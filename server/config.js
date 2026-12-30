import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, DATA_ROOT } from './paths.js';

export const CONFIG_PATH = path.join(DATA_ROOT, 'config.json');

const DEFAULT_CONFIG = {
  host: '127.0.0.1',
  port: 18080,
  chatPort: 18081,
  embedPort: 18082,
  rerankPort: 18084,
  whisperPort: 18083,
  whisperModel: 'ggml-base.bin',
  whisperLang: 'auto',
  whisperThreads: 4,
  apiKey: '',
  backend: 'auto',
  gpuLayers: 99,
  chatModel: 'gemma-3-4b-persian-v0.i1-Q4_K_M.gguf',
  mmproj: '',
  extraModelDirs: [],
  modelMmproj: {},
  embedModel: 'nomic-embed-text-v1.5.Q5_K_M.gguf',
  rerankModel: 'bge-reranker-v2-m3-q4_k_m.gguf',
  rerankEnabled: true,
  toolsEnabled: true,
  toolMaxRounds: 2,
  temperature: 0.3,
  maxTokens: 2048,
  contextSize: 8192,
  chatIdleMinutes: 30,
  threads: 4,
  retentionDays: 0,
  maxDocChunks: 400,
  maxExtractChars: 2000000,
  maxUploadMb: 200,
  // Folder scanning reads arbitrary paths on the machine running the server,
  // so by default it is limited to administrators. An admin can opt in to
  // let regular users scan folders too.
  usersCanScanFolders: false,
  exportDir: 'exports',
  activeProvider: 'local',
  providers: [
    {
      id: 'lan-ollama',
      name: 'سرور شبکه (Ollama)',
      type: 'openai',
      baseUrl: 'http://192.168.1.50:11434/v1',
      chatModel: 'qwen2.5:14b',
      embedModel: 'nomic-embed-text',
      rerankModel: '',
    },
    {
      id: 'openai',
      name: 'OpenAI',
      type: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      chatModel: 'gpt-4o-mini',
      embedModel: 'text-embedding-3-small',
      rerankModel: '',
    },
    {
      id: 'anthropic',
      name: 'Anthropic (Claude)',
      type: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      chatModel: 'claude-3-5-haiku-latest',
      embedModel: '',
      rerankModel: '',
    },
  ],
  rag: {
    chunkTokens: 700,
    chunkOverlapTokens: 100,
    charsPerToken: 3.6,
    minScore: 0.3,
    rerankMinScore: 0.25,
    topK: 5,
    rerankTopK: 10,
    hybridSearch: true,
    hybridAlpha: 0.6,
    queryExpansion: true,
    metadataEnabled: true,
  },
};

// Returns the active provider object, or { id: 'local', type: 'local' } for local mode.
export function getActiveProvider() {
  const cfg = loadConfig();
  if (!cfg.activeProvider || cfg.activeProvider === 'local') {
    return { id: 'local', type: 'local', name: 'محلی (llama.cpp)' };
  }
  const list = Array.isArray(cfg.providers) ? cfg.providers : [];
  const provider = list.find((p) => p && p.id === cfg.activeProvider);
  if (!provider) return { id: 'local', type: 'local', name: 'محلی (llama.cpp)' };
  return provider;
}

export function getProvider(id) {
  const cfg = loadConfig();
  const list = Array.isArray(cfg.providers) ? cfg.providers : [];
  return list.find((p) => p && p.id === id) || null;
}

export function loadConfig() {
  let cfg = { ...DEFAULT_CONFIG };
  try {
    if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(path.join(APP_ROOT, 'config.json'))) {
      fs.copyFileSync(path.join(APP_ROOT, 'config.json'), CONFIG_PATH);
    }
    const fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    cfg = { ...DEFAULT_CONFIG, ...fileCfg };
    // Merge rag section deeply
    if (fileCfg.rag) {
      cfg.rag = { ...DEFAULT_CONFIG.rag, ...fileCfg.rag };
    }
  } catch {}
  if (process.env.GAPYAR_HOST) cfg.host = String(process.env.GAPYAR_HOST);
  const envPort = Number(process.env.GAPYAR_PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort < 65536) cfg.port = envPort;
  return cfg;
}

export function validateConfig(cfg) {
  const errors = [];
  const warnings = [];

  // Required fields
  if (!cfg.host) errors.push('host is required');
  if (!cfg.port || cfg.port < 1 || cfg.port > 65535) errors.push('port must be between 1 and 65535');
  if (!cfg.chatPort || cfg.chatPort < 1 || cfg.chatPort > 65535) errors.push('chatPort must be between 1 and 65535');
  if (!cfg.embedPort || cfg.embedPort < 1 || cfg.embedPort > 65535) errors.push('embedPort must be between 1 and 65535');

  // Backend validation
  if (!['auto', 'cpu', 'cuda', 'vulkan'].includes(cfg.backend)) {
    errors.push("backend must be one of: auto, cpu, cuda, vulkan");
  }

  // GPU layers
  if (cfg.gpuLayers < 0 || cfg.gpuLayers > 999) {
    errors.push('gpuLayers must be between 0 and 999');
  }

  // Temperature
  if (cfg.temperature < 0 || cfg.temperature > 2) {
    warnings.push('temperature should be between 0 and 2 for best results');
  }

  // Context size
  if (cfg.contextSize < 512 || cfg.contextSize > 131072) {
    errors.push('contextSize must be between 512 and 131072');
  }

  // RAG settings
  if (cfg.rag) {
    if (cfg.rag.chunkTokens < 100 || cfg.rag.chunkTokens > 5000) {
      warnings.push('chunkTokens should be between 100 and 5000');
    }
    if (cfg.rag.topK < 1 || cfg.rag.topK > 20) {
      warnings.push('topK should be between 1 and 20');
    }
    if (cfg.rag.rerankTopK < 1 || cfg.rag.rerankTopK > 50) {
      warnings.push('rerankTopK should be between 1 and 50');
    }
    if (cfg.rag.rerankEnabled && !cfg.rerankModel) {
      warnings.push('rerankEnabled is true but no rerankModel is configured');
    }
  }

  // Model paths check (warnings only, models may be in extra dirs)
  const modelsDir = path.join(APP_ROOT, 'models');
  const internalDir = path.join(APP_ROOT, 'runtime');
  const modelExists = (name) => fs.existsSync(path.join(modelsDir, name)) || fs.existsSync(path.join(internalDir, name));
  const modelLocation = (name) => fs.existsSync(path.join(modelsDir, name)) ? 'models/' : (fs.existsSync(path.join(internalDir, name)) ? 'runtime/' : 'not found');
  if (cfg.chatModel && !modelExists(cfg.chatModel)) {
    warnings.push(`chatModel '${cfg.chatModel}' not found in models/ or runtime/ directory`);
  }
  if (cfg.embedModel && !modelExists(cfg.embedModel)) {
    warnings.push(`embedModel '${cfg.embedModel}' not found in models/ or runtime/ directory`);
  }
  if (cfg.rerankModel && !modelExists(cfg.rerankModel)) {
    warnings.push(`rerankModel '${cfg.rerankModel}' not found in models/ or runtime/ directory (reranking will be skipped)`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function saveConfig(patch) {
  const cfg = { ...loadConfig(), ...patch };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  return cfg;
}

export function exportsDir() {
  const dir = loadConfig().exportDir || 'exports';
  const resolved = path.isAbsolute(dir) ? dir : path.join(DATA_ROOT, dir);
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}
