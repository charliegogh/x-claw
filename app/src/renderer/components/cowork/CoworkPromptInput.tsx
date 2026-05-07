import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { StopIcon } from '@heroicons/react/24/solid';
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useDispatch, useSelector } from 'react-redux';

import { configService } from '../../services/config';
import { coworkService } from '../../services/cowork';
import { i18nService } from '../../services/i18n';
import { skillService } from '../../services/skill';
import { RootState } from '../../store';
import { clearDraftAttachments, setDraftPrompt } from '../../store/slices/coworkSlice';
import { setSelectedModel, type Model } from '../../store/slices/modelSlice';
import { setSkills/*, toggleActiveSkill*/ } from '../../store/slices/skillSlice';
import { CoworkImageAttachment } from '../../types/cowork';
import { Skill } from '../../types/skill';
import { ProviderRegistry } from '@shared/providers/constants';
import PaperClipIcon from '../icons/PaperClipIcon';
import XMarkIcon from '../icons/XMarkIcon';
import ModelSelector from '../ModelSelector';
import {
  ActiveSkillBadge,
  // SkillsButton,
} from '../skills';

/** In-memory attachments (File is not Redux-persisted). Keyed by draftKey in component state. */
type LocalImageAttachment = {
  id: string;
  kind: 'image';
  file: File;
  name: string;
  sizeBytes: number;
  dataUrl: string;
};

type LocalFileAttachment = {
  id: string;
  kind: 'file';
  file: File;
  name: string;
  sizeBytes: number;
  /** Optional extracted text for non-image files (used to inline into prompt). */
  textContent?: string;
  textTruncated?: boolean;
  mimeType?: string;
  /** Optional native path when available (Electron). */
  path?: string;
};

type LocalAttachment = LocalImageAttachment | LocalFileAttachment;

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
]);

const isImagePath = (filePath: string): boolean => {
  const dotIndex = filePath.lastIndexOf('.');
  if (dotIndex === -1) return false;
  const ext = filePath.slice(dotIndex).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
};

const getFileNameFromPath = (path: string): string => {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] || path;
};

const isImageMimeType = (mimeType: string): boolean => {
  return mimeType.startsWith('image/');
};

const extractBase64FromDataUrl = (dataUrl: string): { mimeType: string; base64Data: string } | null => {
  const match = /^data:(.+);base64,(.*)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], base64Data: match[2] };
};

/** Approximate decoded byte length from a data URL (for display when File blob is unavailable). */
const approxSizeBytesFromDataUrl = (dataUrl: string): number => {
  const extracted = extractBase64FromDataUrl(dataUrl);
  if (!extracted) return 0;
  return Math.floor((extracted.base64Data.length * 3) / 4);
};

const MAX_INLINE_TEXT_BYTES = 250_000; // ~250KB of raw text before truncation
const MAX_INLINE_TEXT_CHARS = 200_000; // safety guard after decoding

const decodeBase64ToUtf8 = (base64Data: string): string => {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
};

const shouldInlineAsText = (mimeType: string, fileName: string): boolean => {
  const mt = (mimeType || '').toLowerCase();
  if (mt.startsWith('text/')) return true;
  if (mt === 'application/json' || mt === 'application/xml' || mt === 'application/x-yaml') return true;
  // Fallback by extension for common text-like files
  const lower = (fileName || '').toLowerCase();
  return (
    lower.endsWith('.md')
    || lower.endsWith('.txt')
    || lower.endsWith('.json')
    || lower.endsWith('.yaml')
    || lower.endsWith('.yml')
    || lower.endsWith('.xml')
    || lower.endsWith('.csv')
    || lower.endsWith('.log')
    || lower.endsWith('.ts')
    || lower.endsWith('.tsx')
    || lower.endsWith('.js')
    || lower.endsWith('.jsx')
    || lower.endsWith('.py')
    || lower.endsWith('.java')
    || lower.endsWith('.go')
    || lower.endsWith('.rs')
    || lower.endsWith('.sh')
    || lower.endsWith('.ps1')
  );
};

const FILE_PICK_LOG = '[CoworkPromptInput:filePick]';

function logFilePick(step: string, detail?: Record<string, unknown>): void {
  if (detail === undefined) {
    console.log(FILE_PICK_LOG, step);
  } else {
    console.log(FILE_PICK_LOG, step, detail);
  }
}

/** Reads a local file via preload `window.electronAPI.readFileAsDataUrl` (path as string for IPC). */
const readLocalFileAsDataUrl = async (
  filePath: string,
): Promise<{ success: boolean; dataUrl?: string; error?: string }> => {
  const fn = window.electronAPI?.readFileAsDataUrl;
  logFilePick('readLocalFileAsDataUrl:start', {
    hasBridge: !!fn,
    filePath,
  });
  if (!fn) {
    logFilePick('readLocalFileAsDataUrl:skip', { reason: 'readFileAsDataUrl not available' });
    return { success: false, error: 'readFileAsDataUrl not available' };
  }
  const out = await fn(filePath);
  logFilePick('readLocalFileAsDataUrl:done', {
    filePath,
    success: out.success,
    hasDataUrl: !!out.dataUrl,
    error: out.error,
  });
  return out;
};

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const isImageFile = (file: File): boolean => {
  if (file.type && isImageMimeType(file.type)) return true;
  return isImagePath(file.name);
};

const safeInlineTextFromFile = async (file: File): Promise<{ text: string; truncated: boolean } | null> => {
  if (!shouldInlineAsText(file.type, file.name)) return null;
  try {
    const slice = file.size > MAX_INLINE_TEXT_BYTES ? file.slice(0, MAX_INLINE_TEXT_BYTES) : file;
    const text = await (slice as Blob).text();
    const clipped = text.length > MAX_INLINE_TEXT_CHARS ? text.slice(0, MAX_INLINE_TEXT_CHARS) : text;
    const truncated = file.size > MAX_INLINE_TEXT_BYTES || clipped.length !== text.length;
    return { text: clipped, truncated };
  } catch {
    return null;
  }
};

const getSkillDirectoryFromPath = (skillPath: string): string => {
  const normalized = skillPath.trim().replace(/\\/g, '/');
  return normalized.replace(/\/SKILL\.md$/i, '') || normalized;
};

const buildInlinedSkillPrompt = (skill: Skill): string => {
  const skillDirectory = getSkillDirectoryFromPath(skill.skillPath);
  return [
    `## Skill: ${skill.name}`,
    '<skill_context>',
    `  <location>${skill.skillPath}</location>`,
    `  <directory>${skillDirectory}</directory>`,
    '  <path_rules>',
    '    Resolve relative file references from this skill against <directory>.',
    '    Do not assume skills are under the current workspace directory.',
    '  </path_rules>',
    '</skill_context>',
    '',
    skill.prompt,
  ].join('\n');
};

const SEND_SHORTCUT_OPTIONS = [
  { value: 'Enter', label: 'Enter', labelMac: 'Enter' },
  { value: 'Shift+Enter', label: 'Shift+Enter', labelMac: 'Shift+Enter' },
  { value: 'Ctrl+Enter', label: 'Ctrl+Enter', labelMac: 'Cmd+Enter' },
  { value: 'Alt+Enter', label: 'Alt+Enter', labelMac: 'Option+Enter' },
] as const;

const isMacPlatform = navigator.platform.includes('Mac');
const DEFAULT_SEND_SHORTCUT = 'Enter';

const getSendShortcutLabel = (value: string): string => {
  const option = SEND_SHORTCUT_OPTIONS.find((item) => item.value === value);
  if (!option) return value;
  return isMacPlatform ? option.labelMac : option.label;
};

export interface CoworkPromptInputRef {
  /** 设置输入框值 */
  setValue: (value: string) => void;
  /** 设置图片附件（用于重新编辑消息时还原图片） */
  setImageAttachments: (images: CoworkImageAttachment[]) => void;
  /** 聚焦输入框 */
  focus: () => void;
}

interface CoworkPromptInputProps {
  onSubmit: (prompt: string, skillPrompt?: string, imageAttachments?: CoworkImageAttachment[]) => boolean | void | Promise<boolean | void>;
  onStop?: () => void;
  isStreaming?: boolean;
  placeholder?: string;
  disabled?: boolean;
  size?: 'normal' | 'large' | 'medium';
  showModelSelector?: boolean;
  onManageSkills?: () => void;
  sessionId?: string;
  /** When true, hides attachment/skill buttons but keeps the input box visible (disabled) */
  remoteManaged?: boolean;
}

const CoworkPromptInput = React.forwardRef<CoworkPromptInputRef, CoworkPromptInputProps>(
  (props, ref) => {
    const {
      onSubmit,
      onStop,
      isStreaming = false,
      placeholder = 'Enter your task...',
      disabled = false,
      size = 'normal',
      showModelSelector = false,
      onManageSkills: _onManageSkills,
      sessionId,
      remoteManaged = false,
    } = props;
    const dispatch = useDispatch();
    const draftKey = sessionId || '__home__';
    const draftPrompt = useSelector((state: RootState) => state.cowork.draftPrompts[draftKey] || '');
    const [value, setValue] = useState(draftPrompt);
    const [fileAttachmentsByDraft, setFileAttachmentsByDraft] = useState<Record<string, LocalAttachment[]>>({});
    const [isDraggingFiles, setIsDraggingFiles] = useState(false);
    const [imageVisionHint, setImageVisionHint] = useState(false);
    const [currentSendShortcut, setCurrentSendShortcut] = useState(
      () => configService.getConfig().shortcuts?.sendMessage ?? DEFAULT_SEND_SHORTCUT
    );

    const localAttachments = fileAttachmentsByDraft[draftKey] ?? [];

    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dragDepthRef = useRef(0);

    // 暴露方法给父组件
    React.useImperativeHandle(ref, () => ({
      setValue: (newValue: string) => {
        setValue(newValue);
        // 触发自动调整高度
        requestAnimationFrame(() => {
          const textarea = textareaRef.current;
          if (textarea) {
            textarea.style.height = 'auto';
            textarea.style.height = `${textarea.scrollHeight}px`;
          }
        });
      },
      setImageAttachments: (images: CoworkImageAttachment[]) => {
        void (async () => {
          const items: LocalAttachment[] = [];
          for (const img of images) {
            const dataUrl = `data:${img.mimeType};base64,${img.base64Data}`;
            const res = await fetch(dataUrl);
            const blob = await res.blob();
            const file = new File([blob], img.name, { type: img.mimeType });
            items.push({
              id: crypto.randomUUID(),
              kind: 'image',
              file,
              name: img.name,
              sizeBytes: file.size,
              dataUrl,
            });
          }
          setFileAttachmentsByDraft(prev => ({ ...prev, [draftKey]: items }));
        })();
      },
      focus: () => {
        textareaRef.current?.focus();
      },
    }));

    const activeSkillIds = useSelector((state: RootState) => state.skill.activeSkillIds);
    const skills = useSelector((state: RootState) => state.skill.skills);

    const isLarge = size === 'large';
    const isMedium = size === 'medium';
    const minHeight = isLarge ? 60 : isMedium ? 80 : 120;
    const maxHeight = isLarge ? 200 : isMedium ? 300 : 200;

    // Load skills on mount
    useEffect(() => {
      const loadSkills = async () => {
        const loadedSkills = await skillService.loadSkills();
        dispatch(setSkills(loadedSkills));
      };
      loadSkills();
    }, [dispatch]);

    useEffect(() => {
      const unsubscribe = skillService.onSkillsChanged(async () => {
        const loadedSkills = await skillService.loadSkills();
        dispatch(setSkills(loadedSkills));
      });
      return () => {
        unsubscribe();
      };
    }, [dispatch]);

    // Auto-resize textarea
    useEffect(() => {
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, minHeight), maxHeight)}px`;
      }
    }, [value, minHeight, maxHeight]);

    useEffect(() => {
      const handleFocusInput = (event: Event) => {
        const detail = (event as CustomEvent<{ clear?: boolean }>).detail;
        const shouldClear = detail?.clear ?? true;
        if (shouldClear) {
          setValue('');
          dispatch(clearDraftAttachments(draftKey));
          setFileAttachmentsByDraft(prev => ({ ...prev, [draftKey]: [] }));
        }
        requestAnimationFrame(() => {
          textareaRef.current?.focus();
        });
      };
      window.addEventListener('cowork:focus-input', handleFocusInput);
      return () => {
        window.removeEventListener('cowork:focus-input', handleFocusInput);
      };
    }, [dispatch, draftKey]);

    useEffect(() => {
      const syncFromConfig = () => {
        const latest = configService.getConfig().shortcuts?.sendMessage ?? DEFAULT_SEND_SHORTCUT;
        setCurrentSendShortcut(latest);
      };
      window.addEventListener('config-updated', syncFromConfig);
      return () => window.removeEventListener('config-updated', syncFromConfig);
    }, []);

    // Sync value from draft when sessionId changes
    useEffect(() => {
      setValue(draftPrompt);
    }, [draftKey]); // intentionally omit draftPrompt to only trigger on session switch

    useEffect(() => {
      if (value !== draftPrompt) {
        const timer = setTimeout(() => {
          dispatch(setDraftPrompt({ sessionId: draftKey, draft: value }));
        }, 300);
        return () => clearTimeout(timer);
      }
    }, [value, draftPrompt, dispatch, draftKey]);

    // const handleSelectSkill = useCallback((skill: Skill) => {
    //   dispatch(toggleActiveSkill(skill.id));
    // }, [dispatch]);

    // const handleManageSkills = useCallback(() => {
    //   if (onManageSkills) {
    //     onManageSkills();
    //   }
    // }, [onManageSkills]);

    const fileToDataUrl = useCallback((file: File): Promise<string> => (
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result;
          if (typeof result !== 'string') {
            reject(new Error('Failed to read file'));
            return;
          }
          resolve(result);
        };
        reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
        reader.readAsDataURL(file);
      })
    ), []);

    const fileToBase64 = useCallback((file: File): Promise<string> => (
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result;
          if (typeof result !== 'string') {
            reject(new Error('Failed to read file'));
            return;
          }
          const commaIndex = result.indexOf(',');
          resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
        };
        reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
        reader.readAsDataURL(file);
      })
    ), []);

    const getNativeFilePath = useCallback((file: File): string | null => {
      const maybePath = (file as File & { path?: string }).path;
      if (typeof maybePath === 'string' && maybePath.trim()) {
        return maybePath;
      }
      return null;
    }, []);

    const saveInlineFile = useCallback(async (file: File): Promise<string | null> => {
      try {
        const dataBase64 = await fileToBase64(file);
        if (!dataBase64) {
          return null;
        }
        // In gateway-web mode there is no IPC bridge to stage arbitrary files to disk.
        // (Images are handled via data URLs; other files are currently unsupported.)
        void dataBase64;
        console.warn('[CoworkPromptInput] saveInlineFile is unavailable in this environment');
        return null;
      } catch (error) {
        console.error('Failed to save inline file:', error);
        return null;
      }
      }, [fileToBase64]);

    const selectedModel = useSelector((state: RootState) => state.model.selectedModel);
    const modelSupportsImage = !!selectedModel?.supportsImage;

    const currentSessionKey = useSelector((state: RootState) => {
      const current = state.cowork.currentSession;
      if (current && (!sessionId || current.id === sessionId)) {
        return current.sessionKey ?? '';
      }
      if (sessionId) {
        return state.cowork.sessions.find((s) => s.id === sessionId)?.sessionKey ?? '';
      }
      return '';
    });

    const toModelRef = useCallback((model: Pick<Model, 'id' | 'provider' | 'providerKey' | 'isServerModel'>): string | null => {
      const id = (model.id ?? '').trim();
      if (!id) return null;
      if (model.isServerModel) {
        // Use the original provider alias from the gateway (e.g. "yxai").
        const provider = (model.provider ?? '').trim();
        if (!provider) return null;
        return `${provider}/${id}`;
      }
      const providerKey = (model.providerKey ?? '').trim();
      if (!providerKey) return null;
      const openClawProviderId = ProviderRegistry.getOpenClawProviderId(providerKey);
      return `${openClawProviderId}/${id}`;
    }, []);

    const saveSelectedModelRef = useCallback((modelRef: string): void => {
      try {
        localStorage.setItem('web_cowork_selected_model', modelRef);
      } catch {
        // ignore
      }
    }, []);

    const appendFiles = useCallback(async (files: File[]) => {
      if (disabled || isStreaming || files.length === 0) return;
      let hasImageWithoutVision = false;
      const next: LocalAttachment[] = [];
      for (const file of files) {
        if (isImageFile(file)) {
          if (modelSupportsImage) {
            const dataUrl = await fileToDataUrl(file);
            next.push({
              id: crypto.randomUUID(),
              kind: 'image',
              file,
              name: file.name,
              sizeBytes: file.size,
              dataUrl,
            });
          } else {
            hasImageWithoutVision = true;
            next.push({
              id: crypto.randomUUID(),
              kind: 'file',
              file,
              name: file.name,
              sizeBytes: file.size,
            });
          }
        } else {
          const inlined = await safeInlineTextFromFile(file);
          next.push({
            id: crypto.randomUUID(),
            kind: 'file',
            file,
            name: file.name,
            sizeBytes: file.size,
            ...(inlined ? { textContent: inlined.text, textTruncated: inlined.truncated, mimeType: file.type } : {}),
          });
        }
      }
      setFileAttachmentsByDraft(prev => ({
        ...prev,
        [draftKey]: [...(prev[draftKey] ?? []), ...next],
      }));
      if (hasImageWithoutVision) {
        setImageVisionHint(true);
      }
    }, [disabled, isStreaming, modelSupportsImage, fileToDataUrl, draftKey]);

    const appendPathsFromDialog = useCallback(
      async (paths: string[]) => {
        logFilePick('appendPathsFromDialog:start', {
          count: paths.length,
          paths,
          disabled,
          isStreaming,
        });
        if (disabled || isStreaming || paths.length === 0) {
          logFilePick('appendPathsFromDialog:skip', {
            reason: disabled ? 'disabled' : isStreaming ? 'streaming' : 'emptyPaths',
          });
          return;
        }
        let hasImageWithoutVision = false;
        const next: LocalAttachment[] = [];
        for (const filePath of paths) {
          const name = getFileNameFromPath(filePath);
          if (isImagePath(filePath)) {
            if (modelSupportsImage) {
              try {
                const read = await readLocalFileAsDataUrl(filePath);
                if (read.success && read.dataUrl) {
                  let file: File;
                  let sizeBytes: number;
                  try {
                    const blob = await fetch(read.dataUrl).then(r => r.blob());
                    file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
                    Object.defineProperty(file, 'path', { value: filePath, enumerable: true, configurable: true });
                    sizeBytes = file.size;
                  } catch {
                    file = new File([], name);
                    Object.defineProperty(file, 'path', { value: filePath, enumerable: true, configurable: true });
                    sizeBytes = approxSizeBytesFromDataUrl(read.dataUrl);
                  }
                  next.push({
                    id: crypto.randomUUID(),
                    kind: 'image',
                    file,
                    name,
                    sizeBytes,
                    dataUrl: read.dataUrl,
                  });
                  continue;
                }
              } catch (error) {
                console.error('Failed to read image as data URL:', error);
              }
              const file = new File([], name);
              Object.defineProperty(file, 'path', { value: filePath, enumerable: true, configurable: true });
              next.push({
                id: crypto.randomUUID(),
                kind: 'file',
                file,
                name,
                sizeBytes: 0,
                path: filePath,
              });
              continue;
            }
            hasImageWithoutVision = true;
            const file = new File([], name);
            Object.defineProperty(file, 'path', { value: filePath, enumerable: true, configurable: true });
            next.push({
              id: crypto.randomUUID(),
              kind: 'file',
              file,
              name,
              sizeBytes: 0,
              path: filePath,
            });
            continue;
          }
          // Non-image path: try to read as data URL and inline text if it's a text-like file.
          let file: File = new File([], name);
          Object.defineProperty(file, 'path', { value: filePath, enumerable: true, configurable: true });
          let sizeBytes = 0;
          let textContent: string | undefined;
          let textTruncated: boolean | undefined;
          let mimeType: string | undefined;
          try {
            const read = await readLocalFileAsDataUrl(filePath);
            if (read.success && read.dataUrl) {
              const extracted = extractBase64FromDataUrl(read.dataUrl);
              if (extracted) {
                mimeType = extracted.mimeType;
                sizeBytes = approxSizeBytesFromDataUrl(read.dataUrl);
                if (shouldInlineAsText(extracted.mimeType, name)) {
                  const decoded = decodeBase64ToUtf8(extracted.base64Data);
                  const clipped = decoded.length > MAX_INLINE_TEXT_CHARS
                    ? decoded.slice(0, MAX_INLINE_TEXT_CHARS)
                    : decoded;
                  textContent = clipped;
                  textTruncated = decoded.length !== clipped.length
                    || sizeBytes > MAX_INLINE_TEXT_BYTES;
                }
              }
            }
          } catch {
            // ignore
          }
          next.push({
            id: crypto.randomUUID(),
            kind: 'file',
            file,
            name,
            sizeBytes,
            ...(textContent ? { textContent, textTruncated, mimeType } : {}),
            path: filePath,
          });
        }
        setFileAttachmentsByDraft(prev => ({
          ...prev,
          [draftKey]: [...(prev[draftKey] ?? []), ...next],
        }));
        if (hasImageWithoutVision) {
          setImageVisionHint(true);
        }
        logFilePick('appendPathsFromDialog:done', {
          added: next.length,
          hasImageWithoutVision,
        });
      },
      [disabled, isStreaming, modelSupportsImage, draftKey],
    );

    const handleSubmit = useCallback(async () => {
      const trimmedValue = value.trim();
      if ((!trimmedValue && localAttachments.length === 0) || isStreaming || disabled) return;

      const activeSkills = activeSkillIds
        .map(id => skills.find(s => s.id === id))
        .filter((s): s is Skill => s !== undefined);
      const skillPrompt = activeSkills.length > 0
        ? activeSkills.map(buildInlinedSkillPrompt).join('\n\n')
        : undefined;

      const imageAtts: CoworkImageAttachment[] = [];
      for (const item of localAttachments) {
        if (item.kind === 'image') {
          const extracted = extractBase64FromDataUrl(item.dataUrl);
          if (extracted) {
            imageAtts.push({
              name: item.name,
              mimeType: extracted.mimeType,
              base64Data: extracted.base64Data,
            });
          }
        }
      }

      const label = i18nService.t('inputFileLabel');
      const pathLines: string[] = [];
      const inlinedFileBlocks: string[] = [];
      for (const item of localAttachments) {
        const nativePath = getNativeFilePath(item.file);
        if (item.kind === 'image') {
          if (nativePath) {
            pathLines.push(`${label}: ${nativePath}`);
          }
        } else {
          const fileLabel = item.name || 'file';
          const asFile = item as LocalFileAttachment;
          if (nativePath) {
            pathLines.push(`${label}: ${nativePath}`);
          } else if (asFile.path) {
            pathLines.push(`${label}: ${asFile.path}`);
          }

          // Prefer inlining text content when available (works in gateway mode).
          let text = asFile.textContent;
          let truncated = !!asFile.textTruncated;
          if (text === undefined) {
            const inlined = await safeInlineTextFromFile(item.file);
            if (inlined) {
              text = inlined.text;
              truncated = inlined.truncated;
            }
          }
          if (typeof text === 'string' && text.trim()) {
            inlinedFileBlocks.push(
              [
                `\n\n[File: ${fileLabel}]${truncated ? ' (truncated)' : ''}`,
                '```',
                text,
                '```',
              ].join('\n'),
            );
          }
        }
      }
      const attachmentLines = pathLines.join('\n');
      const inlinedBlocks = inlinedFileBlocks.join('\n');
      const finalPrompt = trimmedValue
        ? [
            trimmedValue,
            attachmentLines ? `\n\n${attachmentLines}` : '',
            inlinedBlocks ? `\n${inlinedBlocks}` : '',
          ].join('')
        : [
            attachmentLines,
            inlinedBlocks ? `\n${inlinedBlocks}` : '',
          ].join('').trim();

      const result = await onSubmit(finalPrompt, skillPrompt, imageAtts.length > 0 ? imageAtts : undefined);
      if (result === false) return;
      setValue('');
      dispatch(setDraftPrompt({ sessionId: draftKey, draft: '' }));
      dispatch(clearDraftAttachments(draftKey));
      setFileAttachmentsByDraft(prev => ({ ...prev, [draftKey]: [] }));
      setImageVisionHint(false);
    }, [
      value,
      isStreaming,
      disabled,
      onSubmit,
      activeSkillIds,
      skills,
      localAttachments,
      dispatch,
      draftKey,
      getNativeFilePath,
      saveInlineFile,
    ]);

    const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const isComposing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
      if (event.key !== 'Enter' || isComposing) return;

      const sendKey = currentSendShortcut;
      let isSendCombo = false;
      switch (sendKey) {
        case 'Enter':
          isSendCombo = !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
          break;
        case 'Shift+Enter':
          isSendCombo = event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
          break;
        case 'Ctrl+Enter':
          isSendCombo = isMacPlatform
            ? event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
            : event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
          break;
        case 'Alt+Enter':
          isSendCombo = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
          break;
        default:
          isSendCombo = !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
          break;
      }

      if (isSendCombo && !isStreaming && !disabled) {
        event.preventDefault();
        void handleSubmit();
        return;
      }

      if (!isSendCombo && (event.ctrlKey || event.metaKey || event.altKey) && !event.shiftKey) {
        event.preventDefault();
        document.execCommand('insertText', false, '\n');
      }
    };

    const handleStopClick = () => {
      if (onStop) {
        onStop();
      }
    };

    const containerClass = isLarge
      ? 'relative flex flex-col rounded-2xl bg-white border-2 border-[#F0F0F2] [box-shadow:2px_2px_20px_0px_rgba(0,0,0,0.1)] focus-within:border-[#7D64F7] transition-colors'
      : isMedium
        ? 'relative flex flex-col rounded-2xl bg-white border-2 border-[#F0F0F2] [box-shadow:2px_2px_20px_0px_rgba(0,0,0,0.1)] focus-within:border-[#7D64F7] transition-colors'
        : 'relative flex items-end gap-2 p-3 rounded-xl border border-border bg-surface focus-within:border-[#7D64F7] transition-colors';

    const textareaClass = isLarge
      ? 'flex-1 w-full resize-none bg-transparent text-[14px] leading-[1.6] text-[#1E232E] placeholder:text-[#999DA6] focus:outline-none'
      : isMedium
        ? 'flex-1 w-full resize-none bg-transparent text-[14px] leading-[1.6] text-[#1E232E] placeholder:text-[#999DA6] focus:outline-none'
        : 'flex-1 resize-none bg-transparent text-foreground placeholder:placeholder:text-secondary focus:outline-none text-sm leading-relaxed min-h-[120px] max-h-[200px]';

    const handleIncomingFiles = useCallback(
      async (fileList: FileList | File[]) => {
        if (disabled || isStreaming) return;
        const files = Array.from(fileList ?? []);
        if (files.length === 0) return;
        await appendFiles(files);
      },
      [appendFiles, disabled, isStreaming],
    );

    const handlePickFiles = useCallback(async () => {
      if (disabled || isStreaming) return;
      const title = i18nService.t('coworkAddFile');
      logFilePick('handlePickFiles:start', {
        title,
        hasElectronOpenFileDialog: !!window.electronAPI?.openFileDialog,
      });

      if (window.electronAPI?.openFileDialog) {
        try {
          logFilePick('handlePickFiles:openFileDialog invoke', { title });
          const result = await window.electronAPI.openFileDialog({ title });
          logFilePick('handlePickFiles:openFileDialog raw result', {
            type: Array.isArray(result) ? 'array' : typeof result,
            raw: result,
          });
          const paths = Array.isArray(result) ? result : result?.paths ?? [];
          logFilePick('handlePickFiles:normalized paths', {
            count: paths.length,
            paths,
          });
          if (paths.length) {
            await appendPathsFromDialog(paths);
          } else {
            logFilePick('handlePickFiles:openFileDialog empty selection');
          }
          return;
        } catch (error) {
          console.error(FILE_PICK_LOG, 'electronAPI.openFileDialog failed:', error);
          logFilePick('handlePickFiles:fallback file input click after errors');
          fileInputRef.current?.click();
          return;
        }
      }

      try {
        logFilePick('handlePickFiles:branch file input (no openFileDialog)');
        fileInputRef.current?.click();
      } catch (error) {
        console.error(FILE_PICK_LOG, 'Failed to open file dialog:', error);
        logFilePick('handlePickFiles:fallback file input click');
        fileInputRef.current?.click();
      }
    }, [appendPathsFromDialog, disabled, isStreaming]);

    const handleFileInputChange = useCallback(
      (event: React.ChangeEvent<HTMLInputElement>) => {
        const list = event.target.files;
        if (list?.length) {
          void appendFiles(Array.from(list));
        }
        event.target.value = '';
      },
      [appendFiles],
    );

    const handleRemoveAttachment = useCallback((id: string) => {
      setFileAttachmentsByDraft(prev => ({
        ...prev,
        [draftKey]: (prev[draftKey] ?? []).filter(a => a.id !== id),
      }));
    }, [draftKey]);

    const hasFileTransfer = (dataTransfer: DataTransfer | null): boolean => {
      if (!dataTransfer) return false;
      if (dataTransfer.files.length > 0) return true;
      return Array.from(dataTransfer.types).includes('Files');
    };

    const handleDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
      if (!hasFileTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current += 1;
      if (!disabled && !isStreaming) {
        setIsDraggingFiles(true);
      }
    };

    const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
      if (!hasFileTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = disabled || isStreaming ? 'none' : 'copy';
    };

    const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
      if (!hasFileTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFiles(false);
      }
    };

    const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
      if (!hasFileTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      if (disabled || isStreaming) return;
      void handleIncomingFiles(event.dataTransfer.files);
    };

    const handlePaste = useCallback((event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (disabled || isStreaming) return;
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      void handleIncomingFiles(files);
    }, [disabled, handleIncomingFiles, isStreaming]);

    const canSubmit = !disabled && (!!value.trim() || localAttachments.length > 0);
    const enhancedContainerClass = isDraggingFiles
      ? `${containerClass} ring-2 ring-primary/50 border-primary/60`
      : containerClass;

    return (
      <div className="relative">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleFileInputChange}
        />
        {localAttachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {localAttachments.map((attachment) => {
              const isImage = attachment.kind === 'image' && attachment.dataUrl;
              return (
                <div
                  key={attachment.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-foreground max-w-full"
                  title={attachment.name}
                >
                  {isImage ? (
                    <img
                      src={attachment.dataUrl}
                      alt=""
                      className="h-8 w-8 flex-shrink-0 rounded-md object-cover border border-border"
                    />
                  ) : (
                    <PaperClipIcon className="h-3.5 w-3.5 flex-shrink-0" />
                  )}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate max-w-[180px]">{attachment.name}</span>
                    <span className="text-[10px] text-secondary leading-tight">
                      {formatBytes(attachment.sizeBytes)}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAttachment(attachment.id)}
                    className="ml-0.5 rounded-full p-0.5 hover:bg-surface-raised"
                    aria-label={i18nService.t('coworkAttachmentRemove')}
                    title={i18nService.t('coworkAttachmentRemove')}
                  >
                    <XMarkIcon className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {imageVisionHint && (
          <div className="mb-2 flex items-start gap-1.5 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400">
            <ExclamationTriangleIcon className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
            <span>
              {i18nService.t('imageVisionHint')}
            </span>
            <button
              type="button"
              onClick={() => setImageVisionHint(false)}
              className="ml-auto flex-shrink-0 rounded-full p-0.5 hover:bg-amber-200/50 dark:hover:bg-amber-800/50"
            >
              <XMarkIcon className="h-3 w-3" />
            </button>
          </div>
        )}
        <div
          className={enhancedContainerClass}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {isDraggingFiles && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[inherit] bg-primary/10 text-xs font-medium text-primary">
              {i18nService.t('coworkDropFileHint')}
            </div>
          )}
          {isLarge || isMedium ? (
            /* large: 240px，medium: 120px，padding: 24px 24px 20px，column 布局 */
            <div className="flex flex-col px-6 pt-6 pb-5" style={{ height: isLarge ? 240 : 120 }}>
              {/* 上半：textarea flex-1 填满剩余空间 */}
              <textarea
                ref={textareaRef}
                value={value}
                onChange={e => setValue(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder={placeholder}
                disabled={disabled}
                className={textareaClass}
              />
              {/* 下半工具栏：justify-between，左侧 gap-6（24px），右侧发送按钮 */}
              <div className="flex items-center justify-between mt-auto pt-3">
                <div className="flex items-center gap-6 relative">
                  {showModelSelector && !remoteManaged && (
                    <ModelSelector
                      dropdownDirection="up"
                      value={selectedModel}
                      onChange={(model) => {
                        console.log('handleModelSelectonChange==========================model:', model);``
                        if (!model) return;
                        const modelRef = toModelRef(model);
                        if (!modelRef) return;
                        saveSelectedModelRef(modelRef);
                        dispatch(setSelectedModel(model));
                        if (currentSessionKey) {
                          void coworkService.patchSessionModel(currentSessionKey, modelRef);
                        }
                      }}
                    />
                  )}
                  {/* 附件按钮：padding 5px 8px，gap 4px，图标 16×16 */}
                  {!remoteManaged && (
                    <button
                      type="button"
                      onClick={handlePickFiles}
                      className="flex items-center gap-1 px-2 py-[5px] rounded-lg text-xs text-[#1E232E] hover:bg-[#F0F0F2] transition-colors disabled:opacity-40"
                      title={i18nService.t('coworkAddFile')}
                      aria-label={i18nService.t('coworkAddFile')}
                      disabled={disabled || isStreaming}
                    >
                      <PaperClipIcon className="w-4 h-4 flex-shrink-0 text-[#6F7582]" />
                      <span>{i18nService.t('coworkAddFile')}</span>
                    </button>
                  )}
                  {/* 技能按钮 + badge */}
                  {/* 技能按钮已隐藏 */}
                  {/* {!remoteManaged && (
                    <>
                      <SkillsButton
                        onSelectSkill={handleSelectSkill}
                        onManageSkills={handleManageSkills}
                      />
                    </>
                  )} */}
                  {!remoteManaged && <ActiveSkillBadge />}
                </div>
                {/* 发送/停止按钮：80×36，rounded-full，conic-gradient */}
                <div className="flex-shrink-0">
                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={handleStopClick}
                      className="flex items-center justify-center w-[80px] h-[36px] rounded-full bg-red-500 text-white transition-all active:scale-95"
                      aria-label="Stop"
                    >
                      <StopIcon className="h-5 w-5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSubmit}
                      disabled={!canSubmit}
                      className="relative flex items-center justify-center w-[80px] h-[36px] rounded-full text-white transition-all active:scale-95 disabled:cursor-not-allowed overflow-hidden group/send [background:conic-gradient(from_150deg_at_53%_52%,rgba(117,86,255,1)_29%,rgba(72,88,255,1)_48%,rgba(59,127,254,1)_67%,rgba(86,94,255,1)_91%)] disabled:[background:#DDDDFF]"
                      aria-label="Send"
                      title={currentSendShortcut !== 'Enter' ? getSendShortcutLabel(currentSendShortcut) : undefined}
                    >
                      {/* hover 叠加层，平滑过渡到 #5731DF */}
                      <span className={`absolute inset-0 rounded-full bg-[#5731DF] opacity-0 transition-opacity duration-300 pointer-events-none ${canSubmit ? 'group-hover/send:opacity-100' : ''}`} />
                      <svg className="relative h-5 w-5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M20.1299 2.00001C19.7758 1.99951 19.4289 2.10012 19.1299 2.29001L2.67994 11.45C2.45517 11.5753 2.27193 11.7636 2.15276 11.9917C2.03359 12.2197 1.98368 12.4777 2.00918 12.7338C2.03468 12.9898 2.13448 13.2329 2.29629 13.433C2.4581 13.6331 2.67487 13.7815 2.91994 13.86L6.21994 14.69C6.3638 14.7257 6.5138 14.729 6.65907 14.6996C6.80435 14.6702 6.94128 14.6088 7.05994 14.52L16.0599 7.87001L9.35994 15.13C9.19324 15.3134 9.10059 15.5522 9.09994 15.8V20.65C9.09993 20.8281 9.13518 21.0045 9.20365 21.169C9.27212 21.3334 9.37245 21.4827 9.49887 21.6082C9.62529 21.7336 9.7753 21.8329 9.94024 21.9001C10.1052 21.9674 10.2818 22.0013 10.4599 22C10.6539 21.9937 10.844 21.9448 11.0169 21.8566C11.1897 21.7685 11.341 21.6433 11.4599 21.49C11.4599 21.49 14.7099 17.49 14.7399 17.39L17.7399 18.28C17.9144 18.3359 18.0968 18.363 18.2799 18.36C18.7337 18.3578 19.1718 18.1932 19.5148 17.8961C19.8578 17.599 20.0831 17.1889 20.1499 16.74L21.9999 4.27001C22.0586 3.99355 22.0542 3.70742 21.987 3.4329C21.9198 3.15838 21.7916 2.90254 21.6119 2.6844C21.4322 2.46627 21.2057 2.29145 20.9491 2.17296C20.6925 2.05447 20.4125 1.99536 20.1299 2.00001Z" fill="white"/></svg>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <>
              <textarea
                ref={textareaRef}
                value={value}
                onChange={e => setValue(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder={placeholder}
                disabled={disabled}
                rows={4}
                className={textareaClass}
              />

              {!remoteManaged && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handlePickFiles}
                    className="flex-shrink-0 p-1.5 rounded-lg text-secondary hover:bg-surface-raised hover:text-foreground transition-colors"
                    title={i18nService.t('coworkAddFile')}
                    aria-label={i18nService.t('coworkAddFile')}
                    disabled={disabled || isStreaming}
                  >
                    <PaperClipIcon className="h-4 w-4" />
                  </button>
                </div>
              )}

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStopClick}
                  className="flex-shrink-0 p-2 rounded-lg bg-red-500 hover:bg-red-600 text-white transition-all shadow-subtle hover:shadow-card active:scale-95"
                  aria-label="Stop"
                >
                  <StopIcon className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={!canSubmit}
                  className="flex-shrink-0 p-2 rounded-lg bg-primary hover:bg-primary-hover text-white transition-all shadow-subtle hover:shadow-card active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                  aria-label="Send"
                  title={currentSendShortcut !== 'Enter' ? getSendShortcutLabel(currentSendShortcut) : undefined}
                >
                  <svg className="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M20.1299 2.00001C19.7758 1.99951 19.4289 2.10012 19.1299 2.29001L2.67994 11.45C2.45517 11.5753 2.27193 11.7636 2.15276 11.9917C2.03359 12.2197 1.98368 12.4777 2.00918 12.7338C2.03468 12.9898 2.13448 13.2329 2.29629 13.433C2.4581 13.6331 2.67487 13.7815 2.91994 13.86L6.21994 14.69C6.3638 14.7257 6.5138 14.729 6.65907 14.6996C6.80435 14.6702 6.94128 14.6088 7.05994 14.52L16.0599 7.87001L9.35994 15.13C9.19324 15.3134 9.10059 15.5522 9.09994 15.8V20.65C9.09993 20.8281 9.13518 21.0045 9.20365 21.169C9.27212 21.3334 9.37245 21.4827 9.49887 21.6082C9.62529 21.7336 9.7753 21.8329 9.94024 21.9001C10.1052 21.9674 10.2818 22.0013 10.4599 22C10.6539 21.9937 10.844 21.9448 11.0169 21.8566C11.1897 21.7685 11.341 21.6433 11.4599 21.49C11.4599 21.49 14.7099 17.49 14.7399 17.39L17.7399 18.28C17.9144 18.3359 18.0968 18.363 18.2799 18.36C18.7337 18.3578 19.1718 18.1932 19.5148 17.8961C19.8578 17.599 20.0831 17.1889 20.1499 16.74L21.9999 4.27001C22.0586 3.99355 22.0542 3.70742 21.987 3.4329C21.9198 3.15838 21.7916 2.90254 21.6119 2.6844C21.4322 2.46627 21.2057 2.29145 20.9491 2.17296C20.6925 2.05447 20.4125 1.99536 20.1299 2.00001Z" fill="white"/></svg>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  },
);

CoworkPromptInput.displayName = 'CoworkPromptInput';

export default CoworkPromptInput;
