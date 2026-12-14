'use client';

import { useState } from 'react';
import { identityRequest } from './identity-client';
type Node = { id: string; label: string };
type Hierarchy = { ancestors: Node[]; current: Node; children: Node[]; truncated: boolean; parentField: string };
export function RecordHierarchy({ moduleKey, recordId, disabled }: { moduleKey: string; recordId: string; disabled: boolean }) {
  const [tree, setTree] = useState<Hierarchy | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const href = (id: string) => `/workspace/modules/${moduleKey}?record=${id}`;
  return <section className="stack"><h3>ساختار والد و فرزند</h3><button type="button" className="button secondary" disabled={disabled || busy} onClick={async () => {
    setBusy(true); setError(''); try { setTree(await identityRequest<Hierarchy>(`/api/v1/crm/${moduleKey}/${recordId}/hierarchy`, 'GET')); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'دریافت ساختار انجام نشد'); } finally { setBusy(false); }
  }}>نمایش ساختار</button>{error && <p role="alert" className="form-error">{error}</p>}
    {tree && <><nav aria-label="مسیر والد"><ol>{tree.ancestors.map((node) => <li key={node.id}><a href={href(node.id)}>{node.label}</a></li>)}<li aria-current="page">{tree.current.label}</li></ol></nav><h4>فرزندان مجاز</h4>
      {tree.children.length ? <ul>{tree.children.map((node) => <li key={node.id}><a href={href(node.id)}>{node.label}</a></li>)}</ul> : <p>زیرشاخه‌ای در محدوده‌ی دسترسی شما پیدا نشد.</p>}
      {tree.truncated && <a href={`/workspace/modules/${moduleKey}?filters=${encodeURIComponent(JSON.stringify([{ field: tree.parentField, operator: 'eq', value: recordId }]))}`}>نمایش همه فرزندان مجاز</a>}
    </>}
  </section>;
}
