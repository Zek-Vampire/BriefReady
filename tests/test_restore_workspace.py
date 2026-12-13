"""Offline regression fixtures. Every test gets its own disposable migrated database."""
import base64
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from scripts.restore_workspace import canonical, sha256

ROOT = Path(__file__).resolve().parents[1]
NOW = '2026-12-13T00:00:00Z'


class RestoreTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir='/tmp', prefix='briefready-audit-local-d1-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        db = self.root / 'v3/d1/miniflare-D1DatabaseObject/fixture.sqlite'
        db.parent.mkdir(parents=True)
        self.conn = sqlite3.connect(db)
        self.addCleanup(self.conn.close)
        self.conn.execute('CREATE TABLE d1_migrations(name TEXT)')
        for migration in sorted((ROOT / 'migrations').glob('*.sql')):
            self.conn.executescript(migration.read_text())
            self.conn.execute('INSERT INTO d1_migrations VALUES (?)', (migration.name,))
        self.conn.execute("INSERT INTO users(id,handle,password_hash,created) VALUES('dest','owner','unused',?)", (NOW,))
        self.conn.execute("INSERT INTO organizations(id,name,kind,created) VALUES('existing','Existing','team',?)", (NOW,))
        self.conn.commit()
        self.rows = {
            'organizations': [dict(id='old', name='Original', kind='team', created=NOW, archived_at=None)],
            'organization_members': [dict(organization_id='old', user_id='historical', role='Owner', created=NOW)],
            'projects': [dict(token='sample', organization_id='old', name='Project', type='website',
                              source='request', ai=0, draft='{}', revision=1, updated=NOW, evidence_generation=0)],
            'analysis_runs': [dict(id='run', project='sample', revision=1, engine_version='1', prompt_version=None,
                                   status='succeeded', mode='local', stats='{}', error=None, started=NOW, finished=NOW)]
        }

    def archive(self, missing=False, oversized=False):
        pages, entries = [], []
        for table, rows in self.rows.items():
            data = ''.join(canonical(dict(table=table, row=row)) + '\n' for row in rows).encode()
            descriptor = dict(path=table+'/000001.jsonl', bytes=len(data), count=len(rows), sha256=sha256(data))
            entries.append(descriptor)
            pages.append(dict(type='entry', **descriptor, data=base64.urlsafe_b64encode(data).decode().rstrip('=')))
        manifest = dict(format='briefready.workspace.v1', schemaVersion=16, organizationId='old',
                        createdAt=NOW, generation=1, entries=entries, entryCount=sum(e['count'] for e in entries),
                        totalBytes=8388609 if oversized else sum(e['bytes'] for e in entries),
                        tableCounts={k:len(v) for k,v in self.rows.items()})
        manifest['manifestSha256'] = sha256(canonical(manifest).encode())
        lines = [dict(type='manifest', manifest=manifest), *(pages[:-1] if missing else pages)]
        (self.root / 'archive').write_text(''.join(canonical(line)+'\n' for line in lines))

    def restore(self, error=None, mapping=None, new_ids=False):
        (self.root / 'map').write_text(json.dumps(mapping or {}))
        self.conn.commit()
        before = list(self.conn.iterdump())
        result = subprocess.run([sys.executable, '-B', ROOT/'scripts/restore_workspace.py',
            *(['--new-ids'] if new_ids else []), '--archive', self.root/'archive', '--persist-to', self.root, '--owner-handle', 'owner',
            '--identity-map', self.root/'map', '--confirm', 'CREATE-NEW-WORKSPACE'], capture_output=True, text=True)
        if error:
            self.assertEqual(result.returncode, 2, result.stdout)
            self.assertIn(error, result.stderr)
            self.assertEqual(before, list(self.conn.iterdump()))
        else:
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)['organization_id']

    def test_terminal_state_and_collision(self):
        self.archive()
        org = self.restore()
        self.assertEqual(self.conn.execute('SELECT status,error FROM analysis_runs').fetchone(), ('succeeded', None))
        self.assertEqual(self.conn.execute('SELECT organization_id,user_id FROM organization_members').fetchall(), [(org,'dest')])
        self.restore('project ID already exists')

    def test_rollback_when_final_audit_fails(self):
        self.conn.execute("""CREATE TRIGGER fail_stage BEFORE INSERT ON audit_events
          WHEN NEW.action='restore.staged' BEGIN SELECT RAISE(ABORT,'injected stage failure'); END""")
        self.archive()
        self.restore('injected stage failure')

    def test_ignored_insert_is_detected_before_commit(self):
        self.conn.execute("""CREATE TRIGGER omit_analysis BEFORE INSERT ON analysis_runs
          BEGIN SELECT RAISE(IGNORE); END""")
        self.archive()
        self.restore('Staged row count mismatch in analysis_runs')

    def test_changed_staging_generation_blocks_activation(self):
        self.archive()
        org = self.restore()
        self.conn.execute("UPDATE projects SET revision=revision+1 WHERE organization_id=?", (org,))
        self.conn.commit()
        before = list(self.conn.iterdump())
        result = subprocess.run([sys.executable, '-B', ROOT/'scripts/activate_workspace_restore.py',
            '--persist-to', self.root, '--owner-handle', 'owner', '--organization-id', org,
            '--confirm', 'ACTIVATE-RESTORE'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn('not a staged restore', result.stderr)
        self.assertEqual(before, list(self.conn.iterdump()))

    def test_missing_and_oversized(self):
        self.archive(missing=True)
        self.restore('missing or extra')
        self.archive(oversized=True)
        self.restore('8 MiB')
        self.rows['projects'][0]['source'] = 'x' * 98304
        self.archive()
        self.restore('page exceeds limits')

    def test_rehashed_foreign_project(self):
        self.rows['analysis_runs'][0]['project'] = 'foreign'
        self.archive()
        self.restore('Foreign project link')

    def test_rehashed_duplicate_key(self):
        self.rows['projects'] *= 2
        self.archive()
        self.restore('duplicate primary keys')

    def test_rehashed_extra_field(self):
        self.rows['projects'][0]['other'] = 'unexpected'
        self.archive()
        self.restore('Unexpected or missing columns')

    def test_nested_reference_cannot_cross_projects(self):
        self.rows['entities'] = [dict(project='sample',kind='rows',id='item',
                                     body=canonical({'links':[{'project':'somewhere-else'}]}))]
        self.archive()
        self.restore('foreign nested reference')

    def test_rekeyed_history_and_reviews(self):
        self.rows['entities'] = [dict(project='sample',kind='rows',id='item',
            body=canonical({'project':'sample','answer':'sample','refs':[{'source':'original','quote':'sample'}]}))]
        self.rows['semantic_runs'] = [dict(run_id='run',project='sample',revision=1,basis_hash='original',
            statements=canonical([dict(id=k,project='sample',text=k) for k in ['left','right']]),
            stage='complete',embedding_cursor=2,candidate_cursor=1,candidate_count=1,classified_count=1,
            omitted_count=0,warnings='[]',error=None,created=NOW,updated=NOW,embedding_model='fixture',
            preprocessing='fixture',classifier_model='fixture',prompt_version='fixture',candidate_queue='[]',
            evidence_generation=0)]
        self.rows['semantic_pairs'] = [dict(run_id='run',project='sample',pair_id='pair',left_id='left',
            right_id='right',reasons='[]',similarity=0.8,relation='related_distinct',confidence=None,
            explanation='fixture',method='semantic',model='fixture',prompt_version='fixture',
            status='accepted',review_note='review',created=NOW,updated=NOW)]
        self.rows['semantic_pair_reviews'] = [dict(id='review',project='sample',run_id='run',pair_id='pair',
            actor='historical',action='accept',note='review',at=NOW)]
        self.archive()
        self.restore(new_ids=True)
        project,body=self.conn.execute('SELECT project,body FROM entities').fetchone()
        self.assertNotEqual(project,'sample')
        self.assertEqual(json.loads(body)['project'],project)
        self.assertEqual(json.loads(body)['answer'],'sample')
        run,pair,actor=self.conn.execute("""SELECT r.run_id,r.pair_id,r.actor FROM semantic_pair_reviews r
            JOIN semantic_pairs p USING(project,run_id,pair_id) JOIN semantic_runs USING(project,run_id)""").fetchone()
        self.assertNotEqual(run,'run')
        self.assertNotEqual(pair,'pair')
        self.assertIsNone(actor)

    def test_unknown_identity(self):
        self.archive()
        self.restore('unknown historical users', {'unknown':'owner'})
