import type { FormEvent, ReactNode } from "react";
import { z } from "zod";
import type { ExportFormat } from "../../shared/reaction/ipc";
import type { ReactionCommand, ReactionProject } from "../../shared/reaction/project";
import type { ConditionValues } from "../../shared/reaction/schema";
import { numberLabel } from "../scientific/types";

export interface PanelProps {
  project: ReactionProject;
  busy: boolean;
  perform(work: () => void | Promise<void>): void;
  apply(command: ReactionCommand): Promise<ReactionProject>;
  save(name: string, format: ExportFormat, bytes: Uint8Array): Promise<void>;
}

export const str = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
export const num = (data: FormData, name: string) => str(data, name) === "" ? undefined : Number(str(data, name));
export const csvList = (text: string) => text.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean);
export const readable = (value: number | undefined | null) => numberLabel(value);
export const percent = (value: number | undefined) => value === undefined ? "—" : readable(value) + "%";
export const dateLabel = (value: string) => new Date(value).toLocaleString("zh-CN", { hour12: false });

export function errorText(error: unknown): string {
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return (issue.path.join(".") || "表单") + " · " + issue.message;
  }
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
}

export function formAction(
  perform: PanelProps["perform"], callback: (data: FormData) => unknown | Promise<unknown>,
) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    perform(async () => { await callback(data); });
  };
}

export function Field({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={wide ? "rx-field rx-wide" : "rx-field"}><span>{label}</span>{children}</label>;
}

export function Card({ title, children, actions, hint }: {
  title: string; children: ReactNode; actions?: ReactNode; hint?: string;
}) {
  return (
    <section className="rx-card">
      <div className="rx-card-head"><h3>{title}</h3>{actions && <div className="rx-actions">{actions}</div>}</div>
      {hint && <p className="rx-hint">{hint}</p>}
      {children}
    </section>
  );
}

export function DataTable({ headers, children, label }: { headers: string[]; children: ReactNode; label?: string }) {
  return (
    <div className="rx-table-scroll" tabIndex={0} role="region" aria-label={label ?? headers[0]}>
      <table><thead><tr>{headers.map((header) => <th scope="col" key={header}>{header}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function formatCondition(values: ConditionValues): string {
  return Object.entries(values).map(([key, value]) => key + " " + (typeof value === "number" ? readable(value) : value)).join(" · ");
}
