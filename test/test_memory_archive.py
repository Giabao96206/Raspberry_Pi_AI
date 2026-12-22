import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

WORKER=Path(__file__).resolve().parents[1]/'python/memory_archive.py'
spec=importlib.util.spec_from_file_location('memory_archive',WORKER)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
        (self.root/'archive.json').write_text(json.dumps({'initialized':True}))
        (self.root/'memory.sqlite3').touch(exist_ok=True)
        self.db=m.connect(self.root)
    def tearDown(self):
        self.db.close();self.temp.cleanup()
    def run_request(self,r):
        with self.db:return m.handle(self.db,r)
    def save(self,user='Tôi đang làm dự án VIRA',assistant='Chúng ta đã chọn Raspberry Pi.',**kw):
        return self.run_request({'action':'save','user':user,'assistant':assistant,**kw})
    def test_chat_timeline_pages_recent_turns_and_preserves_full_text_metadata(self):
        ids=[]
        for i in range(25):
            item=self.save(user=f'Question {i}', assistant='a'*13000, conversation_id='timeline-test', at=f'2026-12-21T12:{i:02d}:00+00:00')
            ids.append(item['id'])
        page=self.run_request({'action':'chat'})
        self.assertEqual([t['id'] for t in page['turns']],ids[5:])
        self.assertTrue(page['has_more'])
        self.assertEqual(len(page['turns'][0]['assistant']),12000)
        self.assertEqual(page['turns'][0]['assistant_length'],13000)
        older=self.run_request({'action':'chat','conversation_id':'timeline-test','before':ids[5]})
        self.assertEqual([t['id'] for t in older['turns']],ids[:5])
        self.assertFalse(older['has_more'])
        self.run_request({'action':'delete_turn','id':ids[-1]})
        self.assertNotIn(ids[-1],[t['id'] for t in self.run_request({'action':'chat'})['turns']])
        self.assertIsNone(self.run_request({'action':'chat','conversation_id':'missing'})['conversation'])

    def test_full_long_text_survives_process_restart_and_paginates(self):
        user='Nội dung tiếng Việt rất dài. '*3000;assistant='Đáp án không được cắt. '*4000
        item=self.save(user,assistant)
        self.db.close();self.db=m.connect(self.root)
        parts=[];offset=0
        while True:
            part=self.run_request({'action':'turn','id':item['id'],'offset':offset})
            parts.append(part);offset=part['next_offset']
            if offset is None:break
        self.assertEqual(''.join(x['user'] for x in parts),user)
        self.assertEqual(''.join(x['assistant'] for x in parts),assistant)
        self.assertEqual(self.db.execute('PRAGMA integrity_check').fetchone()[0],'ok')
    def test_years_old_vietnamese_search_date_filters_and_related_lookup(self):
        old=self.save('Mình làm dự án cánh tay robot thủy lực','Đã chọn động cơ',at='2019-02-03T09:00:00+00:00')
        self.save('Tôi thích uống trà','Mình nhớ rồi',at='2026-12-18T00:00:00+00:00')
        result=self.run_request({'search':True,'query':'canh tay robot','from':'2019-01-01','to':'2019-12-31'})
        self.assertEqual(result['history'][0]['id'],old['id'])
        self.assertEqual(self.run_request({'search':True,'query':'robot','from':'2020-01-01'})['history'],[])
    def test_profile_versions_corrections_tombstones_and_source_evidence(self):
        item=self.save('Tôi thích cà phê và đang làm robot','Bạn có tính cách hướng ngoại',at='2026-12-18T01:00:00+00:00')
        job=self.run_request({'action':'analysis_job'})
        def analyze(content,evidence='Tôi thích cà phê',**kw):
            return self.run_request({'action':'analyzed','id':item['conversation_id'],'revision':job['conversation']['revision'],'count':1,'analysis':{'summary':'Đang làm robot.','facts':[dict(key='preference:coffee',content=content,kind='preference',source_turn=item['id'],evidence=evidence,confidence=.95,**kw)]}})
        analyze('Thích cà phê')
        facts=self.run_request({'action':'facts'})['facts'];self.assertEqual(len(facts),1)
        self.run_request({'action':'edit_fact','id':facts[0]['id'],'content':'Không thích cà phê'})
        current=self.run_request({})['facts'];self.assertEqual(current[0]['content'],'Không thích cà phê')
        analyze('Thích cà phê');self.assertEqual(self.run_request({})['facts'][0]['content'],'Không thích cà phê')
        self.run_request({'action':'delete_fact','id':current[0]['id']});analyze('Thích cà phê')
        self.assertFalse(self.run_request({})['facts'])
        self.assertEqual(self.run_request({'action':'turn','id':item['id']})['user'],'Tôi thích cà phê và đang làm robot')
    def test_assistant_claims_and_guest_text_cannot_become_owner_facts(self):
        for speaker in ('owner','guest'):
            item=self.save('Tôi thích trà','Bạn là bác sĩ',speaker=speaker)
            job=self.run_request({'action':'analysis_job'})
            self.run_request({'action':'analyzed','id':item['conversation_id'],'revision':job['conversation']['revision'],'count':1,'analysis':{'summary':'Tóm tắt','facts':[{'key':'job','content':'Bác sĩ','kind':'profile','source_turn':item['id'],'evidence':'Bạn là bác sĩ','confidence':1}]}})
        self.assertFalse(self.run_request({})['facts'])
    def test_delete_conversation_removes_fts_sources_and_stale_analysis(self):
        item=self.save();job=self.run_request({'action':'analysis_job'})
        self.run_request({'action':'delete_conversation','id':item['conversation_id']})
        self.assertFalse(self.run_request({'search':True,'query':'VIRA'})['history'])
        self.assertEqual(self.run_request({'action':'analyzed','id':item['conversation_id'],'revision':job['conversation']['revision'],'analysis':{}}),{'stale':True})
    def test_private_turn_purge_and_edit_reindex(self):
        item=self.save('Nội dung cũ','Trả lời cũ',status='streaming')
        self.assertFalse(self.run_request({'action':'analysis_job'}))
        self.run_request({'action':'edit_turn','id':item['id'],'user':'Tôi làm dự án mới','assistant':'Nội dung mới'})
        self.assertTrue(self.run_request({'search':True,'query':'du an moi'})['history'])
        self.run_request({'action':'delete_turn','id':item['id']})
        self.assertFalse(self.run_request({'search':True,'query':'du an moi'})['history'])
    def test_missing_usb_never_creates_a_fallback_database(self):
        (self.root/'archive.json').write_text(json.dumps({'initialized':True,'mount':'/media/missing-test-device'}))
        with self.assertRaisesRegex(RuntimeError,'not mounted'):m.connect(self.root)
    def test_boot_recovery_unblocks_an_unfinished_stream_for_consolidation(self):
        item=self.save('Tôi thường bảo trì robot vào cuối tuần','Đang trả lời',status='streaming')
        self.assertFalse(self.run_request({'action':'analysis_job'}))
        self.assertEqual(self.run_request({'action':'recover'})['recovered'],1)
        self.assertEqual(self.run_request({'action':'turn','id':item['id']})['status'],'interrupted')
        self.assertTrue(self.run_request({'action':'analysis_job'})['turns'])
    def test_editing_asr_text_invalidates_its_personal_facts(self):
        item=self.save('Tôi tên là An','Chào An')
        self.run_request({'facts':[{'key':'name','content':'Tên: An'}],'source_turn':item['id']})
        self.assertEqual(self.run_request({})['facts'][0]['content'],'Tên: An')
        self.run_request({'action':'edit_turn','id':item['id'],'user':'Tôi tên là Bình','assistant':'Chào Bình'})
        self.assertFalse(self.run_request({})['facts'])
        self.assertTrue(self.run_request({'action':'analysis_job'}))
    def test_summary_batches_cover_entire_conversation_without_dropping_early_turns(self):
        for i in range(12):
            self.save(user=f'Dự án bước {i}',conversation_id='batch',at=f'2020-01-01T00:{i:02d}:00+00:00')
        ids=[]
        for _ in range(2):
            job=self.run_request({'action':'analysis_job'});ids.extend(t['id'] for t in job['turns'])
            self.run_request({'action':'analyzed','id':'batch','revision':job['conversation']['revision'],
                              'count':len(job['turns']),'analysis':{'summary':'Tóm tắt gộp các bước','facts':[]}})
        self.assertEqual(len(set(ids)),12)
        self.assertFalse(self.run_request({'action':'analysis_job'}))
    def test_large_profile_keeps_old_identity_and_versions_are_paginated(self):
        with self.db:
            m.put_fact(self.db,'name','Tên: Bình')
            for i in range(230):m.put_fact(self.db,'topic:'+str(i),'Sở thích '+str(i))
        self.assertTrue(any(f['key']=='name' for f in self.run_request({})['facts']))
        first=self.run_request({'action':'facts'});self.assertEqual(len(first['facts']),200)
        second=self.run_request({'action':'facts','offset':first['next_offset']})
        self.assertEqual(len(second['facts']),31);self.assertIsNone(second['next_offset'])
    def test_new_explicit_self_correction_can_update_a_manual_profile(self):
        first=self.save('Tôi tên là An','Chào An',at='2020-01-01T00:00:00+00:00')
        self.run_request({'facts':[{'key':'name','content':'Tên: An'}],'source_turn':first['id']})
        fact=self.run_request({})['facts'][0]
        self.run_request({'action':'edit_fact','id':fact['id'],'content':'Tên: Bình'})
        latest=self.save('Tôi đổi tên thành Cường','Chào Cường',at='2099-01-01T00:00:00+00:00')
        self.run_request({'facts':[{'key':'name','content':'Tên: Cường'}],'source_turn':latest['id']})
        self.assertEqual(self.run_request({})['facts'][0]['content'],'Tên: Cường')
    def test_uncommitted_write_is_rolled_back_after_abrupt_process_exit(self):
        item=self.save('Đã ghi bền vững','Câu trả lời')
        code="import sqlite3,os,sys;d=sqlite3.connect(sys.argv[1]);d.execute('UPDATE turns SET user=? WHERE id=?',('Chưa commit',sys.argv[2]));os._exit(1)"
        subprocess.run([sys.executable,'-c',code,str(self.root/'memory.sqlite3'),item['id']],check=False)
        self.assertEqual(self.run_request({'action':'turn','id':item['id']})['user'],'Đã ghi bền vững')
        self.assertEqual(self.db.execute('PRAGMA integrity_check').fetchone()[0],'ok')

if __name__=='__main__':unittest.main()
