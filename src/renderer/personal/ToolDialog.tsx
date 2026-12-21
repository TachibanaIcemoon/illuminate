import { Studio, FieldSettings, Parameter } from "./Studio";
import { defaultField } from "./fields";
import { appSpec, appNames, type LocalApp } from "./definitions";
import { encodeTool, decodeTool, download, publicSpec } from "./vault";
import { useLayoutEffect, useRef, useState } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import { Icon } from "../components/Icon";
import { LaunchIcon } from "../components/LaunchIcon";
import { conversationSkills, toolTitles } from "../research/conversationSkills";
import {
  builtins,
  designerPrompt,
  examples,
  inputNames,
  isPrivate,
  localDraft,
  modelDraft,
  modes,
  renderRequest,
  type PersonalTool,
  type ToolSpec,
  type Mode,
} from "./definitions";
import "./personal.css";

type Props = {
  project: string;
  projectID: string;
  canCalculate: () => Promise<void>;
  history: { at: number; value: PersonalTool }[];
  ai?: IlluminateAPI["ai"];
  item?: PersonalTool;
  using: boolean;
  description?: string;
  values?: Map<string, string>;
  pinned: boolean;
  onClose(): void;
  onSave(spec: ToolSpec, onlyHere: boolean, favorite: boolean, copy: boolean): Promise<void>;
  onLaunch(values: Map<string, string>, draft: boolean): Promise<void>;
  onEdit(item: PersonalTool): void;
  onDelete(): Promise<void>;
};

export function ToolDialog({
  project,
  projectID,
  canCalculate,
  history,
  ai,
  item,
  using,
  description,
  values,
  pinned,
  onClose,
  onSave,
  onLaunch,
  onEdit,
  onDelete,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const instruction = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<string | undefined>(undefined);
  const [step, setStep] = useState(using ? "run" : item || description ? "edit" : "start");
  const [request, setRequest] = useState(description ?? "");
  const [spec, setSpec] = useState<ToolSpec>(() => item ?? localDraft(description ?? ""));
  const share = useRef<HTMLInputElement>(null);
  const [previewing, previewMode] = useState(false);
  const [here, setHere] = useState(item ? !!item.project : true);
  const [star, setStar] = useState(item ? pinned : true);
  const [copy, setCopy] = useState(false);
  const [choosing, pick] = useState(false);
  const [remove, confirmRemove] = useState(false);
  const [fields, setFields] = useState(() => new Map(values));
  const [error, report] = useState("");
  const [working, busy] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => {
      node.close();
      if (pending.current) {
        void ai?.cancel(pending.current).catch(() => {});
        pending.current = undefined;
      }
    };
  }, []);
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-initial]")?.focus();
  }, [step]);
  const update = (fields: Partial<ToolSpec>) => {
    report("");
    setSpec((prev) => ({ ...prev, ...fields }));
  };
  const fail = (e: unknown) => report(e instanceof Error ? e.message : "操作未完成，请稍后再试。");
  function build(text: string) {
    if (!text.trim()) return report("请描述你想重复使用的操作。");
    setRequest(text);
    setSpec(localDraft(text));
    report("");
    setStep("edit");
  }
  async function generate() {
    if (!ai || pending.current || !request.trim()) return;
    if (isPrivate(request)) return report("请先移除密钥、账号或文件路径。");
    const id = "desk-" + crypto.randomUUID();
    pending.current = id;
    busy(true);
    report("");
    try {
      const result = await ai.generate(
        designerPrompt,
        [{ role: "user", content: request.trim() }],
        1200,
        undefined,
        "json",
        id,
      );
      if (pending.current !== id) return;
      setSpec(modelDraft(result));
      setStep("edit");
    } catch (e) {
      if (pending.current === id) fail(e);
    } finally {
      if (pending.current === id) {
        pending.current = undefined;
        busy(false);
      }
    }
  }
  let names: string[] = [],
    syntax = "";
  try {
    names = inputNames(spec.template);
  } catch (e) {
    syntax = (e as Error).message;
  }
  function addInput() {
    const node = instruction.current!;
    const i = node.selectionStart;
    const token = "输入项" + (names.length + 1);
    const next = spec.template.slice(0, i) + "{{" + token + "}}" + spec.template.slice(node.selectionEnd);
    if (next.length > 2400) return report("指令已达长度上限。");
    update({ template: next });
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(i + 2, i + 2 + token.length);
    });
  }
  let preview = "",
    invalid = "";
  if (using)
    try {
      preview = renderRequest(spec, fields);
    } catch (e) {
      invalid = (e as Error).message;
    }
  async function launch(draft: boolean) {
    if (working) return;
    if (invalid) return report(invalid);
    busy(true);
    report("");
    try {
      await onLaunch(fields, draft);
    } catch (e) {
      fail(e);
    } finally {
      busy(false);
    }
  }
  async function save() {
    if (working) return;
    busy(true);
    try {
      await onSave({ ...spec, fields: spec.fields?.filter((f) => names.includes(f.name)) }, here, star, copy);
    } catch (e) {
      fail(e);
    } finally {
      busy(false);
    }
  }
  const local = !!spec.app && (using || previewing);
  function setField(name: string, value: string) {
    report("");
    setFields((previous) => new Map(previous).set(name, value));
  }
  function revise(type: string) {
    const next = type ? appSpec(type as LocalApp, spec.title) : { ...spec, app: undefined };
    setSpec(next);
    setFields(new Map());
    report("");
  }

  return (
    <dialog
      ref={ref}
      className="personal-ui personal-dialog"
      data-studio={local || undefined}
      aria-labelledby="personal-heading"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        if (!working || step === "start") onClose();
      }}
    >
      <header>
        {step === "start" ? (
          <span className="pt-symbol">
            <Icon name="grid" size={21} />
          </span>
        ) : (
          <button
            type="button"
            className="pt-icon"
            disabled={using}
            aria-label="更换图标"
            title={using ? "" : "更换图标"}
            aria-expanded={choosing}
            onClick={() => pick(!choosing)}
          >
            <LaunchIcon id={spec.icon} icon="grid" />
            {!using && (
              <i>
                <Icon name="compose" size={12} />
              </i>
            )}
          </button>
        )}
        <div>
          <h2 id="personal-heading">
            {using ? spec.title : step === "start" ? "新建工具" : item && !copy ? "编辑工具" : "工具草稿"}
          </h2>
          <small>
            {using
              ? (spec.app ? "本机计算" : modes[spec.mode]) + " · " + project
              : step === "start"
                ? "把常用的操作保存到工具箱"
                : here
                  ? "仅限 " + project
                  : "本机所有项目"}
          </small>
        </div>
        {using && item && (
          <button className="pt-plain" disabled={working} onClick={() => onEdit(item)}>
            <Icon name="compose" size={15} />
            编辑
          </button>
        )}
        <button
          className="pt-close"
          aria-label="关闭工具窗口"
          disabled={working && step !== "start"}
          onClick={onClose}
        >
          <Icon name="close" size={18} />
        </button>
      </header>

      <div className="pt-body" key={step}>
        {step === "start" && (
          <>
            <label>
              你想让工具做什么？
              <textarea
                data-initial=""
                className="pt-description"
                maxLength={2400}
                disabled={working}
                value={request}
                onChange={(e) => {
                  setRequest(e.target.value);
                  report("");
                }}
                placeholder="例如，每次输入一个主题，帮我找 20 篇带 DOI 的文献。"
              />
            </label>
            <div className="pt-examples">
              {examples.map((s) => {
                const sample = localDraft(s);
                return (
                  <button key={s} title={s} disabled={working} onClick={() => build(s)}>
                    <LaunchIcon id={sample.icon} icon="grid" />
                    {sample.title}
                  </button>
                );
              })}
            </div>
            <div className="studio-pills">
              {(Object.keys(appNames) as LocalApp[]).map((key) => (
                <button
                  key={key}
                  disabled={working}
                  onClick={() => {
                    setSpec(appSpec(key));
                    setRequest(appNames[key]);
                    report("");
                    setStep("edit");
                  }}
                >
                  {appNames[key]}
                </button>
              ))}
            </div>
            <input
              hidden
              ref={share}
              type="file"
              accept=".json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                try {
                  if (f.size > 200000) throw Error("请选择工具定义文件。");
                  const next = decodeTool(await f.text());
                  setSpec(next);
                  setStep("edit");
                  setStar(false);
                  setHere(true);
                  report("导入草稿尚未执行，请检查指令和权限后再保存。");
                } catch (e) {
                  fail(e);
                }
              }}
            />
            <small>默认本机生成。{ai && "「AI 整理」仅发送上方描述，可能产生模型费用。"}</small>
          </>
        )}
        {step === "edit" && !previewing && (
          <>
            {choosing && (
              <div className="pt-icons" aria-label="图标库">
                {builtins.map((b) => (
                  <button
                    key={b.id}
                    aria-pressed={spec.icon === b.id}
                    title={b.title}
                    aria-label={b.title + "图标"}
                    onClick={() => {
                      update({ icon: b.id });
                      pick(false);
                    }}
                  >
                    <LaunchIcon id={b.id} icon="grid" />
                  </button>
                ))}
              </div>
            )}
            <label>
              工具名称
              <input
                data-initial=""
                maxLength={24}
                placeholder="例如，文献速查"
                value={spec.title}
                onChange={(e) => update({ title: e.target.value })}
              />
            </label>
            <label>
              工具类型
              <select aria-label="工具类型" value={spec.app ?? ""} onChange={(e) => revise(e.target.value)}>
                <option value="">自定义指令</option>
                {Object.entries(appNames).map(([k, title]) => (
                  <option key={k} value={k}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            {spec.app ? (
              <div className="studio-note">
                <strong>{appNames[spec.app]}</strong>
                {spec.app === "formula" ? (
                  <>
                    <label>
                      计算公式
                      <textarea
                        value={spec.template}
                        maxLength={384}
                        aria-label="计算公式"
                        onChange={(e) => update({ template: e.target.value })}
                      />
                    </label>
                    <small>例如 {"{{质量}} / {{体积}}"}。支持按行计算、幂和三角函数。</small>
                    <FieldSettings spec={spec} names={names} update={update} />
                  </>
                ) : (
                  <small>{appSpec(spec.app).template}</small>
                )}
                <button onClick={() => previewMode(true)}>试用界面</button>
              </div>
            ) : (
              <>
                <div className="pt-text">
                  <div>
                    <label htmlFor="pt-template">工具指令</label>
                    <button className="pt-plain" onClick={addInput}>
                      <Icon name="plus" size={13} />
                      添加输入项
                    </button>
                  </div>
                  <textarea
                    ref={instruction}
                    id="pt-template"
                    maxLength={2400}
                    value={spec.template}
                    onChange={(e) => update({ template: e.target.value })}
                  />
                  {syntax ? (
                    <small className="pt-error">{syntax}</small>
                  ) : names.length > 0 ? (
                    <div className="pt-tags">
                      <small>每次填写</small>
                      {names.map((n) => (
                        <span key={n}>{n}</span>
                      ))}
                    </div>
                  ) : (
                    <small>用 {"{{主题}}"} 标记每次需要填写的内容。</small>
                  )}
                </div>
                <FieldSettings spec={spec} names={names} update={update} />
                <div className="pt-row">
                  <label>
                    执行方式
                    <select
                      value={spec.mode}
                      onChange={(e) => update({ mode: e.target.value as Mode, skill: undefined })}
                    >
                      {Object.entries(modes).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  {spec.mode === "chat" ? (
                    <label>
                      调用技能
                      <select
                        value={spec.skill ?? ""}
                        onChange={(e) => update({ skill: e.target.value || undefined })}
                      >
                        <option value="">自动识别</option>
                        {conversationSkills
                          .filter((s) => s.id !== "settings")
                          .map((s) => (
                            <option value={s.id} key={s.id}>
                              {toolTitles[s.id] ?? s.title}
                            </option>
                          ))}
                      </select>
                    </label>
                  ) : (
                    <small>先生成任务计划，执行前按项目权限确认。</small>
                  )}
                </div>
              </>
            )}
            <div className="pt-check">
              <label>
                <input type="checkbox" checked={here} onChange={(e) => setHere(e.target.checked)} />
                仅当前项目
              </label>
              <label>
                <input type="checkbox" checked={star} onChange={(e) => setStar(e.target.checked)} />
                加入常用
              </label>
            </div>
            <div className="studio-row">
              {item && !copy && history.length > 0 && (
                <select
                  aria-label="恢复旧版本"
                  value=""
                  onChange={(e) => {
                    if (e.target.value === "") return;
                    const prev = history[+e.target.value].value;
                    setSpec(publicSpec(prev));
                    setHere(!!prev.project);
                    report("");
                  }}
                >
                  <option value="">恢复旧版本…</option>
                  {history.map((h, i) => (
                    <option key={h.at} value={i}>
                      {h.value.title} · {new Date(h.at).toLocaleString()}
                    </option>
                  ))}
                </select>
              )}
              <button
                onClick={() => {
                  try {
                    download(
                      new Blob([encodeTool(spec)], { type: "application/json" }),
                      spec.title + ".illuminate.json",
                    );
                  } catch (e) {
                    fail(e);
                  }
                }}
              >
                导出工具
              </button>
              <small>仅导出定义，请核对指令中的内容。</small>
            </div>
          </>
        )}
        {local && spec.app && (
          <Studio
            spec={spec}
            names={names}
            app={spec.app}
            projectID={projectID}
            check={canCalculate}
            initial={fields}
          />
        )}
        {step === "run" && !local && (
          <>
            {names.map((n, i) => (
              <Parameter
                key={n}
                f={spec.fields?.find((f) => f.name === n) ?? defaultField(n)}
                first={i === 0}
                value={fields.get(n) ?? ""}
                set={(v) => setField(n, v)}
              />
            ))}
            <div className="pt-text">
              <label>指令预览</label>
              <pre>{preview || spec.template}</pre>
            </div>
            <small>
              {spec.mode === "chat"
                ? "发送后使用当前项目的对话权限和模型。"
                : "确认后生成任务计划，仍需按项目权限审批。"}
              输入值不会保存到工具模板。
            </small>
          </>
        )}
        {error && (
          <p className="pt-error" role="alert">
            {error}
          </p>
        )}
      </div>

      <footer>
        {step === "start" && (
          <>
            <button disabled={working} onClick={() => share.current?.click()}>
              导入工具
            </button>
            {ai && (
              <button onClick={generate} disabled={working || !request.trim()}>
                <Icon name="spark" size={15} />
                {working ? "整理中…" : "AI 整理"}
              </button>
            )}
            <button
              className="pt-primary"
              onClick={() => build(request)}
              disabled={working || !request.trim()}
            >
              生成草稿
              <Icon name="arrow-right" size={15} />
            </button>
          </>
        )}
        {previewing && <button onClick={() => previewMode(false)}>返回编辑</button>}
        {step === "edit" &&
          !previewing &&
          (remove ? (
            <>
              <small>仅删除工具，保留对话记录。</small>
              <button onClick={() => confirmRemove(false)}>取消</button>
              <button
                className="pt-danger"
                onClick={() => {
                  try {
                    onDelete();
                  } catch (e) {
                    fail(e);
                  }
                }}
              >
                确认删除
              </button>
            </>
          ) : (
            <>
              {item && !copy ? (
                <>
                  <button className="pt-danger" onClick={() => confirmRemove(true)}>
                    删除
                  </button>
                  <button
                    onClick={() => {
                      setCopy(true);
                      setHere(true);
                      update({ title: spec.title.slice(0, 21) + " 副本" });
                    }}
                  >
                    <Icon name="copy" size={14} />
                    创建副本
                  </button>
                </>
              ) : (
                !item && (
                  <button
                    className="pt-plain"
                    onClick={() => {
                      setStep("start");
                      pick(false);
                      report("");
                    }}
                  >
                    修改描述
                  </button>
                )
              )}
              <button className="pt-primary" onClick={save} disabled={working || !!syntax}>
                {item && !copy ? "保存修改" : "保存工具"}
              </button>
            </>
          ))}
        {step === "run" && local && <small>本次工作区只在窗口中保留，关闭前请导出结果。</small>}
        {step === "run" && !local && (
          <>
            <button disabled={working} onClick={() => void launch(true)}>
              填入对话
            </button>
            <button disabled={working} className="pt-primary" onClick={() => void launch(false)}>
              <Icon name="send" size={15} />
              {spec.mode === "chat" ? "发送到对话" : "生成计划"}
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
