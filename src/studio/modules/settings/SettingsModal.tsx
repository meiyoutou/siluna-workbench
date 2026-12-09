import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Key,
  Sliders,
  Palette,
  Database,
  Info,
  Check,
  ChevronDown,
  Plus,
  Trash2,
  Copy,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Upload,
  Link2,
  ClipboardPaste,
  Save,
  RotateCcw,
  Search,
  RefreshCw,
  Download,
  ShieldAlert,
  BookOpen,
  MessageSquare,
  Wallet,
} from 'lucide-react';
import { AppLogo } from '../../components/AppLogo';
import {
  APP_ICON_PRESETS,
  DEFAULT_APP_ICON_ID,
  addCustomAppIcon,
  compressCustomAppIconFile,
  getAppIconPreset,
  getCustomAppIcons,
  normalizeAppIconId,
  removeCustomAppIcon,
  syncAndroidLauncherIcon,
  type AppIconId,
  type CustomAppIconItem,
} from '../../../lib/appIcons';
import { flushTauriStorageStrict } from '../../../lib/tauriStorage';
import { BillingSettingsSection } from './BillingSettingsSection';
import { useCloseOnEscape } from '../../../hooks/useCloseOnEscape';
import { useGooeyTabIndicator, useScrollEdgeFade } from '../../../hooks/useMotionEffects';
import { invoke } from '@tauri-apps/api/core';
import { isAndroid, isIOS, isMobile, isNonWindowsDesktop, isTauri, openExternal } from '../../../lib/platform';
import { REPO_ISSUES_URL } from '../../../lib/repoLinks';
import { progressPercent } from '../../../lib/appUpdate';
import { useAppUpdateStore } from '../../../lib/appUpdateStore';
import { performUpdateCheck } from '../../../lib/updateService';
import { runAppUpdateDownload, runAppUpdateInstall } from '../../components/UpdateEntry';
import { testConnection } from '../../adapters/settings';
import { clearData, exportData, importData, useStore } from '../../../store';
import { STRUCTURED_PROMPT_DESCRIPTION, STRUCTURED_PROMPT_LABEL } from '../../promptGuideCopy';
import { trackDataTransfer } from '../../../lib/dataOperations';
import { changeSaveDirWithMigration, setSaveDirWithMigration } from '../../../components/settings/saveDirMigration';
import { getDefaultSaveDir, openDefaultSaveDir } from '../../../lib/saveFile';
import McpSettingsSection from '../../../components/settings/McpSettingsSection';
import StorageInfoSection from '../../../components/settings/StorageInfoSection';
import FontLicensesModal from '../../../components/settings/FontLicensesModal';
import { getCachedProxySetting, getProxySetting, setProxySetting, type ProxyMode } from '../../../lib/networkProxy';
import { normalizeBatchPromptConcurrency } from '../../../lib/batchPrompts';
import { setManualTaskConcurrency } from '../../../lib/manualTaskQueue';
import { requestBrowserNotificationPermission } from '../../../lib/browserNotification';
import {
  formatLightroomFileStem,
  LIGHTROOM_CONFLICT_OPTIONS,
  LIGHTROOM_PRESETS,
  LIGHTROOM_TEMPLATE_TOKENS,
  normalizeLightroomFileNaming,
  type LightroomConflictStrategy,
  type LightroomFileNamingSettings,
  type LightroomPresetId,
} from '../../../lib/lightroomFileNaming';
import { Menu as PopMenu } from '../../../ui';
import type { UiScale } from '../../../types';

export interface ApiProfile {
  id: string;
  name: string;
  providerType: 'openai' | 'azure' | 'comfy' | 'custom';
  apiUrl: string;
  apiKey: string;
  apiMode: 'images' | 'responses';
  models: string[];
  streaming: boolean;
  partialImages: number;
  timeoutSec: number;
}

export interface DiscoveredModel {
  id: string;
  isImageModel: boolean;
  recommended?: boolean;
  tag?: string;
}

const DEFAULT_API_PROFILES: ApiProfile[] = [
  {
    id: 'profile-official',
    name: '官方 OpenAI 直连',
    providerType: 'openai',
    apiUrl: 'https://api.openai.com/v1',
    apiKey: '',
    apiMode: 'images',
    models: ['gpt-image-2.5', 'dall-e-3'],
    streaming: true,
    partialImages: 2,
    timeoutSec: 120,
  },
];

const PROVIDER_LABELS: Record<ApiProfile['providerType'], string> = {
  openai: 'OpenAI 兼容接口',
  azure: 'Azure OpenAI',
  comfy: '本地 ComfyUI 引擎',
  custom: '自定义网关协议',
};

const PROVIDER_SHORT_LABELS: Record<ApiProfile['providerType'], string> = {
  openai: 'OpenAI',
  azure: 'Azure',
  comfy: '本地',
  custom: '自定义',
};

// 判断是否为画图模型
const isLikelyImageModel = (modelId: string): boolean => {
  const lower = modelId.toLowerCase();
  return /image|flux|dall|sd|stable-diffusion|midjourney|mj|ideogram|recraft|imagen|kling|kolors|wanx|seedream|jimeng|cogview|hunyuan|banana|nano|doubao|qwen-image|sora|omni|gemini-.*-image|gpt-4o/.test(lower);
};

// 极简统一黑白复选框控件（取代原生突兀蓝色方框）
const MonoCheckbox: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}> = ({ checked, onChange, label }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="inline-flex items-center gap-2 cursor-pointer group text-caption text-slate-700 dark:text-slate-300"
  >
    <span
      className={`w-4 h-4 rounded-md flex items-center justify-center border transition-colors ${
        checked
          ? 'bg-black border-black text-white dark:bg-white dark:border-white dark:text-black'
          : 'bg-white dark:bg-[#1a1d2a] border-black/20 dark:border-white/25 group-hover:border-black/50 dark:group-hover:border-white/50'
      }`}
    >
      {checked && <Check className="w-3 h-3 stroke-[2.8]" />}
    </span>
    <span>{label}</span>
  </button>
);

// 极简统一黑白开关（取代 iOS 蓝色滑块）
const MonoSwitch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
}> = ({ checked, onChange, label }) => (
  <button
    type="button"
    role={label ? 'switch' : undefined}
    aria-label={label}
    aria-checked={label ? checked : undefined}
    onClick={() => onChange(!checked)}
    className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer shrink-0 ${
      checked ? 'bg-black dark:bg-white' : 'bg-slate-300 dark:bg-zinc-700'
    }`}
  >
    <div
      className={`w-4 h-4 rounded-full bg-white dark:bg-black transition-transform absolute top-0.5 left-0.5 shadow-sm ${
        checked ? 'translate-x-5' : 'translate-x-0'
      }`}
    />
  </button>
);

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  wheelZoomDirect: boolean;
  onToggleWheelZoomDirect: (val: boolean) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onShowToast?: (msg: string) => void;
  initialTab?: SettingsTab;
  highlightModelConfigGuide?: boolean;
  highlightBillingGuide?: boolean;
  highlightConcurrencyGuide?: boolean;
}

type SettingsTab = 'api' | 'billing' | 'general' | 'appearance' | 'data' | 'about';

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  wheelZoomDirect,
  onToggleWheelZoomDirect,
  isDark,
  onToggleTheme,
  onShowToast,
  initialTab,
  highlightModelConfigGuide = false,
  highlightBillingGuide = false,
  highlightConcurrencyGuide = false,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab ?? 'api');
  const [apiConfigTourStep, setApiConfigTourStep] = useState<1 | 2 | 3 | null>(
    highlightModelConfigGuide ? 1 : null,
  );
  const [concurrencyTourStep, setConcurrencyTourStep] = useState<1 | 2 | null>(
    highlightConcurrencyGuide ? 1 : null,
  );
  const concurrencySectionRef = useRef<HTMLElement>(null);
  const concurrencyStep2Ref = useRef<HTMLDivElement>(null);
  const structuredPromptRef = useRef<HTMLDivElement>(null);
  const aiIntegrationRef = useRef<HTMLElement>(null);
  const settingsSectionRequest = useStore((state) => state.settingsSectionRequest);

  // 打开设置时若来自「查看」之类的外部跳转，切到请求的页签
  useEffect(() => {
    if (isOpen && initialTab) setActiveTab(initialTab);
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (!isOpen || !highlightModelConfigGuide) {
      setApiConfigTourStep(null);
      return;
    }
    setActiveTab('api');
    setApiConfigTourStep(1);
    const timer = window.setTimeout(() => {
      step1Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      apiUrlInputRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [highlightModelConfigGuide, isOpen]);

  useEffect(() => {
    if (!isOpen || !highlightBillingGuide) return;
    setActiveTab('billing');
  }, [highlightBillingGuide, isOpen]);

  useEffect(() => {
    if (!isOpen || !highlightConcurrencyGuide) {
      setConcurrencyTourStep(null);
      return;
    }
    setActiveTab('general');
    setConcurrencyTourStep(1);
    const timer = window.setTimeout(() => {
      concurrencySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [highlightConcurrencyGuide, isOpen]);

  // API Profiles State (Persisted to localStorage)
  const [profiles, setProfiles] = useState<ApiProfile[]>(() => {
    try {
      const saved = localStorage.getItem('siluna_api_profiles_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return DEFAULT_API_PROFILES;
  });

  const [activeProfileId, setActiveProfileId] = useState<string>(() => {
    try {
      return localStorage.getItem('siluna_active_profile_id_v2') || DEFAULT_API_PROFILES[0].id;
    } catch {
      return DEFAULT_API_PROFILES[0].id;
    }
  });

  const currentSavedProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];
  const [draft, setDraft] = useState<ApiProfile>(currentSavedProfile);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [isProfileDropdownOpen, setIsProfileDropdownOpen] = useState(false);
  const [profileContextMenu, setProfileContextMenu] = useState<{ x: number; y: number; profile: ApiProfile } | null>(null);
  const profileLongPressRef = useRef<{ timer: number | null; startX: number; startY: number; triggered: boolean }>({
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
  });
  const clearProfileLongPress = () => {
    if (profileLongPressRef.current.timer !== null) {
      window.clearTimeout(profileLongPressRef.current.timer);
      profileLongPressRef.current.timer = null;
    }
  };
  useEffect(() => () => clearProfileLongPress(), []);
  useEffect(() => {
    if (!profileContextMenu) return;
    const close = () => setProfileContextMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [profileContextMenu]);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showAdvancedApi, setShowAdvancedApi] = useState(false);
  const [isSaveDirEditorOpen, setIsSaveDirEditorOpen] = useState(false);
  const [saveDirInput, setSaveDirInput] = useState('');
  const [saveDirSaving, setSaveDirSaving] = useState(false);
  const [isLrTemplateEditorOpen, setIsLrTemplateEditorOpen] = useState(false);
  const [isLrPresetPickerOpen, setIsLrPresetPickerOpen] = useState(false);
  const [isLrEditorPresetOpen, setIsLrEditorPresetOpen] = useState(false);
  const [lrOpenTokenCategory, setLrOpenTokenCategory] = useState<'image' | 'sequence' | 'datetime' | 'metadata' | null>(null);
  const lrPresetSelectRef = useRef<HTMLButtonElement>(null);
  const lrEditorPresetSelectRef = useRef<HTMLButtonElement>(null);
  const lrTokenCategoryRefs = {
    image: useRef<HTMLButtonElement>(null),
    sequence: useRef<HTMLButtonElement>(null),
    datetime: useRef<HTMLButtonElement>(null),
    metadata: useRef<HTMLButtonElement>(null),
  };

  // Import modal
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  // Guided banner & save feedback
  const [relayImportHint, setRelayImportHint] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<'idle' | 'saved'>('idle');
  const [confirmCloseUnsaved, setConfirmCloseUnsaved] = useState(false);

  // Connection test & discovered models state
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ status: 'idle' | 'success' | 'error'; message: string }>({
    status: 'idle',
    message: '',
  });
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredModel[]>([]);
  const [showAllDiscovered, setShowAllDiscovered] = useState(false);
  const [modelSearchQuery, setModelSearchQuery] = useState('');
  const [showManualModelInput, setShowManualModelInput] = useState(false);
  const [manualModelInput, setManualModelInput] = useState('');

  // General tab states (精简版 + 更多设置折叠)
  const [defaultDownloadPath, setDefaultDownloadPath] = useState('');
  const [showMoreGeneral, setShowMoreGeneral] = useState(false);

  // 与正式设置共用的真实配置（以下派生值直接读写 store）
  const settings = useStore((state) => state.settings);
  const setSettings = useStore((state) => state.setSettings);
  const fileNaming = normalizeLightroomFileNaming(settings.fileNaming);
  const updateFileNaming = (patch: Partial<LightroomFileNamingSettings>) => {
    const next = normalizeLightroomFileNaming({ ...fileNaming, ...patch });
    setSettings({ fileNaming: next });
  };
  const lrPreviewStem = formatLightroomFileStem(fileNaming, {
    index: 0,
    timestamp: new Date(2026, 3, 12, 14, 30, 5),
    title: fileNaming.metaTitle || '月色山水',
    author: fileNaming.metaAuthor || 'Siluna',
    camera: fileNaming.metaCamera || 'ILCE-7RM5',
    iso: fileNaming.metaIso || 'ISO100',
    dimensions: '1024x1024',
    copyName: fileNaming.copyName || '副本',
  });
  const submitShortcut = settings.enterSubmit ? 'enter' : 'ctrl-enter';
  const setSubmitShortcut = (value: 'ctrl-enter' | 'enter') => setSettings({ enterSubmit: value === 'enter' });
  const uiScale = `${settings.uiScale ?? 100}%` as '100%' | '110%' | '125%' | '150%';
  const setUiScale = (value: '100%' | '110%' | '125%' | '150%') =>
    setSettings({ uiScale: Number(value.replace('%', '')) as UiScale });
  const concurrency = normalizeBatchPromptConcurrency(settings.batchPromptConcurrency);
  const [concurrencyInputText, setConcurrencyInputText] = useState(String(concurrency));
  useEffect(() => {
    setConcurrencyInputText(String(concurrency));
  }, [concurrency]);
  const setConcurrency = (value: number) => {
    const clamped = Math.max(1, Math.min(50, normalizeBatchPromptConcurrency(value)));
    setManualTaskConcurrency(clamped);
    setSettings({ batchPromptConcurrency: clamped, batchPromptConcurrencyLimited: true });
  };
  const concurrencyMode = settings.concurrencyMode === 'subtask' ? 'subtask' : 'multiple';
  const setConcurrencyMode = (mode: 'multiple' | 'subtask') => {
    setSettings({ concurrencyMode: mode });
  };
  const uiFontMode = settings.uiFont === 'system' ? 'system' : 'builtin';
  const setUiFontMode = (value: 'builtin' | 'system') => setSettings({ uiFont: value });
  const [networkProxy, setNetworkProxy] = useState<'system' | 'direct' | 'custom'>(
    getCachedProxySetting()?.mode === 'none'
      ? 'direct'
      : getCachedProxySetting()?.mode === 'custom'
      ? 'custom'
      : 'system',
  );
  const [customProxyUrl, setCustomProxyUrl] = useState<string>(getCachedProxySetting()?.url ?? '');

  // Data tab states
  const [storageVersion, setStorageVersion] = useState(0);
  const [showFontLicenses, setShowFontLicenses] = useState(false);
  const [exportIncludeConfig, setExportIncludeConfig] = useState(true);
  const [exportIncludeTasks, setExportIncludeTasks] = useState(true);
  const [importIncludeConfig, setImportIncludeConfig] = useState(true);
  const [importIncludeTasks, setImportIncludeTasks] = useState(true);
  const [clearIncludeConfig, setClearIncludeConfig] = useState(true);
  const [clearIncludeTasks, setClearIncludeTasks] = useState(true);

  // About tab states
  const appUpdate = useAppUpdateStore();
  const [updateCheckStatus, setUpdateCheckStatus] = useState<'idle' | 'checking' | 'latest' | 'available' | 'error'>('idle');
  const [updateCheckMessage, setUpdateCheckMessage] = useState('');
  const [showLicenseDetails, setShowLicenseDetails] = useState(false);

  // Local inline banner fallback
  const [localBannerMsg, setLocalBannerMsg] = useState<string | null>(null);

  // Refs
  const apiUrlInputRef = useRef<HTMLInputElement>(null);
  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const contentScrollRef = useRef<HTMLDivElement>(null);
  const step1Ref = useRef<HTMLDivElement>(null);
  const step2Ref = useRef<HTMLDivElement>(null);
  const step3Ref = useRef<HTMLDivElement>(null);
  const { scrollFadeRef: settingsTabScrollRef } = useScrollEdgeFade<HTMLDivElement>([isOpen, activeTab]);
  const settingsTabGooey = useGooeyTabIndicator<HTMLDivElement>(`${activeTab}:${isOpen}`, {
    activeSelector: '[data-active="true"]',
    size: 'md',
    variant: 'solid',
  });
  const setSettingsTabNodes = (node: HTMLDivElement | null) => {
    settingsTabScrollRef.current = node;
    settingsTabGooey.containerRef.current = node;
  };
  const shortcutGooey = useGooeyTabIndicator<HTMLDivElement>(`${submitShortcut}:${activeTab}:${isOpen}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'solid',
  });
  const fontModeGooey = useGooeyTabIndicator<HTMLDivElement>(`${uiFontMode}:${activeTab}:${isOpen}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'solid',
  });
  const scaleGooey = useGooeyTabIndicator<HTMLDivElement>(`${uiScale}:${activeTab}:${isOpen}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'solid',
  });

  useEffect(() => {
    if (!isOpen) return;
    const tabHost = settingsTabScrollRef.current;
    const activeBtn = tabHost?.querySelector<HTMLElement>('[data-active="true"]');
    activeBtn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const target = activeTab === 'general' && settingsSectionRequest
      ? settingsSectionRequest === 'structured-prompt' ? structuredPromptRef.current : aiIntegrationRef.current
      : null;
    if (target) {
      target.scrollIntoView({ block: settingsSectionRequest === 'ai-integration' ? 'start' : 'center', inline: 'nearest' });
      target.focus({ preventScroll: true });
    } else if (contentScrollRef.current) {
      contentScrollRef.current.scrollTop = 0;
    }
  }, [activeTab, isOpen, settingsTabScrollRef, settingsSectionRequest]);

  // Sync draft when switching saved profile
  useEffect(() => {
    if (!isCreatingNew) {
      const found = profiles.find((p) => p.id === activeProfileId) || profiles[0];
      if (found) setDraft(found);
    }
  }, [activeProfileId, profiles, isCreatingNew]);

  // Close profile dropdown on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsProfileDropdownOpen(false);
      }
    };
    if (isProfileDropdownOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isProfileDropdownOpen]);

  const reloadProfilesFromStorage = () => {
    try {
      const saved = localStorage.getItem('siluna_api_profiles_v2');
      const parsed = saved ? JSON.parse(saved) : null;
      const nextProfiles = Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_API_PROFILES;
      const nextActiveId =
        localStorage.getItem('siluna_active_profile_id_v2') || nextProfiles[0]?.id || DEFAULT_API_PROFILES[0].id;
      setProfiles(nextProfiles);
      setActiveProfileId(nextActiveId);
      setIsCreatingNew(false);
      const found = nextProfiles.find((p: ApiProfile) => p.id === nextActiveId) || nextProfiles[0];
      if (found) setDraft(found);
    } catch {
      // ignore
    }
  };

  // 导入/清空后让存储信息重新挂载，并同步刷新 API 配置状态
  const refreshStorageInfo = () => {
    setStorageVersion((value) => value + 1);
    reloadProfilesFromStorage();
  };

  useEffect(() => {
    if (!isOpen) return;
    reloadProfilesFromStorage();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !isTauri) return;
    getDefaultSaveDir()
      .then(setDefaultDownloadPath)
      .catch((err) => console.error('读取默认保存地址失败：', err));
  }, [isOpen]);

  const persistProfiles = (nextProfiles: ApiProfile[], nextActiveId: string) => {
    try {
      localStorage.setItem('siluna_api_profiles_v2', JSON.stringify(nextProfiles));
      localStorage.setItem('siluna_active_profile_id_v2', nextActiveId);
    } catch {
      // ignore
    }
  };

  // 代理设置存在本机数据库里，启动时已预读；未预读到就打开时补读一次
  useEffect(() => {
    if (!isOpen || !isTauri || getCachedProxySetting()) return;
    getProxySetting()
      .then((saved) => {
        setNetworkProxy(saved.mode === 'none' ? 'direct' : saved.mode === 'custom' ? 'custom' : 'system');
        setCustomProxyUrl(saved.url ?? '');
      })
      .catch((err) => console.error('读取代理设置失败：', err));
  }, [isOpen]);

  if (!isOpen) return null;

  const hasUnsavedChanges =
    activeTab === 'api' &&
    (isCreatingNew || JSON.stringify(draft) !== JSON.stringify(currentSavedProfile));

  const notifyUser = (msg: string) => {
    if (onShowToast) {
      onShowToast(msg);
    } else {
      setLocalBannerMsg(msg);
      setTimeout(() => setLocalBannerMsg(null), 2600);
    }
  };

  const handleCheckUpdate = async (notifyToast = false) => {
    if (!isTauri) {
      const msg = '当前环境不支持应用内更新';
      setUpdateCheckStatus('error');
      setUpdateCheckMessage(msg);
      if (notifyToast) useStore.getState().showToast(msg, 'info');
      return;
    }

    const store = useAppUpdateStore.getState();
    if (store.phase === 'downloading') {
      store.setDialogOpen(true);
      return;
    }

    setUpdateCheckStatus('checking');
    setUpdateCheckMessage('');
    store.dispatch({ type: 'check' });
    try {
      const result = await performUpdateCheck(invoke);
      useAppUpdateStore.getState().dispatch({ type: 'checked', info: result.info });
      if (result.phase === 'available' && result.info) {
        const msg = `发现新版本 v${result.info.version}，支持软件内直接下载与后台更新`;
        setUpdateCheckStatus('available');
        setUpdateCheckMessage(msg);
        useAppUpdateStore.getState().setDialogOpen(true);
        if (notifyToast) useStore.getState().showToast(msg, 'success');
        return;
      }
      const msg = `已是最新版本 v${__APP_VERSION__}`;
      setUpdateCheckStatus('latest');
      setUpdateCheckMessage(msg);
      if (notifyToast) useStore.getState().showToast(msg, 'info');
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      const msg = `检查失败：${errMsg}`;
      useAppUpdateStore.getState().dispatch({ type: 'error', message: errMsg });
      setUpdateCheckStatus('error');
      setUpdateCheckMessage(msg);
      if (notifyToast) useStore.getState().showToast(msg, 'error');
    }
  };

  const handleChangeDownloadDir = async () => {
    if (isMobile || isNonWindowsDesktop) {
      setSaveDirInput(defaultDownloadPath);
      setIsSaveDirEditorOpen(true);
      return;
    }
    try {
      const dir = await changeSaveDirWithMigration();
      if (dir) setDefaultDownloadPath(dir);
    } catch (err) {
      console.error('更改默认保存地址失败：', err);
      useStore.getState().showToast(typeof err === 'string' ? err : '更改默认保存地址失败', 'error');
    }
  };

  const handleSubmitCustomDownloadDir = async () => {
    const trimmed = saveDirInput.trim();
    if (!trimmed) {
      useStore.getState().showToast('请输入完整的保存目录路径', 'error');
      return;
    }
    setSaveDirSaving(true);
    try {
      const dir = await setSaveDirWithMigration(trimmed);
      if (dir) {
        setDefaultDownloadPath(dir);
        setIsSaveDirEditorOpen(false);
        useStore.getState().showToast('默认保存目录已更新', 'success');
      }
    } catch (err) {
      console.error('更改默认保存地址失败：', err);
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : '更改默认保存地址失败';
      useStore.getState().showToast(msg, 'error');
    } finally {
      setSaveDirSaving(false);
    }
  };

  const handleOpenDownloadDir = async () => {
    try {
      await openDefaultSaveDir();
    } catch (err) {
      console.error('打开默认保存地址失败：', err);
      useStore.getState().showToast(typeof err === 'string' ? err : '打开默认保存地址失败', 'error');
    }
  };

  const handleExportData = async () => {
    await trackDataTransfer(() => exportData({ exportConfig: exportIncludeConfig, exportTasks: exportIncludeTasks }));
  };

  const handleImportData = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    const imported = await importData(files, { importConfig: importIncludeConfig, importTasks: importIncludeTasks });
    if (imported) refreshStorageInfo();
  };

  const handleClearData = () => {
    useStore.getState().setConfirmDialog({
      title: '清空所选数据',
      message: '确定要清空所选的数据吗？此操作不可恢复。',
      tone: 'danger',
      action: async () => {
        await clearData({ clearConfig: clearIncludeConfig, clearTasks: clearIncludeTasks });
        refreshStorageInfo();
      },
    });
  };

  const handleRequestClose = () => {
    if (hasUnsavedChanges) {
      setConfirmCloseUnsaved(true);
      return;
    }
    setConfirmCloseUnsaved(false);
    onClose();
  };

  useCloseOnEscape(true, handleRequestClose);
  useCloseOnEscape(isImportModalOpen, () => setIsImportModalOpen(false));
  useCloseOnEscape(isProfileDropdownOpen, () => setIsProfileDropdownOpen(false));
  useCloseOnEscape(Boolean(profileContextMenu), () => setProfileContextMenu(null));
  useCloseOnEscape(isSaveDirEditorOpen, () => setIsSaveDirEditorOpen(false));
  useCloseOnEscape(isLrPresetPickerOpen, () => setIsLrPresetPickerOpen(false));
  useCloseOnEscape(isLrTemplateEditorOpen, () => setIsLrTemplateEditorOpen(false));

  const handleToggleFinishNotify = async () => {
    if (settings.taskCompletionNotification) {
      setSettings({ taskCompletionNotification: false });
      return;
    }
    const result = await requestBrowserNotificationPermission();
    if (result.ok) {
      setSettings({ taskCompletionNotification: true });
      notifyUser('任务通知已开启');
      return;
    }
    const reasonText: Record<string, string> = {
      unsupported: '当前环境不支持系统通知',
      insecure: '系统通知需要安全连接',
      denied: '系统通知已被拒绝，请在系统设置里允许',
      default: '未获得系统通知权限',
      error: '申请系统通知权限失败',
    };
    notifyUser(reasonText[result.reason] ?? '系统通知不可用');
  };

  const handleProxyChange = async (value: 'system' | 'direct' | 'custom') => {
    const saved = getCachedProxySetting();
    setNetworkProxy(value);
    if (value === 'custom') {
      const nextUrl = customProxyUrl.trim() || saved?.url?.trim() || '';
      if (!nextUrl) {
        notifyUser('请在下方输入自定义代理地址（如 http://127.0.0.1:7890）');
        return;
      }
      try {
        const applied = await setProxySetting({ mode: 'custom', url: nextUrl });
        setCustomProxyUrl(applied.url);
        notifyUser('自定义网络代理已启用');
      } catch (err) {
        console.error('保存代理设置失败：', err);
        notifyUser(typeof err === 'string' ? err : '保存代理设置失败');
      }
      return;
    }
    try {
      await setProxySetting({ mode: value === 'direct' ? 'none' : value, url: customProxyUrl.trim() || saved?.url || '' });
      notifyUser('网络代理已切换');
    } catch (err) {
      console.error('保存代理设置失败：', err);
      notifyUser(typeof err === 'string' ? err : '保存代理设置失败');
    }
  };

  const handleSaveCustomProxyUrl = async () => {
    const nextUrl = customProxyUrl.trim();
    if (!nextUrl) {
      notifyUser('请输入有效的代理地址（如 http://127.0.0.1:7890）');
      return;
    }
    try {
      const applied = await setProxySetting({ mode: 'custom', url: nextUrl });
      setCustomProxyUrl(applied.url);
      setNetworkProxy('custom');
      notifyUser('自定义代理地址已保存并生效');
    } catch (err) {
      console.error('保存代理设置失败：', err);
      notifyUser(typeof err === 'string' ? err : '保存代理设置失败');
    }
  };

  // Start Creating a New Blank API Profile
  const handleStartNewProfile = () => {
    const newId = `profile-${Date.now()}`;
    setIsCreatingNew(true);
    setIsProfileDropdownOpen(false);
    setRelayImportHint(null);
    setTestResult({ status: 'idle', message: '' });
    setDiscoveredModels([]);
    setSaveFeedback('idle');
    setConfirmCloseUnsaved(false);
    setDraft({
      id: newId,
      name: `新节点配置 ${profiles.length + 1}`,
      providerType: 'openai',
      apiUrl: '',
      apiKey: '',
      apiMode: 'images',
      models: [],
      streaming: false,
      partialImages: 1,
      timeoutSec: 120,
    });
  };

  // Save Draft
  const handleSaveProfile = (closeAfterSave = false) => {
    const cleanName = draft.name.trim() || '未命名 API 配置';
    const cleanUrl = draft.apiUrl.trim();
    if (!cleanUrl) {
      setTestResult({
        status: 'error',
        message: '第 1 步的 API 地址不能为空，请填写接口网址（如 https://api.xxx.com/v1）',
      });
      return;
    }

    const finalProfile: ApiProfile = {
      ...draft,
      name: cleanName,
      apiUrl: cleanUrl,
      apiKey: draft.apiKey.trim(),
      models: draft.models.length > 0 ? draft.models : ['gpt-image-2.5'],
    };

    const nextProfiles = isCreatingNew
      ? [...profiles, finalProfile]
      : profiles.map((p) => (p.id === finalProfile.id ? finalProfile : p));

    setProfiles(nextProfiles);
    setActiveProfileId(finalProfile.id);
    setDraft(finalProfile);
    setIsCreatingNew(false);
    setRelayImportHint(null);
    setConfirmCloseUnsaved(false);
    persistProfiles(nextProfiles, finalProfile.id);
    setSaveFeedback('saved');
    notifyUser(`已保存并启用「${finalProfile.name}」`);

    if (closeAfterSave) {
      onClose();
    } else {
      setTimeout(() => setSaveFeedback('idle'), 2500);
    }
  };

  const handleResetOrCancelNew = () => {
    setIsCreatingNew(false);
    setRelayImportHint(null);
    setTestResult({ status: 'idle', message: '' });
    setDiscoveredModels([]);
    setConfirmCloseUnsaved(false);
    setDraft(currentSavedProfile);
  };

  const handleSelectSavedProfile = (profileId: string) => {
    setIsCreatingNew(false);
    setRelayImportHint(null);
    setTestResult({ status: 'idle', message: '' });
    setDiscoveredModels([]);
    setConfirmCloseUnsaved(false);
    setActiveProfileId(profileId);
    setIsProfileDropdownOpen(false);
    persistProfiles(profiles, profileId);
    const chosen = profiles.find((p) => p.id === profileId);
    if (chosen) notifyUser(`已切换配置为「${chosen.name}」`);
  };

  const handleDeleteProfile = (e: React.MouseEvent, profileId: string) => {
    e.stopPropagation();
    if (profiles.length <= 1) {
      notifyUser('至少需要保留一套 API 配置');
      return;
    }
    const nextProfiles = profiles.filter((p) => p.id !== profileId);
    const nextActiveId = profileId === activeProfileId ? nextProfiles[0].id : activeProfileId;
    setProfiles(nextProfiles);
    setActiveProfileId(nextActiveId);
    persistProfiles(nextProfiles, nextActiveId);
    notifyUser('已删除该 API 配置');
  };

  const handleDuplicateProfile = (e: React.MouseEvent, profile: ApiProfile) => {
    e.stopPropagation();
    const copyId = `profile-${Date.now()}`;
    const copied: ApiProfile = {
      ...profile,
      id: copyId,
      name: `${profile.name} (副本)`,
    };
    const nextProfiles = [...profiles, copied];
    setProfiles(nextProfiles);
    setActiveProfileId(copyId);
    setIsCreatingNew(false);
    setIsProfileDropdownOpen(false);
    persistProfiles(nextProfiles, copyId);
    notifyUser(`已复制并切换至「${copied.name}」`);
  };

  // URL sanitization helper on blur
  const sanitizeUrl = (raw: string) => {
    let cleaned = raw.trim().replace(/\s+/g, '').replace(/\/+$/, '');
    cleaned = cleaned.replace(/\/(models|chat\/completions|images\/generations|images\/edits|responses)$/i, '');
    return cleaned;
  };

  // Test Connection & Fetch Available Models
  const handleTestAndFetchModels = async () => {
    const cleanUrl = sanitizeUrl(draft.apiUrl);
    const cleanKey = draft.apiKey.trim();

    if (cleanUrl !== draft.apiUrl || cleanKey !== draft.apiKey) {
      setDraft((prev) => ({ ...prev, apiUrl: cleanUrl, apiKey: cleanKey }));
    }

    if (!cleanUrl || (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://'))) {
      setTestResult({
        status: 'error',
        message: '第 1 步地址格式有误：请确保以 https:// 或 http:// 开头',
      });
      return;
    }

    if (draft.providerType !== 'comfy' && !cleanKey) {
      setTestResult({
        status: 'error',
        message: '尚未填写 API Key：请先在第 2 步粘贴 sk- 开头的密钥再测试',
      });
      apiKeyInputRef.current?.focus();
      return;
    }

    setIsTesting(true);
    setTestResult({ status: 'idle', message: '' });
    const startedAt = performance.now();

    try {
      const result = await testConnection(cleanUrl, cleanKey, {
        timeoutMs: 12000,
        profileId: draft.id,
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      if (!result.ok) {
        setDiscoveredModels([]);
        setTestResult({ status: 'error', message: result.error ?? '连接失败' });
        return;
      }
      if (result.normalizedUrl && result.normalizedUrl !== cleanUrl) {
        setDraft((prev) => ({ ...prev, apiUrl: result.normalizedUrl! }));
      }
      if (result.models.length === 0) {
        setDiscoveredModels([]);
        setTestResult({ status: 'error', message: '接口没有返回模型列表，请确认地址与密钥权限' });
        return;
      }
      const modelsResult: DiscoveredModel[] = result.models.map((id) => ({
        id,
        isImageModel: isLikelyImageModel(id),
        recommended: /gpt-image-2\.5|gpt-image-1|flux|dall-e-3|imagen|seedream/i.test(id),
      }));
      const imageCount = modelsResult.filter((m) => m.isImageModel).length;
      setDiscoveredModels(modelsResult);
      if (imageCount === 0 && modelsResult.length > 0) {
        setShowAllDiscovered(true);
      }
      setTestResult({
        status: 'success',
        message: `连接成功（${latencyMs}ms）· 返回 ${modelsResult.length} 个模型，其中 ${imageCount} 个画图模型`,
      });

      if (draft.models.length === 0) {
        const preferred = modelsResult.filter((m) => m.isImageModel && m.recommended);
        const fallbacks = modelsResult.filter((m) => m.isImageModel);
        const autoPicks = (preferred.length > 0 ? preferred : fallbacks.length > 0 ? fallbacks : modelsResult)
          .slice(0, 3)
          .map((m) => m.id);
        if (autoPicks.length > 0) setDraft((prev) => ({ ...prev, models: autoPicks }));
      }

      if (apiConfigTourStep === 2) {
        setApiConfigTourStep(3);
      }
      setTimeout(() => {
        step3Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 120);
    } finally {
      setIsTesting(false);
    }
  };

  // Toggle a model in draft.models
  const handleToggleModel = (modelId: string) => {
    const exists = draft.models.includes(modelId);
    if (exists) {
      setDraft({ ...draft, models: draft.models.filter((m) => m !== modelId) });
    } else {
      setDraft({ ...draft, models: [...draft.models, modelId] });
    }
  };

  // Select all visible image models from discovered pool
  const handleSelectAllImageModels = () => {
    const imageIds = discoveredModels.filter((m) => m.isImageModel).map((m) => m.id);
    const targetIds = imageIds.length > 0 ? imageIds : discoveredModels.map((m) => m.id);
    const merged = Array.from(new Set([...draft.models, ...targetIds]));
    setDraft({ ...draft, models: merged });
    notifyUser(`已一键加入 ${targetIds.length} 个可用画图模型`);
  };

  // Add manual fallback model ID
  const handleAddManualModel = () => {
    const cleaned = manualModelInput.trim();
    if (!cleaned) return;
    if (!draft.models.includes(cleaned)) {
      setDraft({ ...draft, models: [...draft.models, cleaned] });
    }
    setManualModelInput('');
    setShowManualModelInput(false);
  };

  // Paste API Key from Clipboard
  const handlePasteApiKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setDraft({ ...draft, apiKey: text.trim() });
        notifyUser('已从剪贴板粘贴密钥');
      }
    } catch {
      notifyUser('请在输入框内按 Ctrl+V / ⌘V 粘贴');
    }
  };

  // Parse Share URL or .ppconfig JSON
  const handleParseImportPayload = () => {
    const raw = importText.trim();
    setImportError(null);
    if (!raw) {
      setImportError('请先粘贴分享链接或配置码内容');
      return;
    }

    try {
      if (raw.includes('apiUrl=') || raw.includes('apiKey=')) {
        const queryString = raw.includes('?') ? raw.split('?')[1] : raw;
        const params = new URLSearchParams(queryString);
        const apiUrl = params.get('apiUrl') || '';
        const apiKey = params.get('apiKey') || '';
        const modelStr = params.get('model') || 'gpt-image-2.5';
        const apiMode = params.get('apiMode') === 'responses' ? 'responses' : 'images';
        const name = params.get('name') || '链接导入配置';
        const rawProviderType = params.get('providerType') || params.get('provider') || 'openai';
        const providerType: ApiProfile['providerType'] =
          rawProviderType === 'azure' || rawProviderType === 'comfy' || rawProviderType === 'custom'
            ? rawProviderType
            : 'openai';

        setIsCreatingNew(true);
        setDraft({
          id: `profile-${Date.now()}`,
          name,
          providerType,
          apiUrl,
          apiKey,
          apiMode,
          models: modelStr
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          streaming: false,
          partialImages: 1,
          timeoutSec: 120,
        });
        setIsImportModalOpen(false);
        setImportText('');
        setRelayImportHint('已从分享链接自动解析出配置！请确认后点击底部「保存新增配置」。');
        return;
      }

      const parsed = JSON.parse(raw);
      const firstProfile = Array.isArray(parsed.profiles) ? parsed.profiles[0] : parsed;
      if (firstProfile && (firstProfile.apiUrl || firstProfile.baseUrl || firstProfile.url)) {
        const rawModels = Array.isArray(firstProfile.models)
          ? firstProfile.models
          : String(firstProfile.models || firstProfile.model || 'gpt-image-2.5')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
        const rawProviderType = firstProfile.providerType || firstProfile.provider || 'openai';
        const providerType: ApiProfile['providerType'] =
          rawProviderType === 'azure' || rawProviderType === 'comfy' || rawProviderType === 'custom'
            ? rawProviderType
            : 'openai';

        setIsCreatingNew(true);
        setDraft({
          id: `profile-${Date.now()}`,
          name: firstProfile.name || '导入配置',
          providerType,
          apiUrl: firstProfile.apiUrl || firstProfile.baseUrl || firstProfile.url || '',
          apiKey: firstProfile.apiKey || '',
          apiMode: firstProfile.apiMode === 'responses' ? 'responses' : 'images',
          models: rawModels,
          streaming: Boolean(firstProfile.streaming),
          partialImages: Number(firstProfile.partialImages ?? 1),
          timeoutSec: 120,
        });
        setIsImportModalOpen(false);
        setImportText('');
        setRelayImportHint('已成功解析配置码！请核对密钥后点击底部「保存新增配置」。');
        return;
      }

      setImportError('未能识别格式：请粘贴包含 ?apiUrl= 的链接或有效的 JSON / .ppconfig 内容');
    } catch {
      setImportError('解析失败：内容不是有效的链接参数或 JSON 格式');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (typeof ev.target?.result === 'string') {
        setImportText(ev.target.result);
        setIsImportModalOpen(true);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCopyShareLink = () => {
    const params = new URLSearchParams({
      name: draft.name,
      providerType: draft.providerType,
      apiUrl: draft.apiUrl,
      apiMode: draft.apiMode,
      model: draft.models.join(','),
    });
    navigator.clipboard.writeText(`siluna://import?${params.toString()}`);
    notifyUser('已复制配置分享链接（已脱敏，不含 API Key）');
  };

  // Filtered discovered models for Step 3
  const [customAppIcons, setCustomAppIcons] = useState<CustomAppIconItem[]>(() => getCustomAppIcons());
  const customAppIconInputRef = useRef<HTMLInputElement | null>(null);
  const [autoRefreshLauncherIcon, setAutoRefreshLauncherIcon] = useState<boolean>(() => {
    try {
      return localStorage.getItem('siluna_auto_exit_refresh_icon') !== '0';
    } catch {
      return true;
    }
  });

  const handleToggleAutoRefreshLauncherIcon = () => {
    const next = !autoRefreshLauncherIcon;
    setAutoRefreshLauncherIcon(next);
    try {
      localStorage.setItem('siluna_auto_exit_refresh_icon', next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const handleSelectAppIcon = (nextIconId: AppIconId, forceExitRefresh = false, transparentBgOverride?: boolean) => {
    const transparentBg = transparentBgOverride ?? Boolean(settings.appIconTransparentBg);
    setSettings({ appIcon: nextIconId, appIconTransparentBg: transparentBg });
    try {
      localStorage.setItem('siluna_active_app_icon_v1', nextIconId);
    } catch {
      // ignore
    }
    const preset = getAppIconPreset(nextIconId);
    const shouldExit = forceExitRefresh || autoRefreshLauncherIcon;
    const hasNativeIconBridge =
      typeof window !== 'undefined' &&
      typeof (window as Window & { __SILUNA_ANDROID__?: { setAppIcon?: unknown } }).__SILUNA_ANDROID__?.setAppIcon === 'function';
    if (shouldExit && hasNativeIconBridge) {
      useStore.getState().showToast(`已切换为「${preset.name}」，正在退出并刷新桌面图标…`, 'success');
    }
    window.setTimeout(() => {
      void flushTauriStorageStrict()
        .catch(() => {})
        .finally(() => {
          void syncAndroidLauncherIcon(nextIconId, { exitAndRefresh: shouldExit, transparentBg });
        });
    }, 180);
  };

  const handleUploadCustomAppIcon = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      useStore.getState().showToast('请选择 PNG / JPG / SVG / WebP 等图片文件', 'error');
      return;
    }
    try {
      const { name, dataUrl } = await compressCustomAppIconFile(file);
      const created = addCustomAppIcon(name, dataUrl);
      setCustomAppIcons(getCustomAppIcons());
      handleSelectAppIcon(created.id);
      useStore.getState().showToast(`已上传并切换至自定义图标「${created.name}」`, 'success');
    } catch (err) {
      console.error(err);
      useStore.getState().showToast('上传自定义图标失败', 'error');
    }
  };

  const handleDeleteCustomAppIcon = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const next = removeCustomAppIcon(id);
    setCustomAppIcons(next);
    if (settings.appIcon === id) {
      handleSelectAppIcon(DEFAULT_APP_ICON_ID, false);
    }
    useStore.getState().showToast('已删除自定义软件图标', 'info');
  };

  const visibleDiscoveredModels = discoveredModels.filter((m) => {
    if (!showAllDiscovered && !m.isImageModel) return false;
    if (modelSearchQuery.trim() && !m.id.toLowerCase().includes(modelSearchQuery.toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <div
      onClick={handleRequestClose}
      className="fixed inset-0 z-50 bg-black/30 dark:bg-black/60 backdrop-blur-md flex items-center justify-center p-0 md:studio-modal-safe-inset select-none animate-in fade-in duration-150"
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onClick={(e) => e.stopPropagation()}
        className="siluna-present-sheet siluna-modal-spring w-full h-full max-w-full max-h-full rounded-none md:w-[820px] md:max-w-[96vw] md:h-[660px] md:max-h-full md:rounded-3xl flex flex-col border-0 md:border border-black/[0.08] dark:border-white/[0.08] shadow-2xl overflow-hidden text-slate-800 dark:text-slate-100 bg-[#fbfcfd] dark:bg-[#141620]"
      >
        {/* =========================================================================
            MODAL HEADER
            ========================================================================= */}
        <div className="studio-safe-top-mobile min-h-[54px] pb-2.5 md:pb-0 px-4 md:px-6 flex items-center justify-between border-b border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#161822] shrink-0">
          <div className="flex items-center gap-2.5">
            <h3 className="text-title font-bold text-slate-900 dark:text-white tracking-tight">
              设置
            </h3>
            {localBannerMsg && (
              <span className="text-caption text-emerald-700 dark:text-emerald-400 font-medium animate-in fade-in">
                · {localBannerMsg}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void handleCheckUpdate(true)}
              disabled={updateCheckStatus === 'checking'}
              title="点击快速检查版本更新"
              className="px-2 py-1 rounded-full text-caption font-mono text-slate-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-slate-700 dark:hover:text-slate-200 tabular-nums transition cursor-pointer disabled:opacity-60"
            >
              {updateCheckStatus === 'checking' ? '检查中…' : `v${__APP_VERSION__}`}
            </button>
            <button
              onClick={handleRequestClose}
              className="w-9 h-9 md:w-8 md:h-8 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
              title="关闭设置"
              aria-label="关闭设置"
            >
              <X className="w-4 h-4 stroke-[1.8]" />
            </button>
          </div>
        </div>

        {/* =========================================================================
            MODAL BODY: LEFT 5-TAB NAVIGATION + RIGHT CONTENT
            ========================================================================= */}
        <div className="flex flex-col md:flex-row flex-1 min-h-0 overflow-hidden">
          {/* Left Vertical Sub-Tabs on Desktop/Tablet, Horizontal Segmented Tabs on Phone */}
          <aside className="relative w-full md:w-[196px] shrink-0 px-3 py-2 md:p-3 border-b md:border-b-0 md:border-r border-black/[0.05] dark:border-white/[0.06] bg-white/85 dark:bg-[#11131b] flex flex-row md:flex-col justify-between overflow-hidden">
            <div
              ref={setSettingsTabNodes}
              {...settingsTabGooey.hostProps}
              className="siluna-gooey-host sidebar-scroll-hint flex md:flex-col items-center md:items-stretch gap-1 md:gap-0 overflow-x-auto md:overflow-x-hidden md:overflow-y-auto no-scrollbar text-caption w-full md:flex-1 md:min-h-0"
            >
              {settingsTabGooey.layer}
              <div className="hidden md:block px-2.5 pb-1 pt-0.5 text-micro font-semibold tracking-wider text-slate-400 dark:text-slate-500 select-none">
                生成与偏好
              </div>
              <div className="flex md:flex-col items-center md:items-stretch gap-1 md:space-y-1 shrink-0">
                {[
                  { id: 'api', label: 'API 配置', icon: Key },
                  { id: 'billing', label: '账单', icon: Wallet },
                  { id: 'general', label: '通用', icon: Sliders },
                  { id: 'appearance', label: '外观', icon: Palette },
                ].map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      data-gooey-item
                      data-active={isActive ? 'true' : undefined}
                      onClick={() => {
                        setConfirmCloseUnsaved(false);
                        setActiveTab(item.id as SettingsTab);
                      }}
                      className={`shrink-0 md:w-full h-9 md:h-9 px-3 md:px-3 rounded-xl flex items-center gap-2 md:gap-2.5 transition-all cursor-pointer text-left whitespace-nowrap ${
                        isActive
                          ? 'bg-black text-white font-semibold dark:bg-white dark:text-black shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <Icon className="w-4 h-4 stroke-[1.8] shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="hidden md:block my-3 border-t border-black/[0.05] dark:border-white/[0.06]" />
              <span className="md:hidden mx-0.5 h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/[0.1]" aria-hidden="true" />

              <div className="hidden md:block px-2.5 pb-1 pt-0.5 text-micro font-semibold tracking-wider text-slate-400 dark:text-slate-500 select-none">
                存储与备份
              </div>
              <div className="flex md:flex-col items-center md:items-stretch gap-1 md:space-y-1 shrink-0">
                {[
                  { id: 'data', label: '数据', icon: Database },
                ].map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      data-gooey-item
                      data-active={isActive ? 'true' : undefined}
                      onClick={() => {
                        setConfirmCloseUnsaved(false);
                        setActiveTab(item.id as SettingsTab);
                      }}
                      className={`shrink-0 md:w-full h-9 md:h-9 px-3 md:px-3 rounded-xl flex items-center gap-2 md:gap-2.5 transition-all cursor-pointer text-left whitespace-nowrap ${
                        isActive
                          ? 'bg-black text-white font-semibold dark:bg-white dark:text-black shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <Icon className="w-4 h-4 stroke-[1.8] shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <span className="md:hidden mx-0.5 h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/[0.1]" aria-hidden="true" />

              {/* Bottom fixed section on Desktop/Tablet, inline tail on Phone */}
              <div className="shrink-0 flex md:flex-col items-center md:items-stretch gap-1 md:gap-1.5 md:mt-auto md:pt-2.5 md:border-t md:border-black/[0.05] dark:md:border-white/[0.06]">
                <button
                  data-gooey-item
                  data-active={activeTab === 'about' ? 'true' : undefined}
                  onClick={() => {
                    setConfirmCloseUnsaved(false);
                    setActiveTab('about');
                  }}
                  className={`shrink-0 md:w-full h-9 md:h-9 px-3 md:px-3 rounded-xl flex items-center gap-2 md:gap-2.5 transition-all cursor-pointer text-left whitespace-nowrap ${
                    activeTab === 'about'
                      ? 'bg-black text-white font-semibold dark:bg-white dark:text-black shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <Info className="w-4 h-4 stroke-[1.8] shrink-0" />
                  <span className="truncate">关于</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCheckUpdate(true)}
                  disabled={updateCheckStatus === 'checking'}
                  className={`hidden md:flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition cursor-pointer disabled:opacity-60 ${
                    updateCheckStatus === 'available'
                      ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                      : 'bg-black/[0.03] hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] text-slate-700 dark:text-slate-200 border border-black/[0.05] dark:border-white/[0.06]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${updateCheckStatus === 'checking' ? 'animate-spin' : ''}`} />
                    <span className="text-caption font-semibold truncate">
                      {updateCheckStatus === 'checking'
                        ? '检查更新中…'
                        : updateCheckStatus === 'available'
                        ? '发现新版本'
                        : '版本升级'}
                    </span>
                  </span>
                  <span className="font-mono text-micro text-slate-500 dark:text-slate-400 shrink-0">
                    v{__APP_VERSION__}
                  </span>
                </button>
              </div>
            </div>
          </aside>

          {/* Right Content Stage */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#f3f4f8] dark:bg-[#0c0e14]">
            <div ref={contentScrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 md:p-6 space-y-5 studio-safe-bottom">
              {/* =====================================================================
                  TAB 1: API CONFIGURATION
                  ===================================================================== */}
              {activeTab === 'api' && (
                <div className="space-y-5">
                  {/* ZONE A: 已保存配置下拉 + 醒目新增入口 */}
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-body font-semibold text-slate-900 dark:text-white">
                          已保存的 API 配置
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsImportModalOpen(true)}
                        className="text-caption font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition cursor-pointer whitespace-nowrap"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>导入配置链接 / 文件</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-3">
                      {/* Custom Saved API Dropdown */}
                      <div className="relative flex-1 min-w-0" ref={dropdownRef}>
                        <button
                          type="button"
                          onClick={() => setIsProfileDropdownOpen(!isProfileDropdownOpen)}
                          className="w-full h-11 px-4 rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.1] hover:border-black/20 dark:hover:border-white/25 soft-card-shadow flex items-center justify-between gap-3 transition cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                isCreatingNew
                                  ? 'bg-amber-500'
                                  : currentSavedProfile.apiKey || currentSavedProfile.providerType === 'comfy'
                                  ? 'bg-emerald-500'
                                  : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                            />
                            <span className="text-body font-semibold text-slate-900 dark:text-white truncate">
                              {isCreatingNew ? `正在新建：${draft.name || '新配置'}` : currentSavedProfile.name}
                            </span>
                            <span className="text-caption text-slate-400 dark:text-slate-500 truncate hidden sm:inline">
                              · {PROVIDER_SHORT_LABELS[isCreatingNew ? draft.providerType : currentSavedProfile.providerType]} ·{' '}
                              {(isCreatingNew ? draft.models : currentSavedProfile.models).length} 个画图模型
                            </span>
                          </div>
                          <ChevronDown
                            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                              isProfileDropdownOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        {/* Dropdown Menu */}
                        {isProfileDropdownOpen && (
                          <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-2xl bg-white dark:bg-[#181b26] border border-black/[0.08] dark:border-white/[0.1] soft-float-shadow p-1.5 space-y-1 animate-in fade-in slide-in-from-top-1 duration-150">
                            <div className="px-3 py-1.5 text-caption font-medium text-slate-400 flex items-center justify-between">
                              <span>已保存配置（共 {profiles.length} 套）</span>
                              <span>点击切换 · 长按/右键管理</span>
                            </div>

                            <div className="max-h-56 overflow-y-auto space-y-1">
                              {profiles.map((p) => {
                                const isSelected = !isCreatingNew && p.id === activeProfileId;
                                return (
                                  <div
                                    key={p.id}
                                    data-profile-row={p.id}
                                    onPointerDown={(event) => {
                                      clearProfileLongPress();
                                      profileLongPressRef.current.triggered = false;
                                      if (event.pointerType !== 'touch') return;
                                      const { clientX, clientY } = event;
                                      profileLongPressRef.current.startX = clientX;
                                      profileLongPressRef.current.startY = clientY;
                                      profileLongPressRef.current.timer = window.setTimeout(() => {
                                        profileLongPressRef.current.timer = null;
                                        profileLongPressRef.current.triggered = true;
                                        setProfileContextMenu({ x: clientX, y: clientY, profile: p });
                                      }, 450);
                                    }}
                                    onPointerMove={(event) => {
                                      if (profileLongPressRef.current.timer === null) return;
                                      if (
                                        Math.hypot(
                                          event.clientX - profileLongPressRef.current.startX,
                                          event.clientY - profileLongPressRef.current.startY,
                                        ) > 8
                                      ) {
                                        clearProfileLongPress();
                                      }
                                    }}
                                    onPointerUp={clearProfileLongPress}
                                    onPointerCancel={clearProfileLongPress}
                                    onContextMenu={(event) => {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      clearProfileLongPress();
                                      setProfileContextMenu({ x: event.clientX, y: event.clientY, profile: p });
                                    }}
                                    onClick={() => {
                                      if (profileLongPressRef.current.triggered) {
                                        profileLongPressRef.current.triggered = false;
                                        return;
                                      }
                                      handleSelectSavedProfile(p.id);
                                    }}
                                    className={`group px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 cursor-pointer transition ${
                                      isSelected
                                        ? 'bg-black/[0.05] dark:bg-white/[0.08] text-slate-900 dark:text-white'
                                        : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04] text-slate-700 dark:text-slate-300'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-4 flex items-center justify-center shrink-0">
                                        {isSelected ? (
                                          <Check className="w-4 h-4 text-slate-900 dark:text-white stroke-[2.2]" />
                                        ) : (
                                          <span
                                            className={`w-1.5 h-1.5 rounded-full ${
                                              p.apiKey ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                                            }`}
                                          />
                                        )}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="text-caption font-semibold truncate">{p.name}</div>
                                        <div className="text-caption text-slate-400 truncate font-mono">
                                          {PROVIDER_SHORT_LABELS[p.providerType]} · {p.apiUrl || '未填地址'}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                                      <button
                                        onClick={(e) => handleDuplicateProfile(e, p)}
                                        className="w-7 h-7 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.1] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                        title="复制此配置"
                                      >
                                        <Copy className="w-3.5 h-3.5" />
                                      </button>
                                      {profiles.length > 1 && (
                                        <button
                                          onClick={(e) => handleDeleteProfile(e, p.id)}
                                          className="w-7 h-7 rounded-lg hover:bg-rose-500/10 flex items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                                          title="删除此配置"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            <div className="pt-1 border-t border-black/[0.05] dark:border-white/[0.06]">
                              <button
                                onClick={handleStartNewProfile}
                                className="w-full px-3 py-2 rounded-xl text-caption font-semibold text-slate-900 dark:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] flex items-center gap-2 transition cursor-pointer"
                              >
                                <Plus className="w-4 h-4" />
                                <span>新增空白 API 配置</span>
                              </button>
                            </div>
                          </div>
                        )}
                        {profileContextMenu && (
                          <div
                            className="fixed z-[9999] w-44 rounded-xl border border-black/10 bg-white/98 p-1 text-caption shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#1a1d28]/98"
                            style={{
                              left: Math.min(profileContextMenu.x, window.innerWidth - 185),
                              top: Math.min(profileContextMenu.y, window.innerHeight - 140),
                            }}
                            onPointerDown={(event) => event.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const id = profileContextMenu.profile.id;
                                setProfileContextMenu(null);
                                handleSelectSavedProfile(id);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>切换至此配置</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                const target = profileContextMenu.profile;
                                setProfileContextMenu(null);
                                handleDuplicateProfile(e, target);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>复制此配置</span>
                            </button>
                            {profiles.length > 1 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  const targetId = profileContextMenu.profile.id;
                                  setProfileContextMenu(null);
                                  handleDeleteProfile(e, targetId);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>删除此配置</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Prominent "+ 新增 API" Pill */}
                      <button
                        type="button"
                        onClick={handleStartNewProfile}
                        className="h-11 px-5 rounded-full bg-black text-white dark:bg-white dark:text-black font-semibold text-caption flex items-center gap-1.5 hover:opacity-90 active:scale-[0.98] transition cursor-pointer shadow-sm shrink-0 whitespace-nowrap"
                      >
                        <Plus className="w-4 h-4 stroke-[2.2]" />
                        <span>新增 API</span>
                      </button>
                    </div>

                    {/* New Mode Notice Strip */}
                    {isCreatingNew && (
                      <div className="px-4 py-2.5 rounded-xl bg-amber-500/[0.08] border border-amber-500/20 flex flex-wrap items-center justify-between gap-2 text-caption text-amber-800 dark:text-amber-300">
                        <span>
                          当前处于<strong>「新建配置模式」</strong>：填完下方 3 步后点击右下角保存即可。
                        </span>
                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={handleResetOrCancelNew}
                            className="text-caption font-semibold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                          >
                            取消新建
                          </button>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* 仅从「未配置生图模型」提醒入口点击进入时展示的高亮引导条 */}
                  {highlightModelConfigGuide && (
                    <div
                      data-model-config-highlight-banner
                      className="rounded-2xl border-2 border-amber-500/80 bg-amber-500/[0.1] dark:bg-amber-500/[0.14] px-4 py-3.5 shadow-sm space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-body font-bold text-amber-900 dark:text-amber-200">
                          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
                          <span>还未配置生图模型 · 请按下方分步窗口依次完成 3 步设置</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {[
                            { step: 1 as const, label: '1. 填接口地址' },
                            { step: 2 as const, label: '2. 填 Key 测试' },
                            { step: 3 as const, label: '3. 选模型保存' },
                          ].map((item) => (
                            <button
                              key={item.step}
                              type="button"
                              onClick={() => {
                                setApiConfigTourStep(item.step);
                                const target =
                                  item.step === 1
                                    ? step1Ref.current
                                    : item.step === 2
                                    ? step2Ref.current
                                    : step3Ref.current;
                                target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                              }}
                              className={`h-6.5 px-2.5 rounded-full text-micro font-bold transition cursor-pointer ${
                                apiConfigTourStep === item.step
                                  ? 'bg-amber-500 text-black shadow-2xs'
                                  : 'bg-white/70 dark:bg-white/[0.08] text-amber-900 dark:text-amber-200 hover:bg-amber-500/20'
                              }`}
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="text-caption text-amber-800/90 dark:text-amber-200/90">
                        ① 确认或填写 API 地址 → ② 粘贴 <code className="font-mono font-semibold">sk-</code> 开头的 API Key 并点击「测试连接并获取模型」 → ③ 勾选画图模型后点击右下角「保存当前配置」即可开始生图。
                      </p>
                    </div>
                  )}

                  {/* ZONE C: 小白向「1 → 2 → 3」引导流 */}
                  <div
                    data-model-config-box
                    data-highlighted={highlightModelConfigGuide ? 'true' : 'false'}
                    className={`rounded-2xl bg-white dark:bg-[#141620] soft-card-shadow divide-y divide-black/[0.05] dark:divide-white/[0.06] transition-all ${
                      highlightModelConfigGuide
                        ? 'border-2 border-amber-500 ring-4 ring-amber-500/20 dark:border-amber-400 dark:ring-amber-400/20'
                        : 'border border-black/[0.06] dark:border-white/[0.07]'
                    }`}
                  >
                    {/* STEP 1: 服务地址与名称 */}
                    <div
                      ref={step1Ref}
                      data-api-step-box="1"
                      data-step-active={apiConfigTourStep === 1 ? 'true' : 'false'}
                      className={`p-5 space-y-4 transition-all ${
                        apiConfigTourStep === 1
                          ? 'bg-amber-500/[0.06] dark:bg-amber-500/[0.1] ring-2 ring-inset ring-amber-500 rounded-t-2xl'
                          : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <span className="w-6 h-6 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-bold flex items-center justify-center shrink-0 tabular-nums">
                            1
                          </span>
                          <h5 className="text-body font-bold text-slate-900 dark:text-white">
                            第 1 步 · 填写配置名称与接口地址
                          </h5>
                        </div>
                        {highlightModelConfigGuide && (
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-micro font-semibold">
                            必填项 · 填写服务商接口地址
                          </span>
                        )}
                      </div>

                      {apiConfigTourStep === 1 && (
                        <div
                          data-api-tour-window="1"
                          className="ml-9 rounded-xl border-2 border-amber-500 bg-amber-500/12 dark:bg-amber-500/18 px-3.5 py-3 space-y-2 shadow-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-caption font-bold text-amber-900 dark:text-amber-200">
                              <span className="px-1.5 py-0.5 rounded bg-amber-500 text-black text-micro font-extrabold">
                                窗口 1 / 3
                              </span>
                              请先确认或填写服务商 API 地址
                            </span>
                            <button
                              type="button"
                              onClick={() => setApiConfigTourStep(null)}
                              className="text-micro font-semibold text-amber-800/80 dark:text-amber-200/80 hover:underline cursor-pointer"
                            >
                              关闭分步提示
                            </button>
                          </div>
                          <p className="text-caption text-amber-900/85 dark:text-amber-100/85 leading-relaxed">
                            填写你的服务商接口地址（如官方地址或兼容中转站 <code className="font-mono font-semibold">https://xxx/v1</code>），确认后点击「下一步」进入密钥配置窗口。
                          </p>
                          <div className="flex items-center justify-end">
                            <button
                              type="button"
                              data-api-tour-next="2"
                              onClick={() => {
                                setApiConfigTourStep(2);
                                setTimeout(() => {
                                  step2Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                  apiKeyInputRef.current?.focus();
                                }, 60);
                              }}
                              className="h-7.5 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-caption font-bold transition cursor-pointer shadow-2xs"
                            >
                              下一步：填写密钥并测试 (1/3) →
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="pl-9 space-y-3.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div className="space-y-1.5">
                            <label className="text-caption font-medium text-slate-700 dark:text-slate-300">
                              配置名称
                            </label>
                            <input
                              type="text"
                              value={draft.name}
                              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                              placeholder="例如：OpenAI 官方 / 常用节点"
                              className="w-full h-10 px-3.5 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] text-caption text-slate-900 dark:text-white outline-none focus:border-black/40 dark:focus:border-white/40 transition"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-caption font-medium text-slate-700 dark:text-slate-300">
                              服务商类型
                            </label>
                            <select
                              value={draft.providerType}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  providerType: e.target.value as ApiProfile['providerType'],
                                })
                              }
                              className="w-full h-10 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] text-caption text-slate-900 dark:text-white outline-none cursor-pointer focus:border-black/40 dark:focus:border-white/40 transition"
                            >
                              {Object.entries(PROVIDER_LABELS).map(([k, label]) => (
                                <option key={k} value={k}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-caption font-medium text-slate-700 dark:text-slate-300">
                            API 地址（URL）
                          </label>
                          <input
                            ref={apiUrlInputRef}
                            type="text"
                            value={draft.apiUrl}
                            onChange={(e) => setDraft({ ...draft, apiUrl: e.target.value })}
                            onBlur={(e) => {
                              const cleaned = sanitizeUrl(e.target.value);
                              if (cleaned !== draft.apiUrl) {
                                setDraft({ ...draft, apiUrl: cleaned });
                              }
                            }}
                            placeholder="https://api.openai.com/v1"
                            className={`w-full h-10 px-3.5 rounded-xl border bg-[#f8f9fc] dark:bg-[#1a1d2a] font-mono text-caption text-slate-900 dark:text-white outline-none focus:border-black/40 dark:focus:border-white/40 transition ${
                              highlightModelConfigGuide
                                ? 'border-amber-500/70 ring-2 ring-amber-500/15'
                                : 'border-black/[0.08] dark:border-white/[0.1]'
                            }`}
                          />
                        </div>
                      </div>
                    </div>

                    {/* STEP 2: 粘贴 Key 并测试获取可用模型 */}
                    <div
                      ref={step2Ref}
                      data-api-step-box="2"
                      data-step-active={apiConfigTourStep === 2 ? 'true' : 'false'}
                      className={`p-5 space-y-4 transition-all ${
                        apiConfigTourStep === 2
                          ? 'bg-amber-500/[0.06] dark:bg-amber-500/[0.1] ring-2 ring-inset ring-amber-500'
                          : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <span className="w-6 h-6 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-bold flex items-center justify-center shrink-0 tabular-nums">
                            2
                          </span>
                          <h5 className="text-body font-bold text-slate-900 dark:text-white">
                            第 2 步 · 粘贴 API Key 并测试获取模型
                          </h5>
                        </div>
                        {highlightModelConfigGuide && (
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-micro font-semibold">
                            重点 · 粘贴密钥后点击右侧「测试连接并获取模型」
                          </span>
                        )}
                      </div>

                      {apiConfigTourStep === 2 && (
                        <div
                          data-api-tour-window="2"
                          className="ml-9 rounded-xl border-2 border-amber-500 bg-amber-500/12 dark:bg-amber-500/18 px-3.5 py-3 space-y-2 shadow-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-caption font-bold text-amber-900 dark:text-amber-200">
                              <span className="px-1.5 py-0.5 rounded bg-amber-500 text-black text-micro font-extrabold">
                                窗口 2 / 3
                              </span>
                              粘贴 API Key 并点击「测试连接并获取模型」
                            </span>
                            <button
                              type="button"
                              onClick={() => setApiConfigTourStep(null)}
                              className="text-micro font-semibold text-amber-800/80 dark:text-amber-200/80 hover:underline cursor-pointer"
                            >
                              关闭分步提示
                            </button>
                          </div>
                          <p className="text-caption text-amber-900/85 dark:text-amber-100/85 leading-relaxed">
                            在下方粘贴 <code className="font-mono font-semibold">sk-</code> 开头的 API 密钥，点击右侧「测试连接并获取模型」自动拉取画图模型并进入第 3 步。
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setApiConfigTourStep(1);
                                step1Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                              }}
                              className="h-7 px-2.5 rounded-lg border border-amber-600/30 text-caption font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-500/15 transition cursor-pointer"
                            >
                              ← 上一步
                            </button>
                            <button
                              type="button"
                              data-api-tour-next="3"
                              onClick={() => {
                                setApiConfigTourStep(3);
                                setTimeout(() => {
                                  step3Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                }, 60);
                              }}
                              className="h-7.5 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-caption font-bold transition cursor-pointer shadow-2xs"
                            >
                              下一步：选模型与保存 (2/3) →
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="pl-9 space-y-3">
                        {relayImportHint && (
                          <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-caption text-emerald-700 dark:text-emerald-300 font-medium">
                            {relayImportHint}
                          </div>
                        )}

                        <div className="flex flex-col sm:flex-row gap-2.5">
                          <div className="relative flex-1">
                            <input
                              ref={apiKeyInputRef}
                              type={showApiKey ? 'text' : 'password'}
                              value={draft.apiKey}
                              onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                              onBlur={(e) => {
                                const trimmed = e.target.value.trim();
                                if (trimmed !== draft.apiKey) {
                                  setDraft({ ...draft, apiKey: trimmed });
                                }
                              }}
                              placeholder="在此粘贴 sk- 开头的密钥..."
                              className={`w-full h-10 pl-3.5 pr-10 rounded-xl border bg-[#f8f9fc] dark:bg-[#1a1d2a] font-mono text-caption text-slate-900 dark:text-white outline-none focus:border-black/50 dark:focus:border-white/50 focus:ring-2 focus:ring-black/[0.06] dark:focus:ring-white/[0.08] transition ${
                                highlightModelConfigGuide
                                  ? 'border-amber-500 ring-2 ring-amber-500/20'
                                  : 'border-black/[0.08] dark:border-white/[0.1]'
                              }`}
                            />
                            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center">
                              <button
                                type="button"
                                onClick={() => setShowApiKey(!showApiKey)}
                                className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center cursor-pointer transition"
                                title={showApiKey ? '隐藏密钥' : '显示密钥'}
                              >
                                {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={handleTestAndFetchModels}
                            disabled={isTesting}
                            className="h-10 px-4 rounded-xl bg-black text-white dark:bg-white dark:text-black hover:opacity-90 text-caption font-semibold transition cursor-pointer shrink-0 disabled:opacity-50 whitespace-nowrap"
                          >
                            {isTesting ? '检测并拉取中...' : '测试连接并获取模型'}
                          </button>
                        </div>

                        {testResult.status !== 'idle' && (
                          <div
                            className={`px-3.5 py-2.5 rounded-xl text-caption flex items-center gap-2 ${
                              testResult.status === 'success'
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {testResult.status === 'success' ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                            ) : (
                              <AlertCircle className="w-4 h-4 shrink-0" />
                            )}
                            <span>{testResult.message}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* STEP 3: 点选加入画图模型（免手输）与保存提示 */}
                    <div
                      ref={step3Ref}
                      data-api-step-box="3"
                      data-step-active={apiConfigTourStep === 3 ? 'true' : 'false'}
                      className={`p-5 space-y-4 transition-all ${
                        apiConfigTourStep === 3
                          ? 'bg-amber-500/[0.06] dark:bg-amber-500/[0.1] ring-2 ring-inset ring-amber-500 rounded-b-2xl'
                          : ''
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-6 h-6 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-bold flex items-center justify-center shrink-0 tabular-nums">
                          3
                        </span>
                        <h5 className="text-body font-bold text-slate-900 dark:text-white">
                          第 3 步 · 点选要使用的画图模型，并点右下角保存
                        </h5>
                      </div>

                      {apiConfigTourStep === 3 && (
                        <div
                          data-api-tour-window="3"
                          className="ml-9 rounded-xl border-2 border-amber-500 bg-amber-500/12 dark:bg-amber-500/18 px-3.5 py-3 space-y-2 shadow-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-caption font-bold text-amber-900 dark:text-amber-200">
                              <span className="px-1.5 py-0.5 rounded bg-amber-500 text-black text-micro font-extrabold">
                                窗口 3 / 3
                              </span>
                              勾选画图模型并点击右下角「保存当前配置」
                            </span>
                            <button
                              type="button"
                              onClick={() => setApiConfigTourStep(null)}
                              className="text-micro font-semibold text-amber-800/80 dark:text-amber-200/80 hover:underline cursor-pointer"
                            >
                              关闭分步提示
                            </button>
                          </div>
                          <p className="text-caption text-amber-900/85 dark:text-amber-100/85 leading-relaxed">
                            确认下方已加入至少 1 个画图模型（也可点手动补充 ID），然后点击弹窗右下角「保存当前配置」即可完成设置！
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setApiConfigTourStep(2);
                                step2Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                              }}
                              className="h-7 px-2.5 rounded-lg border border-amber-600/30 text-caption font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-500/15 transition cursor-pointer"
                            >
                              ← 上一步
                            </button>
                            <button
                              type="button"
                              data-api-tour-finish
                              onClick={() => setApiConfigTourStep(null)}
                              className="h-7.5 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-caption font-bold transition cursor-pointer shadow-2xs"
                            >
                              我知道了，完成引导
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="pl-9 space-y-4">
                        {/* 上半区：已加入使用的画图模型 */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-caption">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              已加入使用的画图模型（{draft.models.length} 个）
                            </span>
                            {draft.models.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setDraft({ ...draft, models: [] })}
                                className="text-slate-400 hover:text-rose-600 text-caption cursor-pointer"
                              >
                                清空已选
                              </button>
                            )}
                          </div>

                          {draft.models.length === 0 ? (
                            <div className="px-3.5 py-2.5 rounded-xl bg-[#f8f9fc] dark:bg-white/[0.03] border border-dashed border-black/15 dark:border-white/15 text-caption text-slate-400">
                              暂未加入模型：请点击上方「测试连接并获取模型」，然后从下方列表点选加入。
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-2">
                              {draft.models.map((m) => (
                                <span
                                  key={m}
                                  className="inline-flex items-center gap-1.5 h-7.5 pl-3 pr-2 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-mono font-medium"
                                >
                                  <span>{m}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleModel(m)}
                                    className="w-4 h-4 rounded-full hover:bg-white/20 dark:hover:bg-black/15 flex items-center justify-center cursor-pointer"
                                    title="移除该模型"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 下半区：测试拉取到的可用模型池 */}
                        <div className="p-3.5 rounded-xl bg-[#f8f9fc] dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.06] space-y-3">
                          {discoveredModels.length === 0 ? (
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-caption text-slate-500 dark:text-slate-400">
                                点击第 2 步「测试连接并获取模型」后，可用画图模型将自动出现在这里供点选加入。
                              </span>
                              <button
                                type="button"
                                onClick={handleTestAndFetchModels}
                                disabled={isTesting}
                                className="text-caption font-semibold text-slate-900 dark:text-white underline underline-offset-2 shrink-0 cursor-pointer"
                              >
                                立即拉取
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-1 min-w-[160px]">
                                  <div className="relative flex-1 max-w-[200px]">
                                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                    <input
                                      type="text"
                                      value={modelSearchQuery}
                                      onChange={(e) => setModelSearchQuery(e.target.value)}
                                      placeholder="搜索拉取到的模型..."
                                      className="w-full h-7 pl-7 pr-2 rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#161822] text-caption outline-none"
                                    />
                                  </div>
                                  <MonoCheckbox
                                    checked={showAllDiscovered}
                                    onChange={setShowAllDiscovered}
                                    label="含非画图模型"
                                  />
                                </div>

                                <button
                                  type="button"
                                  onClick={handleSelectAllImageModels}
                                  className="h-7 px-2.5 rounded-lg bg-white dark:bg-[#1a1d2a] border border-black/[0.1] dark:border-white/[0.12] hover:border-black/30 text-caption font-semibold text-slate-800 dark:text-slate-200 cursor-pointer transition whitespace-nowrap"
                                >
                                  一键全选画图模型
                                </button>
                              </div>

                              <div className="flex flex-wrap content-start gap-2 h-36 sm:h-40 overflow-y-auto overscroll-y-contain touch-pan-y pt-0.5 pr-1">
                                {visibleDiscoveredModels.map((item) => {
                                  const added = draft.models.includes(item.id);
                                  return (
                                    <button
                                      key={item.id}
                                      type="button"
                                      onClick={() => handleToggleModel(item.id)}
                                      className={`h-7.5 px-3 rounded-lg text-caption font-mono flex items-center gap-1.5 border transition cursor-pointer ${
                                        added
                                          ? 'bg-black/[0.07] dark:bg-white/[0.14] border-black/25 dark:border-white/30 text-slate-900 dark:text-white font-semibold'
                                          : 'bg-white dark:bg-[#161822] border-black/[0.07] dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:border-black/25 dark:hover:border-white/25'
                                      }`}
                                    >
                                      <span>{added ? '✓' : '+'}</span>
                                      <span>{item.id}</span>
                                      {item.tag && (
                                        <span className="text-micro font-sans text-slate-400">
                                          · {item.tag}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </>
                          )}

                          {/* 兜底手动补充入口 */}
                          <div className="pt-2 border-t border-black/[0.04] dark:border-white/[0.05] flex items-center justify-between gap-2">
                            {!showManualModelInput ? (
                              <button
                                type="button"
                                onClick={() => setShowManualModelInput(true)}
                                className="text-caption text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                              >
                                + 列表中没有想要的冷门模型？点击手动补充 ID
                              </button>
                            ) : (
                              <div className="flex items-center gap-2 w-full">
                                <input
                                  type="text"
                                  value={manualModelInput}
                                  onChange={(e) => setManualModelInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleAddManualModel();
                                    }
                                  }}
                                  placeholder="输入自定义模型 ID 后回车..."
                                  className="flex-1 h-7.5 px-2.5 rounded-lg border border-black/[0.1] dark:border-white/[0.12] bg-white dark:bg-[#161822] font-mono text-caption outline-none"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={handleAddManualModel}
                                  className="h-7.5 px-3 rounded-lg bg-black text-white dark:bg-white dark:text-black text-caption font-semibold cursor-pointer"
                                >
                                  加入
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowManualModelInput(false)}
                                  className="text-caption text-slate-400 hover:text-slate-600 px-1.5 cursor-pointer"
                                >
                                  取消
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* ZONE D: 高级与专业参数（默认折叠） */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedApi(!showAdvancedApi)}
                      className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-black/[0.015] dark:hover:bg-white/[0.02] transition cursor-pointer"
                    >
                      <span className="text-caption font-semibold text-slate-800 dark:text-slate-200">
                        高级与专业参数
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 transition-transform ${
                          showAdvancedApi ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {showAdvancedApi && (
                      <div className="px-5 pb-5 pt-4 border-t border-black/[0.05] dark:border-white/[0.06] space-y-4 text-caption">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-1.5">
                            <label className="font-medium text-slate-700 dark:text-slate-300">
                              API 接口模式
                            </label>
                            <select
                              value={draft.apiMode}
                              onChange={(e) =>
                                setDraft({ ...draft, apiMode: e.target.value as 'images' | 'responses' })
                              }
                              className="w-full h-9 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] text-caption outline-none cursor-pointer"
                            >
                              <option value="images">Images API (/v1/images)</option>
                              <option value="responses">Responses API (/v1/responses)</option>
                            </select>
                          </div>

                          <div className="space-y-1.5">
                            <label className="font-medium text-slate-700 dark:text-slate-300">
                              请求超时上限（秒）
                            </label>
                            <input
                              type="number"
                              min={15}
                              max={600}
                              value={draft.timeoutSec}
                              onChange={(e) =>
                                setDraft({ ...draft, timeoutSec: Number(e.target.value) || 120 })
                              }
                              className="w-full h-9 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] font-mono text-caption outline-none tabular-nums"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between py-2 border-t border-black/[0.04] dark:border-white/[0.05]">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            流式传输（Streaming）
                          </div>
                          <MonoSwitch
                            checked={draft.streaming}
                            onChange={(val) => setDraft({ ...draft, streaming: val })}
                          />
                        </div>

                        {draft.streaming && (
                          <div className="flex items-center justify-between py-1">
                            <div className="font-medium text-slate-800 dark:text-slate-200">
                              请求中间步骤图像数（partial_images）
                            </div>
                            <select
                              value={draft.partialImages}
                              onChange={(e) =>
                                setDraft({ ...draft, partialImages: Number(e.target.value) })
                              }
                              className="h-8 px-3 rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] font-mono text-caption outline-none cursor-pointer"
                            >
                              <option value={0}>0 张</option>
                              <option value={1}>1 张</option>
                              <option value={2}>2 张</option>
                              <option value={3}>3 张</option>
                            </select>
                          </div>
                        )}

                        <div className="pt-3 border-t border-black/[0.04] dark:border-white/[0.05] flex flex-wrap items-center justify-end gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              ref={fileInputRef}
                              type="file"
                              accept=".ppconfig,.json"
                              onChange={handleFileUpload}
                              className="hidden"
                            />
                            <button
                              type="button"
                              onClick={() => setIsImportModalOpen(true)}
                              className="h-8 px-3 rounded-lg border border-black/[0.1] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-caption font-medium flex items-center gap-1.5 cursor-pointer transition"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              <span>粘贴配置链接 / JSON</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className="h-8 px-3 rounded-lg border border-black/[0.1] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-caption font-medium flex items-center gap-1.5 cursor-pointer transition"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>选择 .ppconfig 文件</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleCopyShareLink}
                              className="h-8 px-3 rounded-lg border border-black/[0.1] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-caption font-medium flex items-center gap-1.5 cursor-pointer transition"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>复制配置分享链接</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* =====================================================================
                  TAB 1.5: 账单 (已成功扣费统计 / 剩余可用额度 / 流水明细)
                  ===================================================================== */}
              {activeTab === 'billing' && (
                <BillingSettingsSection
                  profiles={profiles}
                  activeProfileId={activeProfileId}
                  onNotify={notifyUser}
                  onCloseSettings={onClose}
                  highlightBillingGuide={highlightBillingGuide}
                />
              )}

              {/* =====================================================================
                  TAB 2: 通用 (精简 2 卡片 + 默认折叠进阶运行设置)
                  ===================================================================== */}
              {activeTab === 'general' && (
                <div className="space-y-4">
                  {/* Card 1: 下载与通知 */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-5 space-y-4">
                    <h4 className="text-body font-bold text-slate-900 dark:text-white">
                      下载与通知
                    </h4>

                    <div className="space-y-3 pb-3.5 border-b border-black/[0.05] dark:border-white/[0.06]">
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                            默认下载保存目录
                          </div>
                          <div className="text-caption font-mono text-slate-400 truncate mt-0.5">
                            {defaultDownloadPath}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleChangeDownloadDir()}
                            className="h-8 px-3 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-caption font-medium transition cursor-pointer"
                          >
                            更改
                          </button>
                          {!isMobile && (
                            <button
                              type="button"
                              onClick={() => void handleOpenDownloadDir()}
                              className="h-8 px-3 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-caption font-medium transition cursor-pointer"
                            >
                              打开
                            </button>
                          )}
                        </div>
                      </div>

                      {isSaveDirEditorOpen && (
                        <div className="rounded-xl bg-[#f3f4f8] dark:bg-white/[0.05] p-3 space-y-2.5">
                          <div className="text-caption font-medium text-slate-700 dark:text-slate-200">
                            修改保存目录
                          </div>
                          {isAndroid && (
                            <div className="flex flex-wrap gap-1.5">
                              {[
                                {
                                  label: '系统相册 / Pictures',
                                  path: '/storage/emulated/0/Pictures/Siluna',
                                },
                                {
                                  label: '系统相册 / DCIM',
                                  path: '/storage/emulated/0/DCIM/Siluna',
                                },
                                {
                                  label: '下载 / Siluna',
                                  path: '/storage/emulated/0/Download/Siluna',
                                },
                              ].map((preset) => (
                                <button
                                  key={preset.path}
                                  type="button"
                                  onClick={() => setSaveDirInput(preset.path)}
                                  className={`px-2.5 py-1 rounded-full text-micro font-medium transition cursor-pointer ${
                                    saveDirInput.trim() === preset.path
                                      ? 'bg-black text-white dark:bg-white dark:text-black'
                                      : 'bg-white dark:bg-[#141620] text-slate-600 dark:text-slate-300 border border-black/[0.06] dark:border-white/[0.08]'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>
                          )}
                          <input
                            type="text"
                            value={saveDirInput}
                            onChange={(e) => setSaveDirInput(e.target.value)}
                            placeholder={isIOS ? '输入应用文档内的子目录完整路径' : '/storage/emulated/0/Pictures/Siluna'}
                            className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.1] text-caption font-mono text-slate-800 dark:text-slate-100 outline-none focus:border-black dark:focus:border-white"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setIsSaveDirEditorOpen(false)}
                              disabled={saveDirSaving}
                              className="h-8 px-3 rounded-full bg-white dark:bg-white/[0.08] text-caption font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSubmitCustomDownloadDir()}
                              disabled={saveDirSaving}
                              className="h-8 px-3.5 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-semibold cursor-pointer disabled:opacity-60"
                            >
                              {saveDirSaving ? '保存中…' : '保存并检查迁移'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 下载文件命名与冲突策略 */}
                    <div
                      data-lr-file-naming-card
                      className="space-y-3.5 pb-3.5 border-b border-black/[0.05] dark:border-white/[0.06]"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="font-medium text-slate-800 dark:text-slate-200 text-caption flex items-center gap-2 flex-wrap">
                          <span>下载文件命名</span>
                          <span className="px-2 py-0.5 rounded-full text-micro font-medium bg-black/[0.05] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                            {fileNaming.renameEnabled ? '按模板重命名' : '沿用原始文件名'}
                          </span>
                        </div>
                        <div data-lr-rename-toggle>
                          <MonoSwitch
                            checked={fileNaming.renameEnabled}
                            onChange={(checked) => updateFileNaming({ renameEnabled: checked })}
                          />
                        </div>
                      </div>

                      {/* 实时文件名预览条 */}
                      <div className="rounded-xl bg-[#f3f4f8] dark:bg-white/[0.04] px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-micro text-slate-400 shrink-0">示例文件名：</span>
                          <span
                            data-lr-filename-preview
                            className="text-caption font-mono font-semibold text-slate-800 dark:text-slate-100 truncate"
                          >
                            {lrPreviewStem}.jpg
                          </span>
                        </div>
                        {fileNaming.renameEnabled && (
                          <button
                            type="button"
                            data-lr-edit-template-btn
                            onClick={() => setIsLrTemplateEditorOpen(true)}
                            className="h-7 px-3 rounded-full bg-white dark:bg-white/[0.1] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-micro font-medium text-slate-700 dark:text-slate-200 transition cursor-pointer shrink-0"
                          >
                            编辑模板…
                          </button>
                        )}
                      </div>

                      {fileNaming.renameEnabled && (
                        <div className="space-y-3 rounded-xl border border-black/[0.06] dark:border-white/[0.07] p-3.5 bg-black/[0.01] dark:bg-white/[0.015]">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-micro font-medium text-slate-500 dark:text-slate-400 mb-1">
                                内置预设模板
                              </label>
                              <button
                                ref={lrPresetSelectRef}
                                type="button"
                                data-lr-preset-select
                                aria-haspopup="menu"
                                aria-expanded={isLrPresetPickerOpen}
                                onClick={() => setIsLrPresetPickerOpen((v) => !v)}
                                className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.1] hover:border-black/25 dark:hover:border-white/25 text-caption text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 transition cursor-pointer"
                              >
                                <span className="truncate font-medium">
                                  {LIGHTROOM_PRESETS.find((p) => p.id === fileNaming.preset)?.label ?? '选择预设模板'}
                                </span>
                                <ChevronDown
                                  className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                                    isLrPresetPickerOpen ? 'rotate-180' : ''
                                  }`}
                                />
                              </button>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-micro font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  自定义文字
                                </label>
                                <input
                                  type="text"
                                  data-lr-custom-text-input
                                  value={fileNaming.customText}
                                  onChange={(e) => updateFileNaming({ customText: e.target.value })}
                                  placeholder="DSC"
                                  className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.1] text-caption font-mono text-slate-800 dark:text-slate-100 outline-none"
                                />
                              </div>
                              <div>
                                <label className="block text-micro font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  起始编号
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={999999}
                                  data-lr-start-number-input
                                  value={fileNaming.startNumber}
                                  onChange={(e) =>
                                    updateFileNaming({
                                      startNumber: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                                    })
                                  }
                                  className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.1] text-caption font-mono text-slate-800 dark:text-slate-100 outline-none"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 3. 冲突策略 */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-caption font-medium text-slate-800 dark:text-slate-200">
                            目标重名冲突策略
                          </span>
                        </div>
                        <div
                          data-lr-conflict-options
                          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                        >
                          {LIGHTROOM_CONFLICT_OPTIONS.map((option) => {
                            const active = fileNaming.conflictStrategy === option.id;
                            return (
                              <button
                                key={option.id}
                                type="button"
                                data-lr-conflict-option={option.id}
                                onClick={() =>
                                  updateFileNaming({
                                    conflictStrategy: option.id as LightroomConflictStrategy,
                                  })
                                }
                                className={`h-8 px-2.5 rounded-lg text-micro font-medium transition cursor-pointer border ${
                                  active
                                    ? 'bg-black text-white dark:bg-white dark:text-black border-black dark:border-white'
                                    : 'bg-[#f3f4f8] dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 border-transparent hover:border-black/15 dark:hover:border-white/15'
                                }`}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4">
                      <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                        任务完成、失败或下载完成时发送系统通知
                      </div>
                      <MonoSwitch
                        checked={Boolean(settings.taskCompletionNotification)}
                        onChange={() => void handleToggleFinishNotify()}
                      />
                    </div>
                  </section>

                  {/* Card 2: 并发生成选择模式（独立排版卡片 + 分步高亮选型引导） */}
                  <section
                    ref={concurrencySectionRef}
                    data-concurrency-mode-section
                    data-highlighted={concurrencyTourStep !== null ? 'true' : 'false'}
                    className={`rounded-2xl bg-white dark:bg-[#141620] soft-card-shadow p-5 space-y-4 transition-all ${
                      concurrencyTourStep !== null
                        ? 'border-2 border-amber-500 ring-4 ring-amber-500/20 dark:border-amber-400 dark:ring-amber-400/20'
                        : 'border border-black/[0.06] dark:border-white/[0.07]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <h4 className="text-body font-bold text-slate-900 dark:text-white">
                          并发生成选择模式
                        </h4>
                        <span className="px-2.5 py-0.5 rounded-full text-micro font-semibold bg-black/[0.05] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200">
                          {concurrencyMode === 'subtask'
                            ? '当前：默认子任务（多图分别修）'
                            : '当前：单纯多生成多张（同词抽卡）'}
                        </span>
                      </div>

                      <button
                        type="button"
                        data-open-concurrency-tour
                        onClick={() => setConcurrencyTourStep((prev) => (prev === null ? 1 : null))}
                        className={`h-7 px-3 rounded-full text-micro font-semibold transition cursor-pointer shrink-0 ${
                          concurrencyTourStep !== null
                            ? 'bg-amber-500 text-black shadow-2xs'
                            : 'bg-amber-500/15 text-amber-900 dark:text-amber-300 hover:bg-amber-500/25'
                        }`}
                      >
                        {concurrencyTourStep !== null ? '收起选型引导' : '怎么选？高亮引导'}
                      </button>
                    </div>

                    {concurrencyTourStep !== null && (
                      <div
                        data-concurrency-tour-banner
                        data-concurrency-guide-highlight-banner
                        data-concurrency-tour-window={String(concurrencyTourStep)}
                        className="rounded-2xl border-2 border-amber-500 bg-amber-500/10 dark:bg-amber-500/16 p-3.5 space-y-2.5 shadow-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {[
                              { step: 1 as const, label: '1. 选择生成模式' },
                              { step: 2 as const, label: '2. 并发数与清空习惯' },
                            ].map((item) => (
                              <button
                                key={item.step}
                                type="button"
                                onClick={() => setConcurrencyTourStep(item.step)}
                                className={`h-6.5 px-2.5 rounded-full text-micro font-bold transition cursor-pointer ${
                                  concurrencyTourStep === item.step
                                    ? 'bg-amber-500 text-black shadow-2xs'
                                    : 'bg-white/75 dark:bg-white/[0.08] text-amber-900 dark:text-amber-200 hover:bg-amber-500/20'
                                }`}
                              >
                                {item.label}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => setConcurrencyTourStep(null)}
                            className="text-micro font-semibold text-amber-800/80 dark:text-amber-200/80 hover:underline cursor-pointer"
                          >
                            关闭引导
                          </button>
                        </div>

                        {concurrencyTourStep === 1 ? (
                          <>
                            <div className="text-caption font-bold text-amber-950 dark:text-amber-100">
                              步骤 1 / 2 · 当单次生成张数设为 ×2 ~ ×10 时，应该选哪种模式？
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-micro leading-relaxed text-amber-950/90 dark:text-amber-100/90">
                              <div className="rounded-xl bg-white/80 dark:bg-black/25 px-3 py-2 border border-amber-500/30">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  👉 选「单纯多生成多张」：
                                </span>
                                适合<strong>同一段提示词或单张图</strong>想一次抽多张不同随机画面，从中挑选最满意的一张。
                              </div>
                              <div className="rounded-xl bg-white/80 dark:bg-black/25 px-3 py-2 border border-amber-500/30">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  👉 选「默认子任务」：
                                </span>
                                适合上传了<strong>多张参考图想分别调整每一张</strong>，或防止模型把多张图合并画成<strong>四宫格拼图</strong>。
                              </div>
                            </div>
                            <div className="flex items-center justify-end pt-0.5">
                              <button
                                type="button"
                                data-concurrency-tour-next="2"
                                onClick={() => {
                                  setConcurrencyTourStep(2);
                                  window.setTimeout(() => {
                                    concurrencyStep2Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                  }, 60);
                                }}
                                className="h-7 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-micro font-bold transition cursor-pointer shadow-2xs"
                              >
                                下一步：确认并发数与清空习惯 (1/2) →
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-caption font-bold text-amber-950 dark:text-amber-100">
                              步骤 2 / 2 · 设置后台并发数与提交后是否保留输入
                            </div>
                            <p className="text-micro leading-relaxed text-amber-950/90 dark:text-amber-100/90">
                              ① <strong>连续提交并发数</strong>决定后台同时并行请求的最大任务数（推荐设为 <code className="font-mono font-bold">2–4</code>，过高可能触发中转站 <code className="font-mono">429</code> 速率限制）；输入框底栏的 <code className="font-mono">×1~×10</code> 仅调整单次生成张数。<br />
                              ② 若常在同一批参考图与提示词上反复微调，建议<strong>关闭「提交任务后自动清空」</strong>，需要清空时点输入框内右上角红色图标即可。
                            </p>
                            <div className="flex items-center justify-between gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() => setConcurrencyTourStep(1)}
                                className="h-7 px-2.5 rounded-lg border border-amber-600/30 text-micro font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-500/15 transition cursor-pointer"
                              >
                                ← 上一步
                              </button>
                              <button
                                type="button"
                                data-concurrency-tour-finish
                                data-concurrency-tour-done
                                onClick={() => setConcurrencyTourStep(null)}
                                className="h-7 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-micro font-bold transition cursor-pointer shadow-2xs"
                              >
                                完成配置引导
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* 模式选择双卡片 */}
                    <div
                      data-settings-concurrency-mode-group
                      data-step-active={concurrencyTourStep === 1 ? 'true' : 'false'}
                      className={`grid grid-cols-1 sm:grid-cols-2 gap-3 transition-all ${
                        concurrencyTourStep === 1
                          ? 'p-2 rounded-2xl ring-2 ring-amber-500 bg-amber-500/[0.05] dark:bg-amber-500/[0.08]'
                          : ''
                      }`}
                    >
                      <button
                        type="button"
                        data-concurrency-mode="multiple"
                        aria-pressed={concurrencyMode === 'multiple'}
                        onClick={() => setConcurrencyMode('multiple')}
                        className={`p-3.5 rounded-2xl border text-left flex flex-col justify-between gap-2 transition-all cursor-pointer ${
                          concurrencyMode === 'multiple'
                            ? 'border-black dark:border-white bg-black text-white dark:bg-white dark:text-black shadow-sm'
                            : 'border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-white/[0.03] text-slate-800 dark:text-slate-100 hover:border-black/25 dark:hover:border-white/25'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-caption font-bold flex items-center gap-1.5">
                              <span>单纯多生成多张</span>
                              {concurrencyMode === 'multiple' && (
                                <Check className="w-3.5 h-3.5 stroke-[2.6] shrink-0" />
                              )}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-micro font-semibold shrink-0 ${
                                concurrencyMode === 'multiple'
                                  ? 'bg-white/20 text-white dark:bg-black/15 dark:text-black'
                                  : 'bg-black/[0.06] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300'
                              }`}
                            >
                              同词抽卡
                            </span>
                          </div>
                          <p
                            className={`text-micro leading-relaxed ${
                              concurrencyMode === 'multiple'
                                ? 'text-white/85 dark:text-black/80'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            保持原始提示词不变，并发发起 N 次相同生图请求，生成 N 张不同构图与细节的随机变体供对比挑选。
                          </p>
                        </div>

                        <div
                          className={`rounded-xl px-2.5 py-1.5 text-micro font-medium ${
                            concurrencyTourStep === 1
                              ? concurrencyMode === 'multiple'
                                ? 'bg-amber-400 text-black font-semibold'
                                : 'bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/30 font-semibold'
                              : concurrencyMode === 'multiple'
                              ? 'bg-white/12 text-white/90 dark:bg-black/10 dark:text-black/85'
                              : 'bg-black/[0.03] text-slate-600 dark:bg-white/[0.04] dark:text-slate-300'
                          }`}
                        >
                          适用：单段提示词想一次抽多张不同效果挑最满意的一张
                        </div>
                      </button>

                      <button
                        type="button"
                        data-concurrency-mode="subtask"
                        aria-pressed={concurrencyMode === 'subtask'}
                        onClick={() => setConcurrencyMode('subtask')}
                        className={`p-3.5 rounded-2xl border text-left flex flex-col justify-between gap-2 transition-all cursor-pointer ${
                          concurrencyMode === 'subtask'
                            ? 'border-black dark:border-white bg-black text-white dark:bg-white dark:text-black shadow-sm'
                            : 'border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-white/[0.03] text-slate-800 dark:text-slate-100 hover:border-black/25 dark:hover:border-white/25'
                        }`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-caption font-bold flex items-center gap-1.5">
                              <span>默认子任务</span>
                              {concurrencyMode === 'subtask' && (
                                <Check className="w-3.5 h-3.5 stroke-[2.6] shrink-0" />
                              )}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-micro font-semibold shrink-0 ${
                                concurrencyMode === 'subtask'
                                  ? 'bg-white/20 text-white dark:bg-black/15 dark:text-black'
                                  : 'bg-black/[0.06] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300'
                              }`}
                            >
                              多图分别修
                            </span>
                          </div>
                          <p
                            className={`text-micro leading-relaxed ${
                              concurrencyMode === 'subtask'
                                ? 'text-white/85 dark:text-black/80'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            按 @图1、@图2 等拆分子任务，每个任务分别处理对应的参考图，并要求模型只输出一张完整图片。
                          </p>
                        </div>

                        <div
                          className={`rounded-xl px-2.5 py-1.5 text-micro font-medium ${
                            concurrencyTourStep === 1
                              ? concurrencyMode === 'subtask'
                                ? 'bg-amber-400 text-black font-semibold'
                                : 'bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/30 font-semibold'
                              : concurrencyMode === 'subtask'
                              ? 'bg-white/12 text-white/90 dark:bg-black/10 dark:text-black/85'
                              : 'bg-black/[0.03] text-slate-600 dark:bg-white/[0.04] dark:text-slate-300'
                          }`}
                        >
                          适用：上传多张照片分别调整，而不是用同一句提示词生成多个版本
                        </div>
                      </button>
                    </div>

                    {/* 并发数与提交后清空设置 */}
                    <div
                      ref={concurrencyStep2Ref}
                      data-concurrency-step2-box
                      data-step-active={concurrencyTourStep === 2 ? 'true' : 'false'}
                      className={`pt-3 border-t border-black/[0.06] dark:border-white/[0.07] space-y-3 transition-all ${
                        concurrencyTourStep === 2
                          ? 'p-3 rounded-2xl ring-2 ring-amber-500 bg-amber-500/[0.06] dark:bg-amber-500/[0.1]'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                            连续提交并发数
                          </div>
                          <div className="text-micro text-slate-500 dark:text-slate-400 mt-0.5">
                            后台同时并行请求的最大任务数（建议 2–4，避免触发接口 429 限流）
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="number"
                            min={1}
                            max={50}
                            inputMode="numeric"
                            data-settings-concurrency-input
                            value={concurrencyInputText}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setConcurrencyInputText(raw);
                              const parsed = Number.parseInt(raw, 10);
                              if (Number.isFinite(parsed) && parsed >= 1) {
                                setConcurrency(parsed);
                              }
                            }}
                            onBlur={() => {
                              const parsed = Number.parseInt(concurrencyInputText, 10);
                              const valid = Number.isFinite(parsed) && parsed >= 1 ? Math.min(50, parsed) : concurrency;
                              setConcurrency(valid);
                              setConcurrencyInputText(String(valid));
                            }}
                            className="w-20 h-8 px-2.5 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#f8f9fc] dark:bg-[#1a1d2a] text-center font-mono text-caption text-slate-800 dark:text-slate-100 outline-none focus:border-black dark:focus:border-white"
                          />
                          <span className="text-micro text-slate-500 dark:text-slate-400">并发</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 pt-2.5 border-t border-black/[0.04] dark:border-white/[0.05]">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                            提交任务后自动清空提示词与参考图
                          </div>
                          <div className="text-micro text-slate-500 dark:text-slate-400 mt-0.5">
                            关闭后提交仍保留当前内容方便微调；可点输入框右上角红色图标一键清空
                          </div>
                        </div>
                        <MonoSwitch
                          checked={settings.clearInputAfterSubmit !== false}
                          onChange={(value) => setSettings({ clearInputAfterSubmit: value })}
                        />
                      </div>
                    </div>
                  </section>

                  {/* Card 2: 操作与输入习惯 */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-5 space-y-4">
                    <h4 className="text-body font-bold text-slate-900 dark:text-white">
                      操作与输入习惯
                    </h4>

                    <div className="flex items-center justify-between gap-4">
                      <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                        任务提交快捷键
                      </div>
                      <div
                        ref={shortcutGooey.containerRef}
                        {...shortcutGooey.hostProps}
                        className="siluna-gooey-host flex items-center gap-1 p-1 rounded-full bg-[#f3f4f8] dark:bg-white/[0.06] shrink-0"
                      >
                        {shortcutGooey.layer}
                        {[
                          { id: 'ctrl-enter', label: 'Ctrl + Enter' },
                          { id: 'enter', label: 'Enter' },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            data-gooey-item
                            data-active={submitShortcut === opt.id ? 'true' : undefined}
                            onClick={() => setSubmitShortcut(opt.id as 'ctrl-enter' | 'enter')}
                            className={`h-7 px-3 rounded-full text-caption font-medium transition cursor-pointer whitespace-nowrap ${
                              submitShortcut === opt.id
                                ? 'bg-black text-white dark:bg-white dark:text-black shadow-2xs'
                                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 pt-3.5 border-t border-black/[0.05] dark:border-white/[0.06]">
                      <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                        鼠标滚轮直接缩放画布
                      </div>
                      <MonoSwitch
                        checked={wheelZoomDirect}
                        onChange={(value) => onToggleWheelZoomDirect(value)}
                      />
                    </div>
                    <div ref={structuredPromptRef} tabIndex={-1} data-settings-structured-prompt
                      className={`flex items-center justify-between gap-3 rounded-lg pt-3.5 text-caption border-t border-black/[0.05] dark:border-white/[0.06] ${settingsSectionRequest === 'structured-prompt' ? 'ring-2 ring-amber-500/70 ring-offset-4' : ''}`}>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 dark:text-slate-200">{STRUCTURED_PROMPT_LABEL}</div>
                        <div className="text-micro text-slate-500 dark:text-slate-400">{STRUCTURED_PROMPT_DESCRIPTION}</div>
                      </div>
                      <MonoSwitch
                        label={STRUCTURED_PROMPT_LABEL}
                        checked={settings.sendPromptAsJson !== false}
                        onChange={(value) => setSettings({ sendPromptAsJson: value })}
                      />
                    </div>
                  </section>

                  {/* Collapsible: 更多运行与隐私设置 */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowMoreGeneral(!showMoreGeneral)}
                      className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-black/[0.015] dark:hover:bg-white/[0.02] transition cursor-pointer"
                    >
                      <span className="text-caption font-semibold text-slate-800 dark:text-slate-200">
                        更多运行、网络与隐私设置
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 transition-transform ${
                          showMoreGeneral ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {showMoreGeneral && (
                      <div className="px-5 pb-5 pt-4 border-t border-black/[0.05] dark:border-white/[0.06] space-y-4 text-caption">
                        <div className="flex items-center justify-between">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            重试任务方式
                          </div>
                          <select
                            value={settings.retryMode === 'new' ? 'new' : 'overwrite'}
                            onChange={(e) =>
                              setSettings({ retryMode: e.target.value === 'new' ? 'new' : 'overwriteAll' })
                            }
                            className="h-8 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] outline-none cursor-pointer"
                          >
                            <option value="new">新建任务</option>
                            <option value="overwrite">覆盖原结果</option>
                          </select>
                        </div>

                        <div className="flex items-center justify-between">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            允许模型优化改写提示词
                          </div>
                          <MonoSwitch
                            checked={Boolean(settings.allowPromptRewrite)}
                            onChange={(value) => setSettings({ allowPromptRewrite: value })}
                          />
                        </div>

                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between">
                            <div className="font-medium text-slate-800 dark:text-slate-200">
                              网络代理
                            </div>
                            <select
                              value={networkProxy}
                              onChange={(e) => void handleProxyChange(e.target.value as 'system' | 'direct' | 'custom')}
                              className="h-8 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] outline-none cursor-pointer"
                            >
                              <option value="system">跟随系统代理</option>
                              <option value="direct">直连</option>
                              <option value="custom">自定义端口</option>
                            </select>
                          </div>

                          {networkProxy === 'custom' && (
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={customProxyUrl}
                                onChange={(e) => setCustomProxyUrl(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSaveCustomProxyUrl();
                                  }
                                }}
                                placeholder="http://127.0.0.1:7890"
                                aria-label="自定义代理地址"
                                className="flex-1 h-8 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-[#1a1d2a] font-mono text-caption text-slate-900 dark:text-white outline-none focus:border-black/40 dark:focus:border-white/40"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveCustomProxyUrl()}
                                className="h-8 px-3 rounded-xl bg-black text-white dark:bg-white dark:text-black text-caption font-semibold cursor-pointer shrink-0 hover:opacity-90 transition"
                              >
                                保存代理
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            一键隐私遮罩快捷键
                          </div>
                          <kbd className="px-3 py-1 rounded-lg bg-[#f3f4f8] dark:bg-white/[0.08] font-mono text-caption">
                            {settings.privacyModeShortcut || 'Ctrl + Shift + H'}
                          </kbd>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* AI 工具集成：直接复用手头的 MCP 组件 */}
                  <section ref={aiIntegrationRef} tabIndex={-1} data-settings-ai-integration
                    className={`rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-5 space-y-3 ${settingsSectionRequest === 'ai-integration' ? 'ring-2 ring-amber-500/70' : ''}`}>
                    <h4 className="text-body font-bold text-slate-900 dark:text-white">
                      AI 工具集成
                    </h4>
                    <McpSettingsSection />
                  </section>
                </div>
              )}

              {/* =====================================================================
                  TAB 3: 外观 (字体、缩放、图标与背景个性化)
                  ===================================================================== */}
              {activeTab === 'appearance' && (
                <div className="space-y-4">
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-5 space-y-4">
                    <div className="flex items-center justify-between gap-4 pb-3.5 border-b border-black/[0.05] dark:border-white/[0.06]">
                      <h4 className="text-body font-bold text-slate-900 dark:text-white">
                        界面字体
                      </h4>

                      <div
                        ref={fontModeGooey.containerRef}
                        {...fontModeGooey.hostProps}
                        className="siluna-gooey-host flex items-center gap-1 p-1 rounded-full bg-[#f3f4f8] dark:bg-white/[0.06] shrink-0"
                      >
                        {fontModeGooey.layer}
                        {[
                          { id: 'builtin', label: '内置字体' },
                          { id: 'system', label: '系统字体' },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            data-gooey-item
                            data-active={uiFontMode === opt.id ? 'true' : undefined}
                            onClick={() => setUiFontMode(opt.id as 'builtin' | 'system')}
                            className={`h-7 px-3.5 rounded-full text-caption font-medium transition cursor-pointer whitespace-nowrap ${
                              uiFontMode === opt.id
                                ? 'bg-black text-white dark:bg-white dark:text-black shadow-2xs'
                                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 pb-3.5 border-b border-black/[0.05] dark:border-white/[0.06]">
                      <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                        界面缩放比例
                      </div>
                      <div
                        ref={scaleGooey.containerRef}
                        {...scaleGooey.hostProps}
                        className="siluna-gooey-host flex items-center gap-1 p-1 rounded-full bg-[#f3f4f8] dark:bg-white/[0.06] shrink-0"
                      >
                        {scaleGooey.layer}
                        {(['100%', '110%', '125%', '150%'] as const).map((s) => (
                          <button
                            key={s}
                            type="button"
                            data-gooey-item
                            data-active={uiScale === s ? 'true' : undefined}
                            onClick={() => setUiScale(s)}
                            className={`h-7 px-2.5 rounded-full text-caption font-mono font-medium transition cursor-pointer ${
                              uiScale === s
                                ? 'bg-black text-white dark:bg-white dark:text-black shadow-2xs'
                                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-medium text-slate-800 dark:text-slate-200 text-caption">
                          自定义软件名称
                        </div>
                        {settings.customAppName?.trim() && (
                          <button
                            type="button"
                            onClick={() => setSettings({ customAppName: '' })}
                            className="shrink-0 h-8 px-3 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-caption font-medium transition cursor-pointer"
                          >
                            恢复默认
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        maxLength={32}
                        value={settings.customAppName ?? ''}
                        onChange={(e) => setSettings({ customAppName: e.target.value })}
                        placeholder="月帛"
                        className="w-full h-10 px-3.5 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] focus:border-black/30 dark:focus:border-white/30 outline-none text-body-sm text-slate-900 dark:text-white select-text"
                      />
                    </div>
                  </section>

                  <section
                    data-app-icon-section
                    className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-5 space-y-3.5"
                  >
                    <input
                      ref={customAppIconInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleUploadCustomAppIcon(e)}
                      className="hidden"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#f3f4f8] dark:bg-white/[0.07]">
                          <AppLogo size={20} className="h-5 w-5" />
                        </div>
                        <h4 className="text-body font-bold text-slate-900 dark:text-white shrink-0">
                          软件图标
                        </h4>
                        <span
                          data-active-app-icon-badge
                          className="px-2.5 py-0.5 rounded-full text-micro font-medium bg-[#f3f4f8] dark:bg-white/[0.07] text-slate-600 dark:text-slate-300 truncate"
                        >
                          当前：{getAppIconPreset(settings.appIcon).name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-upload-custom-app-icon
                          onClick={() => customAppIconInputRef.current?.click()}
                          className="shrink-0 h-8 px-3 rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-90 text-caption font-semibold flex items-center gap-1 transition cursor-pointer shadow-2xs"
                        >
                          <Upload className="w-3.5 h-3.5 stroke-[2]" />
                          <span>上传图标</span>
                        </button>
                        <button
                          type="button"
                          data-refresh-launcher-icon
                          onClick={() => handleSelectAppIcon(normalizeAppIconId(settings.appIcon), true)}
                          className="shrink-0 h-8 px-3 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-caption font-medium flex items-center gap-1 transition cursor-pointer"
                          title="立即保存并退出应用以刷新手机桌面图标"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>退出并刷新图标</span>
                        </button>
                        {normalizeAppIconId(settings.appIcon) !== DEFAULT_APP_ICON_ID && (
                          <button
                            type="button"
                            data-reset-app-icon
                            onClick={() => handleSelectAppIcon(DEFAULT_APP_ICON_ID)}
                            className="shrink-0 h-8 px-3 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-caption font-medium transition cursor-pointer"
                          >
                            恢复默认
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl bg-[#f8f9fc] dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.06] px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-caption font-semibold text-slate-800 dark:text-slate-200">
                          更换图标后自动退出并刷新桌面
                        </div>
                        <div className="text-micro text-slate-500 dark:text-slate-400">
                          开启后，点选新图标将同步应用内与系统图标并自动返回桌面完成刷新
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        data-auto-refresh-launcher-icon
                        aria-checked={autoRefreshLauncherIcon}
                        onClick={handleToggleAutoRefreshLauncherIcon}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                          autoRefreshLauncherIcon
                            ? 'bg-black dark:bg-white'
                            : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`h-4 w-4 rounded-full bg-white transition-transform dark:bg-slate-950 ${
                            autoRefreshLauncherIcon ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl bg-[#f8f9fc] dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.06] px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-caption font-semibold text-slate-800 dark:text-slate-200">
                          软件图标使用透明底
                        </div>
                        <div className="text-micro text-slate-500 dark:text-slate-400">
                          开启后去除图标衬底色块，直接以透明底展示水墨与书法印章图形
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        data-app-icon-transparent-bg
                        aria-checked={Boolean(settings.appIconTransparentBg)}
                        onClick={() => {
                          const nextVal = !settings.appIconTransparentBg;
                          handleSelectAppIcon(normalizeAppIconId(settings.appIcon), false, nextVal);
                        }}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                          settings.appIconTransparentBg
                            ? 'bg-black dark:bg-white'
                            : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`h-4 w-4 rounded-full bg-white transition-transform dark:bg-slate-950 ${
                            settings.appIconTransparentBg ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div
                      data-app-icon-scroll
                      className="h-[240px] sm:h-[280px] overflow-y-auto overscroll-y-contain touch-pan-y pr-1 space-y-4 rounded-xl"
                    >
                      {customAppIcons.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-caption font-semibold text-slate-500 dark:text-slate-400">
                            我的自定义图标（{customAppIcons.length}）
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {customAppIcons.map((item) => {
                              const active = normalizeAppIconId(settings.appIcon) === item.id;
                              return (
                                <div
                                  key={item.id}
                                  role="button"
                                  tabIndex={0}
                                  data-app-icon-option={item.id}
                                  aria-pressed={active}
                                  onClick={() => handleSelectAppIcon(item.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      handleSelectAppIcon(item.id);
                                    }
                                  }}
                                  className={`group relative p-3 rounded-2xl border flex flex-col items-center text-center gap-2 transition-all cursor-pointer ${
                                    active
                                      ? 'border-black dark:border-white bg-black/[0.03] dark:bg-white/[0.07] shadow-sm ring-1 ring-black/15 dark:ring-white/25'
                                      : 'border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-white/[0.03] hover:border-black/25 dark:hover:border-white/25'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    data-delete-custom-app-icon={item.id}
                                    aria-label={`删除自定义图标 ${item.name}`}
                                    title="删除此自定义图标"
                                    onClick={(e) => handleDeleteCustomAppIcon(e, item.id)}
                                    className="absolute top-1.5 left-1.5 w-5 h-5 rounded-full bg-black/55 hover:bg-rose-600 text-white flex items-center justify-center transition cursor-pointer z-10"
                                  >
                                    <Trash2 className="w-2.5 h-2.5" />
                                  </button>
                                  {active && (
                                    <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-black text-white dark:bg-white dark:text-black flex items-center justify-center">
                                      <Check className="w-2.5 h-2.5 stroke-[2.6]" />
                                    </span>
                                  )}
                                  <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 overflow-hidden bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10">
                                    <img
                                      src={item.dataUrl}
                                      alt={item.name}
                                      draggable={false}
                                      className="w-10 h-10 object-contain rounded-xl select-none"
                                    />
                                  </div>
                                  <div className="space-y-0.5 min-w-0 w-full">
                                    <div className="text-caption font-semibold text-slate-900 dark:text-white truncate">
                                      {item.name}
                                    </div>
                                    <div className="text-micro text-slate-500 dark:text-slate-400 truncate">
                                      自定义上传
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="space-y-2.5">
                        <div className="text-caption font-semibold text-slate-500 dark:text-slate-400">
                          东方水墨甲骨系列（默认古印朱砂红）
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          {APP_ICON_PRESETS.filter((item) => item.group === 'calligraphy').map((item) => {
                            const active = normalizeAppIconId(settings.appIcon) === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                data-app-icon-option={item.id}
                                aria-pressed={active}
                                onClick={() => handleSelectAppIcon(item.id)}
                                className={`group relative p-3 rounded-2xl border flex flex-col items-center text-center gap-2 transition-all cursor-pointer ${
                                  active
                                    ? 'border-black dark:border-white bg-black/[0.03] dark:bg-white/[0.07] shadow-sm ring-1 ring-black/15 dark:ring-white/25'
                                    : 'border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-white/[0.03] hover:border-black/25 dark:hover:border-white/25'
                                }`}
                              >
                                {active && (
                                  <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-black text-white dark:bg-white dark:text-black flex items-center justify-center">
                                    <Check className="w-2.5 h-2.5 stroke-[2.6]" />
                                  </span>
                                )}
                                <div
                                  className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 overflow-hidden transition-transform group-hover:scale-105 ${
                                    settings.appIconTransparentBg
                                      ? 'bg-transparent ring-1 ring-dashed ring-black/15 dark:ring-white/20'
                                      : item.previewBgClass
                                  }`}
                                >
                                  <img
                                    src={item.src}
                                    alt={item.name}
                                    draggable={false}
                                    className="w-9 h-9 object-contain select-none"
                                  />
                                </div>
                                <div className="space-y-0.5 min-w-0 w-full">
                                  <div className="text-caption font-semibold text-slate-900 dark:text-white truncate">
                                    {item.name}
                                  </div>
                                  <div className="text-micro text-slate-500 dark:text-slate-400 truncate">
                                    {item.subtitle}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-2.5 pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
                        <div className="text-caption font-semibold text-slate-500 dark:text-slate-400">
                          软件历史图标
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {APP_ICON_PRESETS.filter((item) => item.group === 'history').map((item) => {
                            const active = normalizeAppIconId(settings.appIcon) === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                data-app-icon-option={item.id}
                                aria-pressed={active}
                                onClick={() => handleSelectAppIcon(item.id)}
                                className={`group relative p-2.5 rounded-2xl border flex items-center gap-2.5 text-left transition-all cursor-pointer ${
                                  active
                                    ? 'border-black dark:border-white bg-black/[0.03] dark:bg-white/[0.07] shadow-sm ring-1 ring-black/15 dark:ring-white/25'
                                    : 'border-black/[0.08] dark:border-white/[0.1] bg-[#f8f9fc] dark:bg-white/[0.03] hover:border-black/25 dark:hover:border-white/25'
                                }`}
                              >
                                <div
                                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 overflow-hidden ${
                                    settings.appIconTransparentBg
                                      ? 'bg-transparent ring-1 ring-dashed ring-black/15 dark:ring-white/20'
                                      : item.previewBgClass
                                  }`}
                                >
                                  <img
                                    src={item.src}
                                    alt={item.name}
                                    draggable={false}
                                    className={`w-8 h-8 object-contain select-none ${
                                      item.id === 'oracle-moon-ios' ? 'rounded-[22%]' : ''
                                    }`}
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-caption font-semibold text-slate-900 dark:text-white truncate">
                                      {item.name}
                                    </span>
                                    {active && (
                                      <Check className="w-3.5 h-3.5 shrink-0 text-slate-900 dark:text-white stroke-[2.4]" />
                                    )}
                                  </div>
                                  <div className="text-micro text-slate-500 dark:text-slate-400 truncate">
                                    {item.subtitle}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {/* =====================================================================
                  TAB 4: 数据 (全面去蓝去杂色，统一黑白暖灰触感)
                  ===================================================================== */}
              {activeTab === 'data' && (
                <div className="space-y-4">
                  {/* 本地存储：复用正式设置页的数据目录组件 */}
                  {isTauri ? (
                    <StorageInfoSection key={storageVersion} />
                  ) : (
                    <p className="text-caption text-slate-400">存储信息仅在桌面端可见。</p>
                  )}

                  {/* 导入导出并排卡片（纯黑白勾选框） */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-4 space-y-3 flex flex-col justify-between">
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2 text-body font-bold text-slate-900 dark:text-white">
                          <Download className="w-4 h-4 text-slate-500" />
                          <span>导出数据备份</span>
                        </div>
                        <div className="flex flex-col gap-2 pt-1">
                          <MonoCheckbox
                            checked={exportIncludeConfig}
                            onChange={setExportIncludeConfig}
                            label="包含配置（不含 API Key）"
                          />
                          <MonoCheckbox
                            checked={exportIncludeTasks}
                            onChange={setExportIncludeTasks}
                            label="包含任务和图片"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleExportData()}
                        className="w-full h-9 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-caption font-semibold transition cursor-pointer"
                      >
                        导出所选数据
                      </button>
                    </section>

                    <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-4 space-y-3 flex flex-col justify-between">
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2 text-body font-bold text-slate-900 dark:text-white">
                          <Upload className="w-4 h-4 text-slate-500" />
                          <span>从 ZIP 恢复导入</span>
                        </div>
                        <div className="flex flex-col gap-2 pt-1">
                          <MonoCheckbox
                            checked={importIncludeConfig}
                            onChange={setImportIncludeConfig}
                            label="包含配置"
                          />
                          <MonoCheckbox
                            checked={importIncludeTasks}
                            onChange={setImportIncludeTasks}
                            label="包含任务和图片"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => importInputRef.current?.click()}
                        className="w-full h-9 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-caption font-semibold transition cursor-pointer"
                      >
                        从 ZIP 导入所选数据
                      </button>
                      <input
                        ref={importInputRef}
                        type="file"
                        accept=".zip,application/zip,application/x-zip-compressed,application/octet-stream"
                        multiple
                        className="sr-only"
                        onChange={(e) => void handleImportData(e)}
                      />
                    </section>
                  </div>

                  {/* 克制高级感清除数据卡片（告别大块粉红背景） */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-caption font-bold text-rose-600 dark:text-rose-400">
                        <ShieldAlert className="w-4 h-4" />
                        <span>清除本地数据（不可逆操作）</span>
                      </div>
                      <div className="flex items-center gap-4">
                        <MonoCheckbox
                          checked={clearIncludeConfig}
                          onChange={setClearIncludeConfig}
                          label="包含配置"
                        />
                        <MonoCheckbox
                          checked={clearIncludeTasks}
                          onChange={setClearIncludeTasks}
                          label="包含任务和图片"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleClearData}
                      disabled={!clearIncludeConfig && !clearIncludeTasks}
                      className="h-8.5 px-4 rounded-full border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-caption font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-default"
                    >
                      清空所选数据
                    </button>
                  </section>
                </div>
              )}

              {/* =====================================================================
                  TAB 5: 关于 (品牌名片化 + 精简列表 + 修正矛盾文案)
                  ===================================================================== */}
              {activeTab === 'about' && (
                <div className="space-y-4">
                  {/* 品牌名片卡 */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow p-5 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div
                        className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 overflow-hidden ${getAppIconPreset(settings.appIcon).previewBgClass}`}
                      >
                        <AppLogo
                          size={isMobile ? 42 : 40}
                          variant={isMobile ? 'mobile' : 'desktop'}
                          className={isMobile ? 'w-[42px] h-[42px]' : 'w-10 h-10'}
                        />
                      </div>
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <h4 className="text-title font-bold text-slate-900 dark:text-white">
                            {settings.customAppName?.trim() || '月帛'}
                          </h4>
                          <button
                            type="button"
                            onClick={() => void handleCheckUpdate(true)}
                            disabled={updateCheckStatus === 'checking'}
                            title="点击快速检查版本更新"
                            className="px-2 py-0.5 rounded-full text-caption font-mono text-slate-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-slate-700 dark:hover:text-slate-200 tabular-nums transition cursor-pointer disabled:opacity-60"
                          >
                            v{__APP_VERSION__}
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (appUpdate.phase === 'ready') {
                          void runAppUpdateInstall();
                          return;
                        }
                        void handleCheckUpdate();
                      }}
                      disabled={updateCheckStatus === 'checking' || appUpdate.phase === 'checking'}
                      className="h-9 px-4 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-semibold flex items-center gap-1.5 hover:opacity-90 transition cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-60 disabled:cursor-default"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          updateCheckStatus === 'checking' ||
                          appUpdate.phase === 'checking' ||
                          appUpdate.phase === 'downloading'
                            ? 'animate-spin'
                            : ''
                        }`}
                      />
                      <span>
                        {appUpdate.phase === 'ready'
                          ? `立即安装 v${appUpdate.info?.version ?? ''}`
                          : appUpdate.phase === 'downloading'
                          ? `下载中 ${progressPercent(appUpdate.progress) ?? 0}%`
                          : updateCheckStatus === 'checking' || appUpdate.phase === 'checking'
                          ? '检查中...'
                          : updateCheckStatus === 'available' || appUpdate.phase === 'available'
                          ? `下载新版本 v${appUpdate.info?.version ?? ''}`
                          : updateCheckStatus === 'latest'
                          ? '已是最新版本'
                          : '检查更新'}
                      </span>
                    </button>
                  </section>

                  {updateCheckMessage && (
                    <p
                      className={`px-1 text-caption ${
                        updateCheckStatus === 'error' ? 'text-red-500' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {updateCheckMessage}
                    </p>
                  )}

                  {/* 精简支持与文档列表 */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] soft-card-shadow divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    <button
                      type="button"
                      data-open-usage-manual
                      onClick={() => {
                        onClose();
                        useStore.getState().setBeginnerGuideModalOpen(true);
                      }}
                      className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-black/[0.015] dark:hover:bg-white/[0.02] transition cursor-pointer text-left"
                    >
                      <div className="flex items-center gap-3">
                        <BookOpen className="w-4 h-4 text-slate-400" />
                        <div>
                          <div className="text-caption font-semibold text-slate-800 dark:text-slate-200">
                            使用说明与常见问题
                          </div>
                          <div className="text-micro text-slate-400 mt-0.5">
                            打开六项快速上手、详细使用说明与常见报错解答
                          </div>
                        </div>
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>

                    <a
                      href={REPO_ISSUES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-open-github-issues
                      onClick={(e) => {
                        e.preventDefault();
                        void openExternal(REPO_ISSUES_URL);
                      }}
                      className="px-5 py-3.5 flex items-center justify-between hover:bg-black/[0.015] dark:hover:bg-white/[0.02] transition"
                    >
                      <div className="flex items-center gap-3">
                        <MessageSquare className="w-4 h-4 text-slate-400" />
                        <div>
                          <div className="text-caption font-semibold text-slate-800 dark:text-slate-200">
                            反馈问题与功能建议
                          </div>
                          <div className="text-micro text-slate-400 mt-0.5 font-mono">
                            GitHub Issues · meiyoutou/siluna-workbench
                          </div>
                        </div>
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </a>
                  </section>

                  {/* 开源许可（默认折叠详情） */}
                  <section className="rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.07] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowLicenseDetails(!showLicenseDetails)}
                      className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-black/[0.015] dark:hover:bg-white/[0.02] transition cursor-pointer"
                    >
                      <span className="text-caption font-medium text-slate-600 dark:text-slate-300">
                        开源协议与第三方许可（MIT License）
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 transition-transform ${
                          showLicenseDetails ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {showLicenseDetails && (
                      <div className="px-5 pb-4 pt-2 border-t border-black/[0.04] dark:border-white/[0.05] text-caption text-slate-400 leading-relaxed">
                        本项目基于上游 MIT 许可协议继续开发，集成 Lucide Icons 与开源字体子集（SIL OFL 1.1），完整许可文本随安装包附带。
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowFontLicenses(true)}
                      className="w-full px-5 py-3 border-t border-black/[0.04] dark:border-white/[0.05] flex items-center justify-between text-left hover:bg-black/[0.015] dark:hover:bg-white/[0.02] transition cursor-pointer"
                    >
                      <span className="text-caption font-medium text-slate-600 dark:text-slate-300">
                        字体许可
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  </section>
                </div>
              )}
            </div>

            {/* =====================================================================
                STICKY BOTTOM ACTION FOOTER (含未保存防误关保护)
                ===================================================================== */}
            <div className="h-[60px] px-6 border-t border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#161822] flex items-center justify-between gap-4 shrink-0">
              {confirmCloseUnsaved && hasUnsavedChanges ? (
                <>
                  <span className="text-caption font-medium text-amber-600 dark:text-amber-400 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>当前 API 配置有修改尚未保存，确定直接关闭吗？</span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        handleResetOrCancelNew();
                        onClose();
                      }}
                      className="h-8.5 px-3.5 rounded-full border border-black/[0.1] dark:border-white/[0.12] text-slate-600 dark:text-slate-300 text-caption font-medium hover:bg-black/5 cursor-pointer"
                    >
                      放弃并关闭
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveProfile(true)}
                      className="h-8.5 px-4 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-semibold hover:opacity-90 cursor-pointer"
                    >
                      保存并关闭
                    </button>
                  </div>
                </>
              ) : activeTab === 'api' ? (
                <>
                  <div className="flex items-center gap-2 text-caption min-w-0">
                    {saveFeedback === 'saved' ? (
                      <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>已保存并立即生效！可在顶部下拉栏随时切换</span>
                      </span>
                    ) : hasUnsavedChanges ? (
                      <span className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-medium">
                        <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                        <span className="truncate">
                          {isCreatingNew ? '正在新建配置，填写后请点击右侧保存' : '当前配置有修改尚未保存'}
                        </span>
                      </span>
                    ) : (
                      <span className="text-slate-400 truncate">
                        当前使用「{currentSavedProfile.name}」<span className="hidden sm:inline"> · 修改内容后点击右侧保存</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    {hasUnsavedChanges && (
                      <button
                        type="button"
                        onClick={handleResetOrCancelNew}
                        className="h-9 px-3.5 rounded-full border border-black/[0.1] dark:border-white/[0.12] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-slate-600 dark:text-slate-300 text-caption font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{isCreatingNew ? '取消新建' : '撤销修改'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleSaveProfile(false)}
                      className="h-9 px-5 rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-90 active:scale-[0.98] text-caption font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-sm whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{isCreatingNew ? '保存新增配置' : '保存此配置'}</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="ml-auto">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-9 px-5 rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-90 text-caption font-semibold transition cursor-pointer"
                  >
                    完成
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          INLINE IMPORT MODAL (Share Link ?apiUrl=... or .ppconfig JSON)
          ========================================================================= */}
      {isImportModalOpen && (
        <div
          onClick={() => setIsImportModalOpen(false)}
          className="fixed inset-0 z-60 bg-black/35 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[480px] max-w-[94vw] rounded-2xl bg-white dark:bg-[#181b26] border border-black/10 dark:border-white/10 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-body font-bold text-slate-900 dark:text-white">
                粘贴配置链接或 .ppconfig 内容导入
              </h4>
              <button
                onClick={() => setIsImportModalOpen(false)}
                className="w-7 h-7 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="在此粘贴配置链接（如 siluna://import?apiUrl=https://...&apiKey=sk-...）或 JSON 内容..."
              className="w-full p-3 rounded-xl border border-black/10 dark:border-white/10 bg-[#f8f9fc] dark:bg-[#10121a] font-mono text-caption outline-none resize-none"
            />
            {importError && (
              <div className="text-caption text-rose-500 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{importError}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-caption font-medium text-slate-600 dark:text-slate-300 hover:underline flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>从本地文件读取</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(false)}
                  className="h-8 px-3.5 rounded-full text-caption text-slate-500 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleParseImportPayload}
                  className="h-8 px-4 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-semibold cursor-pointer hover:opacity-90"
                >
                  解析并填入
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          内置预设模板选择下拉框（PopMenu 锚定下拉 + 实时遵循自定义文字/起始编号）
          ========================================================================= */}
      <PopMenu
        open={isLrPresetPickerOpen}
        anchorRef={lrPresetSelectRef}
        width={332}
        onClose={() => setIsLrPresetPickerOpen(false)}
      >
        <div data-lr-preset-dropdown className="space-y-1 p-1">
          {LIGHTROOM_PRESETS.map((preset) => {
            const isSelected = fileNaming.preset === preset.id;
            const hasCustomTextOverride =
              fileNaming.customText.trim() !== '' && fileNaming.customText.trim() !== 'DSC';
            const hasCustomStartOverride = fileNaming.startNumber !== 1;
            const sampleOriginalFileName =
              preset.id === 'filename' && !hasCustomTextOverride && !hasCustomStartOverride
                ? 'IMG_0001.jpg'
                : preset.id === 'custom_name_original' && !hasCustomStartOverride
                  ? 'IMG_0088.jpg'
                  : undefined;
            const effectiveTemplate =
              preset.id === 'custom_template'
                ? fileNaming.template && fileNaming.template !== '{custom_text}_{seq:0001}'
                  ? fileNaming.template
                  : preset.template
                : preset.template;
            const itemPreview = formatLightroomFileStem(
              {
                ...fileNaming,
                renameEnabled: true,
                preset: preset.id,
                template: effectiveTemplate,
              },
              {
                index: 0,
                originalFileName: sampleOriginalFileName,
                timestamp: new Date(2026, 3, 12, 14, 30, 5),
                title: fileNaming.metaTitle || '月色山水',
                author: fileNaming.metaAuthor || 'Siluna',
                camera: fileNaming.metaCamera || 'ILCE-7RM5',
                iso: fileNaming.metaIso || 'ISO100',
                dimensions: '1024x1024',
                copyName: fileNaming.copyName || '副本',
              },
            );
            return (
              <button
                key={preset.id}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                data-lr-preset-option={preset.id}
                onClick={() => {
                  updateFileNaming({
                    preset: preset.id,
                    ...(preset.id !== 'custom_template'
                      ? { template: preset.template }
                      : {}),
                  });
                  setIsLrPresetPickerOpen(false);
                  if (preset.id === 'custom_template') {
                    setIsLrTemplateEditorOpen(true);
                  }
                }}
                className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  isSelected
                    ? 'bg-black text-white dark:bg-white dark:text-black shadow-2xs'
                    : 'text-slate-800 dark:text-slate-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                <span className="text-caption font-semibold truncate">{preset.label}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`text-micro font-mono px-1.5 py-0.5 rounded-md max-w-[168px] truncate ${
                      isSelected
                        ? 'bg-white/15 text-white dark:bg-black/10 dark:text-black'
                        : 'bg-black/[0.05] dark:bg-white/[0.08] text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {itemPreview}.jpg
                  </span>
                  {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.4] shrink-0" />}
                </div>
              </button>
            );
          })}
        </div>
      </PopMenu>

      {/* =========================================================================
          文件名模板编辑器弹窗（点击分类下拉框选择预设或插入变量）
          ========================================================================= */}
      {isLrTemplateEditorOpen && (
        <div
          onClick={() => {
            setIsLrEditorPresetOpen(false);
            setLrOpenTokenCategory(null);
            setIsLrTemplateEditorOpen(false);
          }}
          className="fixed inset-0 z-60 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            data-lr-template-editor
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[540px] max-h-[88dvh] overflow-y-auto no-scrollbar rounded-2xl bg-white dark:bg-[#181b26] border border-black/10 dark:border-white/10 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-body font-bold text-slate-900 dark:text-white">
                文件名模板编辑器
              </h4>
              <button
                type="button"
                data-lr-template-editor-close
                onClick={() => {
                  setIsLrEditorPresetOpen(false);
                  setLrOpenTokenCategory(null);
                  setIsLrTemplateEditorOpen(false);
                }}
                className="w-7 h-7 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 预设模板切换下拉框 + 实时示例输出 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-micro font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  预设模板
                </label>
                <button
                  ref={lrEditorPresetSelectRef}
                  type="button"
                  data-lr-editor-preset-select
                  aria-haspopup="menu"
                  aria-expanded={isLrEditorPresetOpen}
                  onClick={() => {
                    setLrOpenTokenCategory(null);
                    setIsLrEditorPresetOpen((v) => !v);
                  }}
                  className="w-full h-9 px-3 rounded-xl bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 hover:border-black/25 dark:hover:border-white/25 text-caption text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 transition cursor-pointer"
                >
                  <span className="truncate font-medium">
                    {LIGHTROOM_PRESETS.find((p) => p.id === fileNaming.preset)?.label ?? '自定义模板…'}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                      isLrEditorPresetOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                <PopMenu
                  open={isLrEditorPresetOpen}
                  anchorRef={lrEditorPresetSelectRef}
                  width={310}
                  onClose={() => setIsLrEditorPresetOpen(false)}
                >
                  <div className="space-y-1 p-1">
                    {LIGHTROOM_PRESETS.map((preset) => {
                      const isSelected = fileNaming.preset === preset.id;
                      const itemPreview = formatLightroomFileStem(
                        {
                          ...fileNaming,
                          renameEnabled: true,
                          preset: preset.id,
                          template:
                            preset.id === 'custom_template'
                              ? fileNaming.template && fileNaming.template !== '{custom_text}_{seq:0001}'
                                ? fileNaming.template
                                : preset.template
                              : preset.template,
                        },
                        {
                          index: 0,
                          originalFileName:
                            preset.id === 'filename' &&
                            fileNaming.customText.trim() === 'DSC' &&
                            fileNaming.startNumber === 1
                              ? 'IMG_0001.jpg'
                              : preset.id === 'custom_name_original' && fileNaming.startNumber === 1
                                ? 'IMG_0088.jpg'
                                : undefined,
                          timestamp: new Date(2026, 3, 12, 14, 30, 5),
                          title: fileNaming.metaTitle || '月色山水',
                          author: fileNaming.metaAuthor || 'Siluna',
                          camera: fileNaming.metaCamera || 'ILCE-7RM5',
                          iso: fileNaming.metaIso || 'ISO100',
                          dimensions: '1024x1024',
                          copyName: fileNaming.copyName || '副本',
                        },
                      );
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isSelected}
                          onClick={() => {
                            updateFileNaming({
                              preset: preset.id,
                              template: preset.template,
                            });
                            setIsLrEditorPresetOpen(false);
                          }}
                          className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                            isSelected
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'text-slate-800 dark:text-slate-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          <span className="text-caption font-semibold truncate">{preset.label}</span>
                          <span
                            className={`text-micro font-mono px-1.5 py-0.5 rounded-md max-w-[150px] truncate ${
                              isSelected
                                ? 'bg-white/15 text-white dark:bg-black/10 dark:text-black'
                                : 'bg-black/[0.05] dark:bg-white/[0.08] text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {itemPreview}.jpg
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </PopMenu>
              </div>

              <div>
                <label className="block text-micro font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  示例输出
                </label>
                <div className="h-9 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.05] px-3 flex items-center justify-between gap-2">
                  <span
                    data-lr-editor-preview
                    className="text-caption font-mono font-bold text-slate-900 dark:text-white truncate"
                  >
                    {lrPreviewStem}.jpg
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateFileNaming({
                        preset: 'custom_name_seq',
                        template: '{custom_text}_{seq:0001}',
                      })
                    }
                    className="h-6 px-2 rounded-full bg-white dark:bg-white/[0.08] text-micro font-medium text-slate-600 dark:text-slate-300 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition cursor-pointer shrink-0"
                  >
                    重置
                  </button>
                </div>
              </div>
            </div>

            {/* 模板公式编辑框 */}
            <div>
              <label className="block text-micro font-semibold text-slate-600 dark:text-slate-300 mb-1">
                模板表达式
              </label>
              <input
                type="text"
                data-lr-template-input
                value={fileNaming.template}
                onChange={(e) =>
                  updateFileNaming({
                    preset: 'custom_template',
                    template: e.target.value,
                  })
                }
                placeholder="{date:YYYYMMDD}_{custom_text}_{seq:0001}"
                className="w-full h-9 px-3 rounded-xl bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 font-mono text-caption text-slate-800 dark:text-slate-100 outline-none focus:border-black dark:focus:border-white"
              />
            </div>

            {/* 变量分类下拉选择插入面板（点击下拉框选择变量直接插入） */}
            <div className="space-y-1.5">
              <div className="text-micro font-semibold text-slate-600 dark:text-slate-300">
                插入命名变量（点击下拉框选择插入）
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    { key: 'image', title: '图像名称' },
                    { key: 'sequence', title: '编号序号' },
                    { key: 'datetime', title: '日期与时间' },
                    { key: 'metadata', title: '元数据与自定义文字' },
                  ] as const
                ).map((group) => {
                  const groupTokens = LIGHTROOM_TEMPLATE_TOKENS.filter((t) => t.category === group.key);
                  const isOpenGroup = lrOpenTokenCategory === group.key;
                  const anchorRef = lrTokenCategoryRefs[group.key];
                  return (
                    <div key={group.key}>
                      <button
                        ref={anchorRef}
                        type="button"
                        data-lr-token-group-select={group.key}
                        aria-haspopup="menu"
                        aria-expanded={isOpenGroup}
                        onClick={() => {
                          setIsLrEditorPresetOpen(false);
                          setLrOpenTokenCategory((prev) => (prev === group.key ? null : group.key));
                        }}
                        className="w-full h-9 px-3 rounded-xl bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 hover:border-black/25 dark:hover:border-white/25 text-caption text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 transition cursor-pointer"
                      >
                        <span className="font-medium truncate">{group.title}</span>
                        <span className="inline-flex items-center gap-1 text-micro text-slate-400 shrink-0">
                          <span>选择插入</span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform ${isOpenGroup ? 'rotate-180' : ''}`}
                          />
                        </span>
                      </button>
                      <PopMenu
                        open={isOpenGroup}
                        anchorRef={anchorRef}
                        width={260}
                        onClose={() => setLrOpenTokenCategory(null)}
                      >
                        <div className="space-y-1 p-1">
                          {groupTokens.map((item) => (
                            <button
                              key={item.token}
                              type="button"
                              role="menuitem"
                              data-lr-insert-token={item.token}
                              onClick={() => {
                                const current = fileNaming.template.trim();
                                const nextTemplate = current ? `${current}_${item.token}` : item.token;
                                updateFileNaming({
                                  preset: 'custom_template',
                                  template: nextTemplate,
                                });
                                setLrOpenTokenCategory(null);
                              }}
                              className="w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-800 dark:text-slate-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                            >
                              <span className="text-caption font-medium truncate">+ {item.label}</span>
                              <span className="text-micro font-mono text-slate-400 shrink-0">
                                {item.example}
                              </span>
                            </button>
                          ))}
                        </div>
                      </PopMenu>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 元数据默认值与编号设置 */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.07]">
              <div>
                <label className="block text-micro text-slate-500 dark:text-slate-400 mb-1">
                  自定义文字
                </label>
                <input
                  type="text"
                  value={fileNaming.customText}
                  onChange={(e) => updateFileNaming({ customText: e.target.value })}
                  placeholder="DSC"
                  className="w-full h-8 px-2.5 rounded-lg bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 text-micro font-mono text-slate-800 dark:text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-micro text-slate-500 dark:text-slate-400 mb-1">
                  副本名称
                </label>
                <input
                  type="text"
                  value={fileNaming.copyName}
                  onChange={(e) => updateFileNaming({ copyName: e.target.value })}
                  placeholder="副本"
                  className="w-full h-8 px-2.5 rounded-lg bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 text-micro font-mono text-slate-800 dark:text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-micro text-slate-500 dark:text-slate-400 mb-1">
                  起始编号
                </label>
                <input
                  type="number"
                  min={0}
                  max={999999}
                  value={fileNaming.startNumber}
                  onChange={(e) =>
                    updateFileNaming({
                      startNumber: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                    })
                  }
                  className="w-full h-8 px-2.5 rounded-lg bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 text-micro font-mono text-slate-800 dark:text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-micro text-slate-500 dark:text-slate-400 mb-1">
                  元数据：作者
                </label>
                <input
                  type="text"
                  value={fileNaming.metaAuthor}
                  onChange={(e) => updateFileNaming({ metaAuthor: e.target.value })}
                  placeholder="Siluna"
                  className="w-full h-8 px-2.5 rounded-lg bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 text-micro font-mono text-slate-800 dark:text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-micro text-slate-500 dark:text-slate-400 mb-1">
                  元数据：相机型号
                </label>
                <input
                  type="text"
                  value={fileNaming.metaCamera}
                  onChange={(e) => updateFileNaming({ metaCamera: e.target.value })}
                  placeholder="ILCE-7RM5"
                  className="w-full h-8 px-2.5 rounded-lg bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 text-micro font-mono text-slate-800 dark:text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-micro text-slate-500 dark:text-slate-400 mb-1">
                  元数据：ISO
                </label>
                <input
                  type="text"
                  value={fileNaming.metaIso}
                  onChange={(e) => updateFileNaming({ metaIso: e.target.value })}
                  placeholder="ISO100"
                  className="w-full h-8 px-2.5 rounded-lg bg-[#f8f9fc] dark:bg-[#10121a] border border-black/10 dark:border-white/10 text-micro font-mono text-slate-800 dark:text-slate-100 outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                data-lr-template-editor-done
                onClick={() => setIsLrTemplateEditorOpen(false)}
                className="h-8.5 px-5 rounded-full bg-black text-white dark:bg-white dark:text-black text-caption font-semibold cursor-pointer hover:opacity-90"
              >
                完成并应用模板
              </button>
            </div>
          </div>
        </div>
      )}

      {showFontLicenses && (
        <FontLicensesModal scrollBoundaryRef={modalRef} onClose={() => setShowFontLicenses(false)} />
      )}
    </div>
  );
};
