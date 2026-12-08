import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, CircleHelp, Download, Gamepad2, Heart, Maximize, Minus, Plus, SlidersHorizontal, X } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { useLanguage } from '@/lib/i18n';
import type { ArcadeGlyph } from './Arcade';
import { GlyphSample, RoomCanvas, exportRoomSvg, makeRoomDownload, roomArtboard, type RoomSelection } from './RoomCanvas';
import type { RoomFont, RoomGlyph } from './fontEngine';
import {
  clamp, defaultRoomText, editRoomText, findRoomFamily, firstRoomLetter, getRoomLetters, preferredRoomFace, readRoomDraft, readRoomFavorites,
  roomFamilies, roomFontUrl, roomPapers, roomTextLimit, roomWords, roomZoom, saveRoomDraft, saveRoomFavorites,
  type RoomDraft, type RoomFace, type RoomFamily,
} from './roomData';
import './type-room.css';

const Arcade = lazy(() => import('./Arcade'));

type Modal = 'gallery' | 'keys' | 'arcade' | 'export' | 'settings';
type Panel = 'variants' | 'ligatures' | 'words';
type LigatureChoice = { start: number; length: number; text: string; glyph: RoomGlyph };
type FontStatus = { url: string; font?: RoomFont; error?: boolean };
const numberFormat = (n: number) => String(n).padStart(2, '0');

function RoomModal({ title, onClose, closeLabel, children, wide = false }: { title: string; onClose: () => void; closeLabel: string; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  return <dialog ref={dialog} className={`type-room-modal${wide ? ' type-room-modal--wide' : ''}`} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="type-room-modal__content">
      <header className="type-room-modal__header"><h2>{title}</h2><button className="type-room__icon" type="button" onClick={onClose} aria-label={closeLabel} autoFocus><X size={18} /></button></header>
      {children}
    </div>
  </dialog>;
}

function VariantCard({ glyph, number, active, saved, label, favoriteLabel, onChoose, onFavorite }: { glyph: RoomGlyph; number: number; active: boolean; saved: boolean; label: string; favoriteLabel: string; onChoose: () => void; onFavorite: () => void }) {
  return <div className="type-room__variant" data-current={active}>
    <button className="type-room__variant-main" type="button" aria-label={`${label} ${number}`} aria-pressed={active} onClick={onChoose}>
      <GlyphSample glyph={glyph} />
      <span>{numberFormat(number)}</span>
    </button>
    <button className="type-room__heart" type="button" aria-label={`${favoriteLabel} ${number}`} aria-pressed={saved} onClick={onFavorite}><Heart size={14} fill={saved ? 'currentColor' : 'none'} /></button>
  </div>;
}

function useRoomFont(url: string, opticalSize?: number) {
  const [value, setValue] = useState<FontStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    import('./fontEngine').then(({ loadRoomFont }) => loadRoomFont(url)).then(font => {
      const weights = font.axes.wght;
      const optics = font.axes.opsz;
      const settings: Record<string, number> = {};
      if (weights && weights.default !== 400) settings.wght = clamp(400, weights.min, weights.max);
      if (optics && opticalSize !== undefined) settings.opsz = clamp(opticalSize, optics.min, optics.max);
      return Object.keys(settings).length ? font.variation(settings) : font;
    }).then(font => { if (current) setValue({ url, font }); }, () => { if (current) setValue({ url, error: true }); });
    return () => { current = false; };
  }, [url, opticalSize, attempt]);
  const retry = () => { setValue(null); setAttempt(value => value + 1); };
  return { font: value?.url === url ? value.font ?? null : null, error: value?.url === url && value.error, retry };
}

export default function TypeLabPage() {
  const { language } = useLanguage();
  const say = (en: string, ru: string) => language === 'ru' ? ru : en;
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState(() => readRoomDraft(params.get('font')));
  const [selection, setSelection] = useState<RoomSelection>(() => firstRoomLetter(draft.text));
  const [panel, setPanel] = useState<Panel>('variants');
  const [modal, setModal] = useState<Modal | null>(null);
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [favorites, setFavorites] = useState(readRoomFavorites);
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const [persisted, setPersisted] = useState(true);
  const soundRef = useRef<AudioContext | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const familyStrip = useRef<HTMLDivElement>(null);
  const toolsRegion = useRef<HTMLDivElement>(null);
  const sessionParams = useRef(params);
  const family = findRoomFamily(draft.family) || roomFamilies[0];
  const paper = roomPapers.find(choice => choice.id === draft.paper) || roomPapers[0];
  const canSwash = 'swashes' in family && family.swashes;
  const { font, error, retry } = useRoomFont(roomFontUrl(family, draft.face), 'opticalSize' in family ? family.opticalSize : undefined);
  const characters = useMemo(() => Array.from(draft.text), [draft.text]);
  const letters = useMemo(() => getRoomLetters(draft.text), [draft.text]);
  const selectionText = characters.slice(selection.start, selection.end).join('');
  const single = letters.some(({ start, end }) => start === selection.start && end === selection.end);
  const alternateChoices = useMemo(() => canSwash && draft.swashes && font
    ? { ...font.wordSwashes(draft.text), ...draft.alternates }
    : draft.alternates, [canSwash, draft.swashes, font, draft.text, draft.alternates]);
  const shape = useMemo(() => font?.shape(draft.text, { alternates: alternateChoices, ligatures: draft.ligatures, tracking: draft.tracking * font.unitsPerEm / 100 }) ?? null, [font, draft.text, alternateChoices, draft.ligatures, draft.tracking]);
  const variants = useMemo(() => font && single && selectionText.trim() ? font.variants(selectionText) : [], [font, single, selectionText]);
  const signatures = useMemo(() => font?.signature().filter(entry => entry.glyph.path).slice(0, 14) ?? [], [font]);
  const builtInWords = useMemo(() => panel === 'words' ? font?.readyWords().slice(0, 30) ?? [] : [], [font, panel]);
  const words = useMemo(() => {
    if (!font) return [];
    const presets = [...roomWords[language], ...roomWords[language === 'ru' ? 'en' : 'ru']]
      .filter(word => Array.from(word).every(letter => !letter.trim() || font.has(letter)));
    return [...new Set([...builtInWords.map(word => word.text), ...presets])];
  }, [font, language, builtInWords]);
  const ligatures = useMemo(() => {
    if (!font || panel !== 'ligatures') return [];
    const choices: LigatureChoice[] = [];
    const first = single ? 0 : letters.findIndex(letter => letter.start === selection.start);
    if (first < 0) return [];
    const last = single ? letters.length : first + 1;
    for (let index = first; index < last; index++) {
      const { start } = letters[index];
      const ends = single ? [letters[index + 1]?.end, letters[index + 2]?.end] : [selection.end];
      for (const end of ends) {
        if (end === undefined || end - start < 2) continue;
        const text = characters.slice(start, end).join('');
        if (/\s/u.test(text)) continue;
        for (const glyph of font.ligatures(text)) choices.push({ start, length: end - start, text, glyph });
      }
    }
    return choices;
  }, [font, panel, single, characters, letters, selection.start, selection.end]);

  const arcadeGlyphs = useMemo<ArcadeGlyph[]>(() => {
    if (!font || modal !== 'arcade') return [];
    const unique = new Map<string, RoomGlyph>();
    for (const entry of shape?.entries ?? []) if (entry.glyph.path) unique.set(entry.text, entry.glyph);
    for (const { character, glyph } of signatures) if (!unique.has(character)) unique.set(character, glyph);
    for (const letter of 'ONODAFJNRW&') {
      const glyph = font.variants(letter)[0];
      if (glyph?.path && !unique.has(letter)) unique.set(letter, glyph);
    }
    return [...unique].map(([letter, { path, bounds }]) => ({ letter, path, bounds }));
  }, [font, modal, shape, signatures]);

  const usedGlyphId = alternateChoices[selection.start] ?? variants[0]?.id;
  const selectedNumber = Math.max(0, variants.findIndex(glyph => glyph.id === usedGlyphId));
  const currentLigature = draft.ligatures[selection.start];
  const favoriteKey = (glyph: RoomGlyph) => `${family.id}/${draft.face}/${glyph.id}`;
  const favoriteCount = variants.filter(glyph => favorites.includes(favoriteKey(glyph))).length;
  const shownVariants = variants.map((glyph, index) => ({ glyph, index })).filter(({ glyph }) => !favoriteOnly || favorites.includes(favoriteKey(glyph)));
  const closeModal = useCallback(() => setModal(null), []);

  useEffect(() => {
    if (!sessionParams.current.has('font')) return;
    const next = new URLSearchParams(sessionParams.current);
    next.delete('font');
    setParams(next, { replace: true });
  }, [setParams]);
  useEffect(() => { setPersisted(saveRoomDraft(draft)); }, [draft]);
  useEffect(() => { saveRoomFavorites(favorites); }, [favorites]);
  useEffect(() => () => { void soundRef.current?.close().catch(() => undefined); }, []);
  useEffect(() => {
    const rail = familyStrip.current;
    const selected = rail?.querySelector('[aria-pressed="true"]');
    if (!rail || !selected) return;
    const visible = rail.getBoundingClientRect();
    const button = selected.getBoundingClientRect();
    if (button.left < visible.left) rail.scrollLeft -= visible.left - button.left;
    else if (button.right > visible.right) rail.scrollLeft += button.right - visible.right;
  }, [family.id]);
  useEffect(() => {
    if (panel === 'variants') return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolsRegion.current?.contains(event.target)) setPanel('variants');
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [panel]);
  useEffect(() => {
    const button = strip.current?.querySelector<HTMLElement>(`[data-index="${selection.start}"]`);
    if (!button || !strip.current) return;
    const viewport = strip.current;
    const overRight = button.offsetLeft + button.offsetWidth - viewport.scrollLeft - viewport.clientWidth;
    if (overRight > 0) viewport.scrollLeft += overRight;
    if (button.offsetLeft < viewport.scrollLeft) viewport.scrollLeft = button.offsetLeft;
  }, [selection.start]);

  function update(patch: Partial<RoomDraft>) { setDraft(value => ({ ...value, ...patch })); }

  function playSound(active = draft.sound) {
    if (!active || typeof AudioContext === 'undefined') return;
    try {
      const ctx = soundRef.current ??= new AudioContext();
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      const tone = ctx.createOscillator();
      const volume = ctx.createGain();
      const time = ctx.currentTime;
      tone.type = 'sine';
      tone.frequency.setValueAtTime(460, time);
      tone.frequency.exponentialRampToValueAtTime(270, time + 0.045);
      volume.gain.setValueAtTime(0.055, time);
      volume.gain.exponentialRampToValueAtTime(0.001, time + 0.065);
      tone.connect(volume).connect(ctx.destination);
      tone.start(time);
      tone.stop(time + 0.07);
    } catch { /* audio is optional */ }
  }

  function useText(text: string, reset = false) {
    const next = editRoomText(draft, text);
    if (reset) {
      const ready = builtInWords.find(word => word.text === text);
      const length = Array.from(text).length;
      update({ text: next.text, alternates: {}, ligatures: ready ? { 0: { length, glyphId: ready.glyph.id } } : {} });
      setSelection(ready ? { start: 0, end: length } : firstRoomLetter(next.text));
    } else {
      setDraft(next);
      const nextLetters = getRoomLetters(next.text);
      const same = nextLetters.find(letter => letter.start === selection.start && letter.letter.trim());
      setSelection(same || firstRoomLetter(next.text));
    }
  }

  function pickFamily(id: RoomFamily['id']) {
    if (id === draft.family) return;
    const next = findRoomFamily(id);
    if (!next) return;
    setFavoriteOnly(false);
    update({ family: id, face: preferredRoomFace(next, draft.face), alternates: {}, ligatures: {} });
    playSound();
  }

  function pickFace(face: RoomFace) {
    if (face === draft.face) return;
    setFavoriteOnly(false);
    update({ face, alternates: {}, ligatures: {} });
    playSound();
  }

  function chooseLetter(index: number, length?: number, range = false) {
    const current = letters.find(letter => letter.start === index);
    const endOfLetter = length === undefined ? current?.end ?? index + 1 : index + length;
    const start = range ? Math.min(selection.start, index) : index;
    const lastAllowed = letters.filter(letter => letter.start >= start).slice(0, 3).at(-1)?.end;
    const end = range ? Math.min(lastAllowed ?? endOfLetter, Math.max(selection.end, endOfLetter)) : endOfLetter;
    setSelection({ start, end });
    setPanel(letters.some(letter => letter.start === start && letter.end === end) ? 'variants' : 'ligatures');
    setFavoriteOnly(false);
  }

  function explore(index = selection.start, length = selection.end - selection.start) {
    if (!letters.some(letter => letter.start === index && letter.end === index + length)) { chooseLetter(index, length); return; }
    if (selection.start !== index || !single) chooseLetter(index);
    setPanel('variants');
    setModal('gallery');
  }

  function moveLetter(step: number) {
    const available = letters.filter(({ letter }) => letter.trim());
    if (!available.length) return;
    const current = available.findIndex(letter => letter.start === selection.start);
    const next = current < 0 ? (step > 0 ? 0 : available.length - 1) : (current + step + available.length) % available.length;
    chooseLetter(available[next].start);
    playSound();
  }

  function applyVariant(glyph: RoomGlyph, index = selection.start) {
    setDraft(value => {
      const ligatures = { ...value.ligatures };
      for (const key of Object.keys(ligatures).map(Number)) {
        if (key <= index && key + ligatures[key].length > index) delete ligatures[key];
      }
      return { ...value, alternates: { ...value.alternates, [index]: glyph.id }, ligatures };
    });
    playSound();
  }

  function walkVariant(step: number) {
    if (variants.length > 1) applyVariant(variants[(selectedNumber + step + variants.length) % variants.length]);
  }

  function toggleFavorite(glyph: RoomGlyph) {
    const key = favoriteKey(glyph);
    setFavorites(value => value.includes(key) ? value.filter(id => id !== key) : [...value, key]);
  }

  function applyLigature(choice: LigatureChoice) {
    setSelection({ start: choice.start, end: choice.start + choice.length });
    setDraft(value => {
      const alternates = { ...value.alternates };
      for (let index = choice.start; index < choice.start + choice.length; index += 1) delete alternates[index];
      const ligatures = { ...value.ligatures };
      for (const key of Object.keys(ligatures).map(Number)) {
        if (key < choice.start + choice.length && key + ligatures[key].length > choice.start) delete ligatures[key];
      }
      return { ...value, alternates, ligatures: { ...ligatures, [choice.start]: { length: choice.length, glyphId: choice.glyph.id } } };
    });
    playSound();
  }

  function removeLigature(index: number) {
    setDraft(value => {
      const ligatures = { ...value.ligatures };
      delete ligatures[index];
      return { ...value, ligatures };
    });
  }

  function pickSignature(letter: string, glyph: RoomGlyph) {
    const index = Math.min(selection.start, roomTextLimit - 1);
    const next = editRoomText(draft, [...characters.slice(0, index), letter, ...characters.slice(selection.end)].join(''));
    const ligatures = { ...next.ligatures };
    for (const key of Object.keys(ligatures).map(Number)) {
      if (key <= index && key + ligatures[key].length > index) delete ligatures[key];
    }
    setDraft({ ...next, ligatures, alternates: { ...next.alternates, [index]: glyph.id } });
    setSelection({ start: index, end: index + Array.from(letter).length });
    setPanel('variants');
    setFavoriteOnly(false);
    playSound();
  }

  function resizeBy(delta: number) { update({ zoom: clamp(draft.zoom + delta, roomZoom.min, roomZoom.max) }); }

  function keyboardAction(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || (modal && modal !== 'gallery')) return;
    const key = event.key.toLowerCase();
    if (key === 'escape' && !modal && panel !== 'variants') {
      event.preventDefault();
      setPanel('variants');
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === 's') {
      event.preventDefault();
      setNotice(saveRoomDraft(draft) ? say('Saved on this device', 'Сохранено на этом устройстве') : say('Device storage is unavailable', 'Хранилище устройства недоступно'));
      return;
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable], [role="combobox"], [role="listbox"]') && !event.altKey) return;
    const action = {
      arrowleft: () => moveLetter(-1), arrowright: () => moveLetter(1),
      arrowup: () => walkVariant(1), arrowdown: () => walkVariant(-1),
      f: () => variants[selectedNumber] && toggleFavorite(variants[selectedNumber]),
      'а': () => variants[selectedNumber] && toggleFavorite(variants[selectedNumber]),
      g: () => modal === 'gallery' ? closeModal() : single && variants.length > 0 && explore(),
      'п': () => modal === 'gallery' ? closeModal() : single && variants.length > 0 && explore(),
    }[key];
    if (action) { event.preventDefault(); action(); }
  }

  const handlers = useRef({ keyboardAction, moveLetter, walkVariant, explore, resizeBy, pickFamily, pickFace, update, closeModal, single, modal, draft });
  handlers.current = { keyboardAction, moveLetter, walkVariant, explore, resizeBy, pickFamily, pickFace, update, closeModal, single, modal, draft };
  useEffect(() => {
    function keyDown(event: KeyboardEvent) { handlers.current.keyboardAction(event); }
    document.addEventListener('keydown', keyDown);
    return () => document.removeEventListener('keydown', keyDown);
  }, []);
  useEffect(() => {
    if (!navigator.getGamepads) return;
    let index = -1;
    let previous: boolean[] = [];
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      let pad: Gamepad | undefined;
      try { pad = Array.from(navigator.getGamepads()).find((value): value is Gamepad => Boolean(value?.connected)); } catch { return; }
      if (!pad) {
        if (index >= 0) { previous = []; index = -1; setConnected(false); }
        return;
      }
      if (index !== pad.index) { previous = []; index = pad.index; setConnected(true); }
      const pressed = pad.buttons.map(button => button.pressed);
      const active = handlers.current;
      if (active.modal !== 'arcade') {
        const newly = (button: number) => pressed[button] && !previous[button];
        const nextFamily = (step: number) => {
          const current = roomFamilies.findIndex(family => family.id === active.draft.family);
          active.pickFamily(roomFamilies[(current + step + roomFamilies.length) % roomFamilies.length].id);
        };
        if (newly(14)) active.moveLetter(-1);
        if (newly(15)) active.moveLetter(1);
        if (newly(12)) active.walkVariant(1);
        if (newly(13)) active.walkVariant(-1);
        if (newly(0) && !active.modal && active.single) active.explore();
        if (newly(1) && active.modal) active.closeModal();
        if (newly(4)) nextFamily(-1);
        if (newly(5)) nextFamily(1);
        if (newly(6)) active.resizeBy(-10);
        if (newly(7)) active.resizeBy(10);
        if (newly(2)) {
          const family = findRoomFamily(active.draft.family);
          if (family?.italic) active.pickFace(active.draft.face === 'regular' ? 'italic' : 'regular');
        }
        if (newly(3)) {
          const current = roomPapers.findIndex(paper => paper.id === active.draft.paper);
          active.update({ paper: roomPapers[(current + 1) % roomPapers.length].id });
        }
      }
      previous = pressed;
    }, 40);
    return () => window.clearInterval(timer);
  }, []);

  async function download(format: 'svg' | 'png') {
    if (!font || !shape || exporting) return;
    setExporting(true);
    try {
      const file = await makeRoomDownload(exportRoomSvg(shape, font, draft, paper), format);
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = `onod-${family.id}.${format}`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 20_000);
      setNotice(say(`${format.toUpperCase()} exported`, `${format.toUpperCase()} выгружен`));
      closeModal();
    } catch { setNotice(say('Could not export. Try again.', 'Не удалось экспортировать. Попробуйте снова.')); }
    finally { setExporting(false); }
  }

  const labels = {
    title: say('Type Lab', 'Редактор глифов'), type: say('Preview text', 'Текст для превью'), family: say('Typeface', 'Гарнитура'), style: say('Style', 'Начертание'),
    close: say('Close', 'Закрыть'), keys: say('Keyboard & controller', 'Клавиши и геймпад'), gallery: say('Glyph gallery', 'Галерея глифов'),
    arcade: say('Arcade', 'Аркада'), export: say('Export', 'Экспорт'), glyph: say('Variant', 'Вариант'), favorite: say('Favorite variant', 'Избранный вариант'),
  };
  const canvasReady = font && shape?.entries.some(entry => entry.glyph.path);
  const canvasMessage = error ? say('The typeface could not be loaded.', 'Не удалось загрузить гарнитуру.') : font ? say('Type a word to begin', 'Наберите слово для начала') : say('Loading the typeface…', 'Загружаем гарнитуру…');

  function variantCards(items: typeof shownVariants, closeOnChoose = false) {
    return items.map(({ glyph, index }) => <VariantCard key={glyph.id} glyph={glyph} number={index + 1} active={glyph.id === usedGlyphId}
      label={labels.glyph} favoriteLabel={labels.favorite} saved={favorites.includes(favoriteKey(glyph))}
      onChoose={() => { applyVariant(glyph); if (closeOnChoose) closeModal(); }} onFavorite={() => toggleFavorite(glyph)} />);
  }

  return <section className="type-room" aria-labelledby="type-room-title">
    <h1 className="sr-only" id="type-room-title">{labels.title}</h1>
    <div className="type-room__top">
      <div className="type-room__families" ref={familyStrip} role="group" aria-label={labels.family}>
        {roomFamilies.map(item => <button key={item.id} type="button" aria-pressed={family.id === item.id} onClick={() => pickFamily(item.id)}>{item.name}</button>)}
      </div>
      <div className="type-room__header-actions">
        <button className="type-room__button type-room__arcade-button" type="button" aria-label={labels.arcade} onClick={() => setModal('arcade')} disabled={!font}><Gamepad2 size={16} /><span>{labels.arcade}</span></button>
        <button className="type-room__button type-room__button--primary" type="button" onClick={() => { setNotice(''); setModal('export'); }} disabled={!canvasReady}><Download size={15} /><span>{labels.export}</span></button>
      </div>
    </div>

    <div className="type-room__toolbar">
      <div className="type-room__typeset">
        <div className="type-room__segments" role="group" aria-label={labels.style}>
          {canSwash ? <>
            <button type="button" aria-pressed={draft.swashes} onClick={() => update({ swashes: true })}>{say('Swashes', 'Росчерки')}</button>
            <button type="button" aria-pressed={!draft.swashes} onClick={() => update({ swashes: false })}>{say('Classic', 'Классика')}</button>
          </> : family.italic ? <>
            <button type="button" aria-pressed={draft.face === 'regular'} onClick={() => pickFace('regular')}>{say('Regular', 'Прямое')}</button>
            <button type="button" aria-pressed={draft.face === 'italic'} onClick={() => pickFace('italic')}>{family.id === 'maziusdisplay' ? say('Extra Italic', 'Экстракурсив') : say('Italic', 'Курсив')}</button>
          </> : <span className="type-room__style-name">{'calligraphic' in family ? say('Calligraphy', 'Каллиграфия') : say('Regular', 'Прямое')}</span>}
        </div>
        <div className="type-room__features" ref={toolsRegion}>
          <button type="button" className="type-room__tool" aria-expanded={panel === 'ligatures'} aria-controls={panel === 'ligatures' ? 'type-room-options' : undefined} onClick={() => setPanel(panel === 'ligatures' ? 'variants' : 'ligatures')}>{say('Ligatures', 'Лигатуры')} <ChevronDown size={12} /></button>
          <button type="button" className="type-room__tool" aria-label={say('Ready-made words', 'Готовые слова')} aria-expanded={panel === 'words'} aria-controls={panel === 'words' ? 'type-room-options' : undefined} onClick={() => setPanel(panel === 'words' ? 'variants' : 'words')}>
            <span className="type-room__words-wide">{say('Ready-made words', 'Готовые слова')}</span><span className="type-room__words-short">{say('Words', 'Слова')}</span><ChevronDown size={12} />
          </button>
          {panel !== 'variants' && <section id="type-room-options" className="type-room__options" aria-label={panel === 'words' ? say('Ready-made words', 'Готовые слова') : say('Ligatures', 'Лигатуры')}>
            {panel === 'words' ? <div className="type-room__words">{words.map(word => <button type="button" key={word} aria-pressed={draft.text === word} onClick={() => { useText(word, true); setPanel('variants'); }}>{word}<ArrowRight size={13} /></button>)}</div> : <>
              <p className="type-room__empty">{say('Shift + click to choose two or three letters.', 'Чтобы выбрать буквы, нажмите на них с Shift.')}</p>
              {currentLigature && <button className="type-room__button type-room__split" type="button" onClick={() => removeLigature(selection.start)}><X size={14} />{say('Remove ligature', 'Разъединить буквы')}</button>}
              {ligatures.length ? <div className="type-room__combos">{ligatures.map(choice => <button type="button" key={`${choice.start}/${choice.length}/${choice.glyph.id}`} onClick={() => applyLigature(choice)} aria-label={`${say('Apply ligature', 'Применить лигатуру')} ${choice.text} · ${choice.start + 1}`} aria-pressed={draft.ligatures[choice.start]?.glyphId === choice.glyph.id && draft.ligatures[choice.start]?.length === choice.length}><GlyphSample glyph={choice.glyph} /><span>{choice.text}</span></button>)}</div> : <p className="type-room__empty">{say('No ligatures in this selection.', 'Для выбранных букв нет лигатур.')}</p>}
            </>}
          </section>}
        </div>
      </div>
      <div className="type-room__appearance">
        <div className="type-room__papers" role="group" aria-label={say('Canvas color', 'Цвет холста')}>
          {roomPapers.map(item => <button key={item.id} type="button" className="type-room__swatch" aria-label={item.name[language === 'ru' ? 1 : 0]} title={item.name[language === 'ru' ? 1 : 0]} aria-pressed={paper.id === item.id}
            style={{ backgroundColor: item.background, color: item.ink }} onClick={() => update({ paper: item.id })}>{paper.id === item.id && <Check size={12} />}</button>)}
        </div>
        <div className="type-room__size" role="group" aria-label={say('Size', 'Размер')}>
          <button type="button" className="type-room__icon" aria-label={say('Smaller', 'Уменьшить')} onClick={() => resizeBy(-10)} disabled={draft.zoom <= roomZoom.min}><Minus size={14} /></button>
          <button type="button" className="type-room__zoom" aria-label={say('Reset size to 100%', 'Вернуть размер 100%')} onClick={() => update({ zoom: 100 })}>{draft.zoom}%</button>
          <button type="button" className="type-room__icon" aria-label={say('Larger', 'Увеличить')} onClick={() => resizeBy(10)} disabled={draft.zoom >= roomZoom.max}><Plus size={14} /></button>
        </div>
        <button type="button" className="type-room__tool type-room__shadow" aria-pressed={draft.shadow} onClick={() => update({ shadow: !draft.shadow })}>{say('Shadow', 'Тень')}</button>
        <button type="button" className="type-room__icon" aria-label={say('Specimen settings', 'Настройки превью')} title={say('Specimen settings', 'Настройки превью')} onClick={() => setModal('settings')}><SlidersHorizontal size={16} /></button>
        <button type="button" className="type-room__icon type-room__help" aria-label={labels.keys} title={labels.keys} onClick={() => setModal('keys')}><CircleHelp size={17} /></button>
      </div>
    </div>

    <section className="type-room__surface" style={{ backgroundColor: paper.background, color: paper.ink }} aria-label={say('Type specimen', 'Превью шрифта')}>
      <div className="type-room__art">
        <RoomCanvas shape={shape} font={font} draft={draft} selection={selection} message={canvasMessage} description={say('Vector preview', 'Векторное превью')} onSelect={chooseLetter} onExplore={explore} />
        {error && <button className="type-room__button type-room__retry" type="button" onClick={retry}>{say('Retry', 'Повторить')}</button>}
      </div>
      <div className="type-room__surface-controls">
        <div className="type-room__word-entry">
          <input id="type-room-text" aria-label={labels.type} value={draft.text} autoComplete="off" spellCheck={false} onChange={event => useText(event.target.value)} placeholder={say('Type a word…', 'Наберите слово…')} />
          <button type="button" onClick={() => useText('', true)} className="type-room__icon" aria-label={say('Clear text', 'Очистить текст')} disabled={!draft.text}><X size={14} /></button>
        </div>
        <div className="type-room__letter-bar">
          <button className="type-room__icon" type="button" onClick={() => moveLetter(-1)} disabled={!canvasReady} aria-label={say('Previous letter', 'Предыдущая буква')}><ArrowLeft size={15} /></button>
          <div ref={strip} className="type-room__letter-strip" role="group" aria-label={say('Letters in the specimen', 'Буквы в превью')}>
            {letters.map(({ letter, start, end }, index) => <button key={start} data-index={start} type="button" className="type-room__letter" disabled={!letter.trim() || !font?.has(letter)} aria-pressed={start >= selection.start && start < selection.end} aria-label={`${say('Letter', 'Буква')} ${index + 1} · ${letter}`}
              onClick={event => chooseLetter(start, end - start, event.shiftKey)} onDoubleClick={() => explore(start, end - start)}>{letter.trim() || '·'}</button>)}
          </div>
          <button className="type-room__icon" type="button" onClick={() => moveLetter(1)} disabled={!canvasReady} aria-label={say('Next letter', 'Следующая буква')}><ArrowRight size={15} /></button>
        </div>
        <span className="type-room__controller" title={connected ? say('Controller connected', 'Геймпад подключен') : say('Controller supported', 'Поддержка геймпада')}><Gamepad2 size={17} /><span className="sr-only">{connected ? say('Connected', 'Подключен') : say('Controller supported', 'Поддержка геймпада')}</span></span>
      </div>
    </section>
    {Boolean(shape?.missing.length) && <div className="type-room__missing" role="status"><span>{say('Unavailable in this face', 'Нет в этом начертании')} {shape.missing.join(' ')}</span>
      {family.id !== 'cormorantgaramond' && shape.missing.some(character => /\p{Script=Cyrillic}/u.test(character)) && <button type="button" className="type-room__tool" onClick={() => pickFamily('cormorantgaramond')}>{say('Use Cormorant Garamond', 'Выбрать Cormorant Garamond')}</button>}
    </div>}

    <div className="type-room__trays">
      <section className="type-room__tray" aria-label={say('Glyph variants', 'Варианты глифов')}>
        <div className="type-room__tray-heading">
          <div className="type-room__tray-title"><h2>{say('Variants', 'Варианты')}</h2>{variants.length > 0 && <span>{selectionText} · {numberFormat(selectedNumber + 1)} / {numberFormat(variants.length)}</span>}</div>
          <div className="type-room__variant-actions">
            <button className="type-room__icon" type="button" aria-label={say('Previous variant', 'Предыдущий вариант')} onClick={() => walkVariant(-1)} disabled={variants.length < 2}><ArrowDown size={15} /></button>
            <button className="type-room__icon" type="button" aria-label={say('Next variant', 'Следующий вариант')} onClick={() => walkVariant(1)} disabled={variants.length < 2}><ArrowUp size={15} /></button>
            <button className="type-room__icon" type="button" aria-label={say('Show favorites', 'Показать избранное')} aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly(value => !value)} disabled={!variants.length}><Heart size={15} fill={favoriteOnly ? 'currentColor' : 'none'} /></button>
            <button className="type-room__tool type-room__gallery-button" type="button" onClick={() => explore()} aria-label={labels.gallery} title={labels.gallery} disabled={!variants.length}><Maximize size={14} /><span>{say('Gallery', 'Галерея')}</span></button>
          </div>
        </div>
        <div className="type-room__glyph-grid type-room__glyph-grid--rail">
          {shownVariants.length ? variantCards(shownVariants) : <p className="type-room__empty">{favoriteOnly ? say('No saved variants for this letter.', 'У этой буквы пока нет избранных вариантов.') : say('Choose a letter on the canvas.', 'Выберите букву на холсте.')}</p>}
        </div>
      </section>
      <section className="type-room__tray type-room__signature" aria-label={say('Signature glyphs', 'Характерные глифы')}>
        <div className="type-room__tray-heading"><h2>{say('Signature glyphs', 'Характерные глифы')}</h2></div>
        <div className="type-room__signature-row">{signatures.map(({ character, glyph }) => <button type="button" aria-label={`${say('Try glyph', 'Попробовать глиф')} ${character} · ${glyph.id}`} key={`${character}/${glyph.id}`} onClick={() => pickSignature(character, glyph)}><GlyphSample glyph={glyph} /></button>)}</div>
      </section>
    </div>
    <div className="type-room__foot"><span role="status">{notice || (!persisted ? say('Changes stay in this tab', 'Изменения доступны в этой вкладке') : '')}</span><a href={`${import.meta.env.BASE_URL}assets/type-room/${family.id}/OFL.txt`} target="_blank" rel="noopener noreferrer">{say('Typeface license', 'Лицензия шрифта')} ↗</a></div>

    {modal === 'gallery' && <RoomModal title={labels.gallery} closeLabel={labels.close} onClose={closeModal} wide>
      <div className="type-room-modal__body">
        <div className="type-room-modal__gallery-header"><p>{`${selectionText} · ${family.name}`}</p><button className="type-room__button" type="button" aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly(value => !value)}><Heart size={15} fill={favoriteOnly ? 'currentColor' : 'none'} />{say('Favorites', 'Избранное')} {favoriteCount}</button></div>
        {shownVariants.length ? <div className="type-room__glyph-grid type-room__glyph-grid--wide">{variantCards(shownVariants, true)}</div> : <p className="type-room__empty">{say('No saved variants for this letter.', 'У этой буквы пока нет избранных вариантов.')}</p>}
      </div>
    </RoomModal>}
    {modal === 'keys' && <RoomModal title={labels.keys} closeLabel={labels.close} onClose={closeModal}>
      <dl className="type-room-modal__keys">
        <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>{say('Select previous or next letter', 'Выбрать соседнюю букву')}</dd></div>
        <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>{say('Cycle through variants', 'Перебрать варианты')}</dd></div>
        <div><dt><kbd>Shift</kbd> + <kbd>{say('click', 'клик')}</kbd></dt><dd>{say('Select a ligature range', 'Выбрать буквы для лигатуры')}</dd></div>
        <div><dt><kbd>G</kbd> / <kbd>{say('Cross', 'Крест')}</kbd></dt><dd>{labels.gallery}</dd></div>
        <div><dt><kbd>F</kbd></dt><dd>{say('Toggle glyph favorite', 'Добавить вариант в избранное или убрать из него')}</dd></div>
        <div><dt><kbd>⌘ / Ctrl</kbd> + <kbd>S</kbd></dt><dd>{say('Save on this device', 'Сохранить на этом устройстве')}</dd></div>
        <div><dt><kbd>L1 / R1</kbd></dt><dd>{say('Switch typeface', 'Сменить гарнитуру')}</dd></div>
        <div><dt><kbd>L2 / R2</kbd></dt><dd>{say('Change size', 'Изменить размер')}</dd></div>
        <div><dt><kbd>{say('Square / Triangle', 'Квадрат / Треугольник')}</kbd></dt><dd>{say('Switch style or canvas color', 'Сменить начертание или цвет холста')}</dd></div>
      </dl>
    </RoomModal>}
    {modal === 'settings' && <RoomModal title={say('Specimen settings', 'Настройки превью')} closeLabel={labels.close} onClose={closeModal}>
      <div className="type-room-modal__body type-room-modal__settings">
        <label className="type-room__tracking"><span>{say('Tracking', 'Интервал')} <output>{draft.tracking > 0 ? '+' : ''}{draft.tracking}%</output></span><input type="range" min={-8} max={24} value={draft.tracking} onChange={event => update({ tracking: Number(event.target.value) })} /></label>
        <label><input type="checkbox" checked={draft.guides} onChange={event => update({ guides: event.target.checked })} />{say('Guides', 'Направляющие')}</label>
        <label><input type="checkbox" checked={draft.sound} onChange={event => { update({ sound: event.target.checked }); playSound(event.target.checked); }} />{say('Sound', 'Звук')}</label>
      </div>
    </RoomModal>}
    {modal === 'export' && <RoomModal title={labels.export} closeLabel={labels.close} onClose={closeModal}>
      <div className="type-room-modal__body"><p>{roomArtboard.width} × {roomArtboard.height} px · {say('current canvas', 'текущий холст')}</p><div className="type-room-modal__downloads">
        <button className="type-room__button type-room__button--primary" type="button" onClick={() => void download('svg')} disabled={exporting}><Download size={16} />{say('Vector SVG', 'SVG в кривых')}</button>
        <button className="type-room__button" type="button" onClick={() => void download('png')} disabled={exporting}><Download size={16} />{say('PNG image', 'Изображение PNG')}</button>
      </div>{notice && <p role="status">{notice}</p>}</div>
    </RoomModal>}
    {modal === 'arcade' && <RoomModal title={labels.arcade} closeLabel={labels.close} onClose={closeModal} wide>
      <Suspense fallback={<p className="type-room-modal__body" role="status">{say('Loading…', 'Загрузка…')}</p>}>
        <Arcade glyphs={arcadeGlyphs} family={family.name} language={language} onClose={closeModal} word={draft.text} soundEnabled={draft.sound} />
      </Suspense>
    </RoomModal>}
  </section>;
}
