#!/usr/bin/env python3
"""Initialize USB archive and import existing data without removing originals."""
import argparse
from datetime import datetime, timezone
from dotenv import dotenv_values
import importlib.util
import json
from pathlib import Path
import re
import sqlite3
import sys
import uuid

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'python'))
from memory_archive import schema, save, put_fact


def main():
    p=argparse.ArgumentParser();p.add_argument('--directory',required=True);args=p.parse_args()
    target=Path(args.directory).expanduser().resolve()
    mounts=[]
    for line in Path('/proc/mounts').read_text().splitlines():
        f=line.split(); mount=Path(f[1].replace('\\040',' '))
        if f[0].startswith('/dev/') and str(mount).startswith(('/media/','/mnt/','/run/media/')):mounts.append(mount)
    mount=next((m for m in mounts if m==target or m in target.parents),None)
    if not mount or not mount.is_mount():p.error('Chọn thư mục trên USB đã mount; không ghi vào ổ gốc')
    target.mkdir(parents=True,exist_ok=True)
    config={'version':1,'mount':str(mount),'initialized':True}
    temp=target/'archive.json.tmp';temp.write_text(json.dumps(config));temp.replace(target/'archive.json')
    db=sqlite3.connect(target/'memory.sqlite3',timeout=10);db.row_factory=sqlite3.Row
    db.execute('PRAGMA synchronous=FULL');db.execute('PRAGMA journal_mode=DELETE');schema(db)
    legacy=ROOT/'data/memory/memory.sqlite3'
    with db:
        fixed=dotenv_values(ROOT/'.env').get('MEMORY_PROFILE_TEXT')
        if fixed and not db.execute("SELECT 1 FROM imported WHERE source='configured-profile'").fetchone():
            put_fact(db,'configured-profile',fixed,'profile',edited=True)
            db.execute("INSERT INTO imported VALUES ('configured-profile')")
        if legacy.exists() and not db.execute("SELECT 1 FROM imported WHERE source='legacy-sqlite'").fetchone():
            old=sqlite3.connect(legacy.resolve().as_uri()+'?mode=ro',uri=True);old.row_factory=sqlite3.Row
            for f in old.execute('SELECT key,content FROM facts'):put_fact(db,f['key'],f['content'])
            for table in ('exchanges','archive'):
                for row in old.execute('SELECT * FROM '+table+' ORDER BY at'):
                    at=row['at'] or datetime.now(timezone.utc).isoformat()
                    save(db,{'id':str(uuid.uuid5(uuid.NAMESPACE_URL,table+str(row['id']))),'conversation_id':'legacy-'+at[:10], 'at':at,'user':row['user'],'assistant':row['assistant'],'speaker':'unattributed' if table=='archive' else 'owner'})
            old.close();db.execute("INSERT INTO imported VALUES ('legacy-sqlite')")
        for file in sorted((ROOT/'data/chat_history').glob('*_chat_history_*.json')):
            source='json:'+file.name
            if db.execute('SELECT 1 FROM imported WHERE source=?',(source,)).fetchone():continue
            try:messages=json.loads(file.read_text())
            except (OSError,ValueError):continue
            at=datetime.fromtimestamp(file.stat().st_mtime,timezone.utc).isoformat();cid=str(uuid.uuid5(uuid.NAMESPACE_URL,source)); user=None; replies=[];seq=0
            def flush():
                nonlocal seq,user,replies
                if user is not None:
                    save(db,{'id':str(uuid.uuid5(uuid.NAMESPACE_URL,source+':'+str(seq))),'conversation_id':cid,'at':at,'user':user,'assistant':'\n'.join(replies),'speaker':'unattributed'})
                    seq+=1
                user=None;replies=[]
            if not isinstance(messages,list):continue
            for message in messages:
                if not isinstance(message,dict):continue
                content=message.get('content','')
                if not isinstance(content,str):content=json.dumps(content,ensure_ascii=False)
                if message.get('role')=='user':flush();user=content
                elif message.get('role')=='assistant' and content:replies.append(content)
            flush();db.execute('INSERT INTO imported VALUES (?)',(source,))
    print('Kho USB:',target)
    print('Kiểm tra SQLite:',db.execute('PRAGMA integrity_check').fetchone()[0])
    for table in ('conversations','turns','facts'):print(table,db.execute('SELECT count(*) FROM '+table).fetchone()[0])
    db.close()
    env=ROOT/'.env';text=env.read_text()
    for key,value in {'MEMORY_ENABLED':'true','MEMORY_AUTO_SAVE':'true','MEMORY_ARCHIVE_DIR':str(target),'MEMORY_AUTO_SUMMARY':'true'}.items():
        line=key+'='+value
        if re.search(r'^'+key+r'=',text,re.M):text=re.sub(r'^'+key+r'=.*$',lambda _:line,text,flags=re.M)
        else:text+='\n'+line+'\n'
    env.write_text(text)
    print('Đã cập nhật đường dẫn bộ nhớ; bản gốc được giữ nguyên.')

if __name__=='__main__':main()
