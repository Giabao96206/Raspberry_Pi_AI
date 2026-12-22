import io
import json
from pathlib import Path
import socket
import sys
import unittest
from unittest.mock import patch
import zipfile
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'python'))
from web_reader import Reader, public_url


class WebReaderTests(unittest.TestCase):
    def test_private_urls_and_redirect_targets_are_rejected(self):
        for url in ['file:///etc/passwd', 'http://user:pass@example.com/', 'http://example.com:8000/']:
            with self.assertRaises(ValueError): public_url(url)
        for address in ['127.0.0.1', '192.168.1.1', '::1', '169.254.169.254']:
            with patch('socket.getaddrinfo', return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', (address, 80))]):
                with self.assertRaises(ValueError): public_url('http://example.com/')

    def test_embedded_calendar_images_and_file_links_are_followed(self):
        pages = {
            'https://school.example/': ('text/html', '<html><title>School</title><nav><a href="/ke-hoach-nam">Kế hoạch năm</a></nav><a href="http://127.0.0.1/secret">Tết</a></html>'),
            'https://school.example/ke-hoach-nam': ('text/html', '<html><title>Kế hoạch 2026-2027</title><main><h1>K26</h1><img src="/k26.jpg"><a href="/rules.docx">File Tết</a></main></html>'),
            'https://school.example/k26.jpg': ('image/jpeg', b'fake-image'),
        }
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z: z.writestr('word/document.xml', '<document><p>Nghỉ Tết 2027</p></document>')
        pages['https://school.example/rules.docx'] = ('application/vnd.openxmlformats-officedocument.wordprocessingml.document', buf.getvalue())
        reader = Reader('lịch nghỉ Tết 2027', 8)
        def get(url):
            if url not in pages: raise ValueError('Blocked test URL')
            mime, content = pages[url]
            return url, mime, content.encode() if isinstance(content, str) else content
        reader.get = get
        reader.ocr = lambda data: 'Lịch K26: nghỉ Tết năm 2027'
        result = reader.research('https://school.example/')
        self.assertTrue(any(e['kind'].startswith('Image OCR') and e['parent_url'].endswith('/ke-hoach-nam') for e in result['evidence']))
        self.assertTrue(any('Office' in e['kind'] and 'Tết 2027' in e['text'] for e in result['evidence']))
        self.assertEqual(result['status'], 'completed')
        self.assertFalse(any('127.0.0.1' in p['url'] for p in result['visited']))
        self.assertIn('No match does not prove', result['warning'])

    def test_office_expansion_is_bounded_and_unknown_files_are_not_executed(self):
        reader = Reader()
        with self.assertRaises(ValueError): reader.document('https://x.example/a.exe', 'application/octet-stream', b'code')
        self.assertEqual(reader.document('https://x.example/a.txt', 'text/plain', 'nghỉ Tết'.encode())[1], 'nghỉ Tết')
        with self.assertRaises(ValueError): reader.max_pages = 2; public_url('javascript:alert(1)')

    def test_real_pdf_text_extraction(self):
        import shutil
        if not shutil.which('pdftotext'): self.skipTest('poppler unavailable')
        stream = b'BT /F1 12 Tf 40 180 Td (Official Tet schedule 2027) Tj ET'
        objects = [b'<< /Type /Catalog /Pages 2 0 R >>',
                   b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
                   b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 250] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
                   b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
                   b'<< /Length ' + str(len(stream)).encode() + b' >>\nstream\n' + stream + b'\nendstream']
        data = b'%PDF-1.4\n'; offsets = [0]
        for index, obj in enumerate(objects, 1):
            offsets.append(len(data)); data += str(index).encode() + b' 0 obj\n' + obj + b'\nendobj\n'
        xref = len(data)
        data += b'xref\n0 6\n0000000000 65535 f \n' + b''.join(f'{p:010} 00000 n \n'.encode() for p in offsets[1:])
        data += b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + str(xref).encode() + b'\n%%EOF'
        kind, text = Reader().document('https://school.example/schedule.pdf', 'application/pdf', data)
        self.assertIn('PDF', kind); self.assertIn('Official Tet schedule 2027', text)

    def test_zip_expansion_limit(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('word/document.xml', b'x' * (25 * 1024 * 1024))
        with self.assertRaisesRegex(ValueError, 'expands'):
            Reader().document('https://school.example/a.docx', 'application/zip', buf.getvalue())

    def test_failed_requests_count_toward_page_budget(self):
        reader = Reader('Tết', 2)
        def read(url):
            if url.endswith('example/'):
                return {'url': url, 'title': 'School', 'kind': 'HTML', 'text': '', 'links': [
                    {'url': 'https://school.example/tet-one', 'text': 'Tết'},
                    {'url': 'https://school.example/tet-two', 'text': 'Tết'}]}
            raise ValueError('unavailable')
        reader.read = read
        result = reader.research('https://school.example/')
        self.assertEqual(len(result['errors']), 1)
        self.assertEqual(result['status'], 'partial')

    def test_page_budget_and_no_match_are_not_reported_as_absence(self):
        reader = Reader('Tết 2027', 1)
        reader.get = lambda url: (url, 'text/html', b'<html><title>School</title><a href="/thong-bao">Notices</a></html>')
        result = reader.research('https://school.example/')
        self.assertEqual(len(result['visited']), 1)
        self.assertEqual(result['status'], 'partial')
        self.assertGreater(result['remaining_links'], 0)


if __name__ == '__main__': unittest.main()
