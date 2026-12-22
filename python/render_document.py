"""Render validated document data; no model code, remote assets or hardware."""
import json
import os
from pathlib import Path
import sys
import textwrap


def render(spec, output):
    os.environ['MPLCONFIGDIR'] = str(output / '.matplotlib')
    from docx import Document
    from docx.shared import Inches, Pt, RGBColor
    from docx.oxml import OxmlElement
    from PIL import Image, ImageDraw, ImageFont, ImageOps

    doc = Document()
    doc.styles['Normal'].font.name = 'Calibri'
    doc.styles['Normal'].font.size = Pt(11)
    doc.add_heading(spec['title'], 0)
    for paragraph in spec['paragraphs']:
        doc.add_paragraph(paragraph)
    tables = []
    if spec.get('schedule'):
        days = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật']
        tables.append({'headers': ['Ngày', 'Thời gian', 'Hoạt động', 'Địa điểm'], 'rows': [
            [days[item['day'] - 1], item['start'] + ' – ' + item['end'], item['activity'], item['location']]
            for item in spec['schedule']]})
    if spec.get('table'):
        tables.append(spec['table'])
    for data in tables:
        table = doc.add_table(rows=1, cols=len(data['headers']))
        table.style = 'Light Shading Accent 1'
        table.rows[0]._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
        for cell, value in zip(table.rows[0].cells, data['headers']):
            cell.text = value
        for row in data['rows']:
            for cell, value in zip(table.add_row().cells, row):
                cell.text = value
        doc.add_paragraph()

    chart_image = None
    if spec.get('chart'):
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        chart = spec['chart']
        fig, ax = plt.subplots(figsize=(11, 6), layout='constrained')
        fig.patch.set_facecolor('white')
        ax.set_title(spec['title'], pad=16, wrap=True)
        positions = list(range(len(chart['labels'])))
        colors = ['#2473d4', '#e48127', '#209a7f', '#9b59b6', '#c14f6e', '#50677c']
        if chart['type'] == 'pie':
            ax.pie(chart['series'][0]['values'], labels=chart['labels'], autopct='%1.1f%%', colors=colors)
        else:
            for i, series in enumerate(chart['series']):
                if chart['type'] == 'bar':
                    width = .8 / len(chart['series'])
                    ax.bar([x - .4 + width * (i + .5) for x in positions], series['values'], width=width, label=series['name'], color=colors[i])
                else:
                    ax.plot(positions, series['values'], marker='o', label=series['name'], color=colors[i])
            ax.set_xticks(positions, chart['labels'], rotation=30 if len(positions) > 6 else 0)
            ax.set_ylabel(chart['y_label'])
            ax.grid(axis='y', alpha=.18)
            ax.set_axisbelow(True)
            ax.legend()
        fig.savefig(output / 'chart.png', dpi=120)
        plt.close(fig)
        doc.add_picture(str(output / 'chart.png'), width=Inches(6))
        chart_image = Image.open(output / 'chart.png').convert('RGB')
    if spec['notes']:
        doc.add_heading('Ghi chú', level=2)
        for note in spec['notes']:
            doc.add_paragraph(note)
    doc.save(output / 'document.docx')

    font_path = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
    font = ImageFont.truetype(font_path, 23)
    bold = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 32)
    preview = Image.new('RGB', (1280, 960), '#f8fafc')
    draw = ImageDraw.Draw(preview)
    y = 35
    for line in textwrap.wrap(spec['title'], 60):
        draw.text((40, y), line, fill='#17365b', font=bold); y += 42
    for paragraph in spec['paragraphs'][:2]:
        for line in textwrap.wrap(paragraph, 88)[:3]:
            draw.text((40, y), line, fill='#253246', font=font); y += 32
    if chart_image:
        tile = ImageOps.contain(chart_image, (1200, 560))
        preview.paste(tile, (40, y + 10)); y += tile.height + 20
    for table in tables:
        width = 1200 / len(table['headers'])
        for row_no, row in enumerate([table['headers']] + table['rows']):
            if y > 840: break
            draw.rectangle((40, y, 1240, y + 52), fill='#dceafb' if row_no == 0 else ('white' if row_no % 2 else '#edf2f8'))
            for col, value in enumerate(row):
                # Keep preview cells readable; the DOCX/web table retains all text.
                limit = max(6, int(width / 13) - 2)
                label = value if len(value) <= limit else value[:limit-1] + '…'
                draw.text((48 + col * width, y + 10), label, fill='#253246', font=font)
            y += 52
    draw.text((40, 914), 'Bản xem trước · Mở tài liệu để xem đầy đủ', fill='#52627a', font=font)
    preview.save(output / 'preview.png')
    # Portrait ratio prevents the existing 240x280 LCD renderer cropping the page.
    screen = Image.new('RGB', (480, 560), 'white')
    screen_font = ImageFont.truetype(font_path, 23)
    sd = ImageDraw.Draw(screen)
    for i, line in enumerate(textwrap.wrap(spec['title'], 32)[:2]):
        sd.text((16, 14 + i * 30), line, fill='#17365b', font=screen_font)
    if chart_image:
        tile = ImageOps.contain(chart_image, (464, 400))
        screen.paste(tile, ((480 - tile.width) // 2, 90))
    else:
        content = []
        for table in tables:
            content.extend(' | '.join(row) for row in table['rows'])
        content = content or spec['paragraphs']
        lines = [line for item in content for line in textwrap.wrap(item, 32)]
        for i, line in enumerate(lines[:13]):
            sd.text((16, 90 + i * 29), line, fill='#253246', font=screen_font)
    sd.text((16, 521), 'Xem đầy đủ trên giao diện web', fill='#52627a', font=screen_font)
    screen.save(output / 'screen.png')


if __name__ == '__main__':
    try:
        raw = sys.stdin.buffer.read(60001)
        if len(raw) > 60000:
            raise ValueError('Document data too large')
        render(json.loads(raw), Path(sys.argv[1]))
        print(json.dumps({'ok': True}))
    except ImportError:
        print('Thiếu thư viện tài liệu: cài python/requirements-documents.txt', file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        print('Không tạo được tài liệu: ' + str(error)[:300], file=sys.stderr)
        sys.exit(1)
