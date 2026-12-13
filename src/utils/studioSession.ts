import {
  DEFAULT_ACTIVE_CHAIN,
  DEFAULT_DSP_PARAMS,
  DspParams,
  FX_MODULE_CATALOG,
  FxModuleType,
  FxRackItem,
} from '../dsp/fxChain';
import { DEFAULT_SPATIAL_PARAMS, SpatialParams } from '../dsp/spatialMath';

export const STUDIO_SESSION_KEY = 'vox_field_01_session_v1';

export type StudioTab = 'rack' | 'mixer' | 'splicer' | 'spatial' | 'modular' | 'lab';

export interface PersistedStudioSession {
  version: 1;
  savedAt: number;
  darkMode: boolean;
  activeTab: StudioTab;
  activePresetId: string;
  selectedFxId: FxModuleType;
  fxChain: FxRackItem[];
  dspParams: DspParams;
  spatialParams: SpatialParams;
  snapZeroX: boolean;
}

const VALID_TABS = new Set<StudioTab>(['rack', 'mixer', 'splicer', 'spatial', 'modular', 'lab']);
const VALID_FX_IDS = new Set<string>(Object.keys(FX_MODULE_CATALOG));

export function serializeStudioSession(session: PersistedStudioSession): string {
  return JSON.stringify(session);
}

export function deserializeStudioSession(raw: string | null): PersistedStudioSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedStudioSession>;
    if (!parsed || typeof parsed !== 'object') return null;

    const validChain: FxRackItem[] = Array.isArray(parsed.fxChain)
      ? parsed.fxChain
          .filter(
            (item): item is FxRackItem =>
              Boolean(item && typeof item.id === 'string' && VALID_FX_IDS.has(item.id))
          )
          .map((item) => ({ id: item.id, bypassed: Boolean(item.bypassed) }))
      : DEFAULT_ACTIVE_CHAIN;

    const finalChain = validChain.length > 0 ? validChain : DEFAULT_ACTIVE_CHAIN;
    const selectedFxId: FxModuleType =
      typeof parsed.selectedFxId === 'string' && VALID_FX_IDS.has(parsed.selectedFxId)
        ? (parsed.selectedFxId as FxModuleType)
        : finalChain[0].id;

    const activeTab: StudioTab =
      typeof parsed.activeTab === 'string' && VALID_TABS.has(parsed.activeTab as StudioTab)
        ? (parsed.activeTab as StudioTab)
        : 'rack';

    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      darkMode: typeof parsed.darkMode === 'boolean' ? parsed.darkMode : true,
      activeTab,
      activePresetId: typeof parsed.activePresetId === 'string' ? parsed.activePresetId : 'reset',
      selectedFxId,
      fxChain: finalChain,
      dspParams: {
        ...DEFAULT_DSP_PARAMS,
        ...(parsed.dspParams && typeof parsed.dspParams === 'object' ? parsed.dspParams : {}),
      },
      spatialParams: {
        ...DEFAULT_SPATIAL_PARAMS,
        ...(parsed.spatialParams && typeof parsed.spatialParams === 'object'
          ? parsed.spatialParams
          : {}),
      },
      snapZeroX: typeof parsed.snapZeroX === 'boolean' ? parsed.snapZeroX : true,
    };
  } catch {
    return null;
  }
}

export function loadStudioSession(): PersistedStudioSession | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return deserializeStudioSession(window.localStorage.getItem(STUDIO_SESSION_KEY));
  } catch {
    return null;
  }
}

export function saveStudioSession(session: PersistedStudioSession): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(STUDIO_SESSION_KEY, serializeStudioSession(session));
    return true;
  } catch {
    return false;
  }
}
