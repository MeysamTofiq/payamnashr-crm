'use client';

import { useId, useState } from 'react';
import type { NoteService } from '@/records/notes';
import { identityRequest } from './identity-client';

type Notes = Awaited<ReturnType<NoteService['list']>>;
type Note = Notes['items'][number];
type History = Awaited<ReturnType<NoteService['history']>>;
export function RecordNotes({ moduleKey, recordId, csrf, disabled }: { moduleKey: string; recordId: string; csrf: string; disabled: boolean }) {
  const endpoint = `/api/v1/crm/${moduleKey}/${recordId}/notes`;
  const inputId = useId();
  const [notes, setNotes] = useState<Notes | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [body, setBody] = useState(''), [reason, setReason] = useState(''), [message, setMessage] = useState('');
  const [replyTo, setReplyTo] = useState<Note | null>(null), [editing, setEditing] = useState<{ note: Note; action: 'edit' | 'deactivate' } | null>(null);
  const [history, setHistory] = useState<{ noteId: string; page: History } | null>(null);
  const locked = disabled || busy;
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'عملیات یادداشت انجام نشد'); } finally { setBusy(false); }
  }
  function cancel() { setEditing(null); setReplyTo(null); setBody(''); setReason(''); }
  function replace(note: Note) { setNotes((current) => current && { ...current, items: current.items.map((item) => item.id === note.id ? note : item) }); }
  return <section className="stack record-notes" aria-label="یادداشت‌های پرونده"><h3>یادداشت و پاسخ</h3>
    <button type="button" className="button secondary" disabled={locked} onClick={() => void run(async () => {
      setNotes(await identityRequest<Notes>(endpoint, 'GET')); cancel(); setHistory(null);
    })}>نمایش یادداشت‌ها</button>
    {error && <p role="alert" className="form-error">{error}</p>}{message && <p role="status" className="success-message">{message}</p>}
    {notes && <><ol className="note-list">{notes.items.map((note) => <li key={note.id} id={`note-${note.id}`} className="note-item">
      <article aria-label={`یادداشت ${note.position}`}><p className="field-help">{note.authorName} · <time dateTime={new Date(note.createdAt).toISOString()}>{new Date(note.createdAt).toLocaleString('fa-IR')}</time> · نسخه {note.version}</p>
        {note.parentId && <p className="field-help">{notes.items.some((item) => item.id === note.parentId) ? <a href={`#note-${note.parentId}`}>در پاسخ به یادداشت قبلی</a> : 'در پاسخ به یادداشت پیشین این پرونده'}</p>}
        <p className="note-body">{note.body ?? 'این یادداشت غیرفعال شده است.'}</p>
        <div className="form-actions">
          {note.active && notes.canCreate && <button type="button" className="text-button" disabled={locked} onClick={() => { cancel(); setReplyTo(note); }}>پاسخ</button>}
          {note.canEdit && <button type="button" className="text-button" disabled={locked} onClick={() => { cancel(); setEditing({ note, action: 'edit' }); setBody(note.body ?? ''); }}>ویرایش یادداشت</button>}
          {note.canDeactivate && <button type="button" className="text-button" disabled={locked} onClick={() => { cancel(); setEditing({ note, action: 'deactivate' }); }}>غیرفعال‌کردن یادداشت</button>}
          <button type="button" className="text-button" disabled={locked} onClick={() => void run(async () => { setHistory({ noteId: note.id, page: await identityRequest<History>(`${endpoint}/${note.id}/history`, 'GET') }); })}>نسخه‌های یادداشت</button>
        </div>
      </article></li>)}</ol>
      {!notes.items.length && <p>هنوز یادداشتی ثبت نشده است.</p>}
      {notes.nextCursor !== null && <button type="button" className="button secondary" disabled={locked} onClick={() => void run(async () => {
        const page = await identityRequest<Notes>(`${endpoint}?after=${notes.nextCursor}`, 'GET');
        setNotes({ ...page, items: [...notes.items, ...page.items] });
      })}>یادداشت‌های بیشتر</button>}
      {(notes.canCreate || editing) && <form className="identity-form" onSubmit={(event) => { event.preventDefault(); void run(async () => {
        if (editing) replace(await identityRequest<Note>(`${endpoint}/${editing.note.id}`, 'PATCH', {
          action: editing.action, version: editing.note.version, reason, ...(editing.action === 'edit' ? { body } : {}),
        }, csrf));
        else {
          await identityRequest<Note>(endpoint, 'POST', { body, ...(replyTo ? { parentId: replyTo.id } : {}) }, csrf);
          // A new note may be beyond the current page; refresh instead of moving the cursor past unseen notes.
          setNotes(await identityRequest<Notes>(endpoint, 'GET'));
        }
        cancel(); setHistory(null); setMessage('یادداشت با موفقیت ثبت شد.');
      }); }}>
        {replyTo && <p>پاسخ به یادداشت {replyTo.position} از {replyTo.authorName}</p>}
        {editing?.action !== 'deactivate' && <div><label htmlFor={`${inputId}-body`}>متن یادداشت</label><textarea id={`${inputId}-body`} required maxLength={10000} rows={4} value={body} disabled={locked} onChange={(event) => setBody(event.target.value)} /></div>}
        {editing && <div><label htmlFor={`${inputId}-reason`}>دلیل تغییر یادداشت</label><textarea id={`${inputId}-reason`} required maxLength={500} value={reason} disabled={locked} onChange={(event) => setReason(event.target.value)} /></div>}
        {editing?.action === 'deactivate' && <p>متن از فهرست پنهان می‌شود و نسخه‌ها برای کاربران مجاز حفظ می‌شوند.</p>}
        <div className="form-actions"><button className="button" disabled={locked}>{editing?.action === 'deactivate' ? 'تأیید غیرفعال‌کردن' : editing ? 'ذخیره ویرایش یادداشت' : replyTo ? 'ثبت پاسخ' : 'ثبت یادداشت'}</button>
          {(editing || replyTo) && <button type="button" className="button secondary" disabled={locked} onClick={cancel}>انصراف از تغییر یادداشت</button>}</div>
      </form>}
      {history && <section aria-label="نسخه‌های ثبت‌شده یادداشت"><h4>نسخه‌های ثبت‌شده یادداشت</h4><ol>{history.page.items.map((item) => <li key={item.version}>
        <p>نسخه {item.version} · {item.actorName} · {new Date(item.at).toLocaleString('fa-IR')}{!item.active && ' · غیرفعال'}</p>
        <p className="note-body">{item.body}</p><p>{item.reason ? `دلیل: ${item.reason}` : 'ثبت اولیه'}</p>
      </li>)}</ol>{history.page.nextCursor !== null && <button type="button" className="button secondary" disabled={locked} onClick={() => void run(async () => {
        const page = await identityRequest<History>(`${endpoint}/${history.noteId}/history?after=${history.page.nextCursor}`, 'GET');
        setHistory({ noteId: history.noteId, page: { ...page, items: [...history.page.items, ...page.items] } });
      })}>نسخه‌های بیشتر</button>}</section>}
    </>}
  </section>;
}
