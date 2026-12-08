import { useId } from 'react';
import type { RoomFont, RoomGlyph } from './fontEngine';
import type { RoomDraft } from './roomData';

export type RoomSelection = { start: number; end: number };
export type RoomShape = ReturnType<RoomFont['shape']>;
type Scheme = { ink: string; background: string };
export const roomArtboard = { width: 1600, height: 1000 };

function artLayout(shape: RoomShape, font: RoomFont, zoom: number) {
  const size = roomArtboard;
  const visible = shape.entries.filter(entry => entry.glyph.path);
  const left = Math.min(0, ...visible.map(({ x, glyph }) => x + glyph.bounds.minX));
  const right = Math.max(1, shape.width, ...visible.map(({ x, glyph }) => x + glyph.bounds.maxX));
  const top = visible.length ? Math.max(...visible.map(({ y, glyph }) => y + glyph.bounds.maxY)) : font.ascent;
  const bottom = visible.length ? Math.min(...visible.map(({ y, glyph }) => y + glyph.bounds.minY)) : font.descent;
  const scale = Math.min(size.width * 0.79 / (right - left), size.height * 0.49 / Math.max(top - bottom, 1)) * zoom / 100;
  const centerX = size.width / 2 - (left + right) * scale / 2;
  const baseline = size.height / 2 + (top + bottom) * scale / 2;
  const capGuide = font.variants('H')[0]?.bounds.maxY || font.ascent * 0.8;
  const xHeight = font.variants('x')[0]?.bounds.maxY || capGuide * 0.68;
  return { scale, centerX, baseline, capGuide, xHeight };
}

export function GlyphSample({ glyph }: { glyph: RoomGlyph }) {
  if (!glyph.path) return <span aria-hidden="true">·</span>;
  const { minX, minY, maxX, maxY } = glyph.bounds;
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const padding = Math.max(width, height) * 0.07;
  return <svg aria-hidden="true" viewBox={`${minX - padding} ${-maxY - padding} ${width + padding * 2} ${height + padding * 2}`}>
    <path d={glyph.path} transform="scale(1 -1)" fill="currentColor" />
  </svg>;
}

interface RoomCanvasProps {
  shape: RoomShape | null;
  font: RoomFont | null;
  paper: Scheme;
  draft: RoomDraft;
  selection: RoomSelection;
  message: string;
  description: string;
  onSelect: (index: number, length: number, range: boolean) => void;
  onExplore: (index: number, length: number) => void;
}

export function RoomCanvas({ shape, font, paper, draft, selection, message, description, onSelect, onExplore }: RoomCanvasProps) {
  const size = roomArtboard;
  const filterId = useId();
  const layout = shape && font && artLayout(shape, font, draft.zoom);
  return <div className="type-room__stage" style={{ backgroundColor: paper.background, color: paper.ink }}>
    {shape && layout && shape.entries.some(entry => entry.glyph.path) ? <svg className="type-room__drawing" viewBox={`0 0 ${size.width} ${size.height}`} role="img" aria-label={`${description} — ${draft.text}`}>
      <defs>
        <filter id={filterId} x="-30%" y="-30%" width="170%" height="175%" colorInterpolationFilters="sRGB">
          <feDropShadow dx="0" dy="10" stdDeviation="8" floodOpacity=".28" />
        </filter>
      </defs>
      {draft.guides && <g aria-hidden="true" stroke="currentColor" strokeWidth="1" opacity=".17">
        <path d={`M32 ${layout.baseline}H${size.width - 32}`} />
        <path d={`M32 ${layout.baseline - layout.capGuide * layout.scale}H${size.width - 32} M32 ${layout.baseline - layout.xHeight * layout.scale}H${size.width - 32}`} strokeDasharray="4 6" />
        <path d={`M${size.width / 2} 38V${size.height - 38}`} strokeDasharray="3 7" opacity=".65" />
      </g>}
      <g filter={draft.shadow ? `url(#${filterId})` : undefined}>
        <g transform={`translate(${layout.centerX} ${layout.baseline}) scale(${layout.scale} ${-layout.scale})`} fill="currentColor">
          {shape.entries.map(({ glyph, index, length, x, y }, key) => {
            const selected = index < selection.end && index + length > selection.start;
            return <path className={selected ? 'type-room__selected-path' : undefined} data-letter-index={index} key={key} d={glyph.path} transform={`translate(${x} ${y})`} />;
          })}
        </g>
      </g>
      <g transform={`translate(${layout.centerX} ${layout.baseline}) scale(${layout.scale} ${-layout.scale})`}>
        {shape.entries.map(({ glyph, index, length, x, y }, key) => glyph.path && <rect
          key={key} className="type-room__letter-hit" x={x + glyph.bounds.minX} y={y + glyph.bounds.minY}
          width={Math.max(glyph.bounds.maxX - glyph.bounds.minX, 1)} height={Math.max(glyph.bounds.maxY - glyph.bounds.minY, 1)}
          fill="transparent" onClick={event => onSelect(index, length, event.shiftKey)} onDoubleClick={() => onExplore(index, length)}
        />)}
      </g>
    </svg> : <p className="type-room__canvas-message" role="status">{message}</p>}
  </div>;
}

export function exportRoomSvg(shape: RoomShape, font: RoomFont, draft: RoomDraft, scheme: Scheme) {
  const size = roomArtboard;
  const layout = artLayout(shape, font, draft.zoom);
  const paths = shape.entries.filter(entry => entry.glyph.path)
    .map(entry => `<path transform="translate(${entry.x} ${entry.y})" d="${entry.glyph.path}"/>`).join('');
  const shadow = draft.shadow ? '<defs><filter id="shade" x="-25%" y="-25%" width="150%" height="165%" color-interpolation-filters="sRGB"><feDropShadow dx="0" dy="10" stdDeviation="8" flood-opacity=".28"/></filter></defs>' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">${shadow}<rect width="100%" height="100%" fill="${scheme.background}"/><g${draft.shadow ? ' filter="url(#shade)"' : ''}><g fill="${scheme.ink}" transform="translate(${layout.centerX} ${layout.baseline}) scale(${layout.scale} ${-layout.scale})">${paths}</g></g></svg>`;
}

export async function makeRoomDownload(svg: string, format: 'svg' | 'png') {
  const source = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  if (format === 'svg') return source;
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render the SVG'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode the image')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
