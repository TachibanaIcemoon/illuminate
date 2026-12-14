import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { readSelection, writeSelection } from "../projects/types";
import { chapters } from "./catalog";
import { filterLessons, type Lesson } from "./lessons";
import "./tutorials.css";

const lastLessonKey = "tutorial.last-lesson";

function Instruction({ text }: { text: string }) {
  return text.split(/(「[^」]+」)/u).map((part, index) =>
    part.startsWith("「") ? <strong key={index}>{part}</strong> : part,
  );
}

function Example({ value }: { value: string }) {
  const [state, setState] = useState<"ready" | "copied" | "select">("ready");
  const code = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state === "ready") return;
    const timer = window.setTimeout(() => setState("ready"), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
      setState("select");
    }
  };

  return (
    <div className="tutorial-example">
      <code ref={code}>{value}</code>
      <button type="button" onClick={copy} aria-live="polite">
        <Icon name={state === "copied" ? "check" : "copy"} size={14} />
        {state === "copied" ? "已复制" : state === "select" ? "按 Ctrl+C 复制" : "复制示例"}
      </button>
    </div>
  );
}

function Illustration({ image, title }: { image: string; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoomed, setZoomed] = useState(false);
  const url = `./tutorials/${image}.png`;
  return (
    <figure className="tutorial-figure">
      <button type="button" className="tutorial-thumbnail" aria-label={`放大查看${title}`} onClick={() => dialog.current?.showModal()}>
        <img src={url} alt={`${title}的操作示例`} />
        <span><Icon name="expand" size={14} />查看大图</span>
      </button>
      <dialog
        className="tutorial-zoom"
        ref={dialog}
        aria-label={title}
        onKeyDown={(event) => event.stopPropagation()}
        onClose={() => setZoomed(false)}
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      >
        <header>
          <strong>{title}</strong>
          <button type="button" className="button secondary-button" onClick={() => setZoomed(!zoomed)}>
            {zoomed ? "适合窗口" : "放大细节"}
          </button>
          <button type="button" className="icon-button" aria-label="关闭大图" onClick={() => dialog.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        <div data-zoomed={zoomed}>
          <img src={url} alt={`${title}的操作示例`} />
        </div>
      </dialog>
    </figure>
  );
}

function LessonArticle({ lesson }: { lesson: Lesson }) {
  return (
    <article className="tutorial-article" tabIndex={0} aria-labelledby="tutorial-title">
      <div className="tutorial-entry">
        <span>{lesson.entry}</span>
        {lesson.command && <code>{lesson.command}</code>}
      </div>
      <h3 id="tutorial-title">{lesson.title}</h3>
      <p className="tutorial-intro">{lesson.intro}</p>
      {lesson.example && <Example value={lesson.example} />}
      <ol>
        {lesson.steps.map((step) => <li key={step}><Instruction text={step} /></li>)}
      </ol>
      <div className="tutorial-result">
        <Icon name="check" size={16} />
        <span><Instruction text={lesson.result} /></span>
      </div>
      {lesson.image && <Illustration image={lesson.image} title={lesson.title} />}
      {lesson.tip && <p className="tutorial-tip"><strong>提示</strong> <Instruction text={lesson.tip} /></p>}
    </article>
  );
}

export default function TutorialPanel() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState(() => readSelection(lastLessonKey));
  const groups = useMemo(() => filterLessons(chapters, category, query), [category, query]);
  const matches = groups.flatMap((group) => group.lessons);
  const index = Math.max(0, matches.findIndex((lesson) => lesson.id === selected));
  const current = matches[index];
  const activeItem = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const item = activeItem.current;
    const list = item?.closest("nav");
    if (!item || !list) return;
    const reveal = () => item.scrollIntoView({ block: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [current, groups]);

  useEffect(() => {
    if (current) writeSelection(lastLessonKey, current.id);
  }, [current]);

  function select(lesson: Lesson) {
    setSelected(lesson.id);
  }

  function resetSearch() {
    setQuery("");
    setCategory("");
    search.current?.focus();
  }

  return (
    <section className="tutorial-panel" aria-label="使用教程">
      <header className="tutorial-top">
        <h2>使用教程</h2>
        <div className="tutorial-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            ref={search}
            aria-label="搜索教程"
            placeholder="搜索功能、步骤或 /命令"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                event.preventDefault();
                setQuery("");
              } else if (event.key === "Enter" && current) {
                event.preventDefault();
                select(current);
                activeItem.current?.focus();
              }
            }}
          />
          {!query && <kbd>Ctrl+F</kbd>}
        </div>
      </header>
      <div className="tutorial-navigation">
        <select aria-label="教程分类" value={category} onChange={(event) => setCategory(event.currentTarget.value)}>
          <option value="">全部分类</option>
          {chapters.map((chapter) => <option key={chapter.title}>{chapter.title}</option>)}
        </select>
        <nav
          className="tutorial-index"
          aria-label="教程目录"
          onKeyDown={(event) => {
            if (!matches.length) return;
            const keys: Record<string, number> = {
              ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: matches.length - 1,
            };
            if (!(event.key in keys)) return;
            event.preventDefault();
            const next = matches[keys[event.key]];
            if (next) {
              select(next);
              event.currentTarget.querySelector<HTMLButtonElement>(`[data-lesson="${next.id}"]`)?.focus();
            }
          }}
        >
          {groups.map((group) => (
            <section key={group.title}>
              <h3><Icon name={group.icon} size={15} />{group.title}</h3>
              {group.lessons.map((lesson) => (
                <button
                  key={lesson.id}
                  type="button"
                  data-lesson={lesson.id}
                  ref={current === lesson ? activeItem : undefined}
                  tabIndex={current === lesson ? 0 : -1}
                  aria-current={current === lesson ? "page" : undefined}
                  onClick={() => select(lesson)}
                >
                  {lesson.title}
                </button>
              ))}
            </section>
          ))}
        </nav>
        <select className="tutorial-compact-index" aria-label="选择教程" disabled={!current} value={current?.id ?? ""}
          onChange={(event) => {
            const lesson = matches.find((item) => item.id === event.currentTarget.value);
            if (lesson) select(lesson);
          }}>
          {groups.map((group) => (
            <optgroup key={group.title} label={group.title}>
              {group.lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      {current ? (
        <div className="tutorial-reader">
          <LessonArticle key={current.id} lesson={current} />
          <footer>
            <button type="button" disabled={index === 0} onClick={() => select(matches[index - 1])}>
              <Icon name="chevron" size={14} />上一节
            </button>
            <span role="status">{query || category ? "匹配 " : ""}{index + 1} / {matches.length}</span>
            <button type="button" disabled={index + 1 === matches.length} onClick={() => select(matches[index + 1])}>
              下一节<Icon name="chevron" size={14} />
            </button>
          </footer>
        </div>
      ) : (
        <div className="tutorial-empty">
          <p role="status">没有找到匹配的教程</p>
          <button type="button" className="button secondary-button" onClick={resetSearch}>清除搜索和分类</button>
        </div>
      )}
    </section>
  );
}
