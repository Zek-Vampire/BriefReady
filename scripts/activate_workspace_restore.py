#!/usr/bin/env python3
"""Activate a previously validated, isolated local BriefReady workspace restore."""

import argparse
import json
import re
import sqlite3
import sys
import uuid
from pathlib import Path


from restore_workspace import find_d1, staged_digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--persist-to', required=True, type=Path)
    parser.add_argument('--owner-handle', required=True)
    parser.add_argument('--organization-id', required=True)
    parser.add_argument('--confirm', required=True, choices=['ACTIVATE-RESTORE'])
    print(json.dumps(execute(parser.parse_args())))

def execute(args, authorize=None):
    if not re.fullmatch(r'[A-Za-z0-9:_-]{1,128}', args.organization_id):
        raise ValueError('Invalid staged organization ID.')

    conn = sqlite3.connect(find_d1(args.persist_to), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys=ON')
    try:
        conn.execute('BEGIN IMMEDIATE')
        if authorize is not None:
            authorize(conn)
        owner = conn.execute('SELECT id FROM users WHERE handle=? COLLATE NOCASE', (args.owner_handle,)).fetchone()
        if not owner:
            raise ValueError('Activation owner does not exist in the local D1.')
        organization = conn.execute("""SELECT o.id,a.id AS stage_id,
            json_extract(a.detail,'$.verified_hash') AS verified_hash,
            json_extract(a.detail,'$.manifest_hash') AS manifest_hash FROM organizations o
            JOIN audit_events a ON a.organization_id=o.id AND a.resource_id=o.id
            WHERE o.id=? AND o.kind='team' AND o.archived_at IS NOT NULL
              AND a.action='restore.staged' AND a.actor=? AND a.outcome='success'
              AND json_extract(a.detail,'$.generation')=o.generation
              AND json_extract(a.detail,'$.project_count')=(SELECT COUNT(*) FROM projects WHERE organization_id=o.id)
              AND NOT EXISTS(SELECT 1 FROM audit_events WHERE organization_id=o.id AND action='restore.activated')""", (args.organization_id,owner['id'])).fetchone()
        if not organization:
            raise ValueError('Organization is not a staged restore.')
        if conn.execute("SELECT 1 FROM delivery_connections WHERE organization_id=?", (args.organization_id,)).fetchone():
            raise ValueError('A staged workspace must not contain live connections.')
        if organization['verified_hash'] != staged_digest(conn,args.organization_id):
            raise ValueError('Staged contents changed or lack verification. Stage a fresh copy.')
        owner_id = owner['id']
        if not conn.execute("SELECT 1 FROM organization_members WHERE organization_id=? AND user_id=? AND role='Owner'", (args.organization_id, owner_id)).fetchone():
            raise ValueError('Activation owner is not an Owner of this staged workspace.')
        bad_project = conn.execute("SELECT p.token FROM projects p WHERE p.organization_id=? AND NOT EXISTS(SELECT 1 FROM members m WHERE m.project=p.token AND m.user_id=? AND m.role='Owner') LIMIT 1", (args.organization_id, owner_id)).fetchone()
        if bad_project:
            raise ValueError(f"Project {bad_project['token']} has no activating Owner grant.")

        fk = conn.execute('PRAGMA foreign_key_check').fetchall()
        if fk:
            raise ValueError(f'Destination foreign_key_check failed with {len(fk)} row(s).')
        changed = conn.execute('UPDATE organizations SET archived_at=NULL WHERE id=? AND archived_at IS NOT NULL', (args.organization_id,)).rowcount
        if changed != 1:
            raise ValueError('Staged workspace changed during activation.')
        event_id = f"restore_event_{uuid.uuid4().hex}"
        inserted = conn.execute("INSERT INTO audit_events(id,organization_id,project,actor,action,resource_type,resource_id,outcome,request_id,detail,at) VALUES(?,?,NULL,?,'restore.activated','workspace',?,'success',?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))", (event_id, args.organization_id, owner_id, args.organization_id, f"restore_req_{uuid.uuid4().hex}", json.dumps({'restore_id': organization['stage_id'], 'manifest_hash': organization['manifest_hash']}, separators=(',', ':'))))
        if inserted.rowcount!=1:
            raise ValueError('Activation audit write failed.')
        conn.commit()
        return {'state': 'active', 'organization_id': args.organization_id}
    except Exception:
        if conn.in_transaction:
            conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'restore activation rejected: {error}', file=sys.stderr)
        sys.exit(2)
