"""Bounded public-site reader. Files are data; never execute website content."""
import io
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unicodedata
from urllib.parse import urljoin, urlsplit, parse_qs
import zipfile
import xml.etree.ElementTree as ET

import requests
from bs4 import BeautifulSoup

MAX_BYTES = 8 * 1024 * 1024
FILE_EXT = re.compile(r'\.(pdf|docx?|xlsx|txt|csv|png|jpe?g|webp)(?:$|\?)', re.I)


def fold(value):
    return ''.join(c for c in unicodedata.normalize('NFD', value.lower().replace('đ', 'd')) if unicodedata.category(c) != 'Mn')


def public_url(url):
    p = urlsplit(url)
    if p.scheme not in ('https', 'http') or not p.hostname or p.username or p.password:
        raise ValueError('Only public HTTP(S) URLs are allowed')
    if p.port not in (None, 80, 443):
        raise ValueError('Unsupported web port')
    addresses = socket.getaddrinfo(p.hostname, p.port or 443, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
        raise ValueError('Private/local network URLs are not allowed')
    return url


class Reader:
    def __init__(self, query='', max_pages=16, timeout=70):
        self.query = fold(query)
        self.terms = [t for t in re.findall(r'\w+', self.query) if len(t) > 2 and t not in {'lich', 'thong', 'bao', 'tim', 'kiem', 'cua', 'nam', 'cho'}]
        self.max_pages = max(1, min(30, int(max_pages)))
        self.deadline = time.monotonic() + timeout
        self.session = requests.Session()
        self.session.trust_env = False  # Never send .netrc credentials or browser cookies.
        self.session.headers['User-Agent'] = 'VIRA-PublicReader/1.0'
        self.visited, self.errors, self.evidence = [], [], []
        self.files = 0

    def remaining(self):
        left = self.deadline - time.monotonic()
        if left < 1:
            raise TimeoutError('Website reading time budget reached')
        return min(12, left)

    def get(self, url):
        for _ in range(5):
            public_url(url)
            with self.session.get(url, timeout=self.remaining(), stream=True, allow_redirects=False) as r:
                if r.is_redirect:
                    url = urljoin(url, r.headers['Location'])
                    continue
                r.raise_for_status()
                chunks, size = [], 0
                for chunk in r.iter_content(65536):
                    self.remaining()
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise ValueError('File exceeds 8 MiB limit')
                    chunks.append(chunk)
                return url, r.headers.get('Content-Type', '').lower(), b''.join(chunks)
        raise ValueError('Too many redirects')

    def score(self, value):
        value = fold(value)
        score = sum(3 for t in self.terms if t in value)
        if 'tet' in self.query:
            if re.search(r'\btet\b', value): score += 40
            if 'nguyen dan' in value or 'nguyen-dan' in value: score += 30
        if any(t in value for t in ['ke-hoach-nam', 'ke hoach nam', 'academic calendar']): score += 60
        if 'thong-bao' in value or 'thong bao' in value: score += 4
        if 'hoc-phi' in value or 'hoc phi' in value: score -= 12
        return score

    def excerpt(self, text, limit=2400):
        text = re.sub(r'[ \t]+', ' ', text).strip()
        if len(text) <= limit:
            return text
        normalized = fold(text)
        # Include matching lines and adjacent context, rather than only page headers.
        positions = [m.start() for t in self.terms for m in re.finditer(re.escape(t), normalized)][:16]
        pieces = [text[:350]]
        for pos in sorted(positions):
            part = text[max(0, pos - 250):pos + 650]
            if part not in '\n'.join(pieces): pieces.append(part)
        return '\n[…]\n'.join(pieces)[:limit] + '\n[Excerpt; open this source with read_web_document for more text.]'

    def calendar_regions(self, image, binary, env, folder):
        """Read tall merged table cells and the headers aligned above them."""
        import cv2
        import numpy as np
        from PIL import Image
        gray = np.array(image.convert('L'))
        ink = cv2.threshold(gray, 175, 255, cv2.THRESH_BINARY_INV)[1]
        h, w = gray.shape
        vertical = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(30, h // 25))))
        horizontal = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, w // 25), 1)))
        grid = cv2.dilate(cv2.bitwise_or(vertical, horizontal), np.ones((3, 3), np.uint8))
        contours, _ = cv2.findContours(grid, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
        boxes = []
        for contour in contours:
            x, y, bw, bh = cv2.boundingRect(contour)
            if bh > h * .18 and w * .012 < bw < w * .15 and bh > bw * 3:
                if not any(abs(x-a) < 8 and abs(y-b) < 8 for a,b,_,_ in boxes): boxes.append((x,y,bw,bh))
        boxes.sort(key=lambda b: -b[2]*b[3])
        def recognize(array, name, psm=6):
            if array.size == 0: return ''
            file = Path(folder) / name
            im = Image.fromarray(array)
            im.resize((im.width * 2, im.height * 2)).save(file)
            self.remaining()
            proc = subprocess.run([binary, str(file), 'stdout', '-l', 'vie+eng', '--psm', str(psm)], capture_output=True, timeout=min(8, self.deadline-time.monotonic()), env=env)
            return proc.stdout.decode(errors='replace').strip() if proc.returncode == 0 else ''
        clean = gray.copy(); clean[grid > 0] = 255
        output = []
        for index, (x,y,bw,bh) in enumerate(boxes[:3]):
            label = recognize(clean[y+3:y+bh-3, x+3:x+bw-3], f'cell{index}.png')
            compact = ''.join(label.split())
            if not compact: continue
            headers = recognize(clean[max(0,y-int(h*.085)):y, x:x+bw], f'head{index}.png')
            context = recognize(clean[max(0,y-int(h*.085)):y, max(0,x-bw):min(w,x+bw*3)], f'context{index}.png')
            output.append({'label': label, 'joined_vertical_label': compact,
                           'headers_above_same_columns': headers, 'wider_header_context': context,
                           'bbox': [x,y,bw,bh]})
        if not output: return ''
        title = recognize(gray[:int(h*.14), :], 'title.png', 6)
        return title + '\nMERGED TABLE REGIONS (partial OCR: title and tall merged cells only; other text/cells not read. Verify column alignment in the original image, not an official prose notice):\n' + json.dumps(output, ensure_ascii=False)

    def ocr(self, data):
        from PIL import Image, ImageOps
        binary = os.environ.get('WEB_OCR_BIN') or shutil.which('tesseract')
        if not binary: raise ValueError('OCR is unavailable for image/scanned attachment')
        image = Image.open(io.BytesIO(data))
        if image.width * image.height > 40_000_000: raise ValueError('Image exceeds pixel limit')
        image = ImageOps.exif_transpose(image).convert('RGB')
        if image.width > 2400:
            image = image.resize((2400, round(image.height * 2400 / image.width)))
        if image.width < 1800:
            image = image.resize((1800, round(image.height * 1800 / image.width)))
        temp_root = os.environ.get('WEB_READER_TMP_DIR') or '/dev/shm'
        if not Path(temp_root).is_dir(): raise ValueError('Reader temporary directory is unavailable; check mounted USB')
        with tempfile.TemporaryDirectory(prefix='vira-ocr-', dir=temp_root) as folder:
            file = Path(folder) / 'image.png'
            image.save(file)
            env = {**os.environ, 'OMP_THREAD_LIMIT': '2'}
            if os.environ.get('WEB_OCR_DATA'): env['TESSDATA_PREFIX'] = os.environ['WEB_OCR_DATA']
            regions = self.calendar_regions(image, binary, env, folder)
            if regions: return regions
            proc = subprocess.run([binary, str(file), 'stdout', '-l', 'vie+eng', '--psm', '11'], capture_output=True, timeout=min(35, self.deadline - time.monotonic()), env=env)
            if proc.returncode: raise ValueError('OCR failed: ' + proc.stderr.decode(errors='replace')[-180:])
            return proc.stdout.decode(errors='replace')[:100000]

    def document(self, url, mime, data):
        suffix = Path(urlsplit(url).path).suffix.lower()
        if data.startswith(b'%PDF'):
            root = os.environ.get('WEB_READER_TMP_DIR') or '/dev/shm'
            if not Path(root).is_dir(): raise ValueError('Reader temporary directory unavailable; check mounted USB')
            with tempfile.TemporaryDirectory(prefix='vira-pdf-', dir=root) as folder:
                file = Path(folder) / 'source.pdf'; file.write_bytes(data)
                out = subprocess.run(['pdftotext', '-f', '1', '-l', '30', '-layout', str(file), '-'], capture_output=True, timeout=self.remaining())
                if out.returncode: raise ValueError('PDF text extraction failed')
                text = out.stdout.decode(errors='replace')[:150000]
                if len(text.strip()) < 3:
                    if not shutil.which('pdftoppm'): raise ValueError('Scanned PDF needs pdftoppm plus OCR; not verified')
                    pages = Path(folder) / 'page'
                    subprocess.run(['pdftoppm', '-f', '1', '-l', '2', '-scale-to', '2000', '-jpeg', str(file), str(pages)], check=True, capture_output=True, timeout=min(20, self.deadline-time.monotonic()))
                    text = 'SCANNED PDF: OCR of first 2 pages only; remaining pages not read.\n' + '\n'.join(self.ocr(p.read_bytes()) for p in sorted(Path(folder).glob('page-*.jpg')))
                    return 'Scanned PDF OCR (first 2 pages only)', text
                return 'PDF text (first 30 pages at most)', text
        if suffix in ('.docx', '.xlsx') or 'officedocument' in mime:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                if sum(i.file_size for i in z.infolist()) > 24 * 1024 * 1024:
                    raise ValueError('Office document expands beyond limit')
                names = ['word/document.xml'] if 'word/document.xml' in z.namelist() else [n for n in z.namelist() if n == 'xl/sharedStrings.xml' or n.startswith('xl/worksheets/sheet') and n.endswith('.xml')][:8]
                text = '\n'.join(' '.join(ET.fromstring(z.read(n)).itertext()) for n in names)
                return 'Office document', text[:150000]
        if mime.startswith('image/') or suffix in ('.jpg', '.jpeg', '.png', '.webp'):
            return 'Image OCR (may contain recognition errors)', self.ocr(data)
        if suffix in ('.txt', '.csv') or mime.startswith('text/plain'):
            return 'Text', data.decode('utf-8', errors='replace')[:150000]
        raise ValueError('Unsupported attachment type; not read')

    def read(self, url, full=False):
        final, mime, data = self.get(url)
        if 'html' not in mime and not data.lstrip().lower().startswith((b'<!doctype html', b'<html')):
            kind, text = self.document(final, mime, data)
            return {'url': final, 'title': Path(urlsplit(final).path).name, 'kind': kind, 'text': text[:18000] if full else self.excerpt(text), 'links': []}
        soup = BeautifulSoup(data, 'html.parser')
        title = soup.title.get_text(' ', strip=True) if soup.title else final
        for tag in soup(['script', 'style', 'noscript']): tag.decompose()
        links = []
        for a in soup.select('a[href]'):
            href = urljoin(final, a.get('href', ''))
            text = a.get_text(' ', strip=True)
            if href.startswith(('https://', 'http://')) and '#' not in href:
                links.append({'url': href, 'text': text or Path(urlsplit(href).path).name})
        focus = soup.select_one('#content-body, .article-content, .content-detail, article, main') or soup
        for node in focus.select('iframe[src], embed[src], object[data], img[src]'):
            href = urljoin(final, node.get('src') or node.get('data'))
            p = urlsplit(href)
            if p.hostname in ('docs.google.com', 'drive.google.com') and parse_qs(p.query).get('url'):
                href = parse_qs(p.query)['url'][0]
            # Ignore decorative site images; images in the article are source material.
            if node.name == 'img' and focus is soup: continue
            links.append({'url': href, 'text': node.get('alt') or 'Embedded attachment', 'attachment': True})
        for a in links:
            if FILE_EXT.search(a['url']): a['attachment'] = True
        seen = set(); links = [a for a in links if not (a['url'] in seen or seen.add(a['url']))][:250]
        # Navigation links are needed to discover notice/calendar sections;
        # remove their repeated prose only after collecting link targets.
        for tag in focus(['nav', 'footer']): tag.decompose()
        text = focus.get_text('\n', strip=True)
        return {'url': final, 'title': title, 'kind': 'HTML', 'text': text[:18000] if full else self.excerpt(text), 'links': links}

    def research(self, url):
        origin = urlsplit(url).hostname
        queue = [(100, url, None)]
        seen = set()
        while queue and len(seen) < self.max_pages:
            queue.sort(key=lambda x: -x[0])
            score, target, parent = queue.pop(0)
            if target in seen: continue
            seen.add(target)
            try:
                self.remaining()
                page = self.read(target)
                page['parent_url'] = parent
                self.visited.append({'url': page['url'], 'title': page['title'], 'kind': page['kind']})
                if len(self.visited) == 1:
                    origin = urlsplit(page['url']).hostname
                if page['kind'] != 'HTML' or self.score(page['title'] + ' ' + page['text']) > 5:
                    self.evidence.append({k: v for k, v in page.items() if k != 'links'})
                for link in page['links']:
                    href = link['url']
                    if href in seen: continue
                    rank = self.score(link['text'] + ' ' + href)
                    if link.get('attachment'):
                        if self.files >= 8 or (score < 10 and rank < 8): continue
                        self.files += 1
                        queue.append((max(30, score - 1), href, page['url']))
                    elif urlsplit(href).hostname == origin and rank > 2:
                        queue.append((rank, href, page['url']))
            except Exception as error:
                self.errors.append({'url': target, 'error': str(error)[:250]})
                if isinstance(error, TimeoutError) or self.deadline - time.monotonic() < 1: break
        return {'status': 'partial' if self.errors or queue else 'completed', 'scope': url,
                'warning': 'Bounded reading, not an exhaustive crawl. No match does not prove no notice exists. Check year, student cohort and attachment context. OCR may misread dates or tables; verify the cited image before giving exact dates.',
                'visited': self.visited, 'evidence': self.evidence[:12], 'errors': self.errors,
                'remaining_links': len(queue)}


def main():
    params = json.load(sys.stdin)
    reader = Reader(str(params.get('query', ''))[:500], params.get('max_pages', 16))
    try:
        result = reader.research(params['url']) if params.get('mode') == 'research' else reader.read(params['url'], full=True)
        print(json.dumps(result, ensure_ascii=False))
    finally:
        reader.session.close()


if __name__ == '__main__':
    try: main()
    except Exception as error:
        print(json.dumps({'error': str(error)[:400]}, ensure_ascii=False))
        sys.exit(1)
