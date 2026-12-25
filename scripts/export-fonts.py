"""Build static export fonts from the app's WOFF2s (fonttools + brotli).
Run in a disposable venv: python scripts/export-fonts.py.
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

out = Path('public/export/fonts')
for family in ['AndadaPro', 'Onest', 'InclusiveSans', 'GeistMono']:
    for italic in [False, True]:
        source = Path('web/fonts') / (family + ('-Italic' if italic else '') + '.woff2')
        if not source.exists(): continue
        for weight in [400, 700]:
            font = TTFont(source)
            if 'fvar' in font:
                font = instantiateVariableFont(font, {'wght': weight}, inplace=True, updateFontNames=False)
            style = ('Bold' if weight == 700 else '') + (' Italic' if italic else '')
            style = style.strip() or 'Regular'
            family_name = font['name'].getDebugName(16) or font['name'].getDebugName(1)
            for name_id, value in [(1, family_name), (2, style), (16, family_name), (17, style), (4, family_name + ' ' + style), (6, family_name.replace(' ', '') + '-' + style.replace(' ', ''))]:
                font['name'].setName(value, name_id, 3, 1, 0x409)
            font.flavor = None
            suffix = ('Bold' if weight == 700 else '') + ('Italic' if italic else '')
            font.save(out / (family + ('-' + suffix if suffix else '') + '.ttf'))
