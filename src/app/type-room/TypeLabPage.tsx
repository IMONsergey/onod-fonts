import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Download, Gamepad2, Heart, Keyboard, Maximize, Minus, Plus, Volume2, VolumeX, X } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Dropdown } from '@/components/ui/Dropdown';
import { useLanguage } from '@/lib/i18n';
import Arcade, { type ArcadeGlyph } from './Arcade';
import { GlyphSample, RoomCanvas, exportRoomSvg, makeRoomDownload, roomArtboard, type RoomSelection } from './RoomCanvas';
import { loadRoomFont, type RoomFont, type RoomGlyph } from './fontEngine';
import {
  clamp, defaultRoomText, editRoomText, findRoomFamily, firstRoomLetter, getRoomLetters, readRoomDraft, readRoomFavorites,
  roomFamilies, roomFontUrl, roomPapers, roomTextLimit, roomWords, roomZoom, saveRoomDraft, saveRoomFavorites,
  type RoomDraft, type RoomFace, type RoomFamily,
} from './roomData';
import './type-room.css';

type Modal = 'gallery' | 'keys' | 'arcade' | 'export';
type Panel = 'variants' | 'ligatures' | 'words';
type LigatureChoice = { start: number; length: number; text: string; glyph: RoomGlyph };
type FontStatus = { url: string; font?: RoomFont; error?: boolean };
const familyOptions = roomFamilies.map(({ id, name }) => ({ value: id, label: name }));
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

function useRoomFont(url: string) {
  const [value, setValue] = useState<FontStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    loadRoomFont(url).then(font => {
      const axis = font.axes.wght;
      return axis && axis.default !== 400 ? font.variation({ wght: clamp(400, axis.min, axis.max) }) : font;
    }).then(font => { if (current) setValue({ url, font }); }, () => { if (current) setValue({ url, error: true }); });
    return () => { current = false; };
  }, [url, attempt]);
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
  const sessionParams = useRef(params);
  const family = findRoomFamily(draft.family) || roomFamilies[0];
  const paper = roomPapers.find(choice => choice.id === draft.paper) || roomPapers[0];
  const { font, error, retry } = useRoomFont(roomFontUrl(family, draft.face));
  const characters = useMemo(() => Array.from(draft.text), [draft.text]);
  const letters = useMemo(() => getRoomLetters(draft.text), [draft.text]);
  const selectionText = characters.slice(selection.start, selection.end).join('');
  const single = letters.some(({ start, end }) => start === selection.start && end === selection.end);
  const shape = useMemo(() => font?.shape(draft.text, { alternates: draft.alternates, ligatures: draft.ligatures, tracking: draft.tracking * font.unitsPerEm / 100 }) ?? null, [font, draft.text, draft.alternates, draft.ligatures, draft.tracking]);
  const variants = useMemo(() => font && single && selectionText.trim() ? font.variants(selectionText) : [], [font, single, selectionText]);
  const signatures = useMemo(() => font?.signature().filter(entry => entry.glyph.path).slice(0, 14) ?? [], [font]);
  const builtInWords = useMemo(() => font?.readyWords().slice(0, 30) ?? [], [font]);
  const words = useMemo(() => {
    if (!font) return [];
    const presets = (language === 'ru' ? [...roomWords.slice(8), ...roomWords.slice(0, 8)] : roomWords)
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

  const usedGlyphId = draft.alternates[selection.start] ?? variants[0]?.id;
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
    setFavoriteOnly(false);
    update({ family: id, face: next?.italic ? draft.face : 'regular', alternates: {}, ligatures: {} });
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
    if (event.defaultPrevented || event.isComposing || modal === 'arcade' || modal === 'export' || modal === 'keys') return;
    const key = event.key.toLowerCase();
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
  const panelNames: [Panel, string][] = [['variants', say('Glyphs', 'Глифы')], ['ligatures', say('Ligatures', 'Лигатуры')], ['words', say('Words', 'Слова')]];

  function variantCards(items: typeof shownVariants, closeOnChoose = false) {
    return items.map(({ glyph, index }) => <VariantCard key={glyph.id} glyph={glyph} number={index + 1} active={glyph.id === usedGlyphId}
      label={labels.glyph} favoriteLabel={labels.favorite} saved={favorites.includes(favoriteKey(glyph))}
      onChoose={() => { applyVariant(glyph); if (closeOnChoose) closeModal(); }} onFavorite={() => toggleFavorite(glyph)} />);
  }

  return <section className="type-room" aria-labelledby="type-room-title">
    <header className="type-room__header">
      <div>
        <h1 id="type-room-title">{labels.title}</h1>
        <p>{say('Type a word and change the shape of each letter.', 'Наберите слово и подберите форму для каждой буквы.')}</p>
      </div>
      <div className="type-room__header-actions">
        <button className="type-room__button" type="button" onClick={() => setModal('keys')} aria-label={labels.keys}><Keyboard size={16} /><span>{say('Controls', 'Управление')}</span></button>
        <button className="type-room__button" type="button" onClick={() => setModal('arcade')} disabled={!font}><Gamepad2 size={16} /><span>{labels.arcade}</span></button>
        <button className="type-room__button type-room__button--primary" type="button" onClick={() => { setNotice(''); setModal('export'); }} disabled={!canvasReady}><Download size={15} /><span>{labels.export}</span></button>
      </div>
    </header>
    <div className="type-room__workspace">
      <section className="type-room__spec" aria-label={say('Text and typeface', 'Текст и гарнитура')}>
        <label className="type-room__label" htmlFor="type-room-text">{labels.type}</label>
        <div className="type-room__text-wrap">
          <input id="type-room-text" value={draft.text} autoComplete="off" spellCheck={false} onChange={event => useText(event.target.value)} placeholder={defaultRoomText} />
          <button type="button" onClick={() => useText('', true)} className="type-room__icon" aria-label={say('Clear text', 'Очистить текст')} disabled={!draft.text}><X size={15} /></button>
        </div>
        <label className="type-room__label" htmlFor="type-room-family">{labels.family}</label>
        <Dropdown id="type-room-family" label={labels.family} value={family.id} options={familyOptions} onChange={pickFamily} className="type-room__dropdown" />
        <p className="type-room__family-note">{family.kind[language === 'ru' ? 1 : 0]}</p>
      </section>

      <section className="type-room__appearance" aria-label={say('Specimen settings', 'Настройки превью')}>
        <div className="type-room__field">
          <p className="type-room__label">{labels.style}</p>
          <div className="type-room__segments" role="group" aria-label={labels.style}>
            <button type="button" aria-pressed={draft.face === 'regular'} onClick={() => pickFace('regular')}>{say('Regular', 'Прямое')}</button>
            {family.italic && <button type="button" aria-pressed={draft.face === 'italic'} onClick={() => pickFace('italic')}>{say('Italic', 'Курсив')}</button>}
          </div>
        </div>
        <div className="type-room__field">
          <p className="type-room__label">{say('Size', 'Размер')}</p>
          <div className="type-room__size" role="group" aria-label={say('Size', 'Размер')}>
            <button type="button" className="type-room__icon" aria-label={say('Smaller', 'Уменьшить')} onClick={() => resizeBy(-10)} disabled={draft.zoom <= roomZoom.min}><Minus size={16} /></button>
            <button type="button" aria-label={say('Reset size to 100%', 'Вернуть размер 100%')} onClick={() => update({ zoom: 100 })}>{draft.zoom}%</button>
            <button type="button" className="type-room__icon" aria-label={say('Larger', 'Увеличить')} onClick={() => resizeBy(10)} disabled={draft.zoom >= roomZoom.max}><Plus size={16} /></button>
          </div>
        </div>
        <label className="type-room__tracking type-room__field"><span className="type-room__label">{say('Tracking', 'Интервал')} <output>{draft.tracking > 0 ? '+' : ''}{draft.tracking}%</output></span><input type="range" min={-8} max={24} value={draft.tracking} onChange={event => update({ tracking: Number(event.target.value) })} /></label>
        <div className="type-room__field">
          <p className="type-room__label">{say('Canvas', 'Холст')}</p>
          <div className="type-room__papers" role="group" aria-label={say('Canvas color', 'Цвет холста')}>
            {roomPapers.map(item => <button key={item.id} type="button" className="type-room__swatch" aria-label={item.name[language === 'ru' ? 1 : 0]} aria-pressed={paper.id === item.id}
              style={{ backgroundColor: item.background, color: item.ink }} onClick={() => update({ paper: item.id })}>{paper.id === item.id && <Check size={14} />}</button>)}
          </div>
        </div>
        <div className="type-room__field type-room__toggles">
          <div className="type-room__toggle-fields">
            <label><input type="checkbox" checked={draft.guides} onChange={event => update({ guides: event.target.checked })} />{say('Guides', 'Направляющие')}</label>
            <label><input type="checkbox" checked={draft.shadow} onChange={event => update({ shadow: event.target.checked })} />{say('Shadow', 'Тень')}</label>
          </div>
          <button type="button" aria-label={say('Sound', 'Звук')} aria-pressed={draft.sound} className="type-room__icon" onClick={() => { update({ sound: !draft.sound }); playSound(!draft.sound); }}>{draft.sound ? <Volume2 size={17} /> : <VolumeX size={17} />}</button>
        </div>
      </section>

      <section className="type-room__specimen" aria-label={say('Type specimen', 'Превью шрифта')}>
        <div className="type-room__specimen-bar"><span>{family.name}</span><span>{family.author}</span></div>
        <div className="type-room__art">
          <RoomCanvas shape={shape} font={font} paper={paper} draft={draft} selection={selection} message={canvasMessage} description={say('Vector preview', 'Векторное превью')} onSelect={chooseLetter} onExplore={explore} />
          {error && <button className="type-room__button type-room__retry" type="button" onClick={retry}>{say('Retry', 'Повторить')}</button>}
        </div>
        <div className="type-room__letter-bar">
          <button className="type-room__icon" type="button" onClick={() => moveLetter(-1)} disabled={!canvasReady} aria-label={say('Previous letter', 'Предыдущая буква')}><ArrowLeft size={16} /></button>
          <div ref={strip} className="type-room__letter-strip" role="group" aria-label={say('Letters in the specimen', 'Буквы в превью')}>
            {letters.map(({ letter, start, end }, index) => <button key={start} data-index={start} type="button" className="type-room__letter" disabled={!letter.trim() || !font?.has(letter)} aria-pressed={start >= selection.start && start < selection.end} aria-label={`${say('Letter', 'Буква')} ${index + 1} · ${letter}`}
              onClick={event => chooseLetter(start, end - start, event.shiftKey)} onDoubleClick={() => explore(start, end - start)}>{letter.trim() || '·'}</button>)}
          </div>
          <button className="type-room__icon" type="button" onClick={() => moveLetter(1)} disabled={!canvasReady} aria-label={say('Next letter', 'Следующая буква')}><ArrowRight size={16} /></button>
        </div>
        <div className="type-room__specimen-status">
          <span>{shape?.missing.length ? `${say('Unavailable in this face', 'Нет в этом начертании')} ${shape.missing.join(' ')}` : say('Select a letter to see its variants', 'Выберите букву, чтобы увидеть варианты')}</span>
          <span className="type-room__controller"><Gamepad2 size={15} />{connected ? say('Connected', 'Подключен') : say('Controller supported', 'Поддержка геймпада')}</span>
        </div>
      </section>

      <aside className="type-room__inspector" aria-label={say('Glyph tools', 'Инструменты глифов')}>
        <div className="type-room__tabs" role="group" aria-label={say('Glyph tools', 'Инструменты глифов')}>
          {panelNames.map(([value, name]) => <button type="button" key={value} aria-pressed={panel === value} onClick={() => { setPanel(value); setFavoriteOnly(false); }}>{name}</button>)}
        </div>
        {panel === 'variants' && <div className="type-room__panel">
          <div className="type-room__panel-heading"><div><h2>{selectionText.trim() || '—'}</h2><p>{say('Variant', 'Вариант')} {numberFormat(variants.length ? selectedNumber + 1 : 0)} / {numberFormat(variants.length)}</p></div>
            <div className="type-room__variant-arrows"><button className="type-room__icon" type="button" aria-label={say('Previous variant', 'Предыдущий вариант')} onClick={() => walkVariant(-1)} disabled={variants.length < 2}><ArrowDown size={16} /></button><button className="type-room__icon" type="button" aria-label={say('Next variant', 'Следующий вариант')} onClick={() => walkVariant(1)} disabled={variants.length < 2}><ArrowUp size={16} /></button></div>
          </div>
          {variants.length ? <>
            <div className="type-room__inline-actions"><button className="type-room__button" type="button" onClick={() => explore()}><Maximize size={13} />{labels.gallery}</button><button className="type-room__icon" type="button" aria-label={say('Show favorites', 'Показать избранное')} aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly(value => !value)}><Heart size={15} fill={favoriteOnly ? 'currentColor' : 'none'} />{favoriteCount > 0 && <span>{favoriteCount}</span>}</button></div>
            {shownVariants.length ? <div className="type-room__glyph-grid">{variantCards(shownVariants.slice(0, 6))}</div> : <p className="type-room__empty">{say('No saved variants for this letter.', 'У этой буквы пока нет избранных вариантов.')}</p>}
            {shownVariants.length > 6 && <button type="button" className="type-room__more" onClick={() => explore()}>{say('View all variants', 'Все варианты')} <ArrowRight size={14} /></button>}
            {variants.length === 1 && <p className="type-room__empty">{say('This letter has a single drawing in this style.', 'В этом начертании у буквы одна форма.')}</p>}
          </> : <p className="type-room__empty">{say('Select a letter in the specimen.', 'Выберите букву в превью.')}</p>}
        </div>}
        {panel === 'ligatures' && <div className="type-room__panel">
          <h2 className="type-room__side-title">{say('Ligatures', 'Лигатуры')}</h2>
          <p className="type-room__empty">{say('Select 2–3 letters with Shift + click or apply a combination below.', 'Выберите 2–3 буквы с Shift или нажмите сочетание ниже.')}</p>
          {currentLigature && <button className="type-room__button type-room__split" type="button" onClick={() => removeLigature(selection.start)}><X size={14} />{say('Remove ligature', 'Разъединить буквы')}</button>}
          {ligatures.length ? <div className="type-room__combos">{ligatures.map(choice => <button type="button" key={`${choice.start}/${choice.length}/${choice.glyph.id}`} onClick={() => applyLigature(choice)} aria-label={`${say('Apply ligature', 'Применить лигатуру')} ${choice.text} · ${choice.start + 1}`} aria-pressed={draft.ligatures[choice.start]?.glyphId === choice.glyph.id && draft.ligatures[choice.start]?.length === choice.length}><GlyphSample glyph={choice.glyph} /><span>{choice.text}</span></button>)}</div> : <p className="type-room__empty">{say('No ligatures for this combination in the current face.', 'В этом начертании нет лигатур для выбранного сочетания.')}</p>}
        </div>}
        {panel === 'words' && <div className="type-room__panel">
          <h2 className="type-room__side-title">{say('Ready-made words', 'Готовые слова')}</h2>
          <div className="type-room__words">{words.map(word => <button type="button" key={word} aria-pressed={draft.text === word} onClick={() => useText(word, true)}>{word}<ArrowRight size={13} /></button>)}</div>
        </div>}
      </aside>

      <section className="type-room__signature" aria-label={say('Signature glyphs', 'Характерные глифы')}>
        <div><h2>{say('Signature glyphs', 'Характерные глифы')}</h2><p>{say('Insert into the specimen', 'Вставить в превью')}</p></div>
        <div className="type-room__signature-row">{signatures.map(({ character, glyph }) => <button type="button" aria-label={`${say('Try glyph', 'Попробовать глиф')} ${character} · ${glyph.id}`} key={`${character}/${glyph.id}`} onClick={() => pickSignature(character, glyph)}><GlyphSample glyph={glyph} /></button>)}</div>
      </section>
    </div>
    <div className="type-room__foot"><span role="status">{notice || (persisted ? say('Changes saved on this device', 'Изменения сохранены на этом устройстве') : say('Changes stay in this tab', 'Изменения доступны в этой вкладке'))}</span><a href={`${import.meta.env.BASE_URL}assets/type-room/${family.id}/OFL.txt`} target="_blank" rel="noopener noreferrer">{say('Typeface license', 'Лицензия шрифта')} ↗</a></div>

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
    {modal === 'export' && <RoomModal title={labels.export} closeLabel={labels.close} onClose={closeModal}>
      <div className="type-room-modal__body"><p>{roomArtboard.width} × {roomArtboard.height} px · {say('current canvas', 'текущий холст')}</p><div className="type-room-modal__downloads">
        <button className="type-room__button type-room__button--primary" type="button" onClick={() => void download('svg')} disabled={exporting}><Download size={16} />{say('Vector SVG', 'SVG в кривых')}</button>
        <button className="type-room__button" type="button" onClick={() => void download('png')} disabled={exporting}><Download size={16} />{say('PNG image', 'Изображение PNG')}</button>
      </div>{notice && <p role="status">{notice}</p>}</div>
    </RoomModal>}
    {modal === 'arcade' && <RoomModal title={labels.arcade} closeLabel={labels.close} onClose={closeModal} wide>
      <Arcade glyphs={arcadeGlyphs} family={family.name} language={language} onClose={closeModal} word={draft.text} soundEnabled={draft.sound} />
    </RoomModal>}
  </section>;
}
