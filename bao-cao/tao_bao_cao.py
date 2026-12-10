"""Tạo báo cáo từ mẫu DOCX và tệp nội dung UTF-8."""
from copy import deepcopy
from pathlib import Path
import re
import json
import subprocess
import sys
from textwrap import fill

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

ROOT = Path(__file__).resolve().parent
DIAGRAMS = ROOT / "diagrams"
TITLE = "XÂY DỰNG ROBOT HỘI THOẠI TIẾNG VIỆT VÀ ĐIỀU HƯỚNG TRÊN RASPBERRY PI"
FILE = "Bao_Cao_Do_An_Hoan_Chinh.docx"
DIAGRAMS.mkdir(exist_ok=True)


def use_case(name, cases, links):
    actors = {'u': 'Người trò chuyện', 'v': 'Người vận hành',
              'o': 'OpenAI', 'a': 'Arduino'}
    actor_text = '\n'.join(f'{k} [shape=plaintext,label="«actor»\\n{v}"];'
                           for k, v in actors.items() if any(x.startswith(k + ' ->') for x in links))
    inside = '\n'.join(f'{k} [shape=ellipse,label="{v}"];' for k, v in cases.items())
    return f'''rankdir=LR;
{actor_text}
subgraph cluster_system {{label="{name}"; color="#8cabc4"; {inside}}}
edge [arrowhead=none]; {'; '.join(links)};
'''


def sequence():
    columns = ["Người dùng", "Node.js", "ASR local", "LLM", "Piper"]
    calls = [(0, 1, 'Kích hoạt và nói', False), (1, 2, 'Nhận dạng WAV', False),
             (2, 1, 'Văn bản', True), (1, 3, 'Gửi ngữ cảnh', False),
             (3, 1, 'Phản hồi / kết quả công cụ', True), (1, 4, 'Tổng hợp câu trả lời', False),
             (4, 1, 'Âm thanh', True), (1, 0, 'Phát và hiển thị', True)]
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="960" height="460" viewBox="0 0 960 460">',
           '<rect width="960" height="460" fill="white"/>',
           '<defs><marker id="arrow" markerWidth="9" markerHeight="8" refX="8" refY="4" orient="auto">'
           '<path d="M0,0 L8,4 L0,8 Z" fill="#294864"/></marker></defs>',
           '<g font-family="DejaVu Sans" font-size="16" fill="#18344d">']
    xs = [100, 290, 480, 670, 860]
    for x, label in zip(xs, columns):
        svg.append(f'<rect x="{x-76}" y="12" width="152" height="39" rx="4" fill="#eaf2f8" stroke="#547797"/>'
                   f'<text x="{x}" y="37" text-anchor="middle">{label}</text>'
                   f'<path d="M{x} 51V447" stroke="#8ba4b8" stroke-dasharray="5 4"/>')
    for i, (start, end, label, dashed) in enumerate(calls):
        y = 90 + 46*i
        dash = ' stroke-dasharray="5 4"' if dashed else ''
        svg.append(f'<path d="M{xs[start]} {y}H{xs[end]}" stroke="#294864" marker-end="url(#arrow)"{dash}/>'
                   f'<text x="{(xs[start]+xs[end])/2}" y="{y-7}" text-anchor="middle" font-size="13">{label}</text>')
    svg.append('</g></svg>')
    return '\n'.join(svg)


def rows_from(filename):
    return [line.split('|') for line in (ROOT / filename).read_text(encoding='utf-8').splitlines()
            if line and not line.startswith('#')]


def label(value, width=28):
    return json.dumps(fill(value, width), ensure_ascii=False)


HARDWARE_GRAPHS = [
    [('Người dùng', 'Máy chủ Node.js', 'Web / nút'), ('Máy chủ Node.js', 'Worker Python', 'Yêu cầu cục bộ'),
     ('Worker Python', 'Phần cứng Pi', 'Driver / bus'), ('Máy chủ Node.js', 'LLM từ xa', 'HTTPS')],
    [('Nguồn âm', 'Micro', 'Sóng âm'), ('Micro', 'SoX / cầu web', 'Âm thanh số'),
     ('SoX / cầu web', 'Sherpa-ONNX', 'Mono 16 kHz'), ('Sherpa-ONNX', 'Bộ điều phối', 'Văn bản')],
    [('Phản hồi văn bản', 'Piper', 'HTTP local'), ('Piper', 'Trình phát TTS', 'Âm thanh'),
     ('Trình phát TTS', 'Loa / web', 'Phát'), ('ffplay', 'Loa / web', 'Nhạc')],
    [('Camera', 'Daemon', 'Khung hình'), ('Daemon', 'Web / LCD', 'Xem trước'),
     ('Daemon', 'MediaPipe', 'Cử chỉ'), ('Daemon', 'NanoDet', 'Vùng vật cản'),
     ('Daemon', 'Công cụ chụp ảnh', 'Ảnh nhận diện')],
    [('Vật phía trước', 'VL53L0X', 'Tín hiệu phản xạ'), ('VL53L0X', 'Worker', 'I²C, mm'),
     ('Worker', 'Quyết định tiến/dừng', 'Đối chiếu ngưỡng')],
    [('Robot xoay', 'MPU6050', 'Tốc độ góc'), ('MPU6050', 'Worker', 'I²C'),
     ('Worker', 'Góc hướng', 'Tích phân theo thời gian'), ('Góc hướng', 'Bản đồ', 'Ước lượng tọa độ')],
    [('Trạng thái hội thoại', 'Worker OLED', 'JSON'), ('Worker OLED', 'OLED', 'I²C 0x3C'),
     ('Worker OLED', 'Khóa giao dịch', 'Chia sẻ bus'), ('Worker cảm biến', 'Khóa giao dịch', 'Chia sẻ bus')],
    [('Worker Pi', 'JDY-33', 'RFCOMM'), ('JDY-33', 'Arduino', 'Nối tiếp'),
     ('Arduino', 'Tầng driver', 'Lệnh động cơ'), ('Watchdog sketch', 'Tầng driver', 'Dừng khi quá hạn')],
    [('Nguồn', 'Khối Pi', 'Nhánh cấp điện'), ('Nguồn', 'Tầng công suất', 'Nhánh động cơ'),
     ('Arduino', 'Tầng công suất', 'Tín hiệu điều khiển'), ('Tầng công suất', 'Bánh xe', 'Chuyển động')],
]


def additional_graphs():
    for i, items in enumerate(HARDWARE_GRAPHS, 1):
        nodes = dict.fromkeys(x for a, b, _ in items for x in (a, b))
        ids = {name: f'n{j}' for j, name in enumerate(nodes)}
        graph = ['rankdir=LR;']
        graph.extend(f'{v} [label={label(k, 15)}];' for k, v in ids.items())
        graph.extend(f'{ids[a]} -> {ids[b]} [label={label(c, 14)}];' for a, b, c in items)
        yield f'hw-{i:02}', '\n'.join(graph)
    for code, name, actor, trigger, pre, data, flow, decision, alt, error, post, source, proof in rows_from('kich-ban-ai.txt'):
        actors = actor.split(', ')
        actor_nodes = '\n'.join(
            f'a{i} [shape=plaintext,label={label("«actor» " + item, 20)}]; a{i} -> action [arrowhead=none];'
            for i, item in enumerate(actors))
        boundary = "Phân hệ quyết định điều hướng" if code == 'A24' else "Robot hội thoại"
        yield f'{code}-usecase', f'''
rankdir=LR;
subgraph cluster_device {{label={label(boundary, 32)}; color="#8cabc4";
  action [shape=ellipse,label={label(code + " · " + name, 29)}];
}}
{actor_nodes}
'''
        first, second, third, fourth = flow.split('; ')
        yield f'{code}-activity', f'''
start [shape=point]; end [shape=doublecircle,label="",width=.17,fixedsize=true];
a [label={label(first)}]; b [label={label(second)}]; c [label={label(third)}];
choice [shape=diamond,label={label(decision, 23)}];
d [label={label(fourth)}]; ok [label={label(post, 31)}];
fallback [label={label(alt, 30)}]; fault [label={label(error, 31)}];
start -> a -> b -> c -> choice;
choice -> d [label="Luồng chính"]; d -> ok -> end;
choice -> fallback [label="Nhánh thay thế"]; fallback -> end;
c -> fault [style=dashed,label="Nếu lỗi"]; fault -> end;
'''


def expanded_lines():
    hardware = ['H2|2.4. Phân tích linh kiện và giao tiếp phần cứng']
    for i, (name, role, interface, principle, limit, test) in enumerate(rows_from('phan-cung.txt'), 1):
        hardware += [f'H3|2.4.{i}. {name}', role,
                     'T|Thông số thiết kế và kiểm chứng phần cứng số ' + str(i),
                     'Hạng mục|Nội dung', f'Giao tiếp|{interface}', f'Nguyên lý|{principle}',
                     f'Giới hạn|{limit}', f'Kiểm chứng|{test}', '@',
                     f'F|hw-{i:02}|Giao tiếp phần cứng số {i}|Sơ đồ khối của {name.lower()}. Mũi tên thể hiện quan hệ chức năng. Sơ đồ dây và chân lắp thực tế cần đối chiếu trên nguyên mẫu.|5.3']
    scenarios = ['H2|3.8. Đặc tả chuyên sâu các kịch bản AI',
                 'Mã A01–A26 triển khai chi tiết các Use Case UC01–UC08. Các kịch bản bao gồm hành vi người dùng, nhánh thay thế và điều kiện lỗi. Bảng kiểm chứng đề xuất dùng để nghiệm thu từng kịch bản. Kết quả thực hiện được trình bày riêng ở Chương 4.']
    groups = [
        ('3.8.1. Kích hoạt, ghi âm và nhận dạng', 'UC01 và UC02', 1, 7),
        ('3.8.2. Hội thoại, công cụ và xử lý gián đoạn', 'UC01 và UC02', 7, 17),
        ('3.8.3. Camera, trò chơi và âm nhạc', 'UC03 đến UC05', 17, 20),
        ('3.8.4. Tương tác AI với điều hướng', 'UC06 đến UC08', 20, 26),
        ('3.8.5. Tình huống phụ thuộc dịch vụ', 'UC01 và UC02', 26, 27),
    ]
    all_cases = rows_from('kich-ban-ai.txt')
    for heading, group, start, end in groups:
        scenarios.append('H3|' + heading)
        for index in range(start, end):
            code, name, actor, trigger, pre, data, flow, decision, alt, error, post, source, proof = all_cases[index-1]
            scenarios += [
                f'D|{code}. {name}',
                f'T|Đặc tả kịch bản {code}',
                'Thuộc tính|Nội dung', f'Truy vết|{group}', f'Tác nhân|{actor}',
                f'Kích hoạt|{trigger}', f'Tiền điều kiện|{pre}', f'Dữ liệu đầu vào|{data}',
                'Luồng chính|' + '\u2028'.join(f'{j}. {step.rstrip(".")}.' for j, step in enumerate(flow.split('; '), 1)),
                f'Điểm quyết định|{decision}', f'Luồng thay thế|{alt}',
                f'Luồng ngoại lệ|{error}', f'Hậu điều kiện|{post}', '@',
                f'Mã nguồn đối chiếu: {source}.',
                f'Kiểm chứng đề xuất: {proof}',
                f'D|{code}. Sơ đồ kịch bản',
                f'F|{code}-usecase|Use Case {code}|Tác nhân và ranh giới xử lý của kịch bản {code}.|3.4',
                f'F|{code}-activity|Hoạt động {code}|Điểm quyết định: {decision} Nhánh thay thế và ngoại lệ là các đường cần kiểm chứng riêng.|11.8',
            ]
    base = (ROOT / 'noi-dung.txt').read_text(encoding='utf-8').splitlines()
    for marker, added in [('H1|Chương 3.', hardware), ('H1|Chương 4.', scenarios)]:
        i = next(i for i, line in enumerate(base) if line.startswith(marker))
        base[i:i] = added
    return base + [
        '[8] Raspberry Pi, tài liệu hệ thống và phần cứng. https://www.raspberrypi.com/documentation/computers/raspberry-pi.html',
        '[9] Raspberry Pi, tài liệu phần mềm camera. https://www.raspberrypi.com/documentation/accessories/camera-software.html',
        '[10] STMicroelectronics, tài liệu kỹ thuật cảm biến VL53L0X. https://www.st.com/en/imaging-and-photonics-solutions/vl53l0x.html',
        '[11] Arduino, tham chiếu Serial.begin(). https://docs.arduino.cc/language-reference/en/functions/communication/serial/begin/',
    ]


def create_diagrams():
    graphs = {
        '01-tong-quat': use_case('Robot hội thoại và điều hướng', {
            'c1': 'UC01/02 · Hội thoại', 'c2': 'UC03 · Nhận diện ảnh',
            'c3': 'UC04/05 · Trò chơi và nhạc', 'c4': 'UC06 · Lập bản đồ',
            'c5': 'UC07/08 · Đi tới đích hoặc dừng'}, [
            'u -> c1', 'u -> c2', 'u -> c3', 'v -> c4', 'v -> c5',
            'o -> c1 [constraint=false]', 'o -> c2 [constraint=false]', 'a -> c5 [constraint=false]']),
        '02-hoi-thoai': use_case('Hội thoại và tiện ích', {
            'c1': 'UC01 · Dùng tiếng nói', 'c2': 'UC02 · Nhập văn bản',
            'c3': 'UC03 · Nhận diện ảnh', 'c4': 'UC04 · Oẳn tù tì',
            'c5': 'UC05 · Phát nhạc', 'reply': 'Tạo phản hồi'}, [
            'u -> c1', 'u -> c2', 'u -> c3', 'u -> c4', 'u -> c5', 'o -> reply [constraint=false]',
            'c1 -> reply [style=dashed,arrowhead=vee,label="«include»"]',
            'c2 -> reply [style=dashed,arrowhead=vee,label="«include»"]']),
        '03-van-hanh': use_case('Vận hành bản đồ', {
            'c6': 'UC06 · Ghi bản đồ và điểm', 'c7': 'UC07 · Đi tới điểm',
            'c8': 'UC08 · Dừng', 'route': 'Lập tuyến'}, [
            'v -> c6', 'v -> c7', 'v -> c8', 'a -> c7 [constraint=false]',
            'a -> c8 [constraint=false]', 'c7 -> route [style=dashed,arrowhead=vee,label="«include»"]']),
        '04-hoat-dong': '''
start [shape=point]; idle [label="Đọc đoạn âm thanh khi chờ"]; match [shape=diamond,label="Khớp câu gọi?"];
listen [label="Phát báo hiệu và thu lời nói"]; answer [label="Nhận dạng, xử lý và phát phản hồi"];
again [shape=diamond,label="Phiên còn hiệu lực?"]; end [shape=doublecircle,label="",width=.17,fixedsize=true];
start -> idle -> match; match -> idle [label="Không"]; match -> listen [label="Có"];
listen -> answer -> again; again -> listen [label="Có"]; again -> end [label="Không"];
''',
        '06-trang-thai': '''
rankdir=LR; start [shape=point]; idle [label="sleep\\nChờ"]; wake [label="wake_listening\\nThu theo phiên"];
manual [label="listening\\nThu bằng nút"]; asr [label="asr\\nNhận dạng"]; answer [label="answer\\nTạo và phát phản hồi"];
start -> idle; idle -> wake [label="Khớp câu gọi"]; idle -> manual [label="Nhấn nút"];
wake -> asr [label="Xong thu"]; manual -> asr [label="Nhả nút"]; asr -> answer [label="Có văn bản"];
answer -> wake [label="Còn phiên"]; answer -> idle [label="Đóng phiên"]; asr -> idle [label="Hết phiên / trống"];
''',
        '07-dieu-huong': '''
start [shape=point]; dest [label="Xác định đích và chạy Dijkstra"];
out [shape=diamond,label="Có tuyến?"]; safe [shape=diamond,label="Có thể tiến?"];
step [label="Điều khiển theo đoạn"]; goal [shape=diamond,label="Đã tới đích?"];
avoid [label="Dừng tiến, đánh giá khả năng né"];
again [shape=diamond,label="Còn điều kiện thử né?"]; stop [label="Kết thúc / báo trạng thái"];
start -> dest -> out; out -> safe [label="Có"]; out -> stop [label="Không"];
safe -> step [label="Có"]; safe -> avoid [label="Không"]; step -> goal;
goal -> safe [label="Chưa"]; goal -> stop [label="Rồi"]; avoid -> again;
again -> safe [label="Có"]; again -> stop [label="Không"];
''',
        '08-kien-truc': '''
rankdir=LR;
web [label="Trình duyệt"]; backend [label="Node.js / TypeScript\\nKoa + điều phối hội thoại"];
cloud [label="OpenAI\\nHội thoại / phân tích ảnh"]; speech [label="ASR Sherpa-ONNX\\nTTS Piper"];
nav [label="Worker điều hướng\\nPython + NanoDet"]; map [shape=cylinder,label="Bản đồ JSON\\nvà ảnh JPEG"];
cam [label="Camera dùng chung"]; sensor [label="MPU6050 + VL53L0X"]; oled [label="Worker OLED"];
arduino [label="Arduino"]; web -> backend [label="HTTP / WebSocket",dir=both];
backend -> cloud [label="HTTPS",dir=both]; backend -> speech [label="Cục bộ",dir=both];
backend -> nav [label="JSON theo dòng",dir=both]; backend -> cam; backend -> oled;
nav -> sensor [label="I²C"]; nav -> cam [label="Khung ảnh"]; nav -> map;
nav -> arduino [label="RFCOMM"];
''',
        '09-erd': '''
node [shape=record]; map [label="{BẢN ĐỒ|version\\lcreated_at\\lupdated_at\\l}"];
point [label="{ĐIỂM|id · định danh\\lname · x · y · z · yaw\\ldistance_mm · simulated\\lkeyframe · created_at\\l}"];
edge_item [label="{CẠNH|id · định danh\\lfrom · to → Điểm.id\\ldistance · created_at\\l}"];
frame [label="{ẢNH MỐC|Tên tệp JPEG\\l}"];
map -> point [label="1 : 0..n"]; map -> edge_item [label="1 : 0..n"];
edge_item -> point [label="from → 1"]; edge_item -> point [label="to → 1"];
point -> frame [label="1 : 0..1"];
''',
    }
    graphs.update(additional_graphs())
    for name, graph in graphs.items():
        source = DIAGRAMS / (name + '.dot')
        source.write_text(
            'digraph G {\ngraph [bgcolor=white,pad=.17,nodesep=.28,ranksep=.42,fontname="DejaVu Sans"];\n'
            'node [shape=box,style="rounded,filled",fillcolor="#eaf2f8",color="#547797",fontname="DejaVu Sans",fontsize=12];\n'
            'edge [fontname="DejaVu Sans",fontsize=10,color="#294864"];\n' + graph + '}\n',
            encoding='utf-8')
        for extension in ('svg', 'png'):
            subprocess.run(['dot', '-Gdpi=175', '-T'+extension, str(source), '-o',
                            str(DIAGRAMS / f'{name}.{extension}')], check=True)
    source = DIAGRAMS / '05-tuan-tu.svg'
    source.write_text(sequence(), encoding='utf-8')
    import cairosvg
    cairosvg.svg2png(url=str(source), write_to=str(DIAGRAMS / '05-tuan-tu.png'), scale=1.4)


def field(paragraph, instruction, cached=None):
    start = OxmlElement('w:fldChar')
    start.set(qn('w:fldCharType'), 'begin')
    paragraph.add_run()._r.append(start)
    code = OxmlElement('w:instrText')
    code.set(qn('xml:space'), 'preserve')
    code.text = ' ' + instruction + ' '
    paragraph.add_run()._r.append(code)
    sep = OxmlElement('w:fldChar')
    sep.set(qn('w:fldCharType'), 'separate')
    paragraph.add_run()._r.append(sep)
    if cached is not None:
        paragraph.add_run(cached)
        end_field(paragraph)


def end_field(paragraph):
    end = OxmlElement('w:fldChar')
    end.set(qn('w:fldCharType'), 'end')
    paragraph.add_run()._r.append(end)


def replace_text(paragraph, value):
    runs = [node for node in paragraph.iter(qn('w:t')) if (node.text or '').strip()]
    runs[0].text = value
    for node in runs[1:]:
        node.text = ''


def generate(template, pages):
    doc = Document(template)
    # Keep cover content, image, drawing, style and theme from the original package.
    body = doc._element.body
    original = list(body)
    academic_section = next(
        node for node in body.iter(qn('w:sectPr'))
        if node.find(qn('w:pgSz')).get(qn('w:w')) == '11907'
        and node.find(qn('w:pgMar')).get(qn('w:left')) == '1701')
    academic_section = deepcopy(academic_section)
    for node in original[18:]:
        if node.tag != qn('w:sectPr'):
            body.remove(node)
    for node in list(body.sectPr):
        body.sectPr.remove(node)
    # Use the template's A4 academic geometry, including its 3 cm left margin.
    for tag in ('pgSz', 'pgMar'):
        body.sectPr.append(deepcopy(academic_section.find(qn('w:'+tag))))
    replace_text(body[3], '────────────')
    replace_text(body[10], TITLE)
    props = body[10].find(qn('w:pPr'))
    ind = props.find(qn('w:ind'))
    if ind is not None:
        props.remove(ind)
    for row in doc.tables[0].rows:
        replace_text(row.cells[-1].paragraphs[0]._p, '[CẦN BỔ SUNG]')
    replace_text(body[17], 'Đà Nẵng, [CẦN BỔ SUNG]')
    doc.sections[0].footer.paragraphs[0].clear()
    section = doc.add_section(WD_SECTION.NEW_PAGE)
    section.footer.is_linked_to_previous = False
    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.paragraph_format.first_line_indent = Pt(0)
    field(footer, 'PAGE', '2')
    doc.core_properties.title = TITLE
    doc.core_properties.author = ''
    doc.core_properties.last_modified_by = ''
    doc.core_properties.subject = 'Báo cáo đồ án cơ sở 3'
    doc.core_properties.keywords = 'Whisplay, Raspberry Pi, hội thoại, điều hướng'
    doc.core_properties.comments = ''
    # Discard unused template relationships, including previous project pictures.
    used = {value for node in doc._element.iter() for key, value in node.attrib.items()
            if key.startswith('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}')}
    for rid, relation in list(doc.part.rels.items()):
        if rid not in used and relation.reltype.rsplit('/', 1)[-1] in {
            'image', 'hyperlink', 'header', 'footer', 'customXml', 'comments', 'footnotes', 'endnotes'
        }:
            del doc.part.rels[rid]
    for style in ('Heading 1', 'Heading 2', 'Heading 3', 'Caption', 'toc 1', 'toc 2'):
        style_object = doc.styles[style]
        style_object.paragraph_format.left_indent = Pt(0)
        style_object.paragraph_format.first_line_indent = Pt(0)
    doc.styles['Caption'].font.name = 'Times New Roman'
    update = OxmlElement('w:updateFields')
    update.set(qn('w:val'), 'true')
    doc.settings.element.append(update)
    lines = expanded_lines()
    numbered_figures, numbered_tables, headings = [], [], []
    for line in lines:
        parts = line.split('|')
        key = parts[0]
        if key in ('F', 'P'):
            title = parts[2] if key == 'F' else parts[1]
            numbered_figures.append(f'Hình {len(numbered_figures)+1}. {title}')
        if key in ('T', 'U'):
            title = parts[1] if key == 'T' else f'Đặc tả {parts[1]} – {parts[2]}'
            numbered_tables.append(f'Bảng {len(numbered_tables)+1}. {title}')
        if key == 'H1' or (key == 'H2' and re.match(r'\d+\.', parts[1])):
            headings.append((key, parts[1]))

    def front(title, new_page=True):
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.page_break_before = new_page
        paragraph.paragraph_format.keep_with_next = True
        paragraph.paragraph_format.first_line_indent = Pt(0)
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = paragraph.add_run(title)
        run.bold = True
        run.font.size = Pt(16)

    def index(title, instruction, entries, new_page=True):
        front(title, new_page)
        for i, (level, label) in enumerate(entries):
            p = doc.add_paragraph(style='toc 2')
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(3)
            p.paragraph_format.line_spacing = 1
            p.paragraph_format.left_indent = Cm(.35 if level == 'H2' else 0)
            p.paragraph_format.tab_stops.add_tab_stop(Cm(15.85), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
            if i == 0:
                field(p, instruction)
            p.add_run(label).bold = level == 'H1'
            p.add_run('\t' + str(pages.get(label, '–')))
            if i == len(entries)-1:
                end_field(p)

    def caption(label, title, i):
        p = doc.add_paragraph(style='Caption')
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.add_run(label + ' ')
        field(p, 'SEQ ' + label + r' \* ARABIC', str(i))
        p.add_run('. ' + title)
        return p

    def table(rows):
        t = doc.add_table(rows=0, cols=len(rows[0]))
        t.style = 'Table Grid'
        t.autofit = False
        widths = {2: [4.1, 11.9], 3: [1.6, 11, 3.4],
                  4: [1.35, 6.25, 5.6, 2.8]}[len(rows[0])]
        for column, width in zip(t.columns, widths):
            column.width = Cm(width)
        for i, values in enumerate(rows):
            row = t.add_row()
            props = row._tr.get_or_add_trPr()
            props.append(OxmlElement('w:cantSplit'))
            if i == 0:
                props.append(OxmlElement('w:tblHeader'))
            for j, (cell, value) in enumerate(zip(row.cells, values)):
                cell.width = Cm(widths[j])
                if i == 0:
                    shade = OxmlElement('w:shd')
                    shade.set(qn('w:fill'), 'EAF0F7')
                    cell._tc.get_or_add_tcPr().append(shade)
                p = cell.paragraphs[0]
                p.paragraph_format.first_line_indent = Pt(0)
                p.paragraph_format.space_before = Pt(3)
                p.paragraph_format.space_after = Pt(3)
                p.paragraph_format.line_spacing = 1.12
                run = p.add_run(value.replace('\u2028', '\n'))
                run.font.size = Pt(11)
                run.bold = i == 0

    def steps(text):
        return '\n'.join(f'{i}. {item.strip().rstrip(".")}.'
                         for i, item in enumerate(text.rstrip('.').split(';'), 1))

    fig_no = tbl_no = uc_no = 0
    cursor = 0
    while cursor < len(lines):
        line = lines[cursor]
        cursor += 1
        k, *a = line.split('|')
        if k == '@thanks':
            front('LỜI CẢM ƠN', False)
        elif k == '@review':
            front('NHẬN XÉT CỦA GIẢNG VIÊN HƯỚNG DẪN')
        elif k == '@intro':
            front('MỞ ĐẦU')
        elif k == '@indexes':
            index('MỤC LỤC', r'TOC \o "1-2" \h \z', headings)
            index('DANH MỤC HÌNH ẢNH', r'TOC \h \c "Hình"', [('', x) for x in numbered_figures])
            index('DANH MỤC BẢNG BIỂU', r'TOC \h \c "Bảng"', [('', x) for x in numbered_tables])
        elif k in ('H1', 'H2', 'H3'):
            p = doc.add_paragraph(a[0], style='Heading '+k[-1])
            p.paragraph_format.keep_with_next = True
            if k == 'H1':
                p.paragraph_format.page_break_before = True
            elif a[0].startswith(('2.4. ', '3.4. ', '3.8. ')):
                p.paragraph_format.page_break_before = True
            elif a[0].startswith(('3.8.2.', '3.8.3.', '3.8.4.', '3.8.5.')):
                p.paragraph_format.page_break_before = True
            elif a[0].startswith('2.4.') and not a[0].startswith('2.4.1. ') and k == 'H3':
                p.paragraph_format.page_break_before = True
            elif not re.match(r'\d+\.', a[0]):
                # The front matter mirrors the template without entering the chapter TOC.
                p.style = doc.styles['Normal']
                p.paragraph_format.first_line_indent = Pt(0)
                p.runs[0].bold = True
        elif k == 'D':
            p = doc.add_paragraph(a[0], style='Heading 3')
            p.paragraph_format.page_break_before = not (
                cursor > 1 and lines[cursor-2].startswith('H3|3.8.'))
            p.paragraph_format.keep_with_next = True
        elif k == 'F':
            fig_no += 1
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.first_line_indent = Pt(0)
            p.paragraph_format.keep_with_next = True
            pic = p.add_run().add_picture(str(DIAGRAMS / (a[0]+'.png')), width=Cm(15.5))
            max_height = Cm(float(a[3]) if len(a) > 3 else 11.2)
            if pic.height > max_height:
                pic.width = round(pic.width * max_height/pic.height)
                pic.height = max_height
            caption('Hình', a[1], fig_no).paragraph_format.keep_with_next = True
            doc.add_paragraph(a[2])
        elif k == 'P':
            fig_no += 1
            p = doc.add_paragraph('[CẦN BỔ SUNG] Chèn ảnh chụp thực tế tại đây.')
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.keep_with_next = True
            p.paragraph_format.first_line_indent = Pt(0)
            caption('Hình', a[0], fig_no)
        elif k == 'T':
            tbl_no += 1
            caption('Bảng', a[0], tbl_no).paragraph_format.keep_with_next = True
            rows = []
            while lines[cursor] != '@':
                rows.append(lines[cursor].split('|'))
                cursor += 1
            cursor += 1
            table(rows)
        elif k == 'U':
            tbl_no += 1
            uc_no += 1
            p = doc.add_paragraph(f'3.4.{uc_no}. {a[1]}', style='Heading 3')
            p.paragraph_format.page_break_before = uc_no > 1
            caption('Bảng', f'Đặc tả {a[0]} – {a[1]}', tbl_no).paragraph_format.keep_with_next = True
            labels = ['Mã Use Case', 'Tên', 'Mô tả', 'Tác nhân', 'Kích hoạt', 'Tiền điều kiện',
                      'Hậu điều kiện', 'Luồng chính', 'Luồng thay thế', 'Luồng ngoại lệ']
            values = a[:7] + [steps(x) for x in a[7:]]
            table([['Thuộc tính', 'Nội dung'], *zip(labels, values)])
        elif line:
            doc.add_paragraph(line)
    doc.save(ROOT / FILE)


if __name__ == '__main__':
    template = Path(sys.argv[1])
    pages = {}
    if len(sys.argv) > 2:
        body_started = False
        for page, content in enumerate(Path(sys.argv[2]).read_text().split('\f'), 1):
            body_started = body_started or any(
                line.strip() == 'Chương 1. Tổng quan về đề tài' for line in content.splitlines())
            if not body_started:
                continue
            for line in content.splitlines():
                normalized = ' '.join(line.split())
                if normalized:
                    pages.setdefault(normalized, page)
    if len(sys.argv) == 2:
        create_diagrams()
    generate(template, pages)
