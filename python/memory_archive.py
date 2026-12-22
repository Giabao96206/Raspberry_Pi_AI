"""Durable, full-text personal conversation archive. JSON stdin/stdout only."""
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import unicodedata
import uuid
from datetime import datetime, timezone, timedelta


def now():
    return datetime.now(timezone.utc).isoformat()


def fold(text):
    return ''.join(c for c in unicodedata.normalize('NFD', text.lower())
                   if unicodedata.category(c) != 'Mn').replace('đ', 'd')


def connect(directory):
    root = Path(directory).resolve()
    config = json.loads((root / 'archive.json').read_text())
    mount = config.get('mount')
    if mount and not Path(mount).is_mount():
        raise RuntimeError('USB memory archive is not mounted')
    if not (root / 'memory.sqlite3').is_file():
        raise RuntimeError('Archive not initialized')
    db = sqlite3.connect(root / 'memory.sqlite3', timeout=10)
    db.row_factory = sqlite3.Row
    db.create_function('fold',1,fold,deterministic=True)
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA synchronous=FULL')
    db.execute('PRAGMA journal_mode=DELETE')
    db.execute('PRAGMA secure_delete=ON')
    schema(db)
    return db


def schema(db):
    db.executescript('''
    CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,started TEXT NOT NULL,updated TEXT NOT NULL,
      title TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',summary_kind TEXT NOT NULL DEFAULT 'extractive',
      revision INTEGER NOT NULL DEFAULT 0,analyzed_revision INTEGER NOT NULL DEFAULT 0,analyzed_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      at TEXT NOT NULL,user TEXT NOT NULL,assistant TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'complete',speaker TEXT NOT NULL DEFAULT 'owner');
    CREATE INDEX IF NOT EXISTS turns_date ON turns(at);
    CREATE INDEX IF NOT EXISTS turns_conversation ON turns(conversation_id,at);
    CREATE VIRTUAL TABLE IF NOT EXISTS turn_search USING fts5(id UNINDEXED,body,tokenize='unicode61 remove_diacritics 2');
    CREATE TABLE IF NOT EXISTS facts(id TEXT PRIMARY KEY,key TEXT NOT NULL,content TEXT NOT NULL,kind TEXT NOT NULL,
      source_turn TEXT REFERENCES turns(id) ON DELETE CASCADE,evidence TEXT NOT NULL DEFAULT '',valid_from TEXT NOT NULL,
      valid_to TEXT,confidence REAL NOT NULL DEFAULT 1,edited INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS facts_current ON facts(key,valid_to);
    CREATE TABLE IF NOT EXISTS blocked_facts(key TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS imported(source TEXT PRIMARY KEY);
    ''')


def indexed(db, turn_id, user, assistant):
    db.execute('DELETE FROM turn_search WHERE id=?', (turn_id,))
    db.execute('INSERT INTO turn_search VALUES (?,?)', (turn_id, fold(user+' '+assistant)))


def put_fact(db, key, content, kind='profile', source=None, evidence='', confidence=1, edited=False, explicit=False):
    if db.execute('SELECT 1 FROM blocked_facts WHERE key=?', (key,)).fetchone() and not edited:
        return
    old = db.execute('SELECT * FROM facts WHERE key=? AND valid_to IS NULL ORDER BY valid_from DESC LIMIT 1', (key,)).fetchone()
    if old and (old['content'] == content or (old['edited'] and not edited and not explicit)):
        return
    at = now()
    if source:
        source_row=db.execute('SELECT at FROM turns WHERE id=?',(source,)).fetchone()
        if not source_row:return
        if not edited:at=source_row[0]
        if old and not edited and at < old['valid_from']:return
    db.execute('UPDATE facts SET valid_to=? WHERE key=? AND valid_to IS NULL', (at, key))
    db.execute('INSERT INTO facts VALUES (?,?,?,?,?,?,?,?,?,?)',
               (str(uuid.uuid4()), key, content, kind, source, evidence, at, None, confidence, int(edited)))
    if edited:
        db.execute('DELETE FROM blocked_facts WHERE key=?', (key,))


def update_summary(db, cid):
    rows = db.execute('SELECT user,assistant FROM turns WHERE conversation_id=? ORDER BY at', (cid,)).fetchall()
    # Deterministic offline fallback. The complete text always remains in turns.
    pieces = []
    for r in rows:
        for label in ('user', 'assistant'):
            sentence = re.split(r'(?<=[.!?])\s+|\n', r[label].strip())[0]
            if sentence:
                pieces.append(('Bạn: ' if label == 'user' else 'Bot: ') + sentence[:240])
    db.execute("UPDATE conversations SET summary=CASE WHEN summary_kind='ai' THEN summary ELSE ? END,revision=revision+1,updated=coalesce((SELECT max(at) FROM turns WHERE conversation_id=?),updated) WHERE id=?",
               ('\n'.join(pieces[-24:]), cid, cid))


def save(db, r):
    tid = r.get('id') or str(uuid.uuid4())
    user, assistant = r.get('user', ''), r.get('assistant', '')
    if not isinstance(user, str) or not isinstance(assistant, str):
        raise ValueError('Invalid conversation text')
    at = r.get('at') or now()
    stamp=datetime.fromisoformat(at.replace('Z', '+00:00'))
    if stamp.tzinfo is None:stamp=stamp.replace(tzinfo=timezone.utc)
    at=stamp.astimezone(timezone.utc).isoformat()
    existing = db.execute('SELECT conversation_id FROM turns WHERE id=?', (tid,)).fetchone()
    cid = existing[0] if existing else r.get('conversation_id')
    if not cid:
        latest = db.execute('SELECT id,updated FROM conversations ORDER BY updated DESC LIMIT 1').fetchone()
        if latest and timedelta(0) <= datetime.fromisoformat(at) - datetime.fromisoformat(latest['updated']) < timedelta(minutes=30):
            cid = latest['id']
        else:
            cid = str(uuid.uuid4())
    db.execute('INSERT OR IGNORE INTO conversations(id,started,updated,title) VALUES (?,?,?,?)', (cid, at, at, user[:100] or 'Hội thoại'))
    db.execute('''INSERT INTO turns VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      user=excluded.user,assistant=excluded.assistant,status=excluded.status''',
               (tid,cid,at,user,assistant,r.get('status','complete'),r.get('speaker','owner')))
    indexed(db,tid,user,assistant)
    update_summary(db,cid)
    return {'id':tid,'conversation_id':cid}


def search(db,r):
    tokens = r.get('tokens') or re.findall(r'[a-z0-9]+', fold(r.get('query','')))
    tokens = [t for t in tokens if isinstance(t,str) and re.fullmatch('[a-z0-9]+',t)][:24]
    limit = min(50,max(1,int(r.get('limit',r.get('searchLimit',8)))))
    where,args = [],[]
    for key,op in (('from','>='),('to','<=')):
        if r.get(key):
            datetime.strptime(r[key],'%Y-%m-%d')
            where.append(f'substr(t.at,1,10){op}?'); args.append(r[key])
    if r.get('conversation_id'):
        where.append('t.conversation_id=?');args.append(r['conversation_id'])
    clause = (' WHERE '+' AND '.join(where)) if where else ''
    if tokens:
        where.insert(0,'turn_search MATCH ?');args.insert(0,' OR '.join('"'+t+'"' for t in tokens))
        sql='SELECT t.*,bm25(turn_search) AS rank FROM turn_search JOIN turns t ON t.id=turn_search.id WHERE '+' AND '.join(where)+' ORDER BY rank,t.at DESC LIMIT ?'
    else:
        sql='SELECT t.* FROM turns t'+clause+' ORDER BY t.at DESC LIMIT ?'
    rows=db.execute(sql,(*args,limit)).fetchall()
    return [dict(id=x['id'],conversation_id=x['conversation_id'],date=x['at'],user=x['user'][:800],assistant=x['assistant'][:1000],status=x['status'],unattributed=x['speaker']!='owner') for x in rows]


def handle(db,r):
    action=r.get('action','recall')
    if action=='save':
        result=save(db,r)
    elif action=='recover':
        ids=[x[0] for x in db.execute("SELECT DISTINCT conversation_id FROM turns WHERE status='streaming'")]
        db.execute("UPDATE turns SET status='interrupted' WHERE status='streaming'")
        for cid in ids:update_summary(db,cid)
        result={'recovered':len(ids)}
    elif action=='stats':
        result={name:db.execute('SELECT count(*) FROM '+name).fetchone()[0] for name in ('conversations','turns','facts')}
        result['oldest']=db.execute('SELECT min(at) FROM turns').fetchone()[0]
    elif action=='conversations':
        if r.get('query') or r.get('from') or r.get('to'):
            result={'results':search(db,{**r,'limit':50})}
        else:
            rows=db.execute('SELECT *, (SELECT count(*) FROM turns WHERE conversation_id=c.id) AS turns FROM conversations c ORDER BY updated DESC LIMIT 30 OFFSET ?', (max(0,int(r.get('offset',0))),)).fetchall()
            result={'conversations':[dict(x) for x in rows]}
    elif action=='chat':
        cid = r.get('conversation_id')
        c = db.execute('SELECT id,title,started,updated FROM conversations WHERE id=?', (cid,)).fetchone() if cid else db.execute('SELECT id,title,started,updated FROM conversations ORDER BY updated DESC LIMIT 1').fetchone()
        if not c:
            result = {'conversation':None,'turns':[],'has_more':False}
        else:
            args = [c['id']]; where = 'conversation_id=?'
            if r.get('before'):
                cursor = db.execute('SELECT at,id FROM turns WHERE id=? AND conversation_id=?', (r['before'],c['id'])).fetchone()
                if cursor:
                    where += ' AND (at<? OR (at=? AND id<?))'; args += [cursor['at'],cursor['at'],cursor['id']]
            rows = list(db.execute('SELECT id,at,status,speaker,substr(user,1,12000) AS user,substr(assistant,1,12000) AS assistant,length(user) AS user_length,length(assistant) AS assistant_length FROM turns WHERE '+where+' ORDER BY at DESC,id DESC LIMIT 21', args))
            result = {'conversation':dict(c),'turns':[dict(x) for x in reversed(rows[:20])],'has_more':len(rows)>20}
    elif action=='conversation':
        c=db.execute('SELECT * FROM conversations WHERE id=?',(r['id'],)).fetchone()
        if not c: raise ValueError('Conversation not found')
        result={'conversation':dict(c),'turns':[dict(x) for x in db.execute('SELECT id,at,status,substr(user,1,200) AS user FROM turns WHERE conversation_id=? ORDER BY at LIMIT 50 OFFSET ?', (r['id'],max(0,int(r.get('offset',0)))))]}
    elif action=='turn':
        row=db.execute('SELECT * FROM turns WHERE id=?',(r['id'],)).fetchone()
        if not row: raise ValueError('Turn not found')
        offset=max(0,int(r.get('offset',0))); size=min(12000,max(1,int(r.get('size',8000))))
        result={**dict(row),'user':row['user'][offset:offset+size],'assistant':row['assistant'][offset:offset+size],
                'user_length':len(row['user']),'assistant_length':len(row['assistant']),'next_offset':offset+size if max(len(row['user']),len(row['assistant']))>offset+size else None}
    elif action=='facts':
        offset=max(0,int(r.get('offset',0)))
        rows=[dict(x) for x in db.execute('SELECT * FROM facts ORDER BY valid_from DESC,id LIMIT 200 OFFSET ?',(offset,))]
        result={'facts':rows,'next_offset':offset+200 if len(rows)==200 else None}
    elif action=='edit_fact':
        old=db.execute('SELECT * FROM facts WHERE id=?',(r['id'],)).fetchone()
        if not old: raise ValueError('Memory not found')
        content=r.get('content','').strip()
        if not content or len(content)>4000:raise ValueError('Invalid memory content')
        put_fact(db,old['key'],content,old['kind'],old['source_turn'],old['evidence'],1,True); result={'ok':True}
    elif action=='delete_fact':
        old=db.execute('SELECT key FROM facts WHERE id=?',(r['id'],)).fetchone()
        if old:
            db.execute('INSERT OR IGNORE INTO blocked_facts VALUES (?)',(old[0],))
            db.execute('DELETE FROM facts WHERE key=?',(old[0],))
        result={'ok':True}
    elif action=='delete_turn':
        old=db.execute('SELECT conversation_id FROM turns WHERE id=?',(r['id'],)).fetchone()
        db.execute('DELETE FROM turn_search WHERE id=?',(r['id'],))
        db.execute('DELETE FROM turns WHERE id=?',(r['id'],))
        if old:
            db.execute("UPDATE conversations SET summary='',summary_kind='extractive',analyzed_count=0,analyzed_revision=0 WHERE id=?",(old[0],))
            update_summary(db,old[0])
            db.execute('DELETE FROM conversations WHERE id=? AND NOT EXISTS (SELECT 1 FROM turns WHERE conversation_id=?)',(old[0],old[0]))
        result={'ok':True}
    elif action=='delete_conversation':
        db.execute('DELETE FROM turn_search WHERE id IN (SELECT id FROM turns WHERE conversation_id=?)',(r['id'],))
        db.execute('DELETE FROM conversations WHERE id=?',(r['id'],));result={'ok':True}
    elif action=='edit_turn':
        old=db.execute('SELECT * FROM turns WHERE id=?',(r['id'],)).fetchone()
        if not old:raise ValueError('Turn not found')
        if not isinstance(r.get('user'),str) or not isinstance(r.get('assistant'),str):raise ValueError('Invalid text')
        db.execute('DELETE FROM facts WHERE source_turn=?',(r['id'],))
        db.execute("UPDATE conversations SET summary='',summary_kind='extractive',analyzed_count=0,analyzed_revision=0 WHERE id=?",(old['conversation_id'],))
        result=save(db,{**dict(old),**r,'action':'save'})
    elif action=='analysis_job':
        target=r.get('conversation_id')
        c=db.execute("SELECT * FROM conversations WHERE revision>analyzed_revision AND NOT EXISTS (SELECT 1 FROM turns WHERE conversation_id=conversations.id AND status='streaming')" + (' AND id=?' if target else '') + ' ORDER BY updated DESC LIMIT 1', (target,) if target else ()).fetchone()
        if not c:return {}
        rows=[dict(x) for x in db.execute('SELECT id,user,assistant,speaker,status FROM turns WHERE conversation_id=? ORDER BY at LIMIT 8 OFFSET ?',(c['id'],c['analyzed_count']))]
        result={'conversation':dict(c),'turns':rows,'facts':[dict(x) for x in db.execute('SELECT key,content FROM facts WHERE valid_to IS NULL LIMIT 100')]}
    elif action=='analyzed':
        c=db.execute('SELECT * FROM conversations WHERE id=?',(r['id'],)).fetchone()
        if not c or c['revision']!=r['revision'] or (r.get('offset') is not None and r['offset']!=c['analyzed_count']):return {'stale':True}
        data=r['analysis']; summary=data.get('summary','')
        if not isinstance(summary,str) or len(summary)>12000:raise ValueError('Invalid summary')
        for f in data.get('facts',[])[:30]:
            source=db.execute('SELECT user,speaker FROM turns WHERE id=? AND conversation_id=?',(f.get('source_turn'),r['id'])).fetchone()
            evidence=f.get('evidence','');key=f.get('key','');content=f.get('content','');kind=f.get('kind','profile')
            if not source or source['speaker']!='owner' or not isinstance(evidence,str) or len(evidence)<5 or fold(evidence) not in fold(source['user']):continue
            if not re.fullmatch('[a-z0-9:_-]{1,100}',key) or not isinstance(content,str) or len(content)>2000:continue
            if kind not in ('profile','preference','habit','personality','project','communication'):continue
            if re.search(r'mat khau|ma otp|api key|access token|ma pin|so the',fold(evidence+' '+content)):continue
            if not isinstance(f.get('confidence'),(float,int)) or f['confidence']<.85:continue
            put_fact(db,key,content,kind,f['source_turn'],evidence,f['confidence'])
        count=c['analyzed_count']+int(r.get('count',0))
        total=db.execute('SELECT count(*) FROM turns WHERE conversation_id=?',(r['id'],)).fetchone()[0]
        db.execute("UPDATE conversations SET summary=?,summary_kind='ai',analyzed_count=?,analyzed_revision=? WHERE id=?",(summary,count,r['revision'] if count>=total else c['analyzed_revision'],r['id']))
        result={'ok':True}
    else:
        result={}
    if action in ('save','recall'):
        for f in r.get('facts',[]):
            source=r.get('source_turn')
            row=db.execute('SELECT user,speaker FROM turns WHERE id=?',(source,)).fetchone() if source else None
            if source and (not row or row['speaker']!='owner'):continue
            put_fact(db,f['key'],f['content'],source=source,evidence=row['user'][:2400] if row else '',edited=bool(r.get('restore',False)),explicit=bool(source))
    if action=='recall':
        tokens=[t for t in r.get('tokens',[]) if isinstance(t,str)][:24]
        relevance=' + '.join(['CASE WHEN instr(fold(content),?)>0 THEN 1 ELSE 0 END' for _ in tokens]) or '0.0'
        sql="SELECT id,key,content,kind,valid_from FROM facts WHERE valid_to IS NULL ORDER BY CASE WHEN key IN ('name','job','address','configured-profile') THEN 2 WHEN kind='communication' THEN 1 ELSE 0 END DESC,("+relevance+") DESC,edited DESC,valid_from DESC LIMIT 200"
        facts=[dict(x) for x in db.execute(sql,tuple(tokens))]
        result={'facts':facts,'history':search(db,r) if r.get('search') else []}
    return result


def main():
    request=json.load(sys.stdin)
    db=connect(sys.argv[1])
    try:
        with db: result=handle(db,request)
        print(json.dumps(result,ensure_ascii=False))
    finally:db.close()

if __name__=='__main__':
    main()
