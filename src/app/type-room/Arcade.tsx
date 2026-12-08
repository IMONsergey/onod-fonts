import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw, Shield, Volume2, VolumeX } from 'lucide-react';
import './Arcade.css';

export type ArcadeGlyph = {
  letter: string;
  path: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
};

type ArcadeProps = {
  glyphs: readonly ArcadeGlyph[];
  family: string;
  language: 'ru' | 'en';
  onClose: () => void;
  word?: string;
  soundEnabled?: boolean;
};

type Phase = 'ready' | 'playing' | 'finished';
type Score = { family: string; score: number };
type Point = { x: number; y: number };
type Enemy = { lane: number; x: number };
type Projectile = Point & { friendly: boolean };
type Bonus = 'double' | 'rapid' | 'shield';
type BonusDrop = Point & { bonus: Bonus };
type DrawnGlyph = ArcadeGlyph['bounds'] & { path: Path2D; x: number; y: number; scale: number };
type Field = { width: number; height: number; paths: DrawnGlyph[]; baseline: number };
type World = {
  elapsed: number;
  phase: Phase;
  player: number;
  lives: number;
  level: number;
  score: number;
  shots: number;
  hits: number;
  shield: number;
  shieldUntil: number;
  isShielded: boolean;
  cooldown: number;
  enemyCooldown: number;
  invulnerable: number;
  enemies: Enemy[];
  projectiles: Projectile[];
  marks: Point[];
  drops: BonusDrop[];
  bonusUntil: Record<Bonus, number>;
};
type HUD = Pick<World, 'phase' | 'lives' | 'level' | 'score' | 'shots' | 'hits'> & {
  seconds: number;
  shield: number;
  bonuses: string;
};

const DURATION = 90;
const LEVELS = 3;
const STORAGE_KEY = 'onod-type-room-arcade-scores-v1';
const bonuses: Bonus[] = ['double', 'rapid', 'shield'];
const bonusSymbol: Record<Bonus, string> = { double: '2×', rapid: '↑', shield: '◇' };

const copy = {
  ru: {
    level: 'Уровень', score: 'Очки', time: 'Время', lives: 'Жизни', shots: 'Выстрелы', hits: 'Попадания',
    start: 'Начать игру', retry: 'Сыграть еще', exit: 'Выйти из игры', records: 'Рекорды',
    mission: 'Сбей цели над словом. Контуры букв можно пробить выстрелами.',
    finished: 'Раунд завершен', result: 'Результат', soundOn: 'Включить звук', soundOff: 'Выключить звук',
    field: 'Игровое поле', instructions: 'Мышь или ← → — движение · Клик или ↑ — выстрел · Пробел — щит · M — звук',
    touchInstructions: 'Веди пальцем для прицела. Коснись поля для выстрела.',
    shield: 'Щит', noScores: 'Здесь появятся результаты сыгранных раундов.',
    double: 'Двойной огонь', rapid: 'Скорострельность',
  },
  en: {
    level: 'Level', score: 'Score', time: 'Time', lives: 'Lives', shots: 'Shots', hits: 'Hits',
    start: 'Start game', retry: 'Play again', exit: 'Exit game', records: 'High scores',
    mission: 'Hit the targets above the word. Shots can break through the letterforms.',
    finished: 'Round complete', result: 'Final score', soundOn: 'Turn sound on', soundOff: 'Turn sound off',
    field: 'Playing field', instructions: 'Mouse or ← → to aim · Click or ↑ to fire · Space for shield · M for sound',
    touchInstructions: 'Drag to aim. Tap the field to fire.',
    shield: 'Shield', noScores: 'Scores appear here after your first round.',
    double: 'Double fire', rapid: 'Rapid fire',
  },
} as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const hitRadius = (field: Field) => clamp(field.width * .009, 4, 8);

function wave(level: number): Enemy[] {
  return Array.from({ length: level + 3 }, (_, index) => {
    const lane = .17 + index * .66 / (level + 2);
    return { lane, x: lane };
  });
}

function createWorld(phase: Phase): World {
  return {
    elapsed: 0, phase, player: .5, lives: 5, level: 1, score: 0, shots: 0, hits: 0,
    shield: 1, shieldUntil: 0, isShielded: false, cooldown: 0, enemyCooldown: .78,
    invulnerable: 0, enemies: wave(1), projectiles: [], marks: [], drops: [],
    bonusUntil: { double: 0, rapid: 0, shield: 0 },
  };
}

function getHUD(world: World): HUD {
  return {
    phase: world.phase, lives: world.lives, level: world.level, score: world.score,
    shots: world.shots, hits: world.hits, seconds: Math.max(0, Math.ceil(DURATION - world.elapsed)),
    shield: Math.floor(world.shield * 100),
    bonuses: bonuses.filter(bonus => world.bonusUntil[bonus] > world.elapsed).join(' '),
  };
}

function readScores(): Score[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(values) ? values.filter((item): item is Score => (
      item && typeof item.family === 'string' && Number.isSafeInteger(item.score) && item.score > 0
    )).sort((a, b) => b.score - a.score).slice(0, 5) : [];
  } catch {
    return [];
  }
}

function glyphLine(glyphs: readonly ArcadeGlyph[], word: string) {
  const available = new Map(
    glyphs.filter(glyph => glyph.path && glyph.bounds.maxX > glyph.bounds.minX && glyph.bounds.maxY > glyph.bounds.minY)
      .map(glyph => [glyph.letter.normalize(), glyph]),
  );
  for (const candidate of [word, 'ONOD']) {
    const letters = Array.from(candidate.trim().split(/\s/)[0].normalize()).slice(0, 12);
    if (letters.length && letters.every(letter => available.has(letter))) {
      return letters.map(letter => available.get(letter)!);
    }
  }
  return Array.from(available.values()).slice(0, 4);
}

function arrangeGlyphs(width: number, height: number, glyphs: ArcadeGlyph[]): Field {
  const minY = Math.min(0, ...glyphs.map(glyph => glyph.bounds.minY));
  const maxY = Math.max(1, ...glyphs.map(glyph => glyph.bounds.maxY));
  const gap = (maxY - minY) * .075;
  const lineWidth = glyphs.reduce((sum, { bounds }) => sum + bounds.maxX - bounds.minX + gap, -gap);
  const scale = Math.min(width * .78 / Math.max(1, lineWidth), height * .47 / (maxY - minY));
  const baseline = height * .52 + (minY + maxY) * scale / 2;
  let left = (width - lineWidth * scale) / 2;
  const paths = glyphs.map(({ path, bounds }) => {
    const x = left - bounds.minX * scale;
    left += (bounds.maxX - bounds.minX + gap) * scale;
    return { ...bounds, path: new Path2D(path), x, y: baseline, scale };
  });
  return { width, height, paths, baseline };
}

function impactsLetter(projectile: Point, field: Field, context: CanvasRenderingContext2D, marks: Point[]) {
  const x = projectile.x * field.width;
  const y = projectile.y * field.height;
  const radius = hitRadius(field) * .9;
  for (const letter of field.paths) {
    const localX = (x - letter.x) / letter.scale;
    const localY = (letter.y - y) / letter.scale;
    if (localX < letter.minX || localX > letter.maxX || localY < letter.minY || localY > letter.maxY) continue;
    if (!context.isPointInPath(letter.path, localX, localY)) continue;
    return !marks.some(mark => Math.hypot((mark.x - projectile.x) * field.width, (mark.y - projectile.y) * field.height) < radius);
  }
  return false;
}

function advance(
  world: World, seconds: number, field: Field, hitContext: CanvasRenderingContext2D,
  direction: number, firing: boolean, shielding: boolean, play: (event: 'fire' | 'hit' | 'damage') => void,
) {
  world.elapsed += seconds;
  world.cooldown -= seconds;
  world.enemyCooldown -= seconds;
  world.player = clamp(world.player + direction * .59 * seconds, .03, .97);
  const bonusShield = world.bonusUntil.shield > world.elapsed;
  world.isShielded = bonusShield || ((shielding || world.shieldUntil > world.elapsed) && world.shield > .03);
  world.shield = clamp(world.shield + (world.isShielded && !bonusShield ? -.54 : .24) * seconds, 0, 1);

  if (firing && world.cooldown <= 0) {
    const offsets = world.bonusUntil.double > world.elapsed ? [-5, 5] : [0];
    for (const offset of offsets) world.projectiles.push({ x: world.player + offset / field.width, y: .895, friendly: true });
    world.cooldown = world.bonusUntil.rapid > world.elapsed ? .095 : .19;
    world.shots += 1;
    play('fire');
  }

  for (const enemy of world.enemies) {
    enemy.x = enemy.lane + Math.sin(world.elapsed * (.94 + world.level * .29) + enemy.lane * 14) * .09;
  }
  if (world.enemyCooldown <= 0 && world.enemies.length) {
    const enemy = world.enemies[Math.floor(Math.random() * world.enemies.length)];
    world.projectiles.push({ x: enemy.x, y: .13, friendly: false });
    world.enemyCooldown = (1.35 - world.level * .19) * (.8 + Math.random() * .4);
  }

  world.projectiles = world.projectiles.filter(projectile => {
    projectile.y += (projectile.friendly ? -1.08 : .31 + .09 * world.level) * seconds;
    if (projectile.y < .06 || projectile.y > .99) return false;
    if (projectile.friendly && projectile.y < .14) {
      const enemy = world.enemies.find(target => Math.abs(target.x - projectile.x) * field.width <= 16);
      if (enemy) {
        world.enemies = world.enemies.filter(target => target !== enemy);
        world.hits += 1;
        world.score += 100 * world.level;
        world.drops.push({ x: enemy.x, y: .14, bonus: bonuses[(world.level + world.enemies.length) % bonuses.length] });
        play('hit');
        return false;
      }
    }
    if (impactsLetter(projectile, field, hitContext, world.marks)) {
      world.marks = [...world.marks.slice(-117), { x: projectile.x, y: projectile.y }];
      if (projectile.friendly) {
        world.score += 10;
        world.hits += 1;
        if (world.hits % 9 === 0) world.drops.push({ x: projectile.x, y: projectile.y, bonus: bonuses[world.hits % 4 === 0 ? 2 : 1] });
        play('hit');
      }
      return false;
    }
    if (!projectile.friendly && projectile.y > .886 && projectile.y < .946) {
      const distance = Math.abs(projectile.x - world.player) * field.width;
      if (world.isShielded && distance <= 25) return false;
      if (distance <= 12 && world.elapsed >= world.invulnerable) {
        world.lives -= 1;
        world.invulnerable = world.elapsed + .75;
        play('damage');
        return false;
      }
    }
    return true;
  });

  world.drops = world.drops.filter(drop => {
    drop.y += .29 * seconds;
    if (drop.y > .99) return false;
    if (drop.y > .875 && Math.abs(drop.x - world.player) * field.width < 23) {
      world.bonusUntil[drop.bonus] = world.elapsed + 8;
      world.score += 35;
      play('hit');
      return false;
    }
    return true;
  });

  if (world.elapsed >= DURATION || world.lives <= 0) {
    world.phase = 'finished';
  } else if (world.enemies.length === 0) {
    world.score += world.level * 150;
    if (world.level === LEVELS) {
      world.phase = 'finished';
    } else {
      world.level += 1;
      world.enemies = wave(world.level);
      world.projectiles = [];
      world.marks = [];
      world.enemyCooldown = 1.3;
    }
  }
}

function draw(context: CanvasRenderingContext2D, field: Field, world: World) {
  const { width, height, paths, baseline } = field;
  context.fillStyle = '#f5f5f5';
  context.fillRect(0, 0, width, height);
  context.strokeStyle = '#d4d4d4';
  context.lineWidth = 1;
  context.beginPath();
  for (const y of [height * .10, height * .29, baseline, height * .76, height * .923]) {
    const row = Math.round(y) + .5;
    context.moveTo(0, row);
    context.lineTo(width, row);
  }
  context.stroke();

  context.fillStyle = '#191919';
  for (const glyph of paths) {
    context.save();
    context.translate(glyph.x, glyph.y);
    context.scale(glyph.scale, -glyph.scale);
    context.fill(glyph.path);
    context.restore();
  }

  context.fillStyle = '#f5f5f5';
  for (const mark of world.marks) {
    context.beginPath();
    context.arc(mark.x * width, mark.y * height, hitRadius(field), 0, Math.PI * 2);
    context.fill();
  }

  context.fillStyle = '#525252';
  for (const enemy of world.enemies) {
    const x = enemy.x * width;
    const y = height * .10;
    context.fillRect(x - 10, y - 3, 20, 6);
    context.fillRect(x - 3, y - 6, 6, 12);
  }

  for (const projectile of world.projectiles) {
    context.fillStyle = projectile.friendly ? '#191919' : '#666666';
    const x = projectile.x * width;
    const y = projectile.y * height;
    if (projectile.friendly) context.fillRect(x - 1, y - 6, 2, 12);
    else context.fillRect(x - 2, y - 2, 4, 4);
  }

  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = '600 10px ui-monospace, monospace';
  for (const drop of world.drops) {
    const x = drop.x * width;
    const y = drop.y * height;
    context.fillStyle = '#fff';
    context.fillRect(x - 9, y - 9, 18, 18);
    context.strokeStyle = '#191919';
    context.strokeRect(x - 9, y - 9, 18, 18);
    context.fillStyle = '#191919';
    context.fillText(bonusSymbol[drop.bonus], x, y + .5);
  }

  const x = world.player * width;
  const y = height * .918;
  if (world.isShielded) {
    context.strokeStyle = '#191919';
    context.beginPath();
    context.arc(x, y, 23, Math.PI * 1.07, Math.PI * 1.93);
    context.stroke();
  }
  context.fillStyle = world.elapsed < world.invulnerable ? '#737373' : '#191919';
  context.beginPath();
  context.moveTo(x, y - 10);
  context.lineTo(x + 10, y + 6);
  context.lineTo(x + 5, y + 6);
  context.lineTo(x, y + 2);
  context.lineTo(x - 5, y + 6);
  context.lineTo(x - 10, y + 6);
  context.closePath();
  context.fill();
}

function gamepad(): Gamepad | undefined {
  try {
    return Array.from(navigator.getGamepads?.() || []).find(pad => pad?.connected);
  } catch {
    return undefined;
  }
}

export default function Arcade({ glyphs, family, language, onClose, word = '', soundEnabled = false }: ArcadeProps) {
  const t = copy[language];
  const canvas = useRef<HTMLCanvasElement>(null);
  const replay = useRef<HTMLButtonElement>(null);
  const world = useRef(createWorld('ready'));
  const keys = useRef(new Set<string>());
  const pointer = useRef(false);
  const shotQueued = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const sound = useRef(soundEnabled);
  const [muted, setMuted] = useState(!soundEnabled);
  const [scores, setScores] = useState(readScores);
  const scoreHistory = useRef(scores);
  const [hud, setHud] = useState(() => getHUD(world.current));
  const lastHUD = useRef(hud);
  const currentWord = useMemo(() => glyphLine(glyphs, word), [glyphs, word]);

  function prepareAudio() {
    if (!sound.current || typeof AudioContext === 'undefined') return;
    try {
      audio.current ||= new AudioContext();
      if (audio.current.state === 'suspended') void audio.current.resume().catch(() => undefined);
    } catch {
      audio.current = null;
    }
  }

  function playSound(event: 'fire' | 'hit' | 'damage') {
    const context = audio.current;
    if (!sound.current || !context || context.state !== 'running') return;
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    const now = context.currentTime;
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(event === 'hit' ? 510 : event === 'fire' ? 300 : 124, now);
    oscillator.frequency.exponentialRampToValueAtTime(event === 'hit' ? 310 : 75, now + .11);
    volume.gain.setValueAtTime(.047, now);
    volume.gain.exponentialRampToValueAtTime(.001, now + .14);
    oscillator.connect(volume);
    volume.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + .15);
  }

  function start() {
    if (world.current.phase === 'playing') return;
    world.current = createWorld('playing');
    lastHUD.current = getHUD(world.current);
    setHud(lastHUD.current);
    canvas.current?.focus();
    prepareAudio();
  }

  function turnSound() {
    sound.current = !sound.current;
    setMuted(!sound.current);
    prepareAudio();
  }

  useEffect(() => () => {
    const context = audio.current;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    audio.current = null;
  }, []);

  useEffect(() => {
    if (hud.phase === 'finished' && document.activeElement === canvas.current) replay.current?.focus();
  }, [hud.phase]);

  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext('2d');
    const hitContext = document.createElement('canvas').getContext('2d');
    if (!surface || !context || !hitContext) return;

    let field: Field;
    function resize() {
      const rect = surface!.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      surface!.width = Math.round(rect.width * ratio);
      surface!.height = Math.round(rect.height * ratio);
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      field = arrangeGlyphs(rect.width, rect.height, currentWord);
    }

    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(surface);
    let frame = 0;
    let previous = 0;
    let padStartDown = false;
    let drawnField: Field;
    let drawnPhase: Phase;
    function tick(now: number) {
      const seconds = previous ? clamp((now - previous) / 1000, 0, .04) : 0;
      previous = now;
      const active = world.current;
      const pad = gamepad();
      const down = Boolean(pad?.buttons[9]?.pressed || pad?.buttons[0]?.pressed);
      if (active.phase === 'playing' && field) {
        const axis = pad?.axes[0] ?? 0;
        const left = keys.current.has('ArrowLeft') || pad?.buttons[14]?.pressed;
        const right = keys.current.has('ArrowRight') || pad?.buttons[15]?.pressed;
        const direction = left || right ? Number(Boolean(right)) - Number(Boolean(left)) : Math.abs(axis) > .2 ? axis : 0;
        const fire = shotQueued.current || pointer.current || keys.current.has('ArrowUp') || Boolean(pad?.buttons[0]?.pressed || pad?.buttons[7]?.pressed);
        const shield = keys.current.has(' ') || Boolean(pad?.buttons[1]?.pressed || pad?.buttons[6]?.pressed);
        shotQueued.current = false;
        advance(active, seconds, field, hitContext!, direction, fire, shield, playSound);
        const nextHUD = getHUD(active);
        const before = lastHUD.current;
        if (nextHUD.phase !== before.phase || nextHUD.score !== before.score || nextHUD.level !== before.level ||
          nextHUD.lives !== before.lives || nextHUD.seconds !== before.seconds || nextHUD.shield !== before.shield ||
          nextHUD.shots !== before.shots || nextHUD.hits !== before.hits || nextHUD.bonuses !== before.bonuses) {
          lastHUD.current = nextHUD;
          setHud(nextHUD);
        }
        if (nextHUD.phase === 'finished' && active.score > 0) {
          const stored = readScores();
          const updated = [...(stored.length ? stored : scoreHistory.current), { family, score: active.score }]
            .sort((a, b) => b.score - a.score).slice(0, 5);
          scoreHistory.current = updated;
          setScores(updated);
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(updated)); } catch { /* The current results stay available. */ }
        }
      } else if (down && !padStartDown) {
        start();
      }
      padStartDown = down;
      const current = world.current;
      if (field && (current.phase === 'playing' || drawnPhase !== current.phase || drawnField !== field)) {
        draw(context!, field, current);
        drawnPhase = current.phase;
        drawnField = field;
      }
      frame = requestAnimationFrame(tick);
    }

    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
    };
  }, [currentWord, family]);

  function move(event: React.PointerEvent<HTMLCanvasElement>) {
    if (world.current.phase !== 'playing') return;
    const rect = event.currentTarget.getBoundingClientRect();
    world.current.player = clamp((event.clientX - rect.left) / rect.width, .03, .97);
  }

  function fire(event: React.PointerEvent<HTMLCanvasElement>) {
    if (world.current.phase !== 'playing' || event.button !== 0) return;
    move(event);
    world.current.cooldown = 0;
    pointer.current = true;
    shotQueued.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    prepareAudio();
  }

  function clearInput() {
    pointer.current = false;
    keys.current.clear();
  }

  return (
    <section className="onod-arcade" aria-label={t.field} onKeyDown={event => {
      if (!event.altKey && !event.metaKey && !event.ctrlKey && !event.repeat && /^[mь]$/i.test(event.key)) turnSound();
    }}>
      <div className="onod-arcade__hud">
        <dl>
          <div><dt>{t.score}</dt><dd>{String(hud.score).padStart(4, '0')}</dd></div>
          <div><dt>{t.level}</dt><dd>{hud.level}/{LEVELS}</dd></div>
          <div><dt>{t.time}</dt><dd>{Math.floor(hud.seconds / 60)}:{String(hud.seconds % 60).padStart(2, '0')}</dd></div>
          <div><dt>{t.lives}</dt><dd>{hud.lives}</dd></div>
          <div className="onod-arcade__detail"><dt>{t.shots}</dt><dd>{hud.shots}</dd></div>
          <div className="onod-arcade__detail"><dt>{t.hits}</dt><dd>{hud.hits}</dd></div>
        </dl>
        <button type="button" className="onod-arcade__sound" onClick={turnSound} aria-label={muted ? t.soundOn : t.soundOff}>
          {muted ? <VolumeX aria-hidden="true" size={16}/> : <Volume2 aria-hidden="true" size={16}/>}
        </button>
      </div>
      <div className="onod-arcade__field">
        <canvas
          ref={canvas}
          tabIndex={hud.phase === 'playing' ? 0 : -1}
          aria-label={t.field}
          onPointerMove={move}
          onPointerDown={fire}
          onPointerUp={() => { pointer.current = false; }}
          onPointerCancel={clearInput}
          onLostPointerCapture={() => { pointer.current = false; }}
          onBlur={clearInput}
          onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', ' '].includes(event.key)) return;
            event.preventDefault();
            if (event.key === 'ArrowUp' && !event.repeat && world.current.cooldown <= 0) shotQueued.current = true;
            keys.current.add(event.key);
          }}
          onKeyUp={event => keys.current.delete(event.key)}
        />
        {hud.phase !== 'playing' && (
          <div className="onod-arcade__overlay">
            <div className="onod-arcade__card">
              {hud.phase === 'finished'
                ? <div role="status"><h3>{t.finished}</h3><p>{t.result} <strong>{hud.score}</strong></p></div>
                : <p>{t.mission}</p>}
              <button ref={replay} type="button" className="onod-arcade__start" onClick={start}>
                {hud.phase === 'finished' ? t.retry : t.start}
                {hud.phase === 'finished' ? <RotateCcw aria-hidden="true" size={15}/> : <ArrowUpRight aria-hidden="true" size={15}/>}
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="onod-arcade__controls">
        {hud.bonuses && hud.phase === 'playing' ? (
          <p role="status">{hud.bonuses.split(' ').map(bonus => t[bonus as Bonus]).join(' · ')}</p>
        ) : <><p className="onod-arcade__keys">{t.instructions}</p><p className="onod-arcade__touch">{t.touchInstructions}</p></>}
        <button
          type="button"
          className="onod-arcade__shield"
          disabled={hud.phase !== 'playing' || hud.shield < 5}
          onClick={() => {
            world.current.shieldUntil = world.current.elapsed + 1;
            canvas.current?.focus();
          }}
          aria-label={`${t.shield} ${hud.shield}%`}
        >
          <Shield aria-hidden="true" size={14}/><span>{hud.shield}%</span>
        </button>
      </div>
      <div className="onod-arcade__bottom">
        <details>
          <summary>{t.records}{scores[0] ? ` · ${scores[0].score}` : ''}</summary>
          {scores.length ? <ol>{scores.map(({ family: name, score }, index) => (
            <li key={`${name}-${score}-${index}`}><span>{name}</span><strong>{score}</strong></li>
          ))}</ol> : <p>{t.noScores}</p>}
        </details>
        <button type="button" className="onod-arcade__exit" onClick={onClose}>{t.exit}</button>
      </div>
    </section>
  );
}
