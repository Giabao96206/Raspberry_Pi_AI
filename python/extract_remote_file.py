#!/usr/bin/env python3
"""Bounded text/DOCX extraction; input is JSON over stdin, never a file command."""
import base64
import io
import json
import sys
import zipfile
import xml.etree.ElementTree as ET

payload = json.loads(sys.stdin.read(1500000))
data = base64.b64decode(payload['data'], validate=True)
if len(data) > 1048576:
    raise ValueError('File exceeds 1 MiB')
if payload.get('extension') == '.docx':
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        info = archive.getinfo('word/document.xml')
        if info.file_size > 2 * 1048576:
            raise ValueError('DOCX expanded XML exceeds limit')
        xml = archive.read(info)
        if b'<!DOCTYPE' in xml.upper() or b'<!ENTITY' in xml.upper():
            raise ValueError('XML declarations are not allowed')
        tree = ET.fromstring(xml)
        text = '\n'.join(''.join(p.itertext()) for p in tree.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p'))
else:
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        text = data.decode('utf-16')
    else:
        text = data.decode('utf-8-sig')
    if '\x00' in text:
        raise ValueError('Binary content is not readable text')
print(json.dumps({'text': text[:24000], 'truncated': len(text) > 24000}, ensure_ascii=False))
