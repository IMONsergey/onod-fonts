import paperColors from './paperColors.json';

export const roomFamilies = [
  { id: 'foglihtenno07', name: 'Foglihten No07', italic: false, format: 'woff', swashes: true },
  { id: 'onoddisplay', name: 'ONOD Display', italic: false, swashes: true },
  { id: 'ballet', name: 'Ballet', italic: false, format: 'ttf', opticalSize: 72, calligraphic: true },
  { id: 'maziusdisplay', name: 'Mazius Display', italic: true, preferredFace: 'italic' },
  { id: 'luxuriousscript', name: 'Luxurious Script', italic: false, format: 'woff', swashes: true },
  { id: 'greatvibes', name: 'Great Vibes', italic: false, format: 'woff', calligraphic: true },
  { id: 'cormorantgaramond', name: 'Cormorant Garamond', italic: true },
  { id: 'bodonimoda', name: 'Bodoni Moda', italic: true },
  { id: 'ebgaramond', name: 'EB Garamond', italic: true },
  { id: 'playfairdisplay', name: 'Playfair Display', italic: true },
  { id: 'inter', name: 'Inter', italic: true },
  { id: 'firacode', name: 'Fira Code', italic: false },
] as const satisfies readonly { id: string; name: string; italic: boolean; format?: string; swashes?: boolean; opticalSize?: number; preferredFace?: RoomFace; calligraphic?: boolean }[];

export type RoomFamily = typeof roomFamilies[number];
export type RoomFace = 'regular' | 'italic';
export type RoomLanguage = 'en' | 'ru';
export type Ligature = { length: number; glyphId: number };

export function findRoomFamily(value: string | null | undefined) {
  const key = value?.toLowerCase();
  return roomFamilies.find(family => family.id === key || family.name.toLowerCase() === key);
}

export function roomFontUrl(family: RoomFamily, face: RoomFace) {
  const extension = 'format' in family ? family.format : 'woff2';
  return `${import.meta.env.BASE_URL}assets/type-room/${family.id}/${face}.${extension}`;
}

export function preferredRoomFace(family: RoomFamily, fallback: RoomFace = 'regular'): RoomFace {
  if ('preferredFace' in family) return family.preferredFace;
  return family.italic ? fallback : 'regular';
}

type RoomPaper = keyof typeof paperColors;
export const roomPapers = (Object.keys(paperColors) as RoomPaper[]).map(id => ({ id, ...paperColors[id] }));

export const roomWords = {
  en: ['Aurore', 'Rêverie', 'Allure', 'Fleur', 'Affinity', 'Florence', 'Office', 'ONOD', 'love', 'Volute'],
  ru: ['Форма', 'Шрифт', 'Линия', 'Антиква', 'Графика', 'Лигатура', 'Аврора', 'Рассвет', 'Весна'],
};

export const defaultRoomText = 'Aurore';
const storageKey = 'onod-type-room-v1';
const favoritesKey = 'onod-type-room-glyph-favorites-v1';
export const roomTextLimit = 72;
export const roomZoom = { min: 40, max: 100 };
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

export interface RoomDraft {
  family: RoomFamily['id'];
  face: RoomFace;
  text: string;
  zoom: number;
  tracking: number;
  paper: typeof roomPapers[number]['id'];
  shadow: boolean;
  guides: boolean;
  sound: boolean;
  swashes: boolean;
  alternates: Record<number, number>;
  ligatures: Record<number, Ligature>;
}

export const defaultRoomDraft: RoomDraft = {
  family: 'foglihtenno07', face: 'regular', text: defaultRoomText,
  zoom: 100, tracking: 0, paper: 'indigo', shadow: false, guides: false, sound: false, swashes: true,
  alternates: {}, ligatures: {},
};

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function cleanRoomText(text: string) {
  return Array.from(text.normalize('NFC').replace(/[\r\n\t]/g, ' ')).slice(0, roomTextLimit).join('');
}

function entriesOf(value: unknown): [string, unknown][] {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
}

function validPosition(key: string) {
  const index = Number(key);
  return String(index) === key && Number.isInteger(index) && index >= 0 && index < roomTextLimit;
}

function validGlyph(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535;
}

export function readRoomDraft(familyId?: string | null, inputText?: string | null): RoomDraft {
  let saved: Partial<RoomDraft> = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}') || {}; } catch { /* browser storage may be disabled */ }
  const requestedFamily = findRoomFamily(familyId);
  const untouchedSample = saved.family === 'cormorantgaramond' && saved.face === 'regular' && saved.text === 'Affinity'
    && saved.paper === 'paper' && saved.zoom === 100 && saved.tracking === 0 && saved.guides === true
    && !saved.shadow && !saved.sound && !entriesOf(saved.alternates).length && !entriesOf(saved.ligatures).length;
  if (!requestedFamily && untouchedSample) saved = {};
  const family = requestedFamily || findRoomFamily(saved.family) || roomFamilies[0];
  const changed = Boolean(requestedFamily && requestedFamily.id !== saved.family) || (inputText !== null && inputText !== undefined);
  const savedFace = saved.face === 'regular' || saved.face === 'italic' ? saved.face : undefined;
  const alternates: RoomDraft['alternates'] = {};
  const ligatures: RoomDraft['ligatures'] = {};
  if (!changed) {
    for (const [index, glyph] of entriesOf(saved.alternates)) {
      if (validPosition(index) && validGlyph(glyph)) alternates[Number(index)] = glyph;
    }
    for (const [index, value] of entriesOf(saved.ligatures)) {
      const ligature = value as Partial<Ligature>;
      if (validPosition(index) && ligature && validGlyph(ligature.glyphId) && Number.isInteger(ligature.length) && ligature.length >= 2 && ligature.length <= roomTextLimit) {
        ligatures[Number(index)] = { glyphId: ligature.glyphId, length: ligature.length };
      }
    }
  }
  return {
    family: family.id,
    face: !changed && savedFace ? (family.italic ? savedFace : 'regular') : preferredRoomFace(family),
    text: cleanRoomText(inputText ?? (typeof saved.text === 'string' ? saved.text : defaultRoomText)),
    zoom: Number.isFinite(saved.zoom) ? clamp(saved.zoom, roomZoom.min, roomZoom.max) : defaultRoomDraft.zoom,
    tracking: Number.isFinite(saved.tracking) ? clamp(saved.tracking, -8, 24) : defaultRoomDraft.tracking,
    paper: roomPapers.some(paper => paper.id === saved.paper) ? saved.paper : defaultRoomDraft.paper,
    shadow: saved.shadow === true,
    guides: saved.guides ?? defaultRoomDraft.guides,
    sound: saved.sound === true,
    swashes: saved.swashes ?? defaultRoomDraft.swashes,
    alternates,
    ligatures,
  };
}

export function saveRoomDraft(draft: RoomDraft) {
  try { localStorage.setItem(storageKey, JSON.stringify(draft)); return true; } catch { return false; }
}

export function readRoomFavorites(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(favoritesKey) || '[]');
    return Array.isArray(stored) ? stored.filter(value => typeof value === 'string').slice(0, 1000) : [];
  } catch { return []; }
}

export function saveRoomFavorites(favorites: string[]) {
  try { localStorage.setItem(favoritesKey, JSON.stringify(favorites)); } catch { /* keep favorites in memory */ }
}

export function editRoomText(draft: RoomDraft, input: string): RoomDraft {
  const text = cleanRoomText(input);
  if (text === draft.text) return draft;
  const before = Array.from(draft.text);
  const after = Array.from(text);
  const shared = Math.min(before.length, after.length);
  let start = 0;
  let suffix = 0;
  while (start < shared && before[start] === after[start]) start += 1;
  while (suffix < shared - start && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
  const suffixStart = before.length - suffix;
  const offset = after.length - before.length;
  function preserve<T>(values: Record<number, T>, length: (value: T) => number) {
    const kept: Record<number, T> = {};
    for (const [key, value] of Object.entries(values)) {
      const index = Number(key);
      if (index + length(value) <= start) kept[index] = value;
      else if (index >= suffixStart) kept[index + offset] = value;
    }
    return kept;
  }
  return { ...draft, text, alternates: preserve(draft.alternates, () => 1), ligatures: preserve(draft.ligatures, entry => entry.length) };
}

export function getRoomLetters(text: string) {
  const letters = segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);
  let start = 0;
  return letters.map(letter => {
    const length = Array.from(letter).length;
    const result = { letter, start, end: start + length };
    start += length;
    return result;
  });
}

export function firstRoomLetter(text: string) {
  return getRoomLetters(text).find(({ letter }) => letter.trim()) || { start: 0, end: 1 };
}
