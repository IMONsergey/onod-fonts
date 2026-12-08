import { create, type Font, type FontCollection, type Glyph, type GlyphRun, type PathCommand } from 'fontkit';

export interface RoomGlyph {
  id: number;
  path: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  advance: number;
}

export interface RoomGlyphEntry {
  glyph: RoomGlyph;
  text: string;
  /** Offset and length in Unicode code points. */
  index: number;
  length: number;
  x: number;
  y: number;
}

export interface RoomShapeOptions {
  alternates?: Record<number, number>;
  ligatures?: Record<number, { length: number; glyphId: number }>;
  tracking?: number;
}

export interface RoomShape {
  entries: RoomGlyphEntry[];
  width: number;
  lineCount: number;
  lineHeight: number;
  missing: string[];
}

export interface RoomFont {
  name: string;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  axes: Font['variationAxes'];
  variation(settings: Record<string, number>): RoomFont;
  has(character: string): boolean;
  glyph(id: number): RoomGlyph;
  variants(character: string): RoomGlyph[];
  wordSwashes(text: string): Record<number, number>;
  ligatures(text: string): RoomGlyph[];
  signature(): { character: string; glyph: RoomGlyph }[];
  readyWords(): { text: string; glyph: RoomGlyph }[];
  shape(text: string, options?: RoomShapeOptions): RoomShape;
}

interface LazyArray<T> {
  get(index: number): T | undefined;
}

type Coverage = { version: 1; glyphs: number[] } | {
  version: 2;
  rangeRecords: { start: number; end: number; startCoverageIndex: number }[];
};

interface SubstitutionRule {
  type: number;
  table: {
    version?: number;
    coverage?: Coverage;
    deltaGlyphID?: number;
    substitute?: LazyArray<number>;
    alternateSet?: LazyArray<number[]>;
    ligatureSets?: LazyArray<{ glyph: number; components: number[] }[]>;
    lookupType?: number;
    extension?: SubstitutionRule['table'];
  };
}

// Fontkit accepts pre-mapped glyphs and exposes decoded OpenType tables. The
// published type package only declares the text overload and common tables.
interface OutlineFont extends Font {
  layout(text: string | Glyph[], features?: Record<string, boolean>): GlyphRun;
  GSUB?: {
    featureList: { tag: string; feature: { lookupListIndexes: number[] } }[];
    lookupList: LazyArray<{ lookupType: number; subTables: SubstitutionRule['table'][] }>;
  };
}

const alternateFeature = /^(?:aalt|salt|swsh|cswh|init|fina|titl|hist|ornm|nalt|case|locl|smcp|c2sc|zero|onum|lnum|pnum|tnum|ss\d\d|cv\d\d)$/;
const ligatureFeature = /^(?:liga|clig|rlig|dlig|hlig|calt|rclt|hist|ss\d\d)$/;
const plainFeatures = { liga: false, clig: false, calt: false, dlig: false, hlig: false };
const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;
const signatureLetters = Array.from('a g R Q A f e r y s t n M S W G Ч Ж Я Д в д ж и у ф & @ 0 1 4'.replaceAll(' ', ''));
const fontCache = new Map<string, Promise<RoomFont>>();
const cacheSize = 24;

function coverageIndex(coverage: Coverage | undefined, glyph: number): number {
  if (!coverage) return -1;
  if (coverage.version === 1) return coverage.glyphs.indexOf(glyph);
  const range = coverage.rangeRecords.find(({ start, end }) => glyph >= start && glyph <= end);
  return range ? range.startCoverageIndex + glyph - range.start : -1;
}

function coveredGlyphs(coverage: Coverage): Iterable<[glyph: number, index: number]> {
  if (coverage.version === 1) return coverage.glyphs.map((glyph, index) => [glyph, index]);
  return (function* () {
    for (const range of coverage.rangeRecords) {
      for (let glyph = range.start; glyph <= range.end; glyph++) {
        yield [glyph, range.startCoverageIndex + glyph - range.start] as [number, number];
      }
    }
  })();
}

function readRules(font: OutlineFont, featurePattern: RegExp): SubstitutionRule[] {
  const gsub = font.GSUB;
  if (!gsub) return [];
  const indexes = new Set(gsub.featureList
    .filter(({ tag }) => featurePattern.test(tag))
    .flatMap(({ feature }) => feature.lookupListIndexes));
  return Array.from(indexes).flatMap((index) => {
    const lookup = gsub.lookupList.get(index);
    if (!lookup) return [];
    return lookup.subTables.flatMap((table): SubstitutionRule[] => {
      if (lookup.lookupType !== 7) return [{ type: lookup.lookupType, table }];
      if (!table.extension || !table.lookupType) return [];
      return [{ type: table.lookupType, table: table.extension }];
    });
  });
}

function extractVariants(rules: SubstitutionRule[], base: number): number[] {
  const ids = new Set([base]);
  for (const { type, table } of rules) {
    if (type !== 1 && type !== 3) continue;
    const index = coverageIndex(table.coverage, base);
    if (index < 0) continue;
    if (type === 3) {
      for (const alternate of table.alternateSet?.get(index) ?? []) ids.add(alternate);
      continue;
    }
    const alternate = table.version === 1
      ? (base + (table.deltaGlyphID ?? 0)) & 0xffff
      : table.substitute?.get(index);
    if (alternate !== undefined) ids.add(alternate);
  }
  return Array.from(ids);
}

function extractLigatures(rules: SubstitutionRule[], glyphs: number[]): Set<number> {
  const ids = new Set<number>();
  for (const { type, table } of rules) {
    if (type !== 4) continue;
    const index = coverageIndex(table.coverage, glyphs[0]);
    if (index < 0) continue;
    for (const { glyph, components } of table.ligatureSets?.get(index) ?? []) {
      if (components.length === glyphs.length - 1 && components.every((id, i) => id === glyphs[i + 1])) {
        ids.add(glyph);
      }
    }
  }
  return ids;
}

const commands: Record<PathCommand['command'], string> = {
  moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z',
};

function translatedOutline(glyph: Glyph, dx: number, dy: number): string {
  return glyph.path.commands.map(({ command, args }) => {
    const coordinates = args.map((value, i) => Math.round((value + (i % 2 ? dy : dx)) * 100) / 100);
    return `${commands[command]}${coordinates.join(' ')}`;
  }).join('');
}

interface SourceSpan {
  text: string;
  index: number;
  length: number;
  compositeId?: number;
}

interface InputGlyph {
  glyph: Glyph;
  source: SourceSpan;
}

function shapeLine(font: OutlineFont, input: InputGlyph[], tracking: number, baseline: number,
  outline: (id: number) => RoomGlyph): { entries: RoomGlyphEntry[]; width: number } {
  const layout = font.layout(input.map(({ glyph }) => glyph), plainFeatures);
  const units = input.flatMap(({ glyph, source }) => glyph.codePoints.map((point) => ({ point, source })));
  if (layout.direction === 'rtl') units.reverse();
  let previousSource = input[0]?.source;
  const spans = layout.glyphs.map((glyph) => {
    const covered = new Set<SourceSpan>();
    for (const point of glyph.codePoints) {
      const match = units.findIndex((unit) => unit.point === point);
      if (match >= 0) covered.add(units.splice(match, 1)[0].source);
    }
    const ordered = Array.from(covered).sort((a, b) => a.index - b.index);
    if (ordered.length === 0) return previousSource;
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    previousSource = ordered.length === 1 ? first : {
      index: first.index,
      length: last.index + last.length - first.index,
      text: ordered.map(({ text }) => text).join(''),
    };
    return previousSource;
  });

  const entries: RoomGlyphEntry[] = [];
  let penX = 0;
  let penY = baseline;
  layout.glyphs.forEach((glyph, i) => {
    const span = spans[i];
    const position = layout.positions[i];
    const x = penX + position.xOffset;
    const y = penY + position.yOffset;
    const previous = entries[entries.length - 1];
    if (span && previous?.index === span.index) {
      const next = outline(glyph.id);
      if (next.path) {
        const dx = x - previous.x;
        const dy = y - previous.y;
        const bounds = previous.glyph.bounds;
        previous.glyph = {
          ...previous.glyph,
          path: `${previous.glyph.path}${translatedOutline(glyph, dx, dy)}`,
          bounds: {
            minX: Math.min(bounds.minX, next.bounds.minX + dx),
            maxX: Math.max(bounds.maxX, next.bounds.maxX + dx),
            minY: Math.min(bounds.minY, next.bounds.minY + dy),
            maxY: Math.max(bounds.maxY, next.bounds.maxY + dy),
          },
        };
      }
      previous.glyph = { ...previous.glyph, advance: previous.glyph.advance + position.xAdvance };
    } else if (span) {
      const { compositeId, ...source } = span;
      const rendered = outline(glyph.id);
      entries.push({ ...source, glyph: compositeId === undefined ? rendered : {
        ...rendered, id: compositeId, advance: position.xAdvance,
      }, x, y });
    }
    penX += position.xAdvance;
    penY += position.yAdvance;
    if (i < spans.length - 1 && span?.index !== spans[i + 1]?.index) penX += tracking;
  });
  return { entries, width: Math.max(0, penX) };
}

function wrapFont(font: OutlineFont): RoomFont {
  const outlines = new Map<number, RoomGlyph>();
  const alternateCache = new Map<string, RoomGlyph[]>();
  const ligatureCache = new Map<string, RoomGlyph[]>();
  const contextualGlyphs = new Map<string, Map<number, Glyph[]>>();
  const alternateRules = readRules(font, alternateFeature);
  const ligatureRules = readRules(font, ligatureFeature);
  const initialRules = readRules(font, /^init$/);
  const finalRules = readRules(font, /^fina$/);
  const featureTags = [...new Set(font.GSUB?.featureList.map(({ tag }) => tag) ?? font.availableFeatures)];
  const lineHeight = font.ascent - font.descent + (font.lineGap || 0);
  let readyWordCache: ReturnType<RoomFont['readyWords']>;

  const glyph = (id: number): RoomGlyph => {
    if (!Number.isInteger(id) || id < 0 || id >= font.numGlyphs) id = 0;
    const cached = outlines.get(id);
    if (cached) return cached;
    const loaded = font.getGlyph(id);
    const path = loaded.path.toSVG();
    const { minX, minY, maxX, maxY } = loaded.bbox;
    const bounds = path ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    const result = { id, path, bounds, advance: loaded.advanceWidth };
    outlines.set(id, result);
    return result;
  };

  const variants = (character: string): RoomGlyph[] => {
    const key = character.normalize('NFC');
    const cached = alternateCache.get(key);
    if (cached) return cached;
    const mapped = font.glyphsForString(key);
    if (mapped.length !== 1 || !mapped[0].id) return [];
    const base = mapped[0].id;
    const ids = new Set(extractVariants(alternateRules, base));
    for (const tag of featureTags) {
      if (!alternateFeature.test(tag)) continue;
      const shaped = font.layout(key, { ...plainFeatures, [tag]: true }).glyphs;
      if (shaped.length === 1) ids.add(shaped[0].id);
    }
    const rank = (id: number) => {
      if (id === base) return 0;
      const name = font.getGlyph(id).name || '';
      if (/\.(?:ss\d+|cv\d+|alt|swsh|swash|\d+$)/i.test(name)) return 1;
      if (/\.(?:subs|sups|numr|dnom|sinf|ordn)|^ord(?:feminine|masculine)/i.test(name)) return 3;
      return 2;
    };
    const result = Array.from(ids)
      .filter((id) => id > 0 && id < font.numGlyphs)
      .sort((a, b) => rank(a) - rank(b))
      .map(glyph)
      .filter((alternate) => alternate.id === base || alternate.path);
    alternateCache.set(key, result);
    return result;
  };

  const ligatures = (text: string): RoomGlyph[] => {
    const key = text.normalize('NFC');
    const cached = ligatureCache.get(key);
    if (cached) return cached;
    const mapped = font.glyphsForString(key).map(({ id }) => id);
    if (mapped.length < 2 || mapped.length > 32 || mapped.includes(0)) return [];
    const ids = extractLigatures(ligatureRules, mapped);
    const compositeOptions = new Map<number, RoomGlyph>();
    const glyphsForOption = new Map<number, Glyph[]>();
    for (const tag of featureTags) {
      if (!ligatureFeature.test(tag)) continue;
      const shaped = font.layout(key, { ...plainFeatures, [tag]: true }).glyphs;
      if (shaped.length === 1 && shaped[0].codePoints.length >= mapped.length) {
        ids.add(shaped[0].id);
        continue;
      }
      // Some programming fonts, such as Fira Code, form a visible ligature
      // from contextual substitutions while keeping every original advance.
      const components = shaped.filter(({ id }, index) => id !== mapped[index]);
      const isCompound = shaped.length === mapped.length && components.some(({ name }) =>
        /\.(?:seq|liga|spacer)\b/i.test(name || ''));
      if (!isCompound) continue;
      const id = components[components.length - 1].id;
      if (compositeOptions.has(id)) continue;
      const source = { index: 0, text: key, length: Array.from(key).length, compositeId: id };
      const input = shaped.map((glyph) => ({ glyph, source }));
      const result = shapeLine(font, input, 0, 0, glyph).entries[0]?.glyph;
      if (result?.path) {
        compositeOptions.set(id, result);
        glyphsForOption.set(id, shaped);
      }
    }
    const result = Array.from(ids).filter((id) => id > 0 && id < font.numGlyphs).map(glyph).filter(({ path }) => path);
    for (const [id, compound] of compositeOptions) {
      if (!ids.has(id)) result.push(compound);
      else glyphsForOption.delete(id);
    }
    if (glyphsForOption.size) contextualGlyphs.set(key, glyphsForOption);
    ligatureCache.set(key, result);
    return result;
  };

  return {
    name: font.fullName || font.familyName,
    unitsPerEm: font.unitsPerEm,
    ascent: font.ascent,
    descent: font.descent,
    axes: font.variationAxes,
    variation: (settings) => wrapFont(font.getVariation(settings) as OutlineFont),
    has: (character) => !!character && font.glyphsForString(character.normalize('NFC')).every(({ id }) => id !== 0),
    glyph,
    variants,
    wordSwashes(text) {
      const positions: Record<number, number> = {};
      for (const match of text.matchAll(/\p{L}[\p{L}\p{M}]*/gu)) {
        const letters = segmenter ? Array.from(segmenter.segment(match[0]), item => item.segment) : Array.from(match[0]);
        const start = Array.from(text.slice(0, match.index)).length;
        const last = letters.at(-1);
        const edges = [{ letter: letters[0], index: start, rules: initialRules, suffix: '.init' }];
        if (letters.length > 1 && last) {
          edges.push({ letter: last, index: start + Array.from(match[0]).length - Array.from(last).length, rules: finalRules, suffix: '.fina' });
        }
        for (const { letter, index, rules, suffix } of edges) {
          const [base] = font.glyphsForString(letter.normalize('NFC'));
          if (!base?.id) continue;
          const alternate = extractVariants(rules, base.id).find(id => id !== base.id && id > 0 && id < font.numGlyphs)
            ?? variants(letter).find(candidate => font.getGlyph(candidate.id).name?.endsWith(suffix))?.id;
          if (alternate !== undefined) positions[index] = alternate;
        }
      }
      return positions;
    },
    ligatures,
    signature() {
      const distinct = new Set<number>();
      return signatureLetters.flatMap((character) => {
        const choices = variants(character);
        const choice = choices.find((item, index) => index > 0 && !distinct.has(item.id));
        if (!choice) return [];
        distinct.add(choice.id);
        return [{ character, glyph: choice }];
      });
    },
    readyWords() {
      if (readyWordCache) return readyWordCache;
      const characterById = new Map<number, string>();
      for (const point of font.characterSet) {
        const character = String.fromCodePoint(point);
        if (!/^\p{L}$/u.test(character)) continue;
        const id = font.glyphForCodePoint(point).id;
        if (id && !characterById.has(id)) characterById.set(id, character);
      }
      const words = new Map<string, RoomGlyph>();
      for (const { type, table } of ligatureRules) {
        if (type !== 4 || !table.coverage) continue;
        for (const [first, index] of coveredGlyphs(table.coverage)) {
          if (!characterById.has(first)) continue;
          for (const record of table.ligatureSets?.get(index) ?? []) {
            if (record.components.length < 3 || record.components.length > 23) continue;
            const letters = [first, ...record.components].map((id) => characterById.get(id));
            if (letters.some((letter) => !letter)) continue;
            const word = letters.join('');
            const outline = glyph(record.glyph);
            if (outline.path) words.set(word, outline);
          }
        }
      }
      readyWordCache = Array.from(words, ([text, glyph]) => ({ text, glyph }));
      return readyWordCache;
    },
    shape(text, options = {}) {
      const { alternates = {}, ligatures: joins = {}, tracking = 0 } = options;
      const missing = new Set<string>();
      const entries: RoomGlyphEntry[] = [];
      let offset = 0;
      let width = 0;
      const lines = text.split('\n');
      lines.forEach((line, lineIndex) => {
        const segments = segmenter ? Array.from(segmenter.segment(line), ({ segment }) => segment) : Array.from(line);
        const input: InputGlyph[] = [];
        let cursor = 0;
        while (cursor < segments.length) {
          const character = segments[cursor];
          const index = offset;
          let text = character;
          let length = Array.from(character).length;
          let consumed = 1;
          let compositeId: number | undefined;
          let mapped = font.glyphsForString(character.normalize('NFC'));
          if (mapped.some(({ id }) => id === 0)) mapped = font.glyphsForString(character);
          const join = joins[index];
          if (join && join.length > 1 && join.length <= 32) {
            let end = cursor;
            let total = 0;
            while (end < segments.length && total < join.length) total += Array.from(segments[end++]).length;
            const phrase = segments.slice(cursor, end).join('');
            if (total === join.length && ligatures(phrase).some(({ id }) => id === join.glyphId)) {
              text = phrase;
              length = total;
              consumed = end - cursor;
              const contextual = contextualGlyphs.get(phrase.normalize('NFC'))?.get(join.glyphId);
              if (contextual) {
                mapped = contextual;
                compositeId = join.glyphId;
              } else {
                mapped = [font.getGlyph(join.glyphId, Array.from(phrase, (letter) => letter.codePointAt(0)!))];
              }
            }
          }
          if (consumed === 1 && mapped.length === 1 && alternates[index] !== undefined) {
            const alternate = variants(character).find(({ id }) => id === alternates[index]);
            if (alternate) mapped = [font.getGlyph(alternate.id, mapped[0].codePoints)];
          }
          if (mapped.some(({ id }) => id === 0)) missing.add(character);
          const source = { index, length, text, compositeId };
          for (const glyph of mapped) input.push({ glyph, source });
          offset += length;
          cursor += consumed;
        }
        const result = shapeLine(font, input, tracking, -lineIndex * lineHeight, glyph);
        entries.push(...result.entries);
        width = Math.max(width, result.width);
        offset++;
      });
      return { entries, width, lineCount: lines.length, lineHeight, missing: Array.from(missing) };
    },
  };
}

export function parseRoomFont(data: ArrayBuffer): RoomFont {
  const createFace = create as unknown as (bytes: Uint8Array) => Font | FontCollection;
  const parsed = createFace(new Uint8Array(data));
  const face = 'fonts' in parsed ? parsed.fonts[0] : parsed;
  if (!face || !face.numGlyphs || !face.unitsPerEm) throw new Error('No usable outline font found');
  return wrapFont(face as OutlineFont);
}

export function loadRoomFont(url: string): Promise<RoomFont> {
  const cached = fontCache.get(url);
  if (cached) {
    fontCache.delete(url);
    fontCache.set(url, cached);
    return cached;
  }
  const request = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`Font request failed (${response.status})`);
      return response.arrayBuffer();
    })
    .then(parseRoomFont)
    .catch((error: unknown) => {
      if (fontCache.get(url) === request) fontCache.delete(url);
      throw error;
    });
  fontCache.set(url, request);
  if (fontCache.size > cacheSize) fontCache.delete(fontCache.keys().next().value!);
  return request;
}
