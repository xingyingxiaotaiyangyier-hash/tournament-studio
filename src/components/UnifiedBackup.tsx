import {bundle,parseBundle,mergeBook,currentRaw,decodeBook,writeBook} from '../circuit/data';
import { continuations } from '../infrastructure/continuation';
import { downloadJson } from '../infrastructure/download';
import { coreReader } from '../infrastructure/coreDatabase';
import { withBrowserWrite } from '../infrastructure/browserWrite';
import { useRef, useState } from 'react';
import type { WorkspaceController } from './ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { importConflicts, mergeUnifiedBackup, persistUnifiedBackup, MAX_UNIFIED_BYTES, type UnifiedData } from '../infrastructure/unifiedBackup';
import { IMPORT_JOURNAL_KEY, recoverUnifiedImport } from '../infrastructure/unifiedTransaction';
import { Modal } from './Modal';

function download(text: string, label: string) {
  downloadJson(`Tournament-Studio-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.json`, text);
}
export function UnifiedBackup({ store, multi, onImported }: { store: WorkspaceController; multi: MultiStageController; onImported: () => void }) {
  const input = useRef<HTMLInputElement>(null), saving = useRef(false);
  const [preview, setPreview] = useState<{ data: UnifiedData; series: ReturnType<typeof mergeBook>; raw:string|null; baseline: [string | null, string | null] } | null>(null);
  const [skip, setSkip] = useState(false), [consent, setConsent] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [resume, setResume] = useState<string[]>([]);
  const current = { legacy: store.state, multiStage: multi.state };
  const conflicts = preview ? importConflicts(current, preview.data) : { events: [], participants: [] };
  const options = preview ? continuations(current, preview.data) : [];
  const hasConflicts = conflicts.events.length + conflicts.participants.length > 0;
  let pending = false; try { pending = coreReader.getItem(IMPORT_JOURNAL_KEY) !== null; } catch { /* blocked stores explain storage access failure */ }
  const backup = () => { try { download(bundle(store.state, multi.state), currentRaw() ? 'series-v'+decodeBook(currentRaw()).version : multi.state.version >= 8 ? 'unified-v4' : multi.state.version >= 7 ? 'unified-v3' : 'unified-v2'); setMessage('已发起导出，请确认文件已保存。'); } catch (e) { setMessage(e instanceof Error ? e.message : '导出失败'); } };
  return <section className="workspace-backup" aria-label="统一备份管理">
    <button className="secondary-button" disabled={store.blocked || multi.blocked || store.needsMigration || multi.needsMigration || pending} onClick={backup}>统一导出全部赛事</button>
    <button className="secondary-button" disabled={store.blocked || multi.blocked || store.needsMigration || multi.needsMigration || pending || busy} onClick={() => input.current?.click()}>导入赛事备份</button>
    <span>支持统一备份及旧版独立备份；默认追加，不覆盖本机赛事。</span>
    {message && <p role="status">{message}</p>}
    {pending && <div role="alert"><p>存在未完成导入，写入已暂停。请关闭其他赛事窗口，先导出恢复记录，再恢复。</p><button className="secondary-button" onClick={() => { try { download(coreReader.getItem(IMPORT_JOURNAL_KEY)!, 'import-recovery'); } catch (e) { setMessage(String(e)); } }}>导出导入恢复记录</button><button className="secondary-button" disabled={busy} onClick={async () => { setBusy(true); try { const outcome = await withBrowserWrite(port => recoverUnifiedImport(port)); store.reload(); multi.reload(); setMessage(outcome === 'committed' ? '导入已完整保存，恢复标记已清理。' : '已恢复导入前数据。'); } catch (e) { setMessage(String(e)); } finally { setBusy(false); } }}>恢复未完成导入</button></div>}
    <input type="file" ref={input} hidden accept=".json,application/json" aria-label="选择统一或旧版备份文件" onChange={async e => {
      const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
      const baseline: [string | null, string | null] = [store.rawSnapshot(), multi.rawSnapshot()]; setBusy(true); setMessage('');
      try { if (file.size > MAX_UNIFIED_BYTES) throw new Error('备份超过256 MiB'); const {data,book} = parseBundle(await file.text()); const raw=currentRaw(),series=mergeBook(decodeBook(raw),book); setResume([]); setSkip(false); setConsent(false); setPreview({ data, baseline, series,raw }); }
      catch (e) { setMessage(`未导入：${e instanceof Error ? e.message : '无效文件'}`); } finally { setBusy(false); }
    }} />
    {preview && <Modal title="确认追加导入赛事" onCancel={() => { if (!saving.current) setPreview(null); }}>
      {preview.series.book.leagues.length>0&&<p>合并后共 {preview.series.book.systems?.length??0} 个赛事体系，{preview.series.book.leagues.length} 个系列，{preview.series.book.archive.length} 份归档摘要。{preview.series.updated.length>0&&'延续系列设置与时间线：'+preview.series.updated.join('、')}{preview.series.kept.length>0&&' 历史有分叉或较旧，保留本机系列：'+preview.series.kept.join('、')}</p>}
      <p>文件包含 {preview.data.legacy?.tournaments.length ?? 0} 届独立淘汰赛、{preview.data.multiStage?.events.length ?? 0} 届瑞士轮+八强赛事，以及 {preview.data.legacy?.participants.length ?? 0} 个队伍档案。</p>
      {!!preview.data.multiStage?.composedEvents?.length && <p>另含 {preview.data.multiStage.composedEvents.length} 届独立小组赛或组合赛事（含自由组合、小组、循环加赛、八强及完整历史）。</p>}
      {!!preview.data.multiStage?.groupStages?.length && <p>另含 {preview.data.multiStage.groupStages.length} 个内部小组阶段及历史；若父赛事冲突并选择保留本机，其附属阶段也会跳过。</p>}
      <p>默认只追加新记录。勾选续赛将更新所选赛事的进度和撤销点。未包含的存储区保持原有内容。请先导出全部赛事。</p>
      <button className="secondary-button" onClick={backup}>先统一备份本机数据</button>
      {hasConflicts && <><p className="warning-notice">赛事 ID 冲突 {conflicts.events.length} 项、队伍档案冲突 {conflicts.participants.length} 项。</p><ul>{conflicts.events.map(e => <li key={`e:${e.id}`}>赛事：{e.name}（{e.id}）</li>)}{conflicts.participants.map(e => <li key={`p:${e.id}`}>队伍：{e.name}（{e.id}）</li>)}</ul><label><input type="checkbox" checked={skip} onChange={e => setSkip(e.target.checked)} />保留本机记录，跳过未选择续赛的冲突项</label></>}
      {!!options.length && <fieldset><legend>跨设备续赛</legend>
        <p>仅列出已有历史一致、文件中有新增记录的赛事。请核对后逐项选择。</p>
        {options.map(e => <label key={e.id} style={{display:'block',paddingBlock:8}}>
          <input type="checkbox" checked={resume.includes(e.id)} onChange={event => {
            setConsent(false);
            setResume(event.target.checked ? [...resume, e.id] : resume.filter(id => id !== e.id));
          }}/> 续赛 · {e.name}（{e.progress}） · {e.id}
        </label>)}
      </fieldset>}
      <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />我已检查内容并确认追加导入</label>
      {message && <p role="alert">{message}</p>}
      <div className="dialog-actions"><button className="secondary-button" disabled={busy} onClick={() => setPreview(null)}>取消</button><button className="primary-button" disabled={!consent || (hasConflicts && !skip) || store.blocked || multi.blocked || busy} onClick={async () => {
        if (saving.current) return; saving.current = true; setBusy(true);
        try {
          const next = mergeUnifiedBackup(current, preview.data, skip ? 'keep-local' : 'reject', resume);
          await withBrowserWrite(port => {
            persistUnifiedBackup(port, preview.baseline, next);
            const live=new Set([...next.legacy.tournaments,...next.multiStage.events,...(next.multiStage.composedEvents??[])].map(e=>e.id));
            const b=preview.series.book;
            writeBook(port,preview.raw,{...b,archive:b.archive.filter(f=>!live.has(f.id))});
          });
          store.reload(); multi.reload(); setPreview(null); setMessage(`导入成功：新增 ${next.added} 届赛事${next.addedStages ? `、${next.addedStages} 个内部阶段` : ''}，续赛 ${resume.length} 届，其余冲突保留本机版本。`); onImported();
        } catch (e) { setMessage(`未导入：${e instanceof Error ? e.message : '存储失败'}`); try { if (coreReader.getItem(IMPORT_JOURNAL_KEY) !== null) { setPreview(null); store.reload(); multi.reload(); } } catch { /* preserve original storage error */ } }
        finally { saving.current = false; setBusy(false); }
      }}>确认追加导入</button></div>
    </Modal>}
  </section>;
}
