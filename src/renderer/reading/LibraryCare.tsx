import { useEffect, useRef, useState, useMemo } from "react";
import { anonymizeText as safe } from "../../shared/anonymize";
import type { Paper } from "../../shared/models";
import { doiKey, type MetadataPatch } from "./catalog";
import { smartPapers } from "./intelligence";
import { similarEditions } from "./versions";
import { Icon } from "../components/Icon";
import type { LibraryTableProps } from "./LibraryTable";

export function LibraryCare({ props, close }: { props: LibraryTableProps; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { picked, papers, projectIDs, readOnly } = props;
  const [notice, show] = useState(""),
    [working, busy] = useState(false),
    [candidate, set] = useState<MetadataPatch>();
  const original = picked[0],
    seed =
      original ??
      papers.find((p) => projectIDs.has(p.id) && !!p.isFavorite) ??
      papers.find((p) => projectIDs.has(p.id)) ??
      papers[0];
  const [doi, change] = useState(doiKey(seed));
  const matches = useMemo(() => similarEditions(seed, papers), [seed, papers]);
  const recommended = useMemo(
    () =>
      smartPapers(
        papers.filter(
          (p) =>
            p.id !== seed.id && !p.parentPaperId && p.attachmentRole !== "supplement" && !matches.includes(p),
        ),
        [
          seed.tags?.join(" "),
          seed.analysis?.concepts
            .slice(0, 4)
            .map((c) => c.name)
            .join(" "),
          seed.title,
        ]
          .filter(Boolean)
          .join(" "),
      ).slice(0, 6),
    [seed, papers, matches],
  );
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const run = async (fn: () => Promise<void>) => {
    busy(true);
    show("");
    try {
      await fn();
    } catch (e) {
      show(e instanceof Error ? e.message : "操作未成功。");
    } finally {
      busy(false);
    }
  };
  async function lookup() {
    const api = window.illuminate?.literature,
      key = doiKey({ doi });
    if (!api || !key || props.request?.offline || readOnly) throw Error("请核对 DOI 与在线权限。");
    set(undefined);
    const result = await api.verifyDois([key]);
    const r = result.found.find((p) => doiKey(p) === key && p.verified?.doiVerified && !p.verified.doubtful);
    if (!r) throw Error("未收到可核验的题录，保留原信息。");
    set({ doi: key, title: r.title, authors: r.authors, journal: r.journal, year: r.year });
  }
  const apply = async () => {
    if (!candidate || doiKey(candidate) !== doiKey({ doi }) || readOnly) return;
    await props.edit({ kind: "metadata", record: candidate, original: doiKey(seed) }, [seed.id]);
    set(undefined);
    show("已补充缺失字段。");
  };
  const group = async (unlink = false) => {
    const ids = unlink
      ? papers.filter((p) => p.versionGroup === seed.versionGroup).map((p) => p.id)
      : picked.map((p) => p.id);
    if (readOnly || (!unlink && ids.length < 2)) return;
    await props.edit({ kind: "version", group: unlink ? undefined : crypto.randomUUID() }, ids);
    close();
  };
  return (
    <dialog ref={ref} className="rr-care" aria-label="题录与版本" onCancel={close}>
      <header>
        <strong>题录与版本</strong>
        <button aria-label="关闭题录核对" onClick={close}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <h3>{safe(seed.title)}</h3>
      <small>{original ? "当前选中的第一篇" : "先在列表勾选需要核对的论文"}</small>
      {original && !readOnly && !props.request?.offline && (
        <section>
          <div>
            <input
              type="text"
              maxLength={512}
              placeholder="输入 DOI"
              aria-label="核对 DOI"
              value={doi}
              disabled={working || !!doiKey(seed)}
              onChange={(e) => {
                change(e.target.value);
                set(undefined);
              }}
            />
            <button disabled={working || !doi.trim()} onClick={() => void run(lookup)}>
              核验 DOI
            </button>
          </div>
          <small>在线查询仅提交 DOI。核对题名后可补充缺失字段。</small>
          {candidate && (
            <article>
              <b>{safe(candidate.title ?? "未提供标题")}</b>
              <p>
                {safe(
                  [candidate.authors?.join(", "), candidate.journal, candidate.year]
                    .filter(Boolean)
                    .join(" · "),
                )}
              </p>
              <button disabled={working} onClick={() => void run(apply)}>
                已核对，补齐缺失信息
              </button>
            </article>
          )}
        </section>
      )}
      <section>
        <b>版本线索 · {matches.length}</b>
        {matches.map((p) => (
          <label key={p.id}>
            <input
              type="checkbox"
              checked={picked.some((t) => t.id === p.id)}
              onChange={(e) =>
                props.pick(
                  e.target.checked
                    ? [...new Set([seed.id, ...picked.map((t) => t.id), p.id])]
                    : picked.filter((t) => t.id !== p.id).map((t) => t.id),
                )
              }
            />
            {safe(p.title)} · {p.year ?? "—"} · {p.doi ?? "无 DOI"}
          </label>
        ))}
        <small>题名或版本 DOI 相近仅供参考。归组保留各自的 PDF、批注和链接，可随时解组。</small>
        {!readOnly &&
          original &&
          (seed.versionGroup ? (
            <button disabled={working} onClick={() => void run(() => group(true))}>
              解除整组关联
            </button>
          ) : picked.length >= 2 ? (
            <details>
              <summary>核对所选 {picked.length} 篇</summary>
              {picked.map((p) => (
                <p key={p.id}>{safe(p.title)}</p>
              ))}
              <button disabled={working} onClick={() => void run(() => group())}>
                确认归为一组
              </button>
            </details>
          ) : null)}
      </section>
      {notice && <p role="status">{notice}</p>}
      <section>
        <b>库内相关文献</b>
        {recommended.length ? (
          recommended.map(({ paper, matches }) => (
            <button
              key={paper.id}
              onClick={() => {
                close();
                props.openPaper(paper.id);
              }}
            >
              {safe(paper.title)}
              <small>{safe(matches.slice(0, 4).join(" · "))}</small>
            </button>
          ))
        ) : (
          <small>未找到有共同关键词的文献。</small>
        )}
      </section>
    </dialog>
  );
}
