"""Build the kit's Korean bitmap pages from Noto Sans KR VF 2.04 (OFL 1.1).

Run with Python + Pillow and FreeType: python tools/bake_hangul.py path/to/NotoSansKR-VF.ttf
The copyright and licence for this font are the same as OFL-NotoSansSC.txt.
"""
from pathlib import Path
import argparse
import struct
import zlib

from PIL import Image, ImageDraw, ImageFont


def bake(source):
    font = ImageFont.truetype(str(source), 32)
    if font.getname()[0] != 'Noto Sans KR':
        raise ValueError('Expected Noto Sans KR')
    font.set_variation_by_axes([600])
    # 32 glyphs per independent page: a 31 KiB CPU buffer on the head unit.
    codes = list(range(0xAC00, 0xD7A4)) + list(range(0x3131, 0x3164))
    pages = []
    missing = bytes(font.getmask(chr(0xFFFF)))
    for start in range(0, len(codes), 32):
        image = Image.new('L', (30, 33 * 32))
        draw = ImageDraw.Draw(image)
        for row, code in enumerate(codes[start:start + 32]):
            ch = chr(code)
            if bytes(font.getmask(ch)) == missing:
                raise ValueError('Missing U+%04X' % code)
            x0, y0, x1, y1 = font.getbbox(ch, anchor='ls')
            if x0 < 0 or x1 > 30 or y0 < -28 or y1 > 5:
                raise ValueError('Clipped U+%04X' % code)
            draw.text((0, row * 33 + 28), ch, font=font, fill=255, anchor='ls')
        pages.append(zlib.compress(image.tobytes(), 9))
    offsets = [4 * (len(pages) + 1)]
    for page in pages:
        offsets.append(offsets[-1] + len(page))
    target = Path(__file__).resolve().parents[1] / 'kit/runtime/fonts/hangul.bin'
    target.write_bytes(struct.pack('<%dI' % len(offsets), *offsets) + b''.join(pages))
    print(len(codes), 'glyphs,', len(pages), 'pages,', target.stat().st_size, 'bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('font', type=Path)
    bake(parser.parse_args().font)
