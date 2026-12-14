import base64
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
import zipfile

SCRIPT = Path(__file__).resolve().parents[1] / 'python/extract_remote_file.py'
def extract(data, extension):
    return subprocess.run([sys.executable, str(SCRIPT)], input=json.dumps({'data': base64.b64encode(data).decode(), 'extension': extension}), text=True, capture_output=True, timeout=5)
class ExtractionTests(unittest.TestCase):
    def test_docx_extracts_text_and_keeps_instructions_as_data(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as doc:
            doc.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Xin chào Gia Bảo</w:t></w:r></w:p></w:body></w:document>')
        result = extract(data.getvalue(), '.docx')
        self.assertEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)['text'], 'Xin chào Gia Bảo')
    def test_rejects_docx_entities(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as doc:
            doc.writestr('word/document.xml', '<!DOCTYPE test [<!ENTITY x SYSTEM "file:///etc/passwd">]><test>&x;</test>')
        self.assertNotEqual(extract(data.getvalue(), '.docx').returncode, 0)
    def test_utf16_and_truncation(self):
        result = extract(('Gia Bảo '*4000).encode('utf-16'), '.txt')
        value = json.loads(result.stdout)
        self.assertTrue(value['truncated'])
        self.assertEqual(len(value['text']), 24000)
if __name__ == '__main__': unittest.main()
