export type UiTextScale = 'standard' | 'large' | 'xlarge';

const STORAGE_KEY = 'ub_ui_text_scale';
const CHANGE_EVENT = 'ub-text-scale-change';

export const TEXT_SCALE_OPTIONS: Array<{
  key: UiTextScale;
  label: string;
  shortLabel: string;
  rootPx: number;
}> = [
  { key: 'standard', label: 'Standard', shortLabel: 'A', rootPx: 16 },
  { key: 'large', label: 'Large', shortLabel: 'A+', rootPx: 17.5 },
  { key: 'xlarge', label: 'Extra Large', shortLabel: 'A++', rootPx: 19.5 },
];

export function readUiTextScale(): UiTextScale {
  if (typeof window === 'undefined') return 'standard';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'standard' || saved === 'large' || saved === 'xlarge') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'standard';
}

export function applyUiTextScale(scale: UiTextScale): void {
  if (typeof document === 'undefined') return;
  const opt = TEXT_SCALE_OPTIONS.find((o) => o.key === scale) ?? TEXT_SCALE_OPTIONS[0];
  document.documentElement.style.fontSize = `${opt.rootPx}px`;
  document.documentElement.dataset.textScale = opt.key;
}

export function setUiTextScale(scale: UiTextScale): void {
  applyUiTextScale(scale);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, scale);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<UiTextScale>(CHANGE_EVENT, { detail: scale }));
  }
}

export function initUiTextScale(): UiTextScale {
  const scale = readUiTextScale();
  applyUiTextScale(scale);
  return scale;
}

export function subscribeUiTextScale(cb: (scale: UiTextScale) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const next = (e as CustomEvent<UiTextScale>).detail || readUiTextScale();
    cb(next);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) cb(readUiTextScale());
  };
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', onStorage);
  };
}
