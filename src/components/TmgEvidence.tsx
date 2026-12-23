import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { tmgRequest } from '../tmg';

export interface Source {
  run: string;
  id: string;
}
interface DocumentView {
  citation: { unit_id: string; citation_path: string; file_name: string };
  parts: { id: string; location: string; text: string }[];
}
interface Matches {
  total: number;
  hits: { unit_id: string; citation: string; matched_lines: string[] }[];
}

export default function TmgEvidence({ source, close }: { source: Source; close: () => void }) {
  const [id, setId] = useState(source.id);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [doc, setDoc] = useState<DocumentView>();
  const [matches, setMatches] = useState<Matches>();
  const [error, setError] = useState('');
  const target = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setDoc(undefined);
    setMatches(undefined);
    const route = source.run + '/lookup';
    const work = id
      ? tmgRequest<DocumentView>(route, { id }, undefined, controller.signal).then(setDoc)
      : tmgRequest<Matches>(route, { query: search }, undefined, controller.signal).then(setMatches);
    work.catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [source.run, id, search]);
  useEffect(() => {
    target.current?.scrollIntoView({ block: 'center' });
  }, [doc]);

  return createPortal(
    <dialog
      ref={dialog}
      onCancel={close}
      className="m-auto w-[min(94vw,900px)] rounded-2xl bg-[#242536] text-slate-200 shadow-2xl backdrop:bg-black/65"
    >
      <header className="p-5 border-b border-white/10">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold">原文核对 · {id || '跨文件比对'}</h3>
            <p className="text-xs mt-2 break-all text-slate-400">
              {doc?.citation.citation_path || '搜索本批材料中的条款、版本或参数'}
            </p>
          </div>
          <button aria-label="关闭原文" onClick={close}>
            <X size={20} />
          </button>
        </div>
        <form
          className="mt-4 flex items-center gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) {
              setSearch(query.trim());
              setId('');
            }
          }}
        >
          <input
            className="bg-black/20 rounded-lg p-2 min-w-0 flex-1"
            placeholder="查找同一条款在不同文件中的表述"
            maxLength={100}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="flex items-center gap-1 text-cyan-300">
            <Search size={16} />
            反查线索
          </button>
          {id !== source.id && (
            <button type="button" onClick={() => setId(source.id)}>
              回到引用
            </button>
          )}
        </form>
      </header>
      <div className="h-[57vh] overflow-auto p-4 space-y-2 text-sm">
        {error || (!doc && !matches && '正在定位…')}
        {doc?.parts.map((p) => {
          const active = p.id === doc.citation.unit_id;
          return (
            <div
              key={p.id}
              ref={active ? target : null}
              className={
                'p-4 rounded-xl ' + (active ? 'bg-cyan-400/10 border border-cyan-400/60' : 'bg-white/5')
              }
            >
              <div className="text-cyan-300 mb-2 text-xs">
                {p.id} · {p.location}
              </div>
              <p className="whitespace-pre-wrap break-all leading-7">{p.text}</p>
            </div>
          );
        })}
        {matches && (
          <>
            <p>
              找到 {matches.total} 处{matches.total > 100 ? '，显示前 100 处' : ''}
            </p>
            <div className="grid md:grid-cols-2 gap-3">
              {matches.hits.map((hit) => (
                <button
                  className="p-4 rounded-xl text-left bg-white/5 hover:bg-white/10 break-all"
                  key={hit.unit_id}
                  onClick={() => setId(hit.unit_id)}
                >
                  <div className="text-cyan-300 text-xs mb-2">
                    {hit.unit_id} · {hit.citation}
                  </div>
                  {hit.matched_lines.join(' / ')}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
