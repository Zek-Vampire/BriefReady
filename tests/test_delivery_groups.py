import sqlite3
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from export_semantic_predictions import grouped_predictions


class FrozenGroups(unittest.TestCase):
    def test_exact_partition(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript("""
            CREATE TABLE semantic_runs(run_id,project,stage,statements,basis_hash,embedding_model,
                                       classifier_model,preprocessing,prompt_version);
            CREATE TABLE semantic_pairs(run_id);
            INSERT INTO semantic_runs VALUES('a','p','complete','[]','x','e','c','p','v'),
                                            ('b','p','failed','[]','y','e','c','p','v');
        """)
        cases = [dict(case_id=x,left_text='L',right_text='R') for x in ('one','two')]
        groups = [dict(run_id='a',case_ids=['one'],basis_hash='x'),
                  dict(run_id='b',case_ids=['two'],basis_hash='y')]
        config = dict(embedding_model='e',classifier_model='c',preprocessing='p',prompt_version='v')
        def export(g):
            return grouped_predictions(db,cases,dict(run_groups=g,run_config=config),'fixture')
        result = export(groups)
        self.assertEqual(result['run_metadata']['omitted'],2)
        self.assertEqual(result['run_metadata']['failed_runs'],1)
        for invalid in (groups[:1],groups*2,[groups[0],dict(groups[1],case_ids=['one'])]):
            with self.assertRaises(ValueError):
                export(invalid)
        config['classifier_model']='changed'
        with self.assertRaises(ValueError):
            export(groups)

if __name__ == "__main__":
    unittest.main()
