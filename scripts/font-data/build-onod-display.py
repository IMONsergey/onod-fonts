#!/usr/bin/env python3
"""Build the ONOD Display face from the pinned OFL Bodoni Moda sources."""

import argparse
from copy import deepcopy
from io import BytesIO
from math import hypot
from pathlib import Path
from urllib.request import urlopen

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont


SOURCE = ('https://raw.githubusercontent.com/google/fonts/'
          '1179807583d55291a13604e30b6affd988d08bb4/ofl/bodonimoda/')
BASE = SOURCE + 'BodoniModa%5Bopsz,wght%5D.ttf'
LICENSE = SOURCE + 'OFL.txt'
OUTPUT = 'public/assets/type-room/onoddisplay'
NOTICE = ('ONOD Display is a display cut of Bodoni Moda with new, hand-drawn '
          'swashes and word ligatures by ONOD. The original project copyright '
          'and the SIL Open Font License follow.\n\n')


def load(local, url):
    if local:
        return Path(local).read_bytes()
    with urlopen(url, timeout=30) as response:
        return response.read()


def ribbon(pen, points, widths, ball=0):
    """Draw a thin tapered Bézier ribbon with an optional terminal."""
    left = []
    right = []
    for index in range(0, len(points) - 1, 3):
        path = points[index:index + 4]
        left_curve = []
        right_curve = []
        for handle, (x, y) in enumerate(path):
            t = handle / 3
            mt = 1 - t
            dx = mt * mt * (path[1][0] - path[0][0]) + 2 * t * mt * (path[2][0] - path[1][0]) + t * t * (path[3][0] - path[2][0])
            dy = mt * mt * (path[1][1] - path[0][1]) + 2 * t * mt * (path[2][1] - path[1][1]) + t * t * (path[3][1] - path[2][1])
            length = hypot(dx, dy) or 1
            half_width = ((1 - t) * widths[index // 3] + t * widths[index // 3 + 1]) / 2
            nx, ny = -dy * half_width / length, dx * half_width / length
            left_curve.append((x + nx, y + ny))
            right_curve.append((x - nx, y - ny))
        left.append(left_curve)
        right.append(right_curve)
    pen.moveTo(left[0][0])
    for curve in left:
        pen.curveTo(*curve[1:])
    pen.lineTo(right[-1][-1])
    for curve in reversed(right):
        pen.curveTo(curve[2], curve[1], curve[0])
    pen.closePath()
    if ball:
        x, y = points[-1]
        k = ball * 0.55228475
        pen.moveTo((x + ball, y))
        pen.curveTo((x + ball, y - k), (x + k, y - ball), (x, y - ball))
        pen.curveTo((x - k, y - ball), (x - ball, y - k), (x - ball, y))
        pen.curveTo((x - ball, y + k), (x - k, y + ball), (x, y + ball))
        pen.curveTo((x + k, y + ball), (x + ball, y + k), (x + ball, y))
        pen.closePath()


def opening_pen(pen, char, bounds):
    left, _, right, top = bounds
    if char == 'l':
        ribbon(pen, [(369, 569), (-44, 469), (-599, 730), (-571, 1380),
                     (-543, 1932), (24, 2428), (483, 2304),
                     (821, 2213), (879, 1880), (641, 1804)], [9, 8, 6, 8], 44)
        ribbon(pen, [(371, 570), (1093, 622), (1187, 1730), (1619, 2161),
                     (2051, 2592), (2756, 2401), (2784, 1924),
                     (2804, 1572), (2459, 1341), (2125, 1435),
                     (1968, 1479), (1955, 1606), (2063, 1629)], [7, 9, 7, 6, 4], 0)
    elif char == 'A':
        ribbon(pen, [(277, 470), (-102, 356), (-801, 370), (-737, 891),
                     (-690, 1260), (-228, 1559), (61, 1388),
                     (288, 1253), (220, 1006), (64, 1019)], [12, 9, 8, 5], 30)
        ribbon(pen, [(666, 1257), (930, 1509), (1363, 1861), (1551, 1699),
                     (1713, 1560), (1542, 1343), (1407, 1410)], [9, 7, 5], 23)
    elif char == 'R':
        ribbon(pen, [(210, 1350), (-98, 1167), (-819, 1094), (-791, 1633),
                     (-768, 2074), (-254, 2267), (111, 2019),
                     (387, 1831), (305, 1653), (119, 1705)], [12, 9, 7, 5], 31)
    else:
        anchor_x = left + (right - left) * .19
        anchor_y = 0 if char in 'BFHIKMNPSTUVWYZ' else top * .56
        spread = 643 if char.isupper() else 403
        lift = 800 if char.isupper() else 591
        ribbon(pen, [(anchor_x, anchor_y), (left - spread * .39, anchor_y - 58),
                     (left - spread, anchor_y + 168), (left - spread * .89, anchor_y + lift * .59),
                     (left - spread * .79, anchor_y + lift), (left - 40, anchor_y + lift),
                     (left + 107, anchor_y + lift * .61), (left + 189, anchor_y + lift * .39),
                     (left + 26, anchor_y + lift * .25), (left - 69, anchor_y + lift * .39)], [11, 8, 6, 4], 25)


def closing_pen(pen, char, bounds):
    left, bottom, right, top = bounds
    span = right - left
    if char in 'eèéêëcç':
        ribbon(pen, [(left + span * .69, 97), (right + 208, 365), (right + 621, 148), (right + 468, -207),
                     (right + 357, -469), (right + 36, -545), (right - 199, -409),
                     (right - 357, -318), (right - 306, -142), (right - 194, -146)], [10, 7, 7, 5], 32)
    else:
        anchor_x = left + span * (.76 if char in 'ovw' else .64)
        anchor_y = bottom + (top - bottom) * .06
        if char in 'hklmnu':
            anchor_x = right - 77
        ribbon(pen, [(anchor_x, anchor_y), (right + 240, anchor_y - 162),
                     (right + 636, anchor_y - 66), (right + 524, anchor_y + 319),
                     (right + 439, anchor_y + 587), (right + 62, anchor_y + 642),
                     (right - 13, anchor_y + 415), (right - 68, anchor_y + 248),
                     (right + 107, anchor_y + 206), (right + 188, anchor_y + 324)], [10, 8, 6, 4], 23)


def short_pen(pen, char, bounds):
    left, _, right, top = bounds
    span = right - left
    level = top if char in 'AEFLRSTflst' else 0
    ribbon(pen, [(left + span * .45, level), (left + span * .72, level + 260),
                 (right + 424, level + 383), (right + 466, level + 162),
                 (right + 506, level - 35), (right + 238, level - 92),
                 (right + 191, level + 27)], [10, 7, 5], 23)


def extend_kerning(font, alternates):
    order = font.getReverseGlyphMap()
    gdef = font['GDEF'].table.GlyphClassDef
    if gdef:
        for base, aliases in alternates.items():
            for alias in aliases:
                gdef.classDefs[alias] = gdef.classDefs.get(base, 1)
    for lookup in font['GPOS'].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            if lookup.LookupType == 2 and sub.Format == 2:
                coverage = set(sub.Coverage.glyphs)
                for base, aliases in alternates.items():
                    for alias in aliases:
                        if base in coverage:
                            sub.Coverage.glyphs.append(alias)
                        for classes in (sub.ClassDef1.classDefs, sub.ClassDef2.classDefs):
                            if base in classes:
                                classes[alias] = classes[base]
                sub.Coverage.glyphs.sort(key=order.__getitem__)
            if lookup.LookupType == 2 and sub.Format == 1:
                pairs = dict(zip(sub.Coverage.glyphs, sub.PairSet))
                for base, pair_set in list(pairs.items()):
                    for pair in list(pair_set.PairValueRecord):
                        for alias in alternates.get(pair.SecondGlyph, []):
                            alias_pair = deepcopy(pair)
                            alias_pair.SecondGlyph = alias
                            pair_set.PairValueRecord.append(alias_pair)
                    pair_set.PairValueRecord.sort(key=lambda pair: order[pair.SecondGlyph])
                    pair_set.PairValueCount = len(pair_set.PairValueRecord)
                    for alias in alternates.get(base, []):
                        pairs[alias] = pair_set
                sub.Coverage.glyphs = sorted(pairs, key=order.__getitem__)
                sub.PairSet = [pairs[glyph] for glyph in sub.Coverage.glyphs]
                sub.PairSetCount = len(sub.PairSet)
            if lookup.LookupType == 4 and sub.Format == 1:
                anchors = dict(zip(sub.BaseCoverage.glyphs, sub.BaseArray.BaseRecord))
                for base, anchor in list(anchors.items()):
                    for alias in alternates.get(base, []):
                        anchors[alias] = anchor
                sub.BaseCoverage.glyphs = sorted(anchors, key=order.__getitem__)
                sub.BaseArray.BaseRecord = [anchors[glyph] for glyph in sub.BaseCoverage.glyphs]
                sub.BaseArray.BaseCount = len(sub.BaseArray.BaseRecord)


def add_substitutions(font, features):
    original = font['GSUB']
    addOpenTypeFeaturesFromString(font, features, tables={'GSUB'})
    extra = font['GSUB'].table
    table = original.table
    lookup_offset = len(table.LookupList.Lookup)
    table.LookupList.Lookup.extend(extra.LookupList.Lookup)
    table.LookupList.LookupCount = len(table.LookupList.Lookup)
    records = table.FeatureList.FeatureRecord
    new_indexes = []
    for record in extra.FeatureList.FeatureRecord:
        feature = record.Feature
        feature.LookupListIndex = [index + lookup_offset for index in feature.LookupListIndex]
        matches = [existing.Feature for existing in records if existing.FeatureTag == record.FeatureTag]
        if matches:
            for existing in matches:
                existing.LookupListIndex.extend(feature.LookupListIndex)
                existing.LookupCount = len(existing.LookupListIndex)
        else:
            new_indexes.append(len(records))
            records.append(record)
    old_to_new = {index: new for new, index in enumerate(sorted(range(len(records)), key=lambda index: records[index].FeatureTag))}
    table.FeatureList.FeatureRecord = sorted(records, key=lambda record: record.FeatureTag)
    table.FeatureList.FeatureCount = len(records)
    for item in table.ScriptList.ScriptRecord:
        script = item.Script
        for system in [script.DefaultLangSys] + [item.LangSys for item in script.LangSysRecord]:
            if system is None:
                continue
            indexes = system.FeatureIndex + (new_indexes if item.ScriptTag in {'latn', 'DFLT'} else [])
            system.FeatureIndex = sorted(old_to_new[index] for index in indexes)
            system.FeatureCount = len(system.FeatureIndex)
            if system.ReqFeatureIndex != 0xFFFF:
                system.ReqFeatureIndex = old_to_new[system.ReqFeatureIndex]
    font['GSUB'] = original


def rename(font):
    names = font['name']
    copyright_notice = names.getDebugName(0)
    for identifier, value in {
        0: copyright_notice + '; additional swashes by ONOD, 2026',
        1: 'ONOD Display', 2: 'Regular', 3: 'ONOD;ONODDisplay-Regular;1.000',
        4: 'ONOD Display', 5: 'Version 1.000', 6: 'ONODDisplay-Regular',
        8: 'ONOD', 9: 'Owen Earl; ONOD',
        10: 'A new display cut of Bodoni Moda with swashes and word ligatures by ONOD.',
        11: 'https://onod.space/', 12: 'https://onod.space/',
        16: 'ONOD Display', 17: 'Regular', 25: 'ONODDisplay',
    }.items():
        names.removeNames(nameID=identifier)
        names.setName(value, identifier, 3, 1, 0x409)
        if value.isascii():
            names.setName(value, identifier, 1, 0, 0)
    if 'STAT' in font:
        del font['STAT']


def build(source):
    font = instantiateVariableFont(TTFont(BytesIO(source), recalcTimestamp=False), {'opsz': 96, 'wght': 800})
    cmap = font.getBestCmap()
    glyf = font['glyf']
    order = list(font.getGlyphOrder())
    font.setGlyphOrder(order)
    hmtx = font['hmtx'].metrics
    alternates = {}
    sections = {'init': [], 'fina': [], 'swsh': [], 'dlig': []}

    def store(name, glyph, advance):
        glyf[name] = glyph
        glyph.recalcBounds(glyf)
        hmtx[name] = (advance, glyph.xMin)

    def components(parts):
        pen = TTGlyphPen(glyf)
        for name, position in parts:
            pen.addComponent(name, (1, 0, 0, 1, position, 0))
        return pen.glyph()

    for tag, painter, charset in (
        ('init', opening_pen, 'ABCEFGHIKLMNOPRSTUVWYZabcdefghiklmnoprstuvwy'),
        ('fina', closing_pen, 'ACEFILMNRSTVYabcdefghiklmnoprstuvwyzéèêëç'),
        ('swsh', short_pen, 'AEFLRSTefglorstvy'),
    ):
        for char in charset:
            base = cmap.get(ord(char))
            outline = glyf[base]
            glyph_name = f'{base}.onod{tag}'
            mark_name = f'{glyph_name}.line'
            pen = TTGlyphPen(None)
            painter(Cu2QuPen(pen, .3), char, (outline.xMin, outline.yMin, outline.xMax, outline.yMax))
            store(mark_name, pen.glyph(), 0)
            store(glyph_name, components([(base, 0), (mark_name, 0)]), hmtx[base][0])
            alternates.setdefault(base, []).append(glyph_name)
            sections[tag].append(f'sub {base} by {glyph_name};')

    for word in ('love', 'Aurore', 'Rêverie', 'Volute'):
        source_glyphs = [cmap[ord(char)] for char in word]
        glyphs = list(source_glyphs)
        for index, tag in ((0, 'init'), (-1, 'fina')):
            candidate = f'{glyphs[index]}.onod{tag}'
            if candidate in glyf:
                glyphs[index] = candidate
        name = 'onod.' + ''.join(char for char in word.lower() if char.isascii())
        parts = []
        x = 0
        for glyph in glyphs:
            parts.append((glyph, x))
            x += hmtx[glyph][0]
        store(name, components(parts), x)
        font['GDEF'].table.GlyphClassDef.classDefs[name] = 2
        sections['dlig'].append(f'sub {" ".join(source_glyphs)} by {name};')

    extend_kerning(font, alternates)
    add_substitutions(font, 'languagesystem DFLT dflt;\nlanguagesystem latn dflt;\n' + '\n'.join(
        f'feature {tag} {{\n' + '\n'.join(rules) + f'\n}} {tag};' for tag, rules in sections.items()))
    rename(font)
    font.flavor = 'woff2'
    return font


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', help='Local copy of the pinned Bodoni Moda TTF')
    parser.add_argument('--license', help='Local copy of the original SIL OFL text')
    parser.add_argument('--output', type=Path, default=Path(OUTPUT))
    args = parser.parse_args()
    license_text = load(args.license, LICENSE).decode('utf-8-sig')
    if 'SIL OPEN FONT LICENSE Version 1.1' not in license_text:
        raise ValueError('Expected the original Bodoni Moda SIL OFL 1.1 license.')
    args.output.mkdir(parents=True, exist_ok=True)
    with build(load(args.source, BASE)) as font:
        font.save(args.output / 'regular.woff2')
        print(f'ONOD Display: {len(font.getGlyphOrder())} glyphs')
    (args.output / 'OFL.txt').write_text(NOTICE + '\n'.join(line.rstrip() for line in license_text.splitlines()) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
